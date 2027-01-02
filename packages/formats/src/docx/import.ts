/**
 * DOCX Import
 *
 * Parses a .docx file (Office Open XML WordprocessingML) and converts
 * its content into a squisq MarkdownDocument (or Doc).
 *
 * Uses JSZip + DOMParser to read the archive and parse the XML — no
 * third-party docx library. Handles headings, paragraphs, inline
 * formatting (bold, italic, strikethrough), hyperlinks, lists, tables,
 * blockquotes, code blocks, images, and footnotes.
 *
 * @example
 * ```ts
 * import { docxToMarkdownDoc } from '@bendyline/squisq-formats/docx';
 *
 * const response = await fetch('document.docx');
 * const data = await response.arrayBuffer();
 * const doc = await docxToMarkdownDoc(data);
 * ```
 */

import type { Doc } from '@bendyline/squisq/schemas';
import {
  HEADER_FOOTER_FRONTMATTER_KEYS,
  formatHeaderFooterSource,
  markdownToDoc,
  splitHeaderFooterZones,
  type HeaderFooterAlign,
} from '@bendyline/squisq/doc';
import {
  findBlockVideoEmbed,
  MARKDOWN_ALERT_KINDS,
  stringifyMarkdown,
} from '@bendyline/squisq/markdown';
import { firstDescendant, readWordVideo } from './videoEmbed.js';
import type {
  MarkdownDocument,
  MarkdownBlockNode,
  MarkdownInlineNode,
  MarkdownHeading,
  MarkdownParagraph,
  MarkdownBlockquote,
  MarkdownList,
  MarkdownListItem,
  MarkdownCodeBlock,
  MarkdownTable,
  MarkdownTableRow,
  MarkdownTableCell,
  MarkdownText,
  MarkdownEmphasis,
  MarkdownStrong,
  MarkdownStrikethrough,
  MarkdownSuperscript,
  MarkdownSubscript,
  MarkdownInlineCode,
  MarkdownLink,
  MarkdownImage,
  MarkdownBreak,
  MarkdownFootnoteReference,
  MarkdownFootnoteDefinition,
} from '@bendyline/squisq/markdown';

import {
  openPackage,
  getPartXml,
  getPartBinary,
  getPartRelationships,
  requireMainPartPath,
} from '../ooxml/reader.js';
import { alertBlockquote } from '../shared/alerts.js';
import { renumberFootnotes } from '../shared/footnotes.js';
import type { OoxmlOpenOptions } from '../ooxml/reader.js';
import type { OoxmlPackage, Relationship } from '../ooxml/types.js';
import { NS_WML, NS_R } from '../ooxml/namespaces.js';
import { readComments, type DocxComment } from './comments.js';
import { equationText } from './equations.js';
import { takeMarginMarks, type MarginPage } from './importMargins.js';
import { PaperImport, type PaperTools, type RunningStory } from './importPaper.js';
import { DocxLosses, counted, findLosses, isUnderlined, type DocxLoss } from './losses.js';
import { BlockPlaces } from './places.js';
import {
  findChanges,
  hasChanges,
  settleChanges,
  type DocxChange,
  type DocxTrackedChanges,
  type FoundChange,
} from './revisions.js';
import {
  childInt,
  findDescendants,
  getAllChildElements,
  getAllElements,
  getAttr,
  getElementTextContent,
  getFirstChildElement,
  getFirstElement,
  getParagraphStyleId,
} from './dom.js';
import { baseDirOf, resolveTarget } from '../ooxml/readUtils.js';
import { escapeXml } from '../ooxml/xmlUtils.js';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { buildContainer } from '../shared/container.js';
import { extToMime } from '../shared/images.js';
import { arrayBufferToBase64DataUrl } from '../html/imageUtils.js';
import {
  ALERT_STYLE_IDS,
  HEADING_STYLE_MAP,
  QUOTE_STYLE_IDS,
  CODE_STYLE_IDS,
  INLINE_CODE_STYLE_IDS,
  BULLET_NUM_FORMATS,
  UNCITED_NOTES_BOOKMARK,
} from './styles.js';

// ============================================
// Public API
// ============================================

/** Conventional main part path; the root `officeDocument` rel wins when present. */
const DOCX_MAIN_PART = 'word/document.xml';

/**
 * Options for DOCX import.
 */
export interface DocxImportOptions extends OoxmlOpenOptions {
  /**
   * Whether to extract embedded images as base64 data URIs.
   * When false, images are represented as `[Image]` placeholders, with the
   * picture's alt text when it has one (`[Image: A chart]`).
   * `docxToContainer` always extracts them, as files. Default: false
   */
  extractImages?: boolean;
  /**
   * What to do with tracked changes. `accept` and `reject` read the text as it
   * would be after doing so in Word. `mark` keeps both, in `<ins>` and `<del>`
   * with the author as their title. Default: `accept`
   */
  trackedChanges?: DocxTrackedChanges;
  /**
   * Read the pages too: their size, margins, headers and footers, the styles
   * the text is in, sections, page breaks, tables of contents, sources and
   * references. They become the `squisq-page-setup` and `squisq-paper-styles`
   * frontmatter and the directives of a paged document. Default: false
   */
  keepPaper?: boolean;
  /** Called once for each kind of thing the imported document leaves out or changes. */
  onWarning?: (message: string) => void;
}

/** A Word file read in full: its text, and what stands beside the text. */
export interface DocxReading {
  doc: MarkdownDocument;
  /** Every tracked change, whatever became of it. */
  changes: DocxChange[];
  comments: DocxComment[];
  /** What the file has that `doc` doesn't. Changes and comments are counted here too. */
  losses: DocxLoss[];
  /** The pictures `doc` names, by path. Empty with `extractImages`, which puts them in `doc`. */
  images: ReadonlyMap<string, { data: ArrayBuffer; mimeType: string }>;
}

/**
 * Read a .docx file with its comments, its tracked changes and a list of what
 * the document could not keep. Pictures become files, `images/image1.png` and
 * so on, unless `extractImages` asks for data URIs.
 *
 * @param data - The raw .docx file as ArrayBuffer or Blob
 * @param options - Import options
 */
export async function readDocxDocument(
  data: ArrayBuffer | Blob,
  options: DocxImportOptions = {},
): Promise<DocxReading> {
  return readDocument(data, options, !options.extractImages);
}

async function readDocument(
  data: ArrayBuffer | Blob,
  options: DocxImportOptions,
  imagesAsFiles: boolean,
): Promise<DocxReading> {
  const pkg = await openPackage(data, options);
  const mainPart = requireMainPartPath(pkg, DOCX_MAIN_PART, 'DOCX');
  const ctx = await buildImportContext(pkg, options, mainPart);
  ctx.imagesAsFiles = imagesAsFiles;

  const documentXml = await getPartXml(pkg, mainPart);
  if (!documentXml) {
    throw new Error(`Invalid DOCX package: main document part "${mainPart}" could not be parsed.`);
  }

  const body = getFirstElement(documentXml, 'body');
  if (!body) {
    const doc: MarkdownDocument = { type: 'document', children: [] };
    return { doc, changes: [], comments: [], losses: [], images: ctx.extractedImages };
  }

  for (const story of [body, ...ctx.footnotes.values(), ...ctx.endnotes.values()]) {
    ctx.places.add(story);
    settleStory(story, ctx);
    findLosses(story, ctx.losses, options.keepPaper);
  }
  const comments = await readComments(pkg, mainPart, body);
  const doc = options.keepPaper
    ? await convertPaper(data, body, ctx)
    : await convertDocumentStories(body, ctx);

  const blockOf = ctx.places.resolve(doc.children);
  const changes = ctx.changes.map(({ change, paragraph }) => ({
    ...change,
    block: blockOf(paragraph),
  }));
  noteSettled(changes, comments.length, ctx);
  const losses = ctx.losses.list();
  for (const { message } of losses) options.onWarning?.(message);
  return {
    doc,
    changes,
    comments: comments.map(({ comment, paragraph }) => ({ ...comment, block: blockOf(paragraph) })),
    losses,
    images: ctx.extractedImages,
  };
}

/** List a story's tracked changes, and settle them as the options say. */
function settleStory(story: Element, ctx: ImportContext, how = ctx.trackedChanges): void {
  if (!hasChanges(story)) return;
  ctx.changes.push(...findChanges(story));
  settleChanges(story, how);
}

/** Say what became of tracked changes, comments and endnotes. */
function noteSettled(changes: readonly DocxChange[], comments: number, ctx: ImportContext): void {
  const how = ctx.trackedChanges;
  const looks = changes.filter(({ kind }) => kind === 'formatting').length;
  ctx.losses.add('tracked-changes', how === 'mark' ? looks : changes.length, (count) =>
    how === 'mark'
      ? `${counted(count, 'tracked change')} of formatting alone and got no mark.`
      : `${counted(count, 'tracked change')} ${how}ed.`,
  );
  ctx.losses.add('comments', comments, (count) => `${counted(count, 'comment')} left out.`);
  ctx.losses.add('endnotes', ctx.endnotes.size, (count) =>
    count === 1 ? '1 endnote became a footnote.' : `${count} endnotes became footnotes.`,
  );
}

/**
 * Convert a .docx file to a MarkdownDocument.
 *
 * @param data - The raw .docx file as ArrayBuffer or Blob
 * @param options - Import options
 * @returns A MarkdownDocument representing the document content
 */
