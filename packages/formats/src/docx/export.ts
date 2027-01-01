/**
 * DOCX Export
 *
 * Converts a squisq MarkdownDocument (or Doc) into a .docx file
 * by generating WordprocessingML XML and assembling the OOXML package.
 *
 * No third-party docx library — all XML is generated directly using
 * the shared ooxml/ infrastructure of this package.
 *
 * @example
 * ```ts
 * import { parseMarkdown } from '@bendyline/squisq/markdown';
 * import { markdownDocToDocx } from '@bendyline/squisq-formats/docx';
 *
 * const md = parseMarkdown('# Hello\n\nWorld **bold** text');
 * const bytes = await markdownDocToDocx(md);
 * ```
 */

import type { Doc, Theme, ThemeRegistry } from '@bendyline/squisq/schemas';
import {
  HEADER_FOOTER_ALIGNS,
  docToMarkdown,
  formatHeaderFooterDate,
  hasPaperSettings,
  type PaperDefaults,
  legacyHeaderFooterDirectives,
  readDocHeaderFooter,
  resolveThemeForDoc,
  splitHeaderFooterPlaceholders,
  withoutHeaderFooterDirectives,
  withoutPaperDirectives,
  type HeaderFooterContent,
  type HeaderFooterDateFormat,
  type HeaderFooterKind,
  type HeaderFooterPlaceholder,
  type HeaderFooterRow,
} from '@bendyline/squisq/doc';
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
  MarkdownHtmlBlock,
  MarkdownMathBlock,
  MarkdownLink,
  MarkdownImage,
  MarkdownFootnoteReference,
  MarkdownInlineIcon,
} from '@bendyline/squisq/markdown';
import {
  findBlockVideoEmbed,
  isSvgIslandLang,
  MARKDOWN_ALERT_LABELS,
  readAlert,
  readFrontmatterThemeId,
  svgSourceFromBytes,
  type BlockVideoEmbed,
  type MarkdownAlert,
  type MarkdownAlertKind,
  resolveReferences,
} from '@bendyline/squisq/markdown';

import { createPackage } from '../ooxml/writer.js';
import { RelIdAllocator } from '../ooxml/relIds.js';
import type { Relationship } from '../ooxml/types.js';
import { xmlDeclaration, escapeXml } from '../ooxml/xmlUtils.js';
import { alertPanelColor, paperAlertColors } from '../shared/alerts.js';
import { withoutBlockTags } from '../shared/blockTags.js';
import { FootnoteIndex } from '../shared/footnotes.js';
import { authoredImageSize, fitWithin, readImageDimensions } from '../shared/images.js';
import { containerBlocks, stripHtmlTags } from '../shared/text.js';
import { normalizeOoxmlHex } from '../shared/ooxmlColor.js';
import { paperPalette } from '../shared/paperPalette.js';
import { sanitizeOfficeHyperlink } from '../shared/officeHyperlinks.js';
import { officeTypeface } from '../pptx/drawingXml.js';
import { buildWordVideoRun, wordVideoSize } from './videoEmbed.js';
import type { PaperFontFiles } from '../layout/faces.js';
import { pictureRun } from './picture.js';
import { buildWordSvgIslandRun } from './svgIsland.js';
import {
  docHasSvgIslands,
  isSvgImageEntry,
  svgImageFromBytes,
  svgIslandImage,
  type SvgIslandImage,
} from '../shared/svgIslands.js';
import {
  fontAwesomeFace,
  fontAwesomeFaces,
  fontAwesomeFontData,
  fontAwesomeGlyph,
  obfuscateDocxFont,
  type FontAwesomeFontFace,
  type IconFamily,
} from '../shared/fontAwesome.js';
import {
  inlineNodesToRuns,
  type InlineRunHandlers,
  type InlineRunFormat,
} from '../shared/inlineRuns.js';
import {
  NS_WML,
  NS_R,
  NS_MC,
  REL_OFFICE_DOCUMENT,
  REL_STYLES,
  REL_NUMBERING,
  REL_SETTINGS,
  REL_FONT_TABLE,
  REL_FONT,
  REL_HYPERLINK,
  REL_IMAGE,
  REL_FOOTNOTES,
  REL_HEADER,
  REL_FOOTER,
  CONTENT_TYPE_DOCX_DOCUMENT,
  CONTENT_TYPE_DOCX_STYLES,
  CONTENT_TYPE_DOCX_NUMBERING,
  CONTENT_TYPE_DOCX_SETTINGS,
  CONTENT_TYPE_DOCX_FONT_TABLE,
  CONTENT_TYPE_DOCX_OBFUSCATED_FONT,
  CONTENT_TYPE_DOCX_FOOTNOTES,
  CONTENT_TYPE_DOCX_HEADER,
  CONTENT_TYPE_DOCX_FOOTER,
} from '../ooxml/namespaces.js';
import {
  ALERT_STYLE_IDS,
  DEPTH_TO_STYLE_ID,
  HEADING_FONT_SIZES,
  DEFAULT_FONT,
  DEFAULT_FONT_SIZE_HALF_POINTS,
  DEFAULT_CODE_FONT,
  DEFAULT_CODE_FONT_SIZE,
  HYPERLINK_COLOR,
  PARAGRAPH_SPACING_AFTER_TWIPS,
  UNCITED_NOTES_BOOKMARK,
  pointsToTwips,
} from './styles.js';

// ============================================
// Public API
// ============================================

export interface DocxExportOptions {
  /** Cancel at bounded export checkpoints. */
  signal?: AbortSignal;
  /** Document title (appears in core properties) */
  title?: string;
  /** Document author */
  author?: string;
  /** Document description */
  description?: string;
  /** Default body font family. Default: "Calibri" */
  defaultFont?: string;
  /** Default body font size in points. Default: 11 */
  defaultFontSize?: number;
  /**
   * Squisq theme ID to apply (e.g., 'documentary', 'cinematic').
   * When set, overrides fonts with the theme's typography and applies
   * the theme's primary color to headings.
   */
  themeId?: string;
  /** Explicit caller-owned registry for non-document custom themes. */
  themeRegistry?: ThemeRegistry;
  /**
   * Pre-resolved image data keyed by image URL/path as it appears in the
   * markdown source. When provided, images are embedded in the .docx file
   * as binary parts instead of emitting placeholder text.
   *
   * `width` / `height` give the display size in CSS pixels (96 per inch).
   * Pass them for a high-density image, such as a diagram rendered at 2×,
   * that should not print at its pixel size; otherwise the size is read from
   * the image header.
   */
  images?: Map<
    string,
    { data: ArrayBuffer | Uint8Array; contentType: string; width?: number; height?: number }
  >;
  /** Permit carefully validated relative hyperlink targets. Default: false. */
  allowRelativeHyperlinks?: boolean;
  /**
   * PNG renderings of SVG islands (```svg fences), keyed by the fence source
   * as written (trimmed) — the `svg` map from `rasterizeDiagrams` with
   * `kinds: ['svg']`. Word draws an island's SVG; the PNG is what older
   * readers show. Without one, a generated stand-in is used.
   */
  svgIslandFallbacks?: Map<
    string,
    { data: ArrayBuffer | Uint8Array; width: number; height: number }
  >;
  /**
   * "Today" for the document's header and footer: the date a `{[date]}`
   * field shows until Word updates it. Default: the time of export.
   */
  now?: Date;
  /**
   * Typefaces for a document with paper settings, by the name its
   * `squisq-paper-styles` uses. They measure its lines and are not put into
   * the file: Word draws with the reader's own.
   */
  fonts?: Readonly<Record<string, PaperFontFiles>>;
  /**
   * Paper settings for what the document's own `squisq-page-setup` and
   * `squisq-paper-styles` leave open. With them, a document without settings
   * of its own gets exact pages too.
   */
  paper?: PaperDefaults;
  /**
   * A Word file (`.docx` or `.dotx`) to start from. Its styles, headers,
   * footers and sections stay, and the document is set in them. It takes the
   * place of a paragraph that says `{[content]}`, or else of all the text.
   * `{[title]}` and other frontmatter names are filled in wherever they stand.
   */
  template?: ArrayBuffer | Uint8Array;
  /** Receives notes about a document with paper settings. Default: `console.warn`. */
  onWarning?: (message: string) => void;
}

/**
 * Convert a MarkdownDocument to the bytes of a .docx file.
 */
