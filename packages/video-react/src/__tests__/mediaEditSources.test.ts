import { Input } from 'mediabunny';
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
});
