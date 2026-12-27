/**
 * Annotations on a slide: where each one stands, and how it moves and fades over the block's time.
 *
 * `placeAnnotations` turns a block's annotations (schemas/Annotations.ts: points as fractions of
 * the picture, times in block seconds) into what a renderer draws: points in viewport pixels, the
 * picture's cover crop applied (`annotationAspect`), and for each annotation a list of frames, its
 * point and opacity at given seconds, straight between them. The renderer (react's
 * AnnotationOverlay) either reads a frame for the block's time (`annotationStateAt`: frame capture,
 * a paused player, reduced motion) or runs the frames as a CSS animation (`annotationKeyframes`)
 * that plays smoothly between the player's clock updates and that frame capture seeks like every
 * other layer animation. Both give the same picture at the same second.
 *
 * Sizes follow the slide's shorter side (a 1080-pixel basis), so a badge is the same share of a
 * 1920×1080 video, a 1080×1920 Short and a 1080×1080 square. The badge's corner inset is the
 * slide's own; the player adds room for its caption band (react's `captionInsets`).
 *
 * `annotationsForOrientation` picks a block's annotations for the slide's shape: a video block
 * with per-orientation `sources` may carry annotations for each (a tall film frames a place
 * elsewhere than the wide one), else the block's own.
 *
 * Related files:
 * - schemas/Annotations.ts — the authored shape and its validation
 * - doc/templates/index.ts — `expandDocBlocks` carries them onto the expanded block
 * - react: layers/AnnotationOverlay.tsx, BlockRenderer.tsx, DocPlayer.tsx (caption insets)
 */

import {
  ANNOTATION_FADE_IN_SECONDS,
  ANNOTATION_FADE_OUT_SECONDS,
  isAnnotationTrack,
  validateAnnotations,
  type Annotation,
  type AnnotationCorner,
  type AnnotationPoint,
  type AnnotationSpot,
} from '../schemas/Annotations.js';
import { resolveFontFamily } from '../schemas/fontStacks.js';
import type { Theme } from '../schemas/Theme.js';
import type { ViewportConfig, ViewportOrientation } from '../schemas/Viewport.js';

/** The slide's size: all placement reads of a viewport. */
export type AnnotationViewport = Pick<ViewportConfig, 'width' | 'height'>;

/** The annotation's point (viewport px) and opacity at `t` seconds into the block. */
export interface AnnotationFrame {
  t: number;
  x: number;
  y: number;
  opacity: number;
}

interface PlacedBase {
  /** Its index in the block's `annotations`. */
  index: number;
  accent: string;
  fontFamily: string;
  /** Size factor: the slide's shorter side ÷ 1080. */
  scale: number;
  /** Its path through the block's time (one frame when it never changes). */
  frames: AnnotationFrame[];
}

/** A badge, placed: its corner and how far in from it. */
export interface PlacedBadge extends PlacedBase {
  type: 'badge';
  lead?: string;
  text?: string;
  corner: AnnotationCorner;
  inset: { x: number; y: number };
}

/** A pin, placed: its frames carry the point its dot stands on. */
export interface PlacedPin extends PlacedBase {
  type: 'pin';
  text?: string;
}

/** An arrow, placed: tail and head in viewport px, and when it starts drawing itself. */
export interface PlacedArrow extends PlacedBase {
  type: 'arrow';
  tail: { x: number; y: number };
  head: { x: number; y: number };
  text?: string;
  drawFrom: number;
}

/** A ring, placed: its frames carry its centre. */
export interface PlacedRing extends PlacedBase {
  type: 'ring';
  radius: number;
  text?: string;
}

export type PlacedAnnotation = PlacedBadge | PlacedPin | PlacedArrow | PlacedRing;

/** What `placeAnnotations` needs to know of the slide. */
export interface PlaceAnnotationsOptions {
  viewport: AnnotationViewport;
  /** The picture's width ÷ height when points are on a picture filling the slide (cover). */
  aspect?: number;
  theme?: Theme;
}

const FALLBACK_ACCENT = '#e2b04a';
const FALLBACK_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Where a point of the picture lands on the slide, and whether the slide shows it. */
export function annotationSpotOnSlide(
  spot: AnnotationSpot,
  viewport: AnnotationViewport,
  aspect?: number,
): { x: number; y: number; inside: boolean } {
  const { width: W, height: H } = viewport;
  let x: number;
  let y: number;
  if (aspect && Number.isFinite(aspect) && aspect > 0) {
    // The picture fills the slide (cover): scaled until both sides are covered, centred.
    const scale = Math.max(W / aspect, H);
    const drawnW = aspect * scale;
    const drawnH = scale;
    x = (W - drawnW) / 2 + spot.x * drawnW;
    y = (H - drawnH) / 2 + spot.y * drawnH;
  } else {
    x = spot.x * W;
    y = spot.y * H;
  }
  return { x, y, inside: x >= 0 && x <= W && y >= 0 && y <= H };
}

