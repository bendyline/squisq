/**
 * Reading a Word file with its pages: sections, styles, headings with numbers,
 * tables of contents, cited sources and references come back as the paper
 * settings and directives a document is written with.
 *
 * `import.ts` reads the words. This file decides what each paragraph is, which
 * style it is in, and what the pages look like.
 */

import {
  CITATION_KINDS_FRONTMATTER_KEY,
  HEADER_FOOTER_FRONTMATTER_KEYS,
  PAPER_LIST_NUMBERINGS,
  citationId,
  listLevelNumber,
  outlinePaperHeadings,
  paperFrontmatter,
  paperSectionAttributes,
  resolvePageSetup,
  resolvePaperStyles,
  usefulPage,
  type PageSetupInput,
  type PaperLevelNumber,
  type PaperStyle,
  type PaperStyleInput,
} from '@bendyline/squisq/doc';
import {
  stringifyMarkdown,
  type MarkdownBlockNode,
  type MarkdownBlockquote,
  type MarkdownCodeBlock,
  type MarkdownDocument,
  type MarkdownHeading,
  type MarkdownInlineNode,
  type MarkdownLeafDirective,
  type MarkdownLink,
  type MarkdownList,
  type MarkdownNode,
  type MarkdownTable,
  type MarkdownTextDirective,
} from '@bendyline/squisq/markdown';
import { LIST_STEP } from '../layout/flow.js';
import { NS_R } from '../ooxml/namespaces.js';
import { findDescendants, getElementTextContent } from './dom.js';
import { ImportLooks, isSpacer, type ParagraphLook } from './importLooks.js';
import { borderRule, pageBorderRules, type MarginMarks, type MarginPage } from './importMargins.js';
import { counted, type DocxLosses } from './losses.js';
import {
  plainName,
  sectionPage,
  wordChild,
  wordChildren,
  wordElements,
  wordValue,
  type TemplateStyle,
  type WordTemplate,
} from './paper/template.js';

/** A header or footer: its words, and what it draws in the margins. */
export interface RunningStory {
  root: Element;
  source: string | null;
  marks: MarginMarks;
}

/** What `import.ts` does for this file. */
export interface PaperTools {
  /** A paragraph's words. */
  runs(paragraph: Element): Promise<MarkdownInlineNode[]>;
  /** How deep in a list a paragraph is, or null when it is in none. */
  listDepth(paragraph: Element): number | null;
  list(elements: Element[]): Promise<{ node: MarkdownList; consumed: number }>;
  table(table: Element): Promise<MarkdownTable | null>;
  /** The alert that a table of one cell is, if it is one. */
  alert(table: Element): Promise<MarkdownBlockquote | null>;
  isQuote(styleId: string): boolean;
  isCode(styleId: string): boolean;
  running(relationship: string, page: MarginPage): Promise<RunningStory | null>;
  /** Text with the formatting of a run. */
  formatted(text: string, runProps: Element | null): MarkdownInlineNode[];
  /** Keep in mind which node a paragraph or table became. */
  note(element: Element, node: MarkdownNode): void;
  losses: DocxLosses;
}

/** One paragraph or table, or the part of a paragraph on one side of a page break. */
interface Piece {
  element: Element;
  /** What it is in the file. */
  origin: Element;
  breakBefore: boolean;
  /** The section that ends with it. */
  section?: Element;
  /** Nothing is left of the paragraph after its last page break, and Word shows no line for it. */
  isGone?: boolean;
}

type Role =
  | { kind: 'heading'; depth: 1 | 2 | 3 | 4 | 5 | 6; isUnlisted: boolean }
  | { kind: 'list'; depth: number }
  | { kind: 'task' | 'quote' | 'code' | 'signature' | 'picture' | 'rule' | 'spacer' | 'text' };

type Sorted = Role & { found: ParagraphLook };

/** Pieces that show what one field works out: a table of contents, or a list of sources. */
interface Region {
  from: number;
  to: number;
  instruction: string;
}

interface SectionPart {
  pieces: Piece[];
  page: PageSetupInput;
  blocks: MarkdownBlockNode[];
}

/** The names Word gives its first kinds of source. */
const WORD_KINDS = [
  'Cases',
  'Statutes',
  'Other authorities',
  'Rules',
  'Treatises',
  'Regulations',
  'Constitutional provisions',
];

const EMPTY = '\u00a0';
const COLUMN_BREAK = '+++';

export class PaperImport {
  /** What the words being read look like by their style, which their own formatting is set against. */
  base = { bold: false, italic: false };
  private readonly looks: ImportLooks;
  private readonly sorted = new Map<Element, Sorted>();
  /** The heading each bookmark is at. */
  private readonly bookmarks = new Map<string, Element>();
  private readonly headingNodes = new Map<Element, MarkdownHeading>();
  private readonly references: Array<{
    node: MarkdownTextDirective | MarkdownLink;
    bookmark: string;
  }> = [];
  private readonly citations = new Map<
    MarkdownTextDirective,
    { long: MarkdownInlineNode[]; short: string }
  >();
  /** Headings of the lists of sources, by the number Word knows each kind by. */
  private readonly kindLabels = new Map<number, string>();
  private plainFields = 0;

  constructor(
    private readonly template: WordTemplate,
    private readonly tools: PaperTools,
  ) {
    this.looks = new ImportLooks(template.styles);
  }

  // ── The document ────────────────────────────────────────────────────────

  async read(
    body: Element,
    notes: readonly Element[],
  ): Promise<{
    blocks: MarkdownBlockNode[];
    frontmatter: NonNullable<MarkdownDocument['frontmatter']>;
  }> {
    const parts = await this.sections(this.pieces(Array.from(body.children)));
    for (const { pieces, page } of parts) this.sort(pieces, 'body', Boolean(page.lineNumbers));
    for (const note of notes) {
      for (const paragraph of wordChildren(note, 'p')) {
        this.looks.vote('footnote', paragraph, this.looks.of(paragraph));
      }
    }
    for (const part of parts) part.blocks = await this.convert(part.pieces, 'body');

    for (const kind of ['body', 'footnote', 'table']) this.looks.main(kind);
    // Where these stand on the page is none of their style's doing.
    for (const kind of ['header', 'footer', 'line-number']) this.looks.letters(kind);
    const styles = this.looks.settings();
    const { blocks, page } = this.assemble(parts, styles);
    const { header, footer, ...rest } = page;
    const frontmatter = {
      ...paperFrontmatter({ page: rest, styles }),
      ...(header ? { [HEADER_FOOTER_FRONTMATTER_KEYS.header]: header } : {}),
      ...(footer ? { [HEADER_FOOTER_FRONTMATTER_KEYS.footer]: footer } : {}),
      ...this.kindSettings(),
    };
    this.tellLosses();
    return { blocks, frontmatter };
  }

