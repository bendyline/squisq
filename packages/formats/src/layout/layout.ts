/**
 * A Markdown document laid out on pages.
 *
 * Contents tables and source indexes name pages that are only known once the
 * document is laid out, and their own length moves those pages. So the layout
 * is repeated, each time with the numbers of the time before, until nothing
 * changes; that is nearly always the second or third time.
 */

import {
  BUILT_IN_PAPER_STYLES,
  HEADER_FOOTER_ALIGNS,
  citationId,
  collectPaperSources,
  contentsHeadings,
  formatHeaderFooterDate,
  formatPaperNumber,
  groupPaperSources,
  isPaperContainer,
  listNumberingProblem,
  outlinePaperHeadings,
  parseHeaderFooter,
  isPaperLeaf,
  listTitle,
  readPaperSettings,
  referenceTarget,
  resolveDocHeaderFooter,
  resolveThemeForDoc,
  splitHeaderFooterPlaceholders,
  splitPaperSections,
  withoutHeaderFooterDirectives,
  withoutTypedNumbers,
  type HeaderFooterContent,
  type PageSetup,
  type PaperDefaults,
  type PaperHeading,
  type PaperRule,
  type PaperSettings,
  type PaperSource,
} from '@bendyline/squisq/doc';
import {
  findNodesByType,
  readFrontmatterThemeId,
  resolveReferences,
  type MarkdownBlockNode,
  type MarkdownDocument,
  type MarkdownInlineNode,
  type MarkdownLeafDirective,
  type MarkdownNode,
  type MarkdownTextDirective,
} from '@bendyline/squisq/markdown';
import type { ThemeRegistry } from '@bendyline/squisq/schemas';
import { alertPanelColor, paperAlertColors } from '../shared/alerts.js';
import { withoutBlockTags } from '../shared/blockTags.js';
import { FootnoteIndex } from '../shared/footnotes.js';
import { readImageDimensions } from '../shared/images.js';
import { paperPalette } from '../shared/paperPalette.js';
import { PaperFaces, type PaperFacesOptions } from './faces.js';
import {
  BASELINE,
  asPart,
  flowBlocks,
  moved,
  type ContentsEntry,
  type FlowBox,
  type FlowContext,
  type FlowImage,
} from './flow.js';
import { countWords, setLines, type SetLine } from './lines.js';
import { paginate, type FilledPage, type PlacedBox, type SetNote } from './paginate.js';
import { lookOf } from './inline.js';
import { spansOf, type SpanContext } from './spans.js';
import type {
  PaperBlockPlace,
  PaperHeadingPlace,
  PaperLayout,
  PaperLineMark,
  PaperPage,
  PaperRegion,
  PaperSectionPlace,
  PaperSourcePlace,
} from './types.js';

export interface PaperLayoutOptions extends PaperFacesOptions {
  signal?: AbortSignal;
  /** Theme for the ink, when the document names none of its own. */
  themeId?: string;
  themeRegistry?: ThemeRegistry;
  /** Pictures by their address in the Markdown; only their size is read here. */
  images?: ReadonlyMap<
    string,
    { data: ArrayBuffer | Uint8Array; contentType?: string; width?: number; height?: number }
  >;
  /** "Today" for `{[date]}` in headers and footers. */
  now?: Date;
  /** Settings for what the document leaves open. */
  paper?: PaperDefaults;
}

/** A document made ready to be laid out or written: what every exporter starts from. */
export interface PreparedPaper {
  doc: MarkdownDocument;
  settings: PaperSettings;
  headings: PaperHeading[];
  sources: PaperSource[];
  notes: FootnoteIndex;
  running: { header?: HeaderFooterContent; footer?: HeaderFooterContent };
  ink: string;
  headingInk: string;
  linkInk: string | null;
  alertColors: FlowContext['alertColors'];
}

const hex = (color: string | undefined, fallback: string): string =>
  /^#?[0-9a-f]{6}$/i.test(color ?? '') ? color!.replace('#', '').toUpperCase() : fallback;