export async function markdownDocToDocx(
  source: MarkdownDocument,
  options: DocxExportOptions = {},
): Promise<ArrayBuffer> {
  options.signal?.throwIfAborted();
  if (options.paper || options.template || hasPaperSettings(source)) {
    const { paperDocToDocx } = await import('./paper/index.js');
    return paperDocToDocx(source, options);
  }
  // `{[…]}` block tags type content for the player; in Word they would print.
  const unpaged = withoutPaperDirectives(source);
  const doc = withoutBlockTags(resolveReferences(unpaged));
  // Mirror the PPTX export: fall back to the doc's frontmatter themeId
  // when the caller didn't pass one explicitly. Lets the editor's
  // `squisq-theme: …` frontmatter flow straight through without each
  // host wiring its own resolution.
  const resolvedOptions: DocxExportOptions =
    options.themeId !== undefined
      ? options
      : { ...options, themeId: readFrontmatterThemeId(doc.frontmatter) };
  const ctx = new ExportContext(resolvedOptions, doc);
  // Its contents table is a list of links, which have to lead somewhere.
  if (unpaged !== source) ctx.bookmarkHeadings(doc.children);
  const stories = {
    body: withoutHeaderFooterDirectives(doc.children),
    header: legacyStory(doc.children, 'header'),
    footer: legacyStory(doc.children, 'footer'),
  };
  // Only a document with a hosted video loads the poster/PNG encoder.
  if ([...stories.body, ...stories.header, ...stories.footer].some(isVideoBlock)) {
    ctx.videoPosters = await import('../shared/videoPoster.js');
  }
  const hasSvgImages = [...(options.images ?? [])].some(([url, image]) =>
    isSvgImageEntry(url, image.contentType),
  );
  if (docHasSvgIslands(doc) || hasSvgImages) {
    ctx.svgIslandPosters = await import('../shared/svgIslandPoster.js');
  }
  ctx.setRelationshipSource('document');
  let bodyXml = convertBlocks(stories.body, ctx, true);
  // `squisq-header` / `squisq-footer` win; a document an earlier import
  // wrote `:::docx-header` / `:::docx-footer` blocks into keeps those.
  const headerFooter = readDocHeaderFooter(doc.frontmatter);
  const now = options.now ?? new Date();
  ctx.setRelationshipSource('header');
  const headerXml = headerFooter.header
    ? convertHeaderFooter(headerFooter.header, 'Header', ctx, now)
    : convertBlocks(stories.header, ctx, true);
  ctx.setRelationshipSource('footer');
  const footerXml = headerFooter.footer
    ? convertHeaderFooter(headerFooter.footer, 'Footer', ctx, now)
    : convertBlocks(stories.footer, ctx, true);
  ctx.setRelationshipSource('footnotes');
  const footnotesXml = ctx.notes.isEmpty ? '' : buildFootnotesXml(ctx);
  bodyXml = finishNoteMarks(bodyXml, ctx);
  ctx.setRelationshipSource('document');
  return buildDocxPackage(bodyXml, headerXml, footerXml, footnotesXml, ctx, resolvedOptions);
}

/** The header or footer an earlier import wrote as directives: Word's default one, as core reads it. */
function legacyStory(children: MarkdownBlockNode[], kind: HeaderFooterKind): MarkdownBlockNode[] {
  const directives = legacyHeaderFooterDirectives(children, kind);
  const chosen =
    directives.find((node) => (node.attributes?.type ?? 'default') === 'default') ?? directives[0];
  return chosen?.children ?? [];
}

/** Word's DATE field picture for each `{[date]}` form. */
const DATE_FIELD_PICTURES: Record<HeaderFooterDateFormat, string> = {
  long: 'MMMM d, yyyy',
  short: 'M/d/yyyy',
  iso: 'yyyy-MM-dd',
};

/** A header/footer placeholder as a Word field, its value as of `now` cached inside. */
function makeFieldRun(placeholder: HeaderFooterPlaceholder, format: InlineRunFormat, now: Date) {
  const instruction =
    placeholder.kind === 'page'
      ? 'PAGE'
      : placeholder.kind === 'pages'
        ? 'NUMPAGES'
        : `DATE \\@ "${DATE_FIELD_PICTURES[placeholder.format ?? 'long']}"`;
  const cached =
    placeholder.kind === 'date' ? formatHeaderFooterDate(now, placeholder.format) : '1';
  return `<w:fldSimple w:instr=" ${escapeXml(instruction)} ">${makeRun(cached, format)}</w:fldSimple>`;
}

/**
 * A header or footer: one paragraph per row in Word's Header / Footer style,
 * whose center and right tab stops place the zones (left, tab, center, tab,
 * right); a row with only a center or right zone is aligned instead. Page,
 * page-count and date placeholders become PAGE, NUMPAGES and DATE fields.
 */
function convertHeaderFooter(
  content: HeaderFooterContent,
  styleId: 'Header' | 'Footer',
  ctx: ExportContext,
  now: Date,
): string {
  ctx.usesHeaderFooterStyles = true;
  const base: InlineRunFormat = {
    ...bodyFormat(ctx),
    ...(ctx.mutedColor ? { color: ctx.mutedColor } : {}),
  };
  const handlers: InlineRunHandlers = {
    ...docxRunHandlers(ctx),
    run: (text, format) =>
      splitHeaderFooterPlaceholders(text)
        .map((part) =>
          typeof part === 'string' ? makeRun(part, format) : makeFieldRun(part, format, now),
        )
        .join(''),
  };
  const zone = (row: HeaderFooterRow, align: 'left' | 'center' | 'right') =>
    row[align] ? inlineNodesToRuns(row[align]!, handlers, base) : '';
  const tab = '<w:r><w:tab/></w:r>';
  return content.rows
    .map((row) => {
      const zones = HEADER_FOOTER_ALIGNS.filter((align) => row[align]);
      const aligned = zones.length === 1 && !row.left ? zones[0] : null;
      const runs = aligned
        ? zone(row, aligned)
        : zones.length === 1
          ? zone(row, 'left')
          : zone(row, 'left') +
            tab +
            zone(row, 'center') +
            (row.right ? tab + zone(row, 'right') : '');
      const jc = aligned ? `<w:jc w:val="${aligned}"/>` : '';
      return `<w:p><w:pPr><w:pStyle w:val="${styleId}"/>${jc}</w:pPr>${runs}</w:p>`;
    })
    .join('');
}

/**
 * Convert a squisq Doc to the bytes of a .docx file.
 *
 * Convenience wrapper that converts Doc → MarkdownDocument → DOCX.
 */
export async function docToDocx(doc: Doc, options: DocxExportOptions = {}): Promise<ArrayBuffer> {
  const markdownDoc = docToMarkdown(doc);
  return markdownDocToDocx(markdownDoc, {
    ...options,
    themeId: options.themeId ?? doc.themeId,
  });
}

// ============================================
// Export Context
// ============================================

/**
 * Tracks state during export: relationship IDs, numbering definitions,
 * footnotes, and embedded images.
 */
class ExportContext {
  /**
   * One id source per rels part — see `RelIdAllocator`. Hyperlink, image AND
   * fixed (styles/numbering/settings/…) rels all draw from this, keyed by the
   * story part they belong to, so `word/_rels/document.xml.rels` cannot
   * contain a duplicate `Id` no matter how many hyperlinks/images a document
   * has.
   */
  private readonly relIds = new RelIdAllocator();
  private nextNumId = 1;

  /** Relationships for word/_rels/document.xml.rels */
  readonly relationships: Array<Relationship & { source: DocxStoryPart }> = [];

  private relationshipSource: DocxStoryPart = 'document';

  /** Numbering definitions (abstract + num) */
  readonly numberingDefs: NumberingDef[] = [];

  /** The document's notes; a note's number is also its `w:id` (0 and below are separators). */
  readonly notes: FootnoteIndex;
  /** Notes whose mark is in the body: Word rejects a file that marks a note twice. */
  readonly markedNotes = new Set<number>();
  /** Notes cited anywhere else, whose mark the cross-references find by a bookmark. */
  readonly crossReferencedNotes = new Set<number>();

  /** Embedded images */
  readonly images: Array<{
    path: string;
    data: ArrayBuffer | Uint8Array;
    contentType: string;
  }> = [];

  /** Whether we have any lists (determines if numbering.xml is needed) */
  hasLists = false;
  /** A header or footer was written from `squisq-header` / `squisq-footer`. */
  usesHeaderFooterStyles = false;

  readonly font: string;
  readonly headingFont: string;
  readonly fontSize: number;
  /** Heading text color (hex without #), or undefined for default */
  readonly headingColor: string | undefined;
  /** Body text color (hex without #), or undefined for default */
  readonly bodyColor: string | undefined;
  /** Muted text color (hex without #), used by Quote style. Undefined for default. */
  readonly mutedColor: string | undefined;
  /** Page background color (hex without #), or undefined for default white. */
  readonly backgroundColor: string | undefined;

  /** Each kind of alert's colour on this page. */
  readonly alertColors: Readonly<Record<MarkdownAlertKind, string>>;
  /** The kinds of alert drawn, whose title styles the document needs. */
  readonly alertKinds = new Set<MarkdownAlertKind>();

  /** Pre-resolved image data keyed by markdown image URL */
  readonly resolvedImages: NonNullable<DocxExportOptions['images']>;
  readonly allowRelativeHyperlinks: boolean;
  readonly signal: AbortSignal | undefined;
  /** Font Awesome families referenced while converting body/header/footer runs. */
  readonly iconFamilies = new Set<IconFamily>();
  /** Poster + embed-code helpers, loaded only when the document has a video. */
  videoPosters: typeof import('../shared/videoPoster.js') | null = null;
  /** Stand-in PNGs for SVG islands, loaded only when the document has one. */
  svgIslandPosters: typeof import('../shared/svgIslandPoster.js') | null = null;
  readonly svgIslandFallbacks: DocxExportOptions['svgIslandFallbacks'];
  /** The theme's text color (CSS), which an island's `currentColor` becomes. */
  readonly islandColor: string | undefined;

  /** The bookmark of each heading that links in the document lead to, by heading id. */
  readonly headingBookmarks = new Map<string, { id: number; name: string }>();

