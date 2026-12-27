/**
 * AnnotationOverlay — draws a block's annotations over its layers.
 *
 * A block's `annotations` (core's schemas/Annotations.ts: a badge, pins, arrows, rings, with
 * points on the picture and times in block seconds) are placed by core's `placeAnnotations` and
 * drawn here as SVG inside the block's own `<svg>`, above every layer, in the theme's body font.
 * Pills and tags are sized from the drawn text (`getComputedTextLength`, measured again once
 * webfonts load; an estimate stands in until then and where there is no layout, as in jsdom).
 *
 * Time: each annotation's group follows its frames (its point and opacity over the block's
 * time). While the player plays with animations on, the frames run as a CSS animation that moves
 * smoothly between the player's clock updates; the player's seek handler repositions it like any
 * layer animation, and it is set to the block's time whenever playing starts. Otherwise (paused,
 * frame capture, reduced motion, animations off) the group draws the state for `blockTime`, so a
 * captured frame is exact and a paused pin stays where its video stopped.
 *
 * Caption band: a badge in a top corner stands `captionInsets.top` lower (bottom corners
 * `captionInsets.bottom` higher), which DocPlayer sets to the room its caption band takes while
 * captions are on; a badge never sits under a caption.
 *
 * Related files:
 * - BlockRenderer.tsx — mounts it for blocks with annotations
 * - DocPlayer.tsx — the caption insets
 * - core: doc/annotations.ts (placement, frames, keyframes), schemas/Annotations.ts
 */

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ANNOTATION_ARROW_DRAW_SECONDS,
  type Annotation,
  type Theme,
} from '@bendyline/squisq/schemas';
import {
  annotationKeyframes,
  annotationStateAt,
  placeAnnotations,
  type AnnotationFrame,
  type PlacedAnnotation,
} from '@bendyline/squisq/doc';

/** Room the player's caption band takes at the slide's top and bottom edges, in viewport units. */
export interface CaptionInsets {
  top: number;
  bottom: number;
}

interface AnnotationOverlayProps {
  annotations: Annotation[];
  /** The picture's width ÷ height, when points are on it. */
  aspect?: number;
  viewport: { width: number; height: number };
  blockTime: number;
  /** Run motion as CSS animations: playing, with animations on, outside capture and reduced motion. */
  animate: boolean;
  theme?: Theme;
  captionInsets?: CaptionInsets;
}

const PLATE = 'rgba(16, 18, 20, 0.56)';
const INK = '#fbf6ea';
const LINE = 1.25;

/** Seconds-free CSS every overlay shares: an arrow drawing itself, its head arriving. */
const SHARED_CSS =
  '@keyframes squisq-annotation-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}' +
  '@keyframes squisq-annotation-head{0%,99%{opacity:0}100%{opacity:1}}';

/** Width of `text` at `fontSize` before it can be measured (DM Sans-like advance, plus tracking). */
function estimateWidth(text: string, fontSize: number, trackingEm = 0): number {
  return text.length * fontSize * (0.56 + trackingEm);
}

/** One annotation's group, following its frames (see the module's "Time"). */
function Motion({
  frames,
  blockTime,
  animate,
  children,
}: {
  frames: AnnotationFrame[];
  blockTime: number;
  animate: boolean;
  children: ReactNode;
}) {
  const keyframes = useMemo(() => annotationKeyframes(frames), [frames]);
  const run = animate && keyframes !== null;
  const ref = useRef<SVGGElement>(null);
  const startedAt = useRef(blockTime);
  startedAt.current = animate ? startedAt.current : blockTime;
  useLayoutEffect(() => {
    // Playing (again): start where the block's clock is, as the player's seek
    // does. An arrow animates inside its group, which may have no motion itself.
    if (!animate) return;
    for (const animation of ref.current?.getAnimations?.({ subtree: true }) ?? [])
      animation.currentTime = startedAt.current * 1000;
  }, [animate]);
  const first = frames[0] ?? { x: 0, y: 0, opacity: 1 };
  if (run && keyframes) {
    return (
      <g
        ref={ref}
        key="running"
        style={{ animation: `${keyframes.name} ${keyframes.duration}s linear 0s both` }}
      >
        {children}
      </g>
    );
  }
  // Drawn even while hidden (opacity 0), so its text is measured before it appears.
  const state = annotationStateAt(frames, blockTime);
  const dx = state.x - first.x;
  const dy = state.y - first.y;
  return (
    <g
      ref={ref}
      key="still"
      transform={dx || dy ? `translate(${dx} ${dy})` : undefined}
      opacity={state.opacity < 1 ? Math.max(0, state.opacity) : undefined}
    >
      {children}
    </g>
  );
}