export function preparePaper(
  source: MarkdownDocument,
  options: PaperLayoutOptions,
  hasPicture = (url: string): boolean => options.images?.has(url) ?? false,
): PreparedPaper {
  const tagged = withoutBlockTags(resolveReferences(source));
  const running = resolveDocHeaderFooter(tagged);
  const typed = {
    ...tagged,
    children: withPicturesApart(withoutHeaderFooterDirectives(tagged.children), hasPicture),
  };
  const settings = readPaperSettings(typed, options.paper);
  for (const block of findNodesByType(typed, 'containerDirective')) {
    const problem = isPaperContainer(block, 'style') ? listNumberingProblem(block) : null;
    if (problem) settings.problems.push(problem);
  }
  const doc =
    settings.numbering.headings.typed === 'keep'
      ? typed
      : withoutTypedNumbers(typed, outlinePaperHeadings(typed, settings.styles));
  const themeId = options.themeId ?? readFrontmatterThemeId(doc.frontmatter);
  const theme = themeId ? resolveThemeForDoc(doc, themeId, options.themeRegistry) : undefined;
  const palette = theme?.colors ? paperPalette(theme.colors) : undefined;
  const ink = hex(palette?.text, '000000');
  return {
    doc,
    settings,
    headings: outlinePaperHeadings(doc, settings.styles),
    sources: collectPaperSources(doc),
    notes: new FootnoteIndex(doc),
    running,
    ink,
    headingInk: hex(palette?.heading, ink),
    linkInk: palette ? hex(palette.link, ink) : null,
    alertColors: paperAlertColors(theme),
  };
}

/** A list with its title, if it has one, as a heading over it. */
function titledList(list: MarkdownLeafDirective): MarkdownBlockNode[] {
  const title = listTitle(list);
  return title
    ? [
        {
          type: 'containerDirective',
          name: 'style',
          attributes: { name: 'citations-heading' },
          children: [title],
        },
        { ...list, children: [] },
      ]
    : [list];
}

/**
 * Pictures that stand among words, set between them as paragraphs of their
 * own: lines have a fixed height here, and Word would cut a picture to it.
 */
function withPicturesApart(
  blocks: MarkdownBlockNode[],
  hasPicture: (url: string) => boolean,
): MarkdownBlockNode[] {
  return blocks.flatMap((block): MarkdownBlockNode[] => {
    if (isPaperLeaf(block, 'toc') || isPaperLeaf(block, 'citations')) return titledList(block);
    if (block.type !== 'paragraph') {
      // Of blocks that hold blocks only: a table's rows and a heading's words stay as they are.
      return 'children' in block &&
        /^(blockquote|list|listItem|containerDirective|footnoteDefinition)$/.test(block.type)
        ? [
            {
              ...block,
              children: withPicturesApart(block.children as MarkdownBlockNode[], hasPicture),
            } as MarkdownBlockNode,
          ]
        : [block];
    }
    const isApart = (node: MarkdownInlineNode): boolean =>
      node.type === 'image' && hasPicture(node.url);
    if (!block.children.some(isApart)) return [block];
    const groups: MarkdownInlineNode[][] = [];
    block.children.forEach((node, index) => {
      const before = block.children[index - 1];
      if (before && isApart(before) === isApart(node)) groups[groups.length - 1]!.push(node);
      else groups.push([node]);
    });
    const printed = groups.filter((group) =>
      group.some((node) => node.type !== 'break' && !(node.type === 'text' && !node.value.trim())),
    );
    return printed.length < 2
      ? [block]
      : printed.map((children) => ({ type: 'paragraph', children: trimmed(children) }));
  });
}

/** Inline nodes without the spaces and breaks at their ends. */
function trimmed(nodes: MarkdownInlineNode[]): MarkdownInlineNode[] {
  const kept = [...nodes];
  while (kept[0]?.type === 'break') kept.shift();
  while (kept[kept.length - 1]?.type === 'break') kept.pop();
  const first = kept[0];
  if (first?.type === 'text') kept[0] = { ...first, value: first.value.trimStart() };
  const last = kept[kept.length - 1];
  if (last?.type === 'text') kept[kept.length - 1] = { ...last, value: last.value.trimEnd() };
  return kept;
}

/** The styles with a theme's colours where the author chose none. */
function themedStyles(paper: PreparedPaper): PaperSettings['styles'] {
  const { styles } = paper.settings;
  if (paper.headingInk === paper.ink) return styles;
  return {
    ...styles,
    get: (name) => {
      const style = styles.get(name);
      return name.startsWith('heading-') && !style.color
        ? { ...style, color: paper.headingInk }
        : style;
    },
  };
}

