/**
 * A slide body that holds more than words: tables and alerts.
 *
 * The slideshow draws both inside the body's rich text. A PowerPoint text box
 * can hold neither, so a body with one is cut at each: a text box for the
 * words above it, the native table or the alert's panel, a text box for the
 * words below, stacked down the body's box in reading order.
 */

import {
  MARKDOWN_ALERT_KINDS,
  MARKDOWN_ALERT_LABELS,
  parseHtmlToNodes,
  type HtmlNode,
  type MarkdownAlertKind,
} from '@bendyline/squisq/markdown';
import { stripIconMarkers } from '@bendyline/squisq/icon-marker';
import {
  ALERT_COLORS_LIGHT,
  ALERT_ICONS,
  placeIconPath,
  type PathLayer,
  type TextLayer,
  type TextParagraph,
  type TextParagraphTable,
} from '@bendyline/squisq/schemas';
import { escapeXml } from '../ooxml/xmlUtils.js';
import { buildLayerShape, parseCssColor, type ParsedColor } from './drawingXml.js';
import { resolveLayerRect, resolvePositionValue, toEmuRect, type LayerRect } from './geometry.js';
import { buildLayerTextShape } from './layerText.js';
import { alertGroupName } from './styles.js';
import { nativeTableFrameXml, tableRowHeights, type NativeTableStyle } from './tables.js';
import { estimateTextHeight, layerParagraphs } from './textFit.js';

/** The player draws a body's table at this fraction of the body's type size. */
const BODY_TABLE_EM = 0.76;
/** …with this space above and below it, in body ems (`margin: .35em 0`). */
const BODY_TABLE_GAP_EM = 0.35;
/** Smallest uniform shrink applied when a body overflows its box. */
const MIN_FIT = 0.55;
/** Room under each text box for Office's taller lines, in body ems. */
const OFFICE_RESERVE_EM = 0.3;

/** The player's alert (react `TextLayer`), in body ems. */
const ALERT_EM = {
  margin: 0.5,
  bar: 0.16,
  padX: 0.8,
  padTop: 0.5,
  padBottom: 0.55,
  icon: 1.05,
  iconGap: 0.4,
  titleLine: 1.3,
};
/** How strongly the alert's colour tints its panel there. */
const ALERT_PANEL_OPACITY = 0.12;

type Piece =
  | { type: 'text'; paragraphs: TextParagraph[] }
  | { type: 'table'; table: TextParagraphTable }
  | { type: 'alert'; kind: MarkdownAlertKind; title: string; body: Piece[] };

/** An alert's run of a body's paragraphs: its title at `start`, its last at `end - 1`. */
interface AlertRun {
  kind: MarkdownAlertKind;
  start: number;
  end: number;
}

const squeeze = (text: string) => stripIconMarkers(text).replace(/\s+/gu, '');

/**
 * Which paragraphs of the body are alerts. The paragraphs are plain text and
 * only the layer's HTML marks an alert, so the two are read as one stream of
 * characters, spaces aside, and an alert is the paragraphs its characters
 * cover. If the streams differ anywhere, the body stays words.
 */
function alertRuns(layer: TextLayer, paragraphs: readonly TextParagraph[]): AlertRun[] {
  const { html } = layer.content;
  if (!html?.includes('data-squisq-alert=')) return [];

  let stream = '';
  const marks: { kind: MarkdownAlertKind; from: number; to: number }[] = [];
  const read = (node: HtmlNode, inAlert: boolean): void => {
    if (node.type === 'htmlText') stream += squeeze(node.value);
    // List markers, icons and spacers, which paragraphs do not hold as text.
    if (node.type !== 'htmlElement' || node.attributes['aria-hidden'] === 'true') return;
    const kind = inAlert
      ? undefined
      : MARKDOWN_ALERT_KINDS.find((name) => name === node.attributes['data-squisq-alert']);
    const from = stream.length;
    for (const child of node.children) read(child, inAlert || kind !== undefined);
    if (kind) marks.push({ kind, from, to: stream.length });
  };
  for (const node of parseHtmlToNodes(html)) read(node, false);

  /** Where each paragraph that has text starts in the stream, and its index. */
  const starts = new Map<number, number>();
  let text = '';
  paragraphs.forEach((paragraph, index) => {
    const own = squeeze(
      paragraph.table
        ? [paragraph.table.header, ...paragraph.table.rows].flat().join('')
        : paragraph.text,
    );
    if (own) starts.set(text.length, index);
    text += own;
  });
  if (text !== stream) return [];
  starts.set(text.length, paragraphs.length);

  return marks.flatMap(({ kind, from, to }) => {
    const start = starts.get(from);
    const end = starts.get(to);
    return start === undefined || end === undefined ? [] : [{ kind, start, end }];
  });
}