  /** Point links and references at their headings, now that every heading has its place. */
  finish(doc: MarkdownDocument): void {
    const styles = resolvePaperStyles(new Map(Object.entries(this.looks.settings())));
    const ids = new Map(outlinePaperHeadings(doc, styles).map(({ node, id }) => [node, id]));
    for (const { node, bookmark } of this.references) {
      const id = ids.get(this.headingNodes.get(this.bookmarks.get(bookmark)!)!);
      if (!id) continue;
      if (node.type === 'link') node.url = `#${id}`;
      else node.attributes = { ...node.attributes, to: id };
    }
  }

  private tellLosses(): void {
    const { losses } = this.tools;
    losses.add(
      'hand-formatting',
      this.looks.lost,
      (count) => `${counted(count, 'paragraph')} formatted by hand in a way that was left out.`,
    );
    losses.add(
      'fields',
      this.plainFields,
      (count) =>
        `${counted(count, 'field')} read as plain text, which no longer changes by itself.`,
    );
  }

  // ── Pieces ──────────────────────────────────────────────────────────────

  /** A story's paragraphs and tables, without what only wraps them. */
  private pieces(elements: readonly Element[]): Piece[] {
    const out: Piece[] = [];
    let waiting: string[] = [];
    const walk = (element: Element): void => {
      switch (element.localName) {
        case 'p': {
          for (const mark of findDescendants(element, 'bookmarkStart')) {
            waiting.push(wordValue(mark, 'name') ?? '');
          }
          const added = this.splitAtBreaks(element);
          for (const name of waiting) this.bookmarks.set(name, added[added.length - 1]!.element);
          waiting = [];
          out.push(...added);
          break;
        }
        case 'tbl':
          out.push({ element, origin: element, breakBefore: false });
          break;
        case 'bookmarkStart':
          waiting.push(wordValue(element, 'name') ?? '');
          break;
        case 'sdt':
          Array.from(wordChild(element, 'sdtContent')?.children ?? []).forEach(walk);
          break;
        case 'AlternateContent': {
          const choice = Array.from(element.children)[0];
          Array.from(choice?.children ?? []).forEach(walk);
          break;
        }
        case 'ins':
        case 'moveTo':
        case 'customXml':
        case 'smartTag':
          Array.from(element.children).forEach(walk);
          break;
        default:
          break;
      }
    };
    elements.forEach(walk);
    return out;
  }

  /** A paragraph cut wherever it breaks the page. */
  private splitAtBreaks(paragraph: Element): Piece[] {
    const props = wordChild(paragraph, 'pPr');
    const before = wordChild(props, 'pageBreakBefore');
    const section = wordChild(props, 'sectPr');
    const breaksBefore =
      Boolean(before) && !['0', 'false', 'off'].includes(wordValue(before) ?? '');
    const isBreak = (element: Element): boolean => wordValue(element, 'type') === 'page';
    const count = wordElements(paragraph, 'br').filter(isBreak).length;
    const pieces: Piece[] = [];
    for (let index = 0; index <= count; index++) {
      const element = count === 0 ? paragraph : (paragraph.cloneNode(true) as Element);
      if (count > 0) {
        const marks = wordElements(element, 'br').filter(isBreak);
        const [start, end] = [marks[index - 1], marks[index]];
        if (end) cut(end, element, 'nextSibling');
        if (start) cut(start, element, 'previousSibling');
      }
      pieces.push({ element, origin: paragraph, breakBefore: index > 0 || breaksBefore });
    }
    if (section) pieces[pieces.length - 1]!.section = section;
    if (count === 0) return pieces;
    const kept = withoutEmpties(pieces);
    const last = kept[kept.length - 1]!;
    if (isEmpty(last.element)) last.isGone = true;
    return kept;
  }

  // ── Sections ────────────────────────────────────────────────────────────

  private async sections(pieces: readonly Piece[]): Promise<SectionPart[]> {
    const groups: Array<{ pieces: Piece[]; section: Element | undefined }> = [];
    let open: Piece[] = [];
    for (const piece of pieces) {
      open.push(piece);
      if (!piece.section) continue;
      groups.push({ pieces: open, section: piece.section });
      open = [];
    }
    const { section: last } = this.template;
    groups.push({ pieces: open, section: last });

    const parts: SectionPart[] = [];
    let stories: ReadonlyMap<string, string> = new Map();
    let joined = 0;
    let columns = 0;
    for (const group of groups) {
      stories = storiesOf(group.section, stories);
      if (Number(wordValue(wordChild(group.section, 'cols'), 'num') ?? 1) > 1) columns++;
      const isSamePage = wordValue(wordChild(group.section, 'type')) === 'continuous';
      if (isSamePage && parts.length > 0) {
        parts[parts.length - 1]!.pieces.push(...group.pieces);
        const page = await this.page(group.section, stories);
        if (JSON.stringify(page) !== JSON.stringify(parts[parts.length - 1]!.page)) joined++;
        continue;
      }
      parts.push({
        pieces: group.pieces,
        page: await this.page(group.section, stories),
        blocks: [],
      });
    }
    const { losses } = this.tools;
    losses.add(
      'columns',
      columns,
      (count) => `${counted(count, 'section')} set in columns, which became one.`,
    );
    losses.add(
      'sections',
      joined,
      (count) =>
        `${counted(count, 'section')} joined to the one before, which it shares a page with.`,
    );
    losses.add(
      'line-numbering',
      groups.filter(({ section }) => wordChild(section, 'lnNumType')).length,
      (count) => `${counted(count, 'section')} numbered by lines of text, which was left out.`,
    );
    return parts;
  }

  /** What the pages of a section look like. */
  private async page(
    section: Element | undefined,
    stories: ReadonlyMap<string, string>,
  ): Promise<PageSetupInput> {
    const own = sectionPage(section);
    const place = resolvePageSetup(own, 12);
    const story = async (kind: 'header' | 'footer', type: string): Promise<RunningStory | null> => {
      const id = stories.get(`${kind} ${type}`);
      const found = id ? await this.tools.running(id, place) : null;
      if (found && !this.heard.has(found.root)) {
        this.heard.add(found.root);
        for (const paragraph of wordElements(found.root, 'p')) {
          if (!getElementTextContent(paragraph).trim()) continue;
          this.looks.vote(kind, paragraph, this.looks.of(paragraph));
        }
        const number = found.marks.numbers?.paragraphs[0];
        if (number) this.looks.vote('line-number', number, this.looks.of(number));
      }
      return found;
    };
    const header = await story('header', 'default');
    const footer = await story('footer', 'default');
    const page: PageSetupInput = {
      ...own,
      header: header?.source || null,
      footer: footer?.source || null,
      lineNumbers: this.lineNumbers(header?.marks ?? footer?.marks),
      rules: {
        left: 'none',
        right: 'none',
        header: 'none',
        footer: 'none',
        ...pageBorderRules(section),
        ...footer?.marks.rules,
        ...header?.marks.rules,
      },
    };
    const title = wordChild(section, 'titlePg');
    if (title && !['0', 'false', 'off'].includes(wordValue(title) ?? '')) {
      const first = {
        firstHeader: (await story('header', 'first'))?.source || null,
        firstFooter: (await story('footer', 'first'))?.source || null,
      };
      if (first.firstHeader !== page.header) page.firstHeader = first.firstHeader;
      if (first.firstFooter !== page.footer) page.firstFooter = first.firstFooter;
    }
    const start = Number.parseInt(wordValue(wordChild(section, 'pgNumType'), 'start') ?? '', 10);
    if (Number.isInteger(start)) page.start = start;
    return page;
  }

