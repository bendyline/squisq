/**
 * @bendyline/squisq-video-react — Browser Video Export for Squisq Documents
 *
 * Provides React components and hooks for exporting Squisq documents
 * to MP4 video directly in the browser.
 *
 * - VideoExportModal: Full modal UI for configure → export → download
 * - VideoExportButton: Drop-in button that opens the modal
 * - useVideoExport: Low-level hook for custom UIs
 * - useFrameCapture: Frame capture via a hidden in-page DocPlayer + html2canvas
 *
 * Encoding: WebCodecs H.264 (Chrome or Edge 94+, current Safari), else an
 * ffmpeg.wasm worker.
 */

// ── Components ─────────────────────────────────────────────────────
export { VideoExportModal } from './VideoExportModal.js';
export type { VideoExportModalProps, VideoExportPalette } from './VideoExportModal.js';

export { VideoExportButton } from './VideoExportButton.js';
export type { VideoExportButtonProps } from './VideoExportButton.js';

export {
  CoverImageExportModal,
  coverImageFilename,
  validateCoverImageDimensions,
} from './CoverImageExportModal.js';
export type {
  CoverImageExportFormat,
  CoverImageExportModalProps,
} from './CoverImageExportModal.js';

// ── Hooks ──────────────────────────────────────────────────────────
export {
  DEFAULT_VIDEO_COVER_PRE_ROLL_SECONDS,
  resolveVideoCoverFramePlan,
  resolveVideoExportCover,
  useVideoExport,
} from './hooks/useVideoExport.js';
export type {
  ResolvedVideoExportCover,
  VideoCoverFramePlan,
  VideoExportState,
  VideoExportConfig,
  VideoExportResult,
  VideoExportFramePreview,
  UseVideoExportOptions,
  VideoOutputFormat,
  VideoAudioPolicy,
} from './hooks/useVideoExport.js';

export { useFrameCapture } from './hooks/useFrameCapture.js';
export type {
  FrameCaptureHandle,
  FrameCaptureOptions,
  FrameCaptureRenderOptions,
} from './hooks/useFrameCapture.js';

// ── Encoder Utilities (for advanced usage) ─────────────────────────
export {
  supportsWebCodecs,
  supportsWebCodecsH264,
  probeWebCodecsH264,
  createEncoder,
  VideoEncodingInterruptedError,
} from './mainThreadEncoder.js';
export type {
  MainThreadEncoder,
  EncoderConfig,
  EncoderFrameSource,
  WebCodecsH264Support,
  WebCodecsH264Profile,
} from './mainThreadEncoder.js';
export type { FfmpegWasmLoadConfig } from '@bendyline/squisq-video';

// ── Audio (capability probe, document mix, audio-file encoding) ────
export { supportsWebCodecsAac, renderAudioTimeline } from './audioTrack.js';
export type { AudioTimelineClip } from '@bendyline/squisq-video';
export { createAudioFileEncoder, supportedAudioFileFormats } from './audioFile/audioFileEncoder.js';
export type {
  AudioFileEncoder,
  AudioFileEncoderOptions,
  AudioFileFormat,
} from './audioFile/audioFileEncoder.js';
export { renderDocumentAudio } from './documentAudio.js';
export type { RenderDocumentAudioOptions } from './documentAudio.js';

// ── Media edits (processed-audio renders) ──────────────────────────
export { createMediaEditRenderer } from './mediaEdit/mediaEditRenderer.js';
export type { MediaEditRenderer, MediaEditRendererOptions } from './mediaEdit/mediaEditRenderer.js';
export type {
  MediaEditJobOptions,
  MediaEditPausesRequest,
  MediaEditPausesResult,
  MediaEditPreviewRequest,
  MediaEditPreviewResult,
  MediaEditRenderRequest,
  MediaEditRenderResult,
  MediaEditWaveformRequest,
  MediaEditWaveformResult,
} from './mediaEdit/mediaEditEngine.js';
export type { MediaBakeRequest, MediaBakeResult } from './mediaEdit/mediaBakeEngine.js';
export { createMediaEditRenderManager } from './mediaEdit/mediaEditRenderManager.js';
export type {
  MediaEditRenderManager,
  MediaEditRenderManagerOptions,
  MediaEditRenderState,
  MediaEditRenderStatus,
} from './mediaEdit/mediaEditRenderManager.js';
export {
  useMediaEditRenders,
  useMediaEditStatus,
  useProcessedAudio,
} from './mediaEdit/useMediaEditRenders.js';
export type { MediaEditRendersView } from './mediaEdit/useMediaEditRenders.js';
