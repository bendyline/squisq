/**
 * Templates for a body that holds more than one list — `compare`, `groups`
 * and `pairs`.
 *
 * The concept templates draw the items of one list. These draw the lists
 * themselves: two set against each other, three to five side by side, and
 * rows of two things that answer each other. Each keeps its points as real
 * bullets with their links and emphasis, and shares the concept slides'
 * headline, type ramp and motion (`conceptBlocks.ts`), so a deck that mixes
 * them reads as one design.
 *
 * What a body holds is read by `doc/bodyShape.ts`. A body too long for the
 * drawing draws nothing, and the block is shown as content instead.
 */

import type { Layer, Position, TextLayer } from '../../schemas/Doc.js';
import type {
  CompareBlockInput,
  GroupsBlockInput,
  PairsBlockInput,
  PointGroup,
  TemplateContext,
} from '../../schemas/BlockTemplates.js';
import type { MarkdownBlockNode } from '../../markdown/types.js';
import { alertAccent, placeIconPath } from '../../schemas/alertStyle.js';
import { pickContrastingText, withAlpha } from '../../schemas/colorUtils.js';
import { stripIconMarkers } from '../../icons/inlineIconMarker.js';
import { readBodyGroups } from '../bodyShape.js';
import { renderInlineHtml } from '../templateInputs.js';
import { getThemeFont, themedFontSize } from '../utils/themeUtils.js';
import { estimateProseLineCount, fitProse } from './captionUtils.js';
import { labelPair } from './conceptItems.js';
import { breakBoldLines, paintedLineCount } from './featureBlock.js';
import {
  box,
  DETAIL_LINE_HEIGHT,
  entrance,
  FIRST_TURN,
  frame,
  LABEL_LINE_HEIGHT,
  pops,
  ramp,
  SCALES,
  step,
  textLayer,
  type Frame,
  type Part,
  type Ramp,
} from './conceptBlocks.js';

// ---- Points --------------------------------------------------------------

/** One bullet: its words, and their markup when they carry links or emphasis. */
export interface Point {
  text: string;
  html?: string;
}

/** What stands before a point. */
export type PointMarker = 'bullet' | 'number' | 'check' | 'cross';

interface Column {
  title: string;
  points: Point[];
  ordered: boolean;
}

/** Check and cross strokes on the alert icons' 24 × 24 grid. */
const MARK_PATHS = {
  check: 'M4.5 12.8L9.8 18L19.5 7',
  cross: 'M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5',
} as const;

/** The marker column, and the space between points, in em of the point's type. */
const MARKER_EM: Readonly<Record<PointMarker, number>> = {
  bullet: 0.85,
  number: 1.45,
  check: 1.35,
  cross: 1.35,
};
const POINT_GAP_EM = 0.5;

function pointWidth(marker: PointMarker, size: number, width: number): number {
  return width - MARKER_EM[marker] * size;
}

/** The lines `points` take at `size`, all together. */
function pointLines(
  points: readonly Point[],
  marker: PointMarker,
  size: number,
  width: number,
  font: string,
): number {
  const own = pointWidth(marker, size, width);
  return points.reduce((sum, { text }) => sum + wordLines(text, size, own, font), 0);
}

/**
 * Plain words as markup, so the browser breaks their lines at the real width
 * of the face. The renderer's own wrap counts half an em a letter, which
 * strands a word that had room. Words holding an inline icon are left to it.
 */
export function plainHtml(text: string): string | undefined {
  if (stripIconMarkers(text) !== text) return undefined;
  return text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');
}

/** The lines `text` takes as it is drawn: wrapped by the browser, or by the renderer's count. */
function wordLines(text: string, size: number, width: number, font: string, bold = false): number {
  return plainHtml(text) === undefined
    ? estimateProseLineCount(text, size, width)
    : paintedLineCount(text, size, width, font, bold);
}

/** Height of a list of points set at `size` across `width`. */
function pointsHeight(
  points: readonly Point[],
  marker: PointMarker,
  size: number,
  width: number,
  font: string,
): number {
  const lines = pointLines(points, marker, size, width, font) * DETAIL_LINE_HEIGHT;
  return (lines + Math.max(0, points.length - 1) * POINT_GAP_EM) * size;
}