  private readonly heard = new Set<Element>();

  private lineNumbers(marks: MarginMarks | undefined): PageSetupInput['lineNumbers'] {
    if (!marks?.numbers) return null;
    const { count, paragraphs } = marks.numbers;
    const { look } = this.looks.of(paragraphs[0]!);
    const apart = paragraphs.length > 1 ? Math.max(look.before, look.after) : 0;
    return { count, pitch: Math.round((look.line + apart) * 20) / 20 };
  }

  /**
   * The sections as blocks. What most documents have only once, one kind of
   * page, is the document's own; others stand in a `:::section`.
   */
  private assemble(
    parts: readonly SectionPart[],
    styles: Readonly<Record<string, PaperStyleInput>>,
  ): { blocks: MarkdownBlockNode[]; page: PageSetupInput } {
    const filled = parts.filter((part, index) => part.blocks.length > 0 || index === 0);
    if (filled.length === 1) return { blocks: filled[0]!.blocks, page: filled[0]!.page };

    const {
      start: _start,
      firstHeader: _header,
      firstFooter: _footer,
      ...base
    } = filled[filled.length - 1]!.page;
    const over = { ...base, header: base.header ?? null, footer: base.footer ?? null };
    const line = resolvePaperStyles(new Map(Object.entries(styles))).get('body').line;
    let isOpen = false;
    const blocks = filled.flatMap((part): MarkdownBlockNode[] => {
      const attributes = paperSectionAttributes(usefulPage(part.page, line, over));
      const isNeeded = Object.keys(attributes).length > 0 || isOpen;
      isOpen = !isNeeded;
      if (!isNeeded) return part.blocks;
      return [{ type: 'containerDirective', name: 'section', attributes, children: part.blocks }];
    });
    return { blocks, page: base };
  }

  // ── What each paragraph is ──────────────────────────────────────────────

  private sort(pieces: readonly Piece[], base: 'body' | 'box', isNumbered: boolean): void {
    const regions = this.regions(pieces);
    for (const region of regions) this.noteKind(region, pieces);
    pieces.forEach((piece, index) => {
      const { element } = piece;
      if (regions.some(({ from, to }) => index >= from && index <= to)) return;
      if (element.localName === 'tbl') {
        this.sortTable(element, isNumbered);
        return;
      }
      const role = this.roleOf(element);
      const before = pieces[index - 1]?.element;
      const loose = new Set<'before' | 'after' | 'line' | 'left' | 'firstLine'>();
      // Space that keeps lines level with the margin numbers, or off a table.
      if (isNumbered || (before && (before.localName === 'tbl' || isSpacer(before)))) {
        loose.add('before');
      }
      if (index === pieces.length - 1 || piece.section) loose.add('after');
      if (base === 'box') {
        if (index === 0) loose.add('before');
        if (index === pieces.length - 1) loose.add('line');
      }
      if (piece.breakBefore) loose.add('before');
      if (role.kind === 'list') {
        // Only the last item has the space that is after the list.
        const next = pieces[index + 1]?.element;
        if (next?.localName === 'p' && this.tools.listDepth(next) !== null) loose.add('after');
      }
      const found = this.looks.of(element, loose);
      if (role.kind === 'list') {
        const step = role.depth * LIST_STEP;
        found.look.left = Math.max(0, found.look.left - step);
      }
      this.sorted.set(element, { ...role, found });
      const kind = kindOf(role, base);
      if (kind) this.looks.vote(kind, element, found);
    });
  }

  private sortTable(table: Element, isNumbered: boolean): void {
    if (isColumnsBox(table)) {
      for (const cell of cellsOf(table)) {
        this.sort(this.pieces(Array.from(cell.children)), 'box', isNumbered);
      }
      return;
    }
    for (const paragraph of wordElements(table, 'p')) {
      const loose = ['before', 'after', 'align', 'keepWithNext', 'bold'] as const;
      this.looks.vote('table', paragraph, this.looks.of(paragraph, loose));
    }
  }

  private roleOf(paragraph: Element): Role {
    const props = wordChild(paragraph, 'pPr');
    const styleId = wordValue(wordChild(props, 'pStyle'));
    const style = this.template.styles.find(styleId);
    if (isSpacer(paragraph)) return { kind: 'spacer' };
    const text = getElementTextContent(paragraph);
    if (!text.trim()) {
      if (hasPicture(paragraph)) return { kind: 'picture' };
      const borders = wordChild(props, 'pBdr');
      const isRuled = ['top', 'bottom'].some(
        (side) => borderRule(wordChild(borders, side)) !== 'none',
      );
      if (isRuled && wordElements(paragraph, 't').length === 0) return { kind: 'rule' };
    }
    const heading = style && headingOf(style, this.template, props);
    if (heading) return { kind: 'heading', ...heading };
    const depth = this.tools.listDepth(paragraph);
    if (depth !== null) return { kind: 'list', depth };
    if (/^[☐☑☒]\s/.test(text)) return { kind: 'task' };
    if (styleId && this.tools.isCode(styleId)) return { kind: 'code' };
    if (
      styleId &&
      (this.tools.isQuote(styleId) || /^block (text|quote)$/i.test(style?.name ?? ''))
    ) {
      return { kind: 'quote' };
    }
    if (style?.name.toLowerCase() === 'signature') return { kind: 'signature' };
    return { kind: 'text' };
  }

  // ── Blocks ──────────────────────────────────────────────────────────────