export async function docxToMarkdownDoc(
  data: ArrayBuffer | Blob,
  options: DocxImportOptions = {},
): Promise<MarkdownDocument> {
  return (await readDocument(data, options, false)).doc;
}

/**
 * Convert a .docx file to a squisq Doc.
 *
 * Convenience wrapper: DOCX → MarkdownDocument → Doc.
 *
 * @param data - The raw .docx file as ArrayBuffer or Blob
 * @param options - Import options
 * @returns A squisq Doc
 */
export async function docxToDoc(
  data: ArrayBuffer | Blob,
  options: DocxImportOptions = {},
): Promise<Doc> {
  const markdownDoc = await docxToMarkdownDoc(data, options);
  return markdownToDoc(markdownDoc);
}

/**
 * Convert a .docx file to a ContentContainer with markdown + extracted images.
 *
 * The container will contain:
 * - The primary markdown document (index.md)
 * - Any embedded images under images/ (e.g., images/image1.png)
 *
 * @param data - The raw .docx file as ArrayBuffer or Blob
 * @param options - Import options
 * @returns A ContentContainer with the document and its media
 */
export async function docxToContainer(
  data: ArrayBuffer | Blob,
  options: DocxImportOptions = {},
): Promise<ContentContainer> {
  const { doc, images } = await readDocument(data, options, true);
  return buildContainer(stringifyMarkdown(doc), images);
}

// ============================================
// Import Context
// ============================================

interface ImportContext {
  /**
   * Converting a header or footer story: tabs mark zone boundaries and
   * PAGE / NUMPAGES / DATE fields become placeholders.
   */
  headerFooterStory?: boolean;
  /** Style ID → heading depth mapping (from styles.xml) */
  headingStyles: Map<string, number>;
  /** Style IDs that represent blockquotes */
  quoteStyles: Set<string>;
  /** Style IDs that represent code blocks */
  codeStyles: Set<string>;
  /** Character style IDs that represent inline code */
  inlineCodeStyles: Set<string>;
  /** Style IDs of list paragraphs, which continue an item when they have no number */
  listStyles: Set<string>;
  /** Style ID → the numbering its paragraphs get from it */
  styleNumbering: Map<string, NumPr>;
  /** Document relationship map: rId → Relationship */
  documentRels: Map<string, Relationship>;
  /** Numbering definitions by numId */
  numbering: Map<string, NumberingInfo>;
  /** Footnote bodies: footnoteId → Element */
  footnotes: Map<string, Element>;
  /** Endnote bodies: endnoteId → Element */
  endnotes: Map<string, Element>;
  /** The note a bookmark marks, for the cross-references to it: bookmark name → identifier */
  noteBookmarks: Map<string, string>;
  /** Part whose relationships are active while converting runs. */
  currentPartPath: string;
  /** The resolved main document part (may differ from the conventional path). */
  mainPartPath: string;
  /** Reference to the OOXML package (for extracting images) */
  pkg: OoxmlPackage;
  /** Import options */
  options: DocxImportOptions;
  trackedChanges: DocxTrackedChanges;
  changes: FoundChange[];
  losses: DocxLosses;
  places: BlockPlaces;
  /** Reads what only a paged document has, when that is asked for. */
  paper?: PaperImport;
  /** Pictures become files of a container, collected in `extractedImages`. */
  imagesAsFiles?: boolean;
  /** Collected image files: relative path → { data, mimeType } */
  extractedImages: Map<string, { data: ArrayBuffer; mimeType: string }>;
  /** Counter for generating unique image filenames */
  imageCounter: number;
  /** Word online-video drawings converted so far (see `absorbVideoCaption`). */
  videoDrawings: number;
  /** Paragraphs that hold a converted online-video drawing. */
  videoParagraphs: WeakSet<MarkdownBlockNode>;
}

interface NumberingLevel {
  ordered: boolean;
  /** The first item's number. */
  start: number;
  /** Where an item's text starts, in twips. */
  left: number;
}

/** What a paragraph or a style says about numbering; either part may be left to its base. */
interface NumPr {
  numId: string | null;
  ilvl: number | null;
  /** How deep a style's items are nested, when that is not `ilvl`. */
  depth?: number;
}

interface NumberingInfo {
  levels: Map<number, NumberingLevel>; // ilvl → level
}

async function buildImportContext(
  pkg: OoxmlPackage,
  options: DocxImportOptions,
  mainPartPath: string = DOCX_MAIN_PART,
): Promise<ImportContext> {
  const ctx: ImportContext = {
    headingStyles: new Map(),
    quoteStyles: new Set(),
    codeStyles: new Set(),
    inlineCodeStyles: new Set(),
    listStyles: new Set(['ListParagraph']),
    styleNumbering: new Map(),
    documentRels: new Map(),
    numbering: new Map(),
    footnotes: new Map(),
    endnotes: new Map(),
    noteBookmarks: new Map(),
    currentPartPath: mainPartPath,
    mainPartPath,
    pkg,
    options,
    trackedChanges: options.trackedChanges ?? 'accept',
    changes: [],
    losses: new DocxLosses(),
    places: new BlockPlaces(),
    extractedImages: new Map(),
    imageCounter: 0,
    videoDrawings: 0,
    videoParagraphs: new WeakSet(),
  };

  // Initialize with built-in defaults
  for (const [id, depth] of Object.entries(HEADING_STYLE_MAP)) {
    ctx.headingStyles.set(id, depth);
  }
  for (const id of QUOTE_STYLE_IDS) {
    ctx.quoteStyles.add(id);
  }
  for (const id of CODE_STYLE_IDS) {
    ctx.codeStyles.add(id);
  }
  for (const id of INLINE_CODE_STYLE_IDS) {
    ctx.inlineCodeStyles.add(id);
  }

  await parseStyles(pkg, ctx);

  const rels = await getPartRelationships(pkg, mainPartPath);
  for (const rel of rels) {
    ctx.documentRels.set(rel.id, rel);
  }

  await parseNumbering(pkg, ctx);

  await parseFootnotes(pkg, ctx);

  await parseEndnotes(pkg, ctx);

  return ctx;
}

// ============================================
// Styles Parsing
// ============================================

/** What one style says itself; what it leaves out comes from the style it is based on. */
interface StyleFacts {
  basedOn: string | null;
  /** Heading depth, or 0 for a style set to be body text. */
  heading?: number;
  role?: 'quote' | 'code' | 'list';
  numPr?: NumPr;
}

/** A style name or id without case and spaces: Word's own names are the same in every language. */
const styleKey = (name: string): string => name.replace(/\s+/g, '').toLowerCase();
const styleKeys = (ids: Iterable<string>): Set<string> => new Set(Array.from(ids, styleKey));

const HEADING_KEYS = new Map(
  Object.entries(HEADING_STYLE_MAP).map(([id, depth]) => [styleKey(id), depth]),
);
const QUOTE_KEYS = styleKeys(QUOTE_STYLE_IDS);
const CODE_KEYS = styleKeys(CODE_STYLE_IDS);
const INLINE_CODE_KEYS = styleKeys([...CODE_STYLE_IDS, ...INLINE_CODE_STYLE_IDS]);

function readStyleFacts(style: Element, styleId: string, isCharacter: boolean): StyleFacts {
  const childValue = (name: string): string | null => {
    const child = getFirstChildElement(style, name);
    return child && getAttr(child, 'val');
  };
  const name = childValue('name') ?? '';
  const keys = [styleKey(name), styleKey(styleId)];
  const facts: StyleFacts = { basedOn: childValue('basedOn') };
  if (isCharacter) {
    if (keys.some((key) => INLINE_CODE_KEYS.has(key))) facts.role = 'code';
    return facts;
  }

  if (keys.some((key) => QUOTE_KEYS.has(key))) facts.role = 'quote';
  else if (keys.some((key) => CODE_KEYS.has(key))) facts.role = 'code';
  else if (keys.includes('listparagraph')) facts.role = 'list';

  facts.heading = HEADING_KEYS.get(keys[0]!);
  const pPr = getFirstChildElement(style, 'pPr');
  if (!pPr) return facts;
  const outlineLevel = childInt(pPr, 'outlineLvl');
  if (outlineLevel !== null) {
    if (outlineLevel >= 0 && outlineLevel <= 5) facts.heading = outlineLevel + 1;
    else facts.heading ??= 0;
  }
  const numPr = readNumPr(pPr);
  if (numPr) {
    // Word nests its own lists of lists by style: List Bullet 2 is the level
    // under List Bullet, with a numbering definition of its own.
    const nested = /^list(?:bullet|number)([2-5])$/.exec(keys[0]!);
    facts.numPr = nested ? { ...numPr, depth: Number(nested[1]) - 1 } : numPr;
  }
  return facts;
}