/** `pointsHeight`, or `Infinity` when a word would break. */
export function measurePoints(
  points: readonly Point[],
  marker: PointMarker,
  size: number,
  width: number,
  font: string,
): number {
  const longest = Math.max(
    0,
    ...points.flatMap(({ text }) => text.split(/\s+/u).map((word) => word.length)),
  );
  if (longest * size * 0.56 > pointWidth(marker, size, width)) return Infinity;
  return pointsHeight(points, marker, size, width, font);
}

/** A list of points from `top`, each with its marker, as parts of one build step. */
export function pointParts(
  id: string,
  points: readonly Point[],
  marker: PointMarker,
  size: number,
  at: { left: number; top: number; width: number; delay: number; markerColor: string },
  context: TemplateContext,
): Part[] {
  const { theme } = context;
  const indent = MARKER_EM[marker] * size;
  const own = pointWidth(marker, size, at.width);
  const fontFamily = getThemeFont(context, 'body');
  const parts: Part[] = [];
  let top = at.top;
  points.forEach((point, index) => {
    const height = wordLines(point.text, size, own, fontFamily) * size * DETAIL_LINE_HEIGHT;
    const delay = at.delay + Math.min(0.6, index * 0.1);
    const drawn = marker === 'check' || marker === 'cross';
    if (drawn) {
      const side = size * 0.95;
      parts.push([
        {
          type: 'path',
          id: `${id}-${index}-mark`,
          position: { x: 0, y: 0, width: '100%', height: '100%' },
          content: {
            d: placeIconPath(
              MARK_PATHS[marker],
              at.left,
              top + (size * DETAIL_LINE_HEIGHT - side) / 2,
              side,
            ),
            stroke: at.markerColor,
            strokeWidth: Math.max(2, size * 0.13),
            fill: 'none',
          },
        },
        'text',
        delay,
      ]);
    } else {
      parts.push([
        {
          type: 'text',
          id: `${id}-${index}-marker`,
          position: { x: at.left, y: top, width: indent },
          content: {
            text: marker === 'number' ? `${index + 1}.` : '•',
            flow: { id: `${id}-points`, role: 'marker' },
            style: {
              fontSize: size,
              fontFamily,
              fontWeight: 'bold',
              color: at.markerColor,
              textAlign: 'left',
              lineHeight: DETAIL_LINE_HEIGHT,
            },
          },
        },
        'text',
        delay,
      ]);
    }
    const html = point.html ?? plainHtml(point.text);
    const words: TextLayer = {
      type: 'text',
      id: `${id}-${index}`,
      position: { x: at.left + indent, y: top, width: own, height: height + size * 0.4 },
      content: {
        text: point.text,
        ...(html ? { html } : {}),
        // A ticked or crossed point draws its own mark: as a list item it would
        // get a native bullet as well.
        ...(drawn
          ? {}
          : {
              paragraphs: [
                {
                  text: point.text,
                  list: {
                    ordered: marker === 'number',
                    level: 0,
                    ...(marker === 'number' ? { number: index + 1 } : {}),
                  },
                },
              ],
              flow: { id: `${id}-points` },
            }),
        style: {
          fontSize: size,
          fontFamily,
          color: withAlpha(theme.colors.text, 0.88),
          textAlign: 'left',
          lineHeight: DETAIL_LINE_HEIGHT,
        },
      },
    };
    parts.push([words, 'text', delay + 0.04]);
    top += height + POINT_GAP_EM * size;
  });
  return parts;
}

/** The markup of one run of Markdown, when it says more than its plain words do. */
function richHtml(markdown: readonly MarkdownBlockNode[]): string | undefined {
  const [only] = markdown;
  if (markdown.length !== 1 || only?.type !== 'paragraph') return undefined;
  return only.children.every((child) => child.type === 'text')
    ? undefined
    : renderInlineHtml(only.children);
}

/** The groups as they are drawn: the input's own words, with the body's markup where they match. */
function columnsOf(input: { groups?: unknown }, context: TemplateContext): Column[] {
  const given = (Array.isArray(input.groups) ? input.groups : []) as Partial<PointGroup>[];
  const body = readBodyGroups(context.block?.contents)?.groups;
  return given
    .map((group, at): Column => {
      const points = (Array.isArray(group?.items) ? group.items : [])
        .map((item) => String(item ?? '').trim())
        .filter(Boolean)
        .map((text, index): Point => {
          const source = body?.[at]?.points[index];
          const html = source?.text === text ? richHtml(source.markdown) : undefined;
          return { text, ...(html ? { html } : {}) };
        });
      return { title: String(group?.title ?? '').trim(), points, ordered: group?.ordered === true };
    })
    .filter((column) => column.points.length || column.title);
}