/** Opacity of an annotation's own window (`from`, `until`) at `t`. */
function windowOpacity(annotation: Annotation, t: number): number {
  let opacity = 1;
  if (annotation.from !== undefined) {
    if (t < annotation.from) return 0;
    opacity = Math.min(1, (t - annotation.from) / ANNOTATION_FADE_IN_SECONDS);
  }
  if (annotation.until !== undefined) {
    if (t >= annotation.until) return 0;
    opacity = Math.min(opacity, (annotation.until - t) / ANNOTATION_FADE_OUT_SECONDS);
  }
  return Math.max(0, Math.min(1, opacity));
}

/** A point's spot at `t` and how much it is in sight (0–1), along its track when it has one. */
function pointAt(point: AnnotationPoint, t: number): { spot: AnnotationSpot; sight: number } {
  if (!isAnnotationTrack(point)) return { spot: point, sight: 1 };
  const keys = [...point.track].sort((a, b) => a.t - b.t);
  const sight = (k: (typeof keys)[number]) => (k.visible === false ? 0 : 1);
  if (t <= keys[0].t) return { spot: keys[0], sight: sight(keys[0]) };
  const last = keys[keys.length - 1];
  if (t >= last.t) return { spot: last, sight: sight(last) };
  const after = keys.findIndex((k) => k.t > t);
  const a = keys[after - 1];
  const b = keys[after];
  const f = (t - a.t) / (b.t - a.t);
  return {
    spot: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f },
    sight: sight(a) + (sight(b) - sight(a)) * f,
  };
}

/** The times an annotation's frames are taken at: its window's edges and its track's keys. */
function frameTimes(annotation: Annotation, point?: AnnotationPoint): number[] {
  const times = new Set<number>();
  const add = (t: number) => {
    if (Number.isFinite(t) && t >= 0) times.add(Math.round(t * 1000) / 1000);
  };
  if (annotation.from !== undefined) {
    add(annotation.from);
    add(annotation.from + ANNOTATION_FADE_IN_SECONDS);
  }
  if (annotation.until !== undefined) {
    // Gone within the fade itself, it starts part-way through it.
    add(Math.max(0, annotation.until - ANNOTATION_FADE_OUT_SECONDS));
    add(annotation.until);
  }
  if (point && isAnnotationTrack(point)) for (const key of point.track) add(key.t);
  if (times.size === 0) add(0);
  return [...times].sort((a, b) => a - b);
}

function framesFor(
  annotation: Annotation,
  options: PlaceAnnotationsOptions,
  point?: AnnotationPoint,
): AnnotationFrame[] {
  return frameTimes(annotation, point).map((t) => {
    let x = 0;
    let y = 0;
    let sight = 1;
    if (point) {
      const at = pointAt(point, t);
      const placed = annotationSpotOnSlide(at.spot, options.viewport, options.aspect);
      x = round(placed.x);
      y = round(placed.y);
      sight = placed.inside ? at.sight : 0;
    }
    return { t, x, y, opacity: round(windowOpacity(annotation, t) * sight, 3) };
  });
}

/**
 * Annotations placed on a slide, in their order. One that does not validate is left out (a
 * renderer draws what it can; `validateAnnotations` says what is wrong).
 */
