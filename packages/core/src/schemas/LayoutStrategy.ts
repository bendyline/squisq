/**
 * Layout Strategy
 *
 * Provides orientation-specific layout hints for slide templates.
 * Templates use these hints to position content appropriately for
 * different aspect ratios (landscape, portrait, square).
 *
 * Key adaptations by orientation:
 * - Portrait: Larger relative text, stacked layouts instead of side-by-side
 * - Square: Balanced layout with moderate adjustments
 * - Landscape: Default/reference layout
 */

import type { ViewportOrientation, ViewportConfig } from './Viewport.js';
import { calculateFontScale } from './Viewport.js';
import type { Theme } from './Theme.js';

/**
 * Layout hints for template positioning based on orientation. The built-in
 * templates measure where a third line and two columns go, so they read
 * `tertiaryY` and the four `column…` positions only when a theme sets them
 * (`renderStyle.layoutOverrides`).
 */
export interface LayoutHints {
  /** Primary content Y position (percentage string, e.g., "35%") */
  primaryY: string;
  /** Secondary content Y position (percentage string) */
  secondaryY: string;
  /** Middle of a third line, such as the source of a fact card (percentage string) */
  tertiaryY: string;
  /**
   * Title font size multiplier (relative to base). With `titleCapPx` set this
   * is the floor for display type; see {@link titleTypeScale}.
   */
  titleScale: number;
  /** Body text font size multiplier (relative to base) */
  bodyScale: number;
  /**
   * Largest size, in reference px (before the viewport font scale), a title
   * may reach by scaling like body text. Set where `titleScale` is below
   * `bodyScale` because large display type is bound by a narrow frame: a
   * title then scales with the body up to this cap, so a section heading
   * keeps the hierarchy over its body text it has in landscape, while type
   * already past the cap keeps `titleScale`. Absent → every title takes
   * `titleScale`.
   */
  titleCapPx?: number;
  /** Two columns side by side: the middle of the left one (percentage string) */
  columnLeftX: string;
  /** Two columns side by side: the middle of the right one (percentage string) */
  columnRightX: string;
  /** Two stacked columns: the middle of the top one (percentage string) */
  columnTopY: string;
  /** Two stacked columns: the middle of the bottom one (percentage string) */
  columnBottomY: string;
  /** Whether two-column should stack vertically */
  stackColumns: boolean;
  /** Max text width (percentage string) for wrapping */
  maxTextWidth: string;
  /** Horizontal padding from edges (percentage string) */
  horizontalPadding: string;
  /** Caption position Y on a map (percentage string) */
  captionY: string;
  /** Size of a caption on a picture, a clip or a map, as a multiple of its usual one */
  captionScale: number;
}

/**
 * Layout configurations by orientation.
 */
const LAYOUT_CONFIGS: Record<ViewportOrientation, LayoutHints> = {
  landscape: {
    primaryY: '35%',
    secondaryY: '55%',
    tertiaryY: '75%',
    titleScale: 1.0,
    bodyScale: 1.0,
    columnLeftX: '25%',
    columnRightX: '75%',
    columnTopY: '35%',
    columnBottomY: '65%',
    stackColumns: false,
    maxTextWidth: '80%',
    horizontalPadding: '10%',
    captionY: '85%',
    captionScale: 1.0,
  },
  portrait: {
    // Content positioned higher for thumb-reach zone on mobile
    primaryY: '25%',
    secondaryY: '42%',
    tertiaryY: '58%',
    // Body text scales up to fill vertical space. Titles scale with it up to
    // the size a 96px hero title takes at `titleScale` (67px): larger display
    // type is bound by the narrow frame and scales down instead. One flat
    // 0.7 put every section heading below its own 1.5× body text.
    titleScale: 0.7,
    bodyScale: 1.5,
    titleCapPx: 67,
    // Stacked columns instead of side-by-side
    columnLeftX: '50%',
    columnRightX: '50%',
    columnTopY: '30%',
    columnBottomY: '55%',
    stackColumns: true,
    // Wider relative to viewport to use available space
    maxTextWidth: '90%',
    horizontalPadding: '5%',
    captionY: '75%',
    captionScale: 1.0,
  },
  square: {
    primaryY: '30%',
    secondaryY: '50%',
    tertiaryY: '70%',
    titleScale: 0.85,
    bodyScale: 0.9,
    columnLeftX: '25%',
    columnRightX: '75%',
    columnTopY: '35%',
    columnBottomY: '65%',
    stackColumns: false,
    maxTextWidth: '85%',
    horizontalPadding: '7.5%',
    captionY: '82%',
    captionScale: 1.0,
  },
};