/** What does not fit is shown as content when there is a body to show; an authored block draws anyway. */
const overflows = (context: TemplateContext) => !!context.block?.contents?.length;

// ---- Shared pieces -------------------------------------------------------

/**
 * Sizes to try, largest first. A few short points are the whole slide, so
 * their words may grow past the concept ramp before they leave room empty —
 * though never as large as the headline above them. A function, because the
 * templates import each other in a ring and `SCALES` may not exist yet when
 * this file is first read.
 */
const pointScales = () => [1.5, 1.32, 1.08, 0.91, 0.72, ...SCALES].sort((a, b) => b - a);
/** A grown size must leave this share of the room free, so it never looks crammed. */
const GROWN_SHARE = 0.86;
const roomAt = (scale: number, room: number) => (scale > 1 ? room * GROWN_SHARE : room);
/** Larger type is worth it only while it breaks no line that stood whole. */
const growsWell = (option: { scale: number; lines: number }, plain: { lines: number }): boolean =>
  option.scale <= 1 || option.lines <= plain.lines;
/** The largest a list's title grows to, still clearly under the 60px headline. */
const TITLE_MAX = 50;

function pointRamp(context: TemplateContext, scale: number): Ramp {
  const sizes = ramp(context, scale);
  const cap = Math.max(ramp(context, 1).label, themedFontSize(TITLE_MAX, context, false));
  return { ...sizes, label: Math.min(sizes.label, cap) };
}

const NOTE_BASE = 28;
const NOTE_LINE_HEIGHT = 1.35;

/** A closing line along the foot of `area`, which it shortens. */
function withNote(area: Frame, note: string | undefined, context: TemplateContext): Frame {
  const text = (note ?? '').trim();
  if (!text) return area;
  const base = themedFontSize(NOTE_BASE, context, false);
  const width = area.right - area.left;
  const fit = fitProse({
    text,
    baseFontSize: base,
    minFontSize: base * 0.75,
    maxWidthPx: width,
    maxHeightPx: base * NOTE_LINE_HEIGHT * 2,
    lineHeight: NOTE_LINE_HEIGHT,
  });
  const top = area.bottom - fit.heightPx;
  return {
    ...area,
    bottom: top - fit.fontSize * 0.9,
    layers: [
      ...area.layers,
      {
        ...textLayer('note', text, box(area.left, top, width, fit.heightPx + fit.fontSize * 0.4), {
          fontSize: fit.fontSize,
          fontFamily: getThemeFont(context, 'body'),
          color: withAlpha(context.theme.colors.text, 0.8),
          lineHeight: NOTE_LINE_HEIGHT,
          ...(fit.maxLines ? { maxLines: fit.maxLines } : {}),
        }),
        animation: entrance(context, 'text', FIRST_TURN + 1.2),
      },
    ],
  };
}

function titleHeight(title: string, sizes: Ramp, width: number): number {
  if (!title) return 0;
  const lines = estimateProseLineCount(
    breakBoldLines(title, sizes.label, width),
    sizes.label,
    width,
  );
  return lines * sizes.label * LABEL_LINE_HEIGHT;
}

function titleLayer(
  id: string,
  title: string,
  sizes: Ramp,
  at: { left: number; top: number; width: number; height: number },
  color: string,
  context: TemplateContext,
): TextLayer {
  const words = breakBoldLines(title, sizes.label, at.width);
  return textLayer(id, words, box(at.left, at.top, at.width, at.height + sizes.label * 0.4), {
    fontSize: sizes.label,
    fontFamily: getThemeFont(context, 'title'),
    fontWeight: 'bold',
    color,
    lineHeight: LABEL_LINE_HEIGHT,
  });
}

