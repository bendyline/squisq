import { beforeEach, describe, expect, it, vi } from 'vitest';

const ffmpegState = vi.hoisted(() => ({
  exitCode: 0,
  terminate: vi.fn(),
  loadConfig: undefined as unknown,
  onProgress: undefined as ((event: { progress: number }) => void) | undefined,
  written: [] as number[][],
}));

vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class {
    on(_event: 'progress', listener: (event: { progress: number }) => void): void {
      ffmpegState.onProgress = listener;
    }
    async load(config?: unknown): Promise<boolean> {
      ffmpegState.loadConfig = config;
      return true;
    }
    async writeFile(_name: string, data: Uint8Array): Promise<void> {
      // The real runtime transfers the buffer to its worker, which empties it here.
      const received = structuredClone(data, { transfer: [data.buffer as ArrayBuffer] });
      ffmpegState.written.push([...received]);
    }
    async exec(): Promise<number> {
      for (const progress of [0, 0.5, 1.02]) ffmpegState.onProgress?.({ progress });
      return ffmpegState.exitCode;
    }
    async readFile(): Promise<Uint8Array> {
      return new Uint8Array([1]);
    }
    terminate(): void {
      ffmpegState.terminate();
    }
  },
}));

vi.mock('@ffmpeg/util', () => ({ fetchFile: vi.fn() }));

import { framesToMp4Wasm } from '../wasmEncoder.js';

describe('framesToMp4Wasm', () => {
  beforeEach(() => {
    ffmpegState.exitCode = 0;
    ffmpegState.terminate.mockClear();
    ffmpegState.loadConfig = undefined;
    ffmpegState.written = [];
  });

  const CORE = { coreURL: '/vendor/core.js', wasmURL: '/vendor/core.wasm' };

  it('throws on a nonzero ffmpeg exit and still terminates the runtime', async () => {
    ffmpegState.exitCode = 9;

    await expect(
      framesToMp4Wasm([new Uint8Array([1])], null, { ffmpegWasm: CORE }),
    ).rejects.toThrow('ffmpeg.wasm failed with exit code 9');
    expect(ffmpegState.terminate).toHaveBeenCalledOnce();
  });

  it('takes a frame more than once and leaves the arrays of the caller intact', async () => {
    const frame = new Uint8Array([1, 2]);
    const audio = new Uint8Array([3]);
    await framesToMp4Wasm([frame, frame], audio, { ffmpegWasm: CORE });
    expect(ffmpegState.written).toEqual([[1, 2], [1, 2], [3]]);
    expect([...frame, ...audio]).toEqual([1, 2, 3]);
  });

  it('reports progress that only rises', async () => {
    const percents: number[] = [];
    await framesToMp4Wasm([new Uint8Array([1])], null, {
      ffmpegWasm: CORE,
      onProgress: (percent) => percents.push(percent),
    });
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
    expect(percents[percents.length - 1]).toBe(100);
  });

  /**
   * Regression: with no `ffmpegWasm`, `ffmpeg.load(undefined)` inherited
   * @ffmpeg/ffmpeg's built-in unpkg CORE_URL and fetched remote code.
   */
  it('refuses to load an unconfigured core rather than fetching the unpkg CDN', async () => {
    await expect(framesToMp4Wasm([new Uint8Array([1])], null)).rejects.toThrow(
      /needs an ffmpeg\.wasm core URL/,
    );
    // Nothing was constructed, so nothing needed tearing down.
    expect(ffmpegState.terminate).not.toHaveBeenCalled();
    expect(ffmpegState.loadConfig).toBeUndefined();
  });

  it('threads self-hosted ffmpeg asset URLs into the runtime', async () => {
    await framesToMp4Wasm([new Uint8Array([1])], null, {
      ffmpegWasm: {
        coreURL: '/vendor/core.js',
        wasmURL: '/vendor/core.wasm',
      },
    });

    expect(ffmpegState.loadConfig).toEqual({
      coreURL: '/vendor/core.js',
      wasmURL: '/vendor/core.wasm',
    });
  });
});
