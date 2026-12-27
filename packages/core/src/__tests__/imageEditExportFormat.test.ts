import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportImageEditDoc } from '../imageEdit/export';
import { createEmptyImageEditDoc } from '../imageEdit/state';
import { MemoryContentContainer } from '../storage/ContentContainer';

/** A browser that loads any picture but only writes PNG, as Safari does for WebP. */
class PngOnlyCanvas {
  getContext() {
    return { drawImage() {}, fillRect() {} };
  }
  async convertToBlob() {
    return new Blob(['png'], { type: 'image/png' });
  }
}
class LoadingImage {
  onload: (() => void) | null = null;
  set src(_url: string) {
    queueMicrotask(() => this.onload?.());
  }
}

describe('exportImageEditDoc in a browser that cannot write WebP', () => {
  beforeEach(() => {
    vi.stubGlobal('OffscreenCanvas', PngOnlyCanvas);
    vi.stubGlobal('Image', LoadingImage);
  });
  afterEach(() => vi.unstubAllGlobals());

  const doc = createEmptyImageEditDoc(4, 4);
  const container = new MemoryContentContainer();

  it('rejects instead of passing a PNG off as WebP', async () => {
    await expect(exportImageEditDoc(doc, container, { format: 'webp' })).rejects.toThrow(
      'this browser cannot write image/webp',
    );
  });

  it('returns the PNG, typed as one, when asked to', async () => {
    const blob = await exportImageEditDoc(doc, container, { format: 'webp', pngFallback: true });
    expect(blob.type).toBe('image/png');
  });
});
