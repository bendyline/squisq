/**
 * PDF Export
 *
 * Converts a squisq MarkdownDocument (or Doc) into a PDF file
 * using pdf-lib. Generates paginated, styled output with support for
 * headings, paragraphs, inline formatting, lists, code blocks,
 * blockquotes, tables, thematic breaks, and hyperlinks.
 *
 * Uses the standard PDF fonts for authored text. Embeds (subset) Unicode
 * fonts only for text those cannot encode (see `unicodeText.ts`), and Font
 * Awesome only when the document contains an inline icon.
 *
 * @example
 * ```ts
 * import { parseMarkdown } from '@bendyline/squisq/markdown';
 * import { markdownDocToPdf } from '@bendyline/squisq-formats/pdf';
 *
 * const md = parseMarkdown('# Hello\n\nWorld **bold** text');
 * const buffer = await markdownDocToPdf(md);
 * ```
 */

import { BlendMode, PDFDocument, StandardFonts, rgb, PDFFont, PDFPage, PDFString } from 'pdf-lib';

import type { Doc, ThemeRegistry } from '@bendyline/squisq/schemas';
import { paperPalette } from '../shared/paperPalette.js';
import {
  HEADER_FOOTER_ALIGNS,
  docToMarkdown,
  fillHeaderFooterPlaceholders,
  hasPaperSettings,
  type PaperDefaults,
  resolveDocHeaderFooter,
  resolveThemeForDoc,
  withoutHeaderFooterDirectives,
  withoutPaperDirectives,
  type DocHeaderFooter,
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
  MarkdownFootnoteDefinition,
  MarkdownText,
  MarkdownEmphasis,
  MarkdownStrong,
  MarkdownStrikethrough,
  MarkdownSuperscript,
  MarkdownSubscript,
  MarkdownInlineCode,
  MarkdownLink,
  MarkdownImage,
  MarkdownInlineHtml,
  MarkdownInlineMath,
  MarkdownFootnoteReference,
  MarkdownInlineIcon,
} from '@bendyline/squisq/markdown';
import type { MarkdownAlert, MarkdownAlertKind } from '@bendyline/squisq/markdown';
import {
  isHtmlLineBreak,
  readAlert,
  readFrontmatterThemeId,
  sanitizeUrl,
  resolveReferences,
} from '@bendyline/squisq/markdown';
import { alertPanelColor, paperAlertColors } from '../shared/alerts.js';
import { withoutBlockTags } from '../shared/blockTags.js';
import { FootnoteIndex } from '../shared/footnotes.js';
import { authoredImageSize, fitWithin } from '../shared/images.js';
import { containerBlocks } from '../shared/text.js';

import type { PaperFontFiles } from '../layout/faces.js';
import { WinAnsiTracker } from './winAnsi.js';
import { embedDocumentImages, type EmbeddedPdfImage } from './documentImages.js';
import { subsetFont } from './fontkitSubset.js';
import { breakBetweenCjk } from './lineBreaks.js';
import {
  PdfTextRuns,
  characterClusters,
  embedUnicodeFaces,
  loadBundledUnicodeFonts,
  needsUnicodeFont,
  type PdfUnicodeFonts,
  type StandardFonts as TextFonts,
  type UnicodeFaces,
} from './unicodeText.js';
import {
  collectInlineIconFamilies,
  fontAwesomeFaces,
  fontAwesomeFontData,
  fontAwesomeGlyph,
  type IconFamily,
} from '../shared/fontAwesome.js';
import {
  PAGE_WIDTH_LETTER,
  PAGE_HEIGHT_LETTER,
  PAGE_WIDTH_A4,
  PAGE_HEIGHT_A4,
  DEFAULT_MARGIN,
  DEFAULT_FONT_SIZE,
  HEADING_SIZES,
  CODE_FONT_SIZE,
  LINE_HEIGHT_FACTOR,
  HEADING_SPACE_BEFORE,
  HEADING_SPACE_AFTER,
  PARAGRAPH_SPACING,
  LIST_INDENT,
  BULLET_CHAR,
  BLOCKQUOTE_INDENT,
  BLOCKQUOTE_BAR_WIDTH,
  ALERT_INDENT,
  ALERT_PADDING,
  COLOR_TEXT,
  COLOR_HEADING,
  COLOR_LINK,
  COLOR_CODE_TEXT,
  COLOR_BLOCKQUOTE_BAR,
  COLOR_BLOCKQUOTE_TEXT,
  COLOR_THEMATIC_BREAK,
  COLOR_TABLE_BORDER,
  COLOR_TABLE_HEADER_BG,
  TABLE_CELL_PAD_X,
  TABLE_CELL_PAD_Y,
  TABLE_BORDER_WIDTH,
} from './styles.js';

// ============================================
// Public API
// ============================================

/** Page size presets. */
export type PdfPageSize = 'letter' | 'a4';

/**
 * Options for PDF export.
 */
export interface PdfExportOptions {
  /** Cancel at bounded export checkpoints. */
  signal?: AbortSignal;
  /** Document title (PDF metadata). */
  title?: string;
  /** Document author (PDF metadata). */
  author?: string;
  /**
   * Page size preset. Default: "letter". In a document with
   * `squisq-page-setup`, this and `margin` are only for what it leaves open.
   */
  pageSize?: PdfPageSize;
  /** Page margins in points. Default: 72 (1 inch). */
  margin?: number;
  /** Default body font size in points. Default: 11. */
  defaultFontSize?: number;
  /**
   * Squisq theme ID to apply (e.g., 'documentary', 'cinematic').
   * Uses readable heading, text, and link colors from the theme palette on
   * white paper. Colors with insufficient contrast use the default PDF ink.
   * Font changes are not supported (pdf-lib uses standard 14 PDF fonts only).
   */
  themeId?: string;
  /** Explicit caller-owned registry for non-document custom themes. */
  themeRegistry?: ThemeRegistry;
  /**
   * Image data keyed by the image URL/path as it appears in the markdown.
   * A PNG or JPEG found here is drawn when it stands alone in a paragraph
   * (scaled to the text width and the page, centered); images inside running
   * text, and any not supplied, still print as an `[Image: alt]` note.
   *
   * `width` / `height` give the display size in CSS pixels (96 per inch).
   * Pass them for a high-density image, such as a diagram rendered at 2×;
   * otherwise the pixel size is used.
   */
  images?: Map<
    string,
    { data: ArrayBuffer | Uint8Array; contentType?: string; width?: number; height?: number }
  >;
  /**
   * Receives non-fatal notes about the export — today, the one-shot summary
   * raised when characters outside the standard PDF fonts' WinAnsi encoding
   * had to be substituted. When omitted, such notes go to `console.warn`.
   * The registry passes a collector so the message reaches
   * `ConversionResult.warnings` instead.
   */
  onWarning?: (message: string) => void;
  /**
   * Fonts that draw what the standard PDF fonts cannot encode — Greek,
   * Cyrillic, Vietnamese, arrows, math, box drawing, symbols, emoji, Chinese,
   * Japanese and Korean. Default: the bundled DejaVu Sans faces, plus Noto
   * Emoji, Noto Sans SC and Noto Sans KR for a document with text in their
   * scripts, embedded (subset) only in a document that has such text. Pass
   * your own faces to cover other scripts, or `false` to keep the standard
   * fonts alone and replace those characters.
   */
  unicodeFonts?: PdfUnicodeFonts | false;
  /**
   * "Today" for the document's header and footer `{[date]}`. Default: the
   * time of export.
   */
  now?: Date;
  /**
   * Typefaces for a document with paper settings, by the name its
   * `squisq-paper-styles` uses. Without a file for it, a named typeface is
   * replaced by a bundled one and `onWarning` says so.
   */
  fonts?: Readonly<Record<string, PaperFontFiles>>;
  /**
   * Paper settings for what the document's own `squisq-page-setup` and
   * `squisq-paper-styles` leave open. With them, a document without settings
   * of its own gets exact pages too.
   */
  paper?: PaperDefaults;
}

/**
 * Convert a MarkdownDocument to a PDF ArrayBuffer.
 */
export async function markdownDocToPdf(
  source: MarkdownDocument,
  options: PdfExportOptions = {},
): Promise<ArrayBuffer> {
  options.signal?.throwIfAborted();
  if (options.paper || hasPaperSettings(source)) {
    const { paperDocToPdf } = await import('./paper.js');
    return paperDocToPdf(source, options);
  }
  return drawPdf(source, options);
}

/** What was drawn where, for a document without paper settings. */
export interface DrawnPdf {
  /** The document without what paper never shows. */
  doc: MarkdownDocument;
  pages: number;
  /** Lines of text, and `y` from the foot of their page. */
  lines: Array<{ page: number; y: number; text: string; isNote: boolean }>;
  /** The page each heading begins on, from 0. */
  headings: Map<MarkdownHeading, number>;
}