/** Sizes of the document's pictures, in CSS pixels. */
function imageSizes(images: PaperLayoutOptions['images']): Map<string, FlowImage> {
  const sizes = new Map<string, FlowImage>();
  for (const [url, image] of images ?? []) {
    const size =
      image.width && image.height
        ? { width: image.width, height: image.height }
        : readImageDimensions(image.data);
    if (size) sizes.set(url, size);
  }
  return sizes;
}

// ── Headers and footers ──────────────────────────────────────────────────

/** Space between the text and a rule above a footer or under a header. */
const RUNNING_RULE_GAP = 4;
/** No printer is asked to print closer to the edge than this. */
const LEAST_DISTANCE = 18;

export interface RunningLines {
  header: HeaderFooterContent | null;
  footer: HeaderFooterContent | null;
  firstHeader: HeaderFooterContent | null;
  firstFooter: HeaderFooterContent | null;
  /** Whether the first page has lines of its own. */
  different: boolean;
}

/** The header and footer of a section: its own, else the document's. */
export function runningLines(setup: PageSetup, running: PreparedPaper['running']): RunningLines {
  const choose = (
    own: string | null | undefined,
    other: HeaderFooterContent | null,
  ): HeaderFooterContent | null =>
    own === undefined ? other : own === null ? null : parseHeaderFooter(own);
  const header = choose(setup.header, running.header ?? null);
  const footer = choose(setup.footer, running.footer ?? null);
  return {
    header,
    footer,
    firstHeader: choose(setup.firstHeader, header),
    firstFooter: choose(setup.firstFooter, footer),
    different: setup.firstHeader !== undefined || setup.firstFooter !== undefined,
  };
}

function runningHeight(content: HeaderFooterContent | null, line: number): number {
  return content ? content.rows.length * line : 0;
}

/**
 * The setup a section is really printed with. A header or footer that would
 * reach into the text moves toward the edge first, and text whose lines are
 * numbered gets exactly the room those lines take.
 */
function fittedSetup(
  setup: PageSetup,
  lines: RunningLines,
  heights: { header: number; footer: number },
  warnings: string[],
): PageSetup {
  const fitted: PageSetup = { ...setup, margins: { ...setup.margins } };
  const needs = (kind: 'header' | 'footer', first: HeaderFooterContent | null): number =>
    Math.max(runningHeight(lines[kind], heights[kind]), runningHeight(first, heights[kind])) +
    (setup.rules[kind] === 'none' ? 0 : RUNNING_RULE_GAP);
  const fit = (distance: number, height: number, margin: number): number =>
    distance + height <= margin
      ? distance
      : Math.max(Math.min(distance, LEAST_DISTANCE), margin - height - 2);
  const header = needs('header', lines.firstHeader);
  const footer = needs('footer', lines.firstFooter);
  if (header > 0) fitted.headerDistance = fit(setup.headerDistance, header, setup.margins.top);
  if (footer > 0) fitted.footerDistance = fit(setup.footerDistance, footer, setup.margins.bottom);
  if (fitted.headerDistance + header > setup.margins.top && header > 0) {
    fitted.margins.top = fitted.headerDistance + header;
    warnings.push('The header is taller than the top margin, so the text starts lower.');
  }
  if (fitted.footerDistance + footer > setup.margins.bottom && footer > 0) {
    fitted.margins.bottom = fitted.footerDistance + footer;
    warnings.push('The footer is taller than the bottom margin, so the text ends higher.');
  }
  if (setup.lineNumbers) {
    const { count, pitch } = setup.lineNumbers;
    const room = setup.height - fitted.margins.top - fitted.margins.bottom;
    const needed = count * pitch;
    if (needed > room + 0.05) {
      warnings.push(
        `${count} numbered lines of ${round(pitch)} pt need ${round(needed)} pt, but the margins ` +
          `leave ${round(room)} pt. The last lines have a number and no text beside it.`,
      );
    } else {
      // A little more than the lines need, so that rounding never costs the last one.
      fitted.margins.bottom =
        setup.height - fitted.margins.top - needed - Math.min(1, room - needed);
    }
  }
  return fitted;
}