/** The body cut at its tables and alerts, blank separator paragraphs trimmed from each run. */
function bodyPieces(paragraphs: readonly TextParagraph[], alerts: readonly AlertRun[]): Piece[] {
  const pieces: Piece[] = [];
  let run: TextParagraph[] = [];
  const blank = (paragraph: TextParagraph) => !paragraph.text.trim() && !paragraph.list;
  const flush = () => {
    while (run.length && blank(run[0]!)) run.shift();
    while (run.length && blank(run[run.length - 1]!)) run.pop();
    if (run.length) pieces.push({ type: 'text', paragraphs: run });
    run = [];
  };
  for (let index = 0; index < paragraphs.length; index++) {
    const paragraph = paragraphs[index]!;
    const alert = alerts.find((candidate) => candidate.start === index);
    if (alert) {
      flush();
      const body = bodyPieces(paragraphs.slice(index + 1, alert.end), []);
      pieces.push({ type: 'alert', kind: alert.kind, title: paragraph.text, body });
      index = alert.end - 1;
    } else if (paragraph.table) {
      flush();
      pieces.push({ type: 'table', table: paragraph.table });
    } else {
      run.push(paragraph);
    }
  }
  flush();
  return pieces;
}

/** Whether a text layer's body holds a table or an alert to draw as itself. */
export function hasBodyBlocks(layer: TextLayer): boolean {
  return (
    (layer.content.paragraphs?.some((paragraph) => paragraph.table) ?? false) ||
    alertRuns(layer, layerParagraphs(layer)).length > 0
  );
}

/** A paragraph's plain line, list marker and indent included (core's projection). */
function plainLine({ text, list }: TextParagraph): string {
  if (!list) return text;
  const marker =
    list.checked !== undefined
      ? list.checked
        ? '☑'
        : '☐'
      : list.ordered
        ? `${list.number ?? 1}.`
        : '•';
  return `${'  '.repeat(list.level)}${marker} ${text}`;
}

export interface BodyBlocksOptions {
  /** Canvas y the body must stop above (the next text below it), if any. */
  textBottom?: number;
  listIndentPx?: number;
  /** The slide's grow scale (see textFit.ts). */
  textScale: number;
  allocShapeId: () => number;
  /** Draws an alert's icon as a native shape. */
  pathShapes: (layer: PathLayer) => string[];
}

type Placed =
  | { type: 'text'; layer: TextLayer; scale: number }
  | { type: 'table'; table: TextParagraphTable; rect: LayerRect; heights: number[] }
  | { type: 'alert'; kind: MarkdownAlertKind; rect: LayerRect; em: number; inside: Placed[] };

/**
 * A body that holds tables or alerts, as shapes stacked down the layer's box
 * in reading order. When the stack would overflow the box, everything shrinks
 * by one factor, as the player's fit would shrink the whole body.
 */
