/**
 * VideoExportModal — Modal dialog for configuring and monitoring video export.
 *
 * States:
 *   configure → exporting (capturing + encoding) → complete | error
 *
 * Hosts may supply a resolved color scheme so this portaled dialog matches
 * the surface that opened it.
 */

import { useState, useCallback, useEffect, useId, useRef, type ReactNode } from 'react';
import { collectDocMediaClips } from '@bendyline/squisq/mediaEdit';
import type { Doc, MediaClip, MediaProvider } from '@bendyline/squisq/schemas';
import type { MediaEditRenderManager } from './mediaEdit/mediaEditRenderManager.js';
import type { VideoQuality, VideoOrientation } from '@bendyline/squisq-video';
import { useModalDialog, type CaptionMode } from '@bendyline/squisq-react';
import { safeAreaPadding } from './safeArea.js';
import { exportFileBaseName } from './exportFilename.js';
import {
  useVideoExport,
  type VideoExportConfig,
  type VideoExportFramePreview,
  type VideoOutputFormat,
} from './hooks/useVideoExport.js';

// ── Types ──────────────────────────────────────────────────────────

export interface VideoExportModalProps {
  /** The document to export */
  doc: Doc;
  /** @deprecated Has no effect: frames are captured from a live in-page DocPlayer. */
  playerScript?: string;
  /** Optional media provider for resolving images/audio */
  mediaProvider?: MediaProvider;
  /** Pre-collected images map (alternative to mediaProvider) */
  images?: Map<string, ArrayBuffer>;
  /** Pre-collected audio map */
  audio?: Map<string, ArrayBuffer>;
  /**
   * Processed-audio renders for media-edit recipes. Export waits for pending
   * renders, then mixes each edited clip's render instead of its original.
   */
  mediaEditRenders?: MediaEditRenderManager | null;
  /**
   * Seeds the modal's initial format, motion, quality, FPS, orientation, and
   * caption selections. It is merged (as a base) into the config passed to the
   * export hook, so a host can share one config shape with `useVideoExport`.
   * The individual `images`/`audio`/`mediaProvider` props still take precedence
   * over any matching key here.
   */
  defaultConfig?: Partial<VideoExportConfig>;
  /** Visual color scheme for the portaled dialog. Defaults to light. */
  colorScheme?: 'light' | 'dark';
  /** Optional host overrides for dialog surfaces, controls, status, and accent colors. */
  uiPalette?: Partial<VideoExportPalette>;
  /**
   * Name for the saved file, without its extension — typically the
   * document's title, or its file name when it has none. Made
   * filesystem-safe before use. Defaults to the doc's frontmatter `title`,
   * then its cover title (the top heading), then `document`.
   */
  fileBaseName?: string;
  /** Optional host save flow. Return false when the user cancels a picker. */
  saveOutput?: (blob: Blob, filename: string) => boolean | void | Promise<boolean | void>;
  /** Host-aware label for the completed export action. */
  saveActionLabel?: (format: VideoOutputFormat) => string;
  /** Host controls above the completed export’s Save button; disabled during saving. */
  saveOptions?: ReactNode;
  /** Called when the modal should close */
  onClose: () => void;
}

// ── Helpers ────────────────────────────────────────────────────

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}

function formatProcessingFps(framesPerSecond: number): string {
  return `${framesPerSecond.toFixed(2)} fps`;
}

function formatRealtimeMultiplier(processingFps: number, outputFps: number): string {
  return `${(processingFps / outputFps).toFixed(2)}× realtime`;
}

export function resolveVideoSaveActionLabel(
  format: VideoOutputFormat,
  formatter?: (format: VideoOutputFormat) => string,
): string {
  return formatter?.(format) ?? `Save ${format.toUpperCase()} to Downloads`;
}

/**
 * The saved file's name: the host's base name, else the doc's authored
 * frontmatter `title`, else its cover title (the top heading), else
 * `document`. No date is added; save pickers handle name clashes.
 */
