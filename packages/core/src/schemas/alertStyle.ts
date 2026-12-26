/**
 * Alert style — the colour and icon of a note, tip or warning.
 *
 * An alert's colour carries its meaning (blue informs, green helps, amber
 * warns, red stops), so it cannot simply be the theme's accent. But a stock
 * red beside a muted, warm palette looks pasted on. {@link alertAccent} takes
 * the theme's OWN version of the hue when it has one, by the scheme names the
 * built-in themes share or by the nearest hue among a custom theme's schemes,
 * and falls back to a standard colour for the surface. The result always
 * reads as text on the theme's background, so one colour serves the rule, the
 * icon and the title.
 *
 * The icons are plain path data on a 24 × 24 grid, so slides (path layers),
 * pages (inline SVG) and exports draw the same ones without an icon font.
 *
 * Related: `markdown/alerts.ts` (what an alert is), `doc/templates/calloutBlock.ts`.
 */

import type { MarkdownAlertKind } from '../markdown/alerts.js';
import { contrastRatio, hexToOklch, isHex, oklchToHex } from './colorUtils.js';
import type { Theme } from './Theme.js';

/** Alert colours for a light page with no theme (plain HTML, Word, PDF). */
export const ALERT_COLORS_LIGHT: Readonly<Record<MarkdownAlertKind, string>> = {
  note: '#0969da',
  tip: '#1a7f37',
  important: '#8250df',
  warning: '#9a6700',
  caution: '#cf222e',
};

/** The same for a dark page. */
export const ALERT_COLORS_DARK: Readonly<Record<MarkdownAlertKind, string>> = {
  note: '#4493f8',
  tip: '#3fb950',
  important: '#ab7df8',
  warning: '#d29922',
  caution: '#f85149',
};

/** What the built-in themes call each hue, in order of preference. */
const SCHEME_NAMES: Readonly<Record<MarkdownAlertKind, readonly string[]>> = {
  note: ['blue', 'ink'],
  tip: ['green', 'sage'],
  important: ['purple', 'plum'],
  warning: ['orange', 'amber'],
  caution: ['red'],
};

/** The hue each kind means, in OKLCh degrees, and how far a theme's own may stray from it. */
const HUES: Readonly<Record<MarkdownAlertKind, number>> = {
  note: 255,
  tip: 150,
  important: 300,
  warning: 75,
  caution: 25,
};
const HUE_TOLERANCE = 24;
/** Below this chroma a colour is a gray and names no hue. */
const MIN_CHROMA = 0.04;
/** Small text needs 4.5:1; the title is set in this colour. */
const MIN_CONTRAST = 4.5;

function hueDistance(a: number, b: number): number {
  const turn = Math.abs(a - b) % 360;
  return Math.min(turn, 360 - turn);
}

/** Whether dark text reads better than light text on `background`. */
function takesDarkText(background: string): boolean {
  return contrastRatio('#000000', background) > contrastRatio('#ffffff', background);
}

/** `color` moved lighter or darker, keeping its hue, until it reads on `background`. */
function readableOn(color: string, background: string): string {
  const lch = hexToOklch(color);
  if (!lch || contrastRatio(color, background) >= MIN_CONTRAST) return color;
  const dark = takesDarkText(background);
  const step = dark ? -0.03 : 0.03;
  for (let L = lch.L + step; L > 0.1 && L < 0.98; L += step) {
    const result = oklchToHex(L, lch.C, lch.h);
    if (contrastRatio(result, background) >= MIN_CONTRAST) return result;
  }
  // One of the two reads on any page.
  return dark ? '#000000' : '#ffffff';
}

/** The colour of an alert's rule, icon and title in `theme`. */
export function alertAccent(
  theme: Pick<Theme, 'colors' | 'colorSchemes'>,
  kind: MarkdownAlertKind,
): string {
  const { background, warning } = theme.colors;
  const schemes = theme.colorSchemes ?? {};
  const named = SCHEME_NAMES[kind].map((name) => schemes[name]?.accent).find((c) => c && isHex(c));
  const candidates = [
    ...Object.values(schemes).map((scheme) => scheme.accent),
    ...(kind === 'caution' ? [warning] : []),
  ];
  const nearest = candidates
    .map((color) => ({ color, lch: isHex(color ?? '') ? hexToOklch(color) : null }))
    .filter(({ lch }) => lch && lch.C >= MIN_CHROMA)
    .map(({ color, lch }) => ({ color, distance: hueDistance(lch!.h, HUES[kind]) }))
    .filter(({ distance }) => distance <= HUE_TOLERANCE)
    .sort((a, b) => a.distance - b.distance)[0]?.color;
  const surface = isHex(background) ? background : '#ffffff';
  const standard = takesDarkText(surface) ? ALERT_COLORS_LIGHT : ALERT_COLORS_DARK;
  return readableOn(named ?? nearest ?? standard[kind], surface);
}

/** Every kind's colour in `theme`, for a stylesheet or a text layer that holds several. */
export function alertAccents(
  theme: Pick<Theme, 'colors' | 'colorSchemes'>,
): Record<MarkdownAlertKind, string> {
  return {
    note: alertAccent(theme, 'note'),
    tip: alertAccent(theme, 'tip'),
    important: alertAccent(theme, 'important'),
    warning: alertAccent(theme, 'warning'),
    caution: alertAccent(theme, 'caution'),
  };
}

/** An alert icon: a solid shape, and the mark cut into it (empty when it has none). */
export interface AlertIcon {
  shape: string;
  mark: string;
}