const round = (value: number): number => Math.round(value * 10) / 10;

// ── The layout ───────────────────────────────────────────────────────────

/** How often the page numbers may change before the last ones are kept. */
const MOST_PASSES = 6;

interface Pass {
  pages: PaperPage[];
  sections: PaperSectionPlace[];
  headings: PaperHeadingPlace[];
  sourcePages: Map<string, number[]>;
  blocks: Map<MarkdownNode, PaperBlockPlace>;
  overflowing: number[];
  /** The block whose paragraphs are being placed. */
  open?: PaperBlockPlace;
}

/** A document on its pages, and what the last pass over it knew. */
export interface LaidOutPaper {
  layout: PaperLayout;
  /** To set more of the document the same way; the width is that of the first section. */
  context: FlowContext;
  /** What each section prints, and its headers and footers. */
  sections: MarkdownBlockNode[][];
  running: RunningLines[];
  /** The typefaces it was measured without, and what stood in for each. */
  substituted: ReadonlyMap<string, string>;
  /** Those of the layout's warnings that are about typefaces. */
  faceWarnings: readonly string[];
}

/** Lay out a document that has paper settings, or one that is to have the defaults. */
export async function layoutPaper(
  source: MarkdownDocument,
  options: PaperLayoutOptions = {},
): Promise<PaperLayout> {
  return (await layoutPreparedPaper(preparePaper(source, options), options)).layout;
}

