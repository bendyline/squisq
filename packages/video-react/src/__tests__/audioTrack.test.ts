/**
 * audioTrack — tier selection + capability probe.
 *
 * The tier decision is the boundary `useVideoExport` delegates to, so testing
 * `selectAudioTier` directly exercises the exact logic the hook runs (jsdom
 * lacks real WebCodecs / OfflineAudioContext, so the end-to-end encode path
 * can only be exercised in a browser). `supportsWebCodecsAac` is verified to
 * degrade to `false` when `AudioEncoder` is undefined (jsdom's state).
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  selectAudioTier,
  supportsWebCodecsAac,
  muxAudioWithFfmpegWasm,
  audioBufferToWav,
  renderAudioTimeline,
  encodeAacTrack,
  clipGainEnvelope,
} from '../audioTrack.js';

const ffmpeg = vi.hoisted(() => ({ exec: vi.fn(), terminate: vi.fn() }));
vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: class {
    load = async () => true;
    writeFile = async () => true;
    readFile = async () => new Uint8Array([1]);
    exec = ffmpeg.exec;
    terminate = ffmpeg.terminate;
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('selectAudioTier', () => {
  it('tier 1 when AAC is supported on the main-thread WebCodecs encoder', () => {
    expect(
      selectAudioTier({
        hasClips: true,
        aacSupported: true,
        ffmpegProblem: null,
        canUseMainThreadWebCodecs: true,
      }),
    ).toEqual({ tier: 1, reason: null });
  });

  it('tier 2 when AAC is unsupported but ffmpeg.wasm can run', () => {
    expect(
      selectAudioTier({
        hasClips: true,
        aacSupported: false,
        ffmpegProblem: null,
        canUseMainThreadWebCodecs: false,
      }),
    ).toEqual({ tier: 2, reason: null });
  });

  it('tier 2 when AAC is supported but the main-thread encoder is not in use', () => {
    // AAC exists but the video is going through the worker/ffmpeg path — the
    // inline muxer isn't available, so fall back to the ffmpeg mux pass.
    expect(
      selectAudioTier({
        hasClips: true,
        aacSupported: true,
        ffmpegProblem: null,
        canUseMainThreadWebCodecs: false,
      }),
    ).toEqual({ tier: 2, reason: null });
  });

  it('tier 3 with a reason when neither AAC nor ffmpeg.wasm is available', () => {
    expect(
      selectAudioTier({
        hasClips: true,
        aacSupported: false,
        ffmpegProblem: 'No core URL.',
        canUseMainThreadWebCodecs: false,
      }),
    ).toEqual({ tier: 3, reason: 'This browser cannot encode AAC audio. No core URL.' });
  });

  it('tier 3 with a null reason when there is no audio to include', () => {
    expect(
      selectAudioTier({
        hasClips: false,
        aacSupported: true,
        ffmpegProblem: null,
        canUseMainThreadWebCodecs: true,
      }),
    ).toEqual({ tier: 3, reason: null });
  });
});

describe('supportsWebCodecsAac', () => {
  it('returns false when AudioEncoder is undefined (jsdom/Node)', async () => {
    expect(typeof AudioEncoder).toBe('undefined');
    await expect(supportsWebCodecsAac()).resolves.toBe(false);
  });
});

describe('renderAudioTimeline', () => {
  it('rejects an undecodable authored audio source', async () => {
    class RejectingOfflineAudioContext {
      destination = {};

      async decodeAudioData(): Promise<AudioBuffer> {
        throw new Error('no audio stream');
      }
    }
    vi.stubGlobal('OfflineAudioContext', RejectingOfflineAudioContext);

    await expect(
      renderAudioTimeline(
        [{ src: 'audio/narration.webm', startSec: 0, sourceInSec: 0, durationSec: 5 }],
        new Map([['audio/narration.webm', new Uint8Array([1, 2, 3]).buffer]]),
        5,
      ),
    ).rejects.toThrow('No decodable audio track was found in: audio/narration.webm');
  });

  it('skips a silent video and mixes every video source that has audio', async () => {
    const decoded = new Map<number, AudioBuffer>([
      [1, { id: 'camera-1' } as unknown as AudioBuffer],
      [2, { id: 'camera-2' } as unknown as AudioBuffer],
    ]);
    const output = { id: 'mixed' } as unknown as AudioBuffer;
    const starts: Array<{ buffer: AudioBuffer | null; args: number[] }> = [];
    const nodes: Array<{ buffer: AudioBuffer | null; disconnect: ReturnType<typeof vi.fn> }> = [];

    class SelectiveOfflineAudioContext {
      destination = {};

      async decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer> {
        const marker = new Uint8Array(data)[0];
        const buffer = decoded.get(marker);
        if (!buffer) throw new Error('no audio stream');
        return buffer;
      }

      createBufferSource(): AudioBufferSourceNode {
        const node = {
          buffer: null as AudioBuffer | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: (...args: number[]) => starts.push({ buffer: node.buffer, args }),
        };
        nodes.push(node);
        return node as unknown as AudioBufferSourceNode;
      }

      async startRendering(): Promise<AudioBuffer> {
        return output;
      }
    }
    vi.stubGlobal('OfflineAudioContext', SelectiveOfflineAudioContext);

    const result = await renderAudioTimeline(
      [
        {
          src: 'video/camera-1.webm',
          startSec: 0,
          sourceInSec: 0,
          durationSec: 5,
          sourceKind: 'video',
        },
        {
          src: 'video/screen.webm',
          startSec: 0,
          sourceInSec: 0,
          durationSec: 5,
          sourceKind: 'video',
        },
        {
          src: 'video/camera-2.webm',
          startSec: 2,
          sourceInSec: 1,
          durationSec: 3,
          sourceKind: 'video',
        },
      ],
      new Map([
        ['video/camera-1.webm', new Uint8Array([1]).buffer],
        ['video/screen.webm', new Uint8Array([0]).buffer],
        ['video/camera-2.webm', new Uint8Array([2]).buffer],
      ]),
      5,
    );

    expect(result).toBe(output);
    expect(starts).toEqual([
      { buffer: decoded.get(1), args: [0, 0, 5] },
      { buffer: decoded.get(2), args: [2, 1, 3] },
    ]);
    expect(nodes.every((node) => node.buffer === null)).toBe(true);
    expect(nodes.every((node) => node.disconnect.mock.calls.length === 1)).toBe(true);
  });
});

describe('encodeAacTrack', () => {
  it('bounds a continuous narration by completed output and flushes only at the end', async () => {
    let queueSize = 0;
    let maxQueueSize = 0;
    let flushCount = 0;

    class FakeAudioEncoder {
      constructor(private readonly callbacks: AudioEncoderInit) {}
      state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured';
      get encodeQueueSize(): number {
        return queueSize;
      }
      configure(): void {
        this.state = 'configured';
      }
      encode(): void {
        queueSize++;
        maxQueueSize = Math.max(maxQueueSize, queueSize);
        setTimeout(() => {
          queueSize--;
          this.callbacks.output({} as EncodedAudioChunk, {});
        }, 0);
      }
      async flush(): Promise<void> {
        flushCount++;
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      close(): void {
        this.state = 'closed';
      }
    }
    class FakeAudioData {
      close(): void {}
    }
    vi.stubGlobal('AudioEncoder', FakeAudioEncoder);
    vi.stubGlobal('AudioData', FakeAudioData);

    const sampleRate = 48_000;
    const length = sampleRate * 3;
    const channels = [new Float32Array(length), new Float32Array(length)];
    const audioBuffer = {
      sampleRate,
      numberOfChannels: channels.length,
      length,
      getChannelData: (channel: number) => channels[channel],
    } as unknown as AudioBuffer;

    await encodeAacTrack(audioBuffer, { addAudioChunk: vi.fn() }, 128_000);

    expect(maxQueueSize).toBeLessThan(100);
    expect(flushCount).toBe(1);
  });
});

describe('muxAudioWithFfmpegWasm', () => {
  it('stops ffmpeg.wasm when it is cancelled', async () => {
    let stop!: (err: Error) => void;
    ffmpeg.exec.mockImplementation(() => new Promise((_resolve, reject) => (stop = reject)));
    ffmpeg.terminate.mockImplementation(() => stop?.(new Error('called FFmpeg.terminate()')));
    const controller = new AbortController();
    const muxing = muxAudioWithFfmpegWasm(
      new Uint8Array([1]),
      new Uint8Array([2]),
      128_000,
      { coreURL: '/vendor/core.js' },
      controller.signal,
    );
    const outcome = expect(muxing).rejects.toThrow();
    await vi.waitFor(() => expect(ffmpeg.exec).toHaveBeenCalled());
    controller.abort();
    await outcome;
    expect(ffmpeg.terminate).toHaveBeenCalled();
  });
});

describe('audioBufferToWav', () => {
  it('serializes a minimal AudioBuffer-shaped value to a RIFF/WAVE header', () => {
    // Hand-rolled AudioBuffer stand-in (jsdom has no AudioBuffer). Only the
    // fields audioBufferToWav reads are provided.
    const frames = 4;
    const left = new Float32Array([0, 0.5, -0.5, 1]);
    const right = new Float32Array([0, -1, 0.25, -0.25]);
    const fake = {
      numberOfChannels: 2,
      sampleRate: 48_000,
      length: frames,
      getChannelData: (ch: number) => (ch === 0 ? left : right),
    } as unknown as AudioBuffer;

    const wav = audioBufferToWav(fake);
    const ascii = (i: number, n: number) =>
      String.fromCharCode(...Array.from(wav.subarray(i, i + n)));
    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(36, 4)).toBe('data');
    // 44-byte header + 2 channels * 2 bytes * 4 frames = 60 bytes.
    expect(wav.byteLength).toBe(44 + frames * 2 * 2);
  });
});

describe('clipGainEnvelope', () => {
  it('is null for a unity clip without fades', () => {
    expect(clipGainEnvelope({}, 2, 5)).toBeNull();
    expect(clipGainEnvelope({ gainDb: 0 }, 2, 5)).toBeNull();
  });

  it('converts dB to linear gain and ramps the fades', () => {
    const envelope = clipGainEnvelope({ gainDb: -6, fadeInSec: 1, fadeOutSec: 2 }, 10, 5)!;
    const level = Math.pow(10, -6 / 20);
    expect(envelope).toEqual([
      { time: 10, value: 0 },
      { time: 11, value: level },
      { time: 13, value: level },
      { time: 15, value: 0 },
    ]);
  });

  it('scales fades that are longer than the clip', () => {
    const envelope = clipGainEnvelope({ fadeInSec: 3, fadeOutSec: 3 }, 0, 2)!;
    expect(envelope.map((p) => p.time)).toEqual([0, 1, 1, 2]);
  });
});

describe('renderAudioTimeline — gain automation', () => {
  it('routes an edited clip through a GainNode with its envelope', async () => {
    const calls: string[] = [];
    class GainOfflineAudioContext {
      destination = { id: 'dest' };
      async decodeAudioData(): Promise<AudioBuffer> {
        return { id: 'buf' } as unknown as AudioBuffer;
      }
      createBufferSource(): AudioBufferSourceNode {
        return {
          buffer: null,
          connect: (target: { id?: string }) => calls.push(`source→${target.id ?? '?'}`),
          disconnect: vi.fn(),
          start: (...args: number[]) => calls.push(`start ${args.join(',')}`),
        } as unknown as AudioBufferSourceNode;
      }
      createGain(): GainNode {
        return {
          id: 'gain',
          gain: {
            setValueAtTime: (v: number, t: number) => calls.push(`set ${v}@${t}`),
            linearRampToValueAtTime: (v: number, t: number) => calls.push(`ramp ${v}@${t}`),
          },
          connect: (target: { id?: string }) => calls.push(`gain→${target.id ?? '?'}`),
        } as unknown as GainNode;
      }
      async startRendering(): Promise<AudioBuffer> {
        return { id: 'out' } as unknown as AudioBuffer;
      }
    }
    vi.stubGlobal('OfflineAudioContext', GainOfflineAudioContext);

    await renderAudioTimeline(
      [{ src: 'a.webm', startSec: 1, sourceInSec: 0, durationSec: 4, fadeInSec: 0.5 }],
      new Map([['a.webm', new Uint8Array([1]).buffer]]),
      5,
    );
    expect(calls).toEqual(['set 0@1', 'ramp 1@1.5', 'source→gain', 'gain→dest', 'start 1,0,4']);
  });
});
