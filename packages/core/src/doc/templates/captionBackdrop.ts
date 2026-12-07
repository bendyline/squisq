/**
 * Caption Backdrop
 *
 * The caption laid over a picture in imageWithCaption, videoWithCaption and
 * photoGrid, and what sits behind it, as the theme's `style.caption` asks
 * (resolved by `resolveCaptionStyle`):
 *
 * - glass: a frosted plate hugging the caption (backdrop blur; neutral smoke
 *   under light text, the theme background frosted under dark text)
 * - label: an opaque plate hugging the caption, optionally with a leading rule
 *   or a hairline (a paper label, a lower third, a highlighter block)
 * - fade: no plate; the frame deepens into the theme background toward the
 *   edge the caption sits by, or in a soft pool behind a centred caption
 *
 * A plate is laid out around the caption's own lines: they are broken here by
 * the renderer's rule (half an em per character) and measured with the display
 * width estimate (see REGULAR_WIDTH_FACTOR). The caption keeps its size
 * (`keepSize`) so the slideshow's grow-to-fit pass cannot outgrow its plate,
 * and `shrinkToFit` still guarantees the glyphs never run past the text box.
 *
 * Gotchas: a glass plate must not sit under an opacity animation (an ancestor
 * below opacity 1 isolates `backdrop-filter`), so glass stays still while the
 * caption fades in; an opaque label fades in with its caption.
 *
 * Related files: ../../schemas/captionStyle.ts (the resolved style),
 * frostedPlate.ts (blur radius), captionUtils.ts (baseline shift),
 * imageWithCaption.ts / videoWithCaption.ts / photoGrid.ts (the callers).
 */

import type { Animation, Layer } from '../../schemas/Doc.js';
import type { TemplateContext } from '../../schemas/BlockTemplates.js';
import { resolveCaptionStyle, type ResolvedCaptionStyle } from '../../schemas/captionStyle.js';
import { withAlpha } from '../../schemas/colorUtils.js';
import { getThemeFont, shouldUseShadow } from '../utils/themeUtils.js';
import { estimateDisplayTextWidth } from '../utils/textMetrics.js';
import { CAPTION_BASELINE_SHIFT_EM } from './captionUtils.js';
import { frostedBlurPx, pct } from './frostedPlate.js';

/** Where a caption sits in the frame. */
export type CaptionPosition = 'top' | 'center' | 'bottom';

export interface CaptionLayerOptions {
  /** Caption text (already cleaned). */
  text: string;
  /** Which edge the caption sits by (a fade deepens toward it). */
  position: CaptionPosition;
  /** Vertical centre of the caption, % of the frame height. */
  centerYPct: number;
  /** Type size, px of the viewport. */
  fontSize: number;
  /** Lines the caption may take before it is clamped. */
  maxLines: number;
  /** The caption's entrance. */
  animation: Animation;
}

/**
 * Vertical centre of a caption per position, % of the frame height. The bottom
 * one sits raised above media controls.
 */
export const CAPTION_CENTER_Y_PCT: Readonly<Record<CaptionPosition, number>> = {
  top: 13,
  center: 48,
  bottom: 74,
};

/** Caption line height. */
const LINE_HEIGHT = 1.18;
/** Share of the frame width a faded caption's text may take. */
const FADE_TEXT_WIDTH_SHARE = 0.78;
/** Share of the frame width a centred plate may take. */
const PLATE_MAX_WIDTH_SHARE = 0.84;
/** Plate padding around the caption, in em of its size. */
const PLATE_PAD_X_EM = 0.8;
const PLATE_PAD_Y_EM = 0.5;
/** Leading rule thickness, in em, and its floor in px. */
const ACCENT_EM = 0.2;
const ACCENT_MIN_PX = 3;
/** Hairline thickness, in em, and its floor in px. */
const BORDER_EM = 0.08;
const BORDER_MIN_PX = 1.5;
/**
 * The display estimate is for bold display type. Regular body faces measured
 * 0.81–1.04× of it (Inter, DM Sans, IBM Plex Sans, Roboto, PT Sans, Georgia,
 * Merriweather, Source Serif, Lora, Crimson) and bold ones 0.9–1.14×, so the
 * widest faces reach a few percent into the plate's padding and never past it.
 */
const REGULAR_WIDTH_FACTOR = 1;
const BOLD_WIDTH_FACTOR = 1.08;
/** Backdrop contrast under light text on glass (see frostedPlate.ts). */
const GLASS_BACKDROP_CONTRAST = 0.65;
/** How far a fade reaches past the caption's centre, % of the frame height. */
const FADE_REACH_PCT = 22;