  private async convert(
    pieces: readonly Piece[],
    base: 'body' | 'box',
  ): Promise<MarkdownBlockNode[]> {
    const out: Array<{ node: MarkdownBlockNode; style: string | null }> = [];
    const regions = this.regions(pieces);
    let isGrouped = false;
    const add = (
      piece: Piece | null,
      node: MarkdownBlockNode,
      style: string | null = null,
    ): void => {
      if (piece) this.tools.note(piece.origin, node);
      out.push({ node, style });
    };
    for (let index = 0; index < pieces.length; index++) {
      const piece = pieces[index]!;
      const { element } = piece;
      if (piece.breakBefore) add(null, leaf('page-break'));
      const region = regions.find(({ from }) => from === index);
      if (region) {
        const last = out[out.length - 1]?.node;
        const isMore = last && isLeaf(last, 'citations');
        const node = isMore ? last : this.regionLeaf(region, pieces);
        if (!isMore) add(piece, node);
        for (let at = region.from; at <= region.to; at++) this.tools.note(pieces[at]!.origin, node);
        index = region.to;
        continue;
      }
      if (element.localName === 'tbl') {
        const node = await this.table(element);
        if (node) add(piece, node);
        continue;
      }
      const sorted = this.sorted.get(element)!;
      const { found } = sorted;
      switch (sorted.kind) {
        case 'spacer':
          break;
        case 'rule':
          add(piece, { type: 'thematicBreak' });
          break;
        case 'picture':
          add(piece, { type: 'paragraph', children: await this.words(element, found) });
          break;
        case 'heading': {
          const node = await this.heading(element, sorted, this.startsRegion(regions, index + 1));
          if (node) add(piece, node);
          break;
        }
        case 'list': {
          const run = this.stretch(pieces, index, regions);
          const { node, consumed, numbering } = await this.list(run);
          add(
            piece,
            numbering
              ? {
                  type: 'containerDirective',
                  name: 'style',
                  attributes: numbering,
                  children: [node],
                }
              : node,
          );
          for (const each of run.slice(0, consumed)) this.tools.note(each.origin, node);
          index += Math.max(1, consumed) - 1;
          break;
        }
        case 'task': {
          const last = out[out.length - 1]?.node;
          const list: MarkdownList =
            last?.type === 'list' && isTaskList(last)
              ? last
              : { type: 'list', ordered: false, children: [] };
          const children = withoutBox(await this.words(element, found));
          list.children.push({
            type: 'listItem',
            checked: !getElementTextContent(element).startsWith('☐'),
            children: [{ type: 'paragraph', children }],
          });
          if (list === last) this.tools.note(piece.origin, list);
          else add(piece, list);
          break;
        }
        case 'quote': {
          this.looks.check('quote', found);
          const children = await this.words(element, found);
          if (children.length === 0) break;
          const last = out[out.length - 1]?.node;
          const isMore =
            pieces[index - 1] && this.sorted.get(pieces[index - 1]!.element)?.kind === 'quote';
          if (isMore && last?.type === 'blockquote' && !piece.breakBefore) {
            last.children.push({ type: 'paragraph', children });
            this.tools.note(piece.origin, last);
          } else {
            add(piece, { type: 'blockquote', children: [{ type: 'paragraph', children }] });
          }
          break;
        }
        case 'code': {
          this.looks.check('code', { ...found, loose: new Set(['before', 'after', 'widows']) });
          const value = getElementTextContent(element).replace(/\u00a0/g, ' ');
          const last = out[out.length - 1]?.node;
          const isMore =
            pieces[index - 1] && this.sorted.get(pieces[index - 1]!.element)?.kind === 'code';
          if (isMore && last?.type === 'code') {
            last.value += `\n${value}`;
            this.tools.note(piece.origin, last);
          } else add(piece, { type: 'code', value } satisfies MarkdownCodeBlock);
          break;
        }
        case 'signature': {
          const run = this.stretch(pieces, index, regions).filter((each, at, all) =>
            all.slice(0, at + 1).every((one) => this.sorted.get(one.element)?.kind === 'signature'),
          );
          for (const { node, used } of await this.signatures(run)) {
            add(used[0]!, node, node.type === 'paragraph' ? 'signature' : null);
            for (const each of used) this.tools.note(each.origin, node);
          }
          index += run.length - 1;
          break;
        }
        default: {
          const children = await this.words(element, found);
          const isBlank = children.length === 0;
          // Empty paragraphs at the end of a section show nothing.
          if (piece.isGone || (isBlank && this.isRestBlank(pieces, index))) break;
          const style = this.looks.styleFor(base, found);
          if (style) isGrouped = true;
          add(
            piece,
            { type: 'paragraph', children: isBlank ? [{ type: 'text', value: EMPTY }] : children },
            style,
          );
        }
      }
    }
    if (!isGrouped && !out.some(({ style }) => style)) return out.map(({ node }) => node);
    return inStyles(out);
  }

  private isRestBlank(pieces: readonly Piece[], index: number): boolean {
    return pieces
      .slice(index)
      .every(
        ({ element, breakBefore }, at) =>
          element.localName === 'p' && isEmpty(element) && (at === 0 || !breakBefore),
      );
  }

  private startsRegion(regions: readonly Region[], index: number): boolean {
    return regions.some(
      ({ from, instruction }) => from === index && /^\s*TOC\b/i.test(instruction),
    );
  }

  /** The paragraphs from `index` on, up to a table, a field or a page break. */
  private stretch(pieces: readonly Piece[], index: number, regions: readonly Region[]): Piece[] {
    const out: Piece[] = [];
    for (let at = index; at < pieces.length; at++) {
      const piece = pieces[at]!;
      if (piece.element.localName !== 'p' || regions.some(({ from }) => from === at)) break;
      if (at > index && piece.breakBefore) break;
      out.push(piece);
    }
    return out;
  }

  private async words(element: Element, { look }: ParagraphLook): Promise<MarkdownInlineNode[]> {
    this.base = { bold: look.bold, italic: look.italic };
    const nodes = joinTags(await this.tools.runs(element));
    this.base = { bold: false, italic: false };
    return nodes;
  }

  private async heading(
    element: Element,
    { depth, isUnlisted, found }: Extract<Role, { kind: 'heading' }> & { found: ParagraphLook },
    isContentsTitle: boolean,
  ): Promise<MarkdownHeading | null> {
    const children = await this.words(element, found);
    if (children.length === 0) return null;
    const kind = `heading-${depth}`;
    const main = this.looks.main(kind)!;
    // Without its number a heading may stand elsewhere too.
    const isUnnumbered = main.number !== null && found.look.number === null;
    const loose = new Set(found.loose);
    if (isUnnumbered) for (const key of ['number', 'numberText'] as const) loose.add(key);
    this.looks.check(kind, { ...found, loose });
    const classes = isContentsTitle
      ? []
      : [...(isUnnumbered ? ['unnumbered'] : []), ...(isUnlisted ? ['unlisted'] : [])];
    const node: MarkdownHeading = {
      type: 'heading',
      depth,
      children,
      ...(classes.length > 0 ? { attributes: { classes } } : {}),
    };
    this.headingNodes.set(element, node);
    return node;
  }