  private nextDocPrId = 1;

  constructor(options: DocxExportOptions, doc: MarkdownDocument) {
    this.notes = new FootnoteIndex(doc);
    let themeFont: string | undefined;
    let themeTitleFont: string | undefined;
    let themeHeadingColor: string | undefined;
    let themeBodyColor: string | undefined;
    let themeMutedColor: string | undefined;
    let themeBackgroundColor: string | undefined;
    let themeTextColor: string | undefined;

    let alertColors = paperAlertColors(undefined);

    if (options.themeId) {
      const theme: Theme = resolveThemeForDoc(doc, options.themeId, options.themeRegistry);
      themeFont = officeTypeface(theme.typography?.bodyFont, DEFAULT_FONT);
      themeTitleFont = officeTypeface(
        theme.typography?.titleFont,
        options.defaultFont ?? themeFont,
      );
      // Word is read on paper, and Word prints no page colour by default: a
      // dark theme turns over onto white paper with its own dark background
      // as the ink (`paperPalette`), so a printed copy is never cream text
      // on white and code stays legible on its pale shading. A light theme
      // keeps its page tint. The palette normalizes at the boundary too:
      // `ST_HexColorRGB` is exactly six hex digits, a valid theme may carry
      // `#rgb` shorthand, and a programmatic Doc's `customThemes` skip
      // validation, so anything unparseable becomes `undefined` (Word's
      // default) rather than reaching an attribute.
      const palette = paperPalette(theme.colors, { paintPage: true });
      themeHeadingColor = normalizeOoxmlHex(palette.heading);
      themeBodyColor = normalizeOoxmlHex(palette.text);
      themeMutedColor = normalizeOoxmlHex(palette.muted);
      themeBackgroundColor = normalizeOoxmlHex(palette.page);
      themeTextColor = palette.text;
      alertColors = paperAlertColors(theme, palette.page);
    }

    this.font = options.defaultFont ?? themeFont ?? DEFAULT_FONT;
    this.headingFont = themeTitleFont ?? this.font;
    this.fontSize = options.defaultFontSize
      ? Math.round(options.defaultFontSize * 2)
      : DEFAULT_FONT_SIZE_HALF_POINTS;
    this.headingColor = themeHeadingColor;
    this.bodyColor = themeBodyColor;
    this.mutedColor = themeMutedColor;
    this.backgroundColor = themeBackgroundColor;
    this.alertColors = alertColors;
    this.resolvedImages = options.images ?? new Map();
    this.svgIslandFallbacks = options.svgIslandFallbacks;
    this.islandColor = themeTextColor;
    this.allowRelativeHyperlinks = options.allowRelativeHyperlinks ?? false;
    this.signal = options.signal;
  }

  /** Allocate a relationship ID on the story part currently being converted. */
  allocRelId(): string {
    return this.allocRelIdFor(this.relationshipSource);
  }

  /** Allocate a relationship ID on a specific story part. */
  allocRelIdFor(source: DocxStoryPart): string {
    return this.relIds.alloc(docxStoryPartPath(source));
  }

  /** Switch the story part being converted. */
  setRelationshipSource(source: DocxStoryPart): void {
    this.relationshipSource = source;
  }

  /** Whether the document's own text is being converted, not a header, footer or note. */
  get inBody(): boolean {
    return this.relationshipSource === 'document';
  }

  /** Give each heading with an id a bookmark, for links within the document. */
  bookmarkHeadings(blocks: readonly MarkdownBlockNode[]): void {
    for (const block of blocks) {
      const id = block.type === 'heading' ? block.attributes?.id : undefined;
      if (id && !this.headingBookmarks.has(id)) {
        // Notes have the low numbers for their own bookmarks.
        const number = 100000001 + this.headingBookmarks.size;
        this.headingBookmarks.set(id, { id: number, name: `_Toc${number}` });
      }
    }
  }

  /** Add a hyperlink relationship and return the rId */
  addHyperlink(url: string): string | null {
    const target = sanitizeOfficeHyperlink(url, {
      allowRelative: this.allowRelativeHyperlinks,
    });
    if (!target) return null;
    const id = this.allocRelId();
    this.relationships.push({
      id,
      type: REL_HYPERLINK,
      target,
      targetMode: 'External',
      source: this.relationshipSource,
    });
    return id;
  }

  /** Add an embedded image and return the rId and docPrId */
  addImage(
    data: ArrayBuffer | Uint8Array,
    contentType: string,
    filename: string,
  ): { relId: string; docPrId: number } {
    const relId = this.allocRelId();
    const docPrId = this.nextDocPrId++;
    const path = `word/media/${filename}`;

    this.images.push({ path, data, contentType });
    this.relationships.push({
      id: relId,
      type: REL_IMAGE,
      target: `media/${filename}`,
      source: this.relationshipSource,
    });

    return { relId, docPrId };
  }

  /** Allocate a numbering definition for a list, whose items are at `level`. */
  allocNumbering(ordered: boolean, start: number, level: number): number {
    const numId = this.nextNumId++;
    this.numberingDefs.push({ numId, ordered, start, level });
    this.hasLists = true;
    return numId;
  }
}

type DocxStoryPart = 'document' | 'header' | 'footer' | 'footnotes';

/** Zip path of the part that owns a story's relationships. */
function docxStoryPartPath(source: DocxStoryPart): string {
  if (source === 'header') return 'word/header1.xml';
  if (source === 'footer') return 'word/footer1.xml';
  if (source === 'footnotes') return 'word/footnotes.xml';
  return 'word/document.xml';
}

interface NumberingDef {
  numId: number;
  ordered: boolean;
  /** The first item's number, and the nesting level (0-based) it applies to. */
  start: number;
  level: number;
}

// ============================================
// Block Conversion
// ============================================

/** Only a top-level paragraph (`topLevel`) that is a link to a hosted video becomes the video. */
function convertBlocks(nodes: MarkdownBlockNode[], ctx: ExportContext, topLevel = false): string {
  const parts: string[] = [];
  for (let index = 0; index < nodes.length; index++) {
    if ((index & 255) === 0) ctx.signal?.throwIfAborted();
    const node = nodes[index]!;
    // Word draws touching code paragraphs as one box.
    if (node.type === 'code' && nodes[index - 1]?.type === 'code') parts.push(SPACER);
    const video = topLevel ? findBlockVideoEmbed(node) : null;
    parts.push((video && convertVideoEmbed(video, ctx)) || convertBlock(node, ctx, 0));
  }
  return parts.join('');
}

/** A top-level paragraph that is only a link to a hosted video (or its embed code). */
function isVideoBlock(node: MarkdownBlockNode): boolean {
  return findBlockVideoEmbed(node) !== null;
}

/**
 * A hosted video as a Word online video: a paragraph holding the poster
 * picture (which Word plays in place) and, kept with it, a caption paragraph
 * linking to the video's page — the title, or the URL when untitled — so a
 * printed copy still says what and where the video is. Empty string when no
 * poster can be made, which leaves the link paragraph as it was authored.
 */
function convertVideoEmbed(video: BlockVideoEmbed, ctx: ExportContext): string {
  const posters = ctx.videoPosters;
  if (!posters) return '';
  const { embed, title } = video;
  const portrait = embed.aspectRatio < 1;
  const thumbnail = embed.thumbnailUrl ? ctx.resolvedImages.get(embed.thumbnailUrl) : undefined;
  const poster = thumbnail ?? posters.videoPosterPng(portrait);
  if (!poster) return '';

  const ext = poster.contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
  const { relId, docPrId } = ctx.addImage(
    poster.data,
    poster.contentType,
    `video${ctx.images.length + 1}.${ext}`,
  );
  const { pixelWidth, pixelHeight } = wordVideoSize(embed);
  const run = buildWordVideoRun({
    embed,
    title,
    imageRelId: relId,
    linkRelId: ctx.addHyperlink(embed.watchUrl),
    docPrId,
    embeddedHtml: posters.officeVideoEmbedHtml(embed, title, pixelWidth, pixelHeight),
  });
  const caption = convertInlines(
    [
      {
        type: 'link',
        url: embed.watchUrl,
        children: [{ type: 'text', value: title || embed.watchUrl }],
      },
    ],
    ctx,
    bodyFormat(ctx),
  );
  return `<w:p><w:pPr><w:keepNext/></w:pPr>${run}</w:p><w:p>${caption}</w:p>`;
}

function convertBlock(node: MarkdownBlockNode, ctx: ExportContext, listDepth: number): string {
  const alert = readAlert(node);
  if (alert) return convertAlert(alert, ctx);
  switch (node.type) {
    case 'heading':
      return convertHeading(node, ctx);
    case 'paragraph':
      return convertParagraph(node, ctx);
    case 'blockquote':
      return convertBlockquote(node, ctx);
    case 'list':
      return convertList(node, ctx, listDepth);
    case 'code':
      return (isSvgIslandLang(node.lang) && convertSvgIsland(node, ctx)) || convertCodeBlock(node);
    case 'table':
      return convertTable(node, ctx);
    case 'thematicBreak':
      return convertThematicBreak();
    case 'htmlBlock':
      return convertHtmlBlock(node);
    case 'math':
      return convertMathBlock(node);
    case 'footnoteDefinition':
      // Written to the footnotes part, never where the author put it.
      return '';
    case 'containerDirective':
      // Non-DOCX directives have no native Word wrapper. Preserve their
      // contents rather than silently dropping the entire subtree.
      return convertBlocks(containerBlocks(node), ctx);
    default:
      // Definition lists, directives, link definitions: nothing is written.
      return '';
  }
}

