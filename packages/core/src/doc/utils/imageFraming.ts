/**
 * imageFraming
 *
 * How a photo fills the box an image layer gives it, once the photo's own
 * shape is known. A cover fit used to crop every photo about its centre, which
 * is right for a photo close to the box's shape and wrong for one that is not:
 * a standing portrait (2:3) in a 16:9 frame keeps only the middle 38% of its
 * height, the subject's chest, and loses the head.
 *
 * Three framings, chosen per photo by `resolveImageFraming`:
 * - **focus**: the layer says where the subject is (`content.focus`). The crop
 *   keeps that point at the same relative place in the frame (CSS
 *   `object-position` semantics), whatever the shapes.
 * - **whole**: the layer is the slide's main picture and a cover crop would
 *   keep less than `WHOLE_PICTURE_BELOW` of the photo's height (a tall photo)
 *   or width (a wide one in a landscape box). The renderer shows the whole
 *   photo, as tall (or wide) as the box, over a blurred copy of itself.
 *   Wide photos in portrait boxes are left to the renderer's portrait pan.
 * - **cover**: everything else. A photo taller than its box is cropped toward
 *   its upper part, where faces, heads and spires are, the more so the more
 *   of it is lost (`tallCropTop`); a wider one stays centred.
 *
 * Usage: `@bendyline/squisq-react`'s ImageLayer measures the photo (and the
 * player measures every photo before an offline render publishes its render
 * API, so the first frame of a slide is framed the same as the rest), then
 * calls `resolveImageFraming` with the layer's box.
 *
 * Related files:
 * - schemas/Doc.ts — `ImageLayer.content.focus`, `ImageFocus`
 * - react/src/layers/ImageLayer.tsx — draws each framing
 * - react/src/utils/imageAspects.ts — measures photos, caches their shapes
 *
 * Gotcha: positions are CSS `object-position` fractions, not crop centres:
 * `y: 0.3` puts the photo's point 30% down at 30% down the frame, so the
 * point is always in view, and the crop's top edge lies 30% of the way
 * between the photo's top and the lowest top the crop could have.
 */

import type { ImageFocus } from '../../schemas/Doc.js';

/** A rectangle in the layer box's own coordinates (px). */
export interface FramingRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ImageFraming =
  /** Fill the box, cropping the photo; `position` as CSS `object-position` fractions. */
  | { mode: 'cover'; position: ImageFocus }
  /**
   * The whole photo at `picture` (inside the box), over a blurred cover copy
   * of itself filling the box.
   */
  | { mode: 'whole'; position: ImageFocus; picture: FramingRect };

export interface ImageFramingInput {
  /** The photo's width / height; undefined while it is not known. */
  sourceAspect?: number;
  /** The layer's box (px). */
  box: { width: number; height: number };
  /** Where the subject is, from the layer (`content.focus`). */
  focus?: ImageFocus;
  /**
   * Whether the layer is the slide's main picture (filling most of the
   * frame). Only a main picture is ever shown whole: a grid tile or an inset
   * keeps its cover crop.
   */
  dominant?: boolean;
}

/**
 * A main picture is shown whole when a cover crop would keep less than this
 * share of its height (or width). 0.6 in 16:9 means a photo narrower than
 * 1.07:1: squares, portraits, standing figures.
 */
export const WHOLE_PICTURE_BELOW = 0.6;

/** A crop that keeps at least this share of a tall photo stays centred. */
const CENTRED_ABOVE = 0.85;
/** The crop's position (`object-position` y) once a tall photo loses 40% or more. */
const TALLEST_CROP_TOP = 0.3;

const CENTRE: ImageFocus = { x: 0.5, y: 0.5 };
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/**
 * The `object-position` y for a photo taller than its box when a share
 * `visible` of its height stays in view: centred while little is lost,
 * moving up to `TALLEST_CROP_TOP` as more is.
 */
export function tallCropTop(visible: number): number {
  if (visible >= CENTRED_ABOVE) return 0.5;
  if (visible <= WHOLE_PICTURE_BELOW) return TALLEST_CROP_TOP;
  const t = (CENTRED_ABOVE - visible) / (CENTRED_ABOVE - WHOLE_PICTURE_BELOW);
  return 0.5 - t * (0.5 - TALLEST_CROP_TOP);
}

/** Whether a focus point is usable: two finite numbers. */
export function isImageFocus(value: unknown): value is ImageFocus {
  if (!value || typeof value !== 'object') return false;
  const { x, y } = value as Record<string, unknown>;
  return typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y);
}

/** How a cover-fit photo fills its box. See the module notes. */
export function resolveImageFraming(input: ImageFramingInput): ImageFraming {
  const { sourceAspect, box, focus, dominant = false } = input;
  if (isImageFocus(focus)) {
    return { mode: 'cover', position: { x: clamp01(focus.x), y: clamp01(focus.y) } };
  }
  if (
    sourceAspect === undefined ||
    !Number.isFinite(sourceAspect) ||
    sourceAspect <= 0 ||
    !(box.width > 0) ||
    !(box.height > 0)
  ) {
    return { mode: 'cover', position: CENTRE };
  }
  const boxAspect = box.width / box.height;

  if (sourceAspect < boxAspect) {
    // Taller than the box: a cover crop keeps this share of its height.
    const visible = sourceAspect / boxAspect;
    if (dominant && visible < WHOLE_PICTURE_BELOW) {
      const width = box.height * sourceAspect;
      return {
        mode: 'whole',
        position: CENTRE,
        picture: { x: (box.width - width) / 2, y: 0, width, height: box.height },
      };
    }
    return { mode: 'cover', position: { x: 0.5, y: tallCropTop(visible) } };
  }

  // Wider than the box: a cover crop keeps this share of its width. Only a
  // landscape box shows it whole; a portrait one pans across it instead.
  const visible = boxAspect / sourceAspect;
  if (dominant && boxAspect >= 1 && visible < WHOLE_PICTURE_BELOW) {
    const height = box.width / sourceAspect;
    return {
      mode: 'whole',
      position: CENTRE,
      picture: { x: 0, y: (box.height - height) / 2, width: box.width, height },
    };
  }
  return { mode: 'cover', position: CENTRE };
}