/** Draw a PDF only to see what comes where. */
export async function drawnPdf(
  source: MarkdownDocument,
  options: PdfExportOptions = {},
): Promise<DrawnPdf> {
  const drawn: DrawnPdf = { doc: source, pages: 0, lines: [], headings: new Map() };
  await drawPdf(source, options, drawn);
  return drawn;
}

async function drawPdf(
  source: MarkdownDocument,
  options: PdfExportOptions,
  drawn?: DrawnPdf,
): Promise<ArrayBuffer> {
  // `{[…]}` block tags type content for the player; on a page they would print.
  const tagged = withoutBlockTags(resolveReferences(withoutPaperDirectives(source)));
  // The header and footer are drawn on every page in a last pass; the legacy
  // `:::docx-*` blocks they may come from are not body text.
  const running = resolveDocHeaderFooter(tagged);
  const doc: MarkdownDocument = {
    ...tagged,
    children: withoutHeaderFooterDirectives(tagged.children),
  };
  const now = options.now ?? new Date();
  const pdfDoc = await PDFDocument.create();

  if (options.title) pdfDoc.setTitle(options.title);
  if (options.author) pdfDoc.setAuthor(options.author);
  pdfDoc.setCreationDate(now);
  pdfDoc.setModificationDate(now);

  // Fonts and icons are chosen up front, so the header and footer take part.
  const runningRows = runningParagraphs(running, now);
  const scanned: MarkdownDocument = { ...doc, children: [...doc.children, ...runningRows] };
  const ctx = await createExportContext(pdfDoc, options, scanned);
  ctx.footnotes = new FootnoteIndex(doc);
  ctx.drawn = drawn;
  // Embedding is async and drawing is not, so every image is embedded first.
  ctx.images = await embedDocumentImages(pdfDoc, doc, options.images);

  renderBlocks(doc.children, ctx, 0);
  ctx.isInNotes = true;
  renderFootnotesSection(ctx);
  ctx.drawn = undefined;
  drawRunningHeaderFooter(ctx, running, now);
  if (drawn) Object.assign(drawn, { doc, pages: pdfDoc.getPageCount() });

  // Report unencodable-character substitution ONCE for the whole export,
  // rather than per character (a CJK document would emit thousands).
  const warning = ctx.text.warning({ unicodeFont: ctx.unicodeFont });
  if (warning) {
    if (options.onWarning) options.onWarning(warning);
    else console.warn(warning);
  }

  for (const font of ctx.drawnFonts) await font.embed();
  const bytes = await pdfDoc.save();
  return bytes.buffer as ArrayBuffer;
}

/**
 * Convert a squisq Doc to a PDF ArrayBuffer.
 *
 * Convenience wrapper: Doc → MarkdownDocument → PDF.
 */
export async function docToPdf(doc: Doc, options: PdfExportOptions = {}): Promise<ArrayBuffer> {
  const themeId = options.themeId ?? doc.themeId;
  return markdownDocToPdf(docToMarkdown(doc), { ...options, themeId });
}

// ============================================
// Export Context — tracks cursor, fonts, pages
// ============================================

interface FontSet extends TextFonts {
  icons: Partial<Record<IconFamily, PDFFont>>;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface ExportContext {
  pdfDoc: PDFDocument;
  fonts: FontSet;
  /** The fonts used so far: a subset face joins the file only when it is one. */
  drawnFonts: Set<PDFFont>;
  pageWidth: number;
  pageHeight: number;
  margin: number;
  fontSize: number;
  /** Current page being drawn on. */
  page: PDFPage;
  /** Current y position (from top of page, decreasing). */
  y: number;
  /** Content area width = pageWidth - 2*margin. */
  contentWidth: number;
  /** Bottom margin y position. */
  bottomY: number;
  /**
   * Footnote numbering for the document, so a marker and its definition show
   * the same number and both agree with the HTML/EPUB exporters. Undefined
   * only for documents with no footnotes.
   */
  footnotes?: FootnoteIndex;
  /** Resolved colors (may be overridden by theme). */
  colors: {
    text: RgbColor;
    heading: RgbColor;
    link: RgbColor;
    /** Each kind of alert's colour, as a hex string. */
    alerts: Readonly<Record<MarkdownAlertKind, string>>;
  };
  /**
   * WinAnsi safety net and substitution tally. EVERY string handed to pdf-lib —
   * whether to draw it or merely to measure it — must go through `ctx.runs`
   * (which cleans with this), both because pdf-lib throws on unencodable code
   * points and because measuring the raw string while drawing the sanitized one
   * would desynchronize layout.
   */
  text: WinAnsiTracker;
  /**
   * Splits text into runs with the font that draws each one — the standard
   * font, or the embedded Unicode face for what WinAnsi cannot encode. Text is
   * drawn and measured through this, which cleans it with `text` as it goes.
   */
  runs: PdfTextRuns;
  /** Whether a Unicode font is embedded for this document. */
  unicodeFont: boolean;
  signal?: AbortSignal;
  /** Set when the caller wants to know what is drawn where. */
  drawn?: DrawnPdf;
  isInNotes?: boolean;
  /** Embedded images by markdown URL, with their display size in CSS pixels. */
  images: Map<string, EmbeddedPdfImage>;
}

/** CSS pixels are 1/96 in; PDF points are 1/72 in. */
const POINTS_PER_CSS_PIXEL = 0.75;

async function createExportContext(
  pdfDoc: PDFDocument,
  options: PdfExportOptions,
  doc: MarkdownDocument,
): Promise<ExportContext> {
  const [regular, bold, italic, boldItalic, mono, monoBold] = await Promise.all([
    pdfDoc.embedFont(StandardFonts.Helvetica),
    pdfDoc.embedFont(StandardFonts.HelveticaBold),
    pdfDoc.embedFont(StandardFonts.HelveticaOblique),
    pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique),
    pdfDoc.embedFont(StandardFonts.Courier),
    pdfDoc.embedFont(StandardFonts.CourierBold),
  ]);
  let unicodeFaces: Map<PDFFont, UnicodeFaces> = new Map();
  if (options.unicodeFonts !== false && needsUnicodeFont(doc)) {
    const faces = options.unicodeFonts ?? (await loadBundledUnicodeFonts(doc));
    unicodeFaces = await embedUnicodeFaces(pdfDoc, faces, {
      regular,
      bold,
      italic,
      boldItalic,
      mono,
      monoBold,
    });
  }
  const icons: Partial<Record<IconFamily, PDFFont>> = {};
  const iconFamilies = collectInlineIconFamilies(doc);
  if (iconFamilies.size > 0) {
    await Promise.all(
      fontAwesomeFaces(iconFamilies).map(async (face) => {
        icons[face.family] = await subsetFont(pdfDoc, await fontAwesomeFontData(face));
      }),
    );
  }

  const isA4 = options.pageSize === 'a4';
  const pageWidth = isA4 ? PAGE_WIDTH_A4 : PAGE_WIDTH_LETTER;
  const pageHeight = isA4 ? PAGE_HEIGHT_A4 : PAGE_HEIGHT_LETTER;
  const margin = options.margin ?? DEFAULT_MARGIN;
  const fontSize = options.defaultFontSize ?? DEFAULT_FONT_SIZE;

  const page = pdfDoc.addPage([pageWidth, pageHeight]);

  let colorText = COLOR_TEXT;
  let colorHeading = COLOR_HEADING;
  let colorLink = COLOR_LINK;
  let alerts = paperAlertColors(undefined);

  // Honor an explicit themeId, else the doc's frontmatter theme (`squisq-theme`
  // / legacy) — mirroring PPTX/DOCX/HTML so every format themes consistently,
  // including inline custom themes (resolved doc-scoped).
  const themeId = options.themeId ?? readFrontmatterThemeId(doc.frontmatter);
  if (themeId) {
    const theme = resolveThemeForDoc(doc, themeId, options.themeRegistry);
    if (theme.colors) {
      // The same paper palette Word uses: on white paper a dark theme's own
      // background becomes the ink, so a dark theme still reads as itself
      // instead of falling back to plain black. Every ink is also legible on
      // the table header shade.
      const palette = paperPalette(theme.colors, { alsoLegibleOn: [TABLE_HEADER_HEX] });
      colorText = (palette.text && hexToRgb(palette.text)) || COLOR_TEXT;
      colorHeading = (palette.heading && hexToRgb(palette.heading)) || COLOR_HEADING;
      colorLink = (palette.link && hexToRgb(palette.link)) || COLOR_LINK;
      alerts = paperAlertColors(theme);
    }
  }