async function parseStyles(pkg: OoxmlPackage, ctx: ImportContext): Promise<void> {
  const doc = await getPartXml(pkg, 'word/styles.xml');
  if (!doc) return;

  const styles = doc.getElementsByTagNameNS(NS_WML, 'style');
  // Fallback for documents that don't use namespace prefixes properly
  const stylesList = styles.length > 0 ? styles : doc.getElementsByTagName('style');

  const characterStyles = new Set<string>();
  const facts = new Map<string, StyleFacts>();
  for (const style of Array.from(stylesList)) {
    const styleId = getAttr(style, 'styleId');
    if (!styleId) continue;
    const isCharacter = getAttr(style, 'type') === 'character';
    if (isCharacter) characterStyles.add(styleId);
    facts.set(styleId, readStyleFacts(style, styleId, isCharacter));
  }

  const effective = <K extends keyof StyleFacts>(
    styleId: string,
    key: K,
  ): StyleFacts[K] | undefined => {
    const seen = new Set<string>();
    let id: string | null = styleId;
    while (id && !seen.has(id)) {
      seen.add(id);
      const style: StyleFacts | undefined = facts.get(id);
      if (style?.[key] !== undefined) return style[key];
      id = style?.basedOn ?? null;
    }
    return undefined;
  };
  for (const styleId of facts.keys()) {
    const role = effective(styleId, 'role');
    if (characterStyles.has(styleId)) {
      if (role === 'code') ctx.inlineCodeStyles.add(styleId);
      continue;
    }
    if (role === 'quote') ctx.quoteStyles.add(styleId);
    if (role === 'code') ctx.codeStyles.add(styleId);
    if (role === 'list') ctx.listStyles.add(styleId);
    const heading = effective(styleId, 'heading');
    if (heading) ctx.headingStyles.set(styleId, heading);
    const numPr = effective(styleId, 'numPr');
    if (numPr) ctx.styleNumbering.set(styleId, numPr);
  }
}

// ============================================
// Numbering Parsing
// ============================================

async function parseNumbering(pkg: OoxmlPackage, ctx: ImportContext): Promise<void> {
  const doc = await getPartXml(pkg, 'word/numbering.xml');
  if (!doc) return;

  // Parse abstract numbering definitions
  const abstractNums = new Map<string, NumberingInfo['levels']>(); // abstractNumId → levels

  const abstractNumEls = getAllElements(doc, 'abstractNum');
  for (const absNum of abstractNumEls) {
    const absId = getAttr(absNum, 'abstractNumId');
    if (!absId) continue;

    const levels: NumberingInfo['levels'] = new Map();
    const lvlEls = getAllChildElements(absNum, 'lvl');
    for (const lvl of lvlEls) {
      const ilvlStr = getAttr(lvl, 'ilvl');
      if (ilvlStr === null) continue;
      const ilvl = parseInt(ilvlStr, 10);

      const numFmtEl = getFirstChildElement(lvl, 'numFmt');
      const numFmt = numFmtEl ? getAttr(numFmtEl, 'val') : null;

      const ordered = numFmt !== null && !BULLET_NUM_FORMATS.has(numFmt);
      const left = leftIndent(getFirstChildElement(lvl, 'pPr')) ?? defaultIndent(ilvl);
      levels.set(ilvl, { ordered, start: childInt(lvl, 'start') ?? 1, left });
    }

    abstractNums.set(absId, levels);
  }

  // Parse concrete num → abstractNum mappings
  const numEls = getAllElements(doc, 'num');
  for (const num of numEls) {
    const numId = getAttr(num, 'numId');
    if (!numId) continue;

    const abstractNumIdEl = getFirstChildElement(num, 'abstractNumId');
    const absId = abstractNumIdEl ? getAttr(abstractNumIdEl, 'val') : null;
    if (!absId) continue;

    const abstractLevels = abstractNums.get(absId);
    if (!abstractLevels) continue;
    const levels = new Map(abstractLevels);
    for (const override of getAllChildElements(num, 'lvlOverride')) {
      const ilvl = parseInt(getAttr(override, 'ilvl') ?? '', 10);
      const start = childInt(override, 'startOverride');
      const level = levels.get(ilvl);
      if (level && start !== null) levels.set(ilvl, { ...level, start });
    }
    ctx.numbering.set(numId, { levels });
  }
}

// ============================================
// Footnotes Parsing
// ============================================

async function parseFootnotes(pkg: OoxmlPackage, ctx: ImportContext): Promise<void> {
  const doc = await getPartXml(pkg, 'word/footnotes.xml');
  if (!doc) return;

  const footnoteEls = getAllElements(doc, 'footnote');
  for (const fn of footnoteEls) {
    const id = getAttr(fn, 'id');
    const type = getAttr(fn, 'type');
    // Skip separator and continuation separator footnotes
    if (!id || type === 'separator' || type === 'continuationSeparator') continue;
    ctx.footnotes.set(id, fn);
  }
}

async function parseEndnotes(pkg: OoxmlPackage, ctx: ImportContext): Promise<void> {
  const doc = await getPartXml(pkg, 'word/endnotes.xml');
  if (!doc) return;

  const endnoteEls = getAllElements(doc, 'endnote');
  for (const note of endnoteEls) {
    const id = getAttr(note, 'id');
    const type = getAttr(note, 'type');
    if (!id || type === 'separator' || type === 'continuationSeparator') continue;
    ctx.endnotes.set(id, note);
  }
}

// ============================================
// Body Conversion
// ============================================

/**
 * Convert the main story, plus the document's header and footer: those
 * become the `squisq-header` / `squisq-footer` frontmatter every rendition
 * draws, rather than body content.
 */
async function convertDocumentStories(
  body: Element,
  ctx: ImportContext,
): Promise<MarkdownDocument> {
  ctx.noteBookmarks = readNoteBookmarks(body);
  const bodyBlocks = await convertBody(body, ctx);
  const stories: Record<string, string> = {};
  for (const kind of ['header', 'footer'] as const) {
    const source = await readHeaderFooterStory(body, ctx, kind);
    if (source) stories[HEADER_FOOTER_FRONTMATTER_KEYS[kind]] = source;
  }
  const noteDefinitions = await convertNoteDefinitions(ctx);
  const doc: MarkdownDocument = {
    type: 'document',
    children: [...bodyBlocks, ...noteDefinitions],
    ...(Object.keys(stories).length > 0 ? { frontmatter: stories } : {}),
  };
  // Word numbers its notes and gives them no label, so the identifiers above
  // are this importer's invention (`fn1`, `endnote2`). Renumber to what a
  // reader expects — and to what the author most likely typed — so a
  // markdown → DOCX → markdown trip comes back spelled the way it went in.
  renumberFootnotes(doc);
  return doc;
}

/** Convert the main story together with its pages. See `importPaper.ts`. */
async function convertPaper(
  data: ArrayBuffer | Blob,
  body: Element,
  ctx: ImportContext,
): Promise<MarkdownDocument> {
  const { WordTemplate } = await import('./paper/template.js');
  const bytes = data instanceof Blob ? await data.arrayBuffer() : data;
  const template = await WordTemplate.open(bytes, ctx.options.signal);
  const stories = new Map<string, RunningStory | null>();
  const tools: PaperTools = {
    runs: (paragraph) => convertRuns(paragraph, ctx),
    listDepth: (paragraph) => getNumPr(paragraph, ctx)?.depth ?? null,
    list: (elements) => collectList(elements, 0, ctx),
    table: (table) => convertTable(table, ctx),
    alert: (table) => convertAlertTable(table, ctx),
    isQuote: (styleId) => ctx.quoteStyles.has(styleId),
    isCode: (styleId) => ctx.codeStyles.has(styleId),
    running: async (relationship, page) => {
      const target = ctx.documentRels.get(relationship)?.target;
      if (!target) return null;
      const path = resolveTarget(baseDirOf(ctx.mainPartPath), target);
      if (!stories.has(path)) stories.set(path, await readRunningPart(path, ctx, page));
      return stories.get(path)!;
    },
    formatted: (text, rPr) => formattedText(text, parseRunFormat(rPr, ctx)),
    note: (element, node) => ctx.places.note(element, node),
    losses: ctx.losses,
  };
  const paper = new PaperImport(template, tools);
  ctx.paper = paper;
  ctx.noteBookmarks = readNoteBookmarks(body);
  const { blocks, frontmatter } = await paper.read(body, [
    ...ctx.footnotes.values(),
    ...ctx.endnotes.values(),
  ]);
  const properties = await getPartXml(ctx.pkg, 'docProps/core.xml');
  const title = properties?.getElementsByTagName('dc:title')[0]?.textContent?.trim();
  const doc: MarkdownDocument = {
    type: 'document',
    children: [...blocks, ...(await convertNoteDefinitions(ctx))],
    frontmatter: { ...(title ? { title } : {}), ...frontmatter },
  };
  paper.finish(doc);
  renumberFootnotes(doc);
  return doc;
}

/** The identifier of the note an element marks, or null when it marks none. */
function noteIdentifier(el: Element): string | null {
  const prefix = { footnoteReference: 'fn', endnoteReference: 'endnote' }[el.localName];
  const id = prefix ? getAttr(el, 'id') : null;
  return id && id !== '0' && id !== '-1' ? `${prefix}${id}` : null;
}

/** Each bookmark that holds a note's mark, with the note. */
function readNoteBookmarks(body: Element): Map<string, string> {
  const notes = new Map<string, string>();
  const open = new Map<string, string>();
  const walk = (parent: Element): void => {
    for (const el of Array.from(parent.children)) {
      const identifier = noteIdentifier(el);
      if (identifier) {
        for (const name of open.values()) if (!notes.has(name)) notes.set(name, identifier);
      } else if (el.localName === 'bookmarkStart') {
        open.set(getAttr(el, 'id') ?? '', getAttr(el, 'name') ?? '');
      } else if (el.localName === 'bookmarkEnd') {
        open.delete(getAttr(el, 'id') ?? '');
      } else {
        walk(el);
      }
    }
  };
  walk(body);
  return notes;
}

/** Marks a tab in a header or footer paragraph: where one zone ends and the next begins. */
const ZONE_BREAK = '\uE0F0';