export function placeAnnotations(
  annotations: readonly Annotation[] | undefined,
  options: PlaceAnnotationsOptions,
): PlacedAnnotation[] {
  if (!annotations || annotations.length === 0) return [];
  const { viewport, theme } = options;
  const scale = Math.min(viewport.width, viewport.height) / 1080;
  const accentDefault = theme?.colors.highlight ?? FALLBACK_ACCENT;
  const fontFamily = resolveFontFamily(theme?.typography.bodyFont, FALLBACK_FONT);
  // As getViewportOrientation classes it: within 5% of square is square.
  const portrait = viewport.width / viewport.height < 0.95;
  const placed: PlacedAnnotation[] = [];
  annotations.forEach((annotation, index) => {
    if (validateAnnotations([annotation]).length > 0) return;
    const base = { index, accent: annotation.accent ?? accentDefault, fontFamily, scale };
    switch (annotation.type) {
      case 'badge':
        placed.push({
          ...base,
          type: 'badge',
          ...(annotation.lead ? { lead: annotation.lead } : {}),
          ...(annotation.text ? { text: annotation.text } : {}),
          corner: annotation.corner ?? 'top-left',
          // A tall slide's badge stands clear of the Shorts and Reels apps' top bar.
          inset: {
            x: round((portrait ? 64 : 72) * scale),
            y: round(portrait ? viewport.height * 0.075 : 54 * scale),
          },
          frames: framesFor(annotation, options),
        });
        break;
      case 'pin':
        placed.push({
          ...base,
          type: 'pin',
          ...(annotation.text ? { text: annotation.text } : {}),
          frames: framesFor(annotation, options, annotation.at),
        });
        break;
      case 'ring':
        placed.push({
          ...base,
          type: 'ring',
          radius: round(annotation.radius * Math.min(viewport.width, viewport.height)),
          ...(annotation.text ? { text: annotation.text } : {}),
          frames: framesFor(annotation, options, annotation.at),
        });
        break;
      case 'arrow': {
        const tail = annotationSpotOnSlide(annotation.tail, viewport, options.aspect);
        const head = annotationSpotOnSlide(annotation.head, viewport, options.aspect);
        placed.push({
          ...base,
          type: 'arrow',
          tail: { x: round(tail.x), y: round(tail.y) },
          head: { x: round(head.x), y: round(head.y) },
          ...(annotation.text ? { text: annotation.text } : {}),
          drawFrom: annotation.from ?? 0,
          frames: framesFor(annotation, options),
        });
        break;
      }
    }
  });
  return placed;
}

/** An annotation's point and opacity at `t` seconds into the block (held before and after its frames). */
export function annotationStateAt(
  frames: readonly AnnotationFrame[],
  t: number,
): { x: number; y: number; opacity: number } {
  if (frames.length === 0) return { x: 0, y: 0, opacity: 0 };
  const first = frames[0];
  if (t <= first.t) return { x: first.x, y: first.y, opacity: first.opacity };
  const last = frames[frames.length - 1];
  if (t >= last.t) return { x: last.x, y: last.y, opacity: last.opacity };
  const after = frames.findIndex((frame) => frame.t > t);
  const a = frames[after - 1];
  const b = frames[after];
  const f = (t - a.t) / (b.t - a.t);
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    opacity: a.opacity + (b.opacity - a.opacity) * f,
  };
}

/**
 * The frames as a CSS animation on the annotation's group: `@keyframes` moving it from its first
 * point (as `translate` offsets) and fading it, linear between frames, over seconds 0 to the last
 * frame's, held after (`animation: <name> <duration>s linear 0s both`). Null when it never moves
 * or fades: the renderer then draws its one state. The name is a hash of the frames, so the same
 * frames share one rule.
 */
export function annotationKeyframes(
  frames: readonly AnnotationFrame[],
): { name: string; css: string; duration: number } | null {
  if (frames.length < 2) return null;
  const first = frames[0];
  const changes = frames.some(
    (frame) => frame.x !== first.x || frame.y !== first.y || frame.opacity !== first.opacity,
  );
  if (!changes) return null;
  const duration = frames[frames.length - 1].t;
  if (!(duration > 0)) return null;
  const stops = frames[0].t > 0 ? [{ ...first, t: 0 }, ...frames] : [...frames];
  const body = stops
    .map((frame) => {
      const percent = round((frame.t / duration) * 100, 4);
      return `${percent}%{transform:translate(${round(frame.x - first.x)}px,${round(frame.y - first.y)}px);opacity:${frame.opacity}}`;
    })
    .join('');
  const name = `squisq-annotation-${hash(body)}`;
  return { name, css: `@keyframes ${name}{${body}}`, duration: round(duration, 3) };
}

/** Annotations and their picture's aspect, as a block carries them for a slide of `orientation`. */
export interface BlockAnnotations {
  annotations: Annotation[];
  aspect?: number;
}

/**
 * The annotations a block shows on a slide of `orientation`: a `videoWithCaption` source chosen
 * for that orientation may bring its own (with its own aspect), else the block's own.
 */
export function annotationsForOrientation(
  block: object,
  orientation: ViewportOrientation,
): BlockAnnotations | undefined {
  const b = block as {
    annotations?: Annotation[];
    annotationAspect?: number;
    sources?: Partial<Record<ViewportOrientation, { annotations?: Annotation[]; aspect?: number }>>;
  };
  const source = b.sources?.[orientation];
  if (source?.annotations && source.annotations.length > 0) {
    return { annotations: source.annotations, ...(source.aspect ? { aspect: source.aspect } : {}) };
  }
  if (!b.annotations || b.annotations.length === 0) return undefined;
  const aspect = source?.aspect ?? b.annotationAspect;
  return { annotations: b.annotations, ...(aspect ? { aspect } : {}) };
}

function round(value: number, places = 2): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

/** FNV-1a, base 36: a short stable name for a keyframes rule. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
