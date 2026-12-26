/**
 * Tree Template
 *
 * Renders a hierarchical filesystem-style treeview (folder/file icons +
 * connector rails, collapsible in the live player) from an ASCII tree fence.
 * Emits a single `TreeLayer` (foreignObject HTML, like `dataTable`) plus an
 * optional title + themed background.
 *
 * Data source: `input.items` (a nested `TreeLayerItem[]`), populated from
 * `templateData.items` which the pipeline derives from the tree fence.
 */

import type { Layer, TextLayer, TreeLayerItem } from '../../schemas/Doc.js';
import type { TreeBlockInput, TemplateContext } from '../../schemas/BlockTemplates.js';
import {
  getThemeFont,
  resolveColorScheme,
  themedFontSize,
  themedSurfaceGradient,
} from '../utils/themeUtils.js';
import { withAlpha } from '../../schemas/colorUtils.js';
import { createBackgroundLayer } from './captionUtils.js';
import { frame } from './conceptBlocks.js';
import { PADDING } from './diagramBlock.js';
import { wideGlyphCount } from './featureBlock.js';

/** Defensive coercion of untyped `templateData.items` into valid tree items. */
function coerceItems(raw: unknown): TreeLayerItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TreeLayerItem[] = [];
  for (const r of raw) {
    if (typeof r !== 'object' || r === null) continue;
    const item = r as Record<string, unknown>;
    if (typeof item.label !== 'string') continue;
    const children = coerceItems(item.children);
    out.push({
      id: typeof item.id === 'string' && item.id ? item.id : slug(item.label),
      label: item.label,
      children,
      ...(item.isDir === true || children.length > 0 ? { isDir: true } : {}),
      ...(typeof item.comment === 'string' && item.comment ? { comment: item.comment } : {}),
    });
  }
  return out;
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'node'
  );
}

/**
 * A label's width in 0.6em characters: CJK and emoji paint about 1em, so
 * each counts for more.
 */
function labelChars(text: string): number {
  return [...text].length + wideGlyphCount(text) * (1 / 0.6 - 1);
}

/** Rows, deepest level and longest line (in characters, a comment included) of a tree. */
function treeExtent(
  items: readonly TreeLayerItem[],
  depth = 0,
): { rows: number; depth: number; chars: number } {
  let extent = { rows: 0, depth, chars: 0 };
  for (const item of items) {
    const own = labelChars(item.label) + (item.comment ? labelChars(item.comment) * 0.85 + 2 : 0);
    const below = treeExtent(item.children ?? [], depth + 1);
    extent = {
      rows: extent.rows + 1 + below.rows,
      depth: Math.max(extent.depth, below.rows ? below.depth : depth),
      chars: Math.max(extent.chars, own, below.chars),
    };
  }
  return extent;
}

/** TreeLayer's row line height, and its indent per level, in em. */
const TREE_ROW_EM = 1.7;
const TREE_INDENT_EM = 1.4;
/** TreeLayer's padding above and below each row together, in px. */
const TREE_ROW_PAD = 2;
/** Small print, but a tree at a larger size loses its root and its last rows to the box's edges. */
const TREE_MIN_FONT_PX = 6;
/** TreeLayer's padding inside its box, in px. */
const TREE_PAD_X = 32;
const TREE_PAD_Y = 24;
/**
 * How far a small tree's rows may grow past their base size: the slideshow
 * cannot grow them (a tree is geometry-bound). Rows grow while the tree fills
 * no more than this share of its box's height, and never past this share of
 * the title.
 */
const TREE_GROWN_FONT_PX = 44;
const TREE_FILL_SHARE = 0.85;
const TREE_TITLE_SHARE = 0.8;

interface TreeFit {
  fontSize: number;
  /** The tree's widest row (indent, chevron, icon, label, comment), in em. */
  widthEm: number;
}

/**
 * The row size: a long tree shrinks only as far as it needs to fit its box
 * (rows at 1.7em, each level indented 1.4em, a label after an icon); a small
 * one grows (see TREE_GROWN_FONT_PX).
 */
