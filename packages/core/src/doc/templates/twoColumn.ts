/**
 * Two Column Template
 *
 * Side-by-side comparison of two items.
 * Each column has a label and optional sublabel.
 * Adapts font sizes and positioning for different viewports.
 *
 * The header (spanning both panels) stays centred; inside each panel the
 * label and sublabel are left-aligned and share a left edge — a sublabel
 * is usually a sentence or two, and centred prose reads as a ragged blob.
 *
 * Portrait mode: Stacks columns vertically (top/bottom) instead of side-by-side.
 *
 * This is shared code used by both site and efb-app doc renderers.
 */

import type { Layer } from '../../schemas/Doc.js';
import type { TwoColumnInput, TemplateContext } from '../../schemas/BlockTemplates.js';
import {
  resolveColorScheme,
  getThemeFont,
  motionEntrance,
  themedFontSize,
  themedSurfaceGradient,
} from '../utils/themeUtils.js';
import { withAlpha } from '../../schemas/colorUtils.js';
import { getTwoColumnPositions } from '../../schemas/LayoutStrategy.js';
import { estimateProseLineCount } from './captionUtils.js';
import { fitWrapWidth } from './featureBlock.js';

export function twoColumn(input: TwoColumnInput, context: TemplateContext): Layer[] {
  const { left, right, header, leftColor = 'green', rightColor = 'blue' } = input;

  // Guard: required fields may be absent when generated from sparse markdown
  if (!left?.label || !right?.label) return [];

  const { theme, layout, orientation } = context;
  const leftColors = resolveColorScheme(context, leftColor);
  const rightColors = resolveColorScheme(context, rightColor);

  // Get column positions based on orientation
  const positions = getTwoColumnPositions(orientation);
  const isStacked = layout.stackColumns;

  // Column width ~42% for side-by-side, ~85% for stacked
  const columnWidth = isStacked ? '85%' : '42%';

  // Calculate font sizes based on viewport. The header is the block's
  // title, so it sits a step ABOVE the column labels in the hierarchy —
  // it used to render smaller and dimmer than the labels, which read as
  // an inverted hierarchy.
  const headerFontSize = themedFontSize(36, context, true);
  const labelFontSize = themedFontSize(44, context, true);
  const sublabelFontSize = themedFontSize(22, context, false);

  // Panels drop below the header band so the title never overlaps them.
  const panelTop = header && !isStacked ? 22 : 15;
  const panelHeight = header && !isStacked ? 64 : 70;

  const layers: Layer[] = [
    // Background — subtle gradient to add depth
    {
      type: 'shape',
      id: 'bg',
      content: {
        shape: 'rect',
        fill: themedSurfaceGradient(context, 135),
      },
      position: { x: 0, y: 0, width: '100%', height: '100%' },
    },
  ];

  if (!isStacked) {
    // Column background panels — tinted from the theme text color so
    // they stay visible on light and dark surfaces alike.
    const panelFill = withAlpha(theme.colors.text, 0.05);
    layers.push({
      type: 'shape',
      id: 'left-panel',
      content: {
        shape: 'rect',
        fill: panelFill,
        borderRadius: 12,
      },
      position: { x: '3%', y: `${panelTop}%`, width: '44%', height: `${panelHeight}%` },
    });

    layers.push({
      type: 'shape',
      id: 'right-panel',
      content: {
        shape: 'rect',
        fill: panelFill,
        borderRadius: 12,
      },
      position: { x: '53%', y: `${panelTop}%`, width: '44%', height: `${panelHeight}%` },
    });
  }

  // Add header if provided. It wraps inside the band above the panels and
  // steps its type down for a long heading, so it never runs off the frame
  // (an unbounded centre-anchored line did). The measured block is centred
  // in the band so a short header keeps its familiar position.
  if (header) {
    const { viewport } = context;
    const bandTopPct = isStacked ? 3 : 4;
    const bandBottomPct = isStacked ? 13 : panelTop - 2;
    const bandWidthPct = 90;
    const headerLineHeight = 1.2;
    const headerFont = getThemeFont(context, 'title');
    const headerFit = fitHeader(header, {
      baseFontSize: headerFontSize,
      minFontSize: themedFontSize(22, context, true),
      bandWidthPx: (bandWidthPct / 100) * viewport.width,
      bandHeightPx: ((bandBottomPct - bandTopPct) / 100) * viewport.height,
      lineHeight: headerLineHeight,
      fontFamily: headerFont,
    });
    // Centred in a wrap box no wider than its painted lines can run, so a
    // monospace or CJK header stays inside the band (it ran off the frame).
    const wrapWidthPct = (headerFit.wrapWidthPx / viewport.width) * 100;
    const headerHeightPct = (headerFit.heightPx / viewport.height) * 100;
    const headerTopPct =
      bandTopPct + Math.max(0, (bandBottomPct - bandTopPct - headerHeightPct) / 2);
    layers.push({
      type: 'text',
      id: 'header',
      content: {
        text: header,
        style: {
          fontSize: headerFit.fontSize,
          fontFamily: headerFont,
          fontWeight: 'bold',
          color: theme.colors.text,
          textAlign: 'center',
          lineHeight: headerLineHeight,
          ...(headerFit.maxLines ? { maxLines: headerFit.maxLines } : {}),
        },
      },
      position: {
        x: `${Number((50 - wrapWidthPct / 2).toFixed(3))}%`,
        y: `${headerTopPct}%`,
        width: `${Number(wrapWidthPct.toFixed(3))}%`,
        anchor: 'top-left',
      },
      animation: motionEntrance(context, { type: 'fadeIn', duration: 0.8 }),
    });
  }

  // Calculate Y positions based on layout mode and header presence
  let leftY: string;
  let leftSublabelY: string;
  let rightY: string;
  let rightSublabelY: string;

  if (isStacked) {
    // Portrait: stacked vertically
    leftY = header ? '30%' : '25%';
    leftSublabelY = header ? '40%' : '35%';
    rightY = header ? '60%' : '55%';
    rightSublabelY = header ? '70%' : '65%';
  } else {
    // Landscape/square: side by side — vertically centered in the panels.
    const panelCenter = panelTop + panelHeight / 2;
    leftY = `${panelCenter - 4}%`;
    leftSublabelY = `${panelCenter + 7}%`;
    rightY = `${panelCenter - 4}%`;
    rightSublabelY = `${panelCenter + 7}%`;
  }

  // Left column (or top in portrait)
  layers.push({
    type: 'text',
    id: 'left-label',
    content: {
      text: left.label,
      style: {
        fontSize: labelFontSize,
        fontFamily: getThemeFont(context, 'body'),
        fontWeight: 'bold',
        color: leftColors.text,
        textAlign: 'left',
        lineHeight: 1.3,
      },
    },
    position: {
      x: positions.left.x,
      y: leftY,
      anchor: 'center',
      width: columnWidth,
    },
    animation: motionEntrance(context, { type: 'fadeIn', duration: 1 }),
  });

  if (left.sublabel) {
    layers.push({
      type: 'text',
      id: 'left-sublabel',
      content: {
        text: left.sublabel,
        style: {
          fontSize: sublabelFontSize,
          fontFamily: getThemeFont(context, 'body'),
          color: theme.colors.textMuted,
          textAlign: 'left',
          lineHeight: 1.4,
        },
      },
      position: {
        x: positions.left.x,
        y: leftSublabelY,
        anchor: 'center',
        width: columnWidth,
      },
      animation: { type: 'fadeIn', duration: 0.8, delay: 0.3 },
    });
  }

  // Visual connector between columns — sized to fit inside the gutter
  // between the panels (a 120px glyph used to cross both panel edges),
  // tinted from the theme text color so it shows on any surface.
  const connectorFontSize = themedFontSize(64, context, true);
  const connectorY = isStacked ? '48%' : `${panelTop + panelHeight / 2}%`;
  const connectorSymbol = isStacked ? '\u2193' : '\u2192'; // ↓ for stacked, → for side-by-side

  layers.push({
    type: 'text',
    id: 'connector',
    content: {
      text: connectorSymbol,
      style: {
        fontSize: connectorFontSize,
        fontFamily: getThemeFont(context, 'title'),
        fontWeight: 'bold',
        color: withAlpha(theme.colors.text, 0.45),
        textAlign: 'center',
      },
    },
    position: {
      x: '50%',
      y: connectorY,
      anchor: 'center',
    },
    animation: { type: 'fadeIn', duration: 0.6, delay: 0.4 },
  });

  // Right column (or bottom in portrait)
  layers.push({
    type: 'text',
    id: 'right-label',
    content: {
      text: right.label,
      style: {
        fontSize: labelFontSize,
        fontFamily: getThemeFont(context, 'body'),
        fontWeight: 'bold',
        color: rightColors.text,
        textAlign: 'left',
        lineHeight: 1.3,
      },
    },
    position: {
      x: positions.right.x,
      y: rightY,
      anchor: 'center',
      width: columnWidth,
    },
    animation: motionEntrance(context, { type: 'fadeIn', duration: 1, delay: 0.5 }),
  });

  if (right.sublabel) {
    layers.push({
      type: 'text',
      id: 'right-sublabel',
      content: {
        text: right.sublabel,
        style: {
          fontSize: sublabelFontSize,
          fontFamily: getThemeFont(context, 'body'),
          color: theme.colors.textMuted,
          textAlign: 'left',
          lineHeight: 1.4,
        },
      },
      position: {
        x: positions.right.x,
        y: rightSublabelY,
        anchor: 'center',
        width: columnWidth,
      },
      animation: { type: 'fadeIn', duration: 0.8, delay: 0.8 },
    });
  }

  return layers;
}

