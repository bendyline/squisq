/**
 * Data Table Template
 *
 * Renders a themed table with header row and data rows.
 * Uses a TableLayer (foreignObject-based HTML table inside SVG)
 * for proper table layout within the viewport.
 *
 * Adapts font sizes for different viewports and uses theme colors
 * for header background, text, borders, and body cells.
 */

import type { Layer, TextLayer } from '../../schemas/Doc.js';
import type { DataTableInput, TemplateContext } from '../../schemas/BlockTemplates.js';
import {
  getThemeFont,
  resolveColorScheme,
  themedFontSize,
  themedSurfaceGradient,
} from '../utils/themeUtils.js';
import { pickContrastingText, withAlpha } from '../../schemas/colorUtils.js';
import { createBackgroundLayer } from './captionUtils.js';
import { frame } from './conceptBlocks.js';
import { featureTableWidthEm, fitFeatureTable } from '../featureTable.js';

/** Body rows the slide viewport is designed to show before scrolling. */
const MAX_VISIBLE_ROWS = 10;
/** Share of the frame's height the table may take. */
const MAX_TABLE_HEIGHT_PCT = 74;
/** An untitled table's width, as a share of the frame. */
const TABLE_WIDTH_PCT = 80;
/**
 * Smallest share of its themed size a too-wide table's type may shrink to
 * while its cells wrap. Below it the table keeps that size and scrolls.
 */
const MIN_WRAPPED_TYPE_SHARE = 0.6;
/**
 * How far a short table's type may grow past its base size: the slideshow
 * cannot grow it (a table is geometry-bound), so a three-row table stayed a
 * thin band in the middle of an empty frame. It grows to the largest size at
 * which it still fits its width unwrapped and this share of the frame's
 * height, and never past this share of the title above it.
 */
const TABLE_GROWN_FONT_PX = 40;
const TABLE_GROW_HEIGHT_SHARE = 0.62;
const TABLE_TITLE_SHARE = 0.8;

