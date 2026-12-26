/**
 * Video Encoding Web Worker
 *
 * Encodes video frames to MP4 with ffmpeg.wasm, in batches of at most six
 * seconds or 64 MiB. The page starts it when WebCodecs cannot encode H.264,
 * which it finds out with a test encode. So the worker does not ask again:
 * `VideoEncoder.isConfigSupported` also accepts encoders that never finish.
 *
 * Frames arrive as ImageBitmap (zero-copy transfer from main thread).
 */

import type {
  MainToWorkerMessage,
  WorkerToMainMessage,
  InitMessage,
  FrameMessage,
} from './workerTypes.js';
import { ffmpegVideoQualityArgs, resolveFfmpegWasmLoad } from '@bendyline/squisq-video';
import type { FFmpeg } from '@ffmpeg/ffmpeg';

import { shouldEncodeFfmpegBatch } from '../encoderMemory.js';

// ── State ──────────────────────────────────────────────────────────

let ffmpegInstance: FFmpeg | null = null;
let ffmpegFrames: Array<{ data: Uint8Array; index: number }> = [];
let ffmpegFrameBytes = 0;
let ffmpegConfig: InitMessage | null = null;

// ── Helpers ────────────────────────────────────────────────────────

function post(msg: WorkerToMainMessage, transfer?: Transferable[]) {
  self.postMessage(msg, { transfer: transfer ?? [] });
}

function postError(message: string) {
  post({ type: 'error', message });
}

// ── ffmpeg.wasm Backend ────────────────────────────────────────────

