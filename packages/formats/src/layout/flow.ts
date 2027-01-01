/**
 * Blocks as boxes: everything a document prints, in order, cut into the
 * smallest pieces that a page break never divides. Nothing here knows about
 * pages; `paginate.ts` puts the boxes on them.
 */

import {
  blockListNumbering,
  columnsOf,
  formatPaperNumber,
  isPaperContainer,
  isPaperLeaf,
  listLevelNumber,
  readColumnsBox,
  withoutNotesAndLinks,
  type PaperHeading,
  type PaperLevelNumber,
  type PaperListNumbering,
  type PaperSourceGroup,
  type PaperStyle,
  type PaperStyleSheet,
} from '@bendyline/squisq/doc';
import {
  isSvgIslandLang,
  readAlert,
  type MarkdownAlert,
  type MarkdownAlertKind,
  type MarkdownBlockNode,
  type MarkdownContainerDirective,
  type MarkdownImage,
  type MarkdownInlineNode,
  type MarkdownLeafDirective,
  type MarkdownList,
  type MarkdownNode,
  type MarkdownParagraph,
  type MarkdownTable,
  type MarkdownTextDirective,
} from '@bendyline/squisq/markdown';
import { containerBlocks, stripHtmlTags } from '../shared/text.js';
import { authoredImageSize, fitWithin } from '../shared/images.js';
import { countWords, setLines, spansWidth, type SetLine } from './lines.js';
import { lookOf, type Look } from './inline.js';
import { spansOf, type Span, type SpanContext } from './spans.js';
import type { PaperFill, PaperItem, PaperLine, PaperPart, PaperPartRole } from './types.js';

/** Where a line's baseline is, as a share of its height from the top. Word and LibreOffice agree. */
export const BASELINE = 0.8;

/** A piece of the document that stands on one page. Its items are measured from its own top left. */
export interface FlowBox {
  height: number;
  /** Space above and below, which a page break swallows. */
  before: number;
  after: number;
  /**
   * The space after it belongs to what follows, as a table's does in Word, and
   * so needs no room where a page ends.
   */
  afterFollows?: boolean;
  items: PaperItem[];
  lines: Array<Omit<PaperLine, 'region'>>;
  notes: string[];
  cites: MarkdownTextDirective[];
  headings: PaperHeading[];
  /** Stays on the page of the box after it. */
  keep: boolean;
  /** Starts a page. */
  breakBefore?: boolean;
  /** Its lines stand level with the margin numbers when those are this far apart. */
  line: number;
  /** The block it opens, and whether it opens a paragraph. */
  block?: MarkdownNode;
  opens?: boolean;
  /** Printed again at the top of a page that begins with this box. */
  repeats?: FlowBox;
}

export interface FlowImage {
  /** Display size in CSS pixels. */
  width: number;
  height: number;
}

export interface ContentsEntry {
  heading: PaperHeading;
  /** The page it is on, as printed. */
  page: string;
}

export interface FlowContext {
  styles: PaperStyleSheet;
  spans: SpanContext;
  /** The width of the text column, and the height of a page's. */
  width: number;
  pageHeight: number;
  headings: ReadonlyMap<MarkdownNode, PaperHeading>;
  images: ReadonlyMap<string, FlowImage>;
  alertColors: Readonly<Record<MarkdownAlertKind, string>>;
  alertPanel(color: string): string;
  /** What a contents table and a source index list, with their pages as far as they are known. */
  contents(node: MarkdownLeafDirective): ContentsEntry[];
  sources(node: MarkdownLeafDirective): Array<
    Omit<PaperSourceGroup, 'sources'> & {
      sources: Array<{ id: string; text: MarkdownInlineNode[]; pages: string }>;
    }
  >;
}

/** Where blocks stand: how far in from both sides of the column, and in what style. */
export interface Place {
  left: number;
  right: number;
  style: PaperStyle;
  /** How lists are numbered here, where a block around them says so. */
  lists?: PaperListNumbering | PaperLevelNumber;
  /** Ink for text that is set apart, such as a quotation in a theme's muted colour. */
  depth: number;
}

const CSS_PIXEL = 0.75;
export const TABLE_PAD_X = 5.4;
export const TABLE_RULE = 0.5;
export const BOX_RULE = 0.75;
/**
 * Word rounds the width of a column. Without room for that, a word as wide as
 * its column would lose its last letter to the next line there.
 */
const COLUMN_ROUNDING = 0.5;
/** Space between a box's columns and its rules. */
export const BOX_PAD = 6;
const RULE_COLOR = '000000';
const QUIET_RULE = '999999';

function emptyBox(height: number, line = height): FlowBox {
  return {
    height,
    before: 0,
    after: 0,
    items: [],
    lines: [],
    notes: [],
    cites: [],
    headings: [],
    keep: false,
    line,
  };
}