export async function layoutPreparedPaper(
  paper: PreparedPaper,
  options: PaperLayoutOptions = {},
): Promise<LaidOutPaper> {
  options.signal?.throwIfAborted();
  const styles = themedStyles(paper);
  const names = [...BUILT_IN_PAPER_STYLES, ...styles.custom].map((name) => styles.get(name).font);
  const faces = await PaperFaces.load(names, scanned(paper), options);
  const images = imageSizes(options.images);
  const sections = splitPaperSections(paper.doc.children, paper.settings);
  const warnings: string[] = [];
  const setups = sections.map(({ setup }) => {
    const lines = runningLines(setup, paper.running);
    const heights = { header: styles.get('header').line, footer: styles.get('footer').line };
    return { lines, setup: fittedSetup(setup, lines, heights, warnings) };
  });

  const byId = new Map(paper.headings.map((heading) => [heading.id, heading]));
  const byNode = new Map<MarkdownNode, PaperHeading>(
    paper.headings.map((heading) => [heading.node, heading]),
  );
  const missing = new Set<string>();
  const printedNotes = new Set<string>();
  let first: FlowContext | null = null;
  const now = options.now ?? new Date();

  const run = (known: Pass | null): Pass => {
    const headingPage = new Map(
      known?.headings.map((place) => [place.id, known.pages[place.page]!.label]),
    );
    const sourcePage = (id: string): string[] => [
      ...new Set((known?.sourcePages.get(id) ?? []).map((page) => known!.pages[page]!.label)),
    ];
    const link = styles.get('link');
    const spans: SpanContext = {
      faces,
      ink: paper.ink,
      link: {
        color: link.color ?? paper.linkInk,
        underline: link.underline || (paper.linkInk !== null && !link.color),
      },
      noteNumber: (identifier) => paper.notes.numberFor(identifier),
      headingFor: (target) => (byId.has(target) ? target : undefined),
      reference: (node) => referenceText(node, byId, headingPage, missing),
    };
    const contents: FlowContext['contents'] = (node) =>
      contentsHeadings(paper.headings, node).map((heading): ContentsEntry => ({
        heading,
        page: headingPage.get(heading.id) ?? '1',
      }));
    const sourceIndex: FlowContext['sources'] = (node) => {
      const passim = Number(node.attributes?.passim) || Infinity;
      return groupPaperSources(paper.sources, node, paper.doc.frontmatter).map((group) => ({
        ...group,
        sources: group.sources.map(({ id, text }) => {
          const pages = sourcePage(id);
          return { id, text, pages: pages.length >= passim ? 'passim' : pages.join(', ') || '1' };
        }),
      }));
    };

    const pass: Pass = {
      pages: [],
      sections: [],
      headings: [],
      sourcePages: new Map(),
      blocks: new Map(),
      overflowing: [],
    };
    let number = 0;
    printedNotes.clear();
    first = null;
    sections.forEach(({ blocks }, sectionIndex) => {
      options.signal?.throwIfAborted();
      const { setup } = setups[sectionIndex]!;
      const width = setup.width - setup.margins.left - setup.margins.right;
      const bodyHeight = setup.height - setup.margins.top - setup.margins.bottom;
      const context: FlowContext = {
        styles,
        spans,
        width,
        pageHeight: bodyHeight,
        headings: byNode,
        images,
        alertColors: paper.alertColors,
        alertPanel: (color) => alertPanelColor(color),
        contents,
        sources: sourceIndex,
      };
      first ??= context;
      const boxes = flowBlocks(blocks, context);
      const notes = setNotes(boxes, paper, context, printedNotes);
      const noteLine = styles.get('footnote').line;
      const filled = paginate(boxes, notes, {
        height: bodyHeight,
        pitch: setup.lineNumbers?.pitch ?? 0,
        noteGap: noteLine,
      });
      if (filled.length === 0) filled.push(emptyPage(bodyHeight));
      const firstPage = pass.pages.length;
      if (setup.start !== null) number = setup.start - 1;
      for (const page of filled) {
        number++;
        placePage(pass, page, {
          setup,
          section: sectionIndex,
          number,
          noteGap: noteLine,
          ink: paper.ink,
        });
      }
      pass.sections.push({ setup, firstPage, pageCount: filled.length });
    });
    return pass;
  };

  let pass = run(null);
  for (let count = 1; count < MOST_PASSES; count++) {
    const next = run(pass);
    const settled = sameNumbers(pass, next);
    pass = next;
    if (settled) break;
    if (count === MOST_PASSES - 1) {
      warnings.push(
        'Page numbers in the contents kept changing the length of the contents; check them.',
      );
    }
  }

  const spans = runningSpans(faces, paper.ink);
  pass.pages.forEach((page) => {
    const { lines, setup } = setups[page.section]!;
    const isFirst = pass.sections[page.section]!.firstPage === page.index;
    drawRunning(page, setup, isFirst ? lines.firstHeader : lines.header, 'header', {
      styles,
      spans,
      now,
      pages: pass.pages.length,
    });
    drawRunning(page, setup, isFirst ? lines.firstFooter : lines.footer, 'footer', {
      styles,
      spans,
      now,
      pages: pass.pages.length,
    });
    drawMargins(page, setup, styles, spans);
  });

  if (pass.overflowing.length > 0) {
    const pages = [...new Set(pass.overflowing)].map((index) => pass.pages[index]!.label);
    warnings.push(`Something on page ${pages.join(', ')} is taller than the page and is cut off.`);
  }
  for (const note of paper.notes.ordered()) {
    if (note.definition && !printedNotes.has(note.identifier)) {
      warnings.push(`Note "${note.identifier}" is not printed, because no text refers to it.`);
    }
  }
  for (const target of missing) {
    warnings.push(`A reference leads to "${target}", and no heading has that id.`);
  }
  const layout: PaperLayout = {
    pages: pass.pages,
    sections: pass.sections,
    headings: pass.headings,
    sources: paper.sources.map(({ id, kind, plainText }): PaperSourcePlace => ({
      id,
      kind,
      text: plainText,
      pages: pass.sourcePages.get(id) ?? [],
    })),
    blocks: pass.blocks,
    warnings: [...new Set([...paper.settings.problems, ...warnings, ...faces.warnings()])],
  };
  return {
    layout,
    context: first!,
    sections: sections.map(({ blocks }) => blocks),
    running: setups.map(({ lines }) => lines),
    substituted: faces.substituted,
    faceWarnings: faces.warnings(),
  };
}

/** Everything that is printed, so that the fonts for it are loaded: notes, headers and footers too. */
function scanned(paper: PreparedPaper): MarkdownNode[] {
  const running = (content: HeaderFooterContent | undefined | null): MarkdownNode[] =>
    (content?.rows ?? []).flatMap((row) =>
      HEADER_FOOTER_ALIGNS.flatMap((align) => row[align] ?? []),
    );
  const own = [paper.settings.setup.header, paper.settings.setup.footer]
    .filter((text): text is string => typeof text === 'string')
    .map((value): MarkdownNode => ({ type: 'text', value }));
  return [
    ...paper.doc.children,
    ...running(paper.running.header),
    ...running(paper.running.footer),
    ...own,
  ];
}

