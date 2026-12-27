/**
 * Worker Message Protocol
 *
 * Defines the message types exchanged between the main thread and
 * the video encoding Web Worker.
 */

import type { VideoQuality, FfmpegWasmLoadConfig } from '@bendyline/squisq-video';

// ── Main → Worker Messages ─────────────────────────────────────────

/** Initialize the encoder with video parameters. */
export interface InitMessage {
  type: 'init';
  width: number;
  height: number;
  fps: number;
  quality: VideoQuality;
  ffmpegWasm?: FfmpegWasmLoadConfig;
}

/** Send a single video frame to the encoder. */
export interface FrameMessage {
  type: 'frame';
  /** Frame bitmap — transferred (zero-copy) from main thread */
  bitmap: ImageBitmap;
  /** Frame index (0-based) */
  frameIndex: number;
  /** Timestamp in microseconds */
  timestamp: number;
}

/** Signal that all frames have been sent; finalize the video. */
export interface FinalizeMessage {
  type: 'finalize';
}

export type MainToWorkerMessage = InitMessage | FrameMessage | FinalizeMessage;

// ── Worker → Main Messages ─────────────────────────────────────────

/** ffmpeg.wasm is loaded; frames can be sent. */
export interface ReadyMessage {
  type: 'ready';
}

/** Encoding complete — MP4 data returned. */
export interface CompleteMessage {
  type: 'complete';
  /** MP4 file data — transferred (zero-copy) back to main thread */
  data: ArrayBuffer;
}

/** A frame has been fully consumed. */
export interface FrameCompleteMessage {
  type: 'frame-complete';
  frameIndex: number;
}

/** An error occurred during encoding. */
export interface ErrorMessage {
  type: 'error';
  message: string;
}

export type WorkerToMainMessage =
  ReadyMessage | FrameCompleteMessage | CompleteMessage | ErrorMessage;