/** One set line as a box, `x` in from the column's left edge. `above` is the line before it. */
function lineBox(line: SetLine, height: number, x: number, above?: SetLine): FlowBox {
  const baseline = height * BASELINE;
  return {
    ...emptyBox(height),
    items: line.items.map((item) => ({ ...item, x: item.x + x, y: item.y + baseline })),
    lines:
      line.text.trim() === ''
        ? []
        : [
            {
              y: baseline,
              top: 0,
              height,
              text: line.text.replace(/\u00a0/g, ' ').trim(),
              words: countWords(line.text, above?.text),
            },
          ],
    notes: line.notes,
    cites: line.cites,
  };
}

/** Add `other`'s contents to `box`, moved. */
function absorb(box: FlowBox, other: FlowBox, dx: number, dy: number): void {
  for (const item of other.items) box.items.push(moved(item, dx, dy));
  for (const line of other.lines) {
    // Cells and columns beside each other share a line.
    const level = box.lines.find((known) => Math.abs(known.y - line.y - dy) < 0.5);
    if (level) {
      level.text = `${level.text} ${line.text}`;
      level.words += line.words;
    } else box.lines.push({ ...line, y: line.y + dy, top: line.top + dy });
  }
  box.notes.push(...other.notes);
  box.cites.push(...other.cites);
  box.headings.push(...other.headings);
}

export function moved(item: PaperItem, dx: number, dy: number): PaperItem {
  return item.kind === 'rule'
    ? { ...item, x1: item.x1 + dx, x2: item.x2 + dx, y1: item.y1 + dy, y2: item.y2 + dy }
    : { ...item, x: item.x + dx, y: item.y + dy };
}

/**
 * Make what boxes print one part of the document. Parts made before, inside
 * them, become parts of it, so this is called from the inside out. Those of
 * the role `beside` stay outside.
 */
export function asPart(role: PaperPartRole, boxes: FlowBox[], beside?: PaperPartRole): FlowBox[] {
  const part: PaperPart = { role };
  for (const box of boxes) {
    for (const item of box.items) {
      if (item.kind !== 'picture' && (item.kind !== 'text' || item.leader)) continue;
      if (!item.part) {
        item.part = part;
        continue;
      }
      let outer = item.part;
      while (outer.around && outer !== part) outer = outer.around;
      if (outer !== part && outer.role !== beside) outer.around = part;
    }
  }
  return boxes;
}

/** The rules on page breaks inside one paragraph. */
function keepLinesTogether(boxes: FlowBox[], style: PaperStyle): void {
  boxes.forEach((box, index) => {
    const isLast = index === boxes.length - 1;
    if (isLast) box.keep = style.keepWithNext;
    else if (style.keepTogether) box.keep = true;
    // Two lines at least on each side of a break.
    else if (style.widows) box.keep = index === 0 || index === boxes.length - 2;
  });
}

/** Tab stops a paragraph has when it sets none. */
export const TAB_STEP = 36;

interface ParagraphOptions {
  place: Place;
  block?: MarkdownNode;
  /** Printed before the text: a heading's number, a list's bullet. */
  label?: { spans: Span[]; hangs: boolean };
  role?: PaperPartRole;
}

/** Boxes for spans set as one paragraph. */
function paragraphBoxes(
  spans: readonly Span[],
  context: FlowContext,
  { place, block, label, role = 'P' }: ParagraphOptions,
): FlowBox[] {
  const { style } = place;
  const left = place.left + style.left;
  const room = Math.max(style.size, context.width - left - place.right - style.right);
  let all = spans;
  let indent = style.firstLine;
  if (label && !label.hangs) all = [...label.spans, ...spans];
  else if (label) {
    // The text starts at the indent, or at the next tab stop past a longer label.
    const end = left + style.firstLine + spansWidth(label.spans);
    indent = (end < left ? left : (Math.floor(end / TAB_STEP) + 1) * TAB_STEP) - left;
  }
  const lines = setLines(all, { first: room - indent, other: room }, style.align === 'justify');
  const boxes = lines.map((line, index) => {
    const spare = room - (index === 0 ? indent : 0) - line.width;
    const shift = style.align === 'right' ? spare : style.align === 'center' ? spare / 2 : 0;
    return lineBox(line, style.line, left + (index === 0 ? indent : 0) + shift, lines[index - 1]);
  });
  asPart(role, boxes);
  if (label?.hangs) {
    const [line] = setLines(label.spans, { first: Infinity, other: Infinity });
    const first = boxes[0]!;
    const labelBox = lineBox(line!, style.line, left + style.firstLine);
    // A heading's number is part of it; a list's marker stands beside the text.
    asPart(role === 'P' ? 'Lbl' : role, [labelBox]);
    first.items.unshift(...labelBox.items);
    const text = `${line!.text.trim()} ${first.lines[0]?.text ?? ''}`.trim();
    // Word counts no number that it writes itself, and nor does this.
    const words = first.lines[0]?.words ?? 0;
    first.lines = [{ y: style.line * BASELINE, top: 0, height: style.line, text, words }];
  }
  boxes[0]!.before = style.before;
  boxes[boxes.length - 1]!.after = style.after;
  if (style.pageBreakBefore) boxes[0]!.breakBefore = true;
  if (block) boxes[0]!.block = block;
  boxes[0]!.opens = true;
  keepLinesTogether(boxes, style);
  return boxes;
}