async function initFfmpegWasm(config: InitMessage) {
  ffmpegConfig = config;

  // Resolve runtime assets before touching the runtime. An unconfigured core
  // throws here with setup instructions instead of inheriting @ffmpeg/ffmpeg's
  // unpkg CDN default — this error is intentionally NOT wrapped by the generic
  // "Failed to load ffmpeg.wasm" handler below, which would bury the hint.
  const load = resolveFfmpegWasmLoad(config.ffmpegWasm, 'The ffmpeg.wasm encoder fallback', {
    classWorkerURL: new URL('./ffmpeg.class-worker.js', import.meta.url).href,
  });

  let ffmpeg: FFmpeg | null = null;
  try {
    const { FFmpeg } = await import('@ffmpeg/ffmpeg');
    ffmpeg = new FFmpeg();
    await ffmpeg.load(load);
    ffmpegInstance = ffmpeg;
  } catch (err: unknown) {
    ffmpeg?.terminate();
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to load ffmpeg.wasm: ${message}. ` +
        'Check that ffmpegWasm.coreURL and wasmURL serve the files of one @ffmpeg/core version.',
    );
  }
}

async function encodeFrameFfmpeg(msg: FrameMessage) {
  // Convert ImageBitmap to PNG bytes via OffscreenCanvas
  const canvas = new OffscreenCanvas(msg.bitmap.width, msg.bitmap.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    msg.bitmap.close();
    postError('Failed to create OffscreenCanvas 2D context');
    return;
  }
  ctx.drawImage(msg.bitmap, 0, 0);
  msg.bitmap.close();

  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const arrayBuffer = await blob.arrayBuffer();
  const frameData = new Uint8Array(arrayBuffer);
  ffmpegFrames.push({ data: frameData, index: msg.frameIndex });
  ffmpegFrameBytes += frameData.byteLength;

  // Encode and release PNGs after at most six seconds or 64 MiB. A time-only
  // limit can still retain hundreds of noisy 1080p frames.
  if (shouldEncodeFfmpegBatch(ffmpegFrames.length, ffmpegFrameBytes, ffmpegConfig?.fps ?? 30)) {
    await encodeFfmpegBatch();
  }
}

/** Segments already encoded as MP4 data. */
const ffmpegSegments: Uint8Array[] = [];

async function execOrThrow(ffmpeg: FFmpeg, args: string[], operation: string): Promise<void> {
  const exitCode = await ffmpeg.exec(args);
  if (exitCode !== 0) {
    throw new Error(`${operation} failed with ffmpeg exit code ${exitCode}`);
  }
}

async function readBinaryFile(ffmpeg: FFmpeg, path: string): Promise<Uint8Array> {
  const data = await ffmpeg.readFile(path);
  if (typeof data === 'string') {
    throw new Error(`Expected binary data from ffmpeg for ${path}`);
  }
  return data;
}

async function encodeFfmpegBatch() {
  if (!ffmpegInstance || ffmpegFrames.length === 0) return;

  const ffmpeg = ffmpegInstance;
  const config = ffmpegConfig!;
  const batchIndex = ffmpegSegments.length;

  for (const frame of ffmpegFrames) {
    const paddedIndex = String(frame.index).padStart(6, '0');
    await ffmpeg.writeFile(`frame_${paddedIndex}.png`, frame.data);
  }

  const firstIndex = ffmpegFrames[0].index;
  const segmentName = `segment_${batchIndex}.mp4`;

  await execOrThrow(
    ffmpeg,
    [
      '-framerate',
      String(config.fps),
      '-start_number',
      String(firstIndex),
      '-i',
      `frame_%06d.png`,
      '-frames:v',
      String(ffmpegFrames.length),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      ...ffmpegVideoQualityArgs(config.quality),
      segmentName,
    ],
    `Encoding video segment ${batchIndex + 1}`,
  );

  const segmentData = await readBinaryFile(ffmpeg, segmentName);
  ffmpegSegments.push(segmentData);

  for (const frame of ffmpegFrames) {
    const paddedIndex = String(frame.index).padStart(6, '0');
    await ffmpeg.deleteFile(`frame_${paddedIndex}.png`);
  }
  await ffmpeg.deleteFile(segmentName);

  ffmpegFrames = [];
  ffmpegFrameBytes = 0;
}

async function finalizeFfmpeg() {
  if (!ffmpegInstance) return;

  // Encode any remaining frames
  await encodeFfmpegBatch();

  const ffmpeg = ffmpegInstance;

  let finalData: Uint8Array;

  if (ffmpegSegments.length === 1) {
    // Single segment — no concat needed
    finalData = ffmpegSegments[0];
  } else if (ffmpegSegments.length > 1) {
    const concatList: string[] = [];
    for (let i = 0; i < ffmpegSegments.length; i++) {
      const name = `seg_${i}.mp4`;
      await ffmpeg.writeFile(name, ffmpegSegments[i]);
      concatList.push(`file '${name}'`);
    }
    await ffmpeg.writeFile('concat.txt', new TextEncoder().encode(concatList.join('\n')));

    await execOrThrow(
      ffmpeg,
      ['-f', 'concat', '-safe', '0', '-i', 'concat.txt', '-c', 'copy', 'output.mp4'],
      'Concatenating video segments',
    );

    finalData = await readBinaryFile(ffmpeg, 'output.mp4');

    for (let i = 0; i < ffmpegSegments.length; i++) {
      await ffmpeg.deleteFile(`seg_${i}.mp4`);
    }
    await ffmpeg.deleteFile('concat.txt');
    await ffmpeg.deleteFile('output.mp4');
  } else {
    postError('No frames were encoded');
    return;
  }

  // Convert Uint8Array to a transferable ArrayBuffer
  const sliced = new Uint8Array(finalData).buffer as ArrayBuffer;
  post({ type: 'complete', data: sliced }, [sliced]);
}

// ── Message Handler ────────────────────────────────────────────────

async function handleMessage(msg: MainToWorkerMessage): Promise<void> {
  switch (msg.type) {
    case 'init':
      await initFfmpegWasm(msg);
      post({ type: 'ready' });
      break;

    case 'frame':
      if (!ffmpegInstance) {
        msg.bitmap.close();
        throw new Error('Encoder received a frame before it was initialized');
      }
      await encodeFrameFfmpeg(msg);
      post({ type: 'frame-complete', frameIndex: msg.frameIndex });
      break;

    case 'finalize':
      if (!ffmpegInstance) throw new Error('Encoder cannot finalize before it is initialized');
      await finalizeFfmpeg();
      break;
  }
}

// MessageEvent callbacks are not implicitly serialized: an async frame handler
// can still be running when finalize arrives. Keep one queue so frame ownership,
// ffmpeg's virtual filesystem, and finalization have a single ordering boundary.
let messageQueue: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent<MainToWorkerMessage>) => {
  const msg = event.data;
  messageQueue = messageQueue
    .then(() => handleMessage(msg))
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      postError(message);
    });
};
