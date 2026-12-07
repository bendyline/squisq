/**
 * useVideoExport — Main orchestration hook for browser video export.
 *
 * Coordinates frame capture (hidden iframe + html2canvas) with
 * main-thread WebCodecs encoding via mp4-muxer. Manages the full
 * lifecycle: prepare → capture + encode → download.
 *
 * Encoding runs on the main thread because frame capture via html2canvas
 * (~100-200ms per frame) is the bottleneck, not encoding (~1ms per frame
 * with hardware-accelerated WebCodecs). Worker offloading would add
 * complexity with minimal benefit.
 *
 * Usage:
 *   const { state, progress, phase, startExport, cancel, downloadUrl } = useVideoExport();
 *   <button onClick={() => startExport(doc, options)}>Export</button>
 */

import { useState, useRef, useCallback, useEffect } from 'react';
import type {
  Doc,
  MediaProvider,
  MediaScheduleOptions,
  Theme,
  VideoPipPosition,
  VideoPipShape,
  VideoPipSize,
  VideoPresentation,
} from '@bendyline/squisq/schemas';
import {
  DEFAULT_INTERACTIVE_RESOURCE_POLICY,
  fetchResourceBytes,
  type ResourcePolicy,
} from '@bendyline/squisq/markdown';
import {
  DEFAULT_COVER_SLIDE_SETTINGS,
  MAX_COVER_SLIDE_DURATION_SECONDS,
  coverRepeatsLeadingBlock,
  resolveCoverSlideSettings,
  type CoverSlidePlayback,
} from '@bendyline/squisq/doc';
import type { VideoQuality, VideoOrientation, FfmpegWasmLoadConfig } from '@bendyline/squisq-video';
import { resolveDimensions, resolveFfmpegWasmLoad, QUALITY_PRESETS } from '@bendyline/squisq-video';
import type { CaptionMode } from '@bendyline/squisq-react';
import {
  createEncoder,
  H264_PROBE_FLUSH_TIMEOUT_MS,
  probeWebCodecsH264,
  supportsWebCodecs,
  type EncoderFrameSource,
  type MainThreadEncoder,
} from '../mainThreadEncoder.js';
import { VideoEncodingInterruptedError } from '../encodingInterruption.js';
import { createWorkerEncoder } from '../workerEncoder.js';
import {
  supportsWebCodecsAac,
  selectAudioTier,
  encodeAacTrack,
  audioBufferToWav,
  muxAudioWithFfmpegWasm,
  EXPORT_AUDIO_SAMPLE_RATE,
  EXPORT_AUDIO_CHANNELS,
} from '../audioTrack.js';
import {
  documentAudioTimeline,
  loadAudioTimelineSources,
  mixAudioTimeline,
} from '../documentAudio.js';
import { transcodeMp4ToGifWithFfmpegWasm } from '../gifTranscode.js';
import { useFrameCapture } from './useFrameCapture.js';

const MAX_EXPORT_MEDIA_FILES = 256;
/**
 * Bounds the whole H.264 probe: capability checks plus up to two short test
 * encodes (High, then Baseline where High stalls, as on WebKit).
 */
const ENCODER_PROBE_TIMEOUT_MS = 5_000 + 2 * H264_PROBE_FLUSH_TIMEOUT_MS;
const ENCODER_START_TIMEOUT_MS = 60_000;
const FRAME_CAPTURE_TIMEOUT_MS = 60_000;
/**
 * One extra, longer wait granted to a frame that missed the primary capture
 * deadline. Late-export memory pressure can stretch a single raster pass far
 * past its usual cost and then recover; a 20-minute export must not be thrown
 * away for one degenerate frame.
 */
const FRAME_CAPTURE_RECOVERY_TIMEOUT_MS = 120_000;
const FRAME_ENCODE_TIMEOUT_MS = 60_000;
/**
 * How long encoder work may take once the app is back in the foreground after
 * being hidden. A healthy codec drains its few pending frames in well under a
 * second; one the OS invalidated never does, and replacing it costs at most a
 * second of recaptured frames.
 */
const RESUMED_ENCODER_TIMEOUT_MS = 10_000;
const CAPTURE_PROGRESS_START = 7;
const CAPTURE_PROGRESS_END = 95;
const FRAME_RATE_WINDOW_SIZE = 30;
export const DEFAULT_VIDEO_COVER_PRE_ROLL_SECONDS = DEFAULT_COVER_SLIDE_SETTINGS.duration;

/**
 * Calculate throughput from frame-boundary timestamps in milliseconds.
 * The most recent 31 boundaries describe the requested rolling 30-frame
 * window (the first boundary is the start of the oldest included frame).
 */
export function calculateRollingFramesPerSecond(
  frameBoundaryTimes: readonly number[],
): number | null {
  if (frameBoundaryTimes.length < 2) return null;
  const firstIndex = Math.max(0, frameBoundaryTimes.length - (FRAME_RATE_WINDOW_SIZE + 1));
  const elapsedMs =
    frameBoundaryTimes[frameBoundaryTimes.length - 1] - frameBoundaryTimes[firstIndex];
  const completedFrames = frameBoundaryTimes.length - 1 - firstIndex;
  if (elapsedMs <= 0 || completedFrames <= 0) return null;
  return (completedFrames * 1000) / elapsedMs;
}

function releaseEncoderFrame(frame: EncoderFrameSource): void {
  if ('close' in frame) frame.close();
}

/**
 * Bound browser APIs whose promises are allowed to remain pending forever.
 * Late results are observed (and optionally disposed) so a timed-out export
 * cannot create an unhandled rejection or leak an ImageBitmap.
 *
 * When an activity document is supplied, the deadline counts only time while
 * it remains visible. Chromium may suspend media, canvas, or WebCodecs work
 * when a tab or window is hidden/minimized; that temporary suspension must not
 * discard a long-running export. Mere loss of focus is not suspension: a
 * visible browser covered by another window should continue exporting.
 *
 * `resumedTimeoutMs` shortens the deadline once the document is visible again
 * after being hidden. Work a phone OS suspended along with the app — an iOS
 * hardware encoder session — never settles, and a caller that can recover
 * should not have to wait out the full budget to find out.
 */