/** Boxes for blocks, one after another. */
export function flowBlocks(
  blocks: readonly MarkdownBlockNode[],
  context: FlowContext,
  place: Place = { left: 0, right: 0, style: context.styles.get('body'), depth: 0 },
): FlowBox[] {
  const boxes: FlowBox[] = [];
  let breakNext = false;
  for (const block of blocks) {
    if (isPaperLeaf(block, 'page-break')) {
      breakNext = true;
      continue;
    }
    const added = flowBlock(block, context, place);
    if (breakNext && added[0]) {
      added[0].breakBefore = true;
      breakNext = false;
    }
    for (const box of added) boxes.push(box);
  }
  return boxes;
}

function flowBlock(block: MarkdownBlockNode, context: FlowContext, place: Place): FlowBox[] {
  const alert = readAlert(block);
  if (alert) return asPart('Div', flowAlert(alert, block, context, place));
  switch (block.type) {
    case 'heading':
      return flowHeading(context.headings.get(block), block, context, place);
    case 'paragraph':
      return flowParagraph(block, context, place);
    case 'blockquote':
      return asPart(
        'BlockQuote',
        flowBlocks(block.children, context, {
          ...place,
          style: nestedStyle(context.styles.get('quote'), place),
          depth: place.depth + 1,
        }),
      );
    case 'list':
      return flowList(block, context, place, 0);
    case 'code': {
      const image = isSvgIslandLang(block.lang) && context.images.get(`svg:${block.value.trim()}`);
      if (image) return [pictureBox(`svg:${block.value.trim()}`, '', image, context, place, block)];
      return flowSource(block.value.split('\n'), context, place, block);
    }
    case 'math':
      return flowSource(block.value.split('\n'), context, place, block);
    case 'table':
      return flowTable(block, context, place);
    case 'thematicBreak':
      return [thematicBreakBox(context, place, block)];
    case 'htmlBlock': {
      const text = stripHtmlTags(block.rawHtml).trim();
      if (!text) return [];
      const spans = spansOf(
        [{ type: 'text', value: text }],
        lookOf(place.style, context.spans.ink),
        context.spans,
      );
      return paragraphBoxes(spans, context, { place, block });
    }
    case 'definitionList':
      return block.children.flatMap((child) =>
        child.type === 'definitionTerm'
          ? opening(
              child,
              flowParagraph({ type: 'paragraph', children: child.children }, context, {
                ...place,
                style: termStyle(place.style),
              }),
            )
          : flowBlocks(child.children as MarkdownBlockNode[], context, {
              ...place,
              left: place.left + DEFINITION_STEP,
              style: { ...place.style, firstLine: 0 },
            }),
      );
    case 'containerDirective':
      return flowContainer(block, context, place);
    case 'leafDirective':
      if (isPaperLeaf(block, 'toc')) return flowContents(block, context, place);
      if (isPaperLeaf(block, 'citations')) return flowSources(block, context, place);
      if (block.children.length === 0) return [];
      return opening(
        block,
        flowParagraph({ type: 'paragraph', children: block.children }, context, place),
      );
    default:
      // Notes stand at the foot of the page, and link definitions print nothing.
      return [];
  }
}

/** Boxes made from a stand-in for `block` are the block's own. */
function opening(block: MarkdownNode, boxes: FlowBox[]): FlowBox[] {
  if (boxes[0]) boxes[0].block = block;
  return boxes;
}

/** How far a definition stands in from its term. */
export const DEFINITION_STEP = 18;

export function termStyle(style: PaperStyle): PaperStyle {
  return { ...style, bold: true, firstLine: 0, after: 0, keepWithNext: true };
}

/** A style inside something that already has indents and a look of its own. */
export function nestedStyle(style: PaperStyle, place: Place): PaperStyle {
  return place.depth === 0 ? style : { ...style, size: place.style.size, line: place.style.line };
}

function flowContainer(
  node: MarkdownContainerDirective,
  context: FlowContext,
  place: Place,
): FlowBox[] {
  if (isPaperContainer(node, 'columns-box')) return [columnsBox(node, context, place)];
  if (isPaperContainer(node, 'signature'))
    return asPart('Div', flowSignature(node, context, place));
  if (isPaperContainer(node, 'style')) {
    const name = node.attributes?.name ?? '';
    const style = context.styles.has(name) ? context.styles.get(name) : place.style;
    const lists = blockListNumbering(node, context.styles) ?? place.lists;
    return flowBlocks(node.children, context, { ...place, style, ...(lists ? { lists } : {}) });
  }
  return flowBlocks(containerBlocks(node), context, place);
}

// ── Headings and paragraphs ──────────────────────────────────────────────

/** Whether a heading's number stands out to the left of its text. */
export function hangsNumber(style: PaperStyle): boolean {
  return style.firstLine < 0 && (style.align === 'left' || style.align === 'justify');
}

