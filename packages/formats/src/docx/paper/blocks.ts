/**
 * A paged document's blocks as Word paragraphs and tables.
 *
 * Every paragraph takes its look from a style. What a place adds to it, an
 * indent or the space that keeps lines level with the margin numbers, is
 * written on the paragraph itself, so that changing a style in Word changes
 * the whole document.
 */

import {
  blockListNumbering,
  citationId,
  contentsLevels,
  groupPaperSources,
  isPaperContainer,
  isPaperLeaf,
  referenceTarget,
  withoutNotesAndLinks,
  type PaperHeading,
  type PaperSource,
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
import {
  ALERT_BAR,
  ALERT_INDENT,
  BOX_PAD,
  BOX_RULE,
  DEFINITION_STEP,
  LIST_STEP,
  SIGNATURE_WIDTH,
  TABLE_PAD_X,
  TABLE_RULE,
  boxColumns,
  contentsHang,
  entryRight,
  isLoose,
  lastParagraphLines,
  nestedListStyle,
  nestedStyle,
  pictureSize,
  picturesOf,
  signatureParagraphs,
  signatureStyle,
  tableWidths,
  termStyle,
  type FlowContext,
  type Place,
} from '../../layout/flow.js';
import {
  linkFragment,
  lookOf,
  walkInline,
  type InlineSink,
  type Look,
} from '../../layout/inline.js';
import { shownReference, type LaidOutPaper, type PreparedPaper } from '../../layout/layout.js';
import { fontAwesomeFace, fontAwesomeGlyph, type IconFamily } from '../../shared/fontAwesome.js';
import { containerBlocks, stripHtmlTags } from '../../shared/text.js';
import { escapeXml } from '../../ooxml/xmlUtils.js';
import { ALERT_STYLE_IDS } from '../styles.js';
import { hexOf, rightTab, styleParagraph, unlistedStyleId, wordStyle } from './styles.js';
import type { WordNumbering } from './styles.js';
import {
  border,
  field,
  fieldBegin,
  fieldEnd,
  fieldStart,
  instructionRun,
  run,
  runProps,
  spacer,
  storyXml,
  twips,
  type ParagraphProps,
  type WordBlock,
  type WordParagraph,
} from './wordml.js';

/** What the writer needs from the file it writes into. */
export interface WordParts {
  /** A relationship to a web address, or null for one Word must not follow. */
  hyperlink(url: string): string | null;
  /** A picture of this size in points, or '' when there is none to draw. */
  picture(url: string, size: { width: number; height: number }, alt: string): string;
  useIcons(family: IconFamily): void;
}

/** What a supplied file has already, which the text has to fit in with. */
export interface WordHost {
  /** What the file's styles say; what the document wants beyond that is written beside them. */
  styles: PaperStyleSheet;
  /** Whether a style is the file's own. */
  has(name: string): boolean;
  /** Added to the number of each note. */
  note: number;
  /** The first number free for a bookmark. */
  bookmark: number;
}

/** A place, with the style its paragraphs name. */
interface WordPlace extends Place {
  name: string;
}

/** The deepest level Word numbers. */
const DEEPEST_LEVEL = 8;
/** Word knows sixteen kinds of source. */
const MOST_KINDS = 16;

export class WordBlocks {
  /** Notes with a mark in the text, in order. */
  readonly markedNotes: string[] = [];
  readonly alertKinds = new Set<MarkdownAlertKind>();
  readonly unlistedDepths = new Set<number>();
  private readonly headings: ReadonlyMap<MarkdownNode, PaperHeading>;
  private readonly byId: ReadonlyMap<string, PaperHeading>;
  private readonly bookmarks = new Map<string, string>();
  private readonly sources: ReadonlyMap<string, PaperSource>;
  private readonly citedSources = new Set<string>();
  private readonly kinds: Map<string | null, number>;
  private readonly noteBookmarks = new Set<string>();
  private nextBookmark: number;
  private inNotes = false;
  /** Notes that only other notes refer to; they follow the note that does. */
  private nestedNotes: string[] = [];
  private readonly nested = new Set<string>();

  constructor(
    private readonly paper: PreparedPaper,
    private readonly laidOut: LaidOutPaper,
    private readonly numbering: WordNumbering,
    private readonly parts: WordParts,
    private readonly host: WordHost | null = null,
  ) {
    this.nextBookmark = host?.bookmark ?? 1;
    this.headings = new Map(paper.headings.map((heading) => [heading.node, heading]));
    this.byId = new Map(paper.headings.map((heading) => [heading.id, heading]));
    this.sources = new Map(paper.sources.map((source) => [source.id, source]));
    this.kinds = this.sourceKinds();
  }

  private get context(): FlowContext {
    return this.laidOut.context;
  }

  /** A style as the file has it: a supplied file's own, or the document's. */
  private written(name: string): PaperStyle {
    return (this.host?.has(name) ? this.host.styles : this.context.styles).get(name);
  }

  /** The blocks of a section, `width` points wide. */
  section(blocks: readonly MarkdownBlockNode[], width: number, pageHeight: number): WordBlock[] {
    return this.settle(this.blocks(blocks, { ...this.context, width, pageHeight }, this.body()));
  }

  private body(): WordPlace {
    return { left: 0, right: 0, style: this.context.styles.get('body'), depth: 0, name: 'body' };
  }

  /** Give each paragraph the space that the table before it asks for. */
  private settle(blocks: WordBlock[]): WordBlock[] {
    blocks.forEach((block, index) => {
      const above = blocks[index - 1];
      if (above?.kind !== 'table' || block.kind !== 'paragraph') return;
      const { spacing } = block.props;
      const own = spacing?.before ?? this.styleBefore(block);
      const before = Math.max(0, Math.max(own, above.after) - (above.rules ?? 0));
      if (before !== own) block.props.spacing = { ...spacing, before };
    });
    return blocks;
  }

  /** A cell's text begins at its top and ends at its foot. */
  private fillCell(blocks: WordBlock[]): WordBlock[] {
    const inside = this.settle(blocks);
    const first = inside[0];
    const last = inside[inside.length - 1];
    if (first?.kind === 'paragraph' && this.styleBefore(first) > 0) {
      first.props.spacing = { ...first.props.spacing, before: 0 };
    }
    if (last?.kind === 'paragraph') last.props.spacing = { ...last.props.spacing, after: 0 };
    return inside;
  }

  private readonly styleSpaces = new WeakMap<WordParagraph, number>();

  private styleBefore(block: WordParagraph): number {
    return this.styleSpaces.get(block) ?? 0;
  }

  // ── Paragraphs ──────────────────────────────────────────────────────────

  /**
   * A paragraph in the style `place` names. Only what the place changes is
   * written beside it.
   */
  private paragraph(
    place: WordPlace,
    runs: string,
    {
      node,
      index = 0,
      more = {},
    }: { node?: MarkdownNode; index?: number; more?: ParagraphProps } = {},
  ): WordParagraph {
    const { style } = place;
    const named = styleParagraph(this.written(place.name));
    const wanted = styleParagraph({
      ...style,
      left: place.left + style.left,
      right: place.right + style.right,
    });
    const levelling = (node && this.laidOut.layout.blocks.get(node)?.levelling[index]) ?? 0;
    if (levelling > 0) wanted.spacing = { ...wanted.spacing, before: levelling };
    const props: ParagraphProps = { style: wordStyle(place.name).id, ...more };
    for (const key of ['keepNext', 'keepLines', 'pageBreakBefore', 'widowControl'] as const) {
      if (more[key] === undefined && Boolean(wanted[key]) !== Boolean(named[key])) {
        props[key] = Boolean(wanted[key]);
      }
    }
    props.spacing = { ...changed(wanted.spacing!, named.spacing!), ...more.spacing };
    props.indent = { ...changed(wanted.indent!, named.indent!), ...more.indent };
    if (more.align === undefined && wanted.align !== named.align) props.align = wanted.align;
    const paragraph: WordParagraph = { kind: 'paragraph', props, runs };
    this.styleSpaces.set(paragraph, wanted.spacing?.before ?? 0);
    return paragraph;
  }

  private look(place: WordPlace): Look {
    return lookOf(place.style, this.context.spans.ink);
  }

  /** The look the style itself gives. */
  base(name: string): Look {
    return lookOf(this.written(name), this.context.spans.ink);
  }

  private blocks(
    nodes: readonly MarkdownBlockNode[],
    context: FlowContext,
    place: WordPlace,
  ): WordBlock[] {
    const blocks: WordBlock[] = [];
    let breakNext = false;
    for (const node of nodes) {
      if (isPaperLeaf(node, 'page-break')) {
        breakNext = true;
        continue;
      }
      const added = this.block(node, context, place);
      if (breakNext && added[0]) {
        if (added[0].kind === 'paragraph') added[0].props.pageBreakBefore = true;
        else blocks.push(spacer(1, { pageBreakBefore: true }));
        breakNext = false;
      }
      blocks.push(...added);
    }
    return blocks;
  }

  private block(node: MarkdownBlockNode, context: FlowContext, place: WordPlace): WordBlock[] {
    const alert = readAlert(node);
    if (alert) return [this.alert(alert, context, place)];
    switch (node.type) {
      case 'heading':
        return [this.heading(node, place)];
      case 'paragraph':
        return this.words(node, context, place);
      case 'blockquote':
        return this.blocks(node.children, context, {
          ...place,
          name: 'quote',
          style: nestedStyle(context.styles.get('quote'), place),
          depth: place.depth + 1,
        });
      case 'list':
        return this.list(node, context, place, 0);
      case 'code': {
        const url = `svg:${node.value.trim()}`;
        const image = isSvgIslandLang(node.lang) && context.images.get(url);
        if (image) return [this.picture(url, '', context, place)];
        return this.source(node, context, place);
      }
      case 'math':
        return this.source(node, context, place);
      case 'table':
        return [this.table(node, context, place)];
      case 'thematicBreak': {
        const { line } = place.style;
        // Its border takes room of its own, which comes off the space under it.
        return [
          this.paragraph({ ...place, style: { ...place.style, firstLine: 0 } }, '', {
            node,
            more: {
              borders: border('bottom', 0.5, '999999'),
              spacing: { line: line / 2, after: Math.max(0, line / 2 - 0.5) },
            },
          }),
        ];
      }
      case 'htmlBlock': {
        const text = stripHtmlTags(node.rawHtml).trim();
        if (!text) return [];
        return [
          this.paragraph(place, this.inline([{ type: 'text', value: text }], place), { node }),
        ];
      }
      case 'definitionList':
        return node.children.flatMap((child): WordBlock[] =>
          child.type === 'definitionTerm'
            ? [
                this.paragraph(
                  { ...place, style: termStyle(place.style) },
                  this.inline(child.children, { ...place, style: termStyle(place.style) }),
                  { node: child },
                ),
              ]
            : this.blocks(child.children as MarkdownBlockNode[], context, {
                ...place,
                left: place.left + DEFINITION_STEP,
                style: { ...place.style, firstLine: 0 },
              }),
        );
      case 'containerDirective':
        return this.container(node, context, place);
      case 'leafDirective':
        if (isPaperLeaf(node, 'toc')) return this.contents(node, context, place);
        if (isPaperLeaf(node, 'citations')) return this.sourceIndex(node, context, place);
        if (node.children.length === 0) return [];
        return [this.paragraph(place, this.inline(node.children, place), { node })];
      default:
        return [];
    }
  }

  private container(
    node: MarkdownContainerDirective,
    context: FlowContext,
    place: WordPlace,
  ): WordBlock[] {
    if (isPaperContainer(node, 'columns-box')) return [this.columnsBox(node, context, place)];
    if (isPaperContainer(node, 'signature')) return this.signature(node, context, place);
    if (isPaperContainer(node, 'style')) {
      const name = node.attributes?.name ?? '';
      const own = context.styles.has(name) ? { name, style: context.styles.get(name) } : {};
      const lists = blockListNumbering(node, context.styles) ?? place.lists;
      return this.blocks(node.children, context, { ...place, ...own, ...(lists ? { lists } : {}) });
    }
    return this.blocks(containerBlocks(node), context, place);
  }

  private words(
    node: MarkdownParagraph,
    context: FlowContext,
    place: WordPlace,
    more?: ParagraphProps,
    lead = '',
  ): WordBlock[] {
    const pictures = picturesOf(node, context);
    if (pictures) {
      return pictures.map((image) =>
        this.picture(image.url, image.alt ?? '', context, place, image),
      );
    }
    return [
      this.paragraph(place, lead + this.inline(node.children, place), {
        node,
        ...(more ? { more } : {}),
      }),
    ];
  }

  private heading(
    node: Extract<MarkdownBlockNode, { type: 'heading' }>,
    place: WordPlace,
  ): WordParagraph {
    const heading = this.headings.get(node);
    const name = `heading-${node.depth}`;
    const style = this.context.styles.get(name);
    const own: WordPlace = { ...place, name, style };
    const more: ParagraphProps = {};
    if (heading?.unlisted) {
      this.unlistedDepths.add(node.depth);
      more.style = unlistedStyleId(node.depth);
    }
    const written = this.written(name);
    const isNumbered = written.number === style.number && written.numberText === style.numberText;
    if (heading?.counted && !isNumbered) {
      more.numbering = { level: node.depth - 1, id: this.numbering.headings };
    }
    if (written.number && !heading?.counted) {
      more.numbering = { level: 0, id: 0 };
      // Without its number a style's indent goes too, unless it is said again.
      more.indent = {
        left: place.left + style.left,
        right: place.right + style.right,
        firstLine: style.firstLine,
      };
    }
    let runs = this.inline(node.children, own);
    if (heading) {
      const id = this.nextBookmark++;
      runs =
        `<w:bookmarkStart w:id="${id}" w:name="${this.bookmark(heading.id)}"/>${runs}` +
        `<w:bookmarkEnd w:id="${id}"/>`;
    }
    return this.paragraph(own, runs, { node, more });
  }

  /** The name links and page numbers find a heading by. Word hides names that start so. */
  private bookmark(id: string): string {
    let name = this.bookmarks.get(id);
    if (!name) {
      name = `_Toc${String(100000001 + this.bookmarks.size)}`;
      this.bookmarks.set(id, name);
    }
    return name;
  }

  /** Code, formulas and other source text: a paragraph for each line. */
  private source(
    node: Extract<MarkdownBlockNode, { type: 'code' | 'math' }>,
    context: FlowContext,
    place: WordPlace,
  ): WordBlock[] {
    const style = context.styles.get('code');
    const rows = node.value.split('\n');
    return rows.map((row, index) =>
      this.paragraph(
        {
          ...place,
          name: 'code',
          style: {
            ...style,
            widows: false,
            before: index === 0 ? style.before : 0,
            after: index === rows.length - 1 ? place.style.after : 0,
          },
        },
        run(row.replace(/\t/g, '    ').replace(/ /g, '\u00a0')),
        { node, index },
      ),
    );
  }

  // ── Lists ───────────────────────────────────────────────────────────────

  private list(
    list: MarkdownList,
    context: FlowContext,
    place: WordPlace,
    depth: number,
    /** Where this list stands in an item of a closer one, which leaves no space there. */
    isClose = { before: false, after: false },
  ): WordBlock[] {
    const style = nestedListStyle(context.styles.get('list'), place);
    const level = Math.min(depth, DEEPEST_LEVEL);
    const id = this.numbering.add(list, level, place.lists);
    const left = place.left + depth * LIST_STEP;
    const loose = isLoose(list);
    return list.children.flatMap((item, itemIndex) => {
      const isLast = itemIndex === list.children.length - 1;
      const close = {
        before: isClose.before || (!loose && itemIndex > 0),
        after: isClose.after || (!loose && !isLast),
      };
      const own: WordPlace = {
        ...place,
        name: 'list',
        left,
        style: {
          ...style,
          before: close.before ? 0 : style.before,
          after: close.after ? 0 : style.after,
        },
      };
      const task = typeof item.checked === 'boolean';
      const box = task ? run(`${item.checked ? '☑' : '☐'}\t`) : '';
      // The level's own indent stands in for the style's, so it is always written out.
      const marker: ParagraphProps = {
        numbering: task ? { level: 0, id: 0 } : { level, id },
        indent: {
          left: left + style.left,
          right: place.right + style.right,
          firstLine: style.firstLine,
        },
      };
      let labelled = false;
      const added = item.children.flatMap((child): WordBlock[] => {
        if (child.type === 'paragraph' && !picturesOf(child, context)) {
          const first = !labelled;
          labelled = true;
          return first
            ? this.words(child, context, own, marker, box)
            : this.words(child, context, { ...own, style: { ...own.style, firstLine: 0 } });
        }
        if (child.type === 'list') return this.list(child, context, place, depth + 1, close);
        return this.block(child, context, { ...place, left: left + style.left });
      });
      if (!labelled) added.unshift(this.paragraph(own, box, { node: item, more: marker }));
      return added;
    });
  }

  // ── Tables ──────────────────────────────────────────────────────────────

  private table(table: MarkdownTable, context: FlowContext, place: WordPlace): WordBlock {
    const style = context.styles.get('table');
    const room = context.width - place.left - place.right;
    const widths = tableWidths(table, context, room);
    const own: WordPlace = { ...place, left: 0, right: 0, name: 'table', style };
    const rows = table.children.map((row, rowIndex) => {
      const isHead = rowIndex === 0 && row.children.some((cell) => cell.isHeader);
      const cells = widths.map((width, index) => {
        const align = table.align?.[index];
        const look = { ...this.look(own), ...(isHead ? { bold: true } : {}) };
        const runs = this.inline(row.children[index]?.children ?? [], own, look);
        const paragraph = this.paragraph(own, runs, {
          more: {
            ...(align ? { align } : {}),
            spacing: { before: 0, after: 0 },
            // Word repeats a head only when its row stays with the next.
            ...(isHead ? { keepNext: true } : {}),
          },
        });
        const shade = isHead ? '<w:shd w:val="clear" w:color="auto" w:fill="E6E6E6"/>' : '';
        return (
          `<w:tc><w:tcPr><w:tcW w:w="${twips(width)}" w:type="dxa"/>${shade}</w:tcPr>` +
          `${storyXml([paragraph], true)}</w:tc>`
        );
      });
      const head = isHead ? '<w:tblHeader/>' : '';
      return `<w:tr><w:trPr><w:cantSplit/>${head}</w:trPr>${cells.join('')}</w:tr>`;
    });
    const sides = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'];
    return {
      kind: 'table',
      xml: tableXml({
        left: place.left,
        widths,
        borders: sides.map((side) => border(side, TABLE_RULE)).join(''),
        margins: { left: TABLE_PAD_X, right: TABLE_PAD_X },
        rows: rows.join(''),
      }),
      after: Math.max(place.style.after, style.after),
      rules: TABLE_RULE,
    };
  }

  private columnsBox(
    node: MarkdownContainerDirective,
    context: FlowContext,
    place: WordPlace,
  ): WordBlock {
    const style = context.styles.get('box');
    const room = context.width - place.left - place.right;
    const { columns, edges, border: edge } = boxColumns(node, room);
    const widths = columns.map((_, index) => edges[index + 1]! - edges[index]!);
    const rules = (edge.top ? BOX_RULE : 0) + (edge.bottom ? BOX_RULE : 0);
    const cells = columns.map((blocks, index) => {
      const isFirst = index === 0;
      const left = isFirst ? (edge.left ? BOX_PAD : 0) : BOX_PAD;
      const right = index === columns.length - 1 ? 0 : BOX_PAD;
      const inner = { ...context, width: widths[index]! - left - right };
      const at = { left: 0, right: 0, style, depth: 1 };
      const inside = this.fillCell(this.blocks(blocks, inner, { ...at, name: 'box' }));
      if (rules > 0) this.takeBack(inside, rules, lastParagraphLines(blocks, inner, at));
      const borders = isFirst
        ? border('top', edge.top ? BOX_RULE : 0, '000000') +
          border('left', edge.left ? BOX_RULE : 0, '000000') +
          border('bottom', edge.bottom ? BOX_RULE : 0, '000000') +
          border('right', edge.right ? BOX_RULE : 0, '000000')
        : '';
      return (
        `<w:tc><w:tcPr><w:tcW w:w="${twips(widths[index]!)}" w:type="dxa"/>` +
        (borders ? `<w:tcBorders>${borders}</w:tcBorders>` : '') +
        `<w:tcMar><w:left w:w="${twips(left)}" w:type="dxa"/>` +
        `<w:right w:w="${twips(right)}" w:type="dxa"/></w:tcMar></w:tcPr>` +
        `${storyXml(inside, true)}</w:tc>`
      );
    });
    return {
      kind: 'table',
      xml: tableXml({
        left: place.left,
        widths,
        borders: '',
        margins: { left: 0, right: 0 },
        rows: `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join('')}</w:tr>`,
      }),
      after: style.after,
    };
  }

  /**
   * Word adds a border's thickness to the height of its row, which would push
   * everything under it off the margin numbers. The last paragraph gives it
   * back, a share from each of its `lines`.
   */
  private takeBack(blocks: WordBlock[], rules: number, lines: number): void {
    const last = blocks[blocks.length - 1];
    if (last?.kind !== 'paragraph') return;
    const { spacing } = last.props;
    if (spacing?.line === 'auto') return;
    const line = spacing?.line ?? this.context.styles.get('box').line;
    last.props.spacing = { ...spacing, line: Math.max(1, line - rules / lines) };
  }

  // ── Signatures and alerts ───────────────────────────────────────────────

  private signature(
    node: MarkdownContainerDirective,
    context: FlowContext,
    place: WordPlace,
  ): WordBlock[] {
    const room = context.width - place.left - place.right;
    const style = signatureStyle(context.styles.get('signature'), room);
    const own = (kind: string): WordPlace => ({
      ...place,
      name: 'signature',
      style: { ...style, keepWithNext: true, ...(kind === 'date' ? { left: 0 } : {}) },
    });
    const blocks: WordBlock[] = signatureParagraphs(node).map(({ text, kind }, index) => {
      const line = kind === 'rule';
      // The line to sign on is a tab with a line under it: it stays when a name is typed.
      const end = Math.min(SIGNATURE_WIDTH, room - style.left);
      return this.paragraph(
        own(kind),
        line ? run(text ? `${text} ` : '') + run('\t', '<w:u w:val="single"/>') : run(text),
        {
          node,
          index,
          more: line
            ? { tabs: `<w:tab w:val="left" w:pos="${twips(place.left + style.left + end)}"/>` }
            : {},
        },
      );
    });
    blocks.push(...this.blocks(node.children, context, own('')));
    const last = blocks[blocks.length - 1];
    if (last?.kind === 'paragraph') {
      last.props.keepNext = false;
      last.props.spacing = {
        ...last.props.spacing,
        after: Math.max(style.after, place.style.after),
      };
    }
    return blocks;
  }

  /**
   * An alert as a table of one cell, tinted and with a bar at its left, so that
   * it stays one box around a list or code. Its title's style says which kind it
   * is, and tells import that this is no ordinary table.
   */
  private alert(alert: MarkdownAlert, context: FlowContext, place: WordPlace): WordBlock {
    this.alertKinds.add(alert.kind);
    const color = hexOf(context.alertColors[alert.kind]);
    const fill = hexOf(context.alertPanel(context.alertColors[alert.kind]));
    const width = context.width - place.left - place.right;
    const style: PaperStyle = { ...place.style, firstLine: 0, before: 0 };
    const inner: WordPlace = { left: 0, right: 0, style, depth: place.depth, name: place.name };
    const inside = this.settle(
      this.blocks(
        alert.children,
        { ...context, width: width - ALERT_INDENT - ALERT_INDENT / 2 },
        inner,
      ),
    );
    const last = inside[inside.length - 1];
    const after = last?.kind === 'paragraph' ? (last.props.spacing?.after ?? style.after) : 0;
    if (last?.kind === 'paragraph') last.props.spacing = { ...last.props.spacing, after: 0 };
    const title: WordParagraph = {
      kind: 'paragraph',
      props: {
        style: ALERT_STYLE_IDS[alert.kind],
        spacing: { before: 0, after: 2 },
      },
      runs: run(alert.title),
    };
    const cell =
      `<w:tc><w:tcPr><w:tcW w:w="${twips(width)}" w:type="dxa"/>` +
      `<w:tcBorders>${border('left', ALERT_BAR, color)}</w:tcBorders>` +
      `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` +
      // Word counts half of the bar as being outside the cell.
      `<w:tcMar><w:left w:w="${twips(ALERT_INDENT - ALERT_BAR / 2)}" w:type="dxa"/>` +
      `<w:right w:w="${twips(ALERT_INDENT / 2)}" w:type="dxa"/></w:tcMar></w:tcPr>` +
      `${storyXml([title, ...inside], true)}</w:tc>`;
    return {
      kind: 'table',
      xml: tableXml({
        left: place.left,
        widths: [width],
        borders: '',
        margins: { left: 0, right: 0 },
        rows: `<w:tr>${cell}</w:tr>`,
      }),
      after: Math.max(6, after),
    };
  }

  private picture(
    url: string,
    alt: string,
    context: FlowContext,
    place: WordPlace,
    node?: MarkdownImage,
  ): WordParagraph {
    const width = context.width - place.left - place.right;
    const room = { width, height: context.pageHeight - 2 };
    const size = pictureSize(context.images.get(url)!, room, node);
    return {
      kind: 'paragraph',
      props: {
        style: wordStyle(place.name).id,
        // The line is as tall as the picture; an exact one would cut it off.
        spacing: { before: 0, after: Math.max(6, place.style.after), line: 'auto' },
        indent: { left: place.left, right: place.right, firstLine: 0 },
        align: 'center',
        mark: '<w:sz w:val="2"/><w:szCs w:val="2"/>',
      },
      runs: this.parts.picture(url, size, alt),
    };
  }

  // ── Contents and source indexes ─────────────────────────────────────────

  private entry(
    place: WordPlace,
    lead: string,
    pages: string,
    context: FlowContext,
    more: ParagraphProps = {},
  ): WordParagraph {
    const { style } = place;
    const { faces } = context.spans;
    const pagesWidth = faces.face(style.font, false, false).measure(pages) * style.size;
    const right = entryRight(style, pagesWidth);
    const room = context.width - place.right;
    const isUsual = room === this.context.width;
    return this.paragraph(
      { ...place, style: { ...style, right, align: 'left', keepTogether: true } },
      lead,
      {
        more: {
          ...(this.host?.has(place.name)
            ? { tabs: rightTab(room, true) }
            : isUsual
              ? {}
              : {
                  tabs: `<w:tab w:val="clear" w:pos="${twips(this.context.width)}"/>${rightTab(room, true)}`,
                }),
          ...more,
        },
      },
    );
  }

  private contents(
    node: MarkdownLeafDirective,
    context: FlowContext,
    place: WordPlace,
  ): WordBlock[] {
    const entries = context.contents(node);
    const hangs = contentsHang(entries, context);
    const { from, depth } = contentsLevels(node);
    const blocks = entries.map(({ heading, page }) => {
      const name = `toc-${heading.depth}`;
      const style = context.styles.get(name);
      const hang = hangs[heading.depth] ?? 0;
      const own: WordPlace = { ...place, name, style: { ...style, firstLine: 0 } };
      const bookmark = this.bookmark(heading.id);
      const base = this.base(name);
      const number = heading.number ? run(`${heading.number}\t`) : '';
      const words = this.inline(withoutNotesAndLinks(heading.node.children), own);
      const plain = runProps({ ...base, bold: false, italic: false }, base);
      const entry = this.entry(
        own,
        `<w:hyperlink w:anchor="${bookmark}" w:history="1">${number}${words}${run('\t', plain)}` +
          `${field(` PAGEREF ${bookmark} \\h `, run(page, plain), plain)}</w:hyperlink>`,
        page,
        context,
      );
      entry.props.indent = {
        ...entry.props.indent,
        left: place.left + style.left + hang,
        firstLine: heading.number ? -hang : 0,
      };
      return entry;
    });
    return inField(blocks, ` TOC \\o "${from}-${Math.max(from, depth)}" \\h \\z `);
  }

  private sourceIndex(
    node: MarkdownLeafDirective,
    context: FlowContext,
    place: WordPlace,
  ): WordBlock[] {
    const style = context.styles.get('citations');
    const passim = Number(node.attributes?.passim) || 0;
    return context.sources(node).flatMap((group) => {
      const own: WordPlace = { ...place, name: 'citations', style };
      const base = this.base('citations');
      const plain = runProps({ ...base, bold: false, italic: false }, base);
      const entries = group.sources.map(({ text, pages }) =>
        this.entry(
          own,
          `${this.inline(withoutNotesAndLinks(text), own)}${run('\t', plain)}${run(pages, plain)}`,
          pages,
          context,
        ),
      );
      const kind = this.kinds.get(group.kind);
      const title: WordPlace = {
        ...place,
        name: 'citations-heading',
        style: context.styles.get('citations-heading'),
      };
      return [
        ...(group.label === null ? [] : [this.paragraph(title, run(group.label))]),
        // A list that mixes kinds is none of Word's own, so Word leaves it alone.
        ...(kind === undefined
          ? entries
          : inField(entries, ` TOA \\c "${kind}"${passim ? ' \\p' : ''} `)),
      ];
    });
  }

  /** The number Word knows each kind of source by. */
  private sourceKinds(): Map<string | null, number> {
    const grouped = hasGroupedIndex(this.paper.doc.children);
    if (!grouped) return new Map([[null, 1]]);
    const stand: MarkdownLeafDirective = {
      type: 'leafDirective',
      name: 'citations',
      attributes: { group: 'kind' },
      children: [],
    };
    const groups = groupPaperSources(this.paper.sources, stand, this.paper.doc.frontmatter);
    return new Map(groups.map(({ kind }, index) => [kind, Math.min(index + 1, MOST_KINDS)]));
  }

  // ── Text ────────────────────────────────────────────────────────────────

  private inline(
    nodes: readonly MarkdownInlineNode[],
    place: WordPlace,
    look: Look = this.look(place),
  ): string {
    return this.runs(nodes, look, this.base(place.name));
  }

  /** Runs for inline nodes, over the look their paragraph's style gives. */
  runs(
    nodes: readonly MarkdownInlineNode[],
    look: Look,
    base: Look,
    text?: (value: string, props: string) => string,
  ): string {
    let out = '';
    const write = text ?? run;
    const wrap = (open: string, inside: () => void, close: string): void => {
      const before = out;
      out = '';
      inside();
      out = `${before}${open}${out}${close}`;
    };
    const sink: InlineSink = {
      text: (value, by) => {
        out += write(value, runProps(by, base, by.link ? 'Hyperlink' : undefined));
      },
      lineBreak: () => {
        out += '<w:r><w:br/></w:r>';
      },
      link: (node, by, inside) => {
        const fragment = linkFragment(node.url);
        if (fragment !== null) {
          const heading = this.byId.get(fragment);
          if (!heading) return inside(by);
          const anchor = this.bookmark(heading.id);
          return wrap(`<w:hyperlink w:anchor="${anchor}">`, () => inside(by), '</w:hyperlink>');
        }
        const id = this.parts.hyperlink(node.url);
        if (!id) return inside(by);
        wrap(
          `<w:hyperlink r:id="${id}">`,
          () => inside({ ...by, link: node.url }),
          '</w:hyperlink>',
        );
      },
      note: (identifier) => {
        out += this.noteMark(identifier);
      },
      cite: (node, by, inside) => {
        out += this.citation(node, by, base);
        inside(by);
      },
      reference: (node, by) => {
        const shown = this.reference(node, runProps(by, base));
        out += shown ?? '';
        return shown !== null;
      },
      image: (node, by) => {
        const props = runProps({ ...by, italic: true }, base);
        out += run(node.alt ? `[Image: ${node.alt}]` : '[Image]', props);
      },
      icon: (node, by) => {
        const glyph = fontAwesomeGlyph(node.family, node.name);
        if (!glyph) {
          out += run(`{[${node.token}]}`, runProps(by, base));
          return;
        }
        this.parts.useIcons(node.family);
        const font = escapeXml(fontAwesomeFace(node.family).typeface);
        out += run(
          glyph,
          `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>`,
        );
      },
    };
    walkInline(nodes, look, sink);
    return out;
  }

  /** Another heading's page, number or words, which Word keeps up to date. */
  private reference(node: MarkdownTextDirective, props: string): string | null {
    const heading = this.byId.get(referenceTarget(node));
    if (!heading) return null;
    const { layout } = this.laidOut;
    const place = layout.headings.find((known) => known.id === heading.id);
    const page = place ? layout.pages[place.page]!.label : '1';
    const shown = shownReference(node, heading, page);
    const bookmark = this.bookmark(heading.id);
    const show = node.attributes?.show;
    const instruction =
      show === 'page'
        ? ` PAGEREF ${bookmark} \\h `
        : show === 'text' || !heading.number
          ? ` REF ${bookmark} \\h `
          : ` REF ${bookmark} \\r \\h `;
    return field(instruction, run(shown, props), props);
  }

  /** The hidden mark by which Word's own source index finds a citation. */
  private citation(node: MarkdownTextDirective, look: Look, base: Look): string {
    const id = citationId(node);
    const source = this.sources.get(id);
    const kind = this.kinds.get(
      this.kinds.size === 1 && this.kinds.has(null) ? null : (source?.kind ?? null),
    );
    if (!source || kind === undefined) return '';
    // Inside an instruction, quotation marks and backslashes are escaped.
    const quoted = (text: string): string => text.replace(/[\\"]/g, '\\$&');
    const key = ` \\s "${quoted(id)}"`;
    if (this.citedSources.has(id)) {
      return fieldBegin() + instructionRun(` TA${key} `) + fieldEnd();
    }
    this.citedSources.add(id);
    const words = this.runs(
      withoutNotesAndLinks(source.text),
      { ...base, ...plainOf(look) },
      base,
      (text, props) => instructionRun(quoted(text), props),
    );
    return (
      fieldBegin() +
      instructionRun(' TA \\l "') +
      words +
      instructionRun(`"${key} \\c ${kind} `) +
      fieldEnd()
    );
  }

  // ── Notes ───────────────────────────────────────────────────────────────

  private noteMark(identifier: string): string {
    const number = this.paper.notes.numberFor(identifier);
    const style = '<w:rStyle w:val="FootnoteReference"/>';
    if (this.inNotes) {
      // Word allows no note on a note. Its number is text, and its words follow.
      if (!this.markedNotes.includes(identifier) && !this.nested.has(identifier)) {
        this.nested.add(identifier);
        this.nestedNotes.push(identifier);
      }
      return run(String(number), style);
    }
    if (!this.markedNotes.includes(identifier)) {
      this.markedNotes.push(identifier);
      return `<w:r><w:rPr>${style}</w:rPr><w:footnoteReference w:id="${this.noteId(number)}"/></w:r>`;
    }
    this.noteBookmarks.add(identifier);
    return field(` NOTEREF ${noteBookmark(number)} \\f \\h `, run(String(number), style), style);
  }

  private noteId(number: number): number {
    return number + (this.host?.note ?? 0);
  }

  /** The body with a bookmark on each note that is referred to more than once. */
  withNoteBookmarks(xml: string): string {
    let result = xml;
    for (const identifier of this.noteBookmarks) {
      const number = this.paper.notes.numberFor(identifier);
      const mark = `<w:footnoteReference w:id="${this.noteId(number)}"/></w:r>`;
      const at = result.indexOf(mark);
      if (at < 0) continue;
      const start = result.lastIndexOf('<w:r>', at);
      const id = this.nextBookmark++;
      result =
        `${result.slice(0, start)}<w:bookmarkStart w:id="${id}" w:name="${noteBookmark(number)}"/>` +
        `${result.slice(start, at + mark.length)}<w:bookmarkEnd w:id="${id}"/>` +
        result.slice(at + mark.length);
    }
    return result;
  }

  /** Every note the text refers to, each as `w:footnote`. */
  notes(width: number): string {
    this.inNotes = true;
    const definitions = new Map(
      this.paper.notes.ordered().map((note) => [note.identifier, note.definition]),
    );
    const place: WordPlace = {
      left: 0,
      right: 0,
      name: 'footnote',
      style: this.context.styles.get('footnote'),
      depth: 1,
    };
    const context = { ...this.context, width };
    const write = (identifier: string, number: string): WordBlock[] => {
      const blocks = this.settle(
        this.blocks(definitions.get(identifier)?.children ?? [], context, place),
      );
      const lead = `${number}${run(' ')}`;
      const first = blocks[0];
      if (first?.kind === 'paragraph') first.runs = lead + first.runs;
      else blocks.unshift(this.paragraph(place, lead));
      const nested = this.nestedNotes;
      this.nestedNotes = [];
      const style = '<w:rStyle w:val="FootnoteReference"/>';
      for (const id of nested) {
        blocks.push(...write(id, run(String(this.paper.notes.numberFor(id)), style)));
      }
      return blocks;
    };
    const own = '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>';
    const xml = this.markedNotes
      .map((identifier) => {
        const number = this.paper.notes.numberFor(identifier);
        return `<w:footnote w:id="${this.noteId(number)}">${storyXml(write(identifier, own), true)}</w:footnote>`;
      })
      .join('');
    this.inNotes = false;
    return xml;
  }
}

function noteBookmark(number: number): string {
  return `_RefNote${number}`;
}

/** What a citation's own surroundings don't pass on to the index. */
function plainOf(look: Look): Partial<Look> {
  return { link: undefined, target: undefined, script: null, strike: false, color: look.color };
}

/** The keys whose value differs. */
function changed<T extends object>(wanted: T, named: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(wanted) as Array<keyof T>) {
    if (wanted[key] !== named[key]) out[key] = wanted[key];
  }
  return out;
}

function hasGroupedIndex(nodes: readonly MarkdownNode[]): boolean {
  return nodes.some(
    (node) =>
      (isPaperLeaf(node, 'citations') &&
        (node.attributes?.group === 'kind' || Boolean(node.attributes?.kind))) ||
      ('children' in node &&
        Array.isArray(node.children) &&
        hasGroupedIndex(node.children as MarkdownNode[])),
  );
}

/** Paragraphs as what one field shows: it starts in the first and ends in the last. */
function inField(blocks: WordParagraph[], instruction: string): WordParagraph[] {
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  if (!first || !last) return blocks;
  first.runs = fieldStart(instruction) + first.runs;
  last.runs += fieldEnd();
  return blocks;
}

function tableXml(table: {
  left: number;
  widths: readonly number[];
  borders: string;
  margins: { left: number; right: number };
  rows: string;
}): string {
  const total = table.widths.reduce((sum, width) => sum + width, 0);
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${twips(total)}" w:type="dxa"/>` +
    `<w:tblInd w:w="${twips(table.left)}" w:type="dxa"/>` +
    (table.borders ? `<w:tblBorders>${table.borders}</w:tblBorders>` : '') +
    `<w:tblLayout w:type="fixed"/>` +
    `<w:tblCellMar><w:left w:w="${twips(table.margins.left)}" w:type="dxa"/>` +
    `<w:right w:w="${twips(table.margins.right)}" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${table.widths.map((width) => `<w:gridCol w:w="${twips(width)}"/>`).join('')}</w:tblGrid>` +
    `${table.rows}</w:tbl>`
  );
}