export function settleWithin<T>(
  operation: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  onLateResult?: (value: T) => void,
  activityDocument?: Document,
  resumedTimeoutMs?: number,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let budgetMs = timeoutMs;

    const isInactive = (): boolean =>
      activityDocument !== undefined && activityDocument.visibilityState !== 'visible';
    const clearDeadline = (): void => {
      if (timeout === null) return;
      globalThis.clearTimeout(timeout);
      timeout = null;
    };
    const cleanup = (): void => {
      clearDeadline();
      activityDocument?.removeEventListener('visibilitychange', handleVisibilityChange);
    };
    const fail = (): void => {
      timeout = null;
      if (settled || isInactive()) return;
      settled = true;
      cleanup();
      reject(new Error(timeoutMessage));
    };
    const armDeadline = (): void => {
      clearDeadline();
      if (settled) return;
      if (isInactive()) {
        // Hidden while pending (possibly before this call began): whenever
        // the document returns, only the resumed budget remains.
        if (resumedTimeoutMs !== undefined) budgetMs = Math.min(timeoutMs, resumedTimeoutMs);
        return;
      }
      timeout = globalThis.setTimeout(fail, budgetMs);
    };
    function handleVisibilityChange(): void {
      armDeadline();
    }

    activityDocument?.addEventListener('visibilitychange', handleVisibilityChange);
    armDeadline();

    void operation.then(
      (value) => {
        if (settled) {
          onLateResult?.(value);
          return;
        }
        settled = true;
        cleanup();
        resolve(value);
      },
      (caught: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(caught);
      },
    );
  });
}

export interface FrameCaptureRecoveryOptions<T> {
  /** The already-started capture for this frame. */
  operation: Promise<T>;
  /** 1-based frame number, for error messages. */
  frameNumber: number;
  totalFrames: number;
  /** Dispose a result that arrives after the frame is finally abandoned. */
  onLateResult?: (value: T) => void;
  /** Document whose visibility gates the deadline (see {@link settleWithin}). */
  activityDocument?: Document;
  /** Invoked when the primary deadline passes and the grace wait begins. */
  onRecoveryWait?: () => void;
  /** Injectable budgets for tests. */
  primaryTimeoutMs?: number;
  graceTimeoutMs?: number;
}

/**
 * Bound one frame's capture with a primary deadline plus a single grace
 * period. The same pending operation is awaited across both waits — a capture
 * player cannot service two overlapping captures, so "retry" here means
 * granting the in-flight raster more time, not starting a second one. Late
 * results are disposed only after the frame is truly abandoned.
 */
export async function settleFrameCaptureWithRecovery<T>({
  operation,
  frameNumber,
  totalFrames,
  onLateResult,
  activityDocument,
  onRecoveryWait,
  primaryTimeoutMs = FRAME_CAPTURE_TIMEOUT_MS,
  graceTimeoutMs = FRAME_CAPTURE_RECOVERY_TIMEOUT_MS,
}: FrameCaptureRecoveryOptions<T>): Promise<T> {
  const primaryMessage = `Frame capture stopped responding at frame ${frameNumber}/${totalFrames}.`;
  try {
    return await settleWithin(
      operation,
      primaryTimeoutMs,
      primaryMessage,
      undefined,
      activityDocument,
    );
  } catch (error) {
    if (!(error instanceof Error) || error.message !== primaryMessage) throw error;
    onRecoveryWait?.();
    const totalSeconds = Math.round((primaryTimeoutMs + graceTimeoutMs) / 1000);
    return await settleWithin(
      operation,
      graceTimeoutMs,
      `Frame capture stopped responding at frame ${frameNumber}/${totalFrames} ` +
        `(no frame after ${totalSeconds}s). The browser is likely under memory pressure — ` +
        `try a lower export quality, close the preview panes, and keep this tab visible.`,
      onLateResult,
      activityDocument,
    );
  }
}

export interface BackgroundInterruptionMonitor {
  /** Whether the page is hidden right now. */
  readonly hidden: boolean;
  /** Whether the page went to the background since the last {@link takeInterruption}. */
  readonly interrupted: boolean;
  /** Report, and clear, whether the page went to the background since the last call. */
  takeInterruption(): boolean;
  /** Resolve once the page is visible, immediately when it already is or on abort. */
  waitUntilVisible(signal?: AbortSignal): Promise<void>;
  dispose(): void;
}

/**
 * Track the page leaving the foreground during an export.
 *
 * Phone OSes suspend a backgrounded app's web view, and iOS also invalidates
 * its hardware encoder session, so work in flight when the user switched apps
 * cannot be trusted. Hidden visibility is the standard signal. The Page
 * Lifecycle `freeze` event and the Cordova/Capacitor `pause` event also count,
 * for web views that report a suspension without changing visibility.
 */
export function watchBackgroundInterruptions(doc: Document): BackgroundInterruptionMonitor {
  let interrupted = doc.visibilityState !== 'visible';
  const waiters = new Set<() => void>();
  const markInterrupted = (): void => {
    interrupted = true;
  };
  const handleVisibilityChange = (): void => {
    if (doc.visibilityState !== 'visible') {
      interrupted = true;
      return;
    }
    for (const wake of [...waiters]) wake();
  };
  doc.addEventListener('visibilitychange', handleVisibilityChange);
  doc.addEventListener('freeze', markInterrupted);
  doc.addEventListener('pause', markInterrupted);

  return {
    get hidden() {
      return doc.visibilityState !== 'visible';
    },
    get interrupted() {
      return interrupted;
    },
    takeInterruption() {
      const result = interrupted;
      interrupted = false;
      return result;
    },
    waitUntilVisible(signal?: AbortSignal) {
      if (doc.visibilityState === 'visible' || signal?.aborted) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const wake = (): void => {
          waiters.delete(wake);
          signal?.removeEventListener('abort', wake);
          resolve();
        };
        waiters.add(wake);
        signal?.addEventListener('abort', wake);
      });
    },
    dispose() {
      doc.removeEventListener('visibilitychange', handleVisibilityChange);
      doc.removeEventListener('freeze', markInterrupted);
      doc.removeEventListener('pause', markInterrupted);
      for (const wake of [...waiters]) wake();
    },
  };
}

/**
 * Keep the screen on while an export runs, so auto-lock does not send the app
 * to the background partway through. Best effort: some web views lack the
 * Screen Wake Lock API, and the platform drops the lock whenever the page is
 * hidden, so it is requested again each time the page is visible. Returns the
 * release function.
 */
export function holdScreenWakeLock(doc: Document): () => void {
  const wakeLock =
    typeof navigator === 'undefined'
      ? undefined
      : (navigator as Partial<Pick<Navigator, 'wakeLock'>>).wakeLock;
  if (!wakeLock) return () => {};
  let released = false;
  let requesting = false;
  let sentinel: WakeLockSentinel | null = null;

  const request = (): void => {
    if (released || requesting || sentinel || doc.visibilityState !== 'visible') return;
    requesting = true;
    wakeLock.request('screen').then(
      (lock) => {
        requesting = false;
        if (released) {
          void lock.release().catch(() => {});
          return;
        }
        sentinel = lock;
        lock.addEventListener('release', () => {
          if (sentinel === lock) sentinel = null;
        });
      },
      () => {
        // Denied or unsupported here; exporting does not depend on it.
        requesting = false;
      },
    );
  };
  doc.addEventListener('visibilitychange', request);
  request();

  return () => {
    if (released) return;
    released = true;
    doc.removeEventListener('visibilitychange', request);
    const lock = sentinel;
    sentinel = null;
    if (lock) void lock.release().catch(() => {});
  };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}