/** What a field stands for, or null for one whose result is its text. */
function fieldNode(instruction: string, ctx: ImportContext): MarkdownInlineNode | null {
  if (ctx.headerFooterStory) {
    const placeholder = fieldPlaceholder(instruction);
    return placeholder ? { type: 'text', value: placeholder } : null;
  }
  // A note cited again: a cross-reference to the bookmark at its mark.
  const bookmark = /^\s*NOTEREF\s+"?([^\s"]+)/i.exec(instruction)?.[1];
  const identifier = bookmark && ctx.noteBookmarks.get(bookmark);
  return identifier ? { type: 'footnoteReference', identifier } : null;
}

/**
 * The field that starts at `children[index]`: its instruction, and the index
 * of its last element. A field is one `fldSimple`, or runs from a `begin` mark
 * over the instruction, a `separate` mark and the cached result to an `end`.
 */
function readField(
  children: Element[],
  index: number,
): { instruction: string; end: number } | null {
  if (children[index]!.localName === 'fldSimple') {
    return { instruction: getAttr(children[index]!, 'instr') ?? '', end: index };
  }
  let instruction = '';
  let depth = 0;
  let inResult = false;
  for (let i = index; i < children.length; i++) {
    for (const el of Array.from(children[i]!.children)) {
      const mark = el.localName === 'fldChar' ? getAttr(el, 'fldCharType') : null;
      if (mark === 'begin') depth++;
      else if (mark === 'separate' && depth === 1) inResult = true;
      else if (mark === 'end' && --depth === 0) return { instruction, end: i };
      else if (el.localName === 'instrText' && depth === 1 && !inResult) {
        instruction += el.textContent ?? '';
      }
    }
    if (depth === 0) return null;
  }
  return null;
}

/** The placeholder a header/footer field stands for, or null for any other field. */
function fieldPlaceholder(instruction: string): string | null {
  const trimmed = instruction.trim();
  const name = trimmed.split(/\s+/)[0]?.toUpperCase();
  if (name === 'PAGE') return '{[page]}';
  if (name === 'NUMPAGES' || name === 'SECTIONPAGES') return '{[pages]}';
  if (name === 'DATE') {
    const picture = /\\@\s*"([^"]*)"/.exec(trimmed)?.[1] ?? '';
    if (/y{4}-M{2}-d{2}/.test(picture)) return '{[date:iso]}';
    if (/M{3,}/.test(picture)) return '{[date]}';
    // Word's DATE with no picture is the short form.
    return '{[date:short]}';
  }
  return null;
}

/**
 * One header or footer story as `squisq-header` / `squisq-footer` source:
 * Word's default story (else its first-page, then even-page one), one row
 * per paragraph or table row. Word's first-page and even-page variants are
 * not carried.
 */
async function readHeaderFooterStory(
  body: Element,
  ctx: ImportContext,
  kind: 'header' | 'footer',
): Promise<string | null> {
  const referenceTypes = new Map<string, string>();
  for (const reference of getAllElements(body, `${kind}Reference`)) {
    const id = reference.getAttributeNS(NS_R, 'id') ?? reference.getAttribute('r:id');
    if (id && !referenceTypes.has(id))
      referenceTypes.set(id, getAttr(reference, 'type') ?? 'default');
  }
  const rank = (id: string): number =>
    ({ default: 0, first: 1, even: 2 })[referenceTypes.get(id) ?? ''] ?? 3;
  const candidates = [...ctx.documentRels.values()]
    .filter((rel) => rel.type.endsWith(`/${kind}`))
    .sort((a, b) => rank(a.id) - rank(b.id));

  let chosen: string | null = null;
  let others = 0;
  for (const relationship of candidates) {
    const partPath = resolveTarget(baseDirOf(ctx.mainPartPath), relationship.target);
    const source = (await readRunningPart(partPath, ctx))?.source;
    if (!source) continue;
    chosen ??= source;
    // One for some pages only, such as the first. Parts no section uses are left over.
    if (source !== chosen && referenceTypes.has(relationship.id)) others++;
  }
  ctx.losses.add('headers', others, (count) =>
    count === 1
      ? '1 header or footer that only some pages have was left out.'
      : `${count} headers or footers that only some pages have were left out.`,
  );
  return chosen;
}

/** A header or footer part: its words as source, and the numbers and rules it draws. */
async function readRunningPart(
  partPath: string,
  ctx: ImportContext,
  page: MarginPage = LETTER,
): Promise<RunningStory | null> {
  const root = (await getPartXml(ctx.pkg, partPath))?.documentElement;
  if (!root) return null;
  settleStory(root, ctx, ctx.trackedChanges === 'reject' ? 'reject' : 'accept');
  // Numbers down the margin are no words of a header.
  const marks = takeMarginMarks(root, page);
  const documentRelationships = ctx.documentRels;
  const previousPartPath = ctx.currentPartPath;
  const partRelationships = await getPartRelationships(ctx.pkg, partPath);
  ctx.documentRels = new Map(partRelationships.map((rel) => [rel.id, rel]));
  ctx.currentPartPath = partPath;
  ctx.headerFooterStory = true;
  try {
    return { root, marks, source: formatHeaderFooterSource(await storyRows(root, ctx)) };
  } finally {
    ctx.documentRels = documentRelationships;
    ctx.currentPartPath = previousPartPath;
    ctx.headerFooterStory = false;
  }
}

/** The page shapes are placed on when nobody asks what they are. */
const LETTER: MarginPage = {
  width: 612,
  height: 792,
  margins: { top: 72, right: 72, bottom: 72, left: 72 },
};

type ZoneRow = Partial<Record<HeaderFooterAlign, string>>;

async function storyRows(container: Element, ctx: ImportContext): Promise<ZoneRow[]> {
  const rows: ZoneRow[] = [];
  for (const child of Array.from(container.children)) {
    if (child.localName === 'p') {
      const row = await paragraphRow(child, ctx);
      if (row) rows.push(row);
    } else if (child.localName === 'tbl') {
      // A header laid out as a table: its cells are the zones.
      for (const tr of Array.from(child.children).filter((el) => el.localName === 'tr')) {
        const cells: MarkdownInlineNode[][] = [];
        for (const tc of Array.from(tr.children).filter((el) => el.localName === 'tc')) {
          const nodes: MarkdownInlineNode[] = [];
          for (const p of Array.from(tc.children).filter((el) => el.localName === 'p')) {
            const inlines = (await convertRuns(p, ctx)).filter((node) => node.type !== 'break');
            if (inlines.length === 0) continue;
            if (nodes.length > 0) nodes.push({ type: 'text', value: ' ' });
            nodes.push(...inlines);
          }
          cells.push(nodes);
        }
        const row = zonesToRow(cells.map(zoneSource), null);
        if (row) rows.push(row);
      }
    } else if (child.localName === 'sdt') {
      const content = getFirstChildElement(child, 'sdtContent');
      if (content) rows.push(...(await storyRows(content, ctx)));
    }
  }
  return rows;
}

async function paragraphRow(p: Element, ctx: ImportContext): Promise<ZoneRow | null> {
  const nodes = (await convertRuns(p, ctx)).filter((node) => node.type !== 'break');
  const zones: MarkdownInlineNode[][] = [[]];
  for (const node of nodes) {
    if (node.type !== 'text' || !node.value.includes(ZONE_BREAK)) {
      zones[zones.length - 1].push(node);
      continue;
    }
    node.value.split(ZONE_BREAK).forEach((value, index) => {
      if (index > 0) zones.push([]);
      if (value) zones[zones.length - 1].push({ type: 'text', value });
    });
  }
  const pPr = getFirstChildElement(p, 'pPr');
  const jc = pPr ? getAttr(getFirstChildElement(pPr, 'jc') ?? pPr, 'val') : null;
  return zonesToRow(zones.map(zoneSource), jc);
}

/** Zone sources → aligned zones: by tab count, else by the paragraph's alignment. */
function zonesToRow(parts: string[], justification: string | null): ZoneRow | null {
  if (parts.every((part) => !part)) return null;
  if (parts.length === 1) {
    const align: HeaderFooterAlign =
      justification === 'center'
        ? 'center'
        : justification === 'right' || justification === 'end'
          ? 'right'
          : 'left';
    return { [align]: parts[0] };
  }
  const row: ZoneRow = {};
  if (parts[0]) row.left = parts[0];
  const middle = parts.slice(1, -1).filter(Boolean).join(' ');
  if (middle) row.center = middle;
  if (parts[parts.length - 1]) row.right = parts[parts.length - 1];
  return row;
}

/** One zone's inline content as Markdown, its own ` | ` escaped so it stays one zone. */
function zoneSource(nodes: MarkdownInlineNode[]): string {
  if (nodes.length === 0) return '';
  const markdown = stringifyMarkdown({
    type: 'document',
    children: [{ type: 'paragraph', children: nodes }],
  })
    .replace(/\s+/g, ' ')
    .trim();
  const parts = splitHeaderFooterZones(markdown);
  return parts.length > 1 ? parts.join(' \\| ') : markdown;
}

async function convertBody(body: Element, ctx: ImportContext): Promise<MarkdownBlockNode[]> {
  return convertBlockElements(Array.from(body.children), ctx);
}

