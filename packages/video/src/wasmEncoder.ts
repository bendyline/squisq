/**
 * WASM Video Encoder
 *
 * Encodes PNG frame screenshots into an MP4 video using ffmpeg.wasm.
 * Browser-pure — no Node.js APIs. Only a multithreaded core needs
 * SharedArrayBuffer (COOP/COEP headers); `@ffmpeg/core` does not.
 *
 * Uses @ffmpeg/ffmpeg for H.264 encoding and optional AAC audio muxing.
 */

import { fetchFile } from '@ffmpeg/util';

import type { VideoExportOptions, EncoderResult } from './types.js';
import { resolveDimensions } from './types.js';
import { resolveFfmpegWasmLoad } from './ffmpegCore.js';
import { ffmpegVideoQualityArgs, audioBitrateArg, ffmpegAudioMuxArgs } from './ffmpegArgs.js';

/**
 * Encode an array of PNG frame screenshots into an MP4 video.
 *
 * @param frames - Array of PNG image bytes (one per frame, in order)
 * @param audio - Optional WAV/MP3/AAC audio bytes to mux into the video
 * @param options - Encoding options (fps, quality, dimensions, progress)
 * @returns Encoded MP4 data and duration metadata
 */
export async function framesToMp4Wasm(
  frames: Uint8Array[],
  audio: Uint8Array | null,
  options: VideoExportOptions = {},
): Promise<EncoderResult> {
  const fps = options.fps ?? 30;
  const quality = options.quality ?? 'normal';
  const { width, height } = resolveDimensions(options);
  const onProgress = options.onProgress;

  if (frames.length === 0) {
    throw new Error('No frames provided for encoding');
  }

  const runtime = globalThis as typeof globalThis & {
    process?: { versions?: { node?: string } };
  };
  if (runtime.process?.versions?.node && typeof window === 'undefined') {
    throw new Error(
      'framesToMp4Wasm is browser-only. In Node.js, use framesToMp4Native or framesToMp4NativeBytes from @bendyline/squisq-cli/api.',
    );
  }

  // Resolve runtime assets before allocating anything: an unconfigured core
  // must fail here, not silently fetch @ffmpeg/ffmpeg's unpkg CDN default.
  const loadConfig = resolveFfmpegWasmLoad(options.ffmpegWasm, 'framesToMp4Wasm');

  const duration = frames.length / fps;

  const { FFmpeg } = await import('@ffmpeg/ffmpeg');
  const ffmpeg = new FFmpeg();
  try {
    ffmpeg.on('progress', ({ progress }) => {
      if (onProgress) {
        // 40-95% of total, between writing the frames and reading the output.
        const done = Math.min(Math.max(progress, 0), 1);
        onProgress(40 + Math.round(done * 55), 'encoding');
      }
    });

    await ffmpeg.load(loadConfig);

    onProgress?.(0, 'writing frames');

    // Write frame PNGs to virtual filesystem. writeFile empties the array it
    // gets (it transfers the buffer to its worker), so give it copies.
    const padLen = String(frames.length).length;
    for (let i = 0; i < frames.length; i++) {
      const name = `frame-${String(i + 1).padStart(padLen, '0')}.png`;
      await ffmpeg.writeFile(name, frames[i].slice());

      // Report frame-write progress (0-40% of total)
      if (onProgress && i % 10 === 0) {
        onProgress(Math.round((i / frames.length) * 40), 'writing frames');
      }
    }

    if (audio) {
      await ffmpeg.writeFile('audio-input', audio.slice());
    }

    onProgress?.(40, 'encoding');

    // Build ffmpeg command
    const padPattern = `frame-%0${padLen}d.png`;
    const args = ['-y', '-framerate', String(fps), '-i', padPattern];

    if (audio) {
      args.push('-i', 'audio-input');
    }

    args.push(
      '-c:v',
      'libx264',
      ...ffmpegVideoQualityArgs(quality),
      '-pix_fmt',
      'yuv420p',
      '-vf',
      `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
    );

    if (audio) {
      args.push(...ffmpegAudioMuxArgs(audioBitrateArg(quality)));
    }

    args.push('output.mp4');

    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) {
      throw new Error(`ffmpeg.wasm failed with exit code ${exitCode}`);
    }

    onProgress?.(95, 'reading output');

    const data = await ffmpeg.readFile('output.mp4');

    onProgress?.(100, 'done');

    // ffmpeg.readFile returns Uint8Array for binary files
    const outputData = data instanceof Uint8Array ? data : new TextEncoder().encode(data as string);

    return { data: outputData, duration };
  } finally {
    ffmpeg.terminate();
  }
}

// Re-export fetchFile for convenience — consumers may need it to prepare audio bytes
export { fetchFile };