  private async list(run: readonly Piece[]): Promise<{
    node: MarkdownList;
    consumed: number;
    /** For a `:::style` around it, when it isn't numbered as the document's lists are. */
    numbering: Record<string, string> | null;
  }> {
    const { node, consumed } = await this.tools.list(run.map(({ element }) => element));
    const items = run.slice(0, consumed).flatMap(({ element }) => {
      const sorted = this.sorted.get(element);
      return sorted?.kind === 'list' ? [sorted] : [];
    });
    for (const { found } of items) {
      // How it counts is said for the whole list below.
      const loose = new Set<keyof PaperStyle>([...found.loose, 'number', 'numberText']);
      this.looks.check('list', { ...found, loose });
    }
    const inner = items.slice(0, -1);
    // Space between its items is what blank lines between them stand for.
    node.spread =
      inner.length > 0 && inner.every(({ found }) => found.space > 0 && !isContextual(found));
    for (const item of node.children) item.spread = node.spread;
    return { node, consumed, numbering: this.listNumbering(items) };
  }

  private listNumbering(
    items: ReadonlyArray<{ depth: number; found: ParagraphLook }>,
  ): Record<string, string> | null {
    const levels = new Map<number, PaperLevelNumber>();
    for (const { depth, found } of items) {
      const { number, numberText } = found.look;
      if (number && !levels.has(depth)) levels.set(depth, { number, numberText });
    }
    const isAs = (numberAt: (depth: number) => PaperLevelNumber): boolean =>
      [...levels].every(([depth, own]) => {
        const { number, numberText } = numberAt(depth);
        return own.number === number && own.numberText === numberText;
      });
    const usual = this.looks.main('list');
    const all: PaperLevelNumber = usual?.number ? usual : { number: 'decimal', numberText: '#.' };
    if (isAs(() => all)) return null;
    const known = PAPER_LIST_NUMBERINGS.find((each) =>
      isAs((depth) => listLevelNumber(each, depth)),
    );
    if (known) return { numbering: known };
    // A form of its own, such as (a), needs a style. One is all that a list can name.
    const first = levels.get(Math.min(...levels.keys()))!;
    if (!isAs(() => first)) this.looks.lost++;
    return { name: this.looks.numberStyle(first) };
  }

  private async table(table: Element): Promise<MarkdownBlockNode | null> {
    const alert = await this.tools.alert(table);
    if (alert) return alert;
    if (isColumnsBox(table)) return this.columnsBox(table);
    const node = await this.tools.table(table);
    if (!node) return null;
    const rows = wordChildren(table, 'tr').map((row) => wordChildren(row, 'tc'));
    const width = Math.max(...rows.map((row) => row.length));
    const align = Array.from({ length: width }, (_, column) => {
      const cells = rows.slice(rows.length > 1 ? 1 : 0).map((row) => row[column]);
      const found = new Set(
        cells.map((cell) => {
          const paragraph = wordChild(cell, 'p');
          return paragraph ? this.looks.of(paragraph).look.align : 'left';
        }),
      );
      const [only] = found;
      return found.size === 1 && only !== 'justify' ? only! : null;
    });
    if (align.some((each) => each !== null && each !== 'left')) node.align = align;
    for (const cell of node.children[0]?.children ?? []) {
      // The first row of a table is bold anyway.
      cell.children = cell.children.flatMap((child) =>
        child.type === 'strong' ? child.children : [child],
      );
    }
    return node;
  }

  private async columnsBox(table: Element): Promise<MarkdownBlockNode> {
    const cells = cellsOf(table);
    const children: MarkdownBlockNode[] = [];
    for (const [index, cell] of cells.entries()) {
      if (index > 0) {
        children.push({ type: 'paragraph', children: [{ type: 'text', value: COLUMN_BREAK }] });
      }
      const pieces = this.pieces(Array.from(cell.children));
      children.push(...(await this.convert(pieces, 'box')));
    }
    const attributes: Record<string, string> = {};
    const sides = (['top', 'right', 'bottom', 'left'] as const).filter((side) =>
      isRuled(table, cells[0]!, side),
    );
    if (sides.length > 0) attributes.border = sides.length === 4 ? 'box' : sides.join(' ');
    const widths = widthsOf(table, cells);
    if (widths && widths.some((width) => Math.abs(width - widths[0]!) > 1)) {
      const total = widths.reduce((sum, width) => sum + width, 0);
      attributes.widths = widths
        .map((width) => Math.round((width / total) * 10000) / 100)
        .join(' ');
    }
    return { type: 'containerDirective', name: 'columns-box', attributes, children };
  }

  /** Paragraphs in the signature style as the blocks to sign that they are. */
  private async signatures(
    run: readonly Piece[],
  ): Promise<Array<{ node: MarkdownBlockNode; used: Piece[] }>> {
    const isLine = (piece: Piece | undefined): boolean =>
      Boolean(piece) && isSigningLine(piece!.element);
    const isGap = (piece: Piece | undefined): boolean =>
      Boolean(piece) && !isLine(piece) && isEmpty(piece!.element);
    /** Where the signature with its line at `at` starts: at the gap above, or the date above that. */
    const startOf = (at: number, from: number): number => {
      if (at - 1 < from || !isGap(run[at - 1])) return at;
      const date = run[at - 2];
      const isDate =
        at - 2 >= from &&
        date &&
        !isGap(date) &&
        !isLine(date) &&
        this.leftOf(date) < this.leftOf(run[at]!);
      return isDate ? at - 2 : at - 1;
    };
    const out: Array<{ node: MarkdownBlockNode; used: Piece[] }> = [];
    const lines = run.flatMap((piece, index) => (isLine(piece) ? [index] : []));
    let from = 0;
    for (const [index, at] of lines.entries()) {
      const start = startOf(at, from);
      for (const piece of run.slice(from, start)) out.push(await this.signatureLine(piece));
      const next = lines[index + 1];
      const end = next === undefined ? run.length : startOf(next, at + 1);
      const attributes: Record<string, string> = {};
      const words = run.slice(at + 1, end);
      const text = (piece: Piece): string => getElementTextContent(piece.element).trim();
      const isPlain = async (piece: Piece): Promise<boolean> =>
        (await this.tools.runs(piece.element)).every((node) => node.type === 'text');
      const [name, title] = words;
      let taken = 0;
      if (name && text(name) && (await isPlain(name))) {
        attributes.name = text(name);
        taken = 1;
        if (title && text(title) && (await isPlain(title))) {
          attributes.title = text(title);
          taken = 2;
        }
      }
      if (start === at - 2) attributes.date = text(run[start]!);
      const label = text(run[at]!);
      if (label) attributes.label = label;
      const children: MarkdownBlockNode[] = [];
      for (const piece of words.slice(taken)) children.push((await this.signatureLine(piece)).node);
      out.push({
        node: { type: 'containerDirective', name: 'signature', attributes, children },
        used: run.slice(start, end),
      });
      from = end;
    }
    for (const piece of run.slice(from)) out.push(await this.signatureLine(piece));
    const look = this.template.styles.named('signature');
    if (look) {
      this.looks.use('signature', this.looks.ofStyle(look));
    }
    return out;
  }