/** A disc on a seam holding a word or an arrow. */
function seamMark(
  id: string,
  text: string,
  cx: number,
  cy: number,
  diameter: number,
  fill: string,
  context: TemplateContext,
): Layer[] {
  const position: Position = { x: cx, y: cy, width: diameter, height: diameter, anchor: 'center' };
  return [
    {
      type: 'shape',
      id,
      position: { x: cx - diameter / 2, y: cy - diameter / 2, width: diameter, height: diameter },
      content: { shape: 'circle', fill },
    },
    {
      type: 'text',
      id: `${id}-text`,
      position,
      content: {
        text,
        style: {
          fontSize: Math.round(diameter * (text === 'vs' ? 0.38 : 0.5)),
          fontFamily: getThemeFont(context, text === 'vs' ? 'title' : 'body'),
          fontWeight: 'bold',
          ...(text === 'vs' ? { fontStyle: 'italic' as const } : {}),
          color: pickContrastingText(fill),
          textAlign: 'center',
          verticalAlign: 'middle',
        },
      },
    },
  ];
}

// ---- compare -------------------------------------------------------------

type SeamMark = 'vs' | 'arrow' | 'none';

/** What stands between two sides, read from their labels unless the author said. */
function seamFor(input: CompareBlockInput, columns: readonly Column[]): SeamMark {
  if (input.mark === 'vs' || input.mark === 'arrow' || input.mark === 'none') return input.mark;
  const [a, b] = columns.map((column) => column.title);
  if (!a || !b) return 'none';
  const pair = labelPair(a, b);
  if (pair?.relation === 'polarity') return 'none';
  return pair?.relation === 'change' && !pair.reversed ? 'arrow' : 'vs';
}

/**
 * Two titled lists as facing panels. A side for and a side against (Pros and
 * Cons, Do and Don't) tick and cross their points in the theme's green and
 * red; two states in order (Before and After) have an arrow between them;
 * anything else a "vs". Anything other than two lists draws as columns.
 */