function convertHeading(node: MarkdownHeading, ctx: ExportContext): string {
  const styleId = DEPTH_TO_STYLE_ID[node.depth] ?? 'Heading1';
  const runs = convertInlines(node.children, ctx);
  const bookmark = ctx.headingBookmarks.get(node.attributes?.id ?? '');
  const marked = bookmark
    ? `<w:bookmarkStart w:id="${bookmark.id}" w:name="${bookmark.name}"/>${runs}<w:bookmarkEnd w:id="${bookmark.id}"/>`
    : runs;
  return `<w:p>` + `<w:pPr><w:pStyle w:val="${styleId}"/></w:pPr>` + marked + `</w:p>`;
}

function convertParagraph(node: MarkdownParagraph, ctx: ExportContext): string {
  // Force body color on every run rather than relying on `Normal` /
  // `rPrDefault` style inheritance — see InlineRunFormat.color comment.
  // Headings render via `convertHeading` and skip this path so the
  // heading style's own color wins.
  const runs = convertInlines(node.children, ctx, bodyFormat(ctx));
  return `<w:p>${runs}</w:p>`;
}

/** Default inline format for body-text contexts (paragraphs, list items,
 *  blockquote bodies, table cells). Carries the theme body color so runs
 *  render in the right color regardless of style-resolution quirks. */
function bodyFormat(ctx: ExportContext): InlineRunFormat {
  return ctx.bodyColor ? { color: ctx.bodyColor } : {};
}

function convertBlockquote(node: MarkdownBlockquote, ctx: ExportContext): string {
  // Render each child block as a paragraph with Quote style
  const parts: string[] = [];
  for (const child of node.children) {
    if (child.type === 'paragraph') {
      // Use the theme's muted color when set (Quote style already
      // declares it but explicit run-level color survives Word's
      // style overrides — see InlineRunFormat.color comment).
      const quoteFormat: InlineRunFormat = ctx.mutedColor
        ? { color: ctx.mutedColor }
        : bodyFormat(ctx);
      const runs = convertInlines(child.children, ctx, quoteFormat);
      parts.push(
        `<w:p>` +
          `<w:pPr><w:pStyle w:val="Quote"/>` +
          `<w:pBdr><w:left w:val="single" w:sz="12" w:space="4" w:color="CCCCCC"/></w:pBdr>` +
          `<w:ind w:left="${pointsToTwips(36)}"/>` +
          `</w:pPr>` +
          runs +
          `</w:p>`,
      );
    } else {
      // Nested non-paragraph (e.g., nested blockquote, list) — recurse
      parts.push(convertBlock(child, ctx, 0));
    }
  }
  return parts.join('');
}

/**
 * An alert as a one-cell table across the text column: the cell tinted and
 * ruled down its left edge in the alert's colour, its title set in the kind's
 * own style. Word shades and borders each paragraph at that paragraph's
 * indent, so an alert holding a list or code would have a ragged panel; a
 * cell stays one box around anything, and import reads it back whole.
 */
function convertAlert(alert: MarkdownAlert, ctx: ExportContext): string {
  ctx.alertKinds.add(alert.kind);
  const accent = ctx.alertColors[alert.kind];
  const color = normalizeOoxmlHex(accent) ?? '000000';
  const page = ctx.backgroundColor ? `#${ctx.backgroundColor}` : undefined;
  const fill = normalizeOoxmlHex(alertPanelColor(accent, page)) ?? 'FFFFFF';
  const title =
    `<w:p><w:pPr><w:pStyle w:val="${ALERT_STYLE_IDS[alert.kind]}"/></w:pPr>` +
    `${makeRun(alert.title, { bold: true, color })}</w:p>`;
  const body = convertBlocks(alert.children, ctx);
  return (
    `<w:tbl>` +
    `<w:tblPr>` +
    `<w:tblW w:w="5000" w:type="pct"/>` +
    `<w:tblBorders><w:left w:val="single" w:sz="36" w:space="0" w:color="${color}"/></w:tblBorders>` +
    `<w:tblCellMar>` +
    `<w:top w:w="120" w:type="dxa"/><w:left w:w="200" w:type="dxa"/>` +
    // The last paragraph's own space after it is the padding at the foot.
    `<w:bottom w:w="0" w:type="dxa"/><w:right w:w="200" w:type="dxa"/>` +
    `</w:tblCellMar>` +
    `</w:tblPr>` +
    // Readers that skip the percentage take the width from the grid.
    `<w:tblGrid><w:gridCol w:w="9360"/></w:tblGrid>` +
    `<w:tr><w:tc>` +
    `<w:tcPr><w:tcW w:w="5000" w:type="pct"/><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/></w:tcPr>` +
    // A cell must end in a paragraph; one that ends in a table gets an empty one.
    `${title}${body}${body.endsWith('</w:tbl>') ? SPACER : ''}` +
    `</w:tc></w:tr></w:tbl>` +
    // Word joins tables that touch, and gives a table no space after it.
    SPACER
  );
}

/** An empty paragraph as tall as the space between two paragraphs. */
const SPACER =
  `<w:p><w:pPr><w:spacing w:after="0" w:line="${PARAGRAPH_SPACING_AFTER_TWIPS}" ` +
  `w:lineRule="exact"/></w:pPr></w:p>`;

/** The deepest level a Word numbering definition has; items below it keep their own indent. */
const DEEPEST_LIST_LEVEL = 8;

function convertList(node: MarkdownList, ctx: ExportContext, depth: number): string {
  const level = Math.min(depth, DEEPEST_LIST_LEVEL);
  const numId = ctx.allocNumbering(node.ordered ?? false, node.start ?? 1, level);
  const parts: string[] = [];
  for (const item of node.children) {
    parts.push(convertListItem(item, ctx, numId, depth));
  }
  return parts.join('');
}

function convertListItem(
  item: MarkdownListItem,
  ctx: ExportContext,
  numId: number,
  depth: number,
): string {
  const parts: string[] = [];
  // A task item (`- [ ]` / `- [x]`) shows its box, not a bullet: numbering
  // off for its paragraph, the list's indent kept, a ballot box leading.
  const task = typeof item.checked === 'boolean';
  const left = 720 * (depth + 1);
  const hanging = `<w:ind w:left="${left}" w:hanging="360"/>`;
  let first = true;
  for (const child of item.children) {
    if (child.type === 'paragraph') {
      const runs = convertInlines(child.children, ctx, bodyFormat(ctx));
      // Only an item's first paragraph has its number; the rest line up with it.
      const numbering = !first
        ? `<w:ind w:left="${left}"/>`
        : task
          ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>` + hanging
          : `<w:numPr><w:ilvl w:val="${Math.min(depth, DEEPEST_LIST_LEVEL)}"/>` +
            `<w:numId w:val="${numId}"/></w:numPr>` +
            (depth > DEEPEST_LIST_LEVEL ? hanging : '');
      const box =
        task && first
          ? `<w:r><w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol" ` +
            `w:eastAsia="Segoe UI Symbol" w:cs="Segoe UI Symbol"/></w:rPr>` +
            `<w:t xml:space="preserve">${item.checked ? '☑' : '☐'} </w:t></w:r>`
          : '';
      parts.push(
        `<w:p>` +
          `<w:pPr>` +
          `<w:pStyle w:val="ListParagraph"/>` +
          numbering +
          `</w:pPr>` +
          box +
          runs +
          `</w:p>`,
      );
      first = false;
    } else if (child.type === 'list') {
      // Nested list — increase depth
      parts.push(convertList(child, ctx, depth + 1));
    } else {
      parts.push(convertBlock(child, ctx, depth));
    }
  }
  return parts.join('');
}

/**
 * A ```svg fence as an inline picture: the sanitized SVG with a PNG
 * fallback. Empty string (export the fence as code) when the fence is not a
 * usable island or no fallback PNG could be made.
 */
function convertSvgIsland(node: MarkdownCodeBlock, ctx: ExportContext): string {
  const image = svgIslandImage(node.value, { color: ctx.islandColor });
  const run = image ? svgPictureRun(image, node.value, ctx) : '';
  return run ? `<w:p>${run}</w:p>` : '';
}

/**
 * An SVG — an island or an attached `.svg` image — as an inline picture run:
 * its sanitized SVG part over the required PNG (the host's rendering of
 * `source`, else a generated stand-in). '' when no PNG can be made.
 */
function svgPictureRun(
  image: SvgIslandImage,
  source: string,
  ctx: ExportContext,
  display: { width?: number; height?: number; alt?: string } = {},
): string {
  const host = ctx.svgIslandFallbacks?.get(source.trim());
  const fallback =
    host && host.width > 0 && host.height > 0
      ? host.data
      : ctx.svgIslandPosters?.svgIslandPosterPng(image.width / image.height)?.data;
  if (!fallback) return '';
  const png = ctx.addImage(fallback, 'image/png', `image${ctx.images.length + 1}.png`);
  const svg = ctx.addImage(image.data, 'image/svg+xml', `image${ctx.images.length + 1}.svg`);
  const sized = Boolean(display.width && display.height);
  return buildWordSvgIslandRun({
    pngRelId: png.relId,
    svgRelId: svg.relId,
    docPrId: png.docPrId,
    width: sized ? display.width! : image.width,
    height: sized ? display.height! : image.height,
    alt: display.alt || image.alt,
  });
}