  private leftOf(piece: Piece): number {
    return this.looks.of(piece.element).look.left;
  }

  private async signatureLine(piece: Piece): Promise<{ node: MarkdownBlockNode; used: Piece[] }> {
    const children = await this.words(piece.element, this.looks.of(piece.element));
    return {
      node: {
        type: 'paragraph',
        children: children.length > 0 ? children : [{ type: 'text', value: EMPTY }],
      },
      used: [piece],
    };
  }

  // ── Contents and sources ────────────────────────────────────────────────

  private regionLeaf(
    { from, to, instruction }: Region,
    pieces: readonly Piece[],
  ): MarkdownLeafDirective {
    const inside = pieces.slice(from, to + 1);
    if (/^\s*TOC\b/i.test(instruction)) {
      const [, first = '1', last = '3'] = /\\o\s+"?(\d)\s*-\s*(\d)/.exec(instruction) ?? [];
      for (const { element } of inside) this.useStyleOf(element, /^toc ([1-6])$/i, 'toc');
      return leaf('toc', {
        ...(first === '1' ? {} : { from: first }),
        ...(last === '3' ? {} : { depth: last }),
      });
    }
    for (const { element } of inside) {
      this.useStyleOf(element, /^table of authorities$/i, 'citations');
      this.useStyleOf(element, /^toa heading$/i, 'citations-heading');
    }
    return leaf('citations', {
      ...(this.kindLabels.size > 0 ? { group: 'kind' } : {}),
      // Word writes "passim" from the fifth page on.
      ...(/\\p\b/.test(instruction) ? { passim: '5' } : {}),
    });
  }

  /** Take over the look of the Word style a paragraph of a field is in. */
  private useStyleOf(element: Element, known: RegExp, name: string): void {
    const style = this.template.styles.find(
      wordValue(wordChild(wordChild(element, 'pPr'), 'pStyle')),
    );
    const match = style && known.exec(style.name);
    if (!match) return;
    const own = this.looks.ofStyle(style);
    // Entries hang by the width of their numbers, which the layout works out itself.
    const hang = name === 'toc' ? Math.min(0, own.firstLine) : 0;
    this.looks.use(match[1] ? `${name}-${match[1]}` : name, {
      ...own,
      left: own.left + hang,
      firstLine: own.firstLine - hang,
    });
  }

  private regions(pieces: readonly Piece[]): Region[] {
    return regionsOf(pieces).map((found) => {
      // Word often ends the field in a paragraph of its own, which shows as an empty line.
      const isLonger = found.to > found.from && isEmpty(pieces[found.to]!.element);
      const region = isLonger ? { ...found, to: found.to - 1 } : found;
      const isTitled =
        /^\s*TOA\b/i.test(region.instruction) && this.isKindTitle(pieces[region.from - 1]);
      return isTitled ? { ...region, from: region.from - 1 } : region;
    });
  }

  private isKindTitle(piece: Piece | undefined): boolean {
    const style = wordValue(wordChild(wordChild(piece?.element, 'pPr'), 'pStyle'));
    return Boolean(style) && /^toa heading$/i.test(this.template.styles.find(style)?.name ?? '');
  }

  /** The heading of a list of sources names its kind. */
  private noteKind({ from, to, instruction }: Region, pieces: readonly Piece[]): void {
    const kind = Number(/^\s*TOA\b.*?\\c\s+"?(\d+)/i.exec(instruction)?.[1]);
    if (!kind) return;
    const title = pieces.slice(from, to + 1).find((piece) => this.isKindTitle(piece));
    const label = title && getElementTextContent(title.element).trim();
    if (label) this.kindLabels.set(kind, label);
  }

  private kindName(kind: number): string {
    return plainName(this.kindLabels.get(kind) ?? WORD_KINDS[kind - 1] ?? `kind ${kind}`);
  }

  private kindSettings(): Record<string, Record<string, string>> {
    if (this.kindLabels.size === 0) return {};
    return {
      [CITATION_KINDS_FRONTMATTER_KEY]: Object.fromEntries(
        [...this.kindLabels].map(([kind, label]) => [this.kindName(kind), label]),
      ),
    };
  }

  // ── Fields among the words ──────────────────────────────────────────────

  /** What a field stands for, or null when the words it shows are all there is to it. */
  field(
    instruction: string,
    shown: string,
    elements: readonly Element[],
  ): MarkdownInlineNode | null {
    const [, name = '', argument = ''] = /^\s*([A-Za-z]+)\s*"?([^\s"]*)/.exec(instruction) ?? [];
    switch (name.toUpperCase()) {
      case 'PAGEREF':
      case 'REF': {
        const isPage = name.toUpperCase() === 'PAGEREF';
        const isHeading = this.sorted.get(this.bookmarks.get(argument)!)?.kind === 'heading';
        if (!isHeading || /\\p\b/.test(instruction)) {
          this.plainFields++;
          return null;
        }
        const show = isPage ? 'page' : /\\[rnw]\b/.test(instruction) ? 'number' : 'text';
        const node: MarkdownTextDirective = {
          type: 'textDirective',
          name: 'ref',
          attributes: { to: argument, show },
          children: shown ? [{ type: 'text', value: shown }] : [],
        };
        this.references.push({ node, bookmark: argument });
        return node;
      }
      case 'TA':
        return this.citation(elements);
      case 'HYPERLINK':
      case 'PAGE':
      case 'NUMPAGES':
        return null;
      default:
        if (name && shown) this.plainFields++;
        return null;
    }
  }

  link(node: MarkdownLink, bookmark: string): void {
    if (this.sorted.get(this.bookmarks.get(bookmark)!)?.kind === 'heading') {
      this.references.push({ node, bookmark });
    }
  }

  /** The hidden mark by which Word finds a source: what its list says, a short name, a kind. */
  private citation(elements: readonly Element[]): MarkdownInlineNode {
    const nodes = elements.flatMap((element) =>
      findDescendants(element, 'instrText').flatMap((text) =>
        this.tools.formatted(text.textContent ?? '', wordChild(text.parentNode, 'rPr') ?? null),
      ),
    );
    const text = textOf(nodes);
    const quoted = (name: string): { start: number; value: string } | null => {
      const match = new RegExp(`\\\\${name}\\s+"((?:\\\\.|[^"\\\\])*)"`).exec(text);
      return (
        match && { start: match.index + match[0].length - 1 - match[1]!.length, value: match[1]! }
      );
    };
    const long = quoted('l');
    const short = unescaped(quoted('s')?.value ?? '');
    const kind = Number(/\\c\s+"?(\d+)/.exec(text)?.[1]);
    const own = long
      ? splitInline(splitInline(nodes, long.start + long.value.length)[0], long.start)[1]
      : [];
    const words = own.map((node) => mapText(node, unescaped));
    const named: MarkdownTextDirective = {
      type: 'textDirective',
      name: 'cite',
      children: [{ type: 'text', value: short || textOf(words) }],
    };
    const id = /^[a-z0-9][a-z0-9_-]*$/i.test(short) ? short : citationId(named);
    const isSorted = this.kindLabels.size > 0 || kind > 1;
    const node: MarkdownTextDirective = {
      ...named,
      attributes: { id, ...(kind && isSorted ? { kind: this.kindName(kind) } : {}) },
      children: [],
    };
    this.citations.set(node, { long: words, short });
    return node;
  }

  /** What the list says of each source, by id. */
  private readonly known = new Map<string, string>();

  /** Put the words each source is cited by into its mark, where they stand beside it. */
  placeCitations(nodes: MarkdownInlineNode[]): MarkdownInlineNode[] {
    let out = nodes;
    for (const node of nodes) {
      const found = node.type === 'textDirective' ? this.citations.get(node) : undefined;
      if (!found || node.type !== 'textDirective') continue;
      const at = out.indexOf(node);
      const [before, after] = [out.slice(0, at), out.slice(at + 1)];
      const id = node.attributes?.id ?? '';
      const long = textOf(found.long);
      if (long && !this.known.has(id)) this.known.set(id, long);
      const isWhole = [long || this.known.get(id), found.short].find(
        (words) => words && (textOf(after).startsWith(words) || textOf(before).endsWith(words)),
      );
      if (isWhole && textOf(after).startsWith(isWhole)) {
        const [words, rest] = splitInline(after, isWhole.length);
        node.children = words;
        out = [...before, node, ...rest];
      } else if (isWhole) {
        const [rest, words] = splitInline(before, textOf(before).length - isWhole.length);
        node.children = words;
        out = [...rest, node, ...after];
      }
      if (long && isWhole !== long) {
        node.attributes = { ...node.attributes, full: markdownOf(found.long) };
      }
    }
    return out;
  }
}