/** A tag: a few words on a plate with an accent bar, centred on `cx` with its bottom at `bottom`. */
function Tag({
  id,
  text,
  cx,
  bottom,
  scale,
  accent,
  fontFamily,
  width,
}: {
  id: string;
  text: string;
  cx: number;
  bottom: number;
  scale: number;
  accent: string;
  fontFamily: string;
  width?: number;
}) {
  const fontSize = 36 * scale;
  const padX = 24 * scale;
  const bar = 6 * scale;
  const height = fontSize * LINE + 24 * scale;
  const textWidth = width ?? estimateWidth(text, fontSize, 0.03);
  const plateWidth = textWidth + padX * 2 + bar;
  const x = cx - plateWidth / 2;
  const y = bottom - height;
  return (
    <g>
      <rect x={x} y={y} width={plateWidth} height={height} rx={12 * scale} fill={PLATE} />
      <rect x={x} y={y} width={bar} height={height} rx={bar / 2} fill={accent} />
      <text
        data-annotation-measure={id}
        x={x + bar + padX}
        y={y + height / 2}
        dominantBaseline="central"
        fontFamily={fontFamily}
        fontSize={fontSize}
        fontWeight={800}
        fill={INK}
        style={{ letterSpacing: '0.03em' }}
      >
        <tspan dominantBaseline="central">{text}</tspan>
      </text>
    </g>
  );
}

function Badge({
  a,
  viewport,
  insets,
  width,
}: {
  a: Extract<PlacedAnnotation, { type: 'badge' }>;
  viewport: { width: number; height: number };
  insets: CaptionInsets;
  width?: number;
}) {
  const portrait = viewport.height > viewport.width;
  const fontSize = (portrait ? 34 : 28) * a.scale;
  const padX = 20 * a.scale;
  const height = fontSize * LINE + 20 * a.scale;
  const lead = a.lead?.toUpperCase();
  const rest = a.text ? `${lead ? ' · ' : ''}${a.text}` : '';
  const textWidth =
    width ?? estimateWidth(lead ?? '', fontSize, 0.12) + estimateWidth(rest, fontSize, 0.04);
  const plateWidth = textWidth + padX * 2;
  const left = a.corner.endsWith('left');
  const top = a.corner.startsWith('top');
  const x = left ? a.inset.x : viewport.width - a.inset.x - plateWidth;
  const y = top ? a.inset.y + insets.top : viewport.height - a.inset.y - height - insets.bottom;
  return (
    <g data-annotation-type="badge">
      <rect x={x} y={y} width={plateWidth} height={height} rx={height / 2} fill={PLATE} />
      <text
        data-annotation-measure={`${a.index}`}
        x={x + padX}
        y={y + height / 2}
        dominantBaseline="central"
        fontFamily={a.fontFamily}
        fontSize={fontSize}
        fill={INK}
      >
        {lead && (
          <tspan
            dominantBaseline="central"
            fontWeight={800}
            fill={a.accent}
            style={{ letterSpacing: '0.12em' }}
          >
            {lead}
          </tspan>
        )}
        {rest && (
          <tspan dominantBaseline="central" style={{ letterSpacing: '0.04em' }}>
            {rest}
          </tspan>
        )}
      </text>
    </g>
  );
}

function Pin({ a, width }: { a: Extract<PlacedAnnotation, { type: 'pin' }>; width?: number }) {
  const { x, y } = a.frames[0] ?? { x: 0, y: 0 };
  const s = a.scale;
  const stem = 110 * s;
  return (
    <g data-annotation-type="pin">
      {a.text && (
        <Tag
          id={`${a.index}`}
          text={a.text}
          cx={x}
          bottom={y - stem}
          scale={s}
          accent={a.accent}
          fontFamily={a.fontFamily}
          width={width}
        />
      )}
      <rect x={x - 2 * s} y={y - stem} width={4 * s} height={stem} fill={a.accent} />
      <circle
        cx={x}
        cy={y}
        r={13 * s}
        fill={a.accent}
        fillOpacity={0.35}
        stroke={a.accent}
        strokeWidth={5 * s}
      />
    </g>
  );
}

function Ring({ a, width }: { a: Extract<PlacedAnnotation, { type: 'ring' }>; width?: number }) {
  const { x, y } = a.frames[0] ?? { x: 0, y: 0 };
  const s = a.scale;
  return (
    <g data-annotation-type="ring">
      <circle
        cx={x}
        cy={y}
        r={a.radius}
        fill="none"
        stroke="rgba(0, 0, 0, 0.35)"
        strokeWidth={10 * s}
      />
      <circle cx={x} cy={y} r={a.radius} fill="none" stroke={a.accent} strokeWidth={6 * s} />
      {a.text && (
        <Tag
          id={`${a.index}`}
          text={a.text}
          cx={x}
          bottom={y - a.radius - 16 * s}
          scale={s}
          accent={a.accent}
          fontFamily={a.fontFamily}
          width={width}
        />
      )}
    </g>
  );
}