export function dataTable(input: DataTableInput, context: TemplateContext): Layer[] {
  const { title, headers, rows, align, colorScheme } = input;
  const { theme, viewport } = context;

  // Data-backed blocks are materialized once before their sidecar preview has
  // resolved. Keep that intermediate render valid: the async projection will
  // replace these empty arrays with the bounded table window when it lands.
  const resolvedHeaders = Array.isArray(headers) ? headers : [];
  const resolvedRows = Array.isArray(rows) ? rows : [];

  const colors = resolveColorScheme(context, colorScheme);
  const baseTableFontSize = themedFontSize(28, context, false);
  let tableFontSize = baseTableFontSize;

  // The headline every other slide has; the table takes the room beneath it,
  // on the headline's own left edge. Without one it is centred in the frame.
  const lockup = title ? frame({ title, colorScheme }, context) : undefined;
  const layers: Layer[] = lockup
    ? [...lockup.layers]
    : [createBackgroundLayer('bg', themedSurfaceGradient(context, 170))];
  const headline = lockup?.layers.find(
    (layer): layer is TextLayer => layer.type === 'text' && layer.id === 'title',
  )?.content.style.fontSize;
  const maxHeightPx = Math.min(
    (MAX_TABLE_HEIGHT_PCT / 100) * viewport.height,
    lockup ? viewport.height * 0.94 - lockup.top : Infinity,
  );

  // Size the table band from its natural content height (header + rows at
  // ~2.4× line height for cell padding).
  // `rows` is required by the schema but may be missing on partially-
  // authored blocks in live preview; treat it as empty rather than throwing.
  const visibleRows = Math.min(resolvedRows.length, MAX_VISIBLE_ROWS);
  const hasHeader = resolvedHeaders.length > 0;
  const rowCount = Math.max(1, visibleRows + (hasHeader ? 1 : 0));
  // TableLayer's rules add to the row boxes: a 2px rule under the header, 1px
  // between body rows, and the 1px frame. Leaving them out overflowed the band
  // by a few pixels, which scrolled the table and clipped its last row. The
  // extra pixel absorbs sub-pixel row rounding.
  const ruleHeight = (hasHeader ? 2 : 0) + Math.max(0, visibleRows - 1) + 2 + 1;
  const tableHeightPx = (fontSize: number) => rowCount * fontSize * 2.4 + ruleHeight;

  // A table wider than its box ran off the slide's right edge: one-line cells
  // in a sideways scroller, which a still slide, a video, or a phone in
  // portrait never shows. Such a table wraps its cells to the box instead, at
  // the largest type size (down to a readable floor) at which the visible
  // rows still fit the band.
  const tableWidthPx = lockup
    ? lockup.right - lockup.left
    : (TABLE_WIDTH_PCT / 100) * viewport.width;
  const visibleTable = {
    headers: resolvedHeaders.map(String),
    rows: resolvedRows
      .slice(0, MAX_VISIBLE_ROWS)
      .map((row) => (Array.isArray(row) ? row.map(String) : [])),
  };
  const hasCells = visibleTable.headers.length + visibleTable.rows.length > 0;
  const widthEm = hasCells ? featureTableWidthEm(visibleTable) : 0;
  // Grow a short, narrow table (see TABLE_GROWN_FONT_PX).
  const grownFontSize = Math.min(
    themedFontSize(TABLE_GROWN_FONT_PX, context, false),
    headline ? Math.floor(headline * TABLE_TITLE_SHARE) : Infinity,
  );
  for (let size = Math.floor(grownFontSize); hasCells && size > baseTableFontSize; size--) {
    if (
      widthEm * size <= tableWidthPx &&
      tableHeightPx(size) <= viewport.height * TABLE_GROW_HEIGHT_SHARE
    ) {
      tableFontSize = size;
      break;
    }
  }
  let heightPx = Math.min(maxHeightPx, tableHeightPx(tableFontSize));
  let wrap = false;
  if (hasCells && widthEm * tableFontSize > tableWidthPx) {
    const fit = fitFeatureTable(
      visibleTable,
      { width: tableWidthPx, height: maxHeightPx },
      tableFontSize,
      Math.max(1, Math.round(tableFontSize * MIN_WRAPPED_TYPE_SHARE)),
    );
    wrap = true;
    tableFontSize = fit.fontSize;
    heightPx = Math.min(maxHeightPx, fit.height);
  }
  // A short table sits a little below the headline rather than hard under it.
  const top = lockup
    ? lockup.top + Math.max(0, (lockup.bottom - lockup.top - heightPx) * 0.2)
    : Math.max(viewport.height * 0.08, (viewport.height - heightPx) / 2);

  // Table layer. Header text color is picked for contrast against the
  // header fill — pairing two mid-tones from the same scheme made the
  // header row read as a smudge in most themes.
  layers.push({
    type: 'table',
    id: 'table',
    content: {
      headers: resolvedHeaders,
      rows: resolvedRows,
      maxVisibleRows: MAX_VISIBLE_ROWS,
      align,
      ...(wrap ? { wrap } : {}),
      style: {
        headerBackground: colors.accent,
        headerColor: pickContrastingText(colors.accent),
        cellBackground: withAlpha(theme.colors.text, 0.04),
        cellColor: theme.colors.text,
        borderColor: withAlpha(theme.colors.text, 0.15),
        fontSize: tableFontSize,
        fontFamily: getThemeFont(context, 'body'),
        headerFontFamily: getThemeFont(context, 'title'),
        borderRadius: 8,
      },
    },
    position: {
      x: lockup?.left ?? (viewport.width - tableWidthPx) / 2,
      y: top,
      width: tableWidthPx,
      height: heightPx,
    },
    animation: { type: 'fadeIn', duration: 1, delay: title ? 0.4 : 0 },
  });

  return layers;
}
