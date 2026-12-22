/**
 * Templates for a body of prose — `insight`, `keyPoint` and `callout`.
 *
 * Most sections are a paragraph or two, often around one table, list or code
 * sample. `insight` sets the prose as a takeaway beside the thing that shows
 * it, `keyPoint` sets the one sentence that matters large above its support,
 * and `callout` gives an alert the whole slide. They share the concept
 * slides' headline, type ramp and motion (`conceptBlocks.ts`).
 *
 * What a body holds is read by `doc/bodyShape.ts`. A body too long for the
 * drawing draws nothing, and the block is shown as content instead.
 */

import type { Layer, PathLayer, TextLayer, TextParagraph } from '../../schemas/Doc.js';
import type {
  CalloutBlockInput,
  InsightBlockInput,
  KeyPointBlockInput,
  TemplateContext,
} from '../../schemas/BlockTemplates.js';
import type { MarkdownBlockNode, MarkdownList } from '../../markdown/types.js';
import {
  markdownAlertKind,
  MARKDOWN_ALERT_LABELS,
  type MarkdownAlertKind,
} from '../../markdown/alerts.js';
import { ALERT_ICONS, alertAccent, placeIconPath } from '../../schemas/alertStyle.js';
import { pickContrastingText, withAlpha } from '../../schemas/colorUtils.js';
import type { ViewportConfig } from '../../schemas/Viewport.js';
import { extractPlainText } from '../../markdown/utils.js';
import { alertText, readAlertBody, readInsight, readKeyPoint } from '../bodyShape.js';
import { featureTableWidthEm, fitFeatureTable } from '../featureTable.js';
import { placeLayersInRect, stripFullViewportBackdrop } from '../richMediaLayout.js';
import { renderInlineHtml, renderMarkdownBlocksHtml } from '../templateInputs.js';
import { getThemeFont, shouldUseShadow, themedFontSize } from '../utils/themeUtils.js';
import { buildChartData, normalizeChartTable } from './chart/parse.js';
import { renderChart, valueLabelsCollide } from './chart/render.js';
import { formatChartDataValue } from './chart/scale.js';
import type { ChartData } from './chart/types.js';
import { estimateProseLineCount, fitProse } from './captionUtils.js';
import {
  accentColor,
  box,
  entrance,
  frame,
  HEADLINE_LINE_HEIGHT,
  textLayer,
  type Entrance,
  type Frame,
} from './conceptBlocks.js';
import { bodyParagraphs, listParagraphs, plainParagraphText } from './contentBlock.js';
import { paintedLineCount } from './featureBlock.js';
import { measurePoints, pointParts, type Point } from './groupBlocks.js';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const BODY_LINE_HEIGHT = 1.4;