export function compareBlock(input: CompareBlockInput, context: TemplateContext): Layer[] {
  const columns = columnsOf(input, context);
  if (columns.length > 2) return groupsBlock({ ...input, template: 'groups' }, context);
  if (columns.length < 2) return overflows(context) ? [] : frame(input, context).layers;
  const area = withNote(frame(input, context), input.note, context);
  const { theme, viewport } = context;
  const W = area.right - area.left;
  const H = area.bottom - area.top;
  const seam = seamFor(input, columns);
  const pair = labelPair(columns[0]!.title, columns[1]!.title);
  const polar = pair?.relation === 'polarity';
  const against = pair?.reversed ? 0 : 1;
  const stacked = area.portrait;
  const markSize = Math.round(Math.min(viewport.width, viewport.height) * 0.075);
  const gap = seam === 'none' ? Math.round(viewport.width * 0.025) : Math.round(markSize * 1.45);
  const panelW = stacked ? W : (W - gap) / 2;
  const pad = Math.round(Math.min(48, Math.max(24, panelW * 0.07)));
  const ruleH = Math.max(4, Math.round(viewport.height * 0.007));
  const inner = panelW - pad * 2;
  const tones = columns.map((_, index) =>
    polar ? alertAccent(theme, index === against ? 'caution' : 'tip') : area.accent,
  );
  const markers = columns.map((column, index): PointMarker =>
    polar ? (index === against ? 'cross' : 'check') : column.ordered ? 'number' : 'bullet',
  );
  const font = getThemeFont(context, 'body');
  const layout = (scale: number, measure = measurePoints) => {
    const sizes = pointRamp(context, scale);
    const titleH = Math.max(...columns.map(({ title }) => titleHeight(title, sizes, inner)));
    const titleGap = titleH ? sizes.detail * 0.55 : 0;
    const ruleGap = titleH ? sizes.label * 0.4 : sizes.detail * 0.7;
    const heads = pad + ruleH + ruleGap + titleH + titleGap;
    const heights = columns.map(
      (column, index) =>
        heads + measure(column.points, markers[index]!, sizes.detail, inner, font) + pad,
    );
    // Side by side the panels match; stacked, each is as tall as its words.
    const panels = stacked ? heights : heights.map(() => Math.max(...heights));
    const height = stacked ? panels[0]! + gap + panels[1]! : panels[0]!;
    const lines = columns.reduce(
      (sum, column, index) =>
        sum + pointLines(column.points, markers[index]!, sizes.detail, inner, font),
      0,
    );
    return { scale, sizes, titleH, ruleGap, heads, panels, height, lines };
  };
  const plain = layout(1);
  const fits = pointScales()
    .map((scale) => layout(scale))
    .find((option) => option.height <= roomAt(option.scale, H) && growsWell(option, plain));
  if (!fits && overflows(context)) return [];
  const {
    sizes,
    titleH,
    ruleGap,
    heads,
    panels,
    height: natural,
  } = fits ?? layout(SCALES[SCALES.length - 1]!, pointsHeight);
  // Panels breathe a little past their words, so two short lists do not sit
  // as a thin band under the headline.
  const blockH = Math.min(H, Math.max(natural, H * (stacked ? 0.7 : 0.6)));
  const spare = Math.max(0, blockH - natural) / (stacked ? 2 : 1);
  const panelH = panels.map((height) => height + spare);
  const top = area.top + Math.max(0, (H - blockH) * 0.3);
  const layers = [...area.layers];
  columns.forEach((column, index) => {
    const left = stacked ? area.left : area.left + index * (panelW + gap);
    const y = stacked && index ? top + panelH[0]! + gap : top;
    // The words keep the middle of a panel that is taller than they are.
    const inside = y + spare / 2;
    const tone = tones[index]!;
    const parts: Part[] = [
      [
        {
          type: 'shape',
          id: `side-${index}`,
          position: { x: left, y, width: panelW, height: panelH[index]! },
          content: {
            shape: 'rect',
            fill: polar ? withAlpha(tone, 0.1) : withAlpha(theme.colors.text, 0.06),
            stroke: polar ? withAlpha(tone, 0.35) : withAlpha(theme.colors.text, 0.12),
            strokeWidth: 2,
            borderRadius: Math.round(Math.min(panelW, ...panelH) * 0.04),
          },
        },
        'surface',
        0,
      ],
      [
        {
          type: 'shape',
          id: `side-${index}-rule`,
          position: {
            x: left + pad,
            y: inside + pad,
            width: Math.min(panelW * 0.22, 72),
            height: ruleH,
          },
          content: { shape: 'rect', fill: tone, borderRadius: ruleH / 2 },
        },
        'rule',
        0.15,
      ],
    ];
    if (column.title)
      parts.push([
        titleLayer(
          `side-${index}-label`,
          column.title,
          sizes,
          { left: left + pad, top: inside + pad + ruleH + ruleGap, width: inner, height: titleH },
          polar ? tone : theme.colors.text,
          context,
        ),
        'text',
        0.2,
      ]);
    parts.push(
      ...pointParts(
        `side-${index}-item`,
        column.points,
        markers[index]!,
        sizes.detail,
        { left: left + pad, top: inside + heads, width: inner, delay: 0.3, markerColor: tone },
        context,
      ),
    );
    layers.push(...step(parts, index, context));
  });
  if (seam !== 'none') {
    const cx = stacked ? area.left + W / 2 : area.left + panelW + gap / 2;
    const cy = stacked ? top + panelH[0]! + gap / 2 : top + panelH[0]! / 2;
    const text = seam === 'vs' ? 'vs' : stacked ? '↓' : '→';
    // The mark is neither side's: it pops as the first lands, before the second.
    layers.push(
      ...seamMark('compare-mark', text, cx, cy, markSize, area.accent, context).map((layer) => ({
        ...layer,
        animation: entrance(context, 'pop', FIRST_TURN + 0.45),
      })),
    );
  }
  return layers;
}

// ---- groups --------------------------------------------------------------

/** Ways to arrange `count` columns, widest first: one row, then two. */
function columnChoices(count: number, portrait: boolean): number[] {
  if (portrait) return count >= 4 ? [2, 1] : [1];
  if (count <= 3) return [count];
  return count === 4 ? [4, 2] : [count, 3];
}

/**
 * Two to five titled lists side by side, each under a rule in the accent.
 * The columns wrap to a second row when that lets the words set larger.
 */