export function videoExportFilename(
  doc: Doc,
  format: VideoOutputFormat,
  fileBaseName?: string,
): string {
  const frontmatterTitle = doc.frontmatter?.title;
  const base =
    exportFileBaseName(fileBaseName) ??
    exportFileBaseName(typeof frontmatterTitle === 'string' ? frontmatterTitle : undefined) ??
    exportFileBaseName(doc.startBlock?.title) ??
    'document';
  return `${base}.${format}`;
}

interface FailedAudioEdits {
  clips: MediaClip[];
  message: string;
}

/** The doc's clips whose audio edits could not be rendered, or null when there are none. */
function findFailedAudioEdits(doc: Doc, renders: MediaEditRenderManager): FailedAudioEdits | null {
  const clips = collectDocMediaClips(doc).filter(
    (clip) => renders.status(clip)?.state === 'failed',
  );
  if (clips.length === 0) return null;
  const files = [...new Set(clips.map((clip) => clip.src))].join(', ');
  const reason = renders.status(clips[0])?.error?.replace(/\.$/, '');
  return {
    clips,
    message: `The audio edits of ${files} could not be applied${reason ? ` (${reason})` : ''}.`,
  };
}

const FRAME_RATES = [
  { fps: 10, label: '10 fps — recommended for GIF' },
  { fps: 15, label: '15 fps — fast export' },
  { fps: 24, label: '24 fps — cinematic' },
  { fps: 30, label: '30 fps — smooth' },
];

const VIDEO_PRESETS = [
  {
    id: 'presentation',
    label: 'Presentation',
    description: 'Landscape video with smooth motion for presenting and sharing.',
    quality: 'normal',
    fps: 30,
    orientation: 'landscape',
    captionMode: 'off',
    animationsEnabled: true,
  },
  {
    id: 'social',
    label: 'Social portrait',
    description: 'Vertical video with large captions for phone viewing.',
    quality: 'normal',
    fps: 30,
    orientation: 'portrait',
    captionMode: 'social',
    animationsEnabled: true,
  },
  {
    id: 'small',
    label: 'Small file',
    description: 'Lower quality and less motion for a smaller file and faster export.',
    quality: 'draft',
    fps: 15,
    orientation: 'landscape',
    captionMode: 'off',
    animationsEnabled: false,
  },
] as const;

const FRAME_PREVIEW_INTERVAL = 15;
const FRAME_PREVIEW_WIDTH = 480;
const FRAME_PREVIEW_HEIGHT = 270;

/** Draw a source frame without stretching portrait or non-16:9 exports. */
export function drawVideoExportPreview(
  canvas: HTMLCanvasElement,
  source: VideoExportFramePreview['source'],
): void {
  const context = canvas.getContext('2d');
  if (!context || source.width <= 0 || source.height <= 0) return;

  context.fillStyle = '#000000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(canvas.width / source.width, canvas.height / source.height);
  const width = source.width * scale;
  const height = source.height * scale;
  context.drawImage(
    source,
    (canvas.width - width) / 2,
    (canvas.height - height) / 2,
    width,
    height,
  );
}

// ── Styles ─────────────────────────────────────────────────────────

export interface VideoExportPalette {
  overlay: string;
  surface: string;
  control: string;
  border: string;
  text: string;
  heading: string;
  label: string;
  muted: string;
  secondary: string;
  primary: string;
  primaryBorder: string;
  primaryText: string;
  success: string;
  danger: string;
}