async function convertBlockElements(
  children: Element[],
  ctx: ImportContext,
): Promise<MarkdownBlockNode[]> {
  const result: MarkdownBlockNode[] = [];
  // The code block the previous paragraph was a line of.
  let openCode: MarkdownCodeBlock | null = null;

  let i = 0;
  while (i < children.length) {
    const el = children[i];
    const localName = el.localName;

    if (localName === 'p') {
      const numPr = getNumPr(el, ctx);
      if (numPr) {
        const { node, consumed } = await collectList(children, i, ctx);
        result.push(node);
        for (const item of children.slice(i, i + consumed)) ctx.places.note(item, node);
        i += consumed;
        continue;
      }

      const videoDrawingsBefore = ctx.videoDrawings;
      const block = await convertParagraph(el, ctx);
      if (block && ctx.videoDrawings > videoDrawingsBefore) ctx.videoParagraphs.add(block);
      if (block?.type === 'code' && openCode && result[result.length - 1] === openCode) {
        // Word holds a code block as one paragraph per line.
        openCode.value += `\n${block.value}`;
      } else {
        if (block && !absorbVideoCaption(result, block, ctx)) result.push(block);
        openCode = block?.type === 'code' ? block : null;
      }
      if (block) ctx.places.note(el, result[result.length - 1]!);
      i++;
    } else if (localName === 'tbl') {
      const table = (await convertAlertTable(el, ctx)) ?? (await convertTable(el, ctx));
      if (table) {
        result.push(table);
        ctx.places.note(el, table);
      }
      i++;
    } else if (localName === 'sdt') {
      const content = getFirstChildElement(el, 'sdtContent');
      if (content) result.push(...(await convertBlockElements(Array.from(content.children), ctx)));
      i++;
    } else if (
      localName === 'ins' ||
      localName === 'moveTo' ||
      localName === 'customXml' ||
      localName === 'smartTag' ||
      localName === 'fldSimple'
    ) {
      result.push(...(await convertBlockElements(Array.from(el.children), ctx)));
      i++;
    } else if (localName === 'AlternateContent') {
      const selected = getFirstChildElement(el, 'Choice') ?? getFirstChildElement(el, 'Fallback');
      if (selected)
        result.push(...(await convertBlockElements(Array.from(selected.children), ctx)));
      i++;
    } else if (localName === 'oMath' || localName === 'oMathPara') {
      const value = equationText(el).trim();
      if (value) result.push({ type: 'paragraph', children: [{ type: 'text', value }] });
      i++;
    } else {
      // Skip unknown elements (sectPr, bookmarkStart, etc.)
      i++;
    }
  }

  return result;
}

/**
 * Drop the caption paragraph that follows a Word online video when it is only
 * a link to the same video — the export writes one (the title, linking to the
 * page) so a printed copy names the video. Its text becomes the video's title
 * when the drawing had none. Only a paragraph made from a video DRAWING
 * absorbs a caption: two authored links in a row stay two paragraphs.
 */
function absorbVideoCaption(
  result: MarkdownBlockNode[],
  block: MarkdownBlockNode,
  ctx: ImportContext,
): boolean {
  const previous = result[result.length - 1];
  if (previous?.type !== 'paragraph' || block.type !== 'paragraph') return false;
  if (!ctx.videoParagraphs.has(previous)) return false;
  const video = findBlockVideoEmbed(previous);
  const caption = findBlockVideoEmbed(block);
  if (!video || !caption || caption.embed.watchUrl !== video.embed.watchUrl) return false;
  if (!video.title && caption.title) {
    previous.children = [
      {
        type: 'link',
        url: video.embed.watchUrl,
        children: [{ type: 'text', value: caption.title }],
      },
    ];
  }
  return true;
}

// ============================================
// Paragraph Conversion
// ============================================

async function convertParagraph(
  el: Element,
  ctx: ImportContext,
): Promise<MarkdownBlockNode | null> {
  if (isUncitedNotesParagraph(el)) return null;
  const pPr = getFirstChildElement(el, 'pPr');
  const styleId = getParagraphStyleId(pPr);

  if (styleId && ctx.headingStyles.has(styleId)) {
    const depth = ctx.headingStyles.get(styleId)!;
    const inlines = await convertRuns(el, ctx);
    if (inlines.length === 0) return null;
    return {
      type: 'heading',
      depth: Math.min(Math.max(depth, 1), 6) as 1 | 2 | 3 | 4 | 5 | 6,
      children: inlines,
    } satisfies MarkdownHeading;
  }

  if (styleId && ctx.quoteStyles.has(styleId)) {
    const inlines = await convertRuns(el, ctx);
    if (inlines.length === 0) return null;
    const paragraph: MarkdownParagraph = { type: 'paragraph', children: inlines };
    return { type: 'blockquote', children: [paragraph] } satisfies MarkdownBlockquote;
  }

  if (styleId && ctx.codeStyles.has(styleId)) {
    const text = getElementTextContent(el);
    return { type: 'code', value: text } satisfies MarkdownCodeBlock;
  }

  // Regular paragraph
  const inlines = await convertRuns(el, ctx);
  if (inlines.length === 0) return null;
  return { type: 'paragraph', children: inlines } satisfies MarkdownParagraph;
}

/** The marks the export closes a document with, for the notes its text does not cite. */
function isUncitedNotesParagraph(el: Element): boolean {
  return (
    getAllChildElements(el, 'bookmarkStart').some(
      (bookmark) => getAttr(bookmark, 'name') === UNCITED_NOTES_BOOKMARK,
    ) && !getElementTextContent(el).trim()
  );
}

// ============================================
// Run (Inline) Conversion
// ============================================

async function convertRuns(
  paragraphEl: Element,
  ctx: ImportContext,
): Promise<MarkdownInlineNode[]> {
  const nodes = await convertInlineElements(Array.from(paragraphEl.children), ctx);
  return normalizeParagraphWhitespace(ctx.paper ? ctx.paper.placeCitations(nodes) : nodes);
}

async function convertInlineElements(
  children: Element[],
  ctx: ImportContext,
): Promise<MarkdownInlineNode[]> {
  const result: MarkdownInlineNode[] = [];

  for (let index = 0; index < children.length; index++) {
    const child = children[index]!;
    const localName = child.localName;

    if (localName === 'r' || localName === 'fldSimple') {
      const field = readField(children, index);
      const node =
        field &&
        (fieldNode(field.instruction, ctx) ??
          (await linkField(children, field, index, ctx)) ??
          paperField(children, field, index, ctx));
      if (node) {
        result.push(node);
        index = field.end;
        continue;
      }
    }

    const mark = ctx.trackedChanges === 'mark' ? CHANGE_TAGS[localName] : undefined;
    if (mark) {
      const { nodes, end } = await convertChange(children, index, mark, ctx);
      result.push(...nodes);
      index = end;
    } else if (localName === 'r') {
      const inlines = await convertRun(child, ctx);
      result.push(...inlines);
    } else if (localName === 'hyperlink') {
      const link = await convertHyperlink(child, ctx);
      if (link) result.push(link);
    } else if (localName === 'sdt') {
      const content = getFirstChildElement(child, 'sdtContent');
      if (content) {
        result.push(...(await convertInlineElements(Array.from(content.children), ctx)));
      }
    } else if (
      localName === 'ins' ||
      localName === 'moveTo' ||
      localName === 'customXml' ||
      localName === 'smartTag' ||
      localName === 'fldSimple'
    ) {
      result.push(...(await convertInlineElements(Array.from(child.children), ctx)));
    } else if (localName === 'AlternateContent') {
      // Choice and Fallback represent the same content for different Word
      // versions. Reading both duplicates every text box and legacy image.
      const selected =
        getFirstChildElement(child, 'Choice') ?? getFirstChildElement(child, 'Fallback');
      if (selected) {
        result.push(...(await convertInlineElements(Array.from(selected.children), ctx)));
      }
    } else if (localName === 'drawing' || localName === 'pict') {
      result.push(...(await convertDrawingContent(child, ctx)));
    } else if (localName === 'oMath' || localName === 'oMathPara') {
      const value = equationText(child);
      if (value) result.push({ type: 'text', value } satisfies MarkdownText);
    }
    // Skip pPr, bookmarkStart, bookmarkEnd, etc.
  }

  return result;
}

/** What the field at `children[index]` shows: the elements after its `separate` mark. */
function shownByField(children: Element[], { end }: { end: number }, index: number): Element[] {
  if (children[index]!.localName === 'fldSimple') return Array.from(children[index]!.children);
  let depth = 0;
  for (let at = index; at <= end; at++) {
    for (const el of findDescendants(children[at]!, 'fldChar')) {
      const type = getAttr(el, 'fldCharType');
      if (type === 'begin') depth++;
      else if (type === 'end') depth--;
      else if (depth === 1) return children.slice(at, end + 1);
    }
  }
  return [];
}

/** A link that is written as a field. */
async function linkField(
  children: Element[],
  field: { instruction: string; end: number },
  index: number,
  ctx: ImportContext,
): Promise<MarkdownLink | null> {
  if (ctx.headerFooterStory) return null;
  const match = /^\s*HYPERLINK\b\s*(.*)$/is.exec(field.instruction);
  if (!match) return null;
  const address = /^"([^"]*)"/.exec(match[1]!)?.[1] ?? /^(?!\\)\S+/.exec(match[1]!)?.[0] ?? '';
  const anchor = /\\l\s+"?([^"\s]+)/i.exec(match[1]!)?.[1];
  const url = anchor && !address.includes('#') ? `${address}#${anchor}` : address;
  const shown = await convertInlineElements(shownByField(children, field, index), ctx);
  if (!url || shown.length === 0) return null;
  const link: MarkdownLink = { type: 'link', url, children: mergeAdjacentText(shown) };
  if (anchor && !address) ctx.paper?.link(link, anchor);
  return link;
}

