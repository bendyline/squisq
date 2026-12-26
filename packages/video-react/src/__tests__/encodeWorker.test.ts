import { afterEach, expect, it, vi } from 'vitest';
import type { InitMessage, WorkerToMainMessage } from '../workers/workerTypes.js';

const load = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class {
    load = load;
    terminate() {}
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const init: InitMessage = {
  type: 'init',
  width: 960,
  height: 540,
  fps: 10,
  quality: 'normal',
  ffmpegWasm: { coreURL: '/vendor/core.js' },
};

/** Send one message to the worker module and resolve with its answer. */
async function ask(message: InitMessage): Promise<WorkerToMainMessage> {
  const answer = new Promise<WorkerToMainMessage>((resolve) => {
    vi.spyOn(self, 'postMessage').mockImplementation(((reply: WorkerToMainMessage) =>
      resolve(reply)) as typeof self.postMessage);
  });
  self.onmessage?.call(window, { data: message } as MessageEvent);
  return answer;
}

it('encodes with ffmpeg.wasm even where the browser says it supports H.264', async () => {
  // The page only starts this worker after a test encode did not finish.
  const isConfigSupported = vi.fn(async () => ({ supported: true }));
  vi.stubGlobal(
    'VideoEncoder',
    class {
      static isConfigSupported = isConfigSupported;
    },
  );
  vi.stubGlobal('VideoFrame', class {});
  // `@ffmpeg/core` is single-threaded: no cross-origin isolation is needed.
  vi.stubGlobal('SharedArrayBuffer', undefined);
  await import('../workers/encode.worker.js');

  await expect(ask(init)).resolves.toEqual({ type: 'ready' });
  expect(isConfigSupported).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledWith(expect.objectContaining({ coreURL: '/vendor/core.js' }));

  await expect(ask({ ...init, ffmpegWasm: undefined })).resolves.toMatchObject({
    type: 'error',
    message: expect.stringMatching(/needs an ffmpeg\.wasm core URL/),
  });
});