function referenceText(
  node: MarkdownTextDirective,
  headings: ReadonlyMap<string, PaperHeading>,
  pages: ReadonlyMap<string, string>,
  missing: Set<string>,
): { text: string; target?: string } | null {
  const id = referenceTarget(node);
  const heading = headings.get(id);
  if (!heading) {
    missing.add(id || '(nothing)');
    return null;
  }
  return { text: shownReference(node, heading, pages.get(id) ?? '1'), target: id };
}

/** What a `:ref` prints for a heading. */
export function shownReference(
  node: MarkdownTextDirective,
  heading: PaperHeading,
  page: string,
): string {
  const number = heading.number?.replace(/[.:\s]+$/, '');
  switch (node.attributes?.show) {
    case 'page':
      return page;
    case 'number':
      return number ?? heading.text;
    case 'text':
      return heading.text;
    default:
      return number ?? heading.text;
  }
}

/** The notes a section's boxes refer to, and those their notes refer to, set in lines. */
function setNotes(
  boxes: readonly FlowBox[],
  paper: PreparedPaper,
  context: FlowContext,
  printed: Set<string>,
): Map<string, SetNote> {
  const definitions = new Map(
    paper.notes.ordered().map((note) => [note.identifier, note] as const),
  );
  const style = context.styles.get('footnote');
  const notes = new Map<string, SetNote>();
  // A note stands where the text first refers to it, and only there.
  const take = (boxes: readonly FlowBox[]): void => {
    for (const box of boxes) {
      box.notes = [...new Set(box.notes)].filter((id) => !printed.has(id));
      box.notes.forEach((id) => printed.add(id));
      box.notes.forEach(add);
    }
  };
  const add = (id: string): void => {
    const note = definitions.get(id);
    const body = note?.definition?.children ?? [];
    const number: MarkdownInlineNode[] = [
      { type: 'superscript', children: [{ type: 'text', value: String(note?.number ?? id) }] },
      { type: 'text', value: ' ' },
    ];
    const [first, ...others] = body;
    const blocks =
      first?.type === 'paragraph'
        ? [{ ...first, children: [...number, ...first.children] }, ...others]
        : [{ type: 'paragraph' as const, children: number }, ...body];
    const set = asPart('Note', flowBlocks(blocks, context, { left: 0, right: 0, style, depth: 1 }));
    // The note's own number is none of its words.
    const start = set[0]?.lines[0];
    if (start) start.words -= 1;
    notes.set(id, { id, boxes: set });
    take(set);
  };
  take(boxes);
  return notes;
}

function emptyPage(height: number): FilledPage {
  return { boxes: [], notes: [], notesTop: height, notesContinue: false, overflows: false };
}

function sameNumbers(before: Pass, after: Pass): boolean {
  const key = (pass: Pass): string =>
    JSON.stringify([
      pass.pages.map((page) => page.label),
      pass.headings.map((place) => place.page),
      [...pass.sourcePages],
    ]);
  return key(before) === key(after);
}