  const text = new WinAnsiTracker();
  return {
    pdfDoc,
    fonts: { regular, bold, italic, boldItalic, mono, monoBold, icons },
    drawnFonts: new Set(),
    pageWidth,
    pageHeight,
    margin,
    fontSize,
    page,
    y: pageHeight - margin,
    contentWidth: pageWidth - 2 * margin,
    bottomY: margin,
    colors: { text: colorText, heading: colorHeading, link: colorLink, alerts },
    footnotes: new FootnoteIndex(doc),
    text,
    runs: new PdfTextRuns(text, unicodeFaces),
    unicodeFont: unicodeFaces.size > 0,
    signal: options.signal,
    images: new Map(),
  };
}

// ============================================
// Page Break Management
// ============================================

function ensureSpace(ctx: ExportContext, needed: number): void {
  // What exactly fills the rest of a page can round to a hair below it.
  if (ctx.y - needed < ctx.bottomY - 0.001) {
    newPage(ctx);
  }
}

function newPage(ctx: ExportContext): void {
  const page = ctx.pdfDoc.addPage([ctx.pageWidth, ctx.pageHeight]);
  ctx.page = page;
  ctx.y = ctx.pageHeight - ctx.margin;
}

// ============================================
// Inline "Span" Model
// ============================================

/** Superscript / subscript are drawn at this fraction of the surrounding size. */
const VERT_ALIGN_SCALE = 0.72;

/**
 * Baseline offset in points for a shifted run, as a fraction of the
 * SURROUNDING text size (not the shrunken one) so the shift stays visually
 * constant. The subscript drop is smaller than the superscript rise because it
 * has the glyph descenders to clear rather than the ascenders.
 */
function vertAlignShift(kind: 'superscript' | 'subscript', baseSize: number): number {
  return kind === 'superscript' ? baseSize * 0.33 : baseSize * -0.14;
}

interface TextSpan {
  text: string;
  font: PDFFont;
  fontSize: number;
  color: { r: number; g: number; b: number };
  link?: string;
  strikethrough?: boolean;
  /**
   * Points to raise (positive) or lower (negative) this span off the line's
   * baseline — how superscripts and subscripts are drawn, since pdf-lib has no
   * concept of vertical alignment. Kept small enough that a shifted span stays
   * inside the line box `getLineHeight` reserves.
   */
  baselineShift?: number;
}

/**
 * Flatten an inline node tree into a flat list of TextSpans,
 * accumulating bold/italic state as we recurse.
 */
function flattenInlines(
  nodes: MarkdownInlineNode[],
  ctx: ExportContext,
  state: {
    bold: boolean;
    italic: boolean;
    link?: string;
    color?: { r: number; g: number; b: number };
    strikethrough?: boolean;
    vertAlign?: 'superscript' | 'subscript';
  },
): TextSpan[] {
  const spans: TextSpan[] = [];

  for (const node of nodes) {
    switch (node.type) {
      case 'text': {
        const font = pickFont(ctx, state.bold, state.italic);
        spans.push(
          ...textSpans(ctx, (node as MarkdownText).value, font, {
            fontSize: state.vertAlign ? ctx.fontSize * VERT_ALIGN_SCALE : ctx.fontSize,
            color: state.color ?? ctx.colors.text,
            link: state.link,
            strikethrough: state.strikethrough,
            ...(state.vertAlign
              ? { baselineShift: vertAlignShift(state.vertAlign, ctx.fontSize) }
              : {}),
          }),
        );
        break;
      }

      case 'strong':
        spans.push(
          ...flattenInlines((node as MarkdownStrong).children, ctx, { ...state, bold: true }),
        );
        break;

      case 'emphasis':
        spans.push(
          ...flattenInlines((node as MarkdownEmphasis).children, ctx, { ...state, italic: true }),
        );
        break;

      case 'delete':
        spans.push(
          ...flattenInlines((node as MarkdownStrikethrough).children, ctx, {
            ...state,
            strikethrough: true,
          }),
        );
        break;

      case 'superscript':
      case 'subscript':
        spans.push(
          ...flattenInlines((node as MarkdownSuperscript | MarkdownSubscript).children, ctx, {
            ...state,
            vertAlign: node.type === 'superscript' ? 'superscript' : 'subscript',
          }),
        );
        break;

      case 'inlineCode': {
        spans.push(
          ...textSpans(
            ctx,
            (node as MarkdownInlineCode).value,
            state.bold ? ctx.fonts.monoBold : ctx.fonts.mono,
            {
              fontSize: CODE_FONT_SIZE,
              color: COLOR_CODE_TEXT,
              link: state.link,
              strikethrough: state.strikethrough,
            },
          ),
        );
        break;
      }

      case 'link': {
        const linkNode = node as MarkdownLink;
        const safeLink = sanitizeUrl(linkNode.url, 'link') ?? undefined;
        spans.push(
          ...flattenInlines(linkNode.children, ctx, {
            ...state,
            link: safeLink,
            color: safeLink ? ctx.colors.link : state.color,
          }),
        );
        break;
      }

      case 'image': {
        const imgNode = node as MarkdownImage;
        spans.push(
          ...textSpans(ctx, imgNode.alt ? `[Image: ${imgNode.alt}]` : '[Image]', ctx.fonts.italic, {
            fontSize: ctx.fontSize,
            color: COLOR_BLOCKQUOTE_TEXT,
          }),
        );
        break;
      }

      case 'inlineIcon': {
        const iconNode = node as MarkdownInlineIcon;
        const glyph = fontAwesomeGlyph(iconNode.family, iconNode.name);
        const font = ctx.fonts.icons[iconNode.family];
        if (glyph && font) {
          spans.push({
            text: glyph,
            font,
            fontSize: ctx.fontSize,
            color: state.color ?? ctx.colors.text,
            link: state.link,
            strikethrough: state.strikethrough,
          });
        } else {
          spans.push(
            ...textSpans(ctx, `{[${iconNode.token}]}`, pickFont(ctx, state.bold, state.italic), {
              fontSize: ctx.fontSize,
              color: state.color ?? ctx.colors.text,
              link: state.link,
              strikethrough: state.strikethrough,
            }),
          );
        }
        break;
      }

      case 'break':
        spans.push(lineBreakSpan(ctx));
        break;

      case 'htmlInline': {
        const html = (node as MarkdownInlineHtml).rawHtml;
        // `<br>` is how a table cell breaks a line (the editor writes one for
        // Enter there), not markup to print.
        if (isHtmlLineBreak(html)) {
          spans.push(lineBreakSpan(ctx));
        } else if (html) {
          spans.push(
            ...textSpans(ctx, html, ctx.fonts.mono, {
              fontSize: CODE_FONT_SIZE,
              color: COLOR_CODE_TEXT,
            }),
          );
        }
        break;
      }

      case 'inlineMath':
        spans.push(
          ...textSpans(ctx, (node as MarkdownInlineMath).value, ctx.fonts.mono, {
            fontSize: CODE_FONT_SIZE,
            color: COLOR_CODE_TEXT,
          }),
        );
        break;

      case 'footnoteReference': {
        const ref = node as MarkdownFootnoteReference;
        // A raised number, the way a printed footnote marker reads.
        const marker = ctx.footnotes
          ? String(ctx.footnotes.cite(ref.identifier).number)
          : (ref.label ?? ref.identifier);
        spans.push(
          ...textSpans(ctx, marker, ctx.fonts.regular, {
            fontSize: ctx.fontSize * VERT_ALIGN_SCALE,
            color: ctx.colors.link,
            baselineShift: vertAlignShift('superscript', ctx.fontSize),
          }),
        );
        break;
      }

      case 'mention':
        spans.push(
          ...textSpans(ctx, `@${node.displayName}`, pickFont(ctx, state.bold, state.italic), {
            fontSize: ctx.fontSize,
            color: state.color ?? ctx.colors.text,
            link: state.link,
          }),
        );
        break;

      case 'imageReference':
        spans.push(...flattenInlines([{ type: 'image', url: '', alt: node.alt }], ctx, state));
        break;

      // linkReference, textDirective — render children
      default: {
        const fallback = node as unknown as { children?: MarkdownInlineNode[]; value?: string };
        if (fallback.children) {
          spans.push(...flattenInlines(fallback.children, ctx, state));
        } else if (fallback.value) {
          spans.push(
            ...textSpans(ctx, fallback.value, pickFont(ctx, state.bold, state.italic), {
              fontSize: ctx.fontSize,
              color: state.color ?? ctx.colors.text,
            }),
          );
        }
        break;
      }
    }
  }

  return spans;
}

/**
 * A forced line break. Deliberately NOT sanitized: this "\n" is our own
 * control token, not document text. `wrapSpans` matches it exactly to force a
 * line break and consumes it, so it never reaches pdf-lib. (Newlines occurring
 * *inside* author text are sanitized to spaces like any other unencodable
 * character.)
 */
function lineBreakSpan(ctx: ExportContext): TextSpan {
  return { text: '\n', font: ctx.fonts.regular, fontSize: ctx.fontSize, color: ctx.colors.text };
}