/**
 * Resolve the fetch policy for one provider-backed export asset.
 *
 * Browser export used to impose a fixed 64 MiB per-file ceiling (plus a
 * 256 MiB aggregate ceiling). Long camera and screen recordings routinely
 * exceed those numbers. Use the provider's declared size as the default bound
 * instead, so the complete known asset can load without making the fetch
 * unbounded. A caller-supplied maxBytes remains authoritative.
 */
export function resolveExportMediaResourcePolicy(
  declaredSize: number,
  policy?: ResourcePolicy,
): ResourcePolicy {
  const knownSize = Number.isFinite(declaredSize) ? Math.max(0, declaredSize) : 0;
  return {
    ...DEFAULT_INTERACTIVE_RESOURCE_POLICY,
    ...policy,
    maxBytes: policy?.maxBytes ?? Math.max(DEFAULT_INTERACTIVE_RESOURCE_POLICY.maxBytes, knownSize),
  };
}

/** Collect exact string values from the document that may name stored media. */
export function collectDocumentMediaReferences(doc: Doc): Set<string> {
  const references = new Set<string>();
  const seen = new WeakSet<object>();

  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      references.add(value);
      if (value.startsWith('./')) references.add(value.slice(2));
      return;
    }
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    Object.values(value as Record<string, unknown>).forEach(visit);
  };

  visit(doc);
  return references;
}

// ── Audio resolution ───────────────────────────────────────────────

/**
 * Read one audio source for the export mix from (in order) the pre-collected
 * audio map, the images map, then the MediaProvider. A source that can't be
 * resolved reads as null — the caller decides whether that fails the export.
 */
function exportMediaReader(sources: {
  audio?: Map<string, ArrayBuffer>;
  images?: Map<string, ArrayBuffer>;
  mediaProvider?: MediaProvider;
  resourcePolicy?: ResourcePolicy;
}): (src: string) => Promise<ArrayBuffer | null> {
  return async (src) => {
    const data = sources.audio?.get(src) ?? sources.images?.get(src);
    if (data) return data;
    if (!sources.mediaProvider) return null;
    try {
      const url = await sources.mediaProvider.resolveUrl(src);
      const resource = await fetchResourceBytes(url, { policy: sources.resourcePolicy });
      return toArrayBuffer(resource.bytes);
    } catch {
      // Unresolvable source; reported as missing.
      return null;
    }
  };
}

// ── Types ──────────────────────────────────────────────────────────

export type VideoExportState =
  'idle' | 'preparing' | 'capturing' | 'encoding' | 'complete' | 'error';

/** Browser export container format. */
export type VideoOutputFormat = 'mp4' | 'gif';
export type VideoAudioPolicy = 'require' | 'best-effort' | 'omit';

export interface VideoExportConfig {
  /** Output container (default: 'mp4') */
  outputFormat?: VideoOutputFormat;
  /**
   * How authored MP4 audio is handled. `require` (default) fails before
   * capture when audio cannot be loaded/decoded and fails the export if later
   * encoding or muxing fails. `best-effort` explicitly permits video-only
   * degradation; `omit` intentionally skips audio.
   */
  audioPolicy?: VideoAudioPolicy;
  /**
   * Processed-audio lookup for media-edit recipes (`fx`): the mix uses an
   * edited clip's render instead of its original audio. Hosts await pending
   * renders before exporting; a clip without a render exports its original.
   */
  processedAudio?: MediaScheduleOptions['processedAudio'];
  /** Render authored animations and slide transitions (default: true for MP4, false for GIF). */
  animationsEnabled?: boolean;
  /** Encoding quality preset (default: 'normal') */
  quality?: VideoQuality;
  /** Frames per second (default: 30) */
  fps?: number;
  /** Viewport orientation (default: 'landscape') */
  orientation?: VideoOrientation;
  /** Explicit output width. GIF defaults to 960 landscape / 540 portrait. */
  width?: number;
  /** Explicit output height. GIF defaults to 540 landscape / 960 portrait. */
  height?: number;
  /**
   * Map of relative image paths to binary data.
   * Used to embed images into the render HTML.
   */
  images?: Map<string, ArrayBuffer>;
  /**
   * Map of audio segment names to binary data.
   * Used to embed audio into the render HTML.
   */
  audio?: Map<string, ArrayBuffer>;
  /** MediaProvider to resolve media URLs (alternative to passing images directly) */
  mediaProvider?: MediaProvider;
  /** Policy and byte/time limits for MediaProvider URLs. */
  resourcePolicy?: ResourcePolicy;
  /** Caption mode for the exported video (default: 'off' for MP4, 'standard' for GIF). */
  captionMode?: CaptionMode;
  /** Theme override for capture. Omitted values resolve from the Doc. */
  theme?: Theme;
  /** Player-level video placement override. Omitted values resolve from Doc frontmatter. */
  videoPresentation?: VideoPresentation;
  /** Picture-in-picture size override. Omitted values resolve from Doc frontmatter. */
  pipSize?: VideoPipSize;
  /** Picture-in-picture shape override. Omitted values resolve from Doc frontmatter. */
  pipShape?: VideoPipShape;
  /** Picture-in-picture corner override. Omitted values resolve from Doc frontmatter. */
  pipPosition?: VideoPipPosition;
  /** Managed-cover visibility override. Omitted values resolve from Doc frontmatter. */
  showCoverSlide?: boolean;
  /**
   * Seconds to show an enabled managed cover. Omitted values resolve from Doc
   * frontmatter, then fall back to 2 seconds.
   */
  coverDuration?: number;
  /** Whether the story advances under the cover or starts after it. */
  coverPlayback?: CoverSlidePlayback;
  /**
   * @deprecated Use `coverDuration` plus `coverPlayback: 'preroll'`.
   * Seconds to hold an enabled managed cover before story frame zero.
   */
  coverPreRoll?: number;
  /** Player IIFE bundle (unused in browser export, kept for CLI/Playwright path) */
  playerScript?: string;
  /** Optional self-hosted ffmpeg.wasm core URLs for fallback/offline/CSP use. */
  ffmpegWasm?: FfmpegWasmLoadConfig;
}

export interface ResolvedVideoExportCover {
  showCoverSlide: boolean;
  coverDuration: number;
  coverPlayback: CoverSlidePlayback;
  /** Audio/story offset introduced by preroll mode. */
  coverPreRoll: number;
}