/** Put a filled page's boxes at their places on the sheet. */
function placePage(
  pass: Pass,
  filled: FilledPage,
  at: { setup: PageSetup; section: number; number: number; noteGap: number; ink: string },
): void {
  const { setup } = at;
  const page: PaperPage = {
    index: pass.pages.length,
    section: at.section,
    number: at.number,
    label: formatPaperNumber(at.number, setup.pages),
    width: setup.width,
    height: setup.height,
    bodyTop: setup.margins.top,
    bodyBottom: setup.height - setup.margins.bottom,
    items: [],
    lines: [],
  };
  const left = setup.margins.left;
  const put = (at: PlacedBox, top: number, region: PaperRegion): void => {
    const { box, y, above, levelling, repeated } = at;
    for (const item of box.items) {
      const placed = moved(item, left, top + y);
      if (repeated && 'part' in placed) delete placed.part;
      if (placed.kind === 'fill' && placed.reachesUp && y > 0) {
        placed.y -= above + levelling;
        placed.height += above + levelling;
      }
      page.items.push({ ...placed, region });
    }
    for (const line of box.lines) {
      page.lines.push({ ...line, y: line.y + top + y, top: line.top + top + y, region });
    }
    for (const mark of box.cites) {
      const id = citationId(mark);
      const pages = pass.sourcePages.get(id) ?? [];
      if (!pages.includes(page.index)) pass.sourcePages.set(id, [...pages, page.index]);
    }
    for (const heading of box.headings) {
      pass.headings.push({ ...heading, page: page.index, y: top + y });
    }
    if (box.block) {
      pass.open = { page: page.index, levelling: [] };
      pass.blocks.set(box.block, pass.open);
    }
    if (box.block || box.opens) pass.open?.levelling.push(levelling > 0 ? above + levelling : 0);
  };
  for (const box of filled.boxes) put(box, setup.margins.top, 'body');
  if (filled.notes.length > 0) {
    const top = setup.margins.top + filled.notesTop;
    const width = setup.width - setup.margins.left - setup.margins.right;
    page.items.push({
      kind: 'rule',
      x1: left,
      x2: left + (filled.notesContinue ? width : Math.min(144, width)),
      y1: top + at.noteGap / 2,
      y2: top + at.noteGap / 2,
      thickness: 0.5,
      color: at.ink,
      region: 'note',
    });
    for (const note of filled.notes) put(note, top, 'note');
  }
  // Columns side by side give their lines one column at a time.
  const order: readonly PaperRegion[] = ['body', 'note'];
  page.lines.sort((a, b) => order.indexOf(a.region) - order.indexOf(b.region) || a.y - b.y);
  if (filled.overflows) pass.overflowing.push(page.index);
  pass.pages.push(page);
}

// ── What stands outside the text ─────────────────────────────────────────

function runningSpans(faces: PaperFaces, ink: string): SpanContext {
  return {
    faces,
    ink,
    link: { color: null, underline: false },
    noteNumber: () => 0,
    headingFor: () => undefined,
    reference: () => null,
  };
}

/** A header's or footer's inline nodes with this page's number, the page count and the date in them. */
function filledRunning(
  nodes: readonly MarkdownInlineNode[],
  values: { label: string; pages: number; now: Date },
): MarkdownInlineNode[] {
  return nodes.map((node): MarkdownInlineNode => {
    if (node.type === 'text') {
      const value = splitHeaderFooterPlaceholders(node.value)
        .map((part) =>
          typeof part === 'string'
            ? part
            : part.kind === 'page'
              ? values.label
              : part.kind === 'pages'
                ? String(values.pages)
                : formatHeaderFooterDate(values.now, part.format),
        )
        .join('');
      return { ...node, value };
    }
    if (node.type === 'image') return { type: 'text', value: node.alt ?? '' };
    if ('children' in node && Array.isArray(node.children)) {
      return {
        ...node,
        children: filledRunning(node.children as MarkdownInlineNode[], values),
      } as typeof node;
    }
    return node;
  });
}

/** The rule between the text and a header or footer of `rows` lines. */
function runningRules(
  setup: PageSetup,
  rows: number,
  region: 'header' | 'footer',
  line: number,
  color: string,
): PlacedItem[] {
  const left = setup.margins.left;
  const right = setup.width - setup.margins.right;
  const height = rows * line;
  const isHeader = region === 'header';
  const y = isHeader
    ? setup.headerDistance + height + RUNNING_RULE_GAP / 2
    : setup.height - setup.footerDistance - height - RUNNING_RULE_GAP / 2;
  return ruleOffsets(setup.rules[region]).map((offset) => {
    const at = isHeader ? y + offset : y - offset;
    return ruleItem(left, at, right, at, region, color);
  });
}

/** The rules down both sides of a page. */
function sideRules(setup: PageSetup, color: string): PlacedItem[] {
  const left = setup.margins.left - PAGE_RULE_DISTANCE;
  const right = setup.width - setup.margins.right + PAGE_RULE_DISTANCE;
  return [
    ...ruleOffsets(setup.rules.left).map((offset) => left - offset),
    ...ruleOffsets(setup.rules.right).map((offset) => right + offset),
  ].map((x) => ruleItem(x, 0, x, setup.height, 'line-number', color));
}