const STANDARD_FONT_NAMES: ReadonlySet<string> = new Set(Object.values(StandardFonts));

/**
 * The width pdf-lib actually draws. For the standard fonts,
 * `widthOfTextAtSize` adds the font's kerning pairs, but `drawText` never
 * applies kerning. A word measured that way ends before its drawn glyphs do,
 * so the next word starts inside the space ("Typeto", "PDF,a"). Measuring one
 * character at a time drops the pairs. Embedded fonts already measure glyph
 * advances without kerning, and keep their ligatures.
 */
function drawnWidth(font: PDFFont, text: string, size: number): number {
  if (!STANDARD_FONT_NAMES.has(font.name)) return font.widthOfTextAtSize(text, size);
  let width = 0;
  for (const character of text) width += font.widthOfTextAtSize(character, size);
  return width;
}

/**
 * The spans for one stretch of text: one per run `ctx.runs` splits it into,
 * each in the font that draws it, all sharing the rest of the styling.
 */
function textSpans(
  ctx: ExportContext,
  text: string,
  font: PDFFont,
  style: Omit<TextSpan, 'text' | 'font'>,
): TextSpan[] {
  return ctx.runs.split(text, font).map((run) => ({ ...style, text: run.text, font: run.font }));
}

/**
 * Draw one line of text with its baseline at `at.y`, switching to the Unicode
 * face wherever `ctx.runs` says a run needs it.
 */
function drawTextLine(
  ctx: ExportContext,
  text: string,
  font: PDFFont,
  at: { x: number; y: number; size: number; color: RgbColor },
): void {
  let x = at.x;
  for (const run of ctx.runs.split(text, font)) {
    if (run.text.length === 0) continue;
    ctx.drawnFonts.add(run.font);
    ctx.page.drawText(run.text, {
      x,
      y: at.y,
      size: at.size,
      font: run.font,
      color: rgb(at.color.r, at.color.g, at.color.b),
    });
    x += drawnWidth(run.font, run.text, at.size);
  }
}

function pickFont(ctx: ExportContext, bold: boolean, italic: boolean): PDFFont {
  if (bold && italic) return ctx.fonts.boldItalic;
  if (bold) return ctx.fonts.bold;
  if (italic) return ctx.fonts.italic;
  return ctx.fonts.regular;
}

// ============================================
// Word-Wrap & Draw
// ============================================

/**
 * Word-wraps and draws a flat list of TextSpans within the given
 * available width, starting at ctx.y. Updates ctx.y after drawing.
 */
function drawSpans(
  spans: TextSpan[],
  ctx: ExportContext,
  availableWidth: number,
  x0: number,
): void {
  if (spans.length === 0) return;

  const lines = wrapSpans(spans, availableWidth);

  for (const line of lines) {
    const lineHeight = getLineHeight(line);
    ensureSpace(ctx, lineHeight);
    drawLineAt(ctx, line, x0);
    ctx.y -= lineHeight;
  }
}

/**
 * Draw one already-wrapped line on `ctx.page` with its top at `ctx.y`:
 * text, link underlines and annotations, strikethrough. Never adds a page.
 */
function drawLineAt(ctx: ExportContext, line: TextSpan[], x0: number): void {
  let x = x0;
  const lineBaseline = ctx.y - Math.max(...line.map((span) => span.fontSize));
  ctx.drawn?.lines.push({
    page: ctx.pdfDoc.getPageCount() - 1,
    y: lineBaseline,
    text: line.map((span) => span.text).join(''),
    isNote: Boolean(ctx.isInNotes),
  });
  for (const span of line) {
    const spanBaseline = lineBaseline + (span.baselineShift ?? 0);
    ctx.drawnFonts.add(span.font);
    ctx.page.drawText(span.text, {
      x,
      y: spanBaseline, // pdf-lib y is baseline
      size: span.fontSize,
      font: span.font,
      color: rgb(span.color.r, span.color.g, span.color.b),
    });

    const textWidth = drawnWidth(span.font, span.text, span.fontSize);

    if (span.link) {
      const baseline = spanBaseline;
      ctx.page.drawLine({
        start: { x, y: baseline - 1 },
        end: { x: x + textWidth, y: baseline - 1 },
        thickness: 0.5,
        color: rgb(span.color.r, span.color.g, span.color.b),
      });
      const annotation = ctx.pdfDoc.context.register(
        ctx.pdfDoc.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [x, baseline - 2, x + textWidth, baseline + span.fontSize + 2],
          Border: [0, 0, 0],
          A: {
            Type: 'Action',
            S: 'URI',
            URI: PDFString.of(span.link),
          },
        }),
      );
      ctx.page.node.addAnnot(annotation);
    }

    if (span.strikethrough) {
      const midY = spanBaseline + span.fontSize * 0.4;
      ctx.page.drawLine({
        start: { x, y: midY },
        end: { x: x + textWidth, y: midY },
        thickness: 0.5,
        color: rgb(span.color.r, span.color.g, span.color.b),
      });
    }

    x += textWidth;
  }
}

// ============================================
// Running Header and Footer
// ============================================

/** Header/footer type, as a share of the body size. */
const RUNNING_FONT_SCALE = 0.8;

/**
 * The header and footer zones as paragraphs, placeholders filled with sample
 * values: only so the up-front font and icon choice sees their text.
 */
function runningParagraphs(running: DocHeaderFooter, now: Date): MarkdownBlockNode[] {
  const sample = { page: 10, pages: 10, now };
  const paragraphs: MarkdownBlockNode[] = [];
  for (const content of [running.header, running.footer]) {
    for (const row of content?.rows ?? []) {
      for (const align of HEADER_FOOTER_ALIGNS) {
        const nodes = row[align];
        if (nodes) {
          paragraphs.push({
            type: 'paragraph',
            children: fillHeaderFooterPlaceholders(nodes, sample),
          });
        }
      }
    }
  }
  return paragraphs;
}

/** A zone's inline content for one line: pictures as their alt text, breaks as spaces. */
function runningInlines(nodes: MarkdownInlineNode[]): MarkdownInlineNode[] {
  return nodes.map((node): MarkdownInlineNode => {
    if (node.type === 'image') return { type: 'text', value: node.alt ?? '' };
    if (node.type === 'break') return { type: 'text', value: ' ' };
    if ('children' in node && Array.isArray(node.children)) {
      return {
        ...node,
        children: runningInlines(node.children as MarkdownInlineNode[]),
      } as typeof node;
    }
    return node;
  });
}

/**
 * Draw the header and footer on every page, now that the page count is
 * known: the header's rows centered in the top margin, the footer's in the
 * bottom one; left, center and right zones at the margins and the middle. A
 * zone too wide for its share of the line is set smaller.
 */
function drawRunningHeaderFooter(ctx: ExportContext, running: DocHeaderFooter, now: Date): void {
  if (!running.header && !running.footer) return;
  const pages = ctx.pdfDoc.getPages();
  const size = ctx.fontSize * RUNNING_FONT_SCALE;
  const { r, g, b } = ctx.colors.text;
  // Muted: the body ink, 45% of the way to white.
  const color = { r: r + (1 - r) * 0.45, g: g + (1 - g) * 0.45, b: b + (1 - b) * 0.45 };
  const rowHeight = size * 1.4;

  pages.forEach((page, index) => {
    const values = { page: index + 1, pages: pages.length, now };
    ctx.page = page;
    for (const [content, isHeader] of [
      [running.header, true],
      [running.footer, false],
    ] as const) {
      if (!content) continue;
      const block = rowHeight * content.rows.length;
      // Centered in its margin.
      let top = isHeader ? ctx.pageHeight - (ctx.margin - block) / 2 : (ctx.margin + block) / 2;
      for (const row of content.rows) {
        const zones = HEADER_FOOTER_ALIGNS.filter((align) => row[align]);
        const share = zones.length === 1 ? 1 : row.center ? 1 / 3 : 1 / 2;
        const maxWidth = ctx.contentWidth * share - (zones.length > 1 ? size : 0);
        for (const align of zones) {
          const nodes = runningInlines(fillHeaderFooterPlaceholders(row[align]!, values));
          let spans = flattenInlines(nodes, ctx, {
            bold: false,
            italic: false,
            color,
          })
            .filter((span) => span.text !== '\n')
            .map((span) => ({ ...span, fontSize: span.fontSize * RUNNING_FONT_SCALE }));
          let width = spans.reduce((sum, s) => sum + drawnWidth(s.font, s.text, s.fontSize), 0);
          if (width > maxWidth && width > 0) {
            const scale = Math.max(0.6, maxWidth / width);
            spans = spans.map((span) => ({ ...span, fontSize: span.fontSize * scale }));
            width *= scale;
          }
          const x =
            align === 'left'
              ? ctx.margin
              : align === 'right'
                ? ctx.pageWidth - ctx.margin - width
                : (ctx.pageWidth - width) / 2;
          ctx.y = top;
          drawLineAt(ctx, spans, x);
        }
        top -= rowHeight;
      }
    }
  });
}

