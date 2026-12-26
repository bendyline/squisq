/**
 * useMediaRecorder
 *
 * React wrapper around `MediaRecorder` that handles stream acquisition,
 * the recorder lifecycle, and produces a single `Blob` on stop. Selects
 * a browser-supported MIME type via {@link resolveFormat}.
 *
 * The `'screen+camera'` source is the one exception to "one stream, one
 * blob": it drives TWO `MediaRecorder`s in lockstep (screen + system audio
 * on the primary lane, camera + mic on a secondary lane), because a single
 * recorder can only hold one video track. The secondary lane surfaces as
 * {@link UseMediaRecorderResult.camera}; every other source leaves it null.
 * The two lanes' start skew is measured (`cameraOffsetSec`) so the composed
 * playback can line the presenter bubble up with the screen.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useScreenWakeLock } from '@bendyline/squisq-react';
import { resolveMaxRecordingBytes } from '../recordingLimits.js';
import {
  resolveFormat,
  supportsMediaRecorder,
  type CaptureKind,
  type ResolvedFormat,
} from '../formats.js';
import { requestMicStream } from '../sources/micStream.js';
import { requestCameraStream } from '../sources/cameraStream.js';
import { openScreenStream, type ScreenStreamHandle } from '../sources/screenStream.js';
import type { ScreenCaptureRegion } from '../sources/screenRegion.js';
import { requestSystemAudioStream, mixSystemAudio } from '../sources/systemAudioStream.js';

/**
 * Which capture source to use. `screen+mic` mixes the microphone into the
 * screen stream (one file); `screen+camera` records screen and camera as two
 * separate files in lockstep.
 */
export type RecorderSource = 'mic' | 'camera' | 'screen' | 'screen+mic' | 'screen+camera';
export type RecorderAudioBitrateMode = 'constant' | 'variable';

/**
 * MediaRecorder options standardized after the DOM library fields currently
 * shipped by TypeScript. They are passed through only when explicitly set.
 */
export interface RecorderExtendedMediaOptions {
  audioBitrateMode?: RecorderAudioBitrateMode;
  videoKeyFrameIntervalDuration?: number;
  videoKeyFrameIntervalCount?: number;
}

/** Discriminated state describing what the recorder is currently doing. */
export type RecorderState =
  'idle' | 'requesting' | 'ready' | 'recording' | 'stopping' | 'stopped' | 'error';

/**
 * The camera companion lane, present only for `source === 'screen+camera'`
 * (null for every other source). Its `blob` is null until the take stops.
 */
export interface RecorderCameraLane {
  /** Camera stream (video + mic when requested); inactive after stop, null after teardown. */
  stream: MediaStream | null;
  /** Final camera `Blob` after `stop()` resolves, or null while recording. */
  blob: Blob | null;
  /** MIME type of the camera lane (shares the video format with the screen lane). */
  mimeType: string | null;
  /** File extension matching `mimeType` (e.g. `.webm`). */
  extension: string | null;
}