// ── Reading the file ─────────────────────────────────────────────────────

/** The ids of the headers and footers a section has; what it leaves out is as before. */
function storiesOf(
  section: Element | undefined,
  before: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const stories = new Map(before);
  for (const kind of ['header', 'footer'] as const) {
    for (const reference of wordChildren(section, `${kind}Reference`)) {
      const id = reference.getAttributeNS(NS_R, 'id');
      if (id) stories.set(`${kind} ${wordValue(reference, 'type') ?? 'default'}`, id);
    }
  }
  return stories;
}

/** Remove everything on one side of an element, and the element. */
function cut(element: Element, root: Element, side: 'nextSibling' | 'previousSibling'): void {
  for (let at: Element = element; at !== root; at = at.parentNode as Element) {
    for (let next = at[side]; next; next = at[side]) {
      // The properties of a paragraph or run are on no side of it.
      if (/^(pPr|rPr)$/.test((next as Element).localName)) break;
      next.parentNode!.removeChild(next);
    }
  }
  element.parentNode!.removeChild(element);
}

/** Whether nothing of a paragraph is printed. */
function isEmpty(paragraph: Element): boolean {
  return !getElementTextContent(paragraph).trim() && !hasPicture(paragraph);
}

/** Pieces of a cut paragraph without the empty ones, whose page breaks the next ones take. */
function withoutEmpties(pieces: readonly Piece[]): Piece[] {
  const out: Piece[] = [];
  let breakNext = false;
  for (const piece of pieces) {
    const breakBefore: boolean = piece.breakBefore || breakNext;
    const isLast = piece === pieces[pieces.length - 1];
    breakNext = isEmpty(piece.element) && !isLast && breakBefore;
    if (!isEmpty(piece.element) || isLast) out.push({ ...piece, breakBefore });
  }
  return out;
}

function hasPicture(paragraph: Element): boolean {
  return ['drawing', 'pict', 'object'].some((name) => findDescendants(paragraph, name).length > 0);
}

/** Every field that fills whole paragraphs: contents, and lists of sources. */
function regionsOf(pieces: readonly Piece[]): Region[] {
  const regions: Region[] = [];
  const open: Array<{ from: number; instruction: string; isShown: boolean }> = [];
  pieces.forEach(({ element }, index) => {
    if (element.localName !== 'p') return;
    const walk = (at: Element): void => {
      for (const child of Array.from(at.children)) {
        const inner = open[open.length - 1];
        if (child.localName === 'fldChar') {
          const type = wordValue(child, 'fldCharType');
          if (type === 'begin') open.push({ from: index, instruction: '', isShown: false });
          else if (type === 'separate' && inner) inner.isShown = true;
          else if (type === 'end' && inner) {
            open.pop();
            const isWhole = /^\s*(TOC|TOA)\b/i.test(inner.instruction);
            if (isWhole && open.length === 0) {
              regions.push({ from: inner.from, to: index, instruction: inner.instruction });
            }
          }
        } else if (child.localName === 'instrText' && inner && !inner.isShown) {
          inner.instruction += child.textContent ?? '';
        } else if (child.localName === 'fldSimple') {
          const instruction = wordValue(child, 'instr') ?? '';
          if (/^\s*(TOC|TOA)\b/i.test(instruction))
            regions.push({ from: index, to: index, instruction });
        } else walk(child);
      }
    };
    walk(element);
  });
  return regions;
}

/** The depth of a heading, or null for other styles. Titles are no headings here. */
function headingOf(
  style: TemplateStyle,
  { styles }: WordTemplate,
  props: Element | undefined,
): { depth: 1 | 2 | 3 | 4 | 5 | 6; isUnlisted: boolean } | null {
  if (/^(title|subtitle)$/i.test(style.name)) return null;
  const levelOf = (from: Element | undefined): number | null => {
    const value = Number.parseInt(wordValue(wordChild(from, 'outlineLvl')) ?? '', 10);
    return Number.isNaN(value) ? null : value;
  };
  const outlined = styles.buildsOn(
    style,
    ({ element }) => levelOf(wordChild(element, 'pPr')) !== null,
  );
  const level = levelOf(props) ?? levelOf(wordChild(outlined?.element, 'pPr'));
  const named = styles.buildsOn(style, ({ name }) => /^heading [1-6]$/i.test(name));
  const depth = named ? Number(named.name.slice(-1)) : null;
  const wanted = level !== null && level < 6 ? level + 1 : depth;
  if (wanted === null || (level !== null && level >= 6 && depth === null)) return null;
  return {
    depth: wanted as 1 | 2 | 3 | 4 | 5 | 6,
    isUnlisted: level !== null && level >= 6,
  };
}

