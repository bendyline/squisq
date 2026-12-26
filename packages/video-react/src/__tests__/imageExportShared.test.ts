import { describe, expect, it } from 'vitest';
import { canvasToImageBlob } from '../imageExportShared.js';

/** A canvas whose browser writes only the given types, and PNG for any other. */
function canvasWriting(types: string[]): HTMLCanvasElement {
  return {
    toBlob: (callback: BlobCallback, type = 'image/png') =>
      callback(new Blob(['x'], { type: types.includes(type) ? type : 'image/png' })),
  } as HTMLCanvasElement;
}

describe('canvasToImageBlob', () => {
  it('returns the image in the chosen format', async () => {
    const canvas = canvasWriting(['image/webp']);
    await expect(canvasToImageBlob(canvas, 'webp', 0.9)).resolves.toMatchObject({
      type: 'image/webp',
    });
  });

  it('refuses a PNG that a browser gives for a format it cannot write', async () => {
    const canvas = canvasWriting(['image/jpeg']);
    await expect(canvasToImageBlob(canvas, 'webp', 0.9)).rejects.toThrow(
      'This browser cannot save WebP images. Choose PNG or JPEG.',
    );
    await expect(canvasToImageBlob(canvas, 'png', 0.9)).resolves.toMatchObject({
      type: 'image/png',
    });
  });
});
