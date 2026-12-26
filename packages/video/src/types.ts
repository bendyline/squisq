/**
 * Video Export Types
 *
 * Shared type definitions for video encoding and render HTML generation.
 * Used by both the browser-based encoder and the CLI native encoder.
 */

/**
 * Video quality preset.
 * Controls the H.264 encoding speed/quality trade-off and constant rate factor.
 *
 * - draft:  ultrafast preset, CRF 28 — fast encode, lower quality (~1-2 Mbps)
 * - normal: medium preset, CRF 23 — balanced (~3-5 Mbps)
 * - high:   slow preset, CRF 18 — best quality, slowest (~8-12 Mbps)
 */
export type VideoQuality = 'draft' | 'normal' | 'high';

/** Viewport orientation for video output. */
export type VideoOrientation = 'landscape' | 'portrait';

/** URLs of the host's ffmpeg.wasm assets. `coreURL` is required whenever ffmpeg.wasm runs. */
export interface FfmpegWasmLoadConfig {
  coreURL?: string;
  wasmURL?: string;
  workerURL?: string;
  classWorkerURL?: string;
}

/** Encoding preset parameters mapped from VideoQuality. */
export interface QualityPreset {
  /** FFmpeg -preset value (ultrafast, medium, slow) */
  preset: string;
  /** FFmpeg -crf value (lower = higher quality, 0-51 range) */
  crf: number;
  /**
   * Bits per pixel for WebCodecs bitrate targeting.
   * Target bitrate = width * height * bitsPerPixel (see {@link bitrateForQuality}).
   */
  bitsPerPixel: number;
  /** Target AAC audio bitrate in bits/sec for muxed audio tracks. */
  audioBitrate: number;
}

/** Quality preset lookup — shared between wasm and native encoders. */
export const QUALITY_PRESETS: Record<VideoQuality, QualityPreset> = {
  draft: { preset: 'ultrafast', crf: 28, bitsPerPixel: 2, audioBitrate: 96_000 },
  normal: { preset: 'medium', crf: 23, bitsPerPixel: 4, audioBitrate: 128_000 },
  high: { preset: 'slow', crf: 18, bitsPerPixel: 8, audioBitrate: 192_000 },
};

/**
 * Target H.264 bitrate (bits/sec) for a given quality at a given resolution.
 *
 * Computes `width * height * preset.bitsPerPixel`; every WebCodecs encode path uses it.
 */
export function bitrateForQuality(q: VideoQuality, width: number, height: number): number {
  const preset = QUALITY_PRESETS[q] ?? QUALITY_PRESETS.normal;
  return Math.round(width * height * preset.bitsPerPixel);
}

/** Viewport dimensions for each orientation. */
export const ORIENTATION_DIMENSIONS: Record<VideoOrientation, { width: number; height: number }> = {
  landscape: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
};

/** Options for video export encoding. */
export interface VideoExportOptions {
  /** Frames per second (default: 30) */
  fps?: number;
  /** Video width in pixels (default: based on orientation) */
  width?: number;
  /** Video height in pixels (default: based on orientation) */
  height?: number;
  /** Encoding quality preset (default: 'normal') */
  quality?: VideoQuality;
  /** Viewport orientation (default: 'landscape') */
  orientation?: VideoOrientation;
  /** Self-hosted ffmpeg.wasm assets; required whenever ffmpeg.wasm runs, else ignored. */
  ffmpegWasm?: FfmpegWasmLoadConfig;
  /**
   * Progress callback. Called during encoding with completion percentage and phase description.
   * @param percent - 0-100 completion percentage
   * @param phase - Human-readable description of current phase (e.g., 'encoding', 'muxing')
   */
  onProgress?: (percent: number, phase: string) => void;
}

/** Result from the wasm encoder. */
export interface EncoderResult {
  /** MP4 file bytes */
  data: Uint8Array;
  /** Video duration in seconds */
  duration: number;
}

/**
 * Fail fast with actionable errors before launching an encoder or browser.
 *
 * Dimensions must be EVEN: every H.264 path encodes yuv420p, whose 2x2 chroma
 * subsampling cannot represent an odd width or height. The rule covers GIF
 * too, because browser GIF export goes through an H.264 intermediate. Odd
 * values are rejected, not rounded, because the size is explicit user intent;
 * the error names the two nearest legal values.
 */
export function validateVideoExportOptions(options: VideoExportOptions): void {
  if (
    options.fps !== undefined &&
    (!Number.isFinite(options.fps) || options.fps <= 0 || options.fps > 120)
  ) {
    throw new RangeError('Video FPS must be a finite number above 0 and at most 120.');
  }
  for (const [label, value] of [
    ['width', options.width],
    ['height', options.height],
  ] as const) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) {
      throw new RangeError(`Video ${label} must be a positive integer.`);
    }
    if (value !== undefined && value % 2 !== 0) {
      throw new RangeError(
        `Video ${label} must be an even number of pixels (got ${value}) — ` +
          `H.264 (yuv420p) cannot encode odd dimensions. Use ${value - 1} or ${value + 1}.`,
      );
    }
  }
  if (
    options.quality !== undefined &&
    !Object.prototype.hasOwnProperty.call(QUALITY_PRESETS, options.quality)
  ) {
    throw new RangeError(`Unknown video quality: ${String(options.quality)}.`);
  }
  if (
    options.orientation !== undefined &&
    !Object.prototype.hasOwnProperty.call(ORIENTATION_DIMENSIONS, options.orientation)
  ) {
    throw new RangeError(`Unknown video orientation: ${String(options.orientation)}.`);
  }
}

/**
 * Resolve dimensions from options, applying orientation defaults.
 */
export function resolveDimensions(options: VideoExportOptions): {
  width: number;
  height: number;
} {
  validateVideoExportOptions(options);
  const orientation = options.orientation ?? 'landscape';
  const defaults = ORIENTATION_DIMENSIONS[orientation];
  return {
    width: options.width ?? defaults.width,
    height: options.height ?? defaults.height,
  };
}