function fitTreeRows(
  items: readonly TreeLayerItem[],
  base: number,
  grown: number,
  box: { width: number; height: number },
): TreeFit {
  const extent = treeExtent(items);
  const rowsEm = Math.max(1, extent.rows) * TREE_ROW_EM;
  const widthEm = extent.chars * 0.6 + extent.depth * TREE_INDENT_EM + 2.5;
  const width = box.width - TREE_PAD_X * 2;
  const height = box.height - TREE_PAD_Y * 2 - extent.rows * TREE_ROW_PAD;
  const shrunk = Math.max(
    TREE_MIN_FONT_PX,
    Math.floor(Math.min(base, height / rowsEm, width / widthEm)),
  );
  if (shrunk < base) return { fontSize: shrunk, widthEm };
  const roomy = Math.floor(Math.min(grown, (height * TREE_FILL_SHARE) / rowsEm, width / widthEm));
  return { fontSize: Math.max(shrunk, roomy), widthEm };
}

export function treeBlock(input: TreeBlockInput, context: TemplateContext): Layer[] {
  const { theme, viewport } = context;
  const colors = resolveColorScheme(context, input.colorScheme);
  const items = coerceItems(input.items);

  // The headline every other slide has, with the rows on its left edge. An
  // untitled tree is centred in the frame.
  const lockup =
    input.title && items.length
      ? frame({ title: input.title, colorScheme: input.colorScheme }, context)
      : undefined;
  const headline = lockup?.layers.find(
    (layer): layer is TextLayer => layer.type === 'text' && layer.id === 'title',
  )?.content.style.fontSize;
  const boxWidthPx = lockup ? lockup.right - lockup.left : viewport.width * 0.8;
  // TreeLayer pads its rows inside the box; the box starts that much higher.
  const boxTop = lockup ? lockup.top - TREE_PAD_Y : viewport.height * 0.08;
  const boxHeightPx = lockup ? viewport.height * 0.94 - boxTop : viewport.height * 0.9;
  const { fontSize: rowFontSize, widthEm } = fitTreeRows(
    items,
    themedFontSize(28, context, false),
    Math.min(
      themedFontSize(TREE_GROWN_FONT_PX, context, false),
      headline ? Math.floor(headline * TREE_TITLE_SHARE) : Infinity,
    ),
    { width: boxWidthPx, height: boxHeightPx },
  );
  // The rows sit at their box's left edge, so a box as wide as the tree (plus
  // two ems of slack for the width estimate — the box clips) centres an
  // untitled one.
  const treeWidthPx = Math.min(boxWidthPx, (widthEm + 2) * rowFontSize + TREE_PAD_X * 2);

  const layers: Layer[] = lockup
    ? [...lockup.layers]
    : [createBackgroundLayer('bg', themedSurfaceGradient(context, 170))];

  if (items.length === 0) {
    layers.push({
      type: 'text',
      id: 'tree-empty',
      content: {
        text: input.title ?? 'Empty tree',
        style: {
          fontSize: themedFontSize(48, context, true),
          fontFamily: getThemeFont(context, 'title'),
          color: theme.colors.textMuted,
          textAlign: 'center',
          maxLines: 3,
          shrinkToFit: true,
        },
      },
      // Wrapped within the frame so a long heading cannot run off the slide.
      position: { x: '50%', y: '50%', anchor: 'center', width: viewport.width - PADDING * 2 },
    });
    return layers;
  }

  layers.push({
    type: 'tree',
    id: 'tree',
    content: {
      items,
      style: {
        rowColor: theme.colors.text,
        dirColor: colors.accent ?? theme.colors.primary,
        connectorColor: withAlpha(theme.colors.text, 0.25),
        iconColor: colors.accent ?? theme.colors.primary,
        commentColor: theme.colors.textMuted,
        fontSize: rowFontSize,
        fontFamily: getThemeFont(context, 'body'),
        monoFontFamily: getThemeFont(context, 'mono'),
        indentPx: Math.round(rowFontSize * 1.4),
      },
    },
    position: {
      x: lockup ? lockup.left - TREE_PAD_X : (viewport.width - treeWidthPx) / 2,
      y: boxTop,
      width: treeWidthPx,
      height: boxHeightPx,
    },
    animation: { type: 'fadeIn', duration: 1, delay: input.title ? 0.4 : 0 },
  });

  return layers;
}