function convertCodeBlock(node: MarkdownCodeBlock): string {
  // Emit each line as a separate paragraph with code styling
  const lines = node.value.split('\n');
  const parts: string[] = [];
  for (const line of lines) {
    parts.push(
      `<w:p>` +
        `<w:pPr>` +
        `<w:pStyle w:val="Code"/>` +
        `<w:pBdr>` +
        `<w:top w:val="single" w:sz="4" w:space="1" w:color="CCCCCC"/>` +
        `<w:left w:val="single" w:sz="4" w:space="4" w:color="CCCCCC"/>` +
        `<w:bottom w:val="single" w:sz="4" w:space="1" w:color="CCCCCC"/>` +
        `<w:right w:val="single" w:sz="4" w:space="4" w:color="CCCCCC"/>` +
        `</w:pBdr>` +
        `<w:shd w:val="clear" w:color="auto" w:fill="F5F5F5"/>` +
        `</w:pPr>` +
        `<w:r>` +
        `<w:rPr><w:rFonts w:ascii="${DEFAULT_CODE_FONT}" w:hAnsi="${DEFAULT_CODE_FONT}"/>` +
        `<w:sz w:val="${DEFAULT_CODE_FONT_SIZE}"/></w:rPr>` +
        `<w:t xml:space="preserve">${escapeXml(line)}</w:t>` +
        `</w:r>` +
        `</w:p>`,
    );
  }
  return parts.join('');
}