/** What only a paged document has a field for. */
function paperField(
  children: Element[],
  field: { instruction: string; end: number },
  index: number,
  ctx: ImportContext,
): MarkdownInlineNode | null {
  if (!ctx.paper || ctx.headerFooterStory) return null;
  const shown = shownByField(children, field, index).map(getElementTextContent).join('');
  return ctx.paper.field(field.instruction, shown, children.slice(index, field.end + 1));
}

/** The tag that marks the words of each kind of tracked change. */
const CHANGE_TAGS: Readonly<Record<string, 'ins' | 'del'>> = {
  ins: 'ins',
  moveTo: 'ins',
  del: 'del',
  moveFrom: 'del',
};

/**
 * The tracked change at `children[index]` between tags of its own. Word cuts a
 * change into pieces, so those by the same author that follow it join in.
 */
async function convertChange(
  children: Element[],
  index: number,
  tag: 'ins' | 'del',
  ctx: ImportContext,
): Promise<{ nodes: MarkdownInlineNode[]; end: number }> {
  const author = getAttr(children[index]!, 'author');
  const nodes: MarkdownInlineNode[] = [];
  let end = index;
  for (let at = index; at < children.length; at++) {
    const child = children[at]!;
    if (/^(bookmark|comment|proofErr)/.test(child.localName)) continue;
    if (CHANGE_TAGS[child.localName] !== tag || getAttr(child, 'author') !== author) break;
    nodes.push(...(await convertInlineElements(Array.from(child.children), ctx)));
    end = at;
  }
  if (nodes.length === 0) return { nodes, end };
  const attribute = (name: string, value: string | null): string =>
    value ? ` ${name}="${escapeXml(value)}"` : '';
  const date = getAttr(children[index]!, 'date');
  return {
    nodes: [
      htmlTag(`<${tag}${attribute('title', author)}${attribute('datetime', date)}>`),
      ...mergeAdjacentText(nodes),
      htmlTag(`</${tag}>`),
    ],
    end,
  };
}

async function convertRun(runEl: Element, ctx: ImportContext): Promise<MarkdownInlineNode[]> {
  const result: MarkdownInlineNode[] = [];
  const rPr = getFirstChildElement(runEl, 'rPr');
  const format = parseRunFormat(rPr, ctx);

  let text = '';
  const flushText = (): void => {
    if (text) result.push(...formattedText(text, format));
    text = '';
  };

  for (const child of Array.from(runEl.children)) {
    const localName = child.localName;

    if (localName === 't' || localName === 'delText') {
      text += child.textContent ?? '';
      continue;
    }
    if (localName === 'noBreakHyphen') {
      text += '-';
      continue;
    }
    flushText();

    if (localName === 'br' || localName === 'cr') {
      result.push({ type: 'break' } satisfies MarkdownBreak);
    } else if (localName === 'tab' || (localName === 'ptab' && ctx.headerFooterStory)) {
      // Tabs are visible separators in Word. A literal tab is unstable when
      // serialized through Markdown (it may become indentation), so retain the
      // word boundary as a regular space. In a header or footer a tab moves
      // to the next zone (left → center → right).
      result.push({
        type: 'text',
        value: ctx.headerFooterStory ? ZONE_BREAK : ' ',
      } satisfies MarkdownText);
    } else if (localName === 'footnoteReference' || localName === 'endnoteReference') {
      const identifier = noteIdentifier(child);
      if (identifier) {
        result.push({ type: 'footnoteReference', identifier } satisfies MarkdownFootnoteReference);
      }
    } else if (localName === 'drawing' || localName === 'pict' || localName === 'object') {
      result.push(...(await convertDrawingContent(child, ctx)));
    } else if (localName === 'AlternateContent') {
      const selected =
        getFirstChildElement(child, 'Choice') ?? getFirstChildElement(child, 'Fallback');
      if (selected) {
        result.push(...(await convertInlineElements(Array.from(selected.children), ctx)));
      }
    }
  }
  flushText();

  return result;
}

/** A run's text wrapped in the run's formatting. */
function formattedText(text: string, format: RunFormat): MarkdownInlineNode[] {
  if (format.code) return [{ type: 'inlineCode', value: text } satisfies MarkdownInlineCode];

  let node: MarkdownInlineNode = { type: 'text', value: text } satisfies MarkdownText;
  if (format.vertAlign) {
    node =
      format.vertAlign === 'superscript'
        ? ({ type: 'superscript', children: [node] } satisfies MarkdownSuperscript)
        : ({ type: 'subscript', children: [node] } satisfies MarkdownSubscript);
  }
  if (format.strike) {
    node = { type: 'delete', children: [node] } satisfies MarkdownStrikethrough;
  }
  if (format.italic) {
    node = { type: 'emphasis', children: [node] } satisfies MarkdownEmphasis;
  }
  if (format.bold) {
    node = { type: 'strong', children: [node] } satisfies MarkdownStrong;
  }
  // Markdown has no mark of its own for underlining.
  return format.underline ? [htmlTag('<u>'), node, htmlTag('</u>')] : [node];
}

function htmlTag(rawHtml: string): MarkdownInlineNode {
  return { type: 'htmlInline', rawHtml, htmlChildren: [] };
}

async function convertDrawingContent(
  el: Element,
  ctx: ImportContext,
): Promise<MarkdownInlineNode[]> {
  const result: MarkdownInlineNode[] = [];

  // A Word online video: its poster picture carries the provider embed code.
  // It becomes a link to the video's page — a paragraph of only that link is
  // the markdown video form — and the poster itself is not kept.
  const video = readWordVideo(el, (relId) => {
    const rel = ctx.documentRels.get(relId);
    return rel?.targetMode === 'External' ? rel.target : null;
  });
  if (video) {
    const url = video.embed.watchUrl;
    ctx.videoDrawings++;
    return [
      {
        type: 'link',
        url,
        children: [{ type: 'text', value: video.title ?? url }],
      } satisfies MarkdownLink,
    ];
  }

  // A positioned Word shape may be a text box, an image, or both. Text box
  // paragraphs are nested inside the drawing rather than being paragraph
  // siblings, so the normal body walker never sees them.
  const textBoxes = findDescendants(el, 'txbxContent');
  for (const textBox of textBoxes) {
    const inlines = await flattenContainerToInlines(textBox, ctx);
    appendInlineGroup(result, inlines);
  }

  const image = await extractImage(el, ctx);
  if (image) result.push(image);
  if (textBoxes.length > 0 && result.length > 0) {
    // Positioned text boxes are independent visual regions. Several can be
    // anchored in the same otherwise-empty paragraph (for example, labels on
    // a number line); hard boundaries prevent their text from collapsing into
    // one synthetic word during Markdown serialization.
    if (result[0]?.type !== 'break') result.unshift({ type: 'break' } satisfies MarkdownBreak);
    if (result[result.length - 1]?.type !== 'break') {
      result.push({ type: 'break' } satisfies MarkdownBreak);
    }
  }
  return result;
}

async function flattenContainerToInlines(
  container: Element,
  ctx: ImportContext,
): Promise<MarkdownInlineNode[]> {
  const result: MarkdownInlineNode[] = [];

  for (const child of Array.from(container.children)) {
    if (child.localName === 'p') {
      appendInlineGroup(result, await convertRuns(child, ctx));
    } else if (child.localName === 'tbl') {
      appendInlineGroup(result, await flattenTableToInlines(child, ctx));
    } else if (child.localName === 'sdt') {
      const content = getFirstChildElement(child, 'sdtContent');
      if (content) appendInlineGroup(result, await flattenContainerToInlines(content, ctx));
    } else if (
      child.localName === 'ins' ||
      child.localName === 'moveTo' ||
      child.localName === 'customXml' ||
      child.localName === 'smartTag' ||
      child.localName === 'fldSimple'
    ) {
      appendInlineGroup(result, await flattenContainerToInlines(child, ctx));
    } else if (child.localName === 'AlternateContent') {
      const selected =
        getFirstChildElement(child, 'Choice') ?? getFirstChildElement(child, 'Fallback');
      if (selected) appendInlineGroup(result, await flattenContainerToInlines(selected, ctx));
    } else if (child.localName === 'r' || child.localName === 'hyperlink') {
      appendInlineGroup(result, await convertInlineElements([child], ctx));
    }
  }

  return mergeAdjacentText(result);
}

async function flattenTableToInlines(
  table: Element,
  ctx: ImportContext,
): Promise<MarkdownInlineNode[]> {
  const result: MarkdownInlineNode[] = [];
  for (const row of getAllChildElements(table, 'tr')) {
    for (const cell of getAllChildElements(row, 'tc')) {
      appendInlineGroup(result, await flattenContainerToInlines(cell, ctx));
    }
  }
  return mergeAdjacentText(result);
}

function appendInlineGroup(target: MarkdownInlineNode[], group: MarkdownInlineNode[]): void {
  if (group.length === 0) return;
  if (target.length > 0 && target[target.length - 1]?.type !== 'break') {
    target.push({ type: 'break' } satisfies MarkdownBreak);
  }
  target.push(...group);
}

interface RunFormat {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  underline: boolean;
  /** `w:vertAlign`, when it names a real offset (`baseline` counts as none). */
  vertAlign: 'superscript' | 'subscript' | null;
}