/** Resolve the cover segment shared by browser MP4/GIF capture. */
export function resolveVideoExportCover(
  doc: Doc,
  config: Pick<
    VideoExportConfig,
    'showCoverSlide' | 'coverDuration' | 'coverPlayback' | 'coverPreRoll'
  > = {},
): ResolvedVideoExportCover {
  const legacyPreRollOverride = config.coverPreRoll;
  const requestedDuration = config.coverDuration ?? legacyPreRollOverride;
  if (
    requestedDuration !== undefined &&
    (!Number.isFinite(requestedDuration) ||
      requestedDuration < 0 ||
      requestedDuration > MAX_COVER_SLIDE_DURATION_SECONDS)
  ) {
    throw new Error(
      `Cover duration must be a finite number of seconds between 0 and ${MAX_COVER_SLIDE_DURATION_SECONDS}`,
    );
  }
  const settings = resolveCoverSlideSettings(doc.frontmatter, {
    ...(config.showCoverSlide !== undefined ? { enabled: config.showCoverSlide } : {}),
    ...(requestedDuration !== undefined ? { duration: requestedDuration } : {}),
    ...(config.coverPlayback !== undefined
      ? { playback: config.coverPlayback }
      : legacyPreRollOverride !== undefined
        ? { playback: 'preroll' as const }
        : {}),
  });
  const showCoverSlide = settings.enabled && !!doc.startBlock;
  // A document whose first slide holds only the cover's words plays the cover
  // as that slide (`coverRepeatsLeadingBlock`), so the cover takes no time of
  // its own: no pre-roll, and nothing held over the story.
  const coverDuration = showCoverSlide && !coverRepeatsLeadingBlock(doc) ? settings.duration : 0;
  return {
    showCoverSlide,
    coverDuration,
    coverPlayback: settings.playback,
    coverPreRoll: settings.playback === 'preroll' ? coverDuration : 0,
  };
}

export interface VideoCoverFramePlan {
  coverFrameCount: number;
  storyFrameCount: number;
  totalFrames: number;
  totalDuration: number;
  audioOffset: number;
  captureTimeForFrame: (frameIndex: number) => number;
}

/** Build the exact frame/audio schedule for overlay and preroll cover timing. */
export function resolveVideoCoverFramePlan(
  docDuration: number,
  fps: number,
  cover: ResolvedVideoExportCover,
): VideoCoverFramePlan {
  const coverFrameCount = Math.ceil(cover.coverDuration * fps);
  const storyFrameCount = Math.ceil(docDuration * fps);
  const prerollFrameCount = cover.coverPlayback === 'preroll' ? coverFrameCount : 0;
  const totalFrames = prerollFrameCount + storyFrameCount;
  return {
    coverFrameCount,
    storyFrameCount,
    totalFrames,
    totalDuration: totalFrames / fps,
    audioOffset: prerollFrameCount / fps,
    captureTimeForFrame: (frameIndex: number) =>
      cover.coverPlayback === 'preroll' && frameIndex < coverFrameCount
        ? 0
        : (frameIndex - prerollFrameCount) / fps,
  };
}

export interface VideoExportResult {
  /** Current export state */
  state: VideoExportState;
  /** 0–100 progress percentage */
  progress: number;
  /** Human-readable description of the current phase */
  phase: string;
  /** Current timestamp being captured from the output timeline (seconds). */
  currentFrameTime: number | null;
  /** Rolling throughput over at most the last 30 completed frames. */
  processingFps: number | null;
  /** Video duration detected from the doc (seconds) */
  duration: number;
  /** Effective output format for the current or most recent export. */
  outputFormat: VideoOutputFormat;
  /** Encoder backend ('webcodecs' when WebCodecs H.264 active, 'ffmpeg-wasm' when worker fallback active, null when idle) */
  backend: 'webcodecs' | 'ffmpeg-wasm' | null;
  /** Blob download URL (populated when state === 'complete') */
  downloadUrl: string | null;
  /** Completed output Blob for host-provided save flows. */
  outputBlob: Blob | null;
  /** File size in bytes (populated when state === 'complete') */
  fileSize: number;
  /**
   * Whether an audio track was muxed into the exported MP4 (populated when
   * state === 'complete'). False when the doc had no audio or when audio was
   * skipped/degraded — see {@link audioSkippedReason}.
   */
  audioIncluded: boolean;
  /**
   * Why audio is absent, when `audioIncluded` is false. `null` means the doc
   * simply had no audio (not a failure); a non-null string explains a genuine
   * capability shortfall or runtime failure. The default `require` policy
   * fails the export instead of returning a misleading video-only success.
   */
  audioSkippedReason: string | null;
  /** Error message (populated when state === 'error') */
  error: string | null;
  /** Seconds elapsed since export started */
  elapsed: number;
  /** Estimated seconds remaining (0 when idle or complete) */
  estimatedRemaining: number;
  /** Start a new export */
  startExport: (doc: Doc, config: VideoExportConfig) => Promise<void>;
  /** Cancel an in-progress export */
  cancel: () => void;
  /** Reset state back to idle (e.g., after complete or error) */
  reset: () => void;
}

export interface VideoExportFramePreview {
  /** The raster that is about to be submitted to the encoder. Valid only during the callback. */
  source: EncoderFrameSource;
  /** Zero-based frame index. */
  frameIndex: number;
  /** Total number of frames in the export. */
  totalFrames: number;
  /** Timestamp on the output timeline, in seconds. */
  time: number;
}

export interface UseVideoExportOptions {
  /**
   * Observe an occasional captured frame without performing another rasterization.
   * The source may be reused or closed as soon as this synchronous callback returns.
   * Observer errors are ignored so display-only work cannot fail an export.
   */
  onFramePreview?: (preview: VideoExportFramePreview) => void;
  /** Preview the first, last, and every Nth frame. Defaults to 1. */
  previewEveryNFrames?: number;
}

// ── Hook ───────────────────────────────────────────────────────────