/**
 * Break a flat list of spans into wrapped lines that fit within
 * `maxWidth`. Respects explicit \n characters.
 */
function wrapSpans(spans: TextSpan[], maxWidth: number): TextSpan[][] {
  const lines: TextSpan[][] = [];
  let currentLine: TextSpan[] = [];
  let lineWidth = 0;

  for (const span of spans) {
    if (span.text === '\n') {
      lines.push(currentLine);
      currentLine = [];
      lineWidth = 0;
      continue;
    }

    // Split by whitespace for word-wrapping, and break any word that could
    // never fit a line of its own.
    const words = splitIntoWords(span.text).flatMap((word) => breakLongWord(word, span, maxWidth));

    for (const word of words) {
      const wordWidth = drawnWidth(span.font, word, span.fontSize);

      if (lineWidth + wordWidth > maxWidth && currentLine.length > 0 && word.trim().length > 0) {
        lines.push(currentLine);
        currentLine = [];
        lineWidth = 0;
      }

      // Trim leading space on new line
      const trimmedWord = currentLine.length === 0 ? word.replace(/^\s+/, '') : word;
      if (trimmedWord.length > 0) {
        const tw = drawnWidth(span.font, trimmedWord, span.fontSize);
        currentLine.push({ ...span, text: trimmedWord });
        lineWidth += tw;
      }
    }
  }

  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  return lines.length > 0 ? lines : [[]];
}

/**
 * A word wider than a whole line, cut into pieces that each fit one. A long
 * URL or an unbroken token otherwise runs past the page margin, or out of its
 * table cell and over the next cell's text. Text with no spaces at all, such
 * as CJK, breaks the same way.
 */