function parseRunFormat(rPr: Element | null, ctx: ImportContext): RunFormat {
  if (!rPr) {
    const plain = { bold: false, italic: false, strike: false, code: false };
    return { ...plain, underline: false, vertAlign: null };
  }

  // Check for inline code via character style
  const rStyle = getFirstChildElement(rPr, 'rStyle');
  const charStyleId = rStyle ? getAttr(rStyle, 'val') : null;

  /** Null when the run says nothing about it, so that its paragraph's style decides. */
  const toggle = (name: string, style: string): boolean | null => {
    const own = getFirstChildElement(rPr, name);
    if (own) return !isFalseToggle(own);
    return charStyleId === style ? true : null;
  };
  const base = ctx.paper?.base;
  const bold = (toggle('b', 'Strong') ?? false) && !base?.bold;
  // Emphasis within italic text stands upright.
  const italic = (toggle('i', 'Emphasis') ?? base?.italic ?? false) !== (base?.italic ?? false);
  const strike = toggle('strike', '') ?? false;
  const isLink = charStyleId === 'Hyperlink' || charStyleId === 'FollowedHyperlink';
  const underline = Boolean(ctx.paper) && isUnderlined(rPr) && !isLink;

  const isCodeStyle = charStyleId ? ctx.inlineCodeStyles.has(charStyleId) : false;

  // Check for monospace font as a code indicator
  const rFonts = getFirstChildElement(rPr, 'rFonts');
  const fontName = rFonts ? (getAttr(rFonts, 'ascii') ?? getAttr(rFonts, 'hAnsi') ?? '') : '';
  const isMonospace = /consolas|courier|mono/i.test(fontName);

  // Word's own footnote/endnote reference marks also carry `vertAlign`, but
  // they live in a `w:footnoteReference` child rather than a `w:t`, so they are
  // converted elsewhere and never reach the text branch that reads this.
  const vertAlignEl = getFirstChildElement(rPr, 'vertAlign');
  const vertAlignVal = vertAlignEl ? getAttr(vertAlignEl, 'val') : null;
  const vertAlign =
    vertAlignVal === 'superscript' || vertAlignVal === 'subscript' ? vertAlignVal : null;

  return { bold, italic, strike, code: isCodeStyle || isMonospace, underline, vertAlign };
}

function isFalseToggle(el: Element): boolean {
  const val = getAttr(el, 'val');
  return val === '0' || val === 'false' || val === 'off';
}

// ============================================
// Hyperlink Conversion
// ============================================

async function convertHyperlink(el: Element, ctx: ImportContext): Promise<MarkdownLink | null> {
  const rId = el.getAttributeNS(NS_R, 'id') ?? el.getAttribute('r:id');

  let url = '';
  if (rId) {
    const rel = ctx.documentRels.get(rId);
    if (rel) url = rel.target;
  }

  // `w:anchor` alone is a bookmark of this document; beside an address, a place in that page.
  const anchor = getAttr(el, 'anchor');
  if (anchor && !url.includes('#')) url += `#${anchor}`;

  const inlines = await convertInlineElements(Array.from(el.children), ctx);

  if (inlines.length === 0) return null;

  // A link is underlined as it is.
  const words = inlines.filter(
    (node) => node.type !== 'htmlInline' || !/^<\/?u>$/.test(node.rawHtml),
  );
  const link: MarkdownLink = { type: 'link', url, children: mergeAdjacentText(words) };
  if (anchor && !rId) ctx.paper?.link(link, anchor);
  return link;
}

// ============================================
// Image Extraction
// ============================================

async function extractImage(
  el: Element,
  ctx: ImportContext,
): Promise<MarkdownImage | MarkdownText | null> {
  // DrawingML uses <a:blip r:embed="...">; older Word/VML documents use
  // <v:imagedata r:id="...">. Supporting both also recovers many scanned
  // forms and older templates in the corpus.
  const blip = firstDescendant(el, 'blip');
  const imageData = firstDescendant(el, 'imagedata');
  const rId = blip
    ? (blip.getAttributeNS(NS_R, 'embed') ?? blip.getAttribute('r:embed'))
    : (imageData?.getAttributeNS(NS_R, 'id') ??
      imageData?.getAttribute('r:id') ??
      imageData?.getAttribute('o:relid'));
  if (!rId) return null;

  const rel = ctx.documentRels.get(rId);
  if (!rel || rel.targetMode === 'External') return null;

  // Alt text from the drawing's docPr element, or an older VML shape's own
  const docPr = firstDescendant(el, 'docPr');
  const shape = firstDescendant(el, 'shape');
  const alt =
    docPr?.getAttribute('descr') ||
    docPr?.getAttribute('title') ||
    shape?.getAttribute('alt') ||
    shape?.getAttribute('title');

  if (!ctx.imagesAsFiles && !ctx.options.extractImages) {
    return { type: 'text', value: alt ? `[Image: ${alt}]` : '[Image]' };
  }

  const target = resolveTarget(baseDirOf(ctx.currentPartPath), rel.target);

  const data = await getPartBinary(ctx.pkg, target);
  if (!data) return null;

  const dot = target.lastIndexOf('.');
  const ext = dot !== -1 ? target.slice(dot).toLowerCase() : '.png';
  const mimeType = extToMime(ext);

  if (!ctx.imagesAsFiles) {
    return {
      type: 'image',
      url: arrayBufferToBase64DataUrl(data, mimeType),
      alt: alt || 'Image',
    };
  }

  // Generate a unique image path
  ctx.imageCounter++;
  const imagePath = `images/image${ctx.imageCounter}${ext}`;

  ctx.extractedImages.set(imagePath, { data, mimeType });

  return {
    type: 'image',
    url: imagePath,
    alt: alt || 'Image',
  };
}

// ============================================
// List Collection
// ============================================

interface ListResult {
  node: MarkdownList;
  consumed: number;
}

interface NumPrInfo {
  numId: string;
  /** The level of the numbering definition, which gives the item's marker. */
  ilvl: number;
  /** How deep the item is nested. */
  depth: number;
  /** Where the item's text starts, in twips, when it is deeper than its level. */
  left?: number;
}

/**
 * The list starting at `startIdx`, with each deeper level nested in the item
 * above it. Word keeps lists as flat paragraphs, each naming its level; a
 * nested list may use its parent's `numId` or one of its own. Ends at the
 * first paragraph that is no list item nor continues one, belongs to another
 * list at this level, or is at `parentDepth` or above.
 */
async function collectList(
  elements: Element[],
  startIdx: number,
  ctx: ImportContext,
  parentDepth = -1,
): Promise<ListResult> {
  const items: MarkdownListItem[] = [];
  let level = getNumPr(elements[startIdx], ctx)!;

  let i = startIdx;
  while (i < elements.length) {
    const el = elements[i];
    const numPr = el.localName === 'p' ? getNumPr(el, ctx) : null;
    const parent = items[items.length - 1];
    if (!numPr && parent && continuesItem(el, level, ctx)) {
      const paragraph = await convertParagraph(el, ctx);
      if (paragraph) parent.children.push(paragraph);
      i++;
      continue;
    }
    if (!numPr || numPr.depth <= parentDepth) break;

    if (numPr.depth > level.depth) {
      const nested = await collectList(elements, i, ctx, level.depth);
      // Some Word producers emit an empty parent-level numbering paragraph
      // before the first real (more deeply indented) item. With no parent item
      // to attach to, retain those items at this level instead of silently
      // discarding the entire nested subtree.
      if (parent) parent.children.push(nested.node);
      else items.push(...nested.node.children);
      i += nested.consumed;
      continue;
    }

    if (numPr.numId !== level.numId) break;
    // A list that started at a deeper level ends where another kind of marker starts.
    if (
      numPr.depth < level.depth &&
      numberingLevel(numPr, ctx).ordered !== numberingLevel(level, ctx).ordered
    ) {
      break;
    }
    level = numPr;
    const inlines = await convertRuns(el, ctx);
    if (inlines.length > 0) {
      const paragraph: MarkdownParagraph = { type: 'paragraph', children: inlines };
      items.push({ type: 'listItem', children: [paragraph] });
    }
    i++;
  }

  const { ordered, start } = numberingLevel(level, ctx);
  return {
    node: {
      type: 'list',
      ordered,
      ...(ordered && start !== 1 ? { start } : {}),
      children: items,
    },
    consumed: i - startIdx,
  };
}

function numberingLevel({ numId, ilvl }: NumPrInfo, ctx: ImportContext): NumberingLevel {
  return (
    ctx.numbering.get(numId)?.levels.get(ilvl) ?? {
      ordered: false,
      start: 1,
      left: defaultIndent(ilvl),
    }
  );
}

/** Word numbers nine levels. Deeper items, as the export writes them, differ by indent alone. */
const DEEPEST_LIST_LEVEL = 8;

/** Where Word sets the text of a list level that does not say. */
function defaultIndent(ilvl: number): number {
  return 720 * (ilvl + 1);
}

/** The left indent, in twips, that paragraph properties set. */
function leftIndent(pPr: Element | null): number | null {
  const ind = pPr && getFirstChildElement(pPr, 'ind');
  const value = ind ? parseInt(getAttr(ind, 'left') ?? getAttr(ind, 'start') ?? '', 10) : NaN;
  return Number.isNaN(value) ? null : value;
}