/** The side of the square the icon paths are drawn on. */
export const ALERT_ICON_SIZE = 24;

const dot = (y: number) =>
  `M12 ${y - 1.4}A1.4 1.4 0 1 0 12 ${y + 1.4}A1.4 1.4 0 1 0 12 ${y - 1.4}Z`;
const stem = (top: number, bottom: number) => `M10.8 ${top}H13.2V${bottom}H10.8Z`;

/** Icon path data on a 24 × 24 grid; absolute commands only. */
export const ALERT_ICONS: Readonly<Record<MarkdownAlertKind, AlertIcon>> = {
  note: {
    shape: 'M12 2A10 10 0 1 0 12 22A10 10 0 1 0 12 2Z',
    mark: `${dot(7.6)}${stem(10.6, 17.6)}`,
  },
  tip: {
    shape:
      'M12 1.5A7.2 7.2 0 0 0 7.9 14.6C8.7 15.2 9 16 9 17H15C15 16 15.3 15.2 16.1 14.6A7.2 7.2 0 0 0 12 1.5Z' +
      'M9 18.3H15V20H9ZM10.2 21.2H13.8V22.6H10.2Z',
    mark: '',
  },
  important: {
    shape:
      'M4.5 2.5H19.5A2.5 2.5 0 0 1 22 5V15.5A2.5 2.5 0 0 1 19.5 18H13L8 22.5V18H4.5A2.5 2.5 0 0 1 2 15.5V5A2.5 2.5 0 0 1 4.5 2.5Z',
    mark: `${stem(5.4, 11)}${dot(13.8)}`,
  },
  warning: {
    shape: 'M10.3 3.2A2 2 0 0 1 13.7 3.2L22.5 18.4A2 2 0 0 1 20.8 21.4H3.2A2 2 0 0 1 1.5 18.4Z',
    mark: `${stem(8.4, 14.2)}${dot(17)}`,
  },
  caution: {
    shape: 'M7.9 2H16.1L22 7.9V16.1L16.1 22H7.9L2 16.1V7.9Z',
    mark: `${stem(6.2, 13.2)}${dot(16.4)}`,
  },
};

/**
 * An alert's icon as inline SVG markup in the current text colour, for pages
 * and string HTML. Decorative: the title beside it names the kind.
 */
export function alertIconSvg(kind: MarkdownAlertKind): string {
  const { shape, mark } = ALERT_ICONS[kind];
  return (
    `<svg class="squisq-md-alert-icon" viewBox="0 0 ${ALERT_ICON_SIZE} ${ALERT_ICON_SIZE}" ` +
    `width="1.15em" height="1.15em" aria-hidden="true" focusable="false">` +
    `<path fill="currentColor" fill-rule="evenodd" d="${shape}${mark}"/></svg>`
  );
}

/**
 * The look of `.squisq-md-alert` markup, for every surface that renders HTML
 * (pages, the Markdown renderer, plain HTML files). A surface that knows its
 * theme sets `--squisq-alert-color` on the alert; the kinds' standard colours
 * stand in otherwise.
 */
export const ALERT_CSS = `.squisq-md-alert {
  --squisq-alert-color: ${ALERT_COLORS_LIGHT.note};
  margin: 1em 0;
  padding: 0.8em 1.1em 0.9em;
  border-left: 4px solid var(--squisq-alert-color);
  border-radius: 6px;
  background: color-mix(in srgb, var(--squisq-alert-color) 9%, transparent);
}
.squisq-md-alert-tip { --squisq-alert-color: ${ALERT_COLORS_LIGHT.tip}; }
.squisq-md-alert-important { --squisq-alert-color: ${ALERT_COLORS_LIGHT.important}; }
.squisq-md-alert-warning { --squisq-alert-color: ${ALERT_COLORS_LIGHT.warning}; }
.squisq-md-alert-caution { --squisq-alert-color: ${ALERT_COLORS_LIGHT.caution}; }
.squisq-md-alert > * { margin: 0; }
.squisq-md-alert > * + * { margin-top: 0.5em; }
.squisq-md-alert > .squisq-md-alert-title {
  display: flex;
  align-items: center;
  gap: 0.45em;
  color: var(--squisq-alert-color);
  font-weight: 700;
  line-height: 1.3;
}
.squisq-md-alert-icon { flex: none; }
`;

/** `icon`-grid path data placed at (`x`, `y`) and drawn `size` px square. */
export function placeIconPath(d: string, x: number, y: number, size: number): string {
  const scale = size / ALERT_ICON_SIZE;
  const round = (value: number) => Number(value.toFixed(2));
  const px = (value: number) => round(x + value * scale);
  const py = (value: number) => round(y + value * scale);
  return d.replace(/([MLHVCAZ])([^MLHVCAZ]*)/gu, (_match, command: string, args: string) => {
    const n = (args.match(/-?\d*\.?\d+/gu) ?? []).map(Number);
    switch (command) {
      case 'H':
        return `H${px(n[0]!)}`;
      case 'V':
        return `V${py(n[0]!)}`;
      case 'A':
        return `A${round(n[0]! * scale)} ${round(n[1]! * scale)} ${n[2]} ${n[3]} ${n[4]} ${px(n[5]!)} ${py(n[6]!)}`;
      case 'Z':
        return 'Z';
      default:
        return `${command}${n.map((value, i) => (i % 2 ? py(value) : px(value))).join(' ')}`;
    }
  });
}