export interface UseMediaRecorderOptions {
  /** Optional crop applied to the screen lane before preview and encoding. */
  screenRegion?: ScreenCaptureRegion;
  /**
   * Combined byte threshold for automatically stopping every capture lane.
   * Defaults to 900 MiB. Browser chunk delivery can be delayed, so the final
   * blobs may exceed this threshold; all bytes are retained for recovery.
   */
  maxRecordingBytes?: number;
  /** Which capture pipeline to use (default: `'mic'`). */
  source?: RecorderSource;
  /**
   * Preferred MIME type override. When the browser supports it, this
   * wins over the default candidate list. When unset (or unsupported),
   * the hook probes a built-in priority list.
   */
  mimeType?: string;
  /**
   * Video track constraints for camera sources. Also used for screen capture
   * when `screenVideoConstraints` is omitted, preserving the original API.
   */
  videoConstraints?: MediaTrackConstraints | boolean;
  /**
   * Display-video constraints for screen sources. Keeping this independent
   * lets a dual screen+camera take request different dimensions/aspect ratios
   * for each lane.
   */
  screenVideoConstraints?: MediaTrackConstraints | boolean;
  /** Audio-track constraints specific to getDisplayMedia system audio. */
  screenAudioConstraints?: MediaTrackConstraints;
  /** Audio track constraints for mic / camera / screen+mic sources. */
  audioConstraints?: MediaTrackConstraints | boolean;
  /**
   * Bits-per-second hint passed to `MediaRecorder`. Most browsers cap to
   * reasonable defaults internally; leaving this undefined is usually
   * fine.
   */
  bitsPerSecond?: number;
  /** Audio bitrate hint passed to `MediaRecorder`. */
  audioBitsPerSecond?: number;
  /** Video bitrate hint passed to `MediaRecorder`. */
  videoBitsPerSecond?: number;
  /** Constant/variable audio encoder preference, when supported. */
  audioBitrateMode?: RecorderAudioBitrateMode;
  /** Requested milliseconds between video keyframes. Mutually exclusive with count. */
  videoKeyFrameIntervalDuration?: number;
  /** Requested frames between video keyframes. Mutually exclusive with duration. */
  videoKeyFrameIntervalCount?: number;
  /**
   * Whether to capture system (tab/monitor) audio. Browser support is limited
   * (desktop Chromium only); when unsupported the resulting stream simply omits
   * it. How it is obtained depends on the source:
   * - `'screen'` / `'screen+mic'` / `'screen+camera'` — folded into the screen
   *   lane's `getDisplayMedia` (rides the SCREEN file for the dual source).
   * - `'mic'` / `'camera'` — captured via a SEPARATE `getDisplayMedia` whose
   *   video is discarded, then mixed into the mic/camera file. The browser still
   *   shows the screen/tab picker (audio-only display capture isn't allowed).
   */
  systemAudio?: boolean;
  /**
   * For `source === 'camera'`, whether to include the microphone track.
   * Defaults to `true` (camera + mic). Set `false` to capture silent
   * video. Ignored for `'mic'`/`'screen'`/`'screen+mic'`, whose mic
   * handling is encoded in the source itself. For `'screen+camera'` this
   * gates the microphone on the CAMERA lane (the screen lane never carries
   * the mic — system audio rides it instead).
   */
  includeMicrophone?: boolean;
}

export interface UseMediaRecorderResult {
  /** Bytes received across all capture lanes, including the final flush. */
  recordedBytes: number;
  /** Effective byte threshold for this recorder. */
  maxRecordingBytes: number;
  /** Whether the recorder automatically stopped after reaching its byte threshold. */
  limitReached: boolean;
  /** Current recorder state. */
  state: RecorderState;
  /** `MediaStream` acquired by `request()`; live during preview/recording and
   * inactive after stop. For `'screen+camera'` this is the SCREEN stream (see
   * `camera` for the other). */
  stream: MediaStream | null;
  /** Final `Blob` after `stop()` resolves, or `null` while recording. For
   * `'screen+camera'` this is the SCREEN file. */
  blob: Blob | null;
  /** MIME type the recorder actually used (after `request()`). */
  mimeType: string | null;
  /** File extension matching `mimeType` (e.g. `.webm`). */
  extension: string | null;
  /** Suggested container directory (`'audio'` for mic, `'video'` for camera/screen). */
  directory: 'audio' | 'video' | null;
  /** Milliseconds elapsed since `start()` was called. Updates ~10× per second while recording. */
  durationMs: number;
  /**
   * Milliseconds since `start()`, read at the moment of the call — or null
   * when no take is rolling.
   *
   * The companion of `durationMs`, for callers that need to STAMP an event
   * rather than display a clock. `durationMs` is a 10 Hz state value and so
   * lags by up to one tick, which is fine for a readout but not for recording
   * when the presenter advanced a slide.
   */
  getElapsedMs: () => number | null;
  /** Most recent error, if any. */
  error: Error | null;
  /**
   * The camera companion lane for `source === 'screen+camera'`, else null.
   * Its `blob` lands together with the primary `blob` when `stop()` resolves.
   */
  camera: RecorderCameraLane | null;
  /**
   * Camera onstart minus screen onstart, in seconds (positive = camera
   * started later). Null until both lanes have reported `onstart`, and for
   * every non-dual source.
   */
  cameraOffsetSec: number | null;
  /**
   * Acquire the stream and prepare a `MediaRecorder`. After this resolves
   * the hook is in `'ready'` state and a `<video>`/`<audio>` element can
   * preview `stream`. Call `start()` to begin recording.
   */
  request: () => Promise<void>;
  /** Start recording. Must be called from `'ready'`. */
  start: () => void;
  /**
   * Stop recording and resolve with the resulting `Blob`. Safe to call
   * from `'recording'`; a no-op from any other state (resolves with the
   * existing `blob`, or `null`). Once the take has flushed, all capture
   * tracks are stopped so browser sharing / camera / microphone indicators
   * do not remain active during review.
   */
  stop: () => Promise<Blob | null>;
  /**
   * Tear everything down — stops the recorder if running, releases all
   * tracks, disposes the AudioContext mixer (if any), and returns to
   * `'idle'`. Always safe to call.
   */
  cancel: () => void;
  /** Clear the current take. A new permission request may be needed before re-recording. */
  reset: () => void;
}