function Arrow({
  a,
  blockTime,
  animate,
  width,
}: {
  a: Extract<PlacedAnnotation, { type: 'arrow' }>;
  blockTime: number;
  animate: boolean;
  width?: number;
}) {
  const s = a.scale;
  const dx = a.head.x - a.tail.x;
  const dy = a.head.y - a.tail.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const headLength = 34 * s;
  const headHalf = 20 * s;
  const shaftEnd = { x: a.head.x - ux * headLength * 0.8, y: a.head.y - uy * headLength * 0.8 };
  const base = { x: a.head.x - ux * headLength, y: a.head.y - uy * headLength };
  const head = `${a.head.x},${a.head.y} ${base.x - uy * headHalf},${base.y + ux * headHalf} ${base.x + uy * headHalf},${base.y - ux * headHalf}`;
  const drawn = Math.max(0, Math.min(1, (blockTime - a.drawFrom) / ANNOTATION_ARROW_DRAW_SECONDS));
  const shaftStyle = animate
    ? {
        animation: `squisq-annotation-draw ${ANNOTATION_ARROW_DRAW_SECONDS}s linear ${a.drawFrom}s both`,
      }
    : { strokeDashoffset: 1 - drawn };
  const headStyle = animate
    ? {
        animation: `squisq-annotation-head ${ANNOTATION_ARROW_DRAW_SECONDS}s linear ${a.drawFrom}s both`,
      }
    : { opacity: drawn >= 1 ? 1 : 0 };
  const d = `M ${a.tail.x} ${a.tail.y} L ${shaftEnd.x} ${shaftEnd.y}`;
  return (
    <g data-annotation-type="arrow">
      <path
        d={d}
        pathLength={1}
        fill="none"
        stroke="rgba(0, 0, 0, 0.35)"
        strokeWidth={12 * s}
        strokeLinecap="round"
        strokeDasharray="1 1"
        style={shaftStyle}
      />
      <path
        d={d}
        pathLength={1}
        fill="none"
        stroke={a.accent}
        strokeWidth={7 * s}
        strokeLinecap="round"
        strokeDasharray="1 1"
        style={shaftStyle}
      />
      <polygon
        points={head}
        fill={a.accent}
        stroke="rgba(0, 0, 0, 0.35)"
        strokeWidth={2 * s}
        style={headStyle}
      />
      {a.text && (
        <Tag
          id={`${a.index}`}
          text={a.text}
          cx={a.tail.x}
          bottom={a.tail.y - 24 * s}
          scale={s}
          accent={a.accent}
          fontFamily={a.fontFamily}
          width={width}
        />
      )}
    </g>
  );
}

export function AnnotationOverlay({
  annotations,
  aspect,
  viewport,
  blockTime,
  animate,
  theme,
  captionInsets,
}: AnnotationOverlayProps) {
  const placed = useMemo(
    () =>
      placeAnnotations(annotations, {
        viewport,
        ...(aspect ? { aspect } : {}),
        ...(theme ? { theme } : {}),
      }),
    [annotations, aspect, viewport, theme],
  );
  const css = useMemo(
    () => SHARED_CSS + placed.map((a) => annotationKeyframes(a.frames)?.css ?? '').join(''),
    [placed],
  );
  const insets = captionInsets ?? { top: 0, bottom: 0 };

  // Text widths, measured from the drawn glyphs once laid out and again when webfonts load.
  const ref = useRef<SVGGElement>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  useLayoutEffect(() => {
    const group = ref.current;
    if (!group) return;
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const next: Record<string, number> = {};
      for (const node of group.querySelectorAll<SVGTextElement>('text[data-annotation-measure]')) {
        const width =
          typeof node.getComputedTextLength === 'function' ? node.getComputedTextLength() : 0;
        if (width > 0) next[node.dataset.annotationMeasure ?? ''] = width;
      }
      setWidths((current) => {
        const same =
          Object.keys(next).length === Object.keys(current).length &&
          Object.entries(next).every(([k, v]) => Math.abs((current[k] ?? -1) - v) < 0.5);
        return same ? current : next;
      });
    };
    measure();
    const fonts = group.ownerDocument?.fonts;
    if (fonts && fonts.status !== 'loaded') void fonts.ready.then(measure);
    fonts?.addEventListener?.('loadingdone', measure);
    return () => {
      cancelled = true;
      fonts?.removeEventListener?.('loadingdone', measure);
    };
  }, [placed]);

  if (placed.length === 0) return null;
  return (
    <g
      ref={ref}
      className="squisq-annotations"
      data-squisq-annotations=""
      style={{ pointerEvents: 'none' }}
    >
      <style>{css}</style>
      {placed.map((a) => {
        const width = widths[`${a.index}`];
        let drawn: ReactNode;
        switch (a.type) {
          case 'badge':
            drawn = <Badge a={a} viewport={viewport} insets={insets} width={width} />;
            break;
          case 'pin':
            drawn = <Pin a={a} width={width} />;
            break;
          case 'ring':
            drawn = <Ring a={a} width={width} />;
            break;
          case 'arrow':
            drawn = <Arrow a={a} blockTime={blockTime} animate={animate} width={width} />;
            break;
        }
        return (
          <Motion key={a.index} frames={a.frames} blockTime={blockTime} animate={animate}>
            {drawn}
          </Motion>
        );
      })}
    </g>
  );
}
