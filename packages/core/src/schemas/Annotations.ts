/**
 * Annotations — words and marks squisq draws over a block's picture.
 *
 * A block may carry `annotations`: a badge naming what the picture is ("3D view · before the
 * 2024 restoration"), pins with a few words on a place in it ("Here until 1999"), arrows from one
 * place to another, and rings round a detail. squisq draws them itself, in the player and in
 * rendered video alike, instead of the picture having them burned in: they stay sharp at any
 * size, keep clear of the player's own caption band, keep their place when a slide's shape crops
 * the picture differently, and can be reworded without encoding the video again.
 *
 * Points are fractions of the picture, from its top left (`{ x: 0.5, y: 0.5 }` is its middle).
 * With the block's `annotationAspect` (the picture's width ÷ height), they are on the picture as
 * the media templates draw it, filling the slide (cover), so a point stays on the same spot of a
 * 16:9 video shown in a square slide, and a point the crop cuts off is not drawn. Without it they
 * are fractions of the slide. A point may follow a track instead: keys in seconds from the block's
 * start, straight between keys (for a place that moves across a filmed shot; a key may say the
 * place is out of sight).
 *
 * Times are seconds from the block's start: an annotation appears at `from` (fading in over
 * 0.3 s; at once when `from` is not given) and leaves at `until` (fading out over the 0.5 s before
 * it; stays to the block's end when not given).
 *
 * Related files:
 * - doc/annotations.ts — placing them on a slide: points, tracks, fades, keyframes
 * - schemas/BlockTemplates.ts — `annotations` / `annotationAspect` on template blocks, and per
 *   orientation on `videoWithCaption`'s `sources`
 * - react: layers/AnnotationOverlay.tsx — draws them
 */

/** A slide corner, for a badge. */
export type AnnotationCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** A point on the picture: fractions of its width and height from its top left. */
export interface AnnotationSpot {
  x: number;
  y: number;
}

/** One key of a tracked point: where it is `t` seconds into the block, and whether it is in sight. */
export interface AnnotationTrackKey extends AnnotationSpot {
  t: number;
  /** False where the place is hidden (behind something, or out of the picture). Default true. */
  visible?: boolean;
}

/** A point that moves: keys in time order, straight between them, held before and after. */
export interface AnnotationTrack {
  track: AnnotationTrackKey[];
}

/** Where an annotation points: a fixed spot, or a track. */
export type AnnotationPoint = AnnotationSpot | AnnotationTrack;

interface AnnotationBase {
  /** Seconds from the block's start it appears at (fading in over 0.3 s). Default: at once. */
  from?: number;
  /** Seconds from the block's start it is gone by (fading out over the 0.5 s before). Default: never. */
  until?: number;
  /** Its accent colour (CSS). Default: the theme's `highlight`. */
  accent?: string;
}

/**
 * A badge in a corner saying what the picture is: `lead` in the accent colour, in capitals
 * ("3D VIEW"), then `text`. Top corners sit below the player's caption band when it shows one.
 */
export interface BadgeAnnotation extends AnnotationBase {
  type: 'badge';
  lead?: string;
  text?: string;
  /** Default `top-left`. */
  corner?: AnnotationCorner;
}

/** A pin standing on a place: a dot, a stem and, above it, a few words. */
export interface PinAnnotation extends AnnotationBase {
  type: 'pin';
  at: AnnotationPoint;
  text?: string;
}

/** An arrow from one place to another, drawn from its tail over 0.8 s, with words at its tail. */
export interface ArrowAnnotation extends AnnotationBase {
  type: 'arrow';
  tail: AnnotationSpot;
  head: AnnotationSpot;
  text?: string;
}

/** A ring round a detail, with words above it. */
export interface RingAnnotation extends AnnotationBase {
  type: 'ring';
  at: AnnotationPoint;
  /** Radius as a fraction of the slide's shorter side. */
  radius: number;
  text?: string;
}

/** Something drawn over a block's picture. */
export type Annotation = BadgeAnnotation | PinAnnotation | ArrowAnnotation | RingAnnotation;

/** Seconds an annotation fades in over, from `from`. */
export const ANNOTATION_FADE_IN_SECONDS = 0.3;
/** Seconds an annotation fades out over, ending at `until`. */
export const ANNOTATION_FADE_OUT_SECONDS = 0.5;
/** Seconds an arrow takes to draw itself. */
export const ANNOTATION_ARROW_DRAW_SECONDS = 0.8;

const isNum = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

/** Whether a value is a fixed spot. */
export function isAnnotationSpot(value: unknown): value is AnnotationSpot {
  const spot = value as Partial<AnnotationSpot> | null;
  return !!spot && typeof spot === 'object' && isNum(spot.x) && isNum(spot.y);
}

/** Whether a value is a track. */
export function isAnnotationTrack(value: unknown): value is AnnotationTrack {
  const track = (value as Partial<AnnotationTrack> | null)?.track;
  return (
    Array.isArray(track) &&
    track.length > 0 &&
    track.every((key) => isAnnotationSpot(key) && isNum((key as AnnotationTrackKey).t))
  );
}

/**
 * What is wrong with a block's annotations, as messages naming each by index (an empty list when
 * nothing is). Renderers skip an annotation they cannot draw instead of failing the slide.
 */
export function validateAnnotations(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return ['annotations must be a list'];
  const errors: string[] = [];
  value.forEach((raw, index) => {
    const where = `annotations[${index}]`;
    const a = raw as Partial<Annotation> & Record<string, unknown>;
    if (!a || typeof a !== 'object') {
      errors.push(`${where} is not an object`);
      return;
    }
    if (a.from !== undefined && (!isNum(a.from) || a.from < 0))
      errors.push(`${where}.from must be seconds ≥ 0`);
    if (a.until !== undefined && (!isNum(a.until) || a.until <= (isNum(a.from) ? a.from : 0))) {
      errors.push(`${where}.until must be seconds after from`);
    }
    if (a.accent !== undefined && !isText(a.accent))
      errors.push(`${where}.accent must be a CSS colour`);
    const point = (key: string): void => {
      const p = a[key];
      if (!isAnnotationSpot(p) && !isAnnotationTrack(p))
        errors.push(`${where}.${key} must be { x, y } or { track: [{ t, x, y }] }`);
    };
    switch (a.type) {
      case 'badge':
        if (!isText(a.lead) && !isText(a.text)) errors.push(`${where}: a badge needs lead or text`);
        if (
          a.corner !== undefined &&
          !['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(a.corner as string)
        ) {
          errors.push(`${where}.corner must be top-left, top-right, bottom-left or bottom-right`);
        }
        break;
      case 'pin':
        point('at');
        break;
      case 'arrow':
        if (!isAnnotationSpot(a.tail)) errors.push(`${where}.tail must be { x, y }`);
        if (!isAnnotationSpot(a.head)) errors.push(`${where}.head must be { x, y }`);
        break;
      case 'ring':
        point('at');
        if (!isNum(a.radius) || (a.radius as number) <= 0)
          errors.push(`${where}.radius must be a fraction > 0`);
        break;
      default:
        errors.push(`${where}.type must be badge, pin, arrow or ring`);
    }
  });
  return errors;
}
