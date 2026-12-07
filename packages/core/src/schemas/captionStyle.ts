/**
 * Theme-driven caption backdrops.
 *
 * {@link resolveCaptionStyle} turns a {@link Theme} into the concrete backdrop
 * a caption over a picture sits on (imageWithCaption, videoWithCaption,
 * photoGrid): frosted glass, an opaque label, or a fade into the frame edge,
 * with its colors, rule, radius and alignment. An explicit
 * `theme.style.caption` wins field by field; anything it omits is derived from
 * the palette, so every theme — including one with no `caption` block — gets a
 * readable caption. Pure: no DOM, deterministic.
 *
 * Why not one translucent band of the theme background: over a colorful photo
 * a dark, desaturated tint is soot — a brown smear in a warm theme. Glass never
 * tints with a dark theme background (it is neutral smoke), and a label is
 * opaque, so neither mixes the theme into the photo.
 *
 * Related files: ../doc/templates/captionBackdrop.ts (the layers), Theme.ts
 * (CaptionStyle), themeValidator.ts (validation), themes/*.json (built-ins).
 */

import type { CaptionBackdrop, CaptionColor, Theme, ThemeColorPalette } from './Theme.js';
import { contrastRatio, relativeLuminance, withAlpha } from './colorUtils.js';

/** Palette roles a caption color may name instead of a hex color. */
export const CAPTION_COLOR_ROLES: ReadonlySet<string> = new Set<keyof ThemeColorPalette>([
  'primary',
  'secondary',
  'background',
  'backgroundLight',
  'text',
  'textMuted',
  'highlight',
  'warning',
]);

/** Neutral smoked glass under light text: never the theme background (see file header). */
const GLASS_TINT_UNDER_LIGHT_TEXT = 'rgba(14, 14, 16, 0.55)';
/** Opacity of the theme background frosted under dark text. */
const GLASS_LIGHT_ALPHA = 0.76;

/** A caption backdrop with every choice made. */
export interface ResolvedCaptionStyle {
  backdrop: CaptionBackdrop;
  /** Plate face: the glass tint or the label color. The fade's color for `'fade'`. */
  fill: string;
  /** Caption text color. */
  color: string;
  /** Leading-edge rule color, when the plate has one. */
  accent?: string;
  /** Plate hairline color, when the plate has one. */
  border?: string;
  align: 'center' | 'left';
  /** Corner radius in px (clamped to a pill by the layout). */
  cornerRadius: number;
  fontWeight: 'normal' | 'bold';
  /** Whether the caption text is light (glass darkens, the fade's text takes a shadow). */
  lightText: boolean;
}

/** A palette role's color, or the value itself (a hex color). */
export function resolveCaptionColor(theme: Theme, value: CaptionColor): string {
  return CAPTION_COLOR_ROLES.has(value)
    ? theme.colors[value as keyof ThemeColorPalette]
    : (value as string);
}

/** Whichever of the theme's text and background colors stands out more against `fill`. */
function inkFor(theme: Theme, fill: string): string {
  const { text, background } = theme.colors;
  return contrastRatio(text, fill) >= contrastRatio(background, fill) ? text : background;
}

/** Resolve the caption backdrop a theme gives captions laid over pictures. */
export function resolveCaptionStyle(theme: Theme): ResolvedCaptionStyle {
  const spec = theme.style.caption ?? {};
  const backdrop = spec.backdrop ?? 'glass';
  const color = (ref: CaptionColor | undefined) =>
    ref === undefined ? undefined : resolveCaptionColor(theme, ref);
  const plate = backdrop !== 'fade';
  const common = {
    backdrop,
    accent: plate ? color(spec.accent) : undefined,
    border: plate ? color(spec.border) : undefined,
    align: plate ? (spec.align ?? 'center') : 'center',
    cornerRadius: Math.max(0, spec.cornerRadius ?? theme.style.borderRadius ?? 0),
    fontWeight: spec.fontWeight ?? 'normal',
  } as const;

  if (backdrop === 'label') {
    const fill = color(spec.fill) ?? theme.colors.text;
    const ink = color(spec.color) ?? inkFor(theme, fill);
    return { ...common, fill, color: ink, lightText: relativeLuminance(ink) > 0.5 };
  }

  const ink = theme.colors.text;
  const lightText = relativeLuminance(ink) > 0.5;
  if (backdrop === 'fade') {
    return { ...common, fill: theme.colors.background, color: ink, lightText };
  }
  return {
    ...common,
    fill: lightText
      ? GLASS_TINT_UNDER_LIGHT_TEXT
      : withAlpha(theme.colors.background, GLASS_LIGHT_ALPHA),
    color: ink,
    lightText,
  };
}