function flowHeading(
  heading: PaperHeading | undefined,
  node: Extract<MarkdownBlockNode, { type: 'heading' }>,
  context: FlowContext,
  place: Place,
): FlowBox[] {
  const style = context.styles.get(`heading-${node.depth}`);
  const look = lookOf(style, context.spans.ink);
  const spans = spansOf(node.children, look, context.spans);
  const hangs = hangsNumber(style);
  const label = heading?.number
    ? {
        hangs,
        spans: spansOf(
          [{ type: 'text', value: hangs ? heading.number : `${heading.number} ` }],
          look,
          context.spans,
        ),
      }
    : undefined;
  const boxes = paragraphBoxes(spans, context, {
    place: { ...place, style },
    block: node,
    label,
    role: `H${node.depth}`,
  });
  if (heading) boxes[0]!.headings.push(heading);
  return boxes;
}

function flowParagraph(
  node: MarkdownParagraph,
  context: FlowContext,
  place: Place,
  label?: ParagraphOptions['label'],
): FlowBox[] {
  const pictures = picturesOf(node, context);
  if (pictures) {
    return pictures.map((image, index) =>
      pictureBox(
        image.url,
        image.alt ?? '',
        context.images.get(image.url)!,
        context,
        place,
        index === 0 ? node : undefined,
        image,
      ),
    );
  }
  const spans = spansOf(node.children, lookOf(place.style, context.spans.ink), context.spans);
  return paragraphBoxes(spans, context, { place, block: node, label });
}

/** The pictures of a paragraph that holds nothing else, all of them supplied. */
export function picturesOf(
  node: MarkdownParagraph,
  context: Pick<FlowContext, 'images'>,
): MarkdownImage[] | null {
  const pictures: MarkdownImage[] = [];
  for (const child of node.children) {
    if (child.type === 'image' && context.images.has(child.url)) pictures.push(child);
    else if (child.type !== 'break' && !(child.type === 'text' && !child.value.trim())) return null;
  }
  return pictures.length > 0 ? pictures : null;
}

/** The size a picture is drawn at, in points. */
export function pictureSize(
  image: FlowImage,
  room: { width: number; height: number },
  node?: MarkdownImage,
): { width: number; height: number } {
  const shown = (node && authoredImageSize(node, image)) ?? image;
  return fitWithin(shown.width * CSS_PIXEL, shown.height * CSS_PIXEL, room.width, room.height);
}

function pictureBox(
  url: string,
  alt: string,
  image: FlowImage,
  context: FlowContext,
  place: Place,
  block?: MarkdownNode,
  node?: MarkdownImage,
): FlowBox {
  const width = context.width - place.left - place.right;
  const size = pictureSize(image, { width, height: context.pageHeight - 2 }, node);
  const box = emptyBox(size.height, 0);
  box.items.push({
    kind: 'picture',
    x: place.left + (width - size.width) / 2,
    y: 0,
    ...size,
    url,
    alt,
  });
  box.after = Math.max(6, place.style.after);
  box.block = block;
  asPart('Figure', [box]);
  return box;
}

function thematicBreakBox(context: FlowContext, place: Place, block: MarkdownNode): FlowBox {
  const { line } = place.style;
  const box = emptyBox(line);
  box.items.push({
    kind: 'rule',
    x1: place.left,
    x2: context.width - place.right,
    y1: line / 2,
    y2: line / 2,
    thickness: 0.5,
    color: QUIET_RULE,
  });
  box.block = block;
  return box;
}

/** Code, formulas and other source text: one row for each line, longer ones run on. */
function flowSource(
  rows: readonly string[],
  context: FlowContext,
  place: Place,
  block: MarkdownNode,
): FlowBox[] {
  const style = context.styles.get('code');
  const look = lookOf(style, context.spans.ink);
  const boxes = rows.flatMap((row) => {
    // Spaces that line code up must not be lost at the start of a row.
    const value = row.replace(/\t/g, '    ').replace(/ /g, '\u00a0');
    const spans = spansOf([{ type: 'text', value: value || '\u00a0' }], look, context.spans);
    return paragraphBoxes(spans, context, {
      place: { ...place, style: { ...style, before: 0, after: 0, widows: false } },
    });
  });
  boxes[0]!.before = style.before;
  boxes[boxes.length - 1]!.after = place.style.after;
  boxes[0]!.block = block;
  return boxes;
}

// ── Lists ────────────────────────────────────────────────────────────────

export const BULLETS = ['•', '◦', '▪'];

/** How far a nested list stands in from the list around it. */
export const LIST_STEP = 36;