export function useVideoExport(options: UseVideoExportOptions = {}): VideoExportResult {
  const [state, setState] = useState<VideoExportState>('idle');
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState('');
  const [currentFrameTime, setCurrentFrameTime] = useState<number | null>(null);
  const [processingFps, setProcessingFps] = useState<number | null>(null);
  const [duration, setDuration] = useState(0);
  const [outputFormat, setOutputFormat] = useState<VideoOutputFormat>('mp4');
  const [backend, setBackend] = useState<'webcodecs' | 'ffmpeg-wasm' | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [outputBlob, setOutputBlob] = useState<Blob | null>(null);
  const [fileSize, setFileSize] = useState(0);
  const [audioIncluded, setAudioIncluded] = useState(false);
  const [audioSkippedReason, setAudioSkippedReason] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [elapsed, setElapsed] = useState(0);
  const [estimatedRemaining, setEstimatedRemaining] = useState(0);

  const encoderRef = useRef<MainThreadEncoder | null>(null);
  const gifAbortRef = useRef<AbortController | null>(null);
  const runRef = useRef<AbortController | null>(null);
  const downloadUrlRef = useRef<string | null>(null);
  const startTimeRef = useRef<number>(0);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const releaseWakeLockRef = useRef<(() => void) | null>(null);
  const previewOptionsRef = useRef(options);
  previewOptionsRef.current = options;

  const frameCapture = useFrameCapture();

  const releaseWakeLock = useCallback(() => {
    releaseWakeLockRef.current?.();
    releaseWakeLockRef.current = null;
  }, []);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      runRef.current?.abort();
      runRef.current = null;
      releaseWakeLock();
      if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
      }
      if (encoderRef.current) {
        encoderRef.current.close();
      }
      gifAbortRef.current?.abort();
      frameCapture.destroy();
    };
  }, [frameCapture, releaseWakeLock]);

  const reset = useCallback(() => {
    runRef.current?.abort();
    runRef.current = null;
    releaseWakeLock();
    if (downloadUrlRef.current) {
      URL.revokeObjectURL(downloadUrlRef.current);
      downloadUrlRef.current = null;
    }
    if (encoderRef.current) {
      encoderRef.current.close();
      encoderRef.current = null;
    }
    gifAbortRef.current?.abort();
    gifAbortRef.current = null;
    frameCapture.destroy();
    setState('idle');
    setProgress(0);
    setPhase('');
    setCurrentFrameTime(null);
    setProcessingFps(null);
    setDuration(0);
    setOutputFormat('mp4');
    setBackend(null);
    setDownloadUrl(null);
    setOutputBlob(null);
    setFileSize(0);
    setAudioIncluded(false);
    setAudioSkippedReason(null);
    setError(null);
    setElapsed(0);
    setEstimatedRemaining(0);
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
  }, [frameCapture, releaseWakeLock]);

  const cancel = useCallback(() => {
    runRef.current?.abort();
    runRef.current = null;
    releaseWakeLock();
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    if (encoderRef.current) {
      encoderRef.current.close();
      encoderRef.current = null;
    }
    gifAbortRef.current?.abort();
    gifAbortRef.current = null;
    frameCapture.destroy();
    setState('idle');
    setProgress(0);
    setPhase('Cancelled');
  }, [frameCapture, releaseWakeLock]);

  const startExport = useCallback(
    async (doc: Doc, config: VideoExportConfig) => {
      // Clear previous state
      cancel();
      const run = new AbortController();
      runRef.current = run;
      const cancelled = () => run.signal.aborted || runRef.current !== run;
      // Requested before the first await, while the Export click still
      // counts as a user gesture for platforms that require one.
      releaseWakeLockRef.current = holdScreenWakeLock(document);
      const finishRun = (): void => {
        if (runRef.current === run) releaseWakeLock();
      };
      if (downloadUrlRef.current) {
        URL.revokeObjectURL(downloadUrlRef.current);
        downloadUrlRef.current = null;
      }
      setDownloadUrl(null);
      setOutputBlob(null);
      setFileSize(0);
      setAudioIncluded(false);
      setAudioSkippedReason(null);
      setError(null);
      setCurrentFrameTime(null);
      setProcessingFps(null);

      const quality = config.quality ?? 'normal';
      const effectiveOutputFormat = config.outputFormat ?? 'mp4';
      const fps = config.fps ?? (effectiveOutputFormat === 'gif' ? 10 : 30);
      const orientation = config.orientation ?? 'landscape';
      const animationsEnabled = config.animationsEnabled ?? effectiveOutputFormat === 'mp4';
      const captionMode =
        config.captionMode ?? (effectiveOutputFormat === 'gif' ? 'standard' : 'off');
      const audioPolicy = config.audioPolicy ?? 'require';
      setOutputFormat(effectiveOutputFormat);

      try {
        const cover = resolveVideoExportCover(doc, config);
        const gifDefaults =
          orientation === 'portrait' ? { width: 540, height: 960 } : { width: 960, height: 540 };
        const { width, height } = resolveDimensions({
          orientation,
          fps,
          quality,
          ...(config.width !== undefined
            ? { width: config.width }
            : effectiveOutputFormat === 'gif'
              ? { width: gifDefaults.width }
              : {}),
          ...(config.height !== undefined
            ? { height: config.height }
            : effectiveOutputFormat === 'gif'
              ? { height: gifDefaults.height }
              : {}),
        });
        // ── Check browser support ─────────────────────────────────
        const webCodecsAvailable = supportsWebCodecs();
        const sharedArrayBufferAvailable = typeof SharedArrayBuffer !== 'undefined';
        if (effectiveOutputFormat === 'gif' && !sharedArrayBufferAvailable) {
          throw new Error(
            'Animated GIF export requires ffmpeg.wasm and SharedArrayBuffer ' +
              '(Cross-Origin-Isolation headers).',
          );
        }
        // GIF always finishes with an ffmpeg.wasm palette pass. Validate its
        // runtime assets now: discovering an unconfigured core after capturing
        // every frame wastes the whole export.
        if (effectiveOutputFormat === 'gif') {
          resolveFfmpegWasmLoad(config.ffmpegWasm, 'Animated GIF export');
        }
        if (!webCodecsAvailable && !sharedArrayBufferAvailable) {
          throw new Error(
            'No video encoder available. WebCodecs requires Chrome 94+ / Edge 94+, ' +
              'and the ffmpeg.wasm fallback requires SharedArrayBuffer ' +
              '(Cross-Origin-Isolation headers).',
          );
        }

        // ── Step 1: Prepare ───────────────────────────────────────
        setState('preparing');
        setPhase('Loading document…');
        setProgress(0);
        setElapsed(0);
        setEstimatedRemaining(0);

        // Start elapsed timer
        startTimeRef.current = performance.now();
        if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
        elapsedTimerRef.current = setInterval(() => {
          setElapsed(Math.floor((performance.now() - startTimeRef.current) / 1000));
        }, 1000);

        // Resolve only assets referenced by this document. Providers can hold an
        // entire workspace; downloading that workspace makes export memory scale
        // with unrelated customer files instead of with the exported document.
        let images = config.images;
        let ownsLoadedImages = false;
        if (!images && config.mediaProvider) {
          images = new Map<string, ArrayBuffer>();
          ownsLoadedImages = true;
          const entries = await config.mediaProvider.listMedia();
          if (cancelled()) return;
          const references = collectDocumentMediaReferences(doc);
          const neededEntries = entries.filter(
            (entry) => references.has(entry.name) || references.has(`./${entry.name}`),
          );
          if (neededEntries.length > MAX_EXPORT_MEDIA_FILES) {
            throw new Error(
              `Document references ${neededEntries.length} media files; browser export supports at most ${MAX_EXPORT_MEDIA_FILES}.`,
            );
          }
          for (const entry of neededEntries) {
            if (cancelled()) return;
            const url = await config.mediaProvider.resolveUrl(entry.name);
            if (cancelled()) return;
            const resource = await fetchResourceBytes(url, {
              policy: resolveExportMediaResourcePolicy(entry.size, config.resourcePolicy),
              signal: run.signal,
            });
            if (cancelled()) return;
            const data = toArrayBuffer(resource.bytes);
            images.set(entry.name, data);
          }
        }

        const docDuration = await frameCapture.init(
          doc,
          {
            images,
            // The preload holds what the provider lists. A host can resolve
            // media it cannot list (beside the document, or read from disk for
            // a document opened on its own); the capture asks it for those.
            ...(config.mediaProvider ? { mediaProvider: config.mediaProvider } : {}),
            audio: config.audio,
            width,
            height,
            animationsEnabled,
            theme: config.theme,
            videoPresentation: config.videoPresentation,
            pipSize: config.pipSize,
            pipShape: config.pipShape,
            pipPosition: config.pipPosition,
            showCoverSlide: cover.showCoverSlide,
          },
          captionMode,
        );

        if (cancelled()) return;

        if (docDuration <= 0) {
          throw new Error('Document has zero duration — nothing to export');
        }

        // Keep cover and story scheduling in one plan so overlay mode advances
        // the story clock while preroll mode shifts both story and audio.
        const coverPlan = resolveVideoCoverFramePlan(docDuration, fps, cover);
        const { coverFrameCount, totalFrames } = coverPlan;
        const exportDuration = coverPlan.totalDuration;
        setDuration(exportDuration);

        // ── Step 2: Create encoder ────────────────────────────────
        setPhase('Checking video encoder…');
        setProgress(5);

        // Prefer main-thread WebCodecs (fast), but probe whether H.264
        // is actually supported. Linux Chromium has VideoEncoder but
        // no proprietary H.264 codec — fall back to the worker, which
        // loads ffmpeg.wasm in that case. The probe also picks the profile:
        // WebKit cannot drain High, so it gets Baseline.
        const h264Support = webCodecsAvailable
          ? await settleWithin(
              probeWebCodecsH264({ width, height, fps, quality }),
              ENCODER_PROBE_TIMEOUT_MS,
              'The browser did not finish checking WebCodecs support.',
              undefined,
              document,
            ).catch(() => null)
          : null;
        const canUseWebCodecs = h264Support !== null;
        if (cancelled()) return;

        // ── Audio: tier selection + render ───────────────────────
        // The audio timeline uses the exact rendered cover-frame duration, so
        // story frame zero and the first authored sound stay aligned. Scheduled
        // video sources participate too: their audio stream is demuxed into the
        // composed MP4 instead of being lost during raster frame capture.
        const audioBitrate = (QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.normal).audioBitrate;
        // GIF has no audio track. An empty timeline skips preparation and
        // muxing without reporting the format limitation as an export error.
        const timeline =
          effectiveOutputFormat === 'mp4' && audioPolicy !== 'omit'
            ? documentAudioTimeline(doc, {
                offsetSec: coverPlan.audioOffset,
                ...(config.processedAudio ? { processedAudio: config.processedAudio } : {}),
              })
            : [];
        const aacSupported =
          timeline.length > 0
            ? await supportsWebCodecsAac(EXPORT_AUDIO_SAMPLE_RATE, EXPORT_AUDIO_CHANNELS)
            : false;
        if (cancelled()) return;
        const tierDecision = selectAudioTier({
          hasClips: timeline.length > 0,
          aacSupported,
          sharedArrayBufferAvailable,
          canUseMainThreadWebCodecs: canUseWebCodecs,
        });

        let renderedAudio: AudioBuffer | null = null;
        let audioIncludedLocal = false;
        let audioReasonLocal: string | null = tierDecision.reason;

        if (timeline.length > 0 && tierDecision.tier === 3 && audioPolicy === 'require') {
          throw new Error(tierDecision.reason ?? 'This browser cannot include the document audio.');
        }

        if (tierDecision.tier === 1 || tierDecision.tier === 2) {
          setPhase('Preparing audio…');
          try {
            const { buffers, missing: missingSources } = await loadAudioTimelineSources(
              timeline,
              exportMediaReader({
                audio: config.audio,
                images,
                mediaProvider: config.mediaProvider,
                resourcePolicy: config.resourcePolicy,
              }),
            );
            try {
              if (cancelled()) return;
              if (missingSources.length > 0) {
                audioReasonLocal = `Audio files could not be loaded: ${missingSources.join(', ')}`;
                if (audioPolicy === 'require') throw new Error(audioReasonLocal);
              }
              if (buffers.size === 0) {
                audioReasonLocal ??= 'Audio files for this document could not be loaded.';
              } else {
                renderedAudio = await mixAudioTimeline(
                  timeline,
                  buffers,
                  exportDuration,
                  EXPORT_AUDIO_SAMPLE_RATE,
                );
                if (cancelled()) return;
                if (!renderedAudio) {
                  audioReasonLocal = 'No included video source contained a decodable audio track.';
                }
              }
            } finally {
              buffers.clear();
            }
          } catch (audioErr: unknown) {
            renderedAudio = null;
            audioReasonLocal = `Audio could not be prepared: ${
              audioErr instanceof Error ? audioErr.message : String(audioErr)
            }`;
            if (audioPolicy === 'require') throw new Error(audioReasonLocal);
          }
        }

        const useInlineAudio = renderedAudio !== null && tierDecision.tier === 1;
        const useFfmpegAudio = renderedAudio !== null && tierDecision.tier === 2;

        if (cancelled()) return;

        let encoder: MainThreadEncoder;
        if (h264Support) {
          encoder = createEncoder({
            width,
            height,
            fps,
            quality,
            h264Profile: h264Support.profile,
            ...(useInlineAudio && renderedAudio
              ? {
                  audio: {
                    numberOfChannels: renderedAudio.numberOfChannels,
                    sampleRate: renderedAudio.sampleRate,
                  },
                }
              : {}),
            // Plain MP4 downloads finalize to a Blob, so the muxer may spill
            // settled bytes out of JS memory as it goes. GIF transcode and
            // ffmpeg audio muxing need contiguous bytes — keep those in memory.
            spillOutputToBlob: effectiveOutputFormat === 'mp4' && !useFfmpegAudio,
          });
          encoderRef.current = encoder;
          setBackend('webcodecs');
        } else if (sharedArrayBufferAvailable) {
          setProgress(6);
          setPhase('Loading export engine…');
          const workerEncoder = createWorkerEncoder({
            width,
            height,
            fps,
            quality,
            totalFrames,
            ffmpegWasm: config.ffmpegWasm,
          });
          encoder = workerEncoder;
          // Publish ownership before awaiting readiness so Cancel can stop a
          // worker that is still loading/compiling ffmpeg.wasm.
          encoderRef.current = workerEncoder;
          const selectedBackend = await settleWithin(
            workerEncoder.ready,
            ENCODER_START_TIMEOUT_MS,
            'The browser export engine did not start within 60 seconds.',
            undefined,
            document,
          );
          if (cancelled()) return;
          setBackend(selectedBackend);
        } else {
          throw new Error(
            'WebCodecs H.264 is unavailable in this browser and the ffmpeg.wasm ' +
              'fallback requires SharedArrayBuffer (Cross-Origin-Isolation headers).',
          );
        }

        // Encode inline AAC before frame capture, then drop the multi-minute
        // mixed PCM buffer. Holding it throughout thousands of frames adds
        // roughly 90 MiB for a four-minute stereo export and keeps decoded
        // source buffers alive under memory pressure.
        if (useInlineAudio && renderedAudio && encoder.addAudioChunk) {
          setPhase('Encoding audio…');
          try {
            await encodeAacTrack(
              renderedAudio,
              { addAudioChunk: encoder.addAudioChunk.bind(encoder) },
              audioBitrate,
            );
            audioIncludedLocal = true;
          } catch (audioErr: unknown) {
            audioIncludedLocal = false;
            audioReasonLocal = `Audio encoding failed: ${
              audioErr instanceof Error ? audioErr.message : String(audioErr)
            }`;
            if (audioPolicy === 'require') throw new Error(audioReasonLocal);
          } finally {
            renderedAudio = null;
          }
        }

        // The capture provider now owns Blob URLs and independent size
        // metadata, so provider-loaded byte arrays are no longer needed.
        if (ownsLoadedImages) images?.clear();
        images = undefined;

        if (cancelled()) return;

        setProgress(CAPTURE_PROGRESS_START);
        setPhase(`Capturing frame 1/${totalFrames}`);
        setCurrentFrameTime(0);

        // ── Step 3: Capture frames and encode ─────────────────────
        setState('capturing');

        // Switching apps on a phone suspends this page, and iOS also
        // invalidates its hardware encoder session, after which pending
        // WebCodecs work never settles. Capture pauses while the page is
        // hidden. On return, frames the lost codec never delivered are
        // captured and encoded again, so the export carries on.
        const background = watchBackgroundInterruptions(document);
        let outputBytes: ArrayBuffer | Uint8Array | Blob | null = null;
        try {
          const captureStartTime = performance.now();
          let frameBoundaryTimes = [captureStartTime];
          let pausedMs = 0;
          let framesProcessed = 0;
          let coverVisible = false;
          let frameIndex = 0;

          // Progress represents completed work, not the frame we are about
          // to start. Tenths keep long exports visibly moving without
          // inventing progress or waiting for ten-frame batches.
          const reportProgress = (completedFrames: number): void => {
            setCurrentFrameTime(Math.min(completedFrames / fps, exportDuration));
            const captureRatio = completedFrames / totalFrames;
            const captureProgress =
              CAPTURE_PROGRESS_START +
              captureRatio * (CAPTURE_PROGRESS_END - CAPTURE_PROGRESS_START);
            setProgress(Math.round(captureProgress * 10) / 10);
            if (framesProcessed > 0) {
              // Time spent in the background is not throughput.
              const activeSeconds = (performance.now() - captureStartTime - pausedMs) / 1000;
              const avgPerFrame = activeSeconds / framesProcessed;
              setEstimatedRemaining(Math.round(avgPerFrame * (totalFrames - completedFrames)));
            }
            setElapsed(Math.floor((performance.now() - startTimeRef.current) / 1000));
          };

          /** Wait out a hidden page. False when the export was cancelled meanwhile. */
          const pauseWhileHidden = async (): Promise<boolean> => {
            if (background.hidden) {
              const pausedAt = performance.now();
              setPhase('Paused while in the background');
              await background.waitUntilVisible(run.signal);
              pausedMs += performance.now() - pausedAt;
            }
            return !cancelled();
          };

          /**
           * The page went to the background since the codec last proved
           * healthy. Give it a moment to drain; when it cannot, replace it.
           * Returns the frame to resume from, or null when nothing was lost.
           */
          const checkEncoderAfterInterruption = async (): Promise<number | null> => {
            if (!encoder.drain || !encoder.restartCodec) return null;
            setPhase('Resuming export…');
            try {
              await settleWithin(
                encoder.drain(),
                RESUMED_ENCODER_TIMEOUT_MS,
                'The video encoder did not resume.',
                undefined,
                document,
              );
              return null;
            } catch (error: unknown) {
              if (error instanceof VideoEncodingInterruptedError) return error.resumeFrom;
              return encoder.restartCodec();
            }
          };

          /** The frame to resume from after an encoder failure, or null when it is fatal. */
          const resumeFrameAfterFailure = (error: unknown): number | null => {
            if (error instanceof VideoEncodingInterruptedError) return error.resumeFrom;
            if (background.takeInterruption() && encoder.restartCodec) {
              return encoder.restartCodec();
            }
            return null;
          };

          const resumeAt = (resumeFrom: number | null): void => {
            if (resumeFrom !== null) frameIndex = resumeFrom;
            // The platform may have purged canvas backing stores while hidden.
            frameCapture.discardCachedFrames();
            frameBoundaryTimes = [performance.now()];
            setState('capturing');
            setProcessingFps(null);
            reportProgress(frameIndex);
            setPhase(
              frameIndex < totalFrames
                ? `Resuming at frame ${frameIndex + 1}/${totalFrames}`
                : 'Resuming export…',
            );
          };

          while (outputBytes === null) {
            while (frameIndex < totalFrames) {
              if (!(await pauseWhileHidden())) return;
              if (background.takeInterruption()) {
                const resumeFrom = await checkEncoderAfterInterruption();
                if (cancelled()) return;
                resumeAt(resumeFrom);
                continue;
              }

              const i = frameIndex;
              const showCover = i < coverFrameCount;
              if (showCover !== coverVisible) {
                await frameCapture.setCoverVisible(showCover);
                coverVisible = showCover;
                if (cancelled()) return;
              }
              const time = i / fps;
              const captureTime = coverPlan.captureTimeForFrame(i);

              const captureOperation: Promise<EncoderFrameSource> = canUseWebCodecs
                ? frameCapture.captureCanvasFrame(captureTime, { reuseIfUnchanged: true })
                : frameCapture.captureFrame(captureTime, { reuseIfUnchanged: true });
              const frame = await settleFrameCaptureWithRecovery({
                operation: captureOperation,
                frameNumber: i + 1,
                totalFrames,
                onLateResult: releaseEncoderFrame,
                activityDocument: document,
                onRecoveryWait: () => {
                  if (!cancelled())
                    setPhase(
                      `Frame ${i + 1}/${totalFrames} is taking unusually long — still waiting…`,
                    );
                },
              });

              if (cancelled()) {
                releaseEncoderFrame(frame);
                return;
              }
              // Backgrounded mid-capture: the raster may predate a purge and
              // the codec may be gone. Check the codec, then capture again.
              if (background.interrupted) {
                releaseEncoderFrame(frame);
                continue;
              }

              const previewOptions = previewOptionsRef.current;
              const previewInterval = Math.max(
                1,
                Math.floor(previewOptions.previewEveryNFrames ?? 1),
              );
              if (
                previewOptions.onFramePreview &&
                (i === 0 || i === totalFrames - 1 || i % previewInterval === 0)
              ) {
                try {
                  previewOptions.onFramePreview({
                    source: frame,
                    frameIndex: i,
                    totalFrames,
                    time,
                  });
                } catch {
                  // A display-only observer must never make the export fail.
                }
              }

              // Normally this state is too brief to paint. When backpressure has
              // paused capture to drain a saturated encoder queue, it makes the
              // actual wait visible instead of blaming the next frame capture.
              setPhase(`Encoding frame ${i + 1}/${totalFrames}`);
              setCurrentFrameTime(time);
              try {
                await settleWithin(
                  encoder.encodeFrame(frame, i),
                  FRAME_ENCODE_TIMEOUT_MS,
                  `Video encoding stopped responding at frame ${i + 1}/${totalFrames}.`,
                  undefined,
                  document,
                  RESUMED_ENCODER_TIMEOUT_MS,
                );
              } catch (error: unknown) {
                if (cancelled()) return;
                const resumeFrom = resumeFrameAfterFailure(error);
                if (resumeFrom === null) throw error;
                resumeAt(resumeFrom);
                continue;
              }
              if (cancelled()) return;

              frameIndex = i + 1;
              framesProcessed++;
              frameBoundaryTimes.push(performance.now());
              if (frameBoundaryTimes.length > FRAME_RATE_WINDOW_SIZE + 1) {
                frameBoundaryTimes.shift();
              }
              setProcessingFps(calculateRollingFramesPerSecond(frameBoundaryTimes));
              setPhase(
                frameIndex < totalFrames
                  ? `Capturing frame ${frameIndex + 1}/${totalFrames}`
                  : `Captured ${totalFrames.toLocaleString()} frames…`,
              );
              reportProgress(frameIndex);
            }

            // ── Step 4: Finalize MP4 (or GIF's MP4 intermediate) ─────
            if (!(await pauseWhileHidden())) return;
            if (background.takeInterruption()) {
              const resumeFrom = await checkEncoderAfterInterruption();
              if (cancelled()) return;
              if (resumeFrom !== null && resumeFrom < totalFrames) {
                resumeAt(resumeFrom);
                continue;
              }
            }
            setState('encoding');
            setPhase(
              effectiveOutputFormat === 'gif' ? 'Finalizing GIF frames…' : 'Finalizing video…',
            );
            setProgress(95);

            try {
              // Drain under a deadline first: finalizing waits on the codec
              // with none, and a codec the OS suspended never settles.
              if (encoder.drain) {
                await settleWithin(
                  encoder.drain(),
                  FRAME_ENCODE_TIMEOUT_MS,
                  'Video encoding stopped responding while finalizing.',
                  undefined,
                  document,
                  RESUMED_ENCODER_TIMEOUT_MS,
                );
                if (cancelled()) return;
              }
              // Normal MP4 downloads can keep the muxer's exact-sized chunks
              // as Blob parts. GIF and ffmpeg audio muxing still require
              // contiguous bytes.
              outputBytes =
                effectiveOutputFormat === 'mp4' && !useFfmpegAudio && encoder.finalizeBlob
                  ? await encoder.finalizeBlob()
                  : await encoder.finalize();
            } catch (error: unknown) {
              if (cancelled()) return;
              const resumeFrom = resumeFrameAfterFailure(error);
              if (resumeFrom === null) throw error;
              resumeAt(resumeFrom);
            }
          }
        } finally {
          background.dispose();
        }
        if (cancelled()) return;
        if (encoderRef.current === encoder) encoderRef.current = null;

        // ── Step 4b: GIF palette transcode or audio mux ───────────
        if (effectiveOutputFormat === 'gif') {
          setPhase('Generating GIF palette…');
          const videoOnly =
            outputBytes instanceof Blob
              ? new Uint8Array(await outputBytes.arrayBuffer())
              : outputBytes instanceof Uint8Array
                ? outputBytes
                : new Uint8Array(outputBytes);
          if (cancelled()) return;
          const gifAbort = new AbortController();
          gifAbortRef.current = gifAbort;
          try {
            outputBytes = await transcodeMp4ToGifWithFfmpegWasm(
              videoOnly,
              { width, height, loop: 0 },
              config.ffmpegWasm,
              gifAbort.signal,
            );
          } finally {
            if (gifAbortRef.current === gifAbort) gifAbortRef.current = null;
          }
        } else if (useFfmpegAudio && renderedAudio) {
          // Video is finalized; add audio in a single copy-video pass.
          setPhase('Muxing audio…');
          try {
            const wav = audioBufferToWav(renderedAudio);
            const videoOnly =
              outputBytes instanceof Blob
                ? new Uint8Array(await outputBytes.arrayBuffer())
                : outputBytes instanceof Uint8Array
                  ? outputBytes
                  : new Uint8Array(outputBytes);
            if (cancelled()) return;
            outputBytes = await muxAudioWithFfmpegWasm(
              videoOnly,
              wav,
              audioBitrate,
              config.ffmpegWasm,
            );
            audioIncludedLocal = true;
          } catch (audioErr: unknown) {
            audioIncludedLocal = false;
            audioReasonLocal = `Audio muxing failed: ${
              audioErr instanceof Error ? audioErr.message : String(audioErr)
            }`;
            if (audioPolicy === 'require') throw new Error(audioReasonLocal);
          }
        }

        if (cancelled()) return;

        // ── Step 5: Create download URL ───────────────────────────
        const mimeType = effectiveOutputFormat === 'gif' ? 'image/gif' : 'video/mp4';
        // The main MP4 path is already a Blob over exact-sized streamed
        // chunks. Byte-based fallbacks are normalized because ffmpeg.wasm may
        // return a view over SharedArrayBuffer.
        const blob =
          outputBytes instanceof Blob
            ? outputBytes
            : new Blob(
                [
                  outputBytes instanceof Uint8Array
                    ? outputBytes.slice()
                    : new Uint8Array(outputBytes),
                ],
                { type: mimeType },
              );
        const url = URL.createObjectURL(blob);
        downloadUrlRef.current = url;

        setDownloadUrl(url);
        setOutputBlob(blob);
        setFileSize(blob.size);
        setAudioIncluded(audioIncludedLocal);
        setAudioSkippedReason(
          effectiveOutputFormat === 'gif' || audioIncludedLocal ? null : audioReasonLocal,
        );
        setState('complete');
        setProgress(100);
        setPhase('Export complete');
        setEstimatedRemaining(0);
        if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);

        // Clean up
        frameCapture.destroy();
      } catch (err: unknown) {
        if (cancelled()) return;
        if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
        const message = err instanceof Error ? err.message : String(err);
        setState('error');
        setError(message);
        setPhase('Export failed');

        // Clean up on error
        if (encoderRef.current) {
          encoderRef.current.close();
          encoderRef.current = null;
        }
        gifAbortRef.current?.abort();
        gifAbortRef.current = null;
        frameCapture.destroy();
      } finally {
        finishRun();
      }
    },
    [frameCapture, cancel, releaseWakeLock],
  );

  return {
    state,
    progress,
    phase,
    currentFrameTime,
    processingFps,
    duration,
    outputFormat,
    backend,
    downloadUrl,
    outputBlob,
    fileSize,
    audioIncluded,
    audioSkippedReason,
    error,
    elapsed,
    estimatedRemaining,
    startExport,
    cancel,
    reset,
  };
}