export function groupsBlock(input: GroupsBlockInput, context: TemplateContext): Layer[] {
  const columns = columnsOf(input, context);
  if (!columns.length) return overflows(context) ? [] : frame(input, context).layers;
  const area = withNote(frame(input, context), input.note, context);
  const { theme, viewport } = context;
  const W = area.right - area.left;
  const H = area.bottom - area.top;
  const gapX = Math.round(viewport.width * (area.portrait ? 0.05 : 0.03));
  const gapY = Math.round(viewport.height * 0.045);
  const ruleH = Math.max(4, Math.round(viewport.height * 0.007));
  const markerOf = (column: Column): PointMarker => (column.ordered ? 'number' : 'bullet');

  const font = getThemeFont(context, 'body');
  const layout = (perRow: number, scale: number, measure = measurePoints) => {
    const columnW = (W - gapX * (perRow - 1)) / perRow;
    const sizes = pointRamp(context, scale);
    const rows: { titleH: number; height: number }[] = [];
    for (let at = 0; at < columns.length; at += perRow) {
      const row = columns.slice(at, at + perRow);
      const titleH = Math.max(...row.map(({ title }) => titleHeight(title, sizes, columnW)));
      const points = Math.max(
        ...row.map((column) =>
          measure(column.points, markerOf(column), sizes.detail, columnW, font),
        ),
      );
      rows.push({
        titleH,
        height: ruleH + sizes.detail * 0.6 + titleH + sizes.detail * 0.5 + points,
      });
    }
    const height = rows.reduce((sum, row) => sum + row.height, 0) + gapY * (rows.length - 1);
    // A title word wider than its column would break.
    const longest = Math.max(
      ...columns.flatMap(({ title }) => title.split(/\s+/u).map((word) => word.length)),
    );
    const holds = height <= roomAt(scale, H) && longest * sizes.label * 0.62 <= columnW;
    const lines = columns.reduce(
      (sum, column) =>
        sum + pointLines(column.points, markerOf(column), sizes.detail, columnW, font),
      0,
    );
    return { perRow, scale, sizes, columnW, rows, height, holds, lines };
  };
  const choices = columnChoices(columns.length, area.portrait);
  const options = pointScales().flatMap((scale) => choices.map((perRow) => layout(perRow, scale)));
  const plain = new Map(choices.map((perRow) => [perRow, layout(perRow, 1)]));
  const chosen = options.find(
    (option) => option.holds && growsWell(option, plain.get(option.perRow)!),
  );
  if (!chosen && overflows(context)) return [];
  const { perRow, sizes, columnW, rows, height } =
    chosen ?? layout(choices[choices.length - 1]!, SCALES[SCALES.length - 1]!, pointsHeight);
  const layers = [...area.layers];
  let top = area.top + Math.max(0, (H - height) * 0.25);
  rows.forEach((row, rowIndex) => {
    columns.slice(rowIndex * perRow, (rowIndex + 1) * perRow).forEach((column, inRow) => {
      const index = rowIndex * perRow + inRow;
      const left = area.left + inRow * (columnW + gapX);
      const titleTop = top + ruleH + sizes.detail * 0.6;
      const parts: Part[] = [
        [
          {
            type: 'shape',
            id: `group-${index}-rule`,
            position: { x: left, y: top, width: columnW, height: ruleH },
            content: { shape: 'rect', fill: area.accent, borderRadius: ruleH / 2 },
          },
          'rule',
          0,
        ],
      ];
      if (column.title)
        parts.push([
          titleLayer(
            `group-${index}-label`,
            column.title,
            sizes,
            { left, top: titleTop, width: columnW, height: row.titleH },
            theme.colors.text,
            context,
          ),
          'text',
          0.12,
        ]);
      parts.push(
        ...pointParts(
          `group-${index}-item`,
          column.points,
          markerOf(column),
          sizes.detail,
          {
            left,
            top: titleTop + row.titleH + sizes.detail * 0.5,
            width: columnW,
            delay: 0.22,
            markerColor: area.accent,
          },
          context,
        ),
      );
      layers.push(...step(parts, index, context));
    });
    top += row.height + gapY;
  });
  return layers;
}

// ---- pairs ---------------------------------------------------------------

/** A pair's label, in em of the words it heads. */
const PAIR_LABEL_EM = 0.82;

/** Labels whose left side is wrong and right side is right. */
const isCorrection = (left: string, right: string) =>
  /^(?:myth|expectations?|misconceptions?)$/iu.test(left) &&
  /^(?:facts?|reality|truth)$/iu.test(right);