export function bodyBlocksXml(layer: TextLayer, options: BodyBlocksOptions): string[] {
  const paragraphs = layerParagraphs(layer);
  const pieces = bodyPieces(paragraphs, alertRuns(layer, paragraphs));
  const rect = resolveLayerRect(layer.position, 1920, 1);
  const boxHeight =
    layer.position.height != null
      ? resolvePositionValue(layer.position.height, 1080)
      : 1080 - rect.y;
  const bottom = Math.min(1060, options.textBottom ?? 1060, rect.y + boxHeight);
  const available = Math.max(1, bottom - rect.y);
  const base = layer.content.style;
  const color = parseCssColor(base.color, '000000');
  const tint = (alpha: number): ParsedColor => ({ hex: color.hex, alpha });
  const alertColor = (kind: MarkdownAlertKind) =>
    layer.content.alertColors?.[kind] ?? ALERT_COLORS_LIGHT[kind];
  let textCount = 0;
  let tableCount = 0;

  const textAt = (
    paragraphs: TextParagraph[],
    at: { x: number; y: number; width: number },
    scale: number,
    style = base,
  ): { layer: TextLayer; height: number } => {
    const sub: TextLayer = {
      ...layer,
      id: `${layer.id}-text-${textCount++}`,
      content: {
        text: paragraphs.map(plainLine).join('\n'),
        ...(layer.content.html ? { html: layer.content.html } : {}),
        paragraphs,
        style: { ...style, verticalAlign: 'top' },
      },
      position: { ...at, height: 1, anchor: 'top-left' },
    };
    const height = estimateTextHeight(sub, scale, options.listIndentPx);
    return { layer: sub, height };
  };

  const layout = (fit: number, top: number) => {
    textCount = 0;
    const scale = options.textScale * fit;
    const em = base.fontSize * scale;
    const tableSize = em * BODY_TABLE_EM;
    const tableStyle: NativeTableStyle = {
      fontSize: tableSize,
      fontFamily: base.fontFamily,
      color: base.color,
      // The player: borders at 32% of the text colour, the header at 12%,
      // every second body row at 5%.
      headerFill: tint(12000),
      cellFill: null,
      evenRowFill: tint(5000),
      border: tint(32000),
      borderWidth: 1,
      padX: tableSize * 0.45,
      padY: tableSize * 0.28,
      lineHeight: 1.2,
      verticalAnchor: 't',
    };

    const stack = (
      items: readonly Piece[],
      x: number,
      startY: number,
      width: number,
    ): { placed: Placed[]; y: number } => {
      const placed: Placed[] = [];
      let y = startY;
      for (const piece of items) {
        if (piece.type === 'text') {
          const text = textAt(piece.paragraphs, { x, y, width }, scale);
          const height = text.height + em * OFFICE_RESERVE_EM;
          const position = { ...text.layer.position, height };
          placed.push({ type: 'text', layer: { ...text.layer, position }, scale });
          y += height;
        } else if (piece.type === 'table') {
          y += em * BODY_TABLE_GAP_EM;
          const heights = tableRowHeights(piece.table, tableStyle, width);
          const height = heights.reduce((sum, row) => sum + row, 0);
          placed.push({
            type: 'table',
            table: piece.table,
            rect: { x, y, width, height },
            heights,
          });
          y += height + em * BODY_TABLE_GAP_EM;
        } else {
          // A margin above the first block would only push the body down.
          if (placed.length) y += em * ALERT_EM.margin;
          const panelTop = y;
          const left = x + em * (ALERT_EM.bar + ALERT_EM.padX);
          const inner = width - em * (ALERT_EM.bar + ALERT_EM.padX * 2);
          const titleInset = em * (ALERT_EM.icon + ALERT_EM.iconGap);
          y += em * ALERT_EM.padTop;
          const title = textAt(
            [{ text: piece.title }],
            { x: left + titleInset, y, width: inner - titleInset },
            scale,
            {
              ...base,
              color: alertColor(piece.kind),
              fontWeight: 'bold',
              lineHeight: ALERT_EM.titleLine,
            },
          );
          const height = title.height + em * OFFICE_RESERVE_EM;
          const position = { ...title.layer.position, height };
          y += title.height + em * 0.15;
          const body = stack(piece.body, left, y, inner);
          // A text box at the foot already holds room for Office's lines.
          const reserve =
            piece.body[piece.body.length - 1]?.type === 'text' ? OFFICE_RESERVE_EM : 0;
          y = body.y + em * (ALERT_EM.padBottom - reserve);
          placed.push({
            type: 'alert',
            kind: piece.kind,
            rect: { x, y: panelTop, width, height: y - panelTop },
            em,
            inside: [{ type: 'text', layer: { ...title.layer, position }, scale }, ...body.placed],
          });
          y += em * ALERT_EM.margin;
        }
      }
      return { placed, y };
    };

    const { placed, y } = stack(pieces, rect.x, top, rect.width);
    return { placed, used: y - top, tableStyle };
  };

  let fit = 1;
  let result = layout(fit, rect.y);
  if (result.used > available) {
    fit = Math.max(MIN_FIT, available / result.used);
    result = layout(fit, rect.y);
  }
  // A body the slide centers in its box is centered as one stack.
  const spare = available - result.used;
  if (spare > 0 && base.verticalAlign && base.verticalAlign !== 'top') {
    result = layout(fit, rect.y + (base.verticalAlign === 'middle' ? spare / 2 : spare));
  }

  const { tableStyle } = result;
  const shapes = (items: readonly Placed[]): string[] =>
    items.flatMap((item) => {
      if (item.type === 'text') {
        const id = options.allocShapeId();
        return [buildLayerTextShape(item.layer, id, bottom, options.listIndentPx, item.scale)];
      }
      if (item.type === 'table') {
        const name = `${layer.id}-table-${tableCount++}`;
        const id = options.allocShapeId();
        return [nativeTableFrameXml(item.table, tableStyle, item.rect, item.heights, id, name)];
      }
      return alertShapes(item);
    });

  /** The panel, its bar and icon, and the words, as one group; PowerPoint keeps tables out of groups. */
  const alertShapes = ({ kind, rect: panel, em, inside }: Extract<Placed, { type: 'alert' }>) => {
    const color = alertColor(kind);
    const groupId = options.allocShapeId();
    const label = MARKDOWN_ALERT_LABELS[kind];
    const box = (id: string, width: number, fillOpacity: number) =>
      buildLayerShape(
        {
          type: 'shape',
          id,
          content: { shape: 'rect', fill: color, fillOpacity },
          position: { ...panel, width },
        },
        options.allocShapeId(),
      );
    const { shape, mark } = ALERT_ICONS[kind];
    const size = em * ALERT_EM.icon;
    const icon: PathLayer = {
      type: 'path',
      id: `${label} icon`,
      content: {
        d: placeIconPath(
          shape + mark,
          panel.x + em * (ALERT_EM.bar + ALERT_EM.padX),
          panel.y + em * (ALERT_EM.padTop + (ALERT_EM.titleLine - ALERT_EM.icon) / 2),
          size,
        ),
        fill: color,
        stroke: 'none',
      },
      position: { x: 0, y: 0 },
    };
    const { x, y, width, height } = toEmuRect(panel);
    const words = inside.filter((item) => item.type !== 'table');
    const tables = inside.filter((item) => item.type === 'table');
    return [
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${groupId}" name="${escapeXml(alertGroupName(kind))}"/>` +
        `<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>` +
        `<a:off x="${x}" y="${y}"/><a:ext cx="${width}" cy="${height}"/>` +
        `<a:chOff x="${x}" y="${y}"/><a:chExt cx="${width}" cy="${height}"/>` +
        `</a:xfrm></p:grpSpPr>` +
        box(`${label} panel`, panel.width, ALERT_PANEL_OPACITY) +
        box(`${label} bar`, em * ALERT_EM.bar, 1) +
        options.pathShapes(icon).join('') +
        shapes(words).join('') +
        `</p:grpSp>`,
      ...shapes(tables),
    ];
  };

  return shapes(result.placed);
}