const lines = (value: unknown): string =>
  String(value ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');

const escapeHtml = (text: string) =>
  text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');

/** A body's prose as an input states it: one line per paragraph. */
const proseText = (nodes: readonly MarkdownBlockNode[]) =>
  lines(nodes.map((node) => extractPlainText(node).replace(/\s+/gu, ' ')).join('\n'));

/**
 * The markup of `text`, when plain words would lose something: the body's own
 * links and emphasis where the input still says what the body says, and
 * spacing between paragraphs. `undefined` for one plain run of words.
 */
function proseHtml(
  text: string,
  nodes: readonly MarkdownBlockNode[] | undefined,
): string | undefined {
  if (nodes?.length && proseText(nodes) === text) {
    const [only] = nodes;
    const plain =
      nodes.length === 1 &&
      only!.type === 'paragraph' &&
      only!.children.every((child) => child.type === 'text');
    return plain ? undefined : renderMarkdownBlocksHtml(nodes);
  }
  return text.includes('\n')
    ? text
        .split('\n')
        .map((line) => `<p>${escapeHtml(line)}</p>`)
        .join('')
    : undefined;
}

/** `layer` drawing `html` where there is some. */
function withHtml(layer: TextLayer, html: string | undefined): TextLayer {
  return html ? { ...layer, content: { ...layer.content, html } } : layer;
}

/** The block has a body to show when the drawing cannot hold it. */
const hasBody = (context: TemplateContext) => !!context.block?.contents?.length;

// ---- insight: a table as a chart -----------------------------------------

/** A table whose columns are comparable numbers, and how it is best drawn. */
export interface ChartReading {
  kind: 'bar' | 'column' | 'line';
  data: ChartData;
  unit?: string;
}

const MAX_CHART_ROWS = 8;
const MAX_CHART_SERIES = 3;
/** Past this ratio the small values are slivers and a table reads better. */
const MAX_CHART_SPREAD = 60;
/** Rows named like this run in time, so they plot from left to right. */
const PERIOD =
  /^(?:(?:1[89]|20)\d{2}s?|(?:FY|Q[1-4]|H[12])\s?-?\s?\d{0,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?(?:\s+\d{2,4})?|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*|(?:day|week|month|year|quarter|sprint|phase|v)\s?\d+(?:\.\d+)*)$/iu;
/** Columns of names written in digits, never quantities. */
const NAMES_IN_DIGITS = /^(?:#|no\.?|id|rank|year|port|zip|code|line|version|step)$/iu;

/** What stands before and after the number in a cell: `$`, `%`, ` ms`. */
function affixes(cell: string): { before: string; after: string } | null {
  const match = cell.trim().match(/^([+-]?)([^\d\s.,+-]*)\s?[+-]?\d[\d,]*(?:\.\d+)?\s?(\S{0,5})$/u);
  return match ? { before: match[2]!, after: match[3]! } : null;
}

const digits = (text: string) => text.replace(/[^\d.-]/gu, '').replace(/\.0+$|(\.\d*?)0+$/u, '$1');

/**
 * Read a table as a chart, or `null` when it is better shown as a table:
 * words among the values, columns in different units, values too far apart to
 * see, or a number the chart would have to round. A chart prints every value
 * on its mark, so nothing the table says is lost.
 */
export function readTableChart(table: { headers?: unknown; rows?: unknown }): ChartReading | null {
  const { headers, rows } = normalizeChartTable(table);
  if (rows.length < 2 || rows.length > MAX_CHART_ROWS) return null;
  if (headers.length < 2 || headers.length > MAX_CHART_SERIES + 1) return null;
  if (headers.slice(1).some((header) => NAMES_IN_DIGITS.test(header.trim()))) return null;
  const data = buildChartData({ headers, rows });
  if (!data || data.series.length !== headers.length - 1) return null;
  if (data.labels.some((label) => !label)) return null;
  const cells = rows.flatMap((row) => headers.slice(1).map((_, i) => (row[i + 1] ?? '').trim()));
  const read = cells.map(affixes);
  const [first] = read;
  if (!first || read.some((a) => a?.before !== first.before || a.after !== first.after))
    return null;
  const unit = first.before || first.after;
  if (first.before && first.after) return null;
  const values = data.series.flatMap((series) => series.values);
  if (values.some((value) => value === null)) return null;
  const exact = values.every((value, index) => {
    const row = index % rows.length;
    const column = Math.floor(index / rows.length) + 1;
    return digits(formatChartDataValue(value!, unit)) === digits(rows[row]![column] ?? '');
  });
  if (!exact) return null;
  const sizes = values.map((value) => Math.abs(value!)).filter((value) => value > 0);
  if (!sizes.length || Math.max(...sizes) / Math.min(...sizes) > MAX_CHART_SPREAD) return null;
  // Four-digit values with no unit beside them that all look like years are dates.
  if (!unit && values.every((value) => value! >= 1800 && value! <= 2100 && value! % 1 === 0))
    return null;
  const periods = data.labels.every((label) => PERIOD.test(label));
  const short = data.labels.every((label) => label.length <= 10);
  const kind = periods
    ? rows.length >= 5 && data.series.length === 1
      ? 'line'
      : 'column'
    : short && rows.length <= 5
      ? 'column'
      : 'bar';
  return { kind, data, ...(unit ? { unit } : {}) };
}

/** What the marks measure: "Render time by format". A legend names several series itself. */
function chartCaption({ data }: ChartReading): string {
  const by = data.labelHeader.trim();
  // An acronym or a name keeps its capitals.
  const lower = /^[A-Z][a-z]+(?:\s[a-z]+)*$/u.test(by) ? by[0]!.toLowerCase() + by.slice(1) : by;
  if (data.series.length > 1) return '';
  return [data.series[0]!.name, by ? `by ${lower}` : ''].filter(Boolean).join(' ');
}

// ---- insight: evidence ---------------------------------------------------

/** Evidence measured for a width: how tall it stands, and its layers once placed. */
interface Evidence {
  height: number;
  draw(at: { x: number; y: number }): Layer[];
}

/** When the evidence starts to arrive: just after the takeaway. */
const EVIDENCE_AT = 0.7;

const enter = (layer: Layer, context: TemplateContext, kind: Entrance, at: number): Layer => ({
  ...layer,
  animation: entrance(context, kind, at),
});

function panelLayer(id: string, rect: Rect, context: TemplateContext): Layer {
  const { text } = context.theme.colors;
  return enter(
    {
      type: 'shape',
      id,
      position: { ...rect },
      content: {
        shape: 'rect',
        fill: withAlpha(text, 0.055),
        stroke: withAlpha(text, 0.12),
        strokeWidth: 2,
        borderRadius: Math.round(Math.min(rect.width, rect.height) * 0.035),
      },
    },
    context,
    'surface',
    EVIDENCE_AT,
  );
}

const CAPTION_BASE = 28;
/** Between the caption and the plot, so it never reads as the top axis value. */
const CAPTION_GAP_EM = 1.1;

function chartEvidence(
  input: InsightBlockInput,
  reading: ChartReading,
  width: number,
  maxHeight: number,
  context: TemplateContext,
  forced: boolean,
): Evidence | null {
  const caption = chartCaption(reading);
  const size = themedFontSize(CAPTION_BASE, context, false);
  const captionH = caption ? estimateProseLineCount(caption, size, width) * size * 1.3 : 0;
  const captionGap = caption ? size * CAPTION_GAP_EM : 0;
  const height = Math.min(maxHeight, width * 0.82 + captionH + captionGap);
  // The chart is drawn at the slide's own type size in a frame the shape of
  // its panel. Its margins are the slide's; here they would be a second set.
  const margin = 0.06;
  const local: ViewportConfig = {
    width: width / (1 - margin * 2),
    height: (height - captionH - captionGap) / (1 - margin * 2),
    name: 'insight-evidence',
  };
  const { colorScheme, headers, rows } = input;
  const layers = renderChart(
    reading.kind,
    {
      headers,
      rows,
      showValues: true,
      ...(reading.unit ? { unit: reading.unit } : {}),
      ...(colorScheme ? { colorScheme } : {}),
    },
    { ...context, viewport: local },
  );
  // Values printed over each other cannot be read: the table says them.
  if (!forced && valueLabelsCollide(layers)) return null;
  return {
    height,
    draw: ({ x, y }) => {
      const top = y + captionH + captionGap;
      const rect: Rect = {
        x: x - local.width * margin,
        y: top - local.height * margin,
        width: local.width,
        height: local.height,
      };
      return [
        ...(caption
          ? [
              enter(
                textLayer('evidence-caption', caption, box(x, y, width, captionH + size * 0.3), {
                  fontSize: size,
                  fontFamily: getThemeFont(context, 'body'),
                  fontWeight: 'bold',
                  color: withAlpha(context.theme.colors.text, 0.8),
                  lineHeight: 1.3,
                }),
                context,
                'text',
                EVIDENCE_AT,
              ),
            ]
          : []),
        ...placeLayersInRect(stripFullViewportBackdrop(layers, local), local, rect, 'evidence'),
      ];
    },
  };
}

const TABLE_BASE = 36;
const TABLE_MIN = 17;

function tableEvidence(
  input: InsightBlockInput,
  width: number,
  maxHeight: number,
  context: TemplateContext,
): Evidence | null {
  const table = normalizeChartTable(input);
  if (!table.headers.length && !table.rows.length) return null;
  const { theme } = context;
  const base = themedFontSize(TABLE_BASE, context, false);
  const minimum = Math.min(base, themedFontSize(TABLE_MIN, context, false));
  const fit = fitFeatureTable(table, { width, height: maxHeight }, base, minimum);
  // Cells on one line read better than slightly larger ones that wrap.
  const unwrapped = Math.floor(width / featureTableWidthEm(table));
  if (unwrapped < fit.fontSize && unwrapped >= Math.max(minimum, fit.fontSize * 0.75))
    fit.fontSize = unwrapped;
  // At the floor the fit only says "as much as the box holds": some of it is cut.
  if (fit.fontSize <= minimum && fit.height >= maxHeight) return null;
  const accent = accentColor(input, context);
  const wrap = featureTableWidthEm(table) * fit.fontSize > width;
  // An unwrapped table is framed at its box, so the box is exactly its rows:
  // 2.4em each, the rules between them, the header's 2px rule and the frame.
  const rowCount = table.rows.length + (table.headers.length ? 1 : 0);
  const rowsHeight =
    rowCount * fit.fontSize * 2.4 +
    (table.headers.length ? 2 : 0) +
    Math.max(0, table.rows.length - 1) +
    3;
  const height = wrap ? fit.height : Math.min(maxHeight, rowsHeight);
  return {
    height,
    draw: ({ x, y }) => [
      enter(
        {
          type: 'table',
          id: 'evidence-table',
          position: { x, y, width, height },
          content: {
            headers: table.headers,
            rows: table.rows,
            maxVisibleRows: table.rows.length,
            align: input.align,
            ...(wrap ? { wrap: true } : {}),
            style: {
              headerBackground: accent,
              headerColor: pickContrastingText(accent),
              cellBackground: withAlpha(theme.colors.text, 0.04),
              cellColor: theme.colors.text,
              borderColor: withAlpha(theme.colors.text, 0.15),
              fontSize: fit.fontSize,
              fontFamily: getThemeFont(context, 'body'),
              headerFontFamily: getThemeFont(context, 'title'),
              borderRadius: 8,
            },
          },
        },
        context,
        'surface',
        EVIDENCE_AT,
      ),
    ],
  };
}

const LIST_BASE = 36;
const LIST_MIN = 21;

/** The items as single points, or `null` when they hold more than a line of words each. */
function flatPoints(list: MarkdownList | undefined, items: readonly string[]): Point[] | null {
  if (!list) return items.map((text) => ({ text }));
  const points = list.children.map((item): Point | null => {
    const [only] = item.children;
    if (typeof item.checked === 'boolean') return null;
    if (item.children.length !== 1 || only?.type !== 'paragraph') return null;
    const plain = only.children.every((child) => child.type === 'text');
    const text = extractPlainText(only).replace(/\s+/gu, ' ').trim();
    return { text, ...(plain ? {} : { html: renderInlineHtml(only.children) }) };
  });
  return points.every(Boolean) ? (points as Point[]) : null;
}

function listEvidence(
  input: InsightBlockInput,
  list: MarkdownList | undefined,
  width: number,
  maxHeight: number,
  context: TemplateContext,
): Evidence | null {
  const items = (Array.isArray(input.items) ? input.items : [])
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);
  if (!items.length) return null;
  const pad = Math.round(Math.min(44, width * 0.06));
  const inner = width - pad * 2;
  const base = themedFontSize(LIST_BASE, context, false);
  const floor = Math.min(base, themedFontSize(LIST_MIN, context, false));
  const accent = accentColor(input, context);
  const points = flatPoints(list, items);
  const marker = input.ordered ? ('number' as const) : ('bullet' as const);
  const paragraphs: TextParagraph[] = points || !list ? [] : listParagraphs(list);
  const text = paragraphs.map(plainParagraphText).join('\n');
  const heightAt = (size: number) =>
    points
      ? measurePoints(points, marker, size, inner, getThemeFont(context, 'body'))
      : (estimateProseLineCount(text, size, inner - size * 1.2) + 0.5) * size * BODY_LINE_HEIGHT;
  let size = base;
  while (size > floor && heightAt(size) + pad * 2 > maxHeight) size -= 1;
  const own = heightAt(size);
  if (own + pad * 2 > maxHeight) return null;
  const height = own + pad * 2;
  return {
    height,
    draw: ({ x, y }) => [
      panelLayer('evidence-panel', { x, y, width, height }, context),
      ...(points
        ? pointParts(
            'evidence-item',
            points,
            marker,
            size,
            {
              left: x + pad,
              top: y + pad,
              width: inner,
              delay: EVIDENCE_AT + 0.15,
              markerColor: accent,
            },
            context,
          ).map(([layer, kind, at]) => enter(layer, context, kind, at))
        : [
            enter(
              {
                type: 'text',
                id: 'evidence-list',
                position: { x: x + pad, y: y + pad, width: inner, height: own + size * 0.4 },
                content: {
                  text,
                  html: renderMarkdownBlocksHtml([list!]),
                  paragraphs,
                  style: {
                    fontSize: size,
                    fontFamily: getThemeFont(context, 'body'),
                    color: context.theme.colors.text,
                    textAlign: 'left',
                    lineHeight: BODY_LINE_HEIGHT,
                  },
                },
              },
              context,
              'text',
              EVIDENCE_AT + 0.15,
            ),
          ]),
    ],
  };
}

const CODE_BASE = 36;
const CODE_MIN = 15;
const CODE_LINE_HEIGHT = 1.5;
/** Advance of a monospace character, in em; the widest of the themes' faces. */
const MONO_EM = 0.61;

function codeEvidence(
  input: InsightBlockInput,
  width: number,
  maxHeight: number,
  context: TemplateContext,
): Evidence | null {
  const code = String(input.code ?? '')
    .replace(/\t/gu, '  ')
    .replace(/\n+$/u, '');
  if (!code.trim()) return null;
  const { theme } = context;
  const rows = code.split('\n');
  const pad = Math.round(Math.min(40, width * 0.05));
  const longest = Math.max(...rows.map((row) => row.length));
  const base = themedFontSize(CODE_BASE, context, false);
  const size = Math.floor(
    Math.min(
      base,
      (width - pad * 2) / (longest * MONO_EM),
      (maxHeight - pad * 2) / (rows.length * CODE_LINE_HEIGHT),
    ),
  );
  if (size < Math.min(base, themedFontSize(CODE_MIN, context, false))) return null;
  const own = rows.length * size * CODE_LINE_HEIGHT;
  const height = own + pad * 2;
  return {
    height,
    draw: ({ x, y }) => [
      panelLayer('evidence-panel', { x, y, width, height }, context),
      enter(
        {
          type: 'text',
          id: 'evidence-code',
          position: { x: x + pad, y: y + pad, width: width - pad * 2, height: own + size * 0.5 },
          content: {
            text: code,
            // Rich text keeps runs of spaces, which plain text closes up.
            html: escapeHtml(code),
            style: {
              fontSize: size,
              fontFamily: getThemeFont(context, 'mono'),
              color: theme.colors.text,
              textAlign: 'left',
              lineHeight: CODE_LINE_HEIGHT,
              keepSize: true,
            },
          },
        },
        context,
        'text',
        EVIDENCE_AT + 0.15,
      ),
    ],
  };
}

const QUOTE_BASE = 42;
const QUOTE_MIN = 26;

function quoteEvidence(
  input: InsightBlockInput,
  width: number,
  maxHeight: number,
  context: TemplateContext,
): Evidence | null {
  const quote = String(input.quote ?? '').trim();
  if (!quote) return null;
  const { theme } = context;
  const said = String(input.attribution ?? '').trim();
  const pad = Math.round(Math.min(52, width * 0.07));
  const inner = width - pad * 2;
  const base = themedFontSize(QUOTE_BASE, context, false);
  const markSize = Math.round(base * 2.2);
  const markH = markSize * 0.5;
  const bySize = themedFontSize(26, context, false);
  const byH = said ? bySize * 2.2 : 0;
  const fit = fitProse({
    text: quote,
    baseFontSize: base,
    minFontSize: Math.min(base, themedFontSize(QUOTE_MIN, context, false)),
    maxWidthPx: inner,
    maxHeightPx: maxHeight - pad * 2 - markH - byH,
    lineHeight: BODY_LINE_HEIGHT,
  });
  if (fit.maxLines) return null;
  const height = pad * 2 + markH + fit.heightPx + byH;
  const accent = accentColor(input, context);
  return {
    height,
    draw: ({ x, y }) => [
      panelLayer('evidence-panel', { x, y, width, height }, context),
      enter(
        textLayer('evidence-mark', '“', box(x + pad, y + pad * 0.7, markSize, markSize), {
          fontSize: markSize,
          fontFamily: getThemeFont(context, 'title'),
          fontWeight: 'bold',
          color: accent,
          lineHeight: 1,
        }),
        context,
        'pop',
        EVIDENCE_AT + 0.1,
      ),
      enter(
        textLayer(
          'evidence-quote',
          quote,
          box(x + pad, y + pad + markH, inner, fit.heightPx + fit.fontSize * 0.4),
          {
            fontSize: fit.fontSize,
            fontFamily: getThemeFont(context, 'body'),
            fontStyle: 'italic',
            color: theme.colors.text,
            lineHeight: BODY_LINE_HEIGHT,
          },
        ),
        context,
        'text',
        EVIDENCE_AT + 0.2,
      ),
      ...(said
        ? [
            enter(
              textLayer(
                'evidence-attribution',
                `— ${said}`,
                box(x + pad, y + pad + markH + fit.heightPx + bySize * 0.7, inner, bySize * 1.5),
                {
                  fontSize: bySize,
                  fontFamily: getThemeFont(context, 'body'),
                  color: withAlpha(theme.colors.text, 0.75),
                  lineHeight: 1.3,
                },
              ),
              context,
              'text',
              EVIDENCE_AT + 0.35,
            ),
          ]
        : []),
    ],
  };
}

/** The share of the slide's width each kind of evidence takes beside the takeaway. */
const EVIDENCE_SHARE = { table: 0.56, list: 0.52, code: 0.6, quote: 0.52 } as const;

function measureEvidence(
  input: InsightBlockInput,
  width: number,
  maxHeight: number,
  context: TemplateContext,
): Evidence | null {
  switch (input.evidence) {
    case 'table': {
      if (input.chart !== 'none') {
        const reading = readTableChart(input);
        const forced = input.chart && input.chart !== 'auto' ? input.chart : undefined;
        const data = reading?.data ?? (forced ? buildChartData(normalizeChartTable(input)) : null);
        const chart =
          data &&
          chartEvidence(
            input,
            { ...reading, data, kind: forced ?? reading!.kind },
            width,
            maxHeight,
            context,
            !!forced,
          );
        if (chart) return chart;
      }
      return tableEvidence(input, width, maxHeight, context);
    }
    case 'list': {
      const body = readInsight(context.block?.contents, { limit: false })?.evidence;
      return listEvidence(
        input,
        body?.type === 'list' ? body : undefined,
        width,
        maxHeight,
        context,
      );
    }
    case 'code':
      return codeEvidence(input, width, maxHeight, context);
    case 'quote':
      return quoteEvidence(input, width, maxHeight, context);
    default:
      return null;
  }
}

// ---- insight -------------------------------------------------------------

const TAKEAWAY_MIN = 24;

/** A few words set large; a paragraph sets at reading size. */
const takeawayBase = (length: number) => (length <= 90 ? 46 : length <= 180 ? 40 : 34);

interface Prose {
  height: number;
  draw(at: { x: number; y: number }): Layer[];
}

/** The takeaway (and any prose that follows the evidence) beside an accent bar. */
function measureTakeaway(
  input: InsightBlockInput,
  width: number,
  maxHeight: number,
  accent: string,
  context: TemplateContext,
): Prose | null {
  const { theme, viewport } = context;
  const body = readInsight(context.block?.contents, { limit: false });
  const text = lines(input.takeaway);
  const after = lines(input.after);
  if (!text && !after) return { height: 0, draw: () => [] };
  const barW = Math.max(5, Math.round(viewport.width * 0.004));
  const indent = barW + Math.round(Math.max(viewport.width, viewport.height) * 0.016);
  const inner = width - indent;
  const base = themedFontSize(takeawayBase(text.length + after.length), context, false);
  const floor = Math.min(base, themedFontSize(TAKEAWAY_MIN, context, false));
  // Paragraphs stand apart: each break costs a little more than its line.
  const breaks = (value: string) => value.split('\n').length - 1;
  const measure = (size: number) => {
    const main = text
      ? (estimateProseLineCount(text, size, inner) + breaks(text) * 0.4) * size * BODY_LINE_HEIGHT
      : 0;
    const small = Math.max(floor, Math.round(size * 0.82));
    const rest = after
      ? (estimateProseLineCount(after, small, inner) + breaks(after) * 0.4) *
        small *
        BODY_LINE_HEIGHT
      : 0;
    return { size, small, main, rest, height: main + (rest && main ? size * 0.8 : 0) + rest };
  };
  let fit = measure(base);
  while (fit.size > floor && fit.height > maxHeight) fit = measure(Math.max(floor, fit.size - 2));
  if (fit.height > maxHeight) return null;
  const prose = (
    id: string,
    value: string,
    nodes: readonly MarkdownBlockNode[] | undefined,
    size: number,
    at: Rect,
    delay: number,
  ): Layer =>
    enter(
      withHtml(
        textLayer(id, value, box(at.x, at.y, at.width, at.height + size * 0.4), {
          fontSize: size,
          fontFamily: getThemeFont(context, 'body'),
          color: theme.colors.text,
          lineHeight: BODY_LINE_HEIGHT,
          shadow: shouldUseShadow(context),
        }),
        proseHtml(value, nodes),
      ),
      context,
      'text',
      delay,
    );
  return {
    height: fit.height,
    draw: ({ x, y }) => [
      enter(
        {
          type: 'shape',
          id: 'takeaway-bar',
          position: {
            x,
            y: y + fit.size * 0.15,
            width: barW,
            height: fit.height - fit.size * 0.25,
          },
          content: { shape: 'rect', fill: accent, borderRadius: barW / 2 },
        },
        context,
        'bar',
        0.3,
      ),
      ...(text
        ? [
            prose(
              'takeaway',
              text,
              body?.takeaway,
              fit.size,
              { x: x + indent, y, width: inner, height: fit.main },
              0.4,
            ),
          ]
        : []),
      ...(after
        ? [
            prose(
              'takeaway-after',
              after,
              body?.after,
              fit.small,
              { x: x + indent, y: y + fit.height - fit.rest, width: inner, height: fit.rest },
              1.1,
            ),
          ]
        : []),
    ],
  };
}

/**
 * A takeaway in prose beside the table, list, code or quotation that shows
 * it; stacked in portrait. A table of comparable numbers draws as a chart
 * with every value on its mark.
 */
export function insightBlock(input: InsightBlockInput, context: TemplateContext): Layer[] {
  const area = frame(input, context);
  const { viewport } = context;
  const W = area.right - area.left;
  const H = area.bottom - area.top;
  const nothing = () => (hasBody(context) ? [] : area.layers);
  if (area.portrait || viewport.width / viewport.height < 1.15) {
    const gap = H * 0.05;
    const prose = measureTakeaway(input, W, H * 0.42, area.accent, context);
    const evidence = prose && measureEvidence(input, W, H - prose.height - gap, context);
    if (!evidence) return nothing();
    const top = area.top + Math.max(0, (H - prose.height - gap - evidence.height) * 0.3);
    return [
      ...area.layers,
      ...prose.draw({ x: area.left, y: top }),
      ...evidence.draw({ x: area.left, y: top + prose.height + gap }),
    ];
  }
  const gap = Math.round(viewport.width * 0.035);
  const share = EVIDENCE_SHARE[input.evidence] ?? 0.55;
  const evidenceW = (W - gap) * share;
  const proseW = W - gap - evidenceW;
  const evidence = measureEvidence(input, evidenceW, H, context);
  const prose = measureTakeaway(input, proseW, H, area.accent, context);
  if (!evidence || !prose) return nothing();
  const tallest = Math.max(evidence.height, prose.height);
  // The two share a middle, a little above the room's own.
  const middle = area.top + (H - tallest) * 0.32 + tallest / 2;
  const left = input.side === 'left';
  return [
    ...area.layers,
    ...prose.draw({
      x: left ? area.left + evidenceW + gap : area.left,
      y: middle - prose.height / 2,
    }),
    ...evidence.draw({
      x: left ? area.left : area.left + proseW + gap,
      y: middle - evidence.height / 2,
    }),
  ];
}

// ---- keyPoint ------------------------------------------------------------

const POINT_BASE = 82;
const POINT_MIN = 44;
const SUPPORT_BASE = 36;
const SUPPORT_MIN = 22;
const EYEBROW_BASE = 32;
const SUPPORT_LINE_HEIGHT = 1.45;

/**
 * The sentence a section makes, set large in the headline's face, over the
 * rest of its words. The section's heading stands above it as a small label,
 * so the point is the largest thing on the slide.
 */
export function keyPointBlock(input: KeyPointBlockInput, context: TemplateContext): Layer[] {
  const point = String(input.point ?? '').trim();
  const support = lines(input.support);
  if (!point) return hasBody(context) ? [] : frame(input, context).layers;
  const { theme, viewport } = context;
  const area: Frame = frame({ colorScheme: input.colorScheme }, context);
  const layers = [...area.layers];
  const W = area.right - area.left;
  const title = (input.title ?? '').trim();
  let top = viewport.height * (area.portrait ? 0.08 : 0.11);
  if (title && title !== point) {
    const base = themedFontSize(EYEBROW_BASE, context, false);
    const fit = fitProse({
      text: title,
      baseFontSize: base,
      minFontSize: base * 0.8,
      maxWidthPx: W,
      maxHeightPx: base * 1.3 * 2,
      lineHeight: 1.3,
    });
    layers.push(
      enter(
        textLayer('title', title, box(area.left, top, W, fit.heightPx + fit.fontSize * 0.3), {
          fontSize: fit.fontSize,
          fontFamily: getThemeFont(context, 'title'),
          fontWeight: 'bold',
          color: withAlpha(theme.colors.text, 0.75),
          lineHeight: 1.3,
          ...(fit.maxLines ? { maxLines: fit.maxLines } : {}),
        }),
        context,
        'text',
        0,
      ),
    );
    top += fit.heightPx + viewport.height * 0.03;
  }
  const H = area.bottom - top;
  const supportW = W * (area.portrait ? 1 : 0.82);
  const supportBase = themedFontSize(SUPPORT_BASE, context, false);
  const supportMin = Math.min(supportBase, themedFontSize(SUPPORT_MIN, context, false));
  const breaks = support ? support.split('\n').length - 1 : 0;
  const supportAt = (size: number) =>
    support
      ? (estimateProseLineCount(support, size, supportW) + breaks * 0.4) *
        size *
        SUPPORT_LINE_HEIGHT
      : 0;
  const base = themedFontSize(POINT_BASE, context, true);
  const floor = Math.min(base, themedFontSize(POINT_MIN, context, true));
  const ruleH = Math.max(5, Math.round(viewport.height * 0.008));
  const gapFor = (size: number) => (support ? size * 0.55 : 0);
  const pointAt = (size: number) =>
    estimateProseLineCount(point, size, W * (area.portrait ? 1 : 0.94)) *
    size *
    HEADLINE_LINE_HEIGHT;
  let size = base;
  let small = supportBase;
  const total = () =>
    ruleH + size * 0.5 + pointAt(size) + gapFor(size) + supportAt(small) + small * 0.3;
  // The support gives way first, then the point.
  while (total() > H && (size > floor || small > supportMin)) {
    if (small > supportMin && small > size * 0.42) small -= 1;
    else if (size > floor) size -= 2;
    else small -= 1;
  }
  if (total() > H && hasBody(context)) return [];
  let y = top + Math.max(0, (H - total()) * 0.3);
  const body = readKeyPoint(context.block?.contents);
  layers.push(
    enter(
      {
        type: 'shape',
        id: 'point-rule',
        position: { x: area.left, y, width: W * 0.07, height: ruleH },
        content: { shape: 'rect', fill: area.accent, borderRadius: ruleH / 2 },
      },
      context,
      'rule',
      0.2,
    ),
  );
  y += ruleH + size * 0.5;
  const pointH = pointAt(size);
  layers.push(
    enter(
      textLayer(
        'point',
        point,
        box(area.left, y, W * (area.portrait ? 1 : 0.94), pointH + size * 0.3),
        {
          fontSize: size,
          fontFamily: getThemeFont(context, 'title'),
          fontWeight: 'bold',
          color: theme.colors.text,
          lineHeight: HEADLINE_LINE_HEIGHT,
          shadow: shouldUseShadow(context),
        },
      ),
      context,
      'words',
      0.35,
    ),
  );
  y += pointH + gapFor(size);
  if (support)
    layers.push(
      enter(
        withHtml(
          textLayer(
            'support',
            support,
            box(area.left, y, supportW, supportAt(small) + small * 0.4),
            {
              fontSize: small,
              fontFamily: getThemeFont(context, 'body'),
              color: withAlpha(theme.colors.text, 0.85),
              lineHeight: SUPPORT_LINE_HEIGHT,
            },
          ),
          proseHtml(support, body?.point === point ? body.supportMarkdown : undefined),
        ),
        context,
        'text',
        0.9,
      ),
    );
  return layers;
}

// ---- callout -------------------------------------------------------------

const CALLOUT_BASE = 46;
const CALLOUT_MIN = 24;
const CALLOUT_LABEL_BASE = 48;

/** An alert's icon at (`x`, `y`): its shape in `tone`, its mark cut in `ground`. */
export function alertIconLayers(
  id: string,
  kind: MarkdownAlertKind,
  at: { x: number; y: number; size: number },
  tone: string,
  ground: string,
): PathLayer[] {
  const icon = ALERT_ICONS[kind];
  const path = (suffix: string, d: string, fill: string): PathLayer => ({
    type: 'path',
    id: `${id}${suffix}`,
    position: { x: 0, y: 0, width: '100%', height: '100%' },
    content: { d: placeIconPath(d, at.x, at.y, at.size), stroke: 'none', strokeWidth: 0, fill },
  });
  return [path('', icon.shape, tone), ...(icon.mark ? [path('-mark', icon.mark, ground)] : [])];
}

/**
 * An alert given the whole slide: its icon and name in the theme's own colour
 * for that kind (blue note, green tip, red caution…), and its words large.
 */
export function calloutBlock(input: CalloutBlockInput, context: TemplateContext): Layer[] {
  const kind = markdownAlertKind(input.kind) ?? 'note';
  const text = String(input.text ?? '').trim();
  const area = frame({ title: input.title }, context);
  if (!text) return hasBody(context) ? [] : area.layers;
  const { theme, viewport } = context;
  const tone = alertAccent(theme, kind);
  const label = (input.label ?? '').trim() || MARKDOWN_ALERT_LABELS[kind];
  const W = area.right - area.left;
  const H = area.bottom - area.top;
  const stacked = area.portrait;
  const pad = Math.round(Math.min(64, Math.max(28, W * 0.04)));
  const barW = Math.max(8, Math.round(viewport.width * 0.007));
  const iconSize = Math.round(Math.min(viewport.width, viewport.height) * 0.13);
  const textX = area.left + barW + pad + (stacked ? 0 : iconSize + pad);
  const textW = area.right - pad - textX;
  const labelSize = themedFontSize(CALLOUT_LABEL_BASE, context, true);
  const labelH = estimateProseLineCount(label, labelSize, textW) * labelSize * 1.25;
  const labelGap = labelSize * 0.35;

  // The alert's own markup, while the input still says what the alert says.
  const alert = readAlertBody(context.block?.contents);
  const same = !!alert && alertText(alert) === text;
  const nodes = same ? alert.children : undefined;
  const paragraphs = nodes ? bodyParagraphs(nodes) : [];
  const drawn = nodes ? paragraphs.map(plainParagraphText).join('\n') : text;
  const html = !nodes
    ? proseHtml(text, undefined)
    : nodes.length === 1 && nodes[0]!.type === 'paragraph'
      ? proseHtml(proseText(nodes), nodes)
      : renderMarkdownBlocksHtml(nodes);
  const chrome = pad * 2 + labelH + labelGap + (stacked ? iconSize + pad * 0.6 : 0);
  const base = themedFontSize(CALLOUT_BASE, context, false);
  const fit = fitProse({
    text: drawn,
    baseFontSize: text.length > 220 ? base * 0.84 : base,
    minFontSize: Math.min(base, themedFontSize(CALLOUT_MIN, context, false)),
    maxWidthPx: textW,
    maxHeightPx: H - chrome,
    lineHeight: BODY_LINE_HEIGHT,
  });
  if (fit.maxLines && hasBody(context)) return [];
  // The blank line between two blocks is counted as a full line but drawn as
  // the 0.7em space the renderer leaves around a paragraph or a list.
  const blanks = paragraphs.filter((paragraph) => !paragraph.text && !paragraph.table).length;
  // Its words are wrapped by the browser, so count the lines it will draw.
  const lineCount = Math.min(
    fit.lines,
    paintedLineCount(drawn, fit.fontSize, textW, getThemeFont(context, 'body')),
  );
  const textH = (lineCount * BODY_LINE_HEIGHT - blanks * (BODY_LINE_HEIGHT - 0.7)) * fit.fontSize;
  const contentH = labelH + labelGap + textH;
  const height = Math.min(H, Math.max(chrome + textH, pad * 2 + iconSize));
  const top = area.top + Math.max(0, (H - height) * 0.32);
  const textTop = stacked ? top + pad + iconSize + pad * 0.6 : top + (height - contentH) / 2;
  const iconY = stacked ? top + pad : textTop + labelH / 2 - labelSize * 0.62;
  const layers: Layer[] = [
    ...area.layers,
    enter(
      {
        type: 'shape',
        id: 'callout-panel',
        position: { x: area.left, y: top, width: W, height },
        content: {
          shape: 'rect',
          fill: withAlpha(tone, 0.12),
          borderRadius: Math.round(Math.min(W, height) * 0.035),
        },
      },
      context,
      'surface',
      0.2,
    ),
    enter(
      {
        type: 'shape',
        id: 'callout-bar',
        position: { x: area.left, y: top, width: barW, height },
        content: { shape: 'rect', fill: tone, borderRadius: barW / 2 },
      },
      context,
      'bar',
      0.3,
    ),
    ...alertIconLayers(
      'callout-icon',
      kind,
      { x: area.left + barW + pad, y: iconY, size: iconSize },
      tone,
      theme.colors.background,
    ).map((layer) => enter(layer, context, 'pop', 0.45)),
    enter(
      textLayer('callout-label', label, box(textX, textTop, textW, labelH + labelSize * 0.3), {
        fontSize: labelSize,
        fontFamily: getThemeFont(context, 'title'),
        fontWeight: 'bold',
        color: tone,
        lineHeight: 1.25,
      }),
      context,
      'text',
      0.5,
    ),
  ];
  const words = withHtml(
    textLayer(
      'callout-text',
      drawn,
      box(textX, textTop + labelH + labelGap, textW, fit.heightPx + fit.fontSize * 0.4),
      {
        fontSize: fit.fontSize,
        fontFamily: getThemeFont(context, 'body'),
        color: theme.colors.text,
        lineHeight: BODY_LINE_HEIGHT,
        ...(fit.maxLines ? { maxLines: fit.maxLines } : {}),
      },
    ),
    html,
  );
  const structured = paragraphs.some((paragraph) => paragraph.list || paragraph.table);
  layers.push(
    enter(
      structured ? { ...words, content: { ...words.content, paragraphs } } : words,
      context,
      'text',
      0.65,
    ),
  );
  return layers;
}