/**
 * Two to six pairs, one row each. Labelled pairs (Myth and Fact, Problem and
 * Solution) sit under their two labels; questions sit bold beside their
 * answers. In portrait each row stacks its two halves, each half led by its
 * label: beside the words, or above them when the label is a long one.
 */
export function pairsBlock(input: PairsBlockInput, context: TemplateContext): Layer[] {
  const pairs = (Array.isArray(input.pairs) ? input.pairs : [])
    .map((pair) => ({
      left: String(pair?.left ?? '').trim(),
      right: String(pair?.right ?? '').trim(),
    }))
    .filter(({ left, right }) => left || right);
  const area = frame(input, context);
  if (!pairs.length) return overflows(context) ? [] : area.layers;
  const { theme, viewport } = context;
  const W = area.right - area.left;
  const H = area.bottom - area.top;
  const labels = [(input.leftLabel ?? '').trim(), (input.rightLabel ?? '').trim()] as const;
  const labelled = !!(labels[0] || labels[1]);
  const directed = labelPair(labels[0], labels[1])?.relation === 'change';
  const correction = isCorrection(labels[0], labels[1]);
  const stacked = area.portrait;
  const padX = Math.round(
    stacked ? viewport.width * 0.04 : Math.min(40, Math.max(20, viewport.width * 0.018)),
  );
  const seamW = Math.round(viewport.width * 0.035);
  const leftW = stacked ? W - padX * 2 : (W - padX * 2 - seamW) * (labelled ? 0.47 : 0.4);
  const rightW = stacked ? W - padX * 2 : W - padX * 2 - seamW - leftW;
  const rowGap = Math.round(viewport.height * 0.014);
  const tones = correction
    ? ([alertAccent(theme, 'caution'), alertAccent(theme, 'tip')] as const)
    : ([withAlpha(theme.colors.text, 0.72), area.accent] as const);

  const longestLabel = Math.max(...labels.map((label) => label.length));
  const layout = (scale: number) => {
    const size = ramp(context, scale).detail;
    const lines = (text: string, width: number, side: 0 | 1) => {
      const heads = !labelled && side === 0;
      const font = getThemeFont(context, heads ? 'title' : 'body');
      return text ? wordLines(text, size, width, font, heads) * size * DETAIL_LINE_HEIGHT : 0;
    };
    const labelW = longestLabel * size * PAIR_LABEL_EM * 0.62 + size * 0.7;
    const beside = stacked && labelled && labelW <= leftW * 0.34;
    const inset = beside ? labelW : 0;
    const labelH = !labelled || beside ? 0 : size * (stacked ? 1.15 : 1.9);
    const rows = pairs.map(({ left, right }) => {
      const leftH = lines(left, leftW - inset, 0);
      const rightH = lines(right, rightW - inset, 1);
      return {
        leftH,
        rightH,
        // Stacked halves name themselves, since no column heads them.
        height: stacked
          ? leftH + rightH + size * 0.45 + labelH * 2 + size * 0.9
          : Math.max(leftH, rightH) + size * 0.9,
      };
    });
    const head = stacked ? 0 : labelH;
    const height =
      head + rows.reduce((sum, row) => sum + row.height, 0) + rowGap * (rows.length - 1);
    return { size, rows, head, labelH, inset, height };
  };
  const scales = stacked ? [1.32, 1.08, 0.91, 0.72, ...SCALES].sort((a, b) => b - a) : SCALES;
  const fits = scales.map(layout).find((option) => option.height <= H);
  if (!fits && overflows(context)) return [];
  const { size, rows, head, labelH, inset, height } = fits ?? layout(SCALES[SCALES.length - 1]!);
  // Spare room opens the rows a little rather than pooling at the foot.
  const extra = Math.min(size * 0.9, Math.max(0, (H * 0.92 - height) / rows.length));
  const total = height + extra * rows.length;
  const layers = [...area.layers];
  let top = area.top + Math.max(0, (H - total) * 0.2);

  const words = (
    id: string,
    text: string,
    at: { left: number; top: number; width: number; height: number; middle?: boolean },
    side: 0 | 1,
  ): TextLayer => {
    const slack = at.middle ? 0 : size * 0.4;
    const layer = textLayer(id, text, box(at.left, at.top, at.width, at.height + slack), {
      fontSize: size,
      ...(at.middle ? { verticalAlign: 'middle' as const } : {}),
      fontFamily: getThemeFont(context, !labelled && side === 0 ? 'title' : 'body'),
      ...(!labelled && side === 0 ? { fontWeight: 'bold' as const } : {}),
      color: labelled && side === 0 ? withAlpha(theme.colors.text, 0.8) : theme.colors.text,
      lineHeight: DETAIL_LINE_HEIGHT,
    });
    const html = plainHtml(text);
    return html ? { ...layer, content: { ...layer.content, html } } : layer;
  };
  const labelLayer = (id: string, side: 0 | 1, left: number, y: number, width: number) =>
    textLayer(id, labels[side], box(left, y, width, size * 1.4), {
      fontSize: Math.round(size * PAIR_LABEL_EM),
      fontFamily: getThemeFont(context, 'title'),
      fontWeight: 'bold',
      color: tones[side],
      lineHeight: LABEL_LINE_HEIGHT,
    });

  const rightLeft = stacked ? area.left + padX : area.left + padX + leftW + seamW;
  if (head)
    ([0, 1] as const).forEach((side) => {
      if (labels[side])
        layers.push({
          ...labelLayer(
            `pairs-label-${side}`,
            side,
            side ? rightLeft : area.left + padX,
            top,
            side ? rightW : leftW,
          ),
          animation: entrance(context, 'text', 0.4),
        });
    });
  top += head;

  rows.forEach((row, index) => {
    const { left, right } = pairs[index]!;
    const rowH = row.height + extra;
    const parts: Part[] = [
      [
        {
          type: 'shape',
          id: `pair-${index}`,
          position: { x: area.left, y: top, width: W, height: rowH },
          content: {
            shape: 'rect',
            fill: withAlpha(theme.colors.text, 0.055),
            borderRadius: Math.round(Math.min(18, rowH * 0.12)),
          },
        },
        'surface',
        0,
      ],
    ];
    const edge = Math.max(4, Math.round(viewport.width * 0.003));
    const pad = size * 0.45 + extra / 2;
    if (stacked) {
      let y = top + pad;
      ([0, 1] as const).forEach((side) => {
        if (labelled && labels[side])
          parts.push([
            labelLayer(
              `pair-${index}-label-${side}`,
              side,
              area.left + padX,
              // Beside its words, the smaller label stands on their first baseline.
              y + (inset ? size * 0.17 : 0),
              inset || leftW,
            ),
            'text',
            0.1 + side * 0.25,
          ]);
        y += labelH;
        const height = side ? row.rightH : row.leftH;
        parts.push([
          words(
            `pair-${index}-${side ? 'right' : 'left'}`,
            side ? right : left,
            { left: area.left + padX + inset, top: y, width: leftW - inset, height },
            side,
          ),
          'text',
          0.15 + side * 0.25,
        ]);
        y += height + size * 0.45;
      });
    } else {
      const seamX = area.left + padX + leftW + seamW / 2;
      parts.push([
        words(
          `pair-${index}-left`,
          left,
          { left: area.left + padX, top, width: leftW, height: rowH, middle: true },
          0,
        ),
        'text',
        0.12,
      ]);
      if (directed) {
        const mark = Math.min(seamW * 0.95, size * 1.3);
        parts.push(
          ...pops(
            seamMark(
              `pair-${index}-arrow`,
              '→',
              seamX - seamW * 0.1,
              top + rowH / 2,
              mark,
              area.accent,
              context,
            ),
            0.3,
          ),
        );
      } else
        parts.push([
          {
            type: 'shape',
            id: `pair-${index}-seam`,
            position: {
              x: seamX - edge / 2 - seamW * 0.1,
              y: top + rowH * 0.18,
              width: edge,
              height: rowH * 0.64,
            },
            content: { shape: 'rect', fill: tones[1], borderRadius: edge / 2 },
          },
          'bar',
          0.25,
        ]);
      parts.push([
        words(
          `pair-${index}-right`,
          right,
          { left: rightLeft, top, width: rightW, height: rowH, middle: true },
          1,
        ),
        'text',
        0.35,
      ]);
    }
    layers.push(...step(parts, index, context));
    top += rowH + rowGap;
  });
  return layers;
}