/** Whether a paragraph without a number is more text of the item above it, at `level`. */
function continuesItem(el: Element, level: NumPrInfo, ctx: ImportContext): boolean {
  if (el.localName !== 'p') return false;
  const pPr = getFirstChildElement(el, 'pPr');
  const styleId = getParagraphStyleId(pPr);
  if (!pPr || !styleId || !ctx.listStyles.has(styleId)) return false;
  // Numbering switched off is how the export writes a task item.
  if (getFirstChildElement(pPr, 'numPr')) return false;
  return (leftIndent(pPr) ?? defaultIndent(0)) >= (level.left ?? numberingLevel(level, ctx).left);
}

function readNumPr(pPr: Element): NumPr | null {
  const numPr = getFirstChildElement(pPr, 'numPr');
  if (!numPr) return null;
  const numId = getFirstChildElement(numPr, 'numId');
  return { numId: numId && getAttr(numId, 'val'), ilvl: childInt(numPr, 'ilvl') };
}

/** A paragraph's place in a list, from its own properties and its style's; null for no list. */
function getNumPr(el: Element, ctx: ImportContext): NumPrInfo | null {
  const pPr = getFirstChildElement(el, 'pPr');
  if (!pPr) return null;
  const styleId = getParagraphStyleId(pPr);
  // A numbered heading is still a heading.
  if (styleId && ctx.headingStyles.has(styleId)) return null;

  const own = readNumPr(pPr);
  const styled = styleId ? ctx.styleNumbering.get(styleId) : undefined;
  const numId = own?.numId ?? styled?.numId;
  if (!numId || numId === '0') return null; // numId 0 means "no list"
  const ilvl = own?.ilvl ?? styled?.ilvl ?? 0;
  const place: NumPrInfo = { numId, ilvl, depth: own ? ilvl : (styled?.depth ?? ilvl) };
  const left = own && ilvl === DEEPEST_LIST_LEVEL ? leftIndent(pPr) : null;
  if (left === null) return place;
  const deeper = Math.round((left - numberingLevel(place, ctx).left) / defaultIndent(0));
  return deeper > 0 ? { ...place, depth: ilvl + deeper, left } : place;
}

// ============================================
// Table Conversion
// ============================================

/** The alert a one-cell table is, when an alert's title paragraph heads it; else null. */
async function convertAlertTable(
  tblEl: Element,
  ctx: ImportContext,
): Promise<MarkdownBlockquote | null> {
  const rows = getAllChildElements(tblEl, 'tr');
  const cells = rows.length === 1 ? getAllChildElements(rows[0]!, 'tc') : [];
  if (cells.length !== 1) return null;
  const blocks = Array.from(cells[0]!.children).filter((child) => child.localName !== 'tcPr');
  const [title, ...body] = blocks;
  if (title?.localName !== 'p') return null;
  const styleId = getParagraphStyleId(getFirstChildElement(title, 'pPr'));
  const kind = MARKDOWN_ALERT_KINDS.find((name) => ALERT_STYLE_IDS[name] === styleId);
  if (!kind) return null;
  return alertBlockquote(kind, getElementTextContent(title), await convertBlockElements(body, ctx));
}

async function convertTable(tblEl: Element, ctx: ImportContext): Promise<MarkdownTable | null> {
  const rows: MarkdownTableRow[] = [];

  const trEls = getAllChildElements(tblEl, 'tr');
  for (let ri = 0; ri < trEls.length; ri++) {
    const row = await convertTableRow(trEls[ri], ctx, ri === 0);
    rows.push(row);
  }

  if (rows.length === 0) return null;

  // If first row isn't explicitly a header, treat it as one anyway
  // (Markdown tables require a header row)
  return {
    type: 'table',
    children: rows,
  };
}

async function convertTableRow(
  trEl: Element,
  ctx: ImportContext,
  isHeader: boolean,
): Promise<MarkdownTableRow> {
  const cells: MarkdownTableCell[] = [];
  const tcEls = getAllChildElements(trEl, 'tc');

  for (const tc of tcEls) {
    const cell = await convertTableCell(tc, ctx, isHeader);
    cells.push(cell);
  }

  return { type: 'tableRow', children: cells };
}

async function convertTableCell(
  tcEl: Element,
  ctx: ImportContext,
  isHeader: boolean,
): Promise<MarkdownTableCell> {
  // Cells may contain paragraphs, content controls, and recursively nested
  // tables (a common layout technique in Word forms). Markdown tables cannot
  // nest, so preserve all cell text in reading order separated by hard breaks.
  const inlines = await flattenContainerToInlines(tcEl, ctx);

  return {
    type: 'tableCell',
    isHeader,
    children: mergeAdjacentText(inlines),
  };
}

// ============================================
// Footnote Definition Conversion
// ============================================

async function convertNoteDefinitions(ctx: ImportContext): Promise<MarkdownFootnoteDefinition[]> {
  return [
    ...(await convertNotePartDefinitions(ctx, ctx.footnotes, 'fn', 'word/footnotes.xml')),
    ...(await convertNotePartDefinitions(ctx, ctx.endnotes, 'endnote', 'word/endnotes.xml')),
  ];
}

async function convertNotePartDefinitions(
  ctx: ImportContext,
  notes: Map<string, Element>,
  identifierPrefix: string,
  partPath: string,
): Promise<MarkdownFootnoteDefinition[]> {
  const results: MarkdownFootnoteDefinition[] = [];
  const previousRelationships = ctx.documentRels;
  const previousPartPath = ctx.currentPartPath;
  const partRelationships = await getPartRelationships(ctx.pkg, partPath);
  ctx.documentRels = new Map(partRelationships.map((rel) => [rel.id, rel]));
  ctx.currentPartPath = partPath;

  try {
    for (const [id, el] of notes) {
      const children = await convertBody(el, ctx);
      if (children.length > 0) {
        const note: MarkdownFootnoteDefinition = {
          type: 'footnoteDefinition',
          identifier: `${identifierPrefix}${id}`,
          children,
        };
        results.push(note);
        ctx.places.note(el, note);
      }
    }
  } finally {
    ctx.documentRels = previousRelationships;
    ctx.currentPartPath = previousPartPath;
  }

  return results;
}

// ============================================
// Inline Node Utilities
// ============================================

/**
 * Merge adjacent MarkdownText nodes to reduce fragmentation.
 */
function mergeAdjacentText(nodes: MarkdownInlineNode[]): MarkdownInlineNode[] {
  if (nodes.length <= 1) return nodes;

  const result: MarkdownInlineNode[] = [];
  for (const node of nodes) {
    const prev = result[result.length - 1];
    if (node.type === 'text' && prev?.type === 'text') {
      (prev as MarkdownText).value += (node as MarkdownText).value;
    } else {
      result.push(node);
    }
  }
  return result;
}

/**
 * Normalize whitespace that Word stores at paragraph and formatting-run
 * boundaries. A space at the start or end of a Word paragraph is layout
 * residue rather than Markdown content; retaining it makes remark-stringify
 * emit `&#x20;` so it cannot be mistaken for indentation or a hard break.
 *
 * Spaces on the edge of bold/italic/link runs are lifted outside the formatting
 * wrapper first. That keeps an intentional word boundary while allowing the
 * Markdown serializer to use ordinary spaces instead of character entities.
 */
function normalizeParagraphWhitespace(nodes: MarkdownInlineNode[]): MarkdownInlineNode[] {
  const result: MarkdownInlineNode[] = [];
  let line: MarkdownInlineNode[] = [];

  const flushLine = (): void => {
    const normalized = liftFormattedBoundaryWhitespace(line);
    takeLeadingHorizontalWhitespace(normalized);
    takeTrailingHorizontalWhitespace(normalized);
    result.push(...mergeAdjacentText(normalized));
    line = [];
  };

  for (const node of nodes) {
    if (node.type === 'break') {
      flushLine();
      result.push(node);
    } else {
      line.push(node);
    }
  }
  flushLine();

  return result;
}

function liftFormattedBoundaryWhitespace(nodes: MarkdownInlineNode[]): MarkdownInlineNode[] {
  const result: MarkdownInlineNode[] = [];

  for (const node of nodes) {
    // A mark without words still says something, and what it holds is its own.
    if (!('children' in node) || node.type === 'textDirective') {
      result.push(node);
      continue;
    }

    const children = liftFormattedBoundaryWhitespace(node.children);
    const leading = takeLeadingHorizontalWhitespace(children);
    const trailing = takeTrailingHorizontalWhitespace(children);

    if (leading) result.push({ type: 'text', value: leading } satisfies MarkdownText);
    // The node itself stays, since others may point at it.
    if (children.length > 0) result.push(Object.assign(node, { children }));
    if (trailing) result.push({ type: 'text', value: trailing } satisfies MarkdownText);
  }

  return mergeAdjacentText(result);
}

function takeLeadingHorizontalWhitespace(nodes: MarkdownInlineNode[]): string {
  const first = nodes[0];
  if (first?.type !== 'text') return '';

  const match = /^[\t ]+/.exec(first.value);
  if (!match) return '';

  first.value = first.value.slice(match[0].length);
  if (!first.value) nodes.shift();
  return match[0];
}

function takeTrailingHorizontalWhitespace(nodes: MarkdownInlineNode[]): string {
  const last = nodes[nodes.length - 1];
  if (last?.type !== 'text') return '';

  const match = /[\t ]+$/.exec(last.value);
  if (!match) return '';

  last.value = last.value.slice(0, -match[0].length);
  if (!last.value) nodes.pop();
  return match[0];
}