interface HeaderFitOptions {
  baseFontSize: number;
  minFontSize: number;
  bandWidthPx: number;
  bandHeightPx: number;
  lineHeight: number;
  fontFamily: string;
}

/**
 * The header's size and wrap box: `fitProse`'s step-down, but each size
 * wraps in the box `fitWrapWidth` gives its face and script, so the lines
 * the renderer paints (wider than its half-em estimate for monospace and
 * CJK) stay inside the band. At the floor it reports how many lines fit.
 */
function fitHeader(
  header: string,
  {
    baseFontSize,
    minFontSize,
    bandWidthPx,
    bandHeightPx,
    lineHeight,
    fontFamily,
  }: HeaderFitOptions,
): { fontSize: number; wrapWidthPx: number; heightPx: number; maxLines?: number } {
  const floor = Math.min(baseFontSize, minFontSize);
  for (let fontSize = baseFontSize; ; fontSize = Math.max(floor, fontSize - 2)) {
    const wrapWidthPx = fitWrapWidth(header, fontSize, bandWidthPx, fontFamily);
    const lines = estimateProseLineCount(header, fontSize, wrapWidthPx);
    if (lines * fontSize * lineHeight <= bandHeightPx) {
      return { fontSize, wrapWidthPx, heightPx: lines * fontSize * lineHeight };
    }
    if (fontSize <= floor) {
      const maxLines = Math.max(1, Math.floor(bandHeightPx / (fontSize * lineHeight)));
      return { fontSize, wrapWidthPx, heightPx: maxLines * fontSize * lineHeight, maxLines };
    }
  }
}