/**
 * Break `text` into lines exactly as the renderer will at `maxWidth`: a line
 * holds `floor(maxWidth / (fontSize / 2))` characters, words longer than that
 * are broken, and lines past `maxLines` are dropped with an ellipsis on the
 * last one kept. `kept` are the kept lines before the ellipsis.
 */
export function rendererCaptionLines(
  text: string,
  fontSize: number,
  maxWidth: number,
  maxLines: number,
): { lines: string[]; kept: string[] } {
  const charsPerLine = Math.floor(maxWidth / (fontSize * 0.5));
  const all: string[] = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim() || charsPerLine <= 0) {
      all.push(raw);
      continue;
    }
    let current = '';
    for (const word of raw.split(/\s+/)) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= charsPerLine) {
        current = candidate;
        continue;
      }
      if (current) all.push(current);
      let rest = word;
      while (rest.length > charsPerLine) {
        all.push(rest.slice(0, charsPerLine));
        rest = rest.slice(charsPerLine);
      }
      current = rest;
    }
    if (current) all.push(current);
  }
  const kept = all.slice(0, Math.max(1, maxLines));
  const lines = [...kept];
  if (all.length > kept.length) {
    lines[lines.length - 1] = lines[lines.length - 1].replace(/\s*$/, '') + '...';
  }
  return { lines, kept };
}

/** Parse a percentage string (`'6%'`) to a fraction, with a fallback. */
function share(value: string | undefined, fallback: number): number {
  const n = value ? parseFloat(value) : NaN;
  return Number.isFinite(n) ? n / 100 : fallback;
}

/** The caption and its backdrop layers, backdrop first. */
export function captionLayers(context: TemplateContext, options: CaptionLayerOptions): Layer[] {
  const style = resolveCaptionStyle(context.theme);
  if (style.backdrop === 'fade') return fadedCaption(context, options, style);

  const { viewport, layout } = context;
  const { width: vw, height: vh } = viewport;
  const { text, fontSize: fs, maxLines, centerYPct, animation } = options;
  const bold = style.fontWeight === 'bold';
  const left = style.align === 'left';

  const margin = share(layout.horizontalPadding, 0.06) * vw;
  const maxPlateW = left
    ? Math.min(PLATE_MAX_WIDTH_SHARE * vw, vw - 2 * margin)
    : PLATE_MAX_WIDTH_SHARE * vw;
  const padX = PLATE_PAD_X_EM * fs;
  const padY = PLATE_PAD_Y_EM * fs;
  const accentW = style.accent ? Math.max(ACCENT_MIN_PX, Math.round(ACCENT_EM * fs)) : 0;
  const maxTextW = Math.max(fs, maxPlateW - 2 * padX - accentW);

  const { lines, kept } = rendererCaptionLines(text, fs, maxTextW, maxLines);
  const factor = bold ? BOLD_WIDTH_FACTOR : REGULAR_WIDTH_FACTOR;
  const textW = Math.min(
    maxTextW,
    Math.max(...lines.map((line) => estimateDisplayTextWidth(line, fs) * factor)),
  );
  // The text box is never narrower than the renderer's own wrap of the kept
  // lines, or it would break them again (half an em per character).
  const boxW = Math.max(textW, Math.max(...kept.map((line) => line.length)) * fs * 0.5 + 1);

  const plateW = textW + 2 * padX + accentW;
  const plateH = lines.length * fs * LINE_HEIGHT + 2 * padY;
  const plateX = left ? margin : (vw - plateW) / 2;
  const plateY = (centerYPct / 100) * vh - plateH / 2;
  const radius = Math.min(style.cornerRadius, plateH / 2);
  const glass = style.backdrop === 'glass';
  const plateBox = { x: plateX, y: plateY, width: plateW, height: plateH };

  const layers: Layer[] = [
    {
      type: 'shape',
      id: 'caption-backdrop',
      content: {
        shape: 'rect',
        fill: style.fill,
        borderRadius: Math.round(radius),
        ...(glass
          ? {
              backdropBlur: frostedBlurPx(context),
              ...(style.lightText ? { backdropContrast: GLASS_BACKDROP_CONTRAST } : {}),
            }
          : {}),
        ...(style.border
          ? {
              stroke: style.border,
              strokeWidth: Math.max(BORDER_MIN_PX, Math.round(BORDER_EM * fs * 10) / 10),
            }
          : {}),
      },
      position: box(plateBox, vw, vh),
      // Glass must stay still: an opacity entrance would switch its blur off.
      ...(glass ? {} : { animation }),
    },
  ];

  if (style.accent) {
    // A square plate takes its rule flush along the leading edge (a lower
    // third); a rounded one takes it inside the padding, as tall as the text,
    // so the corner never cuts it.
    const flush = radius <= accentW;
    layers.push({
      type: 'shape',
      id: 'caption-accent',
      content: {
        shape: 'rect',
        fill: style.accent,
        borderRadius: flush ? Math.round(radius) : Math.round(accentW / 2),
      },
      position: box(
        flush
          ? { x: plateX, y: plateY, width: accentW, height: plateH }
          : {
              x: plateX + padX * 0.55,
              y: plateY + padY,
              width: accentW,
              height: plateH - 2 * padY,
            },
        vw,
        vh,
      ),
      ...(glass ? {} : { animation }),
    });
  }

  const textX = left ? plateX + padX + accentW : vw / 2 - boxW / 2;
  layers.push({
    type: 'text',
    id: 'caption',
    content: {
      text,
      style: {
        fontSize: fs,
        fontFamily: getThemeFont(context, 'body'),
        ...(bold ? { fontWeight: 'bold' } : {}),
        color: style.color,
        textAlign: left ? 'left' : 'center',
        verticalAlign: 'middle',
        lineHeight: LINE_HEIGHT,
        // Capitals read as centred on the plate (CAPTION_BASELINE_SHIFT_EM)
        baselineShift: CAPTION_BASELINE_SHIFT_EM,
        maxLines,
        shrinkToFit: true,
        // The plate is laid out for this size; growing the text would outgrow it.
        keepSize: true,
      },
    },
    position: {
      ...box({ x: textX, y: plateY, width: boxW, height: plateH }, vw, vh),
      anchor: 'top-left',
    },
    animation,
  });
  return layers;
}