function kindOf(role: Role, base: 'body' | 'box'): string | null {
  switch (role.kind) {
    case 'heading':
      return `heading-${role.depth}`;
    case 'text':
      return base;
    case 'quote':
    case 'code':
    case 'list':
      return role.kind;
    default:
      return null;
  }
}

/** Whether Word leaves the space out between paragraphs of the same style. */
function isContextual({ style }: ParagraphLook): boolean {
  return Boolean(style && wordChild(wordChild(style.element, 'pPr'), 'contextualSpacing'));
}

/** One row of columns that hold paragraphs, rather than a table of values. */
function isColumnsBox(table: Element): boolean {
  const rows = wordChildren(table, 'tr');
  const cells = rows.length === 1 ? wordChildren(rows[0], 'tc') : [];
  return cells.length > 1 && !wordChild(wordChild(rows[0], 'trPr'), 'tblHeader');
}

function cellsOf(table: Element): Element[] {
  return wordChildren(wordChild(table, 'tr'), 'tc');
}

function isRuled(
  table: Element,
  cell: Element,
  side: 'top' | 'right' | 'bottom' | 'left',
): boolean {
  const own = wordChild(wordChild(wordChild(cell, 'tcPr'), 'tcBorders'), side);
  if (own) return borderRule(own) !== 'none';
  const shared = wordChild(wordChild(table, 'tblPr'), 'tblBorders');
  return borderRule(wordChild(shared, side === 'right' ? 'insideV' : side)) !== 'none';
}

function widthsOf(table: Element, cells: readonly Element[]): number[] | null {
  const number = (element: Element | undefined): number =>
    Number.parseFloat(wordValue(element, 'w') ?? '');
  const own = cells.map((cell) => number(wordChild(wordChild(cell, 'tcPr'), 'tcW')));
  const grid = wordChildren(wordChild(table, 'tblGrid'), 'gridCol').map(number);
  return (
    [own, grid].find(
      (widths) => widths.length === cells.length && widths.every((width) => width > 0),
    ) ?? null
  );
}

/** A line to sign on: a tab with a line under it, or a row of underscores. */
function isSigningLine(paragraph: Element): boolean {
  const isLined = (run: Element): boolean => {
    const mark = wordValue(wordChild(wordChild(run, 'rPr'), 'u'));
    return Boolean(mark) && mark !== 'none';
  };
  const text = getElementTextContent(paragraph);
  return (
    wordElements(paragraph, 'r').some(
      (run) => wordChild(run, 'tab') !== undefined && isLined(run),
    ) || /_{8,}\s*$/.test(text)
  );
}

// ── Nodes ────────────────────────────────────────────────────────────────

function leaf(name: string, attributes: Record<string, string> = {}): MarkdownLeafDirective {
  return {
    type: 'leafDirective',
    name,
    ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
    children: [],
  };
}

function isLeaf(node: MarkdownNode, name: string): node is MarkdownLeafDirective {
  return node.type === 'leafDirective' && node.name === name;
}

function isTaskList(list: MarkdownList): boolean {
  return list.children.every((item) => typeof item.checked === 'boolean');
}

/** An item's words without the box drawn before them. */
function withoutBox(nodes: MarkdownInlineNode[]): MarkdownInlineNode[] {
  const [first, ...rest] = nodes;
  if (first?.type !== 'text') return nodes;
  const value = first.value.replace(/^[☐☑☒]\s*/, '');
  return value ? [{ type: 'text', value }, ...rest] : rest;
}

/** Neighbours in the same style, in one `:::style`. */
function inStyles(
  items: ReadonlyArray<{ node: MarkdownBlockNode; style: string | null }>,
): MarkdownBlockNode[] {
  const out: MarkdownBlockNode[] = [];
  let current: string | null = null;
  let children: MarkdownBlockNode[] = [];
  for (const { node, style } of items) {
    if (!style) out.push(node);
    else {
      if (style !== current) {
        children = [];
        out.push({
          type: 'containerDirective',
          name: 'style',
          attributes: { name: style },
          children,
        });
      }
      children.push(node);
    }
    current = style;
  }
  return out;
}

/** A tag closed and opened again at once did nothing. */
function joinTags(nodes: readonly MarkdownInlineNode[]): MarkdownInlineNode[] {
  const out: MarkdownInlineNode[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (
      node.type === 'htmlInline' &&
      node.rawHtml === '<u>' &&
      last?.type === 'htmlInline' &&
      last.rawHtml === '</u>'
    ) {
      out.pop();
      continue;
    }
    out.push(node);
  }
  return out;
}

function textOf(nodes: readonly MarkdownInlineNode[]): string {
  return nodes
    .map((node) => {
      if ('value' in node && typeof node.value === 'string') return node.value;
      return 'children' in node ? textOf(node.children as MarkdownInlineNode[]) : '';
    })
    .join('');
}

/** Nodes cut after so many characters of their text. */
function splitInline(
  nodes: readonly MarkdownInlineNode[],
  length: number,
): [MarkdownInlineNode[], MarkdownInlineNode[]] {
  const before: MarkdownInlineNode[] = [];
  const after: MarkdownInlineNode[] = [];
  let left = length;
  for (const node of nodes) {
    const own = textOf([node]).length;
    if (left <= 0) after.push(node);
    else if (own <= left) before.push(node);
    else if (node.type === 'text') {
      before.push({ ...node, value: node.value.slice(0, left) });
      after.push({ ...node, value: node.value.slice(left) });
    } else if ('children' in node) {
      const [one, two] = splitInline(node.children as MarkdownInlineNode[], left);
      before.push({ ...node, children: one } as MarkdownInlineNode);
      after.push({ ...node, children: two } as MarkdownInlineNode);
    } else before.push(node);
    left -= own;
  }
  return [before, after];
}

function mapText(node: MarkdownInlineNode, change: (text: string) => string): MarkdownInlineNode {
  if (node.type === 'text') return { ...node, value: change(node.value) };
  if (!('children' in node)) return node;
  const children = (node.children as MarkdownInlineNode[]).map((child) => mapText(child, change));
  return { ...node, children } as MarkdownInlineNode;
}

/** Quotation marks and backslashes are escaped inside a field's instruction. */
function unescaped(text: string): string {
  return text.replace(/\\(.)/g, '$1');
}

function markdownOf(nodes: MarkdownInlineNode[]): string {
  return stringifyMarkdown({ type: 'document', children: [{ type: 'paragraph', children: nodes }] })
    .replace(/\s+/g, ' ')
    .trim();
}