function breakLongWord(word: string, span: TextSpan, maxWidth: number): string[] {
  if (word.trim().length === 0 || drawnWidth(span.font, word, span.fontSize) <= maxWidth) {
    return [word];
  }
  const pieces: string[] = [];
  let piece = '';
  let pieceWidth = 0;
  for (const cluster of characterClusters(word)) {
    const width = drawnWidth(span.font, cluster, span.fontSize);
    if (piece && pieceWidth + width > maxWidth) {
      pieces.push(piece);
      piece = '';
      pieceWidth = 0;
    }
    piece += cluster;
    pieceWidth += width;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

/**
 * Split text into "words" preserving whitespace as separate tokens
 * so the wrapping logic can break at whitespace, and between Chinese and
 * Japanese characters.
 */
function splitIntoWords(text: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inSpace = false;

  for (const ch of text) {
    const isSpace = ch === ' ' || ch === '\t';
    if (isSpace !== inSpace && current.length > 0) {
      tokens.push(current);
      current = '';
    }
    current += ch;
    inSpace = isSpace;
  }
  if (current.length > 0) tokens.push(current);
  return tokens.flatMap(breakBetweenCjk);
}

function getLineHeight(line: TextSpan[]): number {
  let maxSize = 0;
  for (const span of line) {
    if (span.fontSize > maxSize) maxSize = span.fontSize;
  }
  return (maxSize || DEFAULT_FONT_SIZE) * LINE_HEIGHT_FACTOR;
}

// ============================================
// Block Renderers
// ============================================

function renderBlocks(nodes: MarkdownBlockNode[], ctx: ExportContext, extraIndent: number): void {
  for (let index = 0; index < nodes.length; index++) {
    if ((index & 255) === 0) ctx.signal?.throwIfAborted();
    const node = nodes[index]!;
    // A heading is kept with what it introduces. Footnote definitions print
    // at the end, so that is the next block that is not one.
    let next: MarkdownBlockNode | undefined;
    if (node.type === 'heading') {
      for (let after = index + 1; after < nodes.length && !next; after++) {
        if (nodes[after]!.type !== 'footnoteDefinition') next = nodes[after];
      }
    }
    renderBlock(node, ctx, extraIndent, next);
  }
}

function renderBlock(
  node: MarkdownBlockNode,
  ctx: ExportContext,
  extraIndent: number,
  next?: MarkdownBlockNode,
): void {
  const alert = readAlert(node);
  if (alert) {
    renderAlert(alert, ctx, extraIndent);
    return;
  }
  switch (node.type) {
    case 'heading':
      renderHeading(node as MarkdownHeading, ctx, extraIndent, next);
      break;
    case 'paragraph':
      renderParagraph(node as MarkdownParagraph, ctx, extraIndent);
      break;
    case 'blockquote':
      renderBlockquote(node as MarkdownBlockquote, ctx, extraIndent);
      break;
    case 'list':
      renderList(node as MarkdownList, ctx, extraIndent, 0);
      break;
    case 'code':
      renderCodeBlock(node as MarkdownCodeBlock, ctx, extraIndent);
      break;
    case 'table':
      renderTable(node as MarkdownTable, ctx, extraIndent);
      break;
    case 'thematicBreak':
      renderThematicBreak(ctx, extraIndent);
      break;
    case 'htmlBlock':
      renderHtmlBlock(node as MarkdownHtmlBlock, ctx, extraIndent);
      break;
    case 'math':
      renderMathBlock(node as MarkdownMathBlock, ctx, extraIndent);
      break;
    case 'footnoteDefinition':
      // Printed with the others after the text: see renderFootnotesSection.
      break;
    case 'containerDirective':
      renderBlocks(containerBlocks(node), ctx, extraIndent);
      break;
    default:
      // leafDirective, definitionList, etc.
      // Render any children or value as best-effort
      renderFallbackBlock(node, ctx, extraIndent);
      break;
  }
}

function renderHeading(
  node: MarkdownHeading,
  ctx: ExportContext,
  extraIndent: number,
  next?: MarkdownBlockNode,
): void {
  const origFontSize = ctx.fontSize;
  // Measured at the body size, before the heading's own size is set.
  let following = next ? openingHeight(next, ctx, extraIndent) : 0;
  ctx.fontSize = HEADING_SIZES[node.depth] ?? DEFAULT_FONT_SIZE;

  const x0 = ctx.margin + extraIndent;
  const w = ctx.contentWidth - extraIndent;

  const spans = flattenInlines(node.children, ctx, {
    bold: true,
    italic: false,
    color: ctx.colors.heading,
  });

  // A heading alone at the foot of a page, with its picture or text on the
  // next, reads as a mistake: start a new page unless the heading and the
  // start of what follows fit. When even a fresh page cannot hold both (a
  // full-page picture), keep the heading with two lines' worth only.
  const height = wrapSpans(spans, w).reduce((sum, line) => sum + getLineHeight(line), 0);
  const block = HEADING_SPACE_BEFORE + height + HEADING_SPACE_AFTER;
  if (block + following > ctx.pageHeight - ctx.margin - ctx.bottomY) {
    following = Math.min(following, 2 * origFontSize * LINE_HEIGHT_FACTOR);
  }
  const atTop = ctx.y >= ctx.pageHeight - ctx.margin;
  if (!atTop && ctx.y - block - following < ctx.bottomY) newPage(ctx);
  else ctx.y -= HEADING_SPACE_BEFORE;

  const first = ctx.drawn?.lines.length ?? 0;
  drawSpans(spans, ctx, w, x0);
  ctx.drawn?.headings.set(node, ctx.drawn.lines[first]?.page ?? ctx.pdfDoc.getPageCount() - 1);

  ctx.y -= HEADING_SPACE_AFTER;
  ctx.fontSize = origFontSize;
}

/**
 * How much of `node` should share a page with the heading above it: a block
 * picture whole, two lines of text, a table's first two rows, or the first
 * lines of code. Measured at the body font size.
 */
function openingHeight(node: MarkdownBlockNode, ctx: ExportContext, extraIndent: number): number {
  const line = ctx.fontSize * LINE_HEIGHT_FACTOR;
  const alert = readAlert(node);
  if (alert) return alertOpeningHeight(alert, ctx, extraIndent);
  switch (node.type) {
    case 'paragraph': {
      const first = drawnImages(node as MarkdownParagraph, ctx)?.[0];
      const embedded = first && ctx.images.get(first.url);
      if (first && embedded) {
        return imageDrawSize(first, embedded, ctx, ctx.contentWidth - extraIndent).height;
      }
      return 2 * line;
    }
    case 'heading': {
      const size = HEADING_SIZES[(node as MarkdownHeading).depth] ?? DEFAULT_FONT_SIZE;
      return HEADING_SPACE_BEFORE + size * LINE_HEIGHT_FACTOR + HEADING_SPACE_AFTER + 2 * line;
    }
    case 'list':
    case 'blockquote':
      return 2 * line;
    case 'table':
      return 2 * (line + 2 * TABLE_CELL_PAD_Y);
    case 'code':
    case 'math':
    case 'htmlBlock':
      return 3 * CODE_FONT_SIZE * LINE_HEIGHT_FACTOR + 12;
    default:
      return 0;
  }
}

function renderParagraph(
  node: MarkdownParagraph,
  ctx: ExportContext,
  extraIndent: number,
  colorOverride?: { r: number; g: number; b: number },
): void {
  const x0 = ctx.margin + extraIndent;
  const w = ctx.contentWidth - extraIndent;

  if (renderImageParagraph(node, ctx, x0, w)) return;

  const spans = flattenInlines(node.children, ctx, {
    bold: false,
    italic: false,
    color: colorOverride,
  });

  drawSpans(spans, ctx, w, x0);
  ctx.y -= PARAGRAPH_SPACING;
}

/**
 * Draw a paragraph that holds only images, one after another as blocks.
 * Returns false (drawing nothing) for any other paragraph, or when none of
 * its images was supplied.
 */
function renderImageParagraph(
  node: MarkdownParagraph,
  ctx: ExportContext,
  x0: number,
  width: number,
): boolean {
  const images = drawnImages(node, ctx);
  if (!images) return false;
  for (const imageNode of images) {
    const embedded = ctx.images.get(imageNode.url);
    if (!embedded) {
      const note = flattenInlines([imageNode], ctx, { bold: false, italic: false });
      drawSpans(note, ctx, width, x0);
      continue;
    }
    const size = imageDrawSize(imageNode, embedded, ctx, width);
    ensureSpace(ctx, size.height);
    ctx.page.drawImage(embedded.image, {
      x: x0 + (width - size.width) / 2,
      y: ctx.y - size.height,
      width: size.width,
      height: size.height,
    });
    ctx.y -= size.height + PARAGRAPH_SPACING;
  }
  return true;
}

/**
 * The images of a paragraph that holds only images, at least one of them
 * supplied, which {@link renderImageParagraph} draws as blocks. Null for any
 * other paragraph.
 */
function drawnImages(node: MarkdownParagraph, ctx: ExportContext): MarkdownImage[] | null {
  const images = node.children.filter((child) => child.type === 'image') as MarkdownImage[];
  const onlyImages = node.children.every(
    (child) =>
      child.type === 'image' ||
      child.type === 'break' ||
      (child.type === 'text' && !(child as MarkdownText).value.trim()),
  );
  if (!onlyImages || images.length === 0) return null;
  return images.some((image) => ctx.images.has(image.url)) ? images : null;
}

/** The size a block image is drawn at: as resized in the editor, else its own, fitted to the page. */
function imageDrawSize(
  imageNode: MarkdownImage,
  embedded: EmbeddedPdfImage,
  ctx: ExportContext,
  width: number,
): { width: number; height: number } {
  const display = authoredImageSize(imageNode, embedded) ?? embedded;
  return fitWithin(
    display.width * POINTS_PER_CSS_PIXEL,
    display.height * POINTS_PER_CSS_PIXEL,
    width,
    ctx.pageHeight - 2 * ctx.margin,
  );
}

function renderBlockquote(node: MarkdownBlockquote, ctx: ExportContext, extraIndent: number): void {
  const barX = ctx.margin + extraIndent + 4;
  const indent = extraIndent + BLOCKQUOTE_INDENT;
  // Its first line's own page break, taken before the bar's start is noted.
  ensureSpace(ctx, ctx.fontSize * LINE_HEIGHT_FACTOR);
  const start = positionOf(ctx);

  for (const child of node.children) {
    if (child.type === 'paragraph') {
      renderParagraph(child as MarkdownParagraph, ctx, indent, COLOR_BLOCKQUOTE_TEXT);
    } else {
      renderBlock(child, ctx, indent);
    }
  }

  // The bar runs beside the text, not beside the last paragraph's spacing.
  for (const { page, top, bottom } of spanSince(start, ctx.y + PARAGRAPH_SPACING, ctx)) {
    page.drawRectangle({
      x: barX,
      y: bottom,
      width: BLOCKQUOTE_BAR_WIDTH,
      height: top - bottom,
      color: rgb(COLOR_BLOCKQUOTE_BAR.r, COLOR_BLOCKQUOTE_BAR.g, COLOR_BLOCKQUOTE_BAR.b),
    });
  }

  ctx.y -= PARAGRAPH_SPACING;
}

interface PagePosition {
  page: number;
  y: number;
}

function positionOf(ctx: ExportContext): PagePosition {
  return { page: ctx.pdfDoc.getPageCount() - 1, y: ctx.y };
}

/** The stretch of each page from `start` down to `endY` on the current page. */
function spanSince(
  start: PagePosition,
  endY: number,
  ctx: ExportContext,
): { page: PDFPage; top: number; bottom: number }[] {
  const last = ctx.pdfDoc.getPageCount() - 1;
  const spans = [];
  for (let index = start.page; index <= last; index++) {
    const top = index === start.page ? start.y : ctx.pageHeight - ctx.margin;
    const bottom = index === last ? endY : ctx.bottomY;
    if (top > bottom) spans.push({ page: ctx.pdfDoc.getPage(index), top, bottom });
  }
  return spans;
}

/** What an alert keeps together: its title and the start of its first block. */
function alertOpeningHeight(alert: MarkdownAlert, ctx: ExportContext, extraIndent: number): number {
  const line = ctx.fontSize * LINE_HEIGHT_FACTOR;
  const first = alert.children[0];
  return ALERT_PADDING + line + (first ? openingHeight(first, ctx, extraIndent + ALERT_INDENT) : 0);
}

/** An alert: a tinted panel with a bar and a title in its kind's colour. */
function renderAlert(alert: MarkdownAlert, ctx: ExportContext, extraIndent: number): void {
  const accent = ctx.colors.alerts[alert.kind];
  const color = hexToRgb(accent) ?? ctx.colors.heading;
  const panel = hexToRgb(alertPanelColor(accent));
  const indent = extraIndent + ALERT_INDENT;
  const line = ctx.fontSize * LINE_HEIGHT_FACTOR;
  const pageTop = ctx.pageHeight - ctx.margin;

  let opening = alertOpeningHeight(alert, ctx, extraIndent);
  // As under a heading: what no page can hold is not worth a fresh one.
  if (opening > pageTop - ctx.bottomY) opening = ALERT_PADDING + 3 * line;
  if (ctx.y < pageTop) ensureSpace(ctx, opening);
  const start = positionOf(ctx);
  const { contentWidth } = ctx;
  ctx.contentWidth -= ALERT_PADDING;

  ctx.y -= ALERT_PADDING;
  const title = flattenInlines([{ type: 'text', value: alert.title }], ctx, {
    bold: true,
    italic: false,
    color,
  });
  drawSpans(title, ctx, ctx.contentWidth - indent, ctx.margin + indent);
  ctx.y -= alert.children.length ? PARAGRAPH_SPACING / 2 : PARAGRAPH_SPACING;
  renderBlocks(alert.children, ctx, indent);
  ctx.contentWidth = contentWidth;

  // How tall the panel is, is known only now, over what it stands behind.
  // Multiplied, its pale tint leaves the words and pictures as they are.
  const x = ctx.margin + extraIndent;
  for (const { page, top, bottom } of spanSince(start, ctx.y, ctx)) {
    const box = { y: bottom, height: top - bottom };
    if (panel) {
      page.drawRectangle({
        ...box,
        x,
        width: contentWidth - extraIndent,
        color: rgb(panel.r, panel.g, panel.b),
        blendMode: BlendMode.Multiply,
      });
    }
    page.drawRectangle({
      ...box,
      x,
      width: BLOCKQUOTE_BAR_WIDTH,
      color: rgb(color.r, color.g, color.b),
    });
  }

  ctx.y -= PARAGRAPH_SPACING;
}

function renderList(
  node: MarkdownList,
  ctx: ExportContext,
  extraIndent: number,
  depth: number,
): void {
  const ordered = node.ordered ?? false;
  let counter = node.start ?? 1;

  for (const child of node.children) {
    if (child.type === 'listItem') {
      renderListItem(child as MarkdownListItem, ctx, extraIndent, depth, ordered, counter);
      if (ordered) counter++;
    }
  }
}

function renderListItem(
  item: MarkdownListItem,
  ctx: ExportContext,
  extraIndent: number,
  depth: number,
  ordered: boolean,
  counter: number,
): void {
  const indent = extraIndent + depth * LIST_INDENT;
  const [first] = item.children;
  const picture = first?.type === 'paragraph' && drawnImages(first, ctx) ? first : undefined;
  const bullet = ordered ? `${counter}.` : BULLET_CHAR;
  const bulletFont = ctx.fonts.regular;
  // A task item (`- [ ]` / `- [x]`) draws its box instead of a bullet, as
  // vector lines: the standard fonts have no ballot-box glyph.
  const task = typeof item.checked === 'boolean';
  const boxSize = ctx.fontSize * 0.72;
  const bulletWidth = task
    ? boxSize + drawnWidth(bulletFont, ' ', ctx.fontSize)
    : drawnWidth(bulletFont, bullet + ' ', ctx.fontSize);

  const textIndent = indent + bulletWidth + 4;
  const textWidth = ctx.contentWidth - textIndent;

  const lineHeight = ctx.fontSize * LINE_HEIGHT_FACTOR;
  ensureSpace(ctx, Math.max(lineHeight, picture ? openingHeight(picture, ctx, textIndent) : 0));
  const start = positionOf(ctx);

  const ink = rgb(ctx.colors.text.r, ctx.colors.text.g, ctx.colors.text.b);
  if (task) {
    const x = ctx.margin + indent;
    const y = ctx.y - ctx.fontSize - ctx.fontSize * 0.02;
    ctx.page.drawRectangle({
      x,
      y,
      width: boxSize,
      height: boxSize,
      borderColor: ink,
      borderWidth: Math.max(0.6, ctx.fontSize * 0.06),
    });
    if (item.checked) {
      const thickness = Math.max(0.8, ctx.fontSize * 0.09);
      const tick = (from: [number, number], to: [number, number]) =>
        ctx.page.drawLine({
          start: { x: x + boxSize * from[0], y: y + boxSize * from[1] },
          end: { x: x + boxSize * to[0], y: y + boxSize * to[1] },
          thickness,
          color: ink,
        });
      tick([0.2, 0.5], [0.42, 0.24]);
      tick([0.42, 0.24], [0.82, 0.8]);
    }
  } else {
    ctx.page.drawText(bullet, {
      x: ctx.margin + indent,
      y: ctx.y - ctx.fontSize,
      size: ctx.fontSize,
      font: bulletFont,
      color: ink,
    });
  }

  let isFirstChild = true;
  for (const child of item.children) {
    if (child.type === 'paragraph' && isFirstChild && !picture) {
      // First paragraph: render on same line as bullet
      const spans = flattenInlines((child as MarkdownParagraph).children, ctx, {
        bold: false,
        italic: false,
      });
      drawSpans(spans, ctx, textWidth, ctx.margin + textIndent);
      ctx.y -= PARAGRAPH_SPACING / 2;
    } else if (child.type === 'list') {
      renderList(child as MarkdownList, ctx, extraIndent, depth + 1);
    } else {
      renderBlock(child, ctx, textIndent);
    }
    isFirstChild = false;
  }

  // An item without content still takes up its marker's line.
  if (ctx.pdfDoc.getPageCount() - 1 === start.page && ctx.y > start.y - lineHeight) {
    ctx.y = start.y - lineHeight - PARAGRAPH_SPACING / 2;
  }
}

/**
 * Draw source text (code, raw HTML, LaTeX) in monospace, one row per line and
 * more for a line wider than `width`. The caller splits the text into lines
 * BEFORE it is sanitized: the sanitizer maps a newline to a space.
 */
function drawSourceLines(
  ctx: ExportContext,
  lines: readonly string[],
  x0: number,
  width: number,
): void {
  const style = { fontSize: CODE_FONT_SIZE, color: COLOR_CODE_TEXT };
  const lineH = CODE_FONT_SIZE * LINE_HEIGHT_FACTOR;
  for (const line of lines) {
    for (const row of breakSourceLine(textSpans(ctx, line, ctx.fonts.mono, style), width)) {
      ensureSpace(ctx, lineH);
      drawLineAt(ctx, row, x0);
      ctx.y -= lineH;
    }
  }
}

/**
 * One source line as rows that each fit `maxWidth`, every character kept,
 * spaces and indentation included. A row ends after a space where it has one
 * past its indentation, else in the middle of a word.
 */
function breakSourceLine(spans: TextSpan[], maxWidth: number): TextSpan[][] {
  const lineWidth = spans.reduce((sum, s) => sum + drawnWidth(s.font, s.text, s.fontSize), 0);
  if (lineWidth <= maxWidth) return [spans.filter((span) => span.text.length > 0)];

  const clusters = spans.flatMap((span) =>
    characterClusters(span.text).map((text) => ({ ...span, text })),
  );
  const rows: TextSpan[][] = [];
  for (let start = 0; start < clusters.length;) {
    let end = start;
    let width = 0;
    let indented = true;
    let afterSpace = 0;
    for (; end < clusters.length; end++) {
      const { font, text, fontSize } = clusters[end]!;
      width += drawnWidth(font, text, fontSize);
      if (width > maxWidth && end > start && text !== ' ') break;
      if (text !== ' ') indented = false;
      else if (!indented) afterSpace = end + 1;
    }
    if (end < clusters.length && afterSpace > 0) end = afterSpace;
    const row: TextSpan[] = [];
    for (const cluster of clusters.slice(start, end)) {
      const last = row[row.length - 1];
      if (last?.font === cluster.font) last.text += cluster.text;
      else row.push({ ...cluster });
    }
    rows.push(row);
    start = end;
  }
  return rows;
}

function renderCodeBlock(node: MarkdownCodeBlock, ctx: ExportContext, extraIndent: number): void {
  const x0 = ctx.margin + extraIndent;
  const lines = node.value.split('\n');
  ctx.y -= 6; // top padding

  drawSourceLines(ctx, lines, x0 + 8, ctx.contentWidth - extraIndent - 8);

  ctx.y -= 6; // bottom padding

  // No background box: drawn after the text, it would cover it.
  ctx.y -= PARAGRAPH_SPACING;
}

function renderTable(node: MarkdownTable, ctx: ExportContext, extraIndent: number): void {
  if (node.children.length === 0) return;

  const x0 = ctx.margin + extraIndent;
  const tableWidth = ctx.contentWidth - extraIndent;

  const numCols = Math.max(
    ...node.children.map((row) => (row as MarkdownTableRow).children.length),
  );
  if (numCols === 0) return;

  const rows = node.children.map((rowNode, rowIdx) => {
    const row = rowNode as MarkdownTableRow;
    const isHeader = rowIdx === 0 && row.children.some((c) => (c as MarkdownTableCell).isHeader);
    const cells = row.children.map((cell) =>
      flattenInlines((cell as MarkdownTableCell).children, ctx, {
        bold: isHeader,
        italic: false,
      }),
    );
    return { isHeader, cells };
  });
  const colWidths = tableColumnWidths(
    rows.map((row) => row.cells),
    tableWidth,
    numCols,
  );
  const colX = colWidths.map((_, colIdx) =>
    colWidths.slice(0, colIdx).reduce((sum, width) => sum + width, x0),
  );

  for (const { isHeader, cells } of rows) {
    const cellLines = cells.map((spans, colIdx) =>
      wrapSpans(spans, colWidths[colIdx]! - 2 * TABLE_CELL_PAD_X),
    );
    let lineHeight = ctx.fontSize * LINE_HEIGHT_FACTOR;
    let lineCount = 1;
    for (const lines of cellLines) {
      lineCount = Math.max(lineCount, lines.length);
      for (const line of lines) {
        if (line.length > 0) lineHeight = Math.max(lineHeight, getLineHeight(line));
      }
    }

    // A row moves to the next page whole, unless no page can hold it: that one
    // starts here and runs on over as many pages as it needs.
    const padding = 2 * TABLE_CELL_PAD_Y;
    const pageRoom = ctx.pageHeight - ctx.margin - ctx.bottomY;
    const wholeHeight = lineCount * lineHeight + padding;
    const fitsOnePage = wholeHeight <= pageRoom;
    ensureSpace(ctx, fitsOnePage ? wholeHeight : lineHeight + padding);

    for (let from = 0; from < lineCount;) {
      if (from > 0) newPage(ctx);
      const room = Math.floor((ctx.y - ctx.bottomY - padding) / lineHeight);
      const to = fitsOnePage ? lineCount : Math.min(lineCount, from + Math.max(1, room));
      const rowHeight = (to - from) * lineHeight + padding;

      if (isHeader) {
        ctx.page.drawRectangle({
          x: x0,
          y: ctx.y - rowHeight,
          width: tableWidth,
          height: rowHeight,
          color: rgb(COLOR_TABLE_HEADER_BG.r, COLOR_TABLE_HEADER_BG.g, COLOR_TABLE_HEADER_BG.b),
        });
      }

      const top = ctx.y;
      for (let colIdx = 0; colIdx < numCols; colIdx++) {
        const cellX = colX[colIdx]!;
        const align = node.align?.[colIdx];

        ctx.page.drawRectangle({
          x: cellX,
          y: top - rowHeight,
          width: colWidths[colIdx]!,
          height: rowHeight,
          borderColor: rgb(COLOR_TABLE_BORDER.r, COLOR_TABLE_BORDER.g, COLOR_TABLE_BORDER.b),
          borderWidth: TABLE_BORDER_WIDTH,
        });

        ctx.y = top - TABLE_CELL_PAD_Y;
        for (const line of cellLines[colIdx]?.slice(from, to) ?? []) {
          const spare = colWidths[colIdx]! - 2 * TABLE_CELL_PAD_X - visibleWidth(line);
          const offset = align === 'right' ? spare : align === 'center' ? spare / 2 : 0;
          drawLineAt(ctx, line, cellX + TABLE_CELL_PAD_X + offset);
          ctx.y -= lineHeight;
        }
      }

      ctx.y = top - rowHeight;
      from = to;
    }
  }

  ctx.y -= PARAGRAPH_SPACING;
}

/** The width of a wrapped line, without the spaces it was broken at. */
function visibleWidth(line: TextSpan[]): number {
  let width = 0;
  let visible = 0;
  for (const span of line) {
    width += drawnWidth(span.font, span.text, span.fontSize);
    if (span.text.trim().length > 0) visible = width;
  }
  return visible;
}

/**
 * Column widths that follow the content, as a browser lays out an auto-width
 * table. Each column first gets the width of its longest word, then the rest
 * of the table width is shared out by how much wider each column's text would
 * like to be, so a column of single digits stays narrow. No column's floor is
 * more than an equal share: a longer word breaks instead (see
 * `breakLongWord`).
 */
function tableColumnWidths(rows: TextSpan[][][], tableWidth: number, numCols: number): number[] {
  const pad = 2 * TABLE_CELL_PAD_X;
  const minimum = new Array<number>(numCols).fill(pad);
  const preferred = new Array<number>(numCols).fill(pad);
  for (const cells of rows) {
    cells.forEach((spans, colIdx) => {
      let longestLine = 0;
      let longestWord = 0;
      let line = 0;
      for (const span of spans) {
        if (span.text === '\n') {
          line = 0;
          continue;
        }
        for (const word of splitIntoWords(span.text)) {
          const width = drawnWidth(span.font, word, span.fontSize);
          line += width;
          if (word.trim().length > 0) longestWord = Math.max(longestWord, width);
        }
        longestLine = Math.max(longestLine, line);
      }
      minimum[colIdx] = Math.max(minimum[colIdx]!, longestWord + pad);
      preferred[colIdx] = Math.max(preferred[colIdx]!, longestLine + pad);
    });
  }

  const share = tableWidth / numCols;
  const floor = minimum.map((width) => Math.min(width, share));
  const wish = preferred.map((width, colIdx) => Math.max(width, floor[colIdx]!));
  const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

  // Everything fits on one line per cell: widen every column in proportion,
  // so the table still spans the page.
  const wished = sum(wish);
  if (wished <= tableWidth) return wish.map((width) => (width / wished) * tableWidth);

  // Otherwise each column keeps its floor and the remainder goes to the
  // columns whose text wraps, in proportion to how much more each wants.
  const spare = tableWidth - sum(floor);
  const wants = wish.map((width, colIdx) => width - floor[colIdx]!);
  const wanted = sum(wants);
  return floor.map((width, colIdx) =>
    wanted > 0 ? width + (spare * wants[colIdx]!) / wanted : width + spare / numCols,
  );
}

function renderThematicBreak(ctx: ExportContext, extraIndent: number): void {
  ctx.y -= PARAGRAPH_SPACING;
  ensureSpace(ctx, 10);

  const x0 = ctx.margin + extraIndent;
  const x1 = ctx.margin + ctx.contentWidth;

  ctx.page.drawLine({
    start: { x: x0, y: ctx.y },
    end: { x: x1, y: ctx.y },
    thickness: 1,
    color: rgb(COLOR_THEMATIC_BREAK.r, COLOR_THEMATIC_BREAK.g, COLOR_THEMATIC_BREAK.b),
  });

  ctx.y -= PARAGRAPH_SPACING;
}

function renderHtmlBlock(node: MarkdownHtmlBlock, ctx: ExportContext, extraIndent: number): void {
  if (!node.rawHtml) return;
  // Render raw HTML as monospace text (best effort).
  const lines = node.rawHtml.split('\n').filter((line) => line.trim().length > 0);
  drawSourceLines(ctx, lines, ctx.margin + extraIndent, ctx.contentWidth - extraIndent);
  ctx.y -= PARAGRAPH_SPACING;
}

function renderMathBlock(node: MarkdownMathBlock, ctx: ExportContext, extraIndent: number): void {
  // Render LaTeX source in monospace as fallback.
  const lines = node.value.split('\n');
  drawSourceLines(ctx, lines, ctx.margin + extraIndent, ctx.contentWidth - extraIndent);
  ctx.y -= PARAGRAPH_SPACING;
}

/** Space above the rule that opens the footnotes. */
const FOOTNOTE_RULE_GAP = 12;
/** The rule's length, as a share of the text width. */
const FOOTNOTE_RULE_SHARE = 1 / 3;

/**
 * Every footnote, after the text, in number order and under a short rule, as
 * the HTML exporters print them. A GFM definition sits wherever its author
 * wrote it, so printed in place it ran on from the block before it.
 */
function renderFootnotesSection(ctx: ExportContext): void {
  const notes = (ctx.footnotes?.ordered() ?? []).flatMap((note) =>
    note.definition ? [note.definition] : [],
  );
  if (notes.length === 0) return;
  // The rule never ends a page: it moves with the first footnote's first line.
  ensureSpace(ctx, FOOTNOTE_RULE_GAP + PARAGRAPH_SPACING + ctx.fontSize * LINE_HEIGHT_FACTOR);
  ctx.y -= FOOTNOTE_RULE_GAP;
  ctx.page.drawLine({
    start: { x: ctx.margin, y: ctx.y },
    end: { x: ctx.margin + ctx.contentWidth * FOOTNOTE_RULE_SHARE, y: ctx.y },
    thickness: 0.5,
    color: rgb(COLOR_THEMATIC_BREAK.r, COLOR_THEMATIC_BREAK.g, COLOR_THEMATIC_BREAK.b),
  });
  ctx.y -= PARAGRAPH_SPACING;
  for (const note of notes) renderFootnoteDefinition(note, ctx);
}

function renderFootnoteDefinition(node: MarkdownFootnoteDefinition, ctx: ExportContext): void {
  // Draw the reader-facing number, matching the marker in the prose.
  const number = ctx.footnotes?.numberFor(node.identifier);
  const label = number !== undefined ? `${number}.` : `[${node.identifier}]`;
  const lineH = ctx.fontSize * LINE_HEIGHT_FACTOR;
  ensureSpace(ctx, lineH);

  drawTextLine(ctx, label, ctx.fonts.bold, {
    x: ctx.margin,
    y: ctx.y - ctx.fontSize * 0.75,
    size: ctx.fontSize * 0.75,
    color: ctx.colors.link,
  });

  renderBlocks(node.children, ctx, LIST_INDENT);
}

function renderFallbackBlock(
  node: MarkdownBlockNode,
  ctx: ExportContext,
  extraIndent: number,
): void {
  const fallback = node as unknown as {
    type: string;
    children?: (MarkdownBlockNode | MarkdownInlineNode)[];
    value?: string;
  };
  if (fallback.children?.length) {
    if (fallback.type === 'leafDirective' || fallback.type === 'definitionTerm') {
      const spans = flattenInlines(fallback.children as MarkdownInlineNode[], ctx, {
        bold: false,
        italic: false,
      });
      drawSpans(spans, ctx, ctx.contentWidth - extraIndent, ctx.margin + extraIndent);
      ctx.y -= PARAGRAPH_SPACING;
      return;
    }
    renderBlocks(fallback.children as MarkdownBlockNode[], ctx, extraIndent);
  } else if (fallback.value && typeof fallback.value === 'string') {
    const style = { fontSize: ctx.fontSize, color: ctx.colors.text };
    const spans = textSpans(ctx, fallback.value, ctx.fonts.regular, style);
    drawSpans(spans, ctx, ctx.contentWidth - extraIndent, ctx.margin + extraIndent);
    ctx.y -= PARAGRAPH_SPACING;
  }
}

// ============================================
// Color Helpers
// ============================================

/**
 * PDF pages are white, independent of the theme's screen background, and the
 * same ink appears in shaded table headers: theme inks must read on both.
 */
const TABLE_HEADER_HEX =
  '#' +
  [COLOR_TABLE_HEADER_BG.r, COLOR_TABLE_HEADER_BG.g, COLOR_TABLE_HEADER_BG.b]
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

function hexToRgb(hex: string): RgbColor | undefined {
  const h = hex.startsWith('#') ? hex.slice(1) : hex;
  if (h.length !== 6) return undefined;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return undefined;
  return { r: r / 255, g: g / 255, b: b / 255 };
}