/** A px box as percentage position fields. */
function box(
  b: { x: number; y: number; width: number; height: number },
  vw: number,
  vh: number,
): { x: string; y: string; width: string; height: string } {
  return { x: pct(b.x, vw), y: pct(b.y, vh), width: pct(b.width, vw), height: pct(b.height, vh) };
}

/** A caption over a fade into the frame edge (or a soft pool behind a centred one). */
function fadedCaption(
  context: TemplateContext,
  options: CaptionLayerOptions,
  style: ResolvedCaptionStyle,
): Layer[] {
  const { text, position, centerYPct: cy, fontSize, maxLines, animation } = options;
  const { fill, color } = style;
  const round = (n: number) => Math.round(n * 100) / 100;
  let backdrop: Layer;
  if (position === 'center') {
    const top = Math.max(0, cy - FADE_REACH_PCT);
    backdrop = {
      type: 'shape',
      id: 'caption-backdrop',
      content: {
        shape: 'rect',
        fill:
          `radial-gradient(ellipse at 50% 50%, ${withAlpha(fill, 0.62)} 0%, ` +
          `${withAlpha(fill, 0.38)} 40%, ${withAlpha(fill, 0)} 72%)`,
      },
      position: { x: 0, y: `${round(top)}%`, width: '100%', height: `${FADE_REACH_PCT * 2}%` },
    };
  } else {
    // Deepest at the frame edge, still well under the words at the caption's
    // centre, gone FADE_REACH_PCT beyond it.
    const bottom = position === 'bottom';
    const top = bottom ? Math.max(0, cy - FADE_REACH_PCT) : 0;
    const height = bottom ? 100 - top : Math.min(100, cy + FADE_REACH_PCT);
    const atCaption = round(((bottom ? 100 - cy : cy) / height) * 100);
    backdrop = {
      type: 'shape',
      id: 'caption-backdrop',
      content: {
        shape: 'rect',
        fill:
          `linear-gradient(${bottom ? 0 : 180}deg, ${withAlpha(fill, 0.82)} 0%, ` +
          `${withAlpha(fill, 0.55)} ${atCaption}%, ${withAlpha(fill, 0)} 100%)`,
      },
      position: { x: 0, y: `${round(top)}%`, width: '100%', height: `${round(height)}%` },
    };
  }

  return [
    backdrop,
    {
      type: 'text',
      id: 'caption',
      content: {
        text,
        style: {
          fontSize,
          fontFamily: getThemeFont(context, 'body'),
          color,
          textAlign: 'center',
          // Light words over a darkened frame take the theme's shadow; dark
          // words over a lightened one never do.
          shadow: style.lightText && shouldUseShadow(context),
          lineHeight: LINE_HEIGHT,
          baselineShift: CAPTION_BASELINE_SHIFT_EM,
          maxLines,
          // A two-line caption centres on its anchor instead of hanging its
          // second line below it.
          shrinkToFit: true,
        },
      },
      position: {
        x: '50%',
        y: `${round(cy)}%`,
        anchor: 'center',
        width: `${FADE_TEXT_WIDTH_SHARE * 100}%`,
      },
      animation,
    },
  ];
}
