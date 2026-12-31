import { AudioSampleSink, Input, InputAudioTrack } from 'mediabunny';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openMediaAudio } from '../mediaEdit/mediaAudioSource.js';
import { createRnnoiseDenoiserFactory } from '../mediaEdit/rnnoiseDenoiser.js';

describe('createRnnoiseDenoiserFactory', () => {
  it('loads the module again after a failed load, and once after that', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValue({
        frameSize: 480,
        createDenoiseState: () => ({ processFrame: () => 1, destroy: () => {} }),
      });
    const createDenoiser = createRnnoiseDenoiserFactory(load);
    await expect(createDenoiser()).rejects.toThrow('fetch failed');
    await expect(createDenoiser()).resolves.toMatchObject({ frameSize: 480 });
    await createDenoiser();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('openMediaAudio', () => {
  afterEach(() => vi.restoreAllMocks());

  it('closes the file when its audio track cannot be read', async () => {
    const dispose = vi.spyOn(Input.prototype, 'dispose');
    await expect(openMediaAudio(new Blob(['not a media file']))).rejects.toThrow();
    expect(dispose).toHaveBeenCalledTimes(1);

    vi.spyOn(Input.prototype, 'getPrimaryAudioTrack').mockResolvedValue({
      computeDuration: () => Promise.reject(new Error('truncated')),
    } as unknown as Awaited<ReturnType<Input['getPrimaryAudioTrack']>>);
    await expect(openMediaAudio(new Blob(['x']))).rejects.toThrow('truncated');
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  type Track = Awaited<ReturnType<Input['getPrimaryAudioTrack']>>;
  type Samples = ReturnType<AudioSampleSink['samples']>;

  function declareTrack(sampleRate: number, durationSec: number): void {
    const track = Object.create(InputAudioTrack.prototype, {
      sampleRate: { value: sampleRate },
      numberOfChannels: { value: 1 },
      computeDuration: { value: () => Promise.resolve(durationSec) },
    }) as Track;
    vi.spyOn(Input.prototype, 'getPrimaryAudioTrack').mockResolvedValue(track);
  }

  it.each([1, 2_999, 768_001, 4_294_967_295, Number.NaN])(
    'refuses a file that declares a sample rate of %s, and closes it',
    async (rate) => {
      const dispose = vi.spyOn(Input.prototype, 'dispose');
      declareTrack(rate, 1);
      await expect(openMediaAudio(new Blob(['x']))).rejects.toThrow('Unsupported sample rate');
      expect(dispose).toHaveBeenCalledTimes(1);
    },
  );

  it.each([44_100, 48_000])('makes long silence in short blocks at %i Hz', async (rate) => {
    // Ten seconds of nothing, a tenth of a second of sound, then nothing to the end.
    const sound = Math.round(rate / 10);
    declareTrack(rate, 20);
    vi.spyOn(AudioSampleSink.prototype, 'samples').mockImplementation(
      () =>
        (async function* () {
          yield {
            timestamp: 10,
            numberOfFrames: sound,
            numberOfChannels: 1,
            copyTo: (plane: Float32Array) => plane.fill(0.5),
            close: () => undefined,
          };
        })() as unknown as Samples,
    );
    const source = await openMediaAudio(new Blob(['x']));
    let at = 0;
    let longest = 0;
    let first = -1;
    let last = -1;
    for await (const [block] of source!.open()) {
      longest = Math.max(longest, block.length);
      block.forEach((value, i) => {
        if (Math.abs(value) < 0.25) return;
        if (first < 0) first = at + i;
        last = at + i;
      });
      at += block.length;
    }
    expect(at).toBe(20 * 48_000);
    expect(longest).toBeLessThanOrEqual(48_100);
    // The sound still lies at its own time.
    expect(Math.abs(first - 480_000)).toBeLessThanOrEqual(1);
    expect(Math.abs(last - 484_800)).toBeLessThanOrEqual(1);
  });
});