/** The screen + camera pair acquired for a `'screen+camera'` take. */
interface DualStreams {
  screen: ScreenStreamHandle;
  camera: MediaStream;
}

/**
 * A live secondary (camera) recorder lane. Only populated for
 * `'screen+camera'`; nulled by {@link useMediaRecorder}'s teardown paths.
 */
interface SecondaryLane {
  recorder: MediaRecorder;
  chunks: Blob[];
  stream: MediaStream;
  format: ResolvedFormat;
}

function stopTracks(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Acquire the right stream for a single-stream source. Returns the stream
 * plus an optional `dispose` callback for sources that own auxiliary
 * resources (e.g. the screen+mic AudioContext mixer). `onGranted` gets every
 * stream the browser grants: a source may still wait for a second permission
 * while the first capture is already live.
 */
async function acquireStream(
  source: Exclude<RecorderSource, 'screen+camera'>,
  opts: UseMediaRecorderOptions,
  onGranted: (stream: MediaStream) => void,
): Promise<{ stream: MediaStream; dispose: () => void }> {
  const micConstraints =
    typeof opts.audioConstraints === 'object' ? opts.audioConstraints : undefined;
  if (source === 'screen' || source === 'screen+mic') {
    return openScreenStream(
      {
        video: opts.screenVideoConstraints ?? opts.videoConstraints ?? true,
        crop: opts.screenRegion,
        systemAudio: opts.systemAudio ?? false,
        systemAudioConstraints: opts.screenAudioConstraints,
        includeMicrophone: source === 'screen+mic',
        microphoneConstraints: micConstraints,
      },
      onGranted,
    );
  }
  // System audio only comes from a display capture — take it FIRST (it needs
  // the click's transient activation), then the mic or camera, then mix.
  const systemAudio = opts.systemAudio
    ? await requestSystemAudioStream(opts.screenAudioConstraints)
    : null;
  if (systemAudio) onGranted(systemAudio);
  const base =
    source === 'mic'
      ? await requestMicStream(micConstraints)
      : await requestCameraStream({
          video: opts.videoConstraints ?? true,
          audio: opts.includeMicrophone === false ? false : (opts.audioConstraints ?? true),
        });
  onGranted(base);
  return systemAudio ? mixSystemAudio(base, systemAudio) : { stream: base, dispose: () => {} };
}

/**
 * Acquire the screen + camera pair for `'screen+camera'`. Screen is taken
 * FIRST — `getDisplayMedia` needs transient user activation, which the
 * Start-preview click still holds on the first await — then the camera via
 * `getUserMedia` (no activation needed). The screen lane never mixes the mic
 * (`includeMicrophone: false`): the microphone rides the camera lane, system
 * audio rides the screen lane, so no AudioContext mix is involved.
 *
 * `isStale()` is checked after each await so a superseded request releases
 * whatever it took. A camera denial after the screen was granted releases the
 * screen capture before rethrowing, so the user isn't left with a stranded
 * screen-share indicator.
 */
async function acquireDualStreams(
  opts: UseMediaRecorderOptions,
  onGranted: (stream: MediaStream) => void,
  isStale: () => boolean,
): Promise<DualStreams | null> {
  const screen = await openScreenStream(
    {
      crop: opts.screenRegion,
      video: opts.screenVideoConstraints ?? opts.videoConstraints ?? true,
      systemAudio: opts.systemAudio ?? false,
      systemAudioConstraints: opts.screenAudioConstraints,
      includeMicrophone: false,
    },
    onGranted,
  );
  const releaseScreen = () => {
    stopTracks(screen.stream);
    screen.dispose();
  };
  if (isStale()) {
    releaseScreen();
    return null;
  }

  let camera: MediaStream;
  try {
    camera = await requestCameraStream({
      video: opts.videoConstraints ?? true,
      audio: opts.includeMicrophone === false ? false : (opts.audioConstraints ?? true),
    });
  } catch (err: unknown) {
    releaseScreen();
    throw err;
  }
  onGranted(camera);
  if (isStale()) {
    releaseScreen();
    return null;
  }
  return { screen, camera };
}

/** How long a failed recorder gets to send its `stop` event before the take ends without it. */
const STOP_EVENT_TIMEOUT_MS = 2000;

function laneBlob(recorder: MediaRecorder, chunks: Blob[]): Blob {
  // The recorded MIME type is authoritative once data is in hand: some
  // browsers down-negotiate the format (e.g. drop the codec hint).
  return new Blob(chunks, {
    type: recorder.mimeType || chunks[0]?.type || 'application/octet-stream',
  });
}

/**
 * Returns the kind of capture that the given source produces. Exposed
 * separately from {@link useMediaRecorder} so non-React callers
 * (e.g. headless tests) can resolve a format up front.
 */
export function getCaptureKind(source: RecorderSource): CaptureKind {
  return source === 'mic' ? 'audio' : 'video';
}

export function useMediaRecorder(options: UseMediaRecorderOptions = {}): UseMediaRecorderResult {
  const [state, setState] = useState<RecorderState>('idle');
  // Keep the screen on while a capture is live. Nobody touches the screen
  // during a take, and on a phone auto-lock backgrounds the app and ends it.
  useScreenWakeLock(
    state === 'requesting' || state === 'ready' || state === 'recording' || state === 'stopping',
  );
  const [recordedBytes, setRecordedBytes] = useState(0);
  const [limitReached, setLimitReached] = useState(false);
  const recordedBytesRef = useRef(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [format, setFormat] = useState<ResolvedFormat | null>(null);
  const [durationMs, setDurationMs] = useState(0);
  const [error, setError] = useState<Error | null>(null);
  const [camera, setCamera] = useState<RecorderCameraLane | null>(null);
  const [cameraOffsetSec, setCameraOffsetSec] = useState<number | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  // Every stream the browser granted since the last teardown. Some are only
  // inputs of the stream that is recorded, or wait for a second permission.
  const grantedRef = useRef<MediaStream[]>([]);
  const chunksRef = useRef<Blob[]>([]);
  const disposeStreamRef = useRef<(() => void) | null>(null);
  const startTimestampRef = useRef<number | null>(null);
  const tickerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopResolversRef = useRef<Array<(blob: Blob | null) => void>>([]);
  const stopPromiseRef = useRef<Promise<Blob | null> | null>(null);
  const requestPromiseRef = useRef<Promise<void> | null>(null);
  const lifecycleRef = useRef(0);

  // Dual-lane (screen+camera) machinery. `secondaryRef` holds the camera
  // recorder. The start-ms refs measure the lanes' skew (`cameraOffsetSec`).
  const secondaryRef = useRef<SecondaryLane | null>(null);
  // Recorders whose `stop` event has arrived, so their last chunk is in hand.
  const flushedRef = useRef(new Set<MediaRecorder>());
  const failedRef = useRef(false);
  const primaryStartMsRef = useRef<number | null>(null);
  const secondaryStartMsRef = useRef<number | null>(null);

  // `stateRef` mirrors `state` synchronously so the screen-track `ended`
  // handler (fired by the browser's "Stop sharing" button, between renders)
  // can read the current state; `stopFnRef`/`cancelFnRef` give it the latest
  // callbacks without re-binding the track listener each render.
  const stateRef = useRef<RecorderState>('idle');
  const stopFnRef = useRef<(() => Promise<Blob | null>) | null>(null);
  const cancelFnRef = useRef<(() => void) | null>(null);

  const transition = useCallback((next: RecorderState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  // Stable copy of options for callbacks that read them late. Re-evaluated
  // each render, but each callback closes over the ref so we don't have
  // to recreate them on every options change.
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const clearTicker = useCallback(() => {
    if (tickerRef.current !== null) {
      clearInterval(tickerRef.current);
      tickerRef.current = null;
    }
  }, []);

  // End every live capture without discarding the completed take or the
  // stream objects that describe it. Keeping those inactive stream objects
  // lets review/save code inspect which tracks were recorded, while stopping
  // the tracks themselves dismisses the browser's screen-sharing banner and
  // camera/microphone indicators.
  const deactivateCapture = useCallback(() => {
    for (const stream of grantedRef.current.splice(0)) stopTracks(stream);
    stopTracks(recorderRef.current?.stream);
    stopTracks(secondaryRef.current?.stream);
    disposeStreamRef.current?.();
    disposeStreamRef.current = null;
  }, []);

  // Release the camera lane: detach handlers, stop the recorder and the
  // camera tracks, and reset the join/skew state.
  const releaseSecondary = useCallback(() => {
    const lane = secondaryRef.current;
    secondaryRef.current = null;
    if (lane) {
      if (lane.recorder.state !== 'inactive') {
        try {
          lane.recorder.ondataavailable = null;
          lane.recorder.onstart = null;
          lane.recorder.onstop = null;
          lane.recorder.onerror = null;
          lane.recorder.stop();
        } catch {
          // Already stopping — we're tearing down anyway.
        }
      }
      stopTracks(lane.stream);
    }
    primaryStartMsRef.current = null;
    secondaryStartMsRef.current = null;
    setCamera(null);
    setCameraOffsetSec(null);
  }, []);

  const resetByteCount = useCallback(() => {
    recordedBytesRef.current = 0;
    setRecordedBytes(0);
    setLimitReached(false);
  }, []);

  const recordChunk = useCallback((data: Blob, chunks: Blob[]) => {
    if (data.size === 0) return;
    // Retain the complete encoder output, including every final flush chunk.
    chunks.push(data);
    recordedBytesRef.current += data.size;
    setRecordedBytes(recordedBytesRef.current);
    if (
      stateRef.current === 'recording' &&
      recordedBytesRef.current >= resolveMaxRecordingBytes(optionsRef.current.maxRecordingBytes)
    ) {
      setLimitReached(true);
      void stopFnRef.current?.();
    }
  }, []);

  /** Assemble the take once every lane has delivered its last chunk. */
  const finishTake = useCallback(() => {
    const rec = recorderRef.current;
    const lane = secondaryRef.current;
    if (!rec || stateRef.current !== 'stopping') return;
    if (!flushedRef.current.has(rec) || (lane && !flushedRef.current.has(lane.recorder))) return;
    let takeBlob: Blob | null = null;
    // A recorder that failed after recording something still leaves a take to save.
    if (!failedRef.current || recordedBytesRef.current > 0) {
      takeBlob = laneBlob(rec, chunksRef.current);
      setBlob(takeBlob);
      if (lane) {
        const cameraBlob = laneBlob(lane.recorder, lane.chunks);
        lane.chunks = [];
        setCamera({
          stream: lane.stream,
          blob: cameraBlob,
          mimeType: lane.format.mimeType || cameraBlob.type,
          extension: lane.format.extension,
        });
        const p = primaryStartMsRef.current;
        const c = secondaryStartMsRef.current;
        setCameraOffsetSec(p != null && c != null ? (c - p) / 1000 : null);
      }
    }
    chunksRef.current = [];
    deactivateCapture();
    transition(takeBlob ? 'stopped' : 'error');
    stopResolversRef.current.splice(0).forEach((resolve) => resolve(takeBlob));
    stopPromiseRef.current = null;
  }, [deactivateCapture, transition]);

  /** Wire the events that end a lane, whether we stopped it or the browser did. */
  const bindLaneEnd = useCallback(
    (rec: MediaRecorder, lifecycle: number) => {
      const isCurrent = () =>
        lifecycle === lifecycleRef.current &&
        (recorderRef.current === rec || secondaryRef.current?.recorder === rec);
      const flushed = () => {
        if (!isCurrent()) return;
        flushedRef.current.add(rec);
        // A recorder stops itself when its device goes away. Losing the camera
        // of a dual take leaves the screen recording.
        if (stateRef.current === 'recording' && recorderRef.current === rec) {
          void stopFnRef.current?.();
        }
        finishTake();
      };
      rec.onstop = flushed;
      rec.onerror = (event) => {
        if (!isCurrent()) return;
        const detail = (event as unknown as { error?: DOMException }).error;
        setError(detail instanceof Error ? detail : new Error('Recorder error'));
        failedRef.current = true;
        void stopFnRef.current?.();
        // WebKit reports a failed start without a `stop` event after it.
        setTimeout(flushed, STOP_EVENT_TIMEOUT_MS);
      };
    },
    [finishTake],
  );

  const reset = useCallback(() => {
    resetByteCount();
    setBlob(null);
    setDurationMs(0);
    setError(null);
    chunksRef.current = [];
    startTimestampRef.current = null;
    clearTicker();
    // Clear a prior take's camera blob but keep the live lane so "record
    // again" doesn't have to re-acquire the camera.
    setCamera((prev) => (prev ? { ...prev, blob: null } : null));
    setCameraOffsetSec(null);
    // If a stream is still live from a prior `request()`, hop back to
    // `'ready'` so the UI can offer "record again" without the caller
    // having to re-acquire permissions. Otherwise drop to `'idle'`. For a
    // dual take the camera lane must ALSO still be live — a "Stop sharing"
    // that killed the screen would otherwise strand the camera indicator.
    const rec = recorderRef.current;
    const secondaryLive = !secondaryRef.current || secondaryRef.current.stream.active;
    // A take still stopping is dropped with its capture: its last events are on their way.
    const stopping = stateRef.current === 'stopping';
    if (!stopping && rec && rec.state === 'inactive' && rec.stream.active && secondaryLive) {
      transition('ready');
    } else {
      cancelFnRef.current?.();
    }
  }, [clearTicker, resetByteCount, transition]);

  const cancel = useCallback(() => {
    resetByteCount();
    lifecycleRef.current += 1;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.ondataavailable = null;
        rec.onstart = null;
        rec.onstop = null;
        rec.onerror = null;
        rec.stop();
      } catch {
        // Ignore — we're tearing down anyway.
      }
    }
    // Before the refs go, and never from a state updater: the owner may
    // unmount in this same update, and React then runs no updater.
    deactivateCapture();
    recorderRef.current = null;
    setStream(null);
    releaseSecondary();
    clearTicker();
    chunksRef.current = [];
    startTimestampRef.current = null;
    // Any in-flight stop() promises won't get a blob.
    stopResolversRef.current.splice(0).forEach((resolve) => resolve(null));
    stopPromiseRef.current = null;
    requestPromiseRef.current = null;
    setBlob(null);
    setDurationMs(0);
    setError(null);
    transition('idle');
  }, [clearTicker, deactivateCapture, releaseSecondary, resetByteCount, transition]);

  const request = useCallback(async () => {
    if (requestPromiseRef.current) return requestPromiseRef.current;
    if (recorderRef.current?.stream.active) return;
    if (!supportsMediaRecorder()) {
      const err = new Error('MediaRecorder is not supported in this environment.');
      setError(err);
      transition('error');
      throw err;
    }
    const lifecycle = ++lifecycleRef.current;
    const hold = (granted: MediaStream) => {
      if (lifecycle === lifecycleRef.current) grantedRef.current.push(granted);
      else stopTracks(granted);
    };
    const requestPromise = (async () => {
      setError(null);
      transition('requesting');
      let acquired: { stream: MediaStream; dispose: () => void } | null = null;
      let dual: DualStreams | null = null;
      try {
        const source = optionsRef.current.source ?? 'mic';
        const resolved = resolveFormat(getCaptureKind(source), optionsRef.current.mimeType);
        const recorderOptions: MediaRecorderOptions & RecorderExtendedMediaOptions = {};
        if (resolved.mimeType) recorderOptions.mimeType = resolved.mimeType;
        if (optionsRef.current.bitsPerSecond) {
          recorderOptions.bitsPerSecond = optionsRef.current.bitsPerSecond;
        }
        if (optionsRef.current.audioBitsPerSecond) {
          recorderOptions.audioBitsPerSecond = optionsRef.current.audioBitsPerSecond;
        }
        if (optionsRef.current.videoBitsPerSecond) {
          recorderOptions.videoBitsPerSecond = optionsRef.current.videoBitsPerSecond;
        }
        if (optionsRef.current.audioBitrateMode) {
          recorderOptions.audioBitrateMode = optionsRef.current.audioBitrateMode;
        }
        if (optionsRef.current.videoKeyFrameIntervalDuration) {
          recorderOptions.videoKeyFrameIntervalDuration =
            optionsRef.current.videoKeyFrameIntervalDuration;
        } else if (optionsRef.current.videoKeyFrameIntervalCount) {
          recorderOptions.videoKeyFrameIntervalCount =
            optionsRef.current.videoKeyFrameIntervalCount;
        }

        if (source === 'screen+camera') {
          dual = await acquireDualStreams(
            optionsRef.current,
            hold,
            () => lifecycle !== lifecycleRef.current,
          );
          if (!dual) return; // stale — acquireDualStreams already released everything
          const { screen, camera: cameraStream } = dual;

          const primary = new MediaRecorder(screen.stream, recorderOptions);
          const secondary = new MediaRecorder(cameraStream, recorderOptions);

          primary.ondataavailable = (e) => {
            if (lifecycle !== lifecycleRef.current || recorderRef.current !== primary) return;
            if (e.data) recordChunk(e.data, chunksRef.current);
          };
          primary.onstart = () => {
            primaryStartMsRef.current = performance.now();
          };
          bindLaneEnd(primary, lifecycle);

          secondary.ondataavailable = (e) => {
            const lane = secondaryRef.current;
            if (lifecycle !== lifecycleRef.current || lane?.recorder !== secondary) return;
            if (e.data) recordChunk(e.data, lane.chunks);
          };
          secondary.onstart = () => {
            secondaryStartMsRef.current = performance.now();
          };
          bindLaneEnd(secondary, lifecycle);

          recorderRef.current = primary;
          disposeStreamRef.current = screen.dispose;
          secondaryRef.current = {
            recorder: secondary,
            chunks: [],
            stream: cameraStream,
            format: resolved,
          };

          // Auto-stop the whole take when the user ends the screen share via
          // the browser's own "Stop sharing" affordance (fires `ended` on the
          // display video track — never for our own `track.stop()`).
          const [screenTrack] = screen.stream.getVideoTracks();
          if (screenTrack) {
            screenTrack.onended = () => {
              if (lifecycle !== lifecycleRef.current) return;
              if (stateRef.current === 'recording') void stopFnRef.current?.();
              else if (stateRef.current === 'ready') cancelFnRef.current?.();
            };
          }

          setStream(screen.stream);
          setCamera({
            stream: cameraStream,
            blob: null,
            mimeType: resolved.mimeType || null,
            extension: resolved.extension,
          });
          setFormat(resolved);
          setBlob(null);
          setDurationMs(0);
          setCameraOffsetSec(null);
          transition('ready');
          dual = null; // ownership transferred to the refs
          return;
        }

        acquired = await acquireStream(source, optionsRef.current, hold);
        const { stream: nextStream, dispose } = acquired;
        if (lifecycle !== lifecycleRef.current) {
          stopTracks(nextStream);
          dispose();
          return;
        }
        const recorder = new MediaRecorder(nextStream, recorderOptions);

        recorder.ondataavailable = (e) => {
          if (lifecycle !== lifecycleRef.current || recorderRef.current !== recorder) return;
          if (e.data) recordChunk(e.data, chunksRef.current);
        };
        bindLaneEnd(recorder, lifecycle);

        recorderRef.current = recorder;
        disposeStreamRef.current = dispose;
        if (source === 'screen' || source === 'screen+mic') {
          const [screenTrack] = nextStream.getVideoTracks();
          if (screenTrack)
            screenTrack.onended = () => {
              if (lifecycle !== lifecycleRef.current) return;
              if (stateRef.current === 'recording') void stopFnRef.current?.();
              else if (stateRef.current === 'ready') cancelFnRef.current?.();
            };
        } else {
          // Chromium can keep a recorder running after its device is gone.
          for (const track of nextStream.getTracks()) {
            track.onended = () => {
              if (lifecycle !== lifecycleRef.current || nextStream.active) return;
              void stopFnRef.current?.();
            };
          }
        }
        // An earlier screen and camera take leaves its camera part behind.
        releaseSecondary();
        setStream(nextStream);
        setFormat(resolved);
        setBlob(null);
        setDurationMs(0);
        transition('ready');
        acquired = null;
      } catch (err: unknown) {
        acquired?.dispose();
        dual?.screen.dispose();
        const normalized = err instanceof Error ? err : new Error('Stream acquisition failed');
        if (lifecycle === lifecycleRef.current) {
          deactivateCapture();
          setError(normalized);
          transition('error');
        }
        throw normalized;
      } finally {
        if (lifecycle === lifecycleRef.current) requestPromiseRef.current = null;
      }
    })();
    requestPromiseRef.current = requestPromise;
    return requestPromise;
  }, [bindLaneEnd, deactivateCapture, recordChunk, releaseSecondary, transition]);

  const start = useCallback(() => {
    const rec = recorderRef.current;
    if (!rec) {
      const err = new Error('Recorder is not ready. Call request() first.');
      setError(err);
      transition('error');
      return;
    }
    if (rec.state === 'recording') return;
    resetByteCount();
    chunksRef.current = [];
    flushedRef.current.clear();
    failedRef.current = false;
    if (secondaryRef.current) secondaryRef.current.chunks = [];
    setBlob(null);
    setDurationMs(0);
    setCamera((prev) => (prev ? { ...prev, blob: null } : null));
    setCameraOffsetSec(null);
    primaryStartMsRef.current = null;
    secondaryStartMsRef.current = null;
    startTimestampRef.current = Date.now();
    try {
      rec.start(1000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err : new Error('Failed to start recorder'));
      deactivateCapture();
      transition('error');
      return;
    }
    const secondary = secondaryRef.current;
    if (secondary) {
      try {
        secondary.recorder.start(1000);
      } catch (err: unknown) {
        // Primary is already recording; unwind it so we don't strand a
        // half-started dual take.
        try {
          rec.stop();
        } catch {
          // ignore
        }
        setError(err instanceof Error ? err : new Error('Failed to start camera recorder'));
        deactivateCapture();
        transition('error');
        return;
      }
    }
    transition('recording');
    clearTicker();
    tickerRef.current = setInterval(() => {
      if (startTimestampRef.current !== null) {
        setDurationMs(Date.now() - startTimestampRef.current);
      }
    }, 100);
  }, [clearTicker, deactivateCapture, resetByteCount, transition]);

  /**
   * A callback rather than a returned `startedAtMs` value: the start timestamp
   * lives in a ref, and reading a ref during render is only safe here by
   * coincidence (every mutation happens to coincide with a state transition).
   */
  const getElapsedMs = useCallback((): number | null => {
    if (stateRef.current !== 'recording') return null;
    const startedAt = startTimestampRef.current;
    return startedAt === null ? null : Math.max(0, Date.now() - startedAt);
  }, []);

  const stop = useCallback((): Promise<Blob | null> => {
    if (stopPromiseRef.current) return stopPromiseRef.current;
    const rec = recorderRef.current;
    // Not `rec.state`: a recorder the browser stopped itself is already
    // inactive, and its take still has to be assembled.
    if (!rec || stateRef.current !== 'recording') {
      return Promise.resolve(blob);
    }
    transition('stopping');
    clearTicker();
    if (startTimestampRef.current !== null) {
      setDurationMs(Math.max(0, Date.now() - startTimestampRef.current));
    }
    const stopPromise = new Promise<Blob | null>((resolve) => {
      stopResolversRef.current.push(resolve);
      for (const lane of [rec, secondaryRef.current?.recorder]) {
        if (!lane || lane.state === 'inactive') continue;
        try {
          lane.stop();
        } catch (err: unknown) {
          // No `stop` event will follow; finish with the chunks already received.
          setError(err instanceof Error ? err : new Error('Failed to stop recorder'));
          flushedRef.current.add(lane);
        }
      }
      finishTake();
    });
    stopPromiseRef.current = stopPromise;
    void stopPromise.finally(() => {
      if (stopPromiseRef.current === stopPromise) stopPromiseRef.current = null;
    });
    return stopPromise;
  }, [blob, clearTicker, finishTake, transition]);

  // Keep the latest stop/cancel callbacks reachable from the screen-track
  // `ended` handler, which is bound once at request() time.
  useEffect(() => {
    stopFnRef.current = stop;
    cancelFnRef.current = cancel;
  });

  // Unmounting ends the capture too, so no camera light or sharing indicator
  // outlives the component.
  useEffect(() => cancel, [cancel]);

  return {
    recordedBytes,
    maxRecordingBytes: resolveMaxRecordingBytes(options.maxRecordingBytes),
    limitReached,
    state,
    stream,
    blob,
    mimeType: format?.mimeType || blob?.type || null,
    extension: format?.extension ?? null,
    directory: format?.directory ?? null,
    durationMs,
    getElapsedMs,
    error,
    camera,
    cameraOffsetSec,
    request,
    start,
    stop,
    cancel,
    reset,
  };
}