const VIDEO_EXPORT_PALETTES: Record<'light' | 'dark', VideoExportPalette> = {
  light: {
    overlay: 'rgba(0, 0, 0, 0.5)',
    surface: '#FFFDF7',
    control: '#ffffff',
    border: '#c9b98a',
    text: '#4a3c1f',
    heading: '#2d2310',
    label: '#5a4a2a',
    muted: '#6f6044',
    secondary: '#E8DFC6',
    primary: '#8B6914',
    primaryBorder: '#7a5c10',
    primaryText: '#ffffff',
    success: '#2d6a10',
    danger: '#a03020',
  },
  dark: {
    overlay: 'rgba(2, 6, 23, 0.72)',
    surface: '#111827',
    control: '#0f172a',
    border: '#475569',
    text: '#e5e7eb',
    heading: '#f8fafc',
    label: '#cbd5e1',
    muted: '#94a3b8',
    secondary: '#1e293b',
    primary: '#8B6914',
    primaryBorder: '#d1a73b',
    primaryText: '#ffffff',
    success: '#86efac',
    danger: '#fca5a5',
  },
};

/** The panel keeps a 12px margin inside the device's safe areas. */
const overlayStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  boxSizing: 'border-box',
  padding: safeAreaPadding(12),
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 10000,
};

const modalStyle: React.CSSProperties = {
  position: 'relative',
  borderRadius: 0,
  boxSizing: 'border-box',
  padding: '20px clamp(12px, 4vw, 28px)',
  width: 'min(480px, 100%)',
  minWidth: 0,
  maxHeight: '100%',
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  boxShadow: '0 8px 32px rgba(0,0,0,0.18)',
  fontFamily: 'system-ui, -apple-system, sans-serif',
};

const titleStyle: React.CSSProperties = {
  margin: '0 0 16px 0',
  paddingRight: 32,
  fontSize: 18,
  fontWeight: 600,
};

const closeButtonStyle: React.CSSProperties = {
  position: 'absolute',
  top: 12,
  right: 12,
  width: 32,
  height: 32,
  padding: 0,
  border: 0,
  background: 'transparent',
  fontFamily: 'inherit',
  fontSize: 24,
  lineHeight: 1,
  cursor: 'pointer',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 500,
  marginBottom: 4,
};

const selectStyle: React.CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  minWidth: 0,
  padding: '6px 8px',
  fontSize: 13,
  fontFamily: 'inherit',
  borderRadius: 0,
  marginBottom: 12,
};

const buttonStyle: React.CSSProperties = {
  padding: '8px 20px',
  fontSize: 14,
  fontFamily: 'inherit',
  fontWeight: 500,
  cursor: 'pointer',
  borderRadius: 0,
};

const progressBarOuterStyle: React.CSSProperties = {
  width: '100%',
  height: 8,
  borderRadius: 0,
  overflow: 'hidden',
  marginBottom: 8,
};

const footerStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'flex-end',
  gap: 8,
  marginTop: 20,
};

// ── Component ──────────────────────────────────────────────────────