/** What stands before an item: its number as the document writes it, or a bullet. */
export function listMarker(
  list: MarkdownList,
  index: number,
  depth: number,
  styles: PaperStyleSheet,
  own?: Place['lists'],
): string {
  if (!list.ordered) return BULLETS[depth % BULLETS.length]!;
  const value = (list.start ?? 1) + index;
  const { number, numberText } = own ? listLevelNumber(own, depth) : styles.listNumber(depth);
  return numberText.replace(/#[1-6]?/g, () => formatPaperNumber(value, number ?? 'decimal'));
}

/** Whether the items of a list stand apart, as paragraphs do. */
export function isLoose(list: MarkdownList): boolean {
  return list.spread === true || list.children.some((item) => item.spread);
}

function flowList(
  list: MarkdownList,
  context: FlowContext,
  place: Place,
  depth: number,
): FlowBox[] {
  const style = nestedListStyle(context.styles.get('list'), place);
  const look = lookOf(style, context.spans.ink);
  const left = place.left + depth * LIST_STEP;
  const loose = isLoose(list);
  const boxes: FlowBox[] = [];
  list.children.forEach((item, index) => {
    const isLast = index === list.children.length - 1;
    const task = typeof item.checked === 'boolean';
    const marker = task
      ? item.checked
        ? '☑'
        : '☐'
      : listMarker(list, index, depth, context.styles, place.lists);
    let labelled = false;
    const added = item.children.flatMap((child) => {
      const inner: Place = { ...place, left, style: { ...style, firstLine: 0 } };
      if (child.type === 'paragraph' && !picturesOf(child, context)) {
        const label = labelled
          ? undefined
          : {
              hangs: true,
              spans: spansOf([{ type: 'text', value: marker }], look, context.spans),
            };
        labelled = true;
        return flowParagraph(
          child,
          context,
          { ...inner, style: label ? style : inner.style },
          label,
        );
      }
      if (child.type === 'list') return flowList(child, context, place, depth + 1);
      return flowBlock(child, context, { ...place, left: left + style.left });
    });
    if (!labelled) {
      // An item without words of its own still shows its marker.
      const empty: MarkdownParagraph = { type: 'paragraph', children: [] };
      const label = {
        hangs: true,
        spans: spansOf([{ type: 'text', value: marker }], look, context.spans),
      };
      added.unshift(
        ...opening(item, flowParagraph(empty, context, { ...place, left, style }, label)),
      );
    }
    if (!loose) {
      for (const box of added) {
        if (index > 0) box.before = 0;
        if (!isLast) box.after = 0;
      }
    }
    boxes.push(...asPart('LI', asPart('LBody', added, 'Lbl')));
  });
  return asPart('L', boxes);
}

export function nestedListStyle(style: PaperStyle, place: Place): PaperStyle {
  return place.depth === 0
    ? style
    : { ...style, size: place.style.size, line: place.style.line, after: place.style.after };
}

// ── Tables ───────────────────────────────────────────────────────────────

/** Each column's width: its content decides, and together they fill the room. */
export function tableWidths(table: MarkdownTable, context: FlowContext, room: number): number[] {
  const style = context.styles.get('table');
  const columns = Math.max(1, ...table.children.map((row) => row.children.length));
  const pad = 2 * TABLE_PAD_X + COLUMN_ROUNDING;
  const least = new Array<number>(columns).fill(pad);
  const wished = new Array<number>(columns).fill(pad);
  for (const row of table.children) {
    row.children.forEach((cell, index) => {
      const spans = spansOf(cell.children, lookOf(style, context.spans.ink), context.spans);
      const lines = setLines(spans, { first: Infinity, other: Infinity });
      const longest = spans
        .flatMap((span) =>
          span.text.split(/\s+/).map((part) => span.face.measure(part) * span.size),
        )
        .reduce((max, width) => Math.max(max, width), 0);
      wished[index] = Math.max(wished[index]!, pad + Math.max(...lines.map((line) => line.width)));
      least[index] = Math.max(least[index]!, pad + longest);
    });
  }
  const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
  const share = room / columns;
  const floor = least.map((width) => Math.min(width, share));
  const total = sum(wished);
  if (total <= room) return wished.map((width) => (width / total) * room);
  const spare = room - sum(floor);
  const wants = wished.map((width, index) => Math.max(0, width - floor[index]!));
  const wanted = sum(wants);
  return floor.map((width, index) =>
    wanted > 0 ? width + (spare * wants[index]!) / wanted : width + spare / columns,
  );
}

function flowTable(table: MarkdownTable, context: FlowContext, place: Place): FlowBox[] {
  const style = context.styles.get('table');
  const room = context.width - place.left - place.right;
  const widths = tableWidths(table, context, room);
  const starts = widths.map((_, index) =>
    widths.slice(0, index).reduce((sum, width) => sum + width, place.left),
  );
  const boxes: FlowBox[] = [];
  let head: FlowBox | undefined;
  table.children.forEach((row, rowIndex) => {
    const isHead = rowIndex === 0 && row.children.some((cell) => cell.isHeader);
    const cells = widths.map((width, index) => {
      const cell = row.children[index];
      const look = { ...lookOf(style, context.spans.ink), ...(isHead ? { bold: true } : {}) };
      const inner = width - 2 * TABLE_PAD_X;
      const lines = setLines(spansOf(cell?.children ?? [], look, context.spans), {
        first: inner,
        other: inner,
      });
      const align = table.align?.[index];
      return asPart(
        isHead ? 'TH' : 'TD',
        lines.map((line, lineIndex) => {
          const spare = inner - line.width;
          const shift = align === 'right' ? spare : align === 'center' ? spare / 2 : 0;
          return lineBox(
            line,
            style.line,
            starts[index]! + TABLE_PAD_X + shift,
            lines[lineIndex - 1],
          );
        }),
      );
    });
    asPart('TR', cells.flat());
    const count = Math.max(1, ...cells.map((lines) => lines.length));
    // A row no page can hold is cut between its lines; every other stays whole.
    const perBox = Math.max(1, Math.floor((context.pageHeight - 2) / style.line));
    for (let from = 0; from < count; from += perBox) {
      const rows = Math.min(perBox, count - from);
      const top = from === 0 ? TABLE_RULE : 0;
      const box = emptyBox(top + rows * style.line, style.line);
      if (isHead) {
        box.items.push({
          kind: 'fill',
          x: place.left,
          y: 0,
          width: room,
          height: box.height,
          color: 'E6E6E6',
        });
      }
      for (const lines of cells) {
        lines.slice(from, from + rows).forEach((line, index) => {
          absorb(box, line, 0, top + index * style.line);
        });
      }
      for (const x of [...starts, place.left + room]) {
        box.items.push(upright(x, 0, box.height, TABLE_RULE));
      }
      if (from === 0)
        box.items.push(level(place.left, place.left + room, TABLE_RULE / 2, TABLE_RULE));
      box.items.push(level(place.left, place.left + room, box.height, TABLE_RULE));
      if (isHead) head = box;
      else box.repeats = head;
      box.keep = isHead;
      boxes.push(box);
    }
  });
  if (boxes.length === 0) return [];
  boxes[0]!.block = table;
  const last = boxes[boxes.length - 1]!;
  last.after = Math.max(place.style.after, style.after);
  last.afterFollows = true;
  last.keep = false;
  return asPart('Table', boxes);
}

function upright(x: number, y1: number, y2: number, thickness: number): PaperItem {
  return { kind: 'rule', x1: x, x2: x, y1, y2, thickness, color: RULE_COLOR };
}

function level(x1: number, x2: number, y: number, thickness: number): PaperItem {
  return { kind: 'rule', x1, x2, y1: y, y2: y, thickness, color: RULE_COLOR };
}

// ── Two-column boxes ─────────────────────────────────────────────────────

/** Where a box's columns stand, in from its left edge. */
export function boxColumns(
  node: MarkdownContainerDirective,
  width: number,
): {
  columns: MarkdownBlockNode[][];
  edges: number[];
  border: ReturnType<typeof readColumnsBox>['border'];
} {
  const columns = columnsOf(node);
  const { border, widths } = readColumnsBox(node, columns.length);
  const edges = [0];
  for (const share of widths) edges.push(edges[edges.length - 1]! + share * width);
  return { columns, edges, border };
}

function columnsBox(node: MarkdownContainerDirective, context: FlowContext, place: Place): FlowBox {
  const style = context.styles.get('box');
  const room = context.width - place.left - place.right;
  const { columns, edges, border } = boxColumns(node, room);
  const filled = columns.map((blocks, index) => {
    const isFirst = index === 0;
    const left = isFirst ? (border.left ? BOX_PAD : 0) : BOX_PAD;
    const right = index === columns.length - 1 ? 0 : BOX_PAD;
    const width = edges[index + 1]! - edges[index]! - left - right;
    const boxes = asPart(
      'Div',
      flowBlocks(blocks, { ...context, width }, { left: 0, right: 0, style, depth: 1 }),
    );
    return { boxes: stack(boxes), left: place.left + edges[index]! + left };
  });
  const height = Math.max(style.line, ...filled.map(({ boxes }) => boxes.height));
  const box = emptyBox(height, style.line);
  for (const { boxes, left } of filled) absorb(box, boxes, left, 0);
  const x = place.left;
  const end = place.left + edges[1]!;
  if (border.top) box.items.push(level(x, end, 0, BOX_RULE));
  if (border.bottom) box.items.push(level(x, end, height, BOX_RULE));
  if (border.left) box.items.push(upright(x, 0, height, BOX_RULE));
  if (border.right) box.items.push(upright(end, 0, height, BOX_RULE));
  box.after = style.after;
  box.afterFollows = true;
  box.block = node;
  asPart('Div', [box]);
  return box;
}

/** How many lines the last paragraph of these blocks takes. */
export function lastParagraphLines(
  blocks: readonly MarkdownBlockNode[],
  context: FlowContext,
  place: Place,
): number {
  const boxes = flowBlocks(blocks, context, place);
  const opens = boxes.map((box) => box.opens === true).lastIndexOf(true);
  return Math.max(1, boxes.length - Math.max(0, opens));
}

/** Boxes on top of each other as one. */
export function stack(boxes: readonly FlowBox[]): FlowBox {
  const whole = emptyBox(0, 0);
  let y = 0;
  boxes.forEach((box, index) => {
    if (index > 0) y += spaceBetween(boxes[index - 1]!, box);
    absorb(whole, box, 0, y);
    y += box.height;
  });
  whole.height = y;
  return whole;
}

/**
 * The space between two boxes: the larger of what the one asks for under it
 * and the other above it, as in Word and on the web.
 */
export function spaceBetween(above: FlowBox, below: FlowBox): number {
  return Math.max(above.after, below.before);
}

// ── Signatures ───────────────────────────────────────────────────────────

/** The line to sign on. */
export const SIGNATURE_WIDTH = 216;

/** The `signature` style where it stands: a column too narrow for its indent gives it none. */
export function signatureStyle(style: PaperStyle, room: number): PaperStyle {
  return room - style.left < SIGNATURE_WIDTH ? { ...style, left: 0 } : style;
}

/** A signature as the paragraphs it is set in. */
export function signatureParagraphs(
  node: MarkdownContainerDirective,
): Array<{ text: string; kind: 'date' | 'gap' | 'rule' | 'words' }> {
  const { name, title, date, label } = node.attributes ?? {};
  return [
    ...(date ? [{ text: date, kind: 'date' as const }] : []),
    { text: '', kind: 'gap' },
    { text: label ?? '', kind: 'rule' },
    ...(name ? [{ text: name, kind: 'words' as const }] : []),
    ...(title ? [{ text: title, kind: 'words' as const }] : []),
  ];
}

function flowSignature(
  node: MarkdownContainerDirective,
  context: FlowContext,
  place: Place,
): FlowBox[] {
  const room = context.width - place.left - place.right;
  const style = signatureStyle(context.styles.get('signature'), room);
  const look = lookOf(style, context.spans.ink);
  const boxes = signatureParagraphs(node).flatMap(({ text, kind }, index) => {
    const own = kind === 'date' ? { ...style, left: 0 } : style;
    const words: MarkdownInlineNode[] = [
      { type: 'text', value: kind === 'rule' && text ? `${text} ` : text },
    ];
    const spans = spansOf(words, look, context.spans);
    const added = paragraphBoxes(spans, context, {
      place: { ...place, style: { ...own, keepWithNext: true } },
      ...(index === 0 ? { block: node } : {}),
    });
    if (kind === 'rule') {
      const start = place.left + style.left;
      added[0]!.items.push(
        level(
          start + spansWidth(spans),
          Math.min(start + SIGNATURE_WIDTH, context.width - place.right),
          style.line * BASELINE + 1.5,
          0.6,
        ),
      );
    }
    return added;
  });
  boxes.push(
    ...flowBlocks(node.children, context, { ...place, style: { ...style, keepWithNext: true } }),
  );
  boxes.forEach((box, index) => (box.keep = index < boxes.length - 1));
  boxes[boxes.length - 1]!.after = Math.max(style.after, place.style.after);
  return boxes;
}

// ── Alerts ───────────────────────────────────────────────────────────────

export const ALERT_BAR = 4;
export const ALERT_INDENT = 14;

function flowAlert(
  alert: MarkdownAlert,
  node: MarkdownNode,
  context: FlowContext,
  place: Place,
): FlowBox[] {
  const color = context.alertColors[alert.kind].replace('#', '').toUpperCase();
  const panel = context.alertPanel(context.alertColors[alert.kind]).replace('#', '').toUpperCase();
  const style: PaperStyle = { ...place.style, firstLine: 0, before: 0 };
  const inner: Place = {
    left: place.left + ALERT_INDENT,
    right: place.right + ALERT_INDENT / 2,
    style,
    depth: place.depth,
  };
  const title = spansOf(
    [{ type: 'text', value: alert.title }],
    { ...lookOf(style, context.spans.ink), bold: true, color },
    context.spans,
  );
  const boxes = [
    ...paragraphBoxes(title, context, {
      place: { ...inner, style: { ...style, after: 2, keepWithNext: true } },
    }),
    ...flowBlocks(alert.children, context, inner),
  ];
  const last = boxes[boxes.length - 1]!;
  const outer = Math.max(6, last.after);
  last.after = 0;
  for (const [index, box] of boxes.entries()) {
    const backdrop: PaperFill[] = [
      {
        kind: 'fill',
        x: place.left,
        y: 0,
        width: context.width - place.left - place.right,
        height: box.height,
        color: panel,
        reachesUp: index > 0,
      },
      {
        kind: 'fill',
        x: place.left,
        y: 0,
        width: ALERT_BAR,
        height: box.height,
        color,
        reachesUp: index > 0,
      },
    ];
    box.items.unshift(...backdrop);
  }
  last.after = outer;
  last.afterFollows = true;
  boxes[0]!.block = node;
  return boxes;
}

// ── Contents tables and source indexes ───────────────────────────────────

/** How far an entry's text keeps from the right edge: long rows of numbers push it aside. */
export function entryRight(style: PaperStyle, pagesWidth: number): number {
  return Math.max(style.right, pagesWidth > 0 ? pagesWidth + 2 * style.size : 0);
}

/** An entry whose page numbers stand at the right edge, dots leading to them. */
function entryBoxes(
  spans: readonly Span[],
  pages: string,
  style: PaperStyle,
  context: FlowContext,
  place: Place,
  label?: ParagraphOptions['label'],
  target?: string,
): FlowBox[] {
  const look = { ...lookOf(style, context.spans.ink), bold: false, italic: false };
  const pageSpans = spansOf([{ type: 'text', value: pages }], look, context.spans);
  const pagesWidth = spansWidth(pageSpans);
  const right = entryRight(style, pagesWidth);
  const boxes = paragraphBoxes(spans, context, {
    place: { ...place, style: { ...style, right, align: 'left', keepTogether: true } },
    label,
  });
  if (pages) {
    const last = boxes[boxes.length - 1]!;
    const edge = context.width - place.right;
    const texts = last.items.filter((item) => item.kind === 'text');
    const end = Math.max(place.left + style.left, ...texts.map((item) => item.x + item.width));
    const baseline = style.line * BASELINE;
    const [dot] = spansOf([{ type: 'text', value: '.' }], look, context.spans);
    const dotWidth = spansWidth([dot!]);
    const from = end + style.size * 0.3;
    const until = edge - pagesWidth - style.size * 0.2;
    const count = Math.floor((until - from) / dotWidth);
    if (count > 1) {
      last.items.push({
        kind: 'text',
        x: until - count * dotWidth,
        y: baseline,
        text: '.'.repeat(count),
        width: count * dotWidth,
        size: style.size,
        face: dot!.face,
        color: dot!.color,
        leader: true,
      });
    }
    const [numbers] = setLines(pageSpans, { first: Infinity, other: Infinity });
    const part = texts[texts.length - 1]?.part;
    for (const item of numbers!.items) {
      last.items.push({
        ...item,
        ...(part ? { part } : {}),
        x: item.x + edge - pagesWidth,
        y: item.y + baseline,
        ...(target ? { target } : {}),
      });
    }
    const line = last.lines[0];
    if (line) line.text = `${line.text} ${pages}`;
  }
  return boxes;
}

/** How far the text of numbered entries stands from their numbers. */
export function contentsHang(entries: readonly ContentsEntry[], context: FlowContext): number[] {
  return [0, 1, 2, 3, 4, 5, 6].map((depth) => {
    const style = context.styles.get(`toc-${Math.max(1, depth)}`);
    const face = context.spans.faces.face(style.font, style.bold, style.italic);
    const widest = entries
      .filter(({ heading }) => heading.depth === depth && heading.number)
      .reduce((max, { heading }) => Math.max(max, face.measure(heading.number!) * style.size), 0);
    return widest > 0 ? Math.ceil((widest + style.size * 0.5) / 6) * 6 : 0;
  });
}

function flowContents(node: MarkdownLeafDirective, context: FlowContext, place: Place): FlowBox[] {
  const entries = context.contents(node);
  const hangs = contentsHang(entries, context);
  const boxes = entries.flatMap(({ heading, page }) => {
    const style = context.styles.get(`toc-${heading.depth}`);
    const hang = hangs[heading.depth]!;
    const look: Look = { ...lookOf(style, context.spans.ink), target: heading.id };
    const spans = spansOf(withoutNotesAndLinks(heading.node.children), look, context.spans);
    const own = hang > 0 ? { ...style, left: style.left + hang, firstLine: -hang } : style;
    const label = heading.number
      ? {
          hangs: true,
          spans: spansOf([{ type: 'text', value: heading.number }], look, context.spans),
        }
      : undefined;
    return asPart(
      'TOCI',
      entryBoxes(
        spans,
        page,
        label ? own : { ...own, firstLine: 0 },
        context,
        place,
        label,
        heading.id,
      ),
    );
  });
  if (boxes[0]) boxes[0].block = node;
  return asPart('TOC', boxes);
}

function flowSources(node: MarkdownLeafDirective, context: FlowContext, place: Place): FlowBox[] {
  const style = context.styles.get('citations');
  const headingStyle = context.styles.get('citations-heading');
  const boxes = context
    .sources(node)
    .flatMap(({ label, sources }) => [
      ...(label === null
        ? []
        : paragraphBoxes(
            spansOf(
              [{ type: 'text', value: label }],
              lookOf(headingStyle, context.spans.ink),
              context.spans,
            ),
            context,
            { place: { ...place, style: headingStyle } },
          )),
      ...sources.flatMap(({ text, pages }) =>
        entryBoxes(
          spansOf(withoutNotesAndLinks(text), lookOf(style, context.spans.ink), context.spans),
          pages,
          style,
          context,
          place,
        ),
      ),
    ]);
  if (boxes[0]) boxes[0].block = node;
  return asPart('Div', boxes);
}
