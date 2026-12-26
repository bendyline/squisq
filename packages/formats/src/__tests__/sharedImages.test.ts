/**
 * Tests for the shared ext→MIME map (`shared/images.ts`).
 */

import { describe, it, expect } from 'vitest';
import { extToMime, readImageDimensions } from '../shared/images';

describe('readImageDimensions', () => {
  /** `size` zero bytes with the values set, each `[offset, bits, value]`. */
  function header(size: number, fields: [number, 16 | 32, number][], littleEndian = true) {
    const view = new DataView(new ArrayBuffer(size));
    for (const [offset, bits, value] of fields) {
      if (bits === 16) view.setUint16(offset, value, littleEndian);
      else view.setInt32(offset, value, littleEndian);
    }
    return view.buffer;
  }

  it('gives a metafile the size it was drawn at, at 96 pixels an inch', () => {
    // An EMF frame of 2 × 1 inches, in hundredths of a millimetre.
    const emf = header(88, [
      [0, 32, 1],
      [24, 32, 100],
      [32, 32, 5180],
      [36, 32, 2540],
      [40, 32, 0x464d4520],
    ]);
    expect(readImageDimensions(emf)).toEqual({ width: 192, height: 96 });
    // A placeable WMF of 1440 × 720 units, 1440 to the inch.
    const wmf = header(40, [
      [0, 32, 0x9ac6cdd7 | 0],
      [10, 16, 1440],
      [12, 16, 720],
      [14, 16, 1440],
    ]);
    expect(readImageDimensions(wmf)).toEqual({ width: 96, height: 48 });
  });

  it('reads a BMP stored from the top down, and the largest picture of an ICO', () => {
    const bmp = header(54, [
      [0, 16, 0x4d42],
      [18, 32, 300],
      [22, 32, -150],
    ]);
    expect(readImageDimensions(bmp)).toEqual({ width: 300, height: 150 });
    const ico = header(38, [
      [2, 16, 1],
      [4, 16, 2],
      [6, 16, 0x1010],
      [22, 16, 0],
    ]);
    expect(readImageDimensions(ico)).toEqual({ width: 256, height: 256 });
  });

  it.each([true, false])('reads a TIFF (little-endian: %s)', (littleEndian) => {
    const tiff = header(
      40,
      [
        [0, 16, littleEndian ? 0x4949 : 0x4d4d],
        [2, 16, 42],
        [4, 32, 8],
        [8, 16, 2],
        [10, 16, 256],
        [12, 16, 3],
        [18, 16, 640],
        [22, 16, 257],
        [24, 16, 4],
        [30, 32, 480],
      ],
      littleEndian,
    );
    expect(readImageDimensions(tiff)).toEqual({ width: 640, height: 480 });
    expect(readImageDimensions(tiff.slice(0, 26))).toBeNull();
  });
});

describe('extToMime', () => {
  it('is dot-tolerant and case-insensitive', () => {
    expect(extToMime('png')).toBe('image/png');
    expect(extToMime('.png')).toBe('image/png');
    expect(extToMime('.PNG')).toBe('image/png');
    expect(extToMime('PNG')).toBe('image/png');
  });

  it('resolves .avif to image/avif', () => {
    expect(extToMime('avif')).toBe('image/avif');
    expect(extToMime('.avif')).toBe('image/avif');
  });

  it('covers images, audio and video', () => {
    expect(extToMime('jpg')).toBe('image/jpeg');
    expect(extToMime('jpeg')).toBe('image/jpeg');
    expect(extToMime('gif')).toBe('image/gif');
    expect(extToMime('webp')).toBe('image/webp');
    expect(extToMime('bmp')).toBe('image/bmp');
    expect(extToMime('svg')).toBe('image/svg+xml');
    expect(extToMime('tiff')).toBe('image/tiff');
    expect(extToMime('tif')).toBe('image/tiff');
    expect(extToMime('emf')).toBe('image/emf');
    expect(extToMime('wmf')).toBe('image/wmf');
    expect(extToMime('ico')).toBe('image/x-icon');
    expect(extToMime('mp3')).toBe('audio/mpeg');
    expect(extToMime('wav')).toBe('audio/wav');
    expect(extToMime('ogg')).toBe('audio/ogg');
    expect(extToMime('mp4')).toBe('video/mp4');
    expect(extToMime('webm')).toBe('video/webm');
  });

  it('gives a clip a type browsers play it as', () => {
    expect(extToMime('m4a')).toBe('audio/mp4');
    expect(extToMime('opus')).toBe('audio/ogg');
    expect(extToMime('m4v')).toBe('video/mp4');
    // `video/quicktime` is refused even for a file the browser can play.
    expect(extToMime('mov')).toBe('video/mp4');
  });

  it('returns application/octet-stream for unknown / empty extensions', () => {
    expect(extToMime('xyz')).toBe('application/octet-stream');
    expect(extToMime('')).toBe('application/octet-stream');
  });
});