export function VideoExportModal({
  doc,
  mediaProvider,
  images,
  audio,
  mediaEditRenders,
  defaultConfig,
  colorScheme = 'light',
  uiPalette,
  fileBaseName,
  saveOutput,
  saveActionLabel,
  saveOptions,
  onClose,
}: VideoExportModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const titleId = useId();
  const initialOutputFormat = defaultConfig?.outputFormat ?? 'mp4';
  // GIF always ends with an ffmpeg.wasm palette pass, so offer it only when
  // the host configured a core: otherwise choosing it can only fail.
  const gifAvailable =
    initialOutputFormat === 'gif' || Boolean(defaultConfig?.ffmpegWasm?.coreURL?.trim());
  const [outputFormat, setOutputFormat] = useState<VideoOutputFormat>(initialOutputFormat);
  const [quality, setQuality] = useState<VideoQuality>(defaultConfig?.quality ?? 'normal');
  const [fps, setFps] = useState(defaultConfig?.fps ?? (initialOutputFormat === 'gif' ? 10 : 30));
  const [orientation, setOrientation] = useState<VideoOrientation>(
    defaultConfig?.orientation ?? 'landscape',
  );
  const [captionMode, setCaptionMode] = useState<CaptionMode>(
    defaultConfig?.captionMode ?? (initialOutputFormat === 'gif' ? 'standard' : 'off'),
  );
  const [animationsEnabled, setAnimationsEnabled] = useState(
    defaultConfig?.animationsEnabled ?? initialOutputFormat === 'mp4',
  );
  const [includeAudio, setIncludeAudio] = useState(defaultConfig?.audioPolicy !== 'omit');
  const preset = VIDEO_PRESETS.find(
    (entry) =>
      entry.quality === quality &&
      entry.fps === fps &&
      entry.orientation === orientation &&
      entry.captionMode === captionMode &&
      entry.animationsEnabled === animationsEnabled,
  );
  const applyPreset = (id: string) => {
    const next = VIDEO_PRESETS.find((entry) => entry.id === id);
    if (!next) return;
    setQuality(next.quality);
    setFps(next.fps);
    setOrientation(next.orientation);
    setCaptionMode(next.captionMode);
    setAnimationsEnabled(next.animationsEnabled);
  };
  const palette: VideoExportPalette = {
    ...VIDEO_EXPORT_PALETTES[colorScheme],
    ...uiPalette,
  };
  const themedModalStyle: React.CSSProperties = {
    ...modalStyle,
    background: palette.surface,
    border: `1px solid ${palette.border}`,
    color: palette.text,
    colorScheme,
  };
  const themedTitleStyle: React.CSSProperties = { ...titleStyle, color: palette.heading };
  const themedLabelStyle: React.CSSProperties = { ...labelStyle, color: palette.label };
  const themedSelectStyle: React.CSSProperties = {
    ...selectStyle,
    border: `1px solid ${palette.border}`,
    background: palette.control,
    color: palette.text,
    colorScheme,
  };
  const themedPrimaryButtonStyle: React.CSSProperties = {
    ...buttonStyle,
    background: palette.primary,
    border: `1px solid ${palette.primaryBorder}`,
    color: palette.primaryText,
  };
  const themedSecondaryButtonStyle: React.CSSProperties = {
    ...buttonStyle,
    background: palette.secondary,
    color: palette.text,
    border: `1px solid ${palette.border}`,
  };

  const handleFramePreview = useCallback((preview: VideoExportFramePreview) => {
    const canvas = previewCanvasRef.current;
    if (canvas) drawVideoExportPreview(canvas, preview.source);
  }, []);
  const exportHook = useVideoExport({
    onFramePreview: handleFramePreview,
    previewEveryNFrames: FRAME_PREVIEW_INTERVAL,
  });
  const {
    state,
    progress,
    phase,
    currentFrameTime,
    processingFps,
    outputFormat: completedOutputFormat,
    downloadUrl,
    outputBlob,
    fileSize,
    audioIncluded,
    audioSkippedReason,
    error,
    elapsed,
    estimatedRemaining,
    startExport,
    cancel: cancelExport,
    reset: resetExport,
  } = exportHook;

  const handleOutputFormatChange = useCallback((next: VideoOutputFormat) => {
    setOutputFormat(next);
    if (next === 'gif') {
      setFps(10);
      setAnimationsEnabled(false);
      setCaptionMode('standard');
    } else {
      setFps(30);
      setAnimationsEnabled(true);
      setCaptionMode('off');
    }
  }, []);

  // A GIF carries no sound.
  const mixesAudio = includeAudio && outputFormat === 'mp4';
  const [preparingEdits, setPreparingEdits] = useState(false);
  const [failedEdits, setFailedEdits] = useState<FailedAudioEdits | null>(null);
  /** The user chose to export clips with failed edits as they were recorded. */
  const originalAudioRef = useRef(false);
  const editsWaitRef = useRef<AbortController | null>(null);
  useEffect(() => () => editsWaitRef.current?.abort(), []);

  const handleExport = useCallback(async () => {
    setFailedEdits(null);
    // Edited clips mix their processed renders; wait for any still rendering.
    if (mixesAudio && mediaEditRenders) {
      const controller = new AbortController();
      editsWaitRef.current = controller;
      setPreparingEdits(true);
      let failed: FailedAudioEdits | null;
      try {
        await mediaEditRenders.whenReady(doc, controller.signal);
        failed = findFailedAudioEdits(doc, mediaEditRenders);
      } catch {
        if (controller.signal.aborted) return; // closed while waiting
        failed = { clips: [], message: 'The audio edits could not be applied.' };
      } finally {
        editsWaitRef.current = null;
        setPreparingEdits(false);
      }
      // The mix would use the original sound, so the user decides.
      if (failed && !originalAudioRef.current) {
        resetExport();
        setFailedEdits(failed);
        return;
      }
    }
    const config: VideoExportConfig = {
      // defaultConfig is the base; explicit props/selections win over it.
      ...defaultConfig,
      outputFormat,
      animationsEnabled,
      quality,
      fps,
      orientation,
      captionMode,
      audioPolicy: includeAudio ? 'require' : 'omit',
      // A prop the host left out must not hide the value in defaultConfig.
      ...(images !== undefined ? { images } : {}),
      ...(audio !== undefined ? { audio } : {}),
      ...(mediaProvider !== undefined ? { mediaProvider } : {}),
      ...(mediaEditRenders ? { processedAudio: mediaEditRenders.processedAudio } : {}),
    };
    await startExport(doc, config);
  }, [
    doc,
    outputFormat,
    animationsEnabled,
    quality,
    fps,
    orientation,
    captionMode,
    includeAudio,
    mixesAudio,
    images,
    audio,
    mediaProvider,
    mediaEditRenders,
    defaultConfig,
    startExport,
    resetExport,
  ]);

  const exportOriginalAudio = () => {
    originalAudioRef.current = true;
    void handleExport();
  };
  const retryFailedEdits = () => {
    for (const clip of failedEdits?.clips ?? []) mediaEditRenders?.retry(clip);
    void handleExport();
  };
  const showFailedEdits = failedEdits !== null && mixesAudio;

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // The export output last saved or downloaded. Compared by identity, so a
  // new export is unsaved until its own file goes somewhere.
  const [savedOutput, setSavedOutput] = useState<Blob | null>(null);
  const handleSave = useCallback(async () => {
    if (!downloadUrl || !outputBlob) return;
    const filename = videoExportFilename(doc, completedOutputFormat, fileBaseName);
    setSaveError(null);

    if (!saveOutput) {
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setSavedOutput(outputBlob);
      return;
    }

    setSaving(true);
    try {
      // `false` means the user cancelled the host's picker.
      if ((await saveOutput(outputBlob, filename)) !== false) setSavedOutput(outputBlob);
    } catch (caught: unknown) {
      setSaveError(caught instanceof Error ? caught.message : 'The export could not be saved.');
    } finally {
      setSaving(false);
    }
  }, [completedOutputFormat, doc, downloadUrl, fileBaseName, outputBlob, saveOutput]);

  const handleClose = useCallback(() => {
    if (state === 'capturing' || state === 'encoding' || state === 'preparing') {
      cancelExport();
    } else {
      resetExport();
    }
    onClose();
  }, [state, cancelExport, resetExport, onClose]);

  const isExporting = state === 'preparing' || state === 'capturing' || state === 'encoding';
  // Escape dismisses the dialog whenever nothing would be lost, as every other
  // dialog does. It stays inert while an export (or the wait for edited audio)
  // is running, since closing cancels it, and over a finished export that is
  // not yet saved, since closing discards it. Close and Cancel stay explicit.
  const escapeCloses =
    !preparingEdits &&
    (state === 'idle' ||
      state === 'error' ||
      (state === 'complete' && outputBlob !== null && savedOutput === outputBlob));
  useModalDialog({
    rootRef: overlayRef,
    dialogRef,
    closeOnEscape: escapeCloses,
    onClose: handleClose,
  });

  return (
    <div
      ref={overlayRef}
      style={{ ...overlayStyle, background: palette.overlay }}
      data-color-scheme={colorScheme}
      onClick={(event) => event.stopPropagation()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={themedModalStyle}
        data-squisq-video-export-modal
      >
        <h2 id={titleId} style={themedTitleStyle}>
          {outputFormat === 'gif' ? 'Export Animated GIF' : 'Export Video'}
        </h2>
        <button
          type="button"
          aria-label="Close export dialog"
          style={{ ...closeButtonStyle, color: palette.label }}
          onClick={handleClose}
        >
          <span aria-hidden="true">×</span>
        </button>

        {/* ── Configure State ── */}
        {state === 'idle' && (
          <>
            {gifAvailable && (
              <div>
                <label style={themedLabelStyle}>Format</label>
                <select
                  aria-label="Format"
                  style={themedSelectStyle}
                  value={outputFormat}
                  onChange={(e) => handleOutputFormatChange(e.target.value as VideoOutputFormat)}
                >
                  <option value="mp4">MP4 video</option>
                  <option value="gif">Animated GIF</option>
                </select>
              </div>
            )}

            {outputFormat === 'mp4' && (
              <div>
                <label style={themedLabelStyle}>Preset</label>
                <select
                  aria-label="Preset"
                  style={themedSelectStyle}
                  value={preset?.id ?? 'custom'}
                  onChange={(event) => applyPreset(event.target.value)}
                >
                  {VIDEO_PRESETS.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                  {!preset && (
                    <option value="custom" disabled>
                      Custom settings
                    </option>
                  )}
                </select>
                <p style={{ fontSize: 13, color: palette.label, margin: '0 0 12px' }}>
                  {preset?.description ?? 'Your settings are kept in Advanced options.'}
                </p>
              </div>
            )}
            <p style={{ fontSize: 13, color: palette.label, margin: '0 0 12px' }}>
              {formatDuration(Math.ceil(doc.duration))} ·{' '}
              {orientation === 'portrait' ? 'Portrait' : 'Landscape'} ·{' '}
              {outputFormat === 'gif' || !includeAudio ? 'No audio' : 'Document audio enabled'}
            </p>
            <details>
              <summary
                style={{ cursor: 'pointer', color: palette.label, fontSize: 14, marginBottom: 12 }}
              >
                Advanced options
              </summary>
              <div>
                <label style={themedLabelStyle}>Quality</label>
                <select
                  aria-label="Quality"
                  style={themedSelectStyle}
                  value={quality}
                  onChange={(e) => setQuality(e.target.value as VideoQuality)}
                >
                  <option value="draft">Draft — fast, lower quality</option>
                  <option value="normal">Normal — balanced</option>
                  <option value="high">High — best quality, slower</option>
                </select>
              </div>

              <div>
                <label style={themedLabelStyle}>Frame Rate</label>
                <select
                  aria-label="Frame Rate"
                  style={themedSelectStyle}
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                >
                  {FRAME_RATES.map((rate) => (
                    <option key={rate.fps} value={rate.fps}>
                      {rate.label}
                    </option>
                  ))}
                  {!FRAME_RATES.some((rate) => rate.fps === fps) && (
                    <option value={fps}>{fps} fps</option>
                  )}
                </select>
              </div>

              <div>
                <label style={themedLabelStyle}>Orientation</label>
                <select
                  aria-label="Orientation"
                  style={themedSelectStyle}
                  value={orientation}
                  onChange={(e) => setOrientation(e.target.value as VideoOrientation)}
                >
                  <option value="landscape">
                    Landscape ({outputFormat === 'gif' ? '960 × 540' : '1920 × 1080'})
                  </option>
                  <option value="portrait">
                    Portrait ({outputFormat === 'gif' ? '540 × 960' : '1080 × 1920'})
                  </option>
                </select>
              </div>

              <div>
                <label style={themedLabelStyle}>Captions</label>
                <select
                  aria-label="Captions"
                  style={themedSelectStyle}
                  value={captionMode}
                  onChange={(e) => setCaptionMode(e.target.value as CaptionMode)}
                >
                  <option value="off">None</option>
                  <option value="standard">Standard (top bar)</option>
                  <option value="social">Social media (large words)</option>
                </select>
              </div>

              {outputFormat === 'mp4' && (
                <div>
                  <label style={themedLabelStyle}>Audio</label>
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 12,
                      fontSize: 14,
                      color: palette.text,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      aria-label="Include audio"
                      checked={includeAudio}
                      onChange={(e) => setIncludeAudio(e.target.checked)}
                    />
                    Include audio
                  </label>
                </div>
              )}

              <div>
                <label style={themedLabelStyle}>Animations &amp; transitions</label>
                <select
                  aria-label="Animations and transitions"
                  style={themedSelectStyle}
                  value={animationsEnabled ? 'enabled' : 'disabled'}
                  onChange={(e) => setAnimationsEnabled(e.target.value === 'enabled')}
                >
                  <option value="enabled">Enabled</option>
                  <option value="disabled">Disabled — smaller files</option>
                </select>
                {outputFormat === 'gif' && animationsEnabled && (
                  <p style={{ fontSize: 12, color: palette.muted, margin: '-6px 0 12px' }}>
                    Disabling motion is recommended for much smaller GIFs.
                  </p>
                )}
              </div>
            </details>

            {preparingEdits && (
              <p
                role="status"
                data-squisq-video-export-preparing-edits
                style={{ fontSize: 12, color: palette.muted, margin: '0 0 12px' }}
              >
                Processing audio edits…
              </p>
            )}
            {showFailedEdits && (
              <p role="alert" style={{ fontSize: 13, color: palette.danger, margin: '0 0 12px' }}>
                {failedEdits.message} Try again, or export with the original audio.
              </p>
            )}
            <div style={footerStyle}>
              <button style={themedSecondaryButtonStyle} onClick={handleClose}>
                Cancel
              </button>
              {showFailedEdits && (
                <button style={themedSecondaryButtonStyle} onClick={exportOriginalAudio}>
                  Export with original audio
                </button>
              )}
              <button
                style={themedPrimaryButtonStyle}
                onClick={showFailedEdits ? retryFailedEdits : handleExport}
                disabled={preparingEdits}
              >
                {showFailedEdits
                  ? 'Try again'
                  : outputFormat === 'gif'
                    ? 'Export GIF'
                    : 'Export Video'}
              </button>
            </div>
          </>
        )}

        {/* ── Exporting State ── */}
        {isExporting && (
          <>
            <canvas
              ref={previewCanvasRef}
              width={FRAME_PREVIEW_WIDTH}
              height={FRAME_PREVIEW_HEIGHT}
              role="img"
              aria-label="Latest rendered video frame"
              data-squisq-video-export-preview
              style={{
                display: 'block',
                width: '100%',
                height: 'auto',
                aspectRatio: '16 / 9',
                boxSizing: 'border-box',
                background: '#000000',
                border: `1px solid ${palette.border}`,
                marginBottom: 12,
              }}
            />
            <div
              role="progressbar"
              aria-label="Video export progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              style={{ ...progressBarOuterStyle, background: palette.secondary }}
              data-squisq-video-export-progress-track
            >
              <div
                style={{
                  width: `${progress}%`,
                  height: '100%',
                  background: palette.primary,
                  transition: 'width 0.3s ease',
                }}
                data-squisq-video-export-progress
              />
            </div>

            <p
              style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', margin: '0 0 4px 0' }}
              data-squisq-video-export-progress-label
            >
              {progress.toFixed(1)}% complete
              {currentFrameTime != null && `, @ ${currentFrameTime.toFixed(1)} seconds`}
            </p>
            {phase && (
              <p
                style={{
                  fontSize: 12,
                  fontVariantNumeric: 'tabular-nums',
                  color: palette.label,
                  margin: '0 0 4px 0',
                }}
                data-squisq-video-export-phase
              >
                {phase}
                {processingFps != null && (
                  <>
                    {' - '}
                    <span data-squisq-video-export-frame-metrics>
                      {formatProcessingFps(processingFps)} ·{' '}
                      {formatRealtimeMultiplier(processingFps, fps)}
                    </span>
                  </>
                )}
              </p>
            )}
            <p style={{ fontSize: 12, color: palette.muted, margin: 0 }}>
              {formatDuration(elapsed)} elapsed
              {estimatedRemaining > 0 && ` · ~${formatDuration(estimatedRemaining)} remaining`}
            </p>

            <div style={footerStyle}>
              <button style={themedSecondaryButtonStyle} onClick={handleClose}>
                Cancel
              </button>
            </div>
          </>
        )}

        {/* ── Complete State ── */}
        {state === 'complete' && (
          <>
            <p style={{ fontSize: 14, margin: '0 0 8px 0', color: palette.success }}>
              Export complete!
            </p>
            <p style={{ fontSize: 13, color: palette.label, margin: '0 0 4px 0' }}>
              File size: {(fileSize / (1024 * 1024)).toFixed(1)} MB
            </p>
            {completedOutputFormat === 'gif' ? (
              <p style={{ fontSize: 12, color: palette.muted, margin: '0 0 4px 0' }}>
                Animated GIF does not include audio.
              </p>
            ) : !includeAudio ? (
              <p style={{ fontSize: 12, color: palette.muted, margin: '0 0 4px 0' }}>
                Audio excluded
              </p>
            ) : audioIncluded ? (
              <p style={{ fontSize: 12, color: palette.success, margin: '0 0 4px 0' }}>
                Audio included ✓
              </p>
            ) : (
              <p style={{ fontSize: 12, color: palette.muted, margin: '0 0 4px 0' }}>
                Video only{audioSkippedReason ? ` — ${audioSkippedReason}` : ''}
              </p>
            )}
            {downloadUrl && (
              <figure style={{ margin: '12px 0' }}>
                {completedOutputFormat === 'gif' ? (
                  <img
                    src={downloadUrl}
                    alt="Exported animation preview"
                    style={{
                      display: 'block',
                      width: '100%',
                      maxHeight: 240,
                      objectFit: 'contain',
                    }}
                  />
                ) : (
                  <video
                    src={downloadUrl}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label="Exported video preview"
                    style={{ display: 'block', width: '100%', maxHeight: 240 }}
                  />
                )}
                <figcaption style={{ fontSize: 12, color: palette.label, marginTop: 6 }}>
                  Preview your export before saving.
                </figcaption>
              </figure>
            )}
            {saveOptions && (
              <fieldset disabled={saving} style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
                {saveOptions}
              </fieldset>
            )}
            <div style={footerStyle}>
              <button style={themedSecondaryButtonStyle} onClick={handleClose}>
                Close
              </button>
              <button
                style={themedPrimaryButtonStyle}
                onClick={() => void handleSave()}
                disabled={saving}
              >
                {saving
                  ? 'Saving...'
                  : resolveVideoSaveActionLabel(completedOutputFormat, saveActionLabel)}
              </button>
            </div>
            {saveError && (
              <p role="alert" style={{ fontSize: 12, color: palette.danger, margin: '8px 0 0 0' }}>
                {saveError}
              </p>
            )}
          </>
        )}

        {/* ── Error State ── */}
        {state === 'error' && (
          <>
            <p style={{ fontSize: 14, margin: '0 0 8px 0', color: palette.danger }}>
              Export failed
            </p>
            <p
              style={{
                fontSize: 13,
                color: palette.label,
                margin: '0 0 12px 0',
                wordBreak: 'break-word',
              }}
            >
              {error}
            </p>

            <div style={footerStyle}>
              <button style={themedSecondaryButtonStyle} onClick={handleClose}>
                Close
              </button>
              <button style={themedPrimaryButtonStyle} onClick={handleExport}>
                Retry {outputFormat === 'gif' ? 'GIF' : 'video'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