/** Text never gives more than this share of the width to each side. */
const MAX_TEXT_MARGIN_PCT = 20;

/** The number in a percentage string (`'5%'` is 5); undefined for anything else. */
export function parsePercent(value: unknown): number | undefined {
  const match = typeof value === 'string' && /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(value);
  return match ? Number(match[1]) : undefined;
}

/** The side margin a theme asks for (`style.blockPadding`), in percent of the width. */
export function themeTextMarginPct(theme: Theme): number | undefined {
  const margin = parsePercent(theme.style.blockPadding);
  return margin === undefined ? undefined : Math.min(margin, MAX_TEXT_MARGIN_PCT);
}

/**
 * Get layout hints for a given orientation.
 */
export function getLayoutHints(orientation: ViewportOrientation): LayoutHints {
  return LAYOUT_CONFIGS[orientation];
}

/**
 * Calculate a scaled font size based on viewport and layout hints.
 *
 * @param basePx - Base font size in pixels (designed for 1920x1080)
 * @param viewport - Target viewport configuration
 * @param orientation - Viewport orientation
 * @param isTitle - Whether this is title text (uses titleScale) or body (uses bodyScale)
 */
export function scaledFontSize(
  basePx: number,
  viewport: ViewportConfig,
  orientation: ViewportOrientation,
  isTitle: boolean = false,
): number {
  const fontScale = calculateFontScale(viewport);
  const layout = getLayoutHints(orientation);
  const typeScale = isTitle ? titleTypeScale(basePx, layout) : layout.bodyScale;
  return Math.round(basePx * fontScale * typeScale);
}

/**
 * The layout multiplier for title text of a given base size. Without a
 * `titleCapPx` it is `titleScale`. With one, a title scales like body text
 * until it reaches the cap, holds at the cap, and never falls below
 * `titleScale` — so small headings and labels keep their landscape
 * proportion to the body, and big display type still shrinks to the frame.
 */
export function titleTypeScale(basePx: number, layout: LayoutHints): number {
  const { titleScale, bodyScale, titleCapPx } = layout;
  if (titleCapPx === undefined || basePx <= 0 || bodyScale <= titleScale) return titleScale;
  return Math.max(titleScale, Math.min(bodyScale, titleCapPx / basePx));
}

/**
 * Get position for two-column layout based on orientation.
 * Returns { left: {x, y}, right: {x, y} } positions.
 */
export function getTwoColumnPositions(orientation: ViewportOrientation): {
  left: { x: string; y: string };
  right: { x: string; y: string };
} {
  const layout = getLayoutHints(orientation);

  if (layout.stackColumns) {
    // Portrait: stack vertically
    return {
      left: { x: '50%', y: layout.columnTopY },
      right: { x: '50%', y: layout.columnBottomY },
    };
  }

  // Landscape/square: side by side
  return {
    left: { x: layout.columnLeftX, y: '50%' },
    right: { x: layout.columnRightX, y: '50%' },
  };
}

/**
 * Get safe text bounds for a given orientation.
 * Returns margins to keep text away from edges.
 */
export function getSafeTextBounds(orientation: ViewportOrientation): {
  left: string;
  right: string;
  top: string;
  bottom: string;
} {
  const layout = getLayoutHints(orientation);
  return {
    left: layout.horizontalPadding,
    right: layout.horizontalPadding,
    top: '10%',
    bottom: '10%',
  };
}