function convertTable(node: MarkdownTable, ctx: ExportContext): string {
  const columnCount = Math.max(1, ...node.children.map((row) => row.children.length));
  const rows: string[] = [];
  for (let ri = 0; ri < node.children.length; ri++) {
    const row = node.children[ri];
    rows.push(convertTableRow(row, ctx, ri === 0, node.align));
  }

  return (
    `<w:tbl>` +
    `<w:tblPr>` +
    `<w:tblStyle w:val="TableGrid"/>` +
    `<w:tblW w:w="0" w:type="auto"/>` +
    `<w:tblBorders>` +
    `<w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `</w:tblBorders>` +
    `</w:tblPr>` +
    // One grid column per table column: Word lays an empty grid out by
    // itself, but stricter readers want the columns declared.
    `<w:tblGrid>${'<w:gridCol/>'.repeat(columnCount)}</w:tblGrid>` +
    rows.join('') +
    `</w:tbl>`
  );
}

function convertTableRow(
  row: MarkdownTableRow,
  ctx: ExportContext,
  isHeader: boolean,
  align?: (('left' | 'right' | 'center') | null)[],
): string {
  const cells: string[] = [];
  for (let ci = 0; ci < row.children.length; ci++) {
    const cell = row.children[ci];
    const cellAlign = align?.[ci] ?? null;
    cells.push(convertTableCell(cell, ctx, isHeader, cellAlign));
  }
  const trPr = isHeader ? '<w:trPr><w:tblHeader/></w:trPr>' : '';
  return `<w:tr>${trPr}${cells.join('')}</w:tr>`;
}

function convertTableCell(
  cell: MarkdownTableCell,
  ctx: ExportContext,
  isHeader: boolean,
  align: 'left' | 'right' | 'center' | null,
): string {
  // A header row reads as one: bold, on a tint of the page's own ink, so it
  // stands apart on a light page and a dark one alike.
  const format = isHeader ? { ...bodyFormat(ctx), bold: true } : bodyFormat(ctx);
  const runs = convertInlines(cell.children, ctx, format);
  const jc = align ? `<w:jc w:val="${align}"/>` : '';
  // Cells opt out of the document's paragraph gap, which would pad every row.
  const pPr = `<w:pPr><w:spacing w:after="0"/>${jc}</w:pPr>`;
  const tcPr = isHeader
    ? `<w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="${tableHeaderFill(ctx)}"/></w:tcPr>`
    : '';
  return `<w:tc>${tcPr}<w:p>${pPr}${runs}</w:p></w:tc>`;
}

/** The header row's shade: the page colour with a tenth of the text colour mixed in. */
function tableHeaderFill(ctx: ExportContext): string {
  const channels = (hex: string | undefined, fallback: string) =>
    (/^[0-9a-f]{6}$/i.test(hex ?? '') ? hex! : fallback)
      .match(/../g)!
      .map((pair) => parseInt(pair, 16));
  const page = channels(ctx.backgroundColor, 'FFFFFF');
  const ink = channels(ctx.bodyColor, '000000');
  return page
    .map((channel, index) => Math.round(channel + (ink[index]! - channel) * 0.1))
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

function convertThematicBreak(): string {
  return (
    `<w:p>` +
    `<w:pPr>` +
    `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr>` +
    `</w:pPr>` +
    `</w:p>`
  );
}

function convertHtmlBlock(node: MarkdownHtmlBlock): string {
  // Best-effort: extract text content from the HTML
  const text = stripHtmlTags(node.rawHtml);
  if (!text.trim()) return '';
  return `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function convertMathBlock(node: MarkdownMathBlock): string {
  // Emit as a styled paragraph with the raw LaTeX
  return (
    `<w:p>` +
    `<w:pPr><w:jc w:val="center"/></w:pPr>` +
    `<w:r>` +
    `<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:i/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXml(node.value)}</w:t>` +
    `</w:r>` +
    `</w:p>`
  );
}

/** The number Word draws beside a note's text. */
const NOTE_NUMBER =
  `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/><w:vertAlign w:val="superscript"/></w:rPr>` +
  `<w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>`;

/** One `w:footnote`; a citation without a definition gets an empty one, as Word needs it. */
function convertNote(number: number, blocks: MarkdownBlockNode[], ctx: ExportContext): string {
  const content = blocks.map((child) => convertBlock(child, ctx, 0)).join('');
  const bodyXml =
    blocks[0]?.type === 'paragraph'
      ? content.replace('<w:p>', () => `<w:p>${NOTE_NUMBER}`)
      : `<w:p>${NOTE_NUMBER}</w:p>${content}`;
  // Word needs a paragraph at the end of every note.
  const end = bodyXml.endsWith('</w:p>') ? '' : '<w:p/>';
  return `<w:footnote w:id="${number}">${bodyXml}${end}</w:footnote>`;
}

/** The mark Word numbers a note by. */
function noteMark(number: number): string {
  return (
    `<w:r>` +
    `<w:rPr><w:rStyle w:val="FootnoteReference"/><w:vertAlign w:val="superscript"/></w:rPr>` +
    `<w:footnoteReference w:id="${number}"/>` +
    `</w:r>`
  );
}

/**
 * The body with a last paragraph marking the notes nothing in it cites, which
 * Word would otherwise drop, and with the bookmarks that cross-references need.
 */
function finishNoteMarks(bodyXml: string, ctx: ExportContext): string {
  const unmarked = ctx.notes.ordered().filter((note) => !ctx.markedNotes.has(note.number));
  let result = bodyXml;
  if (unmarked.length > 0) {
    const space = '<w:r><w:t xml:space="preserve"> </w:t></w:r>';
    result +=
      `<w:p><w:bookmarkStart w:id="0" w:name="${UNCITED_NOTES_BOOKMARK}"/>` +
      unmarked.map((note) => noteMark(note.number)).join(space) +
      `<w:bookmarkEnd w:id="0"/></w:p>`;
  }
  for (const number of ctx.crossReferencedNotes) {
    const mark = noteMark(number);
    result = result.replace(
      mark,
      () =>
        `<w:bookmarkStart w:id="${number}" w:name="${noteBookmark(number)}"/>${mark}` +
        `<w:bookmarkEnd w:id="${number}"/>`,
    );
  }
  return result;
}

function noteBookmark(number: number): string {
  return `_RefNote${number}`;
}

// ============================================
// Inline Conversion
// ============================================

/**
 * DOCX leaf handlers for the shared run-based inline walker. The traversal
 * (format threading) lives in `shared/inlineRuns.ts`; these emit WordprocessingML.
 */
function docxRunHandlers(ctx: ExportContext): InlineRunHandlers {
  return {
    run: (text, format) => makeRun(text, format),
    link: (node, format) => convertLink(node, ctx, format),
    image: (node) => convertImage(node, ctx),
    icon: (node, format) => makeIconRun(node, format, ctx),
    lineBreak: () => `<w:r><w:br/></w:r>`,
    footnoteRef: (node) => convertFootnoteRef(node, ctx),
  };
}

function convertInlines(
  nodes: MarkdownInlineNode[],
  ctx: ExportContext,
  format: InlineRunFormat = {},
): string {
  return inlineNodesToRuns(nodes, docxRunHandlers(ctx), format);
}

function makeRun(text: string, format: InlineRunFormat, link = false): string {
  if (!text) return '';

  // `w:rPr` children must follow the ECMA-376 `EG_RPrBase` sequence:
  // rStyle → rFonts → b → i → strike → color → sz → u → vertAlign. Word
  // tolerates other orders, but strict OOXML validators (and other consumers)
  // reject them.
  const rPrParts: string[] = [];
  const color = link ? HYPERLINK_COLOR : format.color;
  if (link) rPrParts.push('<w:rStyle w:val="Hyperlink"/>');
  if (format.code) {
    rPrParts.push(`<w:rFonts w:ascii="${DEFAULT_CODE_FONT}" w:hAnsi="${DEFAULT_CODE_FONT}"/>`);
  }
  if (format.bold) rPrParts.push('<w:b/>');
  if (format.italic) rPrParts.push('<w:i/>');
  if (format.strike) rPrParts.push('<w:strike/>');
  if (color) rPrParts.push(`<w:color w:val="${color}"/>`);
  if (format.code) rPrParts.push(`<w:sz w:val="${DEFAULT_CODE_FONT_SIZE}"/>`);
  if (link) rPrParts.push('<w:u w:val="single"/>');
  // `vertAlign` sits after `u` in EG_RPrBase, so it goes last.
  if (format.vertAlign) rPrParts.push(`<w:vertAlign w:val="${format.vertAlign}"/>`);

  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';

  // Use xml:space="preserve" to keep leading/trailing whitespace
  return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function makeIconRun(
  node: MarkdownInlineIcon,
  format: InlineRunFormat,
  ctx: ExportContext,
): string {
  const glyph = fontAwesomeGlyph(node.family, node.name);
  if (!glyph) return makeRun(`{[${node.token}]}`, format);

  const face = fontAwesomeFace(node.family);
  ctx.iconFamilies.add(node.family);
  const typeface = escapeXml(face.typeface);
  const rPrParts = [
    `<w:rFonts w:ascii="${typeface}" w:hAnsi="${typeface}" w:eastAsia="${typeface}" w:cs="${typeface}"/>`,
  ];
  if (format.strike) rPrParts.push('<w:strike/>');
  if (format.color) rPrParts.push(`<w:color w:val="${format.color}"/>`);

  return (
    `<w:r><w:rPr>${rPrParts.join('')}</w:rPr>` +
    `<w:t xml:space="preserve">${escapeXml(glyph)}</w:t></w:r>`
  );
}

function convertLink(node: MarkdownLink, ctx: ExportContext, format: InlineRunFormat): string {
  const bookmark = ctx.headingBookmarks.get(node.url.startsWith('#') ? node.url.slice(1) : '');
  const rId = bookmark ? null : ctx.addHyperlink(node.url);
  if (!rId && !bookmark) return convertInlines(node.children, ctx, format);
  const handlers: InlineRunHandlers = {
    ...docxRunHandlers(ctx),
    run: (text, runFormat) => makeRun(text, runFormat, true),
  };
  const styledRuns = inlineNodesToRuns(node.children, handlers, {
    ...format,
    color: HYPERLINK_COLOR,
  });

  const target = bookmark ? `w:anchor="${bookmark.name}"` : `r:id="${rId}"`;
  return `<w:hyperlink ${target}>${styledRuns}</w:hyperlink>`;
}

function convertImage(node: MarkdownImage, ctx: ExportContext): string {
  const imageEntry = ctx.resolvedImages.get(node.url);
  if (!imageEntry) {
    // No resolved data — emit placeholder text
    const alt = node.alt || node.url;
    return makeRun(`[Image: ${alt}]`, { italic: true });
  }

  // An attached SVG goes in like an island: core's sanitized SVG over a PNG.
  if (isSvgImageEntry(node.url, imageEntry.contentType)) {
    const image = svgImageFromBytes(imageEntry.data);
    const run =
      image &&
      svgPictureRun(image, svgSourceFromBytes(imageEntry.data), ctx, {
        width: imageEntry.width,
        height: imageEntry.height,
        alt: node.alt,
      });
    return run || makeRun(`[Image: ${node.alt || node.url}]`, { italic: true });
  }

  const { data, contentType } = imageEntry;
  const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg').replace('x-icon', 'ico') || 'png';
  const filename = `image${ctx.images.length + 1}.${ext}`;
  const { relId, docPrId } = ctx.addImage(data, contentType, filename);

  // Display size: the author's resize in the editor, else the caller's, else
  // the image header's; fall back to 5×3 in.
  const natural =
    imageEntry.width && imageEntry.height
      ? { width: imageEntry.width, height: imageEntry.height }
      : readImageDimensions(data);
  const dims = authoredImageSize(node, natural) ?? natural;
  const EMU_PER_INCH = 914400;
  // Fit the 6 in content width and keep a tall image (a long diagram) on
  // one page: 8 in leaves room for the line above it on Letter and A4.
  const MAX_WIDTH_EMU = 6 * EMU_PER_INCH;
  const MAX_HEIGHT_EMU = 8 * EMU_PER_INCH;
  let cx: number;
  let cy: number;

  if (dims) {
    // 96 pixels per inch
    const fitted = fitWithin(
      (dims.width / 96) * EMU_PER_INCH,
      (dims.height / 96) * EMU_PER_INCH,
      MAX_WIDTH_EMU,
      MAX_HEIGHT_EMU,
    );
    cx = Math.round(fitted.width);
    cy = Math.round(fitted.height);
  } else {
    cx = 5 * EMU_PER_INCH;
    cy = 3 * EMU_PER_INCH;
  }

  return pictureRun({ relId, docPrId, cx, cy, name: node.alt || filename, alt: node.alt });
}

function convertFootnoteRef(node: MarkdownFootnoteReference, ctx: ExportContext): string {
  const number = ctx.notes.numberFor(node.identifier);
  if (ctx.inBody && !ctx.markedNotes.has(number)) {
    ctx.markedNotes.add(number);
    return noteMark(number);
  }
  ctx.crossReferencedNotes.add(number);
  return (
    `<w:fldSimple w:instr=" NOTEREF ${noteBookmark(number)} \\f \\h ">` +
    `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/><w:vertAlign w:val="superscript"/></w:rPr>` +
    `<w:t>${number}</w:t></w:r></w:fldSimple>`
  );
}

// ============================================
// Package Assembly
// ============================================

async function buildDocxPackage(
  bodyXml: string,
  headerXml: string,
  footerXml: string,
  footnotesXml: string,
  ctx: ExportContext,
  options: DocxExportOptions,
): Promise<ArrayBuffer> {
  const pkg = createPackage();
  const embeddedIconFonts = fontAwesomeFaces(ctx.iconFamilies);
  const embeddedIconFontData = await Promise.all(embeddedIconFonts.map(fontAwesomeFontData));

  const hasHeader = headerXml.trim().length > 0;
  const hasFooter = footerXml.trim().length > 0;

  // --- Register fixed relationships ---
  // These are allocated from the SAME per-part counter that already handed
  // out the hyperlink/image rels during conversion, so document.xml.rels has
  // exactly one id source and duplicate `Id`s are impossible by construction.
  const stylesRelId = ctx.allocRelIdFor('document');
  const settingsRelId = ctx.allocRelIdFor('document');
  const fontTableRelId = ctx.allocRelIdFor('document');
  const numberingRelId = ctx.hasLists ? ctx.allocRelIdFor('document') : undefined;
  const footnotesRelId = footnotesXml ? ctx.allocRelIdFor('document') : undefined;
  const headerRelId = hasHeader ? ctx.allocRelIdFor('document') : undefined;
  const footerRelId = hasFooter ? ctx.allocRelIdFor('document') : undefined;

  // --- word/document.xml ---
  const documentXml = buildDocumentXml(bodyXml, ctx.backgroundColor, headerRelId, footerRelId);
  pkg.addPart('word/document.xml', documentXml, CONTENT_TYPE_DOCX_DOCUMENT);

  if (hasHeader) {
    pkg.addPart('word/header1.xml', buildStoryXml('header', headerXml), CONTENT_TYPE_DOCX_HEADER);
  }
  if (hasFooter) {
    pkg.addPart('word/footer1.xml', buildStoryXml('footer', footerXml), CONTENT_TYPE_DOCX_FOOTER);
  }

  // --- word/styles.xml ---
  const stylesXml = buildStylesXml(ctx);
  pkg.addPart('word/styles.xml', stylesXml, CONTENT_TYPE_DOCX_STYLES);

  // --- word/settings.xml ---
  const settingsXml = buildSettingsXml(ctx.backgroundColor !== undefined);
  pkg.addPart('word/settings.xml', settingsXml, CONTENT_TYPE_DOCX_SETTINGS);

  // --- word/fontTable.xml ---
  const fontTableXml = buildFontTableXml(ctx, embeddedIconFonts);
  pkg.addPart('word/fontTable.xml', fontTableXml, CONTENT_TYPE_DOCX_FONT_TABLE);

  for (let index = 0; index < embeddedIconFonts.length; index++) {
    const face = embeddedIconFonts[index]!;
    const filename = `${face.fileStem}.odttf`;
    pkg.addBinaryPart(
      `word/fonts/${filename}`,
      obfuscateDocxFont(face, embeddedIconFontData[index]!),
      CONTENT_TYPE_DOCX_OBFUSCATED_FONT,
    );
    pkg.addRelationship('word/fontTable.xml', {
      id: `rId${index + 1}`,
      type: REL_FONT,
      target: `fonts/${filename}`,
    });
  }

  // --- word/numbering.xml (only if lists present) ---
  if (ctx.hasLists) {
    const numberingXml = buildNumberingXml(ctx);
    pkg.addPart('word/numbering.xml', numberingXml, CONTENT_TYPE_DOCX_NUMBERING);
  }

  // --- word/footnotes.xml (only if footnotes present) ---
  if (footnotesXml) {
    pkg.addPart('word/footnotes.xml', footnotesXml, CONTENT_TYPE_DOCX_FOOTNOTES);
  }

  // --- Root relationship: this package contains a word document ---
  pkg.addRelationship('', {
    id: 'rId1',
    type: REL_OFFICE_DOCUMENT,
    target: 'word/document.xml',
  });

  // --- Document relationships ---
  pkg.addRelationship('word/document.xml', {
    id: stylesRelId,
    type: REL_STYLES,
    target: 'styles.xml',
  });
  pkg.addRelationship('word/document.xml', {
    id: settingsRelId,
    type: REL_SETTINGS,
    target: 'settings.xml',
  });
  pkg.addRelationship('word/document.xml', {
    id: fontTableRelId,
    type: REL_FONT_TABLE,
    target: 'fontTable.xml',
  });

  if (numberingRelId) {
    pkg.addRelationship('word/document.xml', {
      id: numberingRelId,
      type: REL_NUMBERING,
      target: 'numbering.xml',
    });
  }

  if (footnotesRelId) {
    pkg.addRelationship('word/document.xml', {
      id: footnotesRelId,
      type: REL_FOOTNOTES,
      target: 'footnotes.xml',
    });
  }

  if (headerRelId) {
    pkg.addRelationship('word/document.xml', {
      id: headerRelId,
      type: REL_HEADER,
      target: 'header1.xml',
    });
  }

  if (footerRelId) {
    pkg.addRelationship('word/document.xml', {
      id: footerRelId,
      type: REL_FOOTER,
      target: 'footer1.xml',
    });
  }

  // --- Dynamic relationships (hyperlinks, images) ---
  for (const rel of ctx.relationships) {
    pkg.addRelationship(docxStoryPartPath(rel.source), {
      id: rel.id,
      type: rel.type,
      target: rel.target,
      ...(rel.targetMode ? { targetMode: rel.targetMode } : {}),
    });
  }

  // --- Embedded images ---
  for (const img of ctx.images) {
    pkg.addBinaryPart(img.path, img.data, img.contentType);
  }

  // --- Core properties ---
  if (options.title || options.author || options.description) {
    pkg.setCoreProperties({
      title: options.title,
      creator: options.author,
      description: options.description,
      created: new Date().toISOString(),
      modified: new Date().toISOString(),
    });
  }

  return pkg.toArrayBuffer();
}

// ============================================
// XML Part Generators
// ============================================

function buildDocumentXml(
  bodyXml: string,
  backgroundColor?: string,
  headerRelId?: string,
  footerRelId?: string,
): string {
  // `<w:background>` must be the FIRST child of `<w:document>` per the
  // WordprocessingML schema. Word also requires `<w:displayBackgroundShape/>`
  // in settings.xml before the bg actually paints (see buildSettingsXml).
  const backgroundEl = backgroundColor ? `<w:background w:color="${backgroundColor}"/>` : '';
  const storyReferences =
    (headerRelId ? `<w:headerReference w:type="default" r:id="${headerRelId}"/>` : '') +
    (footerRelId ? `<w:footerReference w:type="default" r:id="${footerRelId}"/>` : '');
  return (
    xmlDeclaration() +
    `<w:document` +
    ` xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas"` +
    ` xmlns:mc="${NS_MC}"` +
    ` xmlns:o="urn:schemas-microsoft-com:office:office"` +
    ` xmlns:r="${NS_R}"` +
    ` xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"` +
    ` xmlns:v="urn:schemas-microsoft-com:vml"` +
    ` xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"` +
    ` xmlns:w10="urn:schemas-microsoft-com:office:word"` +
    ` xmlns:w="${NS_WML}"` +
    ` xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml">` +
    backgroundEl +
    `<w:body>` +
    bodyXml +
    `<w:sectPr>` +
    storyReferences +
    `<w:pgSz w:w="12240" w:h="15840"/>` +
    `<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>` +
    `<w:cols w:space="720"/>` +
    `</w:sectPr>` +
    `</w:body>` +
    `</w:document>`
  );
}

function buildStoryXml(kind: 'header' | 'footer', bodyXml: string): string {
  const element = kind === 'header' ? 'hdr' : 'ftr';
  return (
    xmlDeclaration() +
    `<w:${element}` +
    ` xmlns:w="${NS_WML}"` +
    ` xmlns:r="${NS_R}"` +
    ` xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    bodyXml +
    `</w:${element}>`
  );
}

function buildStylesXml(ctx: ExportContext): string {
  const font = ctx.font;
  const headingFont = ctx.headingFont;
  // Set on rPrDefault for runs that do not inherit Normal, and on Normal too:
  // Word's Print Layout ignores the docDefault color for body paragraphs.
  const bodyColorXml = ctx.bodyColor ? `<w:color w:val="${ctx.bodyColor}"/>` : '';
  const quoteColor = ctx.mutedColor ?? '404040';

  return (
    xmlDeclaration() +
    `<w:styles xmlns:w="${NS_WML}">` +
    // Default run properties
    `<w:docDefaults>` +
    `<w:rPrDefault><w:rPr>` +
    `<w:rFonts w:ascii="${escapeXml(font)}" w:hAnsi="${escapeXml(font)}" w:eastAsia="${escapeXml(font)}" w:cs="${escapeXml(font)}"/>` +
    bodyColorXml +
    `<w:sz w:val="${ctx.fontSize}"/>` +
    `<w:szCs w:val="${ctx.fontSize}"/>` +
    `</w:rPr></w:rPrDefault>` +
    // Word's own 8pt gap after each paragraph — Markdown blocks are separated
    // by blank lines, and without it Word stacks every paragraph flush. It
    // sits in the defaults, not on Normal, so a table cell's direct spacing
    // and ListParagraph/Code's contextual spacing still win over it.
    `<w:pPrDefault><w:pPr><w:spacing w:after="${PARAGRAPH_SPACING_AFTER_TWIPS}"/></w:pPr></w:pPrDefault>` +
    `</w:docDefaults>` +
    // Normal style
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal">` +
    `<w:name w:val="Normal"/>` +
    `<w:qFormat/>` +
    (bodyColorXml ? `<w:rPr>${bodyColorXml}</w:rPr>` : '') +
    `</w:style>` +
    // Heading styles
    buildHeadingStyles(headingFont, ctx.headingColor) +
    // Quote style — muted text color from theme.textMuted (falls back
    // to a neutral grey when no theme is supplied).
    `<w:style w:type="paragraph" w:styleId="Quote">` +
    `<w:name w:val="Quote"/>` +
    `<w:basedOn w:val="Normal"/>` +
    `<w:pPr><w:ind w:left="720"/></w:pPr>` +
    `<w:rPr><w:i/><w:color w:val="${quoteColor}"/></w:rPr>` +
    `</w:style>` +
    // An alert's title, one style for each kind the document uses
    [...ctx.alertKinds]
      .map(
        (kind) =>
          `<w:style w:type="paragraph" w:customStyle="1" w:styleId="${ALERT_STYLE_IDS[kind]}">` +
          `<w:name w:val="Alert ${MARKDOWN_ALERT_LABELS[kind]}"/>` +
          `<w:basedOn w:val="Normal"/>` +
          `<w:next w:val="Normal"/>` +
          `<w:qFormat/>` +
          `<w:pPr><w:keepNext/><w:spacing w:after="60"/></w:pPr>` +
          `<w:rPr><w:b/><w:color w:val="${normalizeOoxmlHex(ctx.alertColors[kind]) ?? '000000'}"/></w:rPr>` +
          `</w:style>`,
      )
      .join('') +
    // Code style
    `<w:style w:type="paragraph" w:styleId="Code">` +
    `<w:name w:val="Code"/>` +
    `<w:basedOn w:val="Normal"/>` +
    // One paragraph per code line: keep the lines together as one box.
    `<w:pPr><w:contextualSpacing/></w:pPr>` +
    `<w:rPr>` +
    `<w:rFonts w:ascii="${DEFAULT_CODE_FONT}" w:hAnsi="${DEFAULT_CODE_FONT}"/>` +
    `<w:sz w:val="${DEFAULT_CODE_FONT_SIZE}"/>` +
    `</w:rPr>` +
    `</w:style>` +
    // ListParagraph style
    `<w:style w:type="paragraph" w:styleId="ListParagraph">` +
    `<w:name w:val="List Paragraph"/>` +
    `<w:basedOn w:val="Normal"/>` +
    // As in Word's own style: items sit tight, the list as a whole is spaced.
    `<w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr>` +
    `</w:style>` +
    // Hyperlink character style
    `<w:style w:type="character" w:styleId="Hyperlink">` +
    `<w:name w:val="Hyperlink"/>` +
    `<w:rPr><w:color w:val="${HYPERLINK_COLOR}"/><w:u w:val="single"/></w:rPr>` +
    `</w:style>` +
    // Header / Footer: Word's own tab stops, center and right of the text
    // column (Letter, 1" margins), which place a header's zones.
    (ctx.usesHeaderFooterStyles
      ? ['Header', 'Footer']
          .map(
            (styleId) =>
              `<w:style w:type="paragraph" w:styleId="${styleId}">` +
              `<w:name w:val="${styleId.toLowerCase()}"/>` +
              `<w:basedOn w:val="Normal"/>` +
              `<w:pPr><w:tabs>` +
              `<w:tab w:val="center" w:pos="4680"/><w:tab w:val="right" w:pos="9360"/>` +
              `</w:tabs><w:spacing w:after="0"/></w:pPr>` +
              `</w:style>`,
          )
          .join('')
      : '') +
    // FootnoteReference character style
    `<w:style w:type="character" w:styleId="FootnoteReference">` +
    `<w:name w:val="footnote reference"/>` +
    `<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>` +
    `</w:style>` +
    // Table Grid style
    `<w:style w:type="table" w:styleId="TableGrid">` +
    `<w:name w:val="Table Grid"/>` +
    `<w:tblPr>` +
    `<w:tblBorders>` +
    `<w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/>` +
    `</w:tblBorders>` +
    `</w:tblPr>` +
    `</w:style>` +
    `</w:styles>`
  );
}

function buildHeadingStyles(headingFont: string, headingColor?: string): string {
  let result = '';
  for (let depth = 1; depth <= 6; depth++) {
    const styleId = DEPTH_TO_STYLE_ID[depth];
    const fontSize = HEADING_FONT_SIZES[depth] ?? 22;
    const colorXml = headingColor ? `<w:color w:val="${headingColor}"/>` : '';
    result +=
      `<w:style w:type="paragraph" w:styleId="${styleId}">` +
      `<w:name w:val="heading ${depth}"/>` +
      `<w:basedOn w:val="Normal"/>` +
      `<w:next w:val="Normal"/>` +
      `<w:qFormat/>` +
      // Kept with the paragraph after it, as Word's own heading styles are,
      // so a heading never ends a page alone.
      `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="60"/>` +
      `<w:outlineLvl w:val="${depth - 1}"/></w:pPr>` +
      `<w:rPr>` +
      `<w:rFonts w:ascii="${escapeXml(headingFont)}" w:hAnsi="${escapeXml(headingFont)}"/>` +
      `<w:b/>` +
      colorXml +
      `<w:sz w:val="${fontSize}"/>` +
      `<w:szCs w:val="${fontSize}"/>` +
      `</w:rPr>` +
      `</w:style>`;
  }
  return result;
}

function buildSettingsXml(displayBackground: boolean): string {
  // `<w:compat>` with `compatibilityMode=15` is what tells Word "this
  // is a Word 2016+ .docx, render with modern features." Without it,
  // Word opens the file in Compatibility Mode and silently disables
  // newer behaviors — including page-background rendering in Print
  // Layout view and several default style precedence rules. The other
  // compatSetting flags match what Word 2016+ writes by default.
  const compatXml =
    `<w:compat>` +
    `<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>` +
    `<w:compatSetting w:name="overrideTableStyleFontSizeAndJustification" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/>` +
    `<w:compatSetting w:name="enableOpenTypeFeatures" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/>` +
    `<w:compatSetting w:name="doNotFlipMirrorIndents" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/>` +
    `<w:compatSetting w:name="differentiateMultirowTableHeaders" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/>` +
    `</w:compat>`;
  // Element order inside `<w:settings>` matters — ECMA-376 defines a
  // strict sequence (`displayBackgroundShape` → `defaultTabStop` →
  // `characterSpacingControl` → … → `compat`). Word silently drops
  // out-of-order children, which is why `<w:background>` looks correct
  // in the file but doesn't paint when opened.
  return (
    xmlDeclaration() +
    `<w:settings xmlns:w="${NS_WML}">` +
    (displayBackground ? `<w:displayBackgroundShape/>` : '') +
    `<w:defaultTabStop w:val="720"/>` +
    `<w:characterSpacingControl w:val="doNotCompress"/>` +
    compatXml +
    `</w:settings>`
  );
}

function buildFontTableXml(ctx: ExportContext, embeddedIconFonts: FontAwesomeFontFace[]): string {
  // Word picks a substitute for a missing font by these details, so only
  // Calibri gets Calibri's; of another face nothing is known.
  const textFontsXml = [...new Set([ctx.font, ctx.headingFont])]
    .map(
      (name) =>
        `<w:font w:name="${escapeXml(name)}">` +
        (name === DEFAULT_FONT ? `<w:panose1 w:val="020F0502020204030204"/>` : '') +
        `<w:charset w:val="00"/>` +
        `<w:family w:val="${name === DEFAULT_FONT ? 'swiss' : 'auto'}"/>` +
        `<w:pitch w:val="variable"/>` +
        `</w:font>`,
    )
    .join('');
  const embeddedXml = embeddedIconFonts
    .map(
      (face, index) =>
        `<w:font w:name="${escapeXml(face.typeface)}">` +
        `<w:charset w:val="00"/>` +
        `<w:family w:val="decorative"/>` +
        `<w:pitch w:val="variable"/>` +
        `<w:embedRegular r:id="rId${index + 1}" w:fontKey="{${face.docxFontKey}}"/>` +
        `</w:font>`,
    )
    .join('');
  return (
    xmlDeclaration() +
    `<w:fonts xmlns:w="${NS_WML}" xmlns:r="${NS_R}">` +
    textFontsXml +
    `<w:font w:name="${DEFAULT_CODE_FONT}">` +
    `<w:charset w:val="00"/>` +
    `<w:family w:val="modern"/>` +
    `<w:pitch w:val="fixed"/>` +
    `</w:font>` +
    embeddedXml +
    `</w:fonts>`
  );
}

function buildNumberingXml(ctx: ExportContext): string {
  const abstract: string[] = [];
  const concrete: string[] = [];

  for (const def of ctx.numberingDefs) {
    const absId = def.numId;
    const startOf = (lvl: number) => (lvl === def.level ? def.start : 1);
    const levels: string[] = [];

    for (let lvl = 0; lvl <= DEEPEST_LIST_LEVEL; lvl++) {
      if (def.ordered) {
        levels.push(
          `<w:lvl w:ilvl="${lvl}">` +
            `<w:start w:val="${startOf(lvl)}"/>` +
            `<w:numFmt w:val="decimal"/>` +
            `<w:lvlText w:val="%${lvl + 1}."/>` +
            `<w:lvlJc w:val="left"/>` +
            `<w:pPr><w:ind w:left="${720 * (lvl + 1)}" w:hanging="360"/></w:pPr>` +
            `</w:lvl>`,
        );
      } else {
        const bullets = ['\u2022', '\u25E6', '\u25AA']; // •, ◦, ▪
        const bullet = bullets[lvl % bullets.length];
        levels.push(
          `<w:lvl w:ilvl="${lvl}">` +
            `<w:start w:val="1"/>` +
            `<w:numFmt w:val="bullet"/>` +
            `<w:lvlText w:val="${bullet}"/>` +
            `<w:lvlJc w:val="left"/>` +
            `<w:pPr><w:ind w:left="${720 * (lvl + 1)}" w:hanging="360"/></w:pPr>` +
            // Bullet glyph renders in the document's body font, not
            // Word's legacy `Symbol` font. `Symbol` only maps codes
            // 0x20-0xFF to Greek/math glyphs, so the Unicode bullets
            // we use (U+2022, U+25E6, U+25AA) come out as "tofu"
            // empty boxes when forced into Symbol. Every modern OS
            // font has these codepoints, so omitting the font
            // override gets a real bullet.
            `</w:lvl>`,
        );
      }
    }

    abstract.push(
      `<w:abstractNum w:abstractNumId="${absId}">` + levels.join('') + `</w:abstractNum>`,
    );
    concrete.push(
      `<w:num w:numId="${def.numId}">` + `<w:abstractNumId w:val="${absId}"/>` + `</w:num>`,
    );
  }

  return (
    xmlDeclaration() +
    `<w:numbering xmlns:w="${NS_WML}">` +
    abstract.join('') +
    concrete.join('') +
    `</w:numbering>`
  );
}

function buildFootnotesXml(ctx: ExportContext): string {
  const footnotes: string[] = [];

  // Separator and continuation separator (required by Word)
  footnotes.push(
    `<w:footnote w:type="separator" w:id="-1">` +
      `<w:p><w:r><w:separator/></w:r></w:p>` +
      `</w:footnote>`,
  );
  footnotes.push(
    `<w:footnote w:type="continuationSeparator" w:id="0">` +
      `<w:p><w:r><w:continuationSeparator/></w:r></w:p>` +
      `</w:footnote>`,
  );

  // User footnotes
  for (const { number, definition } of ctx.notes.ordered()) {
    footnotes.push(convertNote(number, definition?.children ?? [], ctx));
  }

  return (
    xmlDeclaration() +
    `<w:footnotes` +
    ` xmlns:w="${NS_WML}"` +
    ` xmlns:r="${NS_R}"` +
    ` xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    footnotes.join('') +
    `</w:footnotes>`
  );
}