/** Every rule outside the text of a page, for the file formats that draw them once for all pages. */
export function pageRules(
  setup: PageSetup,
  lines: { header: HeaderFooterContent | null; footer: HeaderFooterContent | null },
  styles: PaperSettings['styles'],
  color: string,
): PlacedItem[] {
  return [
    ...sideRules(setup, color),
    ...(['header', 'footer'] as const).flatMap((region) => {
      const content = lines[region];
      return content
        ? runningRules(setup, content.rows.length, region, styles.get(region).line, color)
        : [];
    }),
  ];
}

function drawRunning(
  page: PaperPage,
  setup: PageSetup,
  content: HeaderFooterContent | null,
  region: 'header' | 'footer',
  context: { styles: PaperSettings['styles']; spans: SpanContext; now: Date; pages: number },
): void {
  if (!content) return;
  const style = context.styles.get(region);
  const left = setup.margins.left;
  const width = setup.width - left - setup.margins.right;
  const height = content.rows.length * style.line;
  let top =
    region === 'header' ? setup.headerDistance : setup.height - setup.footerDistance - height;
  page.items.push(
    ...runningRules(setup, content.rows.length, region, style.line, context.spans.ink),
  );
  for (const row of content.rows) {
    const texts: string[] = [];
    for (const align of HEADER_FOOTER_ALIGNS) {
      const nodes = row[align];
      if (!nodes) continue;
      const filled = filledRunning(nodes, {
        label: page.label,
        pages: context.pages,
        now: context.now,
      });
      const spans = spansOf(filled, lookOf(style, context.spans.ink), context.spans);
      const [line] = setLines(spans, { first: Infinity, other: Infinity }) as [SetLine];
      const x =
        align === 'left' ? 0 : align === 'right' ? width - line.width : (width - line.width) / 2;
      for (const item of line.items) {
        page.items.push({
          ...item,
          x: item.x + left + x,
          y: item.y + top + style.line * BASELINE,
          region,
        });
      }
      if (line.text.trim()) texts.push(line.text.trim());
    }
    if (texts.length > 0) {
      const text = texts.join(' ');
      page.lines.push({
        region,
        y: top + style.line * BASELINE,
        top,
        height: style.line,
        text,
        words: countWords(text),
      });
    }
    top += style.line;
  }
}

type PlacedItem = PaperLineMark & { region: PaperRegion };

/** How thick a page's rules are, and how far apart two are. */
export const PAGE_RULE = 0.75;
export const PAGE_RULE_GAP = 2.5;
/** Between the text and the nearest rule, and between that and the numbers. */
export const PAGE_RULE_DISTANCE = 6;

export function ruleOffsets(rule: PaperRule): number[] {
  return rule === 'none' ? [] : rule === 'single' ? [0] : [0, PAGE_RULE_GAP];
}

function ruleItem(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  region: PaperRegion,
  color: string,
): PlacedItem {
  return { kind: 'rule', x1, y1, x2, y2, thickness: PAGE_RULE, color, region };
}

/** The right edge of the line numbers. */
export function lineNumberEdge(setup: PageSetup): number {
  const rules = ruleOffsets(setup.rules.left);
  return rules.length > 0
    ? setup.margins.left - PAGE_RULE_DISTANCE - rules[rules.length - 1]! - 6
    : setup.margins.left - 14;
}

function drawMargins(
  page: PaperPage,
  setup: PageSetup,
  styles: PaperSettings['styles'],
  spans: SpanContext,
): void {
  page.items.push(...sideRules(setup, spans.ink));
  if (!setup.lineNumbers) return;
  const style = styles.get('line-number');
  const face = spans.faces.face(style.font, style.bold, style.italic);
  const edge = lineNumberEdge(setup);
  const { count, pitch } = setup.lineNumbers;
  for (let line = 1; line <= count; line++) {
    const text = String(line);
    const width = face.measure(text) * style.size;
    page.items.push({
      kind: 'text',
      x: edge - width,
      y: setup.margins.top + (line - 1 + BASELINE) * pitch,
      text,
      width,
      size: style.size,
      face,
      color: style.color ?? spans.ink,
      region: 'line-number',
    });
  }
}
