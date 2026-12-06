import { describe, expect, it } from 'vitest';
import {
  resolveImageFraming,
  tallCropTop,
  WHOLE_PICTURE_BELOW,
} from '../doc/utils/imageFraming.js';

/**
 * A cover crop about the centre cut the heads off standing portraits in 16:9
 * slides. Each photo is now framed from its own shape: shown whole when a crop
 * would lose most of it, cropped high when it is moderately tall, and about
 * the subject when the layer says where that is.
 */
const landscape = { width: 1920, height: 1080 };
const portrait = { width: 1080, height: 1920 };

describe('resolveImageFraming', () => {
  it('crops about the centre while the shape is unknown', () => {
    expect(resolveImageFraming({ box: landscape, dominant: true })).toEqual({
      mode: 'cover',
      position: { x: 0.5, y: 0.5 },
    });
    expect(resolveImageFraming({ sourceAspect: Number.NaN, box: landscape })).toEqual({
      mode: 'cover',
      position: { x: 0.5, y: 0.5 },
    });
  });

  it('shows a standing portrait whole, as tall as a 16:9 frame, centred', () => {
    const framing = resolveImageFraming({ sourceAspect: 2 / 3, box: landscape, dominant: true });
    expect(framing.mode).toBe('whole');
    if (framing.mode !== 'whole') return;
    expect(framing.picture.height).toBe(1080);
    expect(framing.picture.width).toBeCloseTo(720);
    expect(framing.picture.x).toBeCloseTo(600);
    expect(framing.picture.y).toBe(0);
  });

  it('shows a square photo whole in 16:9, a 4:3 one cropped', () => {
    expect(resolveImageFraming({ sourceAspect: 1, box: landscape, dominant: true }).mode).toBe(
      'whole',
    );
    expect(resolveImageFraming({ sourceAspect: 4 / 3, box: landscape, dominant: true }).mode).toBe(
      'cover',
    );
  });

  it('keeps grid tiles and insets cropped, toward the top of a tall photo', () => {
    const framing = resolveImageFraming({ sourceAspect: 2 / 3, box: landscape, dominant: false });
    expect(framing).toEqual({ mode: 'cover', position: { x: 0.5, y: 0.3 } });
  });

  it('crops a moderately tall photo higher the more of it is lost', () => {
    expect(tallCropTop(0.9)).toBe(0.5);
    expect(tallCropTop(0.85)).toBe(0.5);
    expect(tallCropTop(WHOLE_PICTURE_BELOW)).toBeCloseTo(0.3);
    const between = tallCropTop(0.725);
    expect(between).toBeGreaterThan(0.3);
    expect(between).toBeLessThan(0.5);
    // 4:3 in 16:9 keeps 75% of its height
    const framing = resolveImageFraming({ sourceAspect: 4 / 3, box: landscape, dominant: true });
    expect(framing.mode).toBe('cover');
    expect(framing.position.y).toBeCloseTo(tallCropTop(0.75));
  });

  it('shows a panorama whole in a landscape frame, and leaves wide photos in a portrait one to the pan', () => {
    const panorama = resolveImageFraming({ sourceAspect: 3.5, box: landscape, dominant: true });
    expect(panorama.mode).toBe('whole');
    if (panorama.mode === 'whole') {
      expect(panorama.picture.width).toBe(1920);
      expect(panorama.picture.height).toBeCloseTo(1920 / 3.5);
      expect(panorama.picture.y).toBeCloseTo((1080 - 1920 / 3.5) / 2);
    }
    expect(resolveImageFraming({ sourceAspect: 2, box: landscape, dominant: true })).toEqual({
      mode: 'cover',
      position: { x: 0.5, y: 0.5 },
    });
    expect(resolveImageFraming({ sourceAspect: 16 / 9, box: portrait, dominant: true })).toEqual({
      mode: 'cover',
      position: { x: 0.5, y: 0.5 },
    });
  });

  it('shows a very tall photo whole in a portrait frame too', () => {
    const framing = resolveImageFraming({ sourceAspect: 0.25, box: portrait, dominant: true });
    expect(framing.mode).toBe('whole');
  });

  it('crops about a given focus, clamped to the photo', () => {
    expect(
      resolveImageFraming({
        sourceAspect: 2 / 3,
        box: landscape,
        dominant: true,
        focus: { x: 0.4, y: 0.18 },
      }),
    ).toEqual({ mode: 'cover', position: { x: 0.4, y: 0.18 } });
    expect(resolveImageFraming({ box: landscape, focus: { x: -1, y: 2 } }).position).toEqual({
      x: 0,
      y: 1,
    });
  });

  it('ignores a malformed focus', () => {
    const framing = resolveImageFraming({
      sourceAspect: 2 / 3,
      box: landscape,
      dominant: true,
      focus: { x: Number.NaN, y: 0.2 },
    });
    expect(framing.mode).toBe('whole');
  });
});
