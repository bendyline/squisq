/**
 * PDF Import
 *
 * Parses a PDF file and converts its content into a squisq
 * MarkdownDocument (or Doc) using heuristic detection of headings,
 * lists, code blocks, tables, blockquotes, and hyperlinks.
 *
 * Uses pdfjs-dist (Mozilla pdf.js) for text extraction — a battle-tested,
 * browser-compatible PDF parser. Since PDFs encode positioned glyphs
 * rather than semantic structure, all structure detection is inherently
 * heuristic and works best on simply-formatted documents.
 *
 * @example
 * ```ts
 * import { pdfToMarkdownDoc } from '@bendyline/squisq-formats/pdf';
 *
 * const response = await fetch('document.pdf');
 * const data = await response.arrayBuffer();
 * const doc = await pdfToMarkdownDoc(data);
 * ```
 */

import type { Doc } from '@bendyline/squisq/schemas';
import { HEADER_FOOTER_FRONTMATTER_KEYS, markdownToDoc } from '@bendyline/squisq/doc';
import { stringifyMarkdown } from '@bendyline/squisq/markdown';
import type {
  MarkdownDocument,
  MarkdownBlockNode,
  MarkdownHeading,
  MarkdownParagraph,
  MarkdownBlockquote,
  MarkdownList,
  MarkdownListItem,
  MarkdownCodeBlock,
  MarkdownTable,
  MarkdownImage,
} from '@bendyline/squisq/markdown';

import type { ContentContainer } from '@bendyline/squisq/storage';
import { buildContainer } from '../shared/container.js';
import {
  isBoldFont,
  isItalicFont,
  isMonospaceFont,
  readFontNames,
  type FontNames,
  type PdfjsFontPage,
} from './fontLooks.js';
import { loadPdfjs, type PdfjsModule } from './pdfjs.js';
import { detectRunningHeaderFooter } from './runningLines.js';
import {
  SPACE,
  inlineNodes,
  withoutCommonLook,
  withoutStart,
  type StyledRun,
  type TextLook,
} from './styledText.js';
import { upngEncoder } from './upng.js';

import {
  DEFAULT_FONT_SIZE,
  IMPORT_HEADING_MIN_SIZE,
  IMPORT_HEADING_SIZE_RANGES,
  IMPORT_PARAGRAPH_GAP,
  IMPORT_BULLET_CHARS,
  IMPORT_DASH_BULLET,
  IMPORT_ORDERED_PREFIX,
  IMPORT_COLUMN_TOLERANCE,
  IMPORT_TABLE_MIN_ROWS,
} from './styles.js';

// ============================================
// Public API
// ============================================

/**
 * Options for PDF import.
 */
export interface PdfImportOptions {
  /** Cancel between pages and image operations. */
  signal?: AbortSignal;
  /** Maximum pages processed. Default: 5,000. */
  maxPages?: number;
  /** Maximum positioned text items processed. Default: 1,000,000. */
  maxTextItems?: number;
  /** Maximum cumulative decoded image pixels. Default: 100 megapixels. */
  maxImagePixels?: number;
  /**
   * Hint for the body font size used in the PDF (in points).
   * Text of at least 13pt and more than 1pt over it is considered a heading.
   * If not provided, the importer detects the most common font size.
   */
  bodyFontSize?: number;

  /** Whether to detect tables from column-aligned text. Default: true. */
  detectTables?: boolean;

  /** Whether to detect code blocks from monospace fonts. Default: true. */
  detectCodeBlocks?: boolean;

  /** Whether to detect blockquotes from indentation. Default: true. */
  detectBlockquotes?: boolean;

  /** Whether to detect URLs in text and convert to links. Default: true. */
  detectLinks?: boolean;
}

/**
 * Convert a PDF file to a MarkdownDocument.
 *
 * Structure detection is heuristic — results are best-effort.
 *
 * @param data - The raw PDF file as ArrayBuffer, Uint8Array, or Blob
 * @param options - Import options
 * @returns A MarkdownDocument representing the detected content
 */
export async function pdfToMarkdownDoc(
  data: ArrayBuffer | Uint8Array | Blob,
  options: PdfImportOptions = {},
): Promise<MarkdownDocument> {
  options.signal?.throwIfAborted();
  const bytes =
    data instanceof Blob
      ? new Uint8Array(await data.arrayBuffer())
      : data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : data;

  // Nothing here shows a picture, so pdf.js need not decode any.
  const loaded = await loadPdfDocument(bytes, options.signal, { maxImageSize: 0 });
  try {
    const running = detectRunningHeaderFooter(
      await extractTextLines(loaded, options),
      loaded.pdf.numPages,
    );
    const textLines = running.body;
    const frontmatter = runningFrontmatter(running);

    if (textLines.length === 0) {
      return { type: 'document', children: [], ...frontmatter };
    }

    const bodySize = options.bodyFontSize ?? detectBodyFontSize(textLines);
    const blocks = classifyLines(textLines, bodySize, options);

    return { type: 'document', children: blocks, ...frontmatter };
  } finally {
    await loaded.pdf.destroy?.();
  }
}

/**
 * Convert a PDF file to a squisq Doc.
 *
 * Convenience wrapper: PDF → MarkdownDocument → Doc.
 */
export async function pdfToDoc(
  data: ArrayBuffer | Uint8Array | Blob,
  options: PdfImportOptions = {},
): Promise<Doc> {
  const markdownDoc = await pdfToMarkdownDoc(data, options);
  return markdownToDoc(markdownDoc);
}

/**
 * Convert a PDF file to a ContentContainer with markdown + extracted images.
 *
 * The container will contain:
 * - The primary markdown document (index.md)
 * - Any embedded images under images/ (e.g., images/image1.png)
 *
 * Image extraction uses pdfjs-dist's operator list API and encodes the pixels
 * to PNG itself, so it works in a browser and in Node alike.
 *
 * @param data - The raw PDF file as ArrayBuffer, Uint8Array, or Blob
 * @param options - Import options
 * @returns A ContentContainer with the document and its media
 */
export async function pdfToContainer(
  data: ArrayBuffer | Uint8Array | Blob,
  options: PdfImportOptions = {},
): Promise<ContentContainer> {
  options.signal?.throwIfAborted();
  const bytes =
    data instanceof Blob
      ? new Uint8Array(await data.arrayBuffer())
      : data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : data;

  const loaded = await loadPdfDocument(bytes, options.signal);
  let textLines: TextLine[];
  let images: ExtractedImage[];
  const pageCount = loaded.pdf.numPages;
  try {
    [textLines, images] = await Promise.all([
      extractTextLines(loaded, options),
      extractImages(loaded, options),
    ]);
  } finally {
    await loaded.pdf.destroy?.();
  }
  const running = detectRunningHeaderFooter(textLines, pageCount);
  textLines = running.body;

  const bodySize = options.bodyFontSize ?? detectBodyFontSize(textLines);

  // Classify text into blocks, capturing the originating page of each block
  // (parallel array) so images can be placed on their own page rather than
  // dumped at the document end.
  const blockPages: number[] = [];
  let blocks = classifyLines(textLines, bodySize, options, blockPages);
  if (images.length > 0) {
    blocks = insertImageBlocks(blocks, blockPages, images);
  }

  const markdownDoc: MarkdownDocument = {
    type: 'document',
    children: blocks,
    ...runningFrontmatter(running),
  };

  // PDF image extraction only ever produces PNG (lossless re-encode), so every
  // entry gets image/png.
  return buildContainer(
    stringifyMarkdown(markdownDoc),
    images.map((img) => [img.path, { data: img.data, mimeType: 'image/png' }] as const),
  );
}

/** A detected running header/footer as `squisq-header` / `squisq-footer` frontmatter. */
function runningFrontmatter(running: { header?: string; footer?: string }): {
  frontmatter?: Record<string, string>;
} {
  const frontmatter: Record<string, string> = {};
  if (running.header) frontmatter[HEADER_FOOTER_FRONTMATTER_KEYS.header] = running.header;
  if (running.footer) frontmatter[HEADER_FOOTER_FRONTMATTER_KEYS.footer] = running.footer;
  return Object.keys(frontmatter).length > 0 ? { frontmatter } : {};
}

/**
 * An extracted image and the page that draws it.
 *
 * Exported for direct unit testing of `insertImageBlocks`.
 */
export interface ExtractedImage {
  path: string;
  data: ArrayBuffer;
  page: number;
}

/**
 * Extract embedded images from a PDF using pdfjs-dist operator list API.
 * Uses a runtime-independent PNG encoder.
 */
async function extractImages(
  loaded: LoadedPdf,
  options: PdfImportOptions,
): Promise<ExtractedImage[]> {
  const { pdfjsLib, pdf } = loaded;

  const OPS_paintImageXObject = pdfjsLib.OPS?.paintImageXObject ?? 85;
  const OPS_paintInlineImageXObject = pdfjsLib.OPS?.paintInlineImageXObject ?? 86;

  const images: ExtractedImage[] = [];
  /** Images pdf.js shares between pages, by the id it gives them: one file each. */
  const shared = new Map<string, ExtractedImage>();
  let counter = 0;
  let totalPixels = 0;
  const maxPages = safetyLimit('maxPages', options.maxPages ?? 5_000);
  const maxImagePixels = safetyLimit('maxImagePixels', options.maxImagePixels ?? 100_000_000);
  if (pdf.numPages > maxPages)
    throw new RangeError(`PDF exceeds the ${maxPages}-page safety limit`);

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    options.signal?.throwIfAborted();
    const page = (await pdf.getPage(pageNum)) as PdfjsPageFull;
    if (!page.getOperatorList) continue;

    const opList = await page.getOperatorList();
    const seen = new Set<string>();

    for (let i = 0; i < opList.fnArray.length; i++) {
      const operation = opList.fnArray[i];
      if (operation !== OPS_paintImageXObject && operation !== OPS_paintInlineImageXObject)
        continue;

      const operand = opList.argsArray[i]?.[0];
      let imgData: PdfjsImageData | null = null;
      if (operation === OPS_paintImageXObject) {
        if (!operand || typeof operand !== 'string' || seen.has(operand)) continue;
        seen.add(operand);
        const repeated = shared.get(operand);
        if (repeated) {
          images.push({ ...repeated, page: pageNum - 1 });
          continue;
        }
        try {
          // Asking the wrong store waits forever: pdf.js answers only from the
          // one that holds the image.
          const store = isSharedImageId(operand) ? page.commonObjs : page.objs;
          imgData = await getPdfImageObject(store, operand, options.signal);
        } catch {
          options.signal?.throwIfAborted();
          continue;
        }
      } else if (operand && typeof operand === 'object') {
        imgData = operand as PdfjsImageData;
      }

      try {
        if (!imgData?.data || !imgData.width || !imgData.height) continue;
        totalPixels += imgData.width * imgData.height;
        if (totalPixels > maxImagePixels) {
          throw new RangeError(
            `PDF decoded images exceed the ${maxImagePixels}-pixel safety limit`,
          );
        }

        const pngData = imageDataToPng(imgData);
        if (!pngData) continue;

        counter++;
        const image: ExtractedImage = {
          path: `images/image${counter}.png`,
          data: pngData,
          page: pageNum - 1,
        };
        images.push(image);
        if (typeof operand === 'string' && isSharedImageId(operand)) shared.set(operand, image);
      } catch (error) {
        if (error instanceof RangeError) throw error;
        // Skip images that fail to extract
      }
    }
  }

  return images;
}

/** Minimal pdfjs image data shape. */
interface PdfjsImageData {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  kind?: number;
}

interface PdfjsObjects {
  get(name: string, callback?: (value: unknown) => void): unknown;
  has?(name: string): boolean;
}

/** Extended PdfjsPage with operator list and objs access. */
interface PdfjsPageFull extends PdfjsPage {
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  objs?: PdfjsObjects;
  /** What the pages of the document share: fonts, and images drawn on several pages. */
  commonObjs?: PdfjsObjects;
}

/** pdf.js marks what it keeps in `commonObjs` with this prefix. */
function isSharedImageId(id: string): boolean {
  return id.startsWith('g_');
}

function getPdfImageObject(
  objects: PdfjsObjects | undefined,
  name: string,
  signal?: AbortSignal,
): Promise<PdfjsImageData | null> {
  if (!objects) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value: unknown): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve(value as PdfjsImageData | null);
    };
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      reject(signal?.reason ?? new DOMException('PDF image extraction cancelled', 'AbortError'));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const immediate = objects.get(name, finish);
      if (immediate !== undefined && immediate !== null) finish(immediate);
    } catch (error) {
      signal?.removeEventListener('abort', onAbort);
      reject(error);
    }
  });
}

/** Encode pdfjs image data to PNG without DOM or native-canvas dependencies. */
function imageDataToPng(img: PdfjsImageData): ArrayBuffer | null {
  try {
    // pdfjs kind=1 is one bit per pixel, kind=2 is RGB, kind=3 is RGBA
    let rgba: Uint8ClampedArray;
    if (img.kind === 1) {
      // Black and white: 1 is white, and each row fills whole bytes.
      const rowBytes = (img.width + 7) >> 3;
      rgba = new Uint8ClampedArray(img.width * img.height * 4).fill(255);
      for (let y = 0, k = 0; y < img.height; y++) {
        for (let x = 0; x < img.width; x++, k += 4) {
          const byte = img.data[y * rowBytes + (x >> 3)] ?? 255;
          if (((byte >> (7 - (x & 7))) & 1) === 0) rgba.fill(0, k, k + 3);
        }
      }
    } else if (img.kind === 3 || img.data.length === img.width * img.height * 4) {
      // RGBA — use directly
      rgba = new Uint8ClampedArray(img.data);
    } else if (img.kind === 2 || img.data.length === img.width * img.height * 3) {
      // RGB — expand to RGBA
      rgba = new Uint8ClampedArray(img.width * img.height * 4);
      for (let j = 0, k = 0; j < img.data.length; j += 3, k += 4) {
        rgba[k] = img.data[j];
        rgba[k + 1] = img.data[j + 1];
        rgba[k + 2] = img.data[j + 2];
        rgba[k + 3] = 255;
      }
    } else if (img.data.length === img.width * img.height) {
      // Grayscale, a byte per pixel — expand to RGBA
      rgba = new Uint8ClampedArray(img.width * img.height * 4);
      for (let j = 0, k = 0; j < img.data.length; j++, k += 4) {
        rgba[k] = img.data[j];
        rgba[k + 1] = img.data[j];
        rgba[k + 2] = img.data[j];
        rgba[k + 3] = 255;
      }
    } else {
      return null;
    }

    const owned = new Uint8Array(rgba.byteLength);
    owned.set(rgba);
    if (!upngEncoder) return null;
    return upngEncoder.encode([owned.buffer], img.width, img.height, 0);
  } catch {
    return null;
  }
}

/** Wrap an extracted image as a paragraph containing an image node. */
function imageParagraph(img: ExtractedImage): MarkdownParagraph {
  const imgNode: MarkdownImage = {
    type: 'image',
    url: img.path,
    alt: `Image ${img.path.replace('images/image', '').replace('.png', '')}`,
  };
  return { type: 'paragraph', children: [imgNode] };
}

/**
 * Insert image reference blocks among the text blocks, page by page.
 *
 * Each image is placed immediately after the LAST content block that
 * originated from the same page (per the parallel `blockPages` array).
 * Images on a page that produced no text blocks (e.g. an image-only page)
 * fall back to the last block of the nearest preceding page that did; if no
 * such page exists, they are appended at the document end.
 *
 * Placement is intentionally page-level only: images on one page keep their
 * extraction order (roughly the paint-operator order). Their real order down
 * the page would need CTM tracking during the paint operator.
 *
 * @param blocks - The classified content blocks, in document order.
 * @param blockPages - Parallel array: `blockPages[i]` is the 0-based page that
 *   `blocks[i]` came from. Must be the same length as `blocks`.
 * @param images - Extracted images with a reliable `page` field.
 */
export function insertImageBlocks(
  blocks: MarkdownBlockNode[],
  blockPages: number[],
  images: ExtractedImage[],
): MarkdownBlockNode[] {
  if (images.length === 0) return blocks;

  // No text blocks at all → every image simply appends in order.
  if (blocks.length === 0) {
    return images.map(imageParagraph);
  }

  // Map each page → index of its LAST block, and remember which pages have
  // blocks (sorted ascending) for the image-only-page fallback lookup.
  const lastBlockIndexByPage = new Map<number, number>();
  for (let i = 0; i < blocks.length; i++) {
    lastBlockIndexByPage.set(blockPages[i], i);
  }
  const pagesWithBlocks = [...lastBlockIndexByPage.keys()].sort((a, b) => a - b);

  const lastIndex = blocks.length - 1;

  /** Resolve the block index after which an image on `page` should be inserted. */
  const anchorFor = (page: number): number => {
    const direct = lastBlockIndexByPage.get(page);
    if (direct !== undefined) return direct;
    // Image-only page: fall back to the nearest preceding page with blocks.
    let anchor = -1;
    for (const p of pagesWithBlocks) {
      if (p < page) anchor = lastBlockIndexByPage.get(p)!;
      else break;
    }
    // No preceding page with blocks → append at the document end.
    return anchor === -1 ? lastIndex : anchor;
  };

  // Group image paragraphs by the block index they should follow, preserving
  // image order within each group.
  const insertAfter = new Map<number, MarkdownParagraph[]>();
  for (const img of images) {
    const anchor = anchorFor(img.page);
    const group = insertAfter.get(anchor);
    if (group) group.push(imageParagraph(img));
    else insertAfter.set(anchor, [imageParagraph(img)]);
  }

  const result: MarkdownBlockNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    result.push(blocks[i]);
    const imgs = insertAfter.get(i);
    if (imgs) result.push(...imgs);
  }
  return result;
}

// ============================================
// Internal Types
// ============================================

/** A single text item extracted from pdfjs. */
interface TextItem extends TextLook {
  str: string;
  /** From the left and bottom edges of the page. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A logical line: text items at roughly the same y-coordinate. */
interface TextLine {
  items: TextItem[];
  y: number;
  /** The page this line is on (0-based). */
  page: number;
  /** The predominant font size on this line. */
  fontSize: number;
  /** Whether the line is mostly set in a monospace font. */
  mono: boolean;
  /** The minimum x position (left edge). */
  minX: number;
  /** Full concatenated text. */
  text: string;
  /** The page's size in points, when the reader reports it. */
  pageWidth?: number;
  pageHeight?: number;
}

/**
 * PDF.js omits whitespace-only text items from many PDFs, including Squisq's
 * own exports. Recover a word separator from the horizontal gap without
 * inventing spaces at punctuation or an inline-style boundary inside a word.
 */
function hasInterItemSpace(previous: TextItem | undefined, current: TextItem): boolean {
  if (!previous) return false;
  if (/\s$/.test(previous.str) || /^\s/.test(current.str)) return false;

  const gap = current.x - (previous.x + previous.width);
  const referenceHeight = Math.min(previous.height, current.height);
  return gap > Math.max(0.5, referenceHeight * 0.08);
}

function joinTextItems(items: TextItem[]): string {
  let text = '';
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!;
    if (hasInterItemSpace(items[index - 1], item)) text += ' ';
    text += item.str;
  }
  return text;
}

// ============================================
// PDF Text Extraction (pdfjs-dist)
// ============================================

export { configurePdfWorker } from './pdfjs.js';

interface PdfjsDocument {
  numPages: number;
  getPage(pageNum: number): Promise<PdfjsPage>;
  destroy?(): Promise<void>;
}

interface LoadedPdf {
  pdfjsLib: PdfjsModule;
  pdf: PdfjsDocument;
}

interface PdfjsPage extends PdfjsFontPage {
  /** The page's box, `[x1, y1, x2, y2]` in points. */
  view?: number[];
  getTextContent(): Promise<{
    items: Array<{
      str: string;
      transform: number[];
      height: number;
      width?: number;
      fontName?: string;
    }>;
    styles?: Record<string, { fontFamily?: string }>;
  }>;
}

async function loadPdfDocument(
  data: Uint8Array,
  signal?: AbortSignal,
  params: Record<string, unknown> = {},
): Promise<LoadedPdf> {
  signal?.throwIfAborted();
  const pdfjsLib = await loadPdfjs();

  const loadingTask = pdfjsLib.getDocument({
    // A copy: pdf.js TRANSFERS the typed array it is given to its worker,
    // which detaches the buffer underneath it. Handing it the caller's own
    // bytes emptied them -- a host that saved the original PDF after
    // converting it wrote nothing.
    data: data.slice(),
    isEvalSupported: false,
    // Left to itself in a browser, pdf.js hands images over as bitmaps with no
    // pixel data, which is what the PNG encoder reads.
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    useSystemFonts: true,
    ...params,
  });

  const pdf = (await loadingTask.promise) as PdfjsDocument;
  signal?.throwIfAborted();
  return { pdfjsLib, pdf };
}

async function extractTextLines(
  { pdf, pdfjsLib }: LoadedPdf,
  options: PdfImportOptions,
): Promise<TextLine[]> {
  const allLines: TextLine[] = [];
  const maxPages = safetyLimit('maxPages', options.maxPages ?? 5_000);
  const maxTextItems = safetyLimit('maxTextItems', options.maxTextItems ?? 1_000_000);
  const fontNames: FontNames = new Map();
  let textItemCount = 0;
  if (pdf.numPages > maxPages)
    throw new RangeError(`PDF exceeds the ${maxPages}-page safety limit`);

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    options.signal?.throwIfAborted();
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const [left = 0, bottom = 0, right, top] = page.view ?? [];
    const pageSize =
      right !== undefined && top !== undefined
        ? { pageWidth: Math.abs(right - left), pageHeight: Math.abs(top - bottom) }
        : {};

    // pdf.js gives each font an id of its own, and a generic family.
    const styleMap = content.styles || {};
    const fontIds = content.items.map((item) => item.fontName ?? '');
    await readFontNames(page, fontIds, fontNames, pdfjsLib.OPS?.setFont ?? 37);

    const items: TextItem[] = [];
    for (const item of content.items) {
      if (++textItemCount > maxTextItems) {
        throw new RangeError(`PDF exceeds the ${maxTextItems}-text-item safety limit`);
      }
      if (!item.str || item.str.trim().length === 0) continue;
      const transform = item.transform || [1, 0, 0, 1, 0, 0];
      const x = transform[4] - left;
      const y = transform[5] - bottom;
      const height = Math.abs(transform[3]) || item.height || 12;
      const width = item.width || 0;
      const fontId = item.fontName || '';
      const fontName = fontNames.get(fontId) ?? '';
      const family = styleMap[fontId]?.fontFamily ?? '';
      items.push({
        str: item.str,
        x,
        y,
        width,
        height,
        bold: isBoldFont(fontName),
        italic: isItalicFont(fontName),
        mono: /monospace/i.test(family) || isMonospaceFont(fontName),
      });
    }

    // Group into lines (items within 2pt of same y are same line). Keys are half
    // points, so only the seven nearest can match: walking every line for every
    // item is quadratic on a crafted page. Of several, the line begun first wins.
    const lineMap = new Map<number, TextItem[]>();
    const begun = new Map<number, number>();
    for (const item of items) {
      const roundedY = Math.round(item.y * 2) / 2;
      let foundKey: number | undefined;
      for (let step = -3; step <= 3; step++) {
        const key = roundedY + step / 2;
        const order = begun.get(key);
        if (order === undefined) continue;
        if (foundKey === undefined || order < begun.get(foundKey)!) foundKey = key;
      }
      if (foundKey !== undefined) {
        lineMap.get(foundKey)!.push(item);
      } else {
        begun.set(roundedY, begun.size);
        lineMap.set(roundedY, [item]);
      }
    }

    // Sort lines top-to-bottom (highest y first), items left-to-right
    const sortedKeys = [...lineMap.keys()].sort((a, b) => b - a);
    for (const key of sortedKeys) {
      const lineItems = lineMap.get(key)!.sort((a, b) => a.x - b.x);

      const fontSizes = lineItems.map((i) => i.height);
      const fontSize = mode(fontSizes) || 12;
      const minX = lineItems[0]!.x;
      const text = joinTextItems(lineItems);

      allLines.push({
        items: lineItems,
        y: key,
        page: pageNum - 1,
        fontSize,
        mono: mode(lineItems.map((i) => i.mono)) ?? false,
        minX,
        text,
        ...pageSize,
      });
    }
  }

  return allLines;
}

function safetyLimit(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
  return value;
}

// ============================================
// Font Size Detection
// ============================================

function detectBodyFontSize(lines: TextLine[]): number {
  const sizes = lines.map((l) => Math.round(l.fontSize * 2) / 2);
  return mode(sizes) || DEFAULT_FONT_SIZE;
}

function mode<T>(arr: T[]): T | undefined {
  const freq = new Map<T, number>();
  for (const v of arr) freq.set(v, (freq.get(v) || 0) + 1);
  let maxCount = 0;
  let maxVal: T | undefined;
  for (const [v, c] of freq) {
    if (c > maxCount) {
      maxCount = c;
      maxVal = v;
    }
  }
  return maxVal;
}

// ============================================
// Line Classification → MarkdownBlockNode[]
// ============================================

function classifyLines(
  lines: TextLine[],
  bodySize: number,
  options: PdfImportOptions,
  /**
   * Optional out-parameter: when provided, receives one entry per produced
   * block giving the 0-based page that block originated from. Kept parallel
   * to the returned block array so image placement can be page-aware without
   * mutating the (strictly-typed) block nodes themselves.
   */
  blockPages?: number[],
): MarkdownBlockNode[] {
  const blocks: MarkdownBlockNode[] = [];
  /** Push a block and record its originating page in the parallel array. */
  const pushBlock = (block: MarkdownBlockNode, page: number): void => {
    blocks.push(block);
    if (blockPages) blockPages.push(page);
  };
  const links = options.detectLinks !== false;
  const detectTables = options.detectTables !== false;
  const detectCodeBlocks = options.detectCodeBlocks !== false;
  const detectBlockquotes = options.detectBlockquotes !== false;

  // Determine typical left margin (most common minX)
  const leftMargins = lines.map((l) => Math.round(l.minX));
  const typicalLeftMargin = mode(leftMargins) || 72;
  const usual = usualLook(lines, bodySize);
  /** Indented body text. */
  const isQuoteLine = (line: TextLine): boolean =>
    line.minX > typicalLeftMargin + 20 && !line.mono && line.fontSize <= bodySize + 1;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // --- Heading detection ---
    if (line.fontSize >= IMPORT_HEADING_MIN_SIZE && line.fontSize > bodySize + 1) {
      const depth = sizeToHeadingDepth(line.fontSize);
      pushBlock(
        {
          type: 'heading',
          depth,
          children: inlineNodes(
            withoutCommonLook(styledRuns(line.items, usual), ['bold', 'italic']),
            { links },
          ),
        } as MarkdownHeading,
        line.page,
      );
      i++;
      continue;
    }

    // --- Code block detection (monospace font runs) ---
    if (detectCodeBlocks && line.mono) {
      const codeLines: string[] = [];
      while (i < lines.length && lines[i].mono) {
        codeLines.push(lines[i].text);
        i++;
      }
      pushBlock(
        {
          type: 'code',
          value: codeLines.join('\n'),
        } as MarkdownCodeBlock,
        line.page,
      );
      continue;
    }

    // --- Table detection (column-aligned consecutive lines) ---
    if (detectTables && i + 1 < lines.length) {
      const table = tryDetectTable(lines, i, usual);
      if (table) {
        pushBlock(table, line.page);
        i += table.children.length;
        continue;
      }
    }

    // --- List detection ---
    const listItem = listItemAt(lines, i);
    if (listItem) {
      const listResult = consumeList(lines, i, listItem, usual, links);
      pushBlock(listResult.list, line.page);
      i = listResult.nextIndex;
      continue;
    }

    // --- Blockquote detection (indented text) ---
    if (detectBlockquotes && isQuoteLine(line)) {
      const quoteLines: TextLine[] = [];
      while (i < lines.length && isQuoteLine(lines[i])) {
        quoteLines.push(lines[i]);
        i++;
      }
      // A quote set in italics as a whole emphasizes nothing.
      const italic = withoutCommonLook(
        quoteLines.flatMap((ql) => styledRuns(ql.items, usual)),
        ['italic'],
      ).every((run) => !run.italic);
      const quoteBlocks: MarkdownBlockNode[] = quoteLines.map((ql) => ({
        type: 'paragraph',
        children: inlineNodes(styledRuns(ql.items, { ...usual, italic: usual.italic || italic }), {
          links,
        }),
      }));
      pushBlock(
        {
          type: 'blockquote',
          children: quoteBlocks,
        } as MarkdownBlockquote,
        line.page,
      );
      continue;
    }

    // --- Regular paragraph ---
    // Merge consecutive body-sized lines on the same page with small y-gaps
    const paraLines: TextLine[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i];
      // Same page, same-ish font size, close y (within line-height gap), not bullet/heading
      if (
        next.page === line.page &&
        Math.abs(next.fontSize - bodySize) <= 1 &&
        !next.mono &&
        next.minX <= typicalLeftMargin + 15 &&
        !listItemAt(lines, i, true)
      ) {
        // Check y-gap: lines are sorted top-to-bottom so y decreases
        const yGap = paraLines[paraLines.length - 1].y - next.y;
        const lineHeight = bodySize * 1.6;
        if (yGap > 0 && yGap < lineHeight + IMPORT_PARAGRAPH_GAP) {
          paraLines.push(next);
          i++;
        } else {
          break;
        }
      } else {
        break;
      }
    }

    const runs = paraLines.flatMap((next, j) => [
      ...(j > 0 ? [SPACE] : []),
      ...styledRuns(next.items, usual),
    ]);
    pushBlock({ type: 'paragraph', children: inlineNodes(runs, { links }) }, line.page);
  }

  return blocks;
}

// ============================================
// Heading Depth Mapping
// ============================================

function sizeToHeadingDepth(fontSize: number): 1 | 2 | 3 | 4 | 5 | 6 {
  for (const range of IMPORT_HEADING_SIZE_RANGES) {
    if (fontSize >= range.min) return range.depth as 1 | 2 | 3 | 4 | 5 | 6;
  }
  return 6;
}

// ============================================
// Bold, Italic and Code
// ============================================

/** The look most of the text has, which marks nothing. */
type UsualLook = Pick<TextLook, 'bold' | 'italic'>;

/** More of the body text than this in bold (or italics) is simply how it is set. */
const USUAL_SHARE = 0.8;

function usualLook(lines: TextLine[], bodySize: number): UsualLook {
  const body = lines
    .filter((line) => !line.mono && Math.abs(line.fontSize - bodySize) <= 1)
    .flatMap((line) => line.items);
  const lengthOf = (items: TextItem[]) => items.reduce((sum, { str }) => sum + str.length, 0);
  const most = (look: 'bold' | 'italic') =>
    lengthOf(body.filter((item) => item[look])) > lengthOf(body) * USUAL_SHARE;
  return { bold: most('bold'), italic: most('italic') };
}

/** The text of `items` as {@link joinTextItems} joins it, with the look of each part. */
function styledRuns(items: TextItem[], usual: UsualLook): StyledRun[] {
  return items.flatMap((item, index) => [
    ...(hasInterItemSpace(items[index - 1], item) ? [SPACE] : []),
    {
      text: item.str,
      bold: item.bold && !usual.bold,
      italic: item.italic && !usual.italic,
      mono: item.mono,
    },
  ]);
}

// ============================================
// List Detection
// ============================================

/** A line read as a list item. */
interface ListItemReading {
  kind: 'bullet' | 'dash' | 'number' | 'letter';
  /** What the markers of one list have in common. */
  style: string;
  /** The item's place in its list; absent for a bullet or a dash. */
  number?: number;
  /** The item's text, without its marker. */
  text: string;
}

/** The value of a Roman numeral made of i, v and x. */
function romanNumber(numeral: string): number {
  const values = Array.from(numeral.toLowerCase(), (ch) => ({ i: 1, v: 5, x: 10 })[ch] ?? 0);
  return values.reduce((sum, value, i) => sum + (value < (values[i + 1] ?? 0) ? -value : value), 0);
}

/**
 * The ways to read a line as a list item. Several when its letter is also a
 * numeral ("i."), none when it starts like ordinary text.
 */
function listItemReadings(line: string): ListItemReading[] {
  const trimmed = line.trimStart();
  const mark = trimmed[0] ?? '';
  const isBullet = IMPORT_BULLET_CHARS.has(mark);
  if (isBullet || IMPORT_DASH_BULLET.test(trimmed)) {
    const text = trimmed.slice(1).trimStart();
    return [{ kind: isBullet ? 'bullet' : 'dash', style: mark, text }];
  }
  const match = IMPORT_ORDERED_PREFIX.exec(trimmed);
  if (!match) return [];
  const [prefix, digits, letter, roman, delimiter] = match;
  const text = trimmed.slice(prefix.length);
  if (digits) return [{ kind: 'number', style: `1${delimiter}`, number: Number(digits), text }];
  const word = letter ?? roman ?? '';
  const upper = word === word.toUpperCase();
  const readings: ListItemReading[] = [];
  if (letter) {
    const number = letter.toLowerCase().charCodeAt(0) - 96;
    readings.push({ kind: 'letter', style: `${upper ? 'A' : 'a'}${delimiter}`, number, text });
  }
  if (/^[ivx]+$/i.test(word)) {
    const number = romanNumber(word);
    readings.push({ kind: 'letter', style: `${upper ? 'I' : 'i'}${delimiter}`, number, text });
  }
  return readings;
}

/** How many lines away the next item of a list may be: its items can wrap. */
const LIST_REACH = 12;

/** The nearest item with `item`'s kind of marker at the same indent, up or down the lines. */
function nearestItem(
  lines: TextLine[],
  index: number,
  item: ListItemReading,
  step: 1 | -1,
): { index: number; item: ListItemReading } | null {
  const { minX, fontSize } = lines[index]!;
  for (let distance = 1; distance <= LIST_REACH; distance++) {
    const at = index + distance * step;
    const line = lines[at];
    if (!line) return null;
    if (Math.abs(line.minX - minX) > IMPORT_COLUMN_TOLERANCE) continue;
    if (Math.abs(line.fontSize - fontSize) > 1) continue;
    const found = listItemReadings(line.text).find((reading) => reading.style === item.style);
    if (found) return { index: at, item: found };
  }
  return null;
}

/** Whether the lines around it show `item` to be one of a list. */
function isInList(lines: TextLine[], index: number, item: ListItemReading): boolean {
  const previous = nearestItem(lines, index, item, -1);
  const next = nearestItem(lines, index, item, 1);
  if (item.number === undefined) return previous !== null || next !== null;
  const followsPrevious = previous?.item.number === item.number - 1;
  const precedesNext = next?.item.number === item.number + 1;
  if (item.kind === 'number') return followsPrevious || precedesNext;
  // Initials start lines too ("J. Smith", "K. Jones"): letters count from the first.
  return item.number === 1
    ? precedesNext
    : previous !== null && followsPrevious && isInList(lines, previous.index, previous.item);
}

/**
 * The list item that `lines[index]` starts, or null when it is text. The
 * marker is left out of the item, so taking a word of the text for one loses
 * it: a mark that prose can also start a line with (a dash, "C.", "12.") needs
 * the lines around it to agree. `interrupts` is for a line that would run on
 * from the paragraph above if it is not an item.
 */
function listItemAt(lines: TextLine[], index: number, interrupts = false): ListItemReading | null {
  const readings = listItemReadings(lines[index]!.text);
  const [first] = readings;
  if (!first || first.kind === 'bullet') return first ?? null;
  const listed = readings.find((reading) => isInList(lines, index, reading));
  if (listed) return listed;
  const startsList =
    first.kind === 'number'
      ? !interrupts || first.number === 1
      : !interrupts && (first.style === '-' || first.style === '*');
  return startsList ? first : null;
}

interface ListResult {
  list: MarkdownList;
  nextIndex: number;
}

function consumeList(
  lines: TextLine[],
  startIdx: number,
  first: ListItemReading,
  usual: UsualLook,
  links: boolean,
): ListResult {
  const items: MarkdownListItem[] = [];
  let i = startIdx;

  let item: ListItemReading | null = first;
  while (item) {
    // The item's text is the end of its line, after the marker.
    const { items: textItems, text } = lines[i]!;
    const runs = withoutStart(styledRuns(textItems, usual), text.length - item.text.length);
    const para: MarkdownParagraph = { type: 'paragraph', children: inlineNodes(runs, { links }) };
    items.push({ type: 'listItem', children: [para] });
    i++;
    const next: ListItemReading | null = i < lines.length ? listItemAt(lines, i) : null;
    const continues: boolean =
      item.number === undefined
        ? next?.number === undefined
        : next?.style === item.style && next.number === item.number + 1;
    item = continues ? next : null;
  }

  return {
    list: {
      type: 'list',
      ordered: first.number !== undefined,
      ...(first.number !== undefined && first.number !== 1 ? { start: first.number } : {}),
      children: items,
    },
    nextIndex: i,
  };
}

// ============================================
// Table Detection
// ============================================

/** One line's text in one column. */
interface CellReading {
  left: number;
  right: number;
  items: TextItem[];
}

/** Where the cells of a column meet, for each way it can be aligned. */
const CELL_EDGES = {
  left: (cell: CellReading) => cell.left,
  right: (cell: CellReading) => cell.right,
  center: (cell: CellReading) => (cell.left + cell.right) / 2,
};
type ColumnAlign = keyof typeof CELL_EDGES;

/** A line as table cells: items that start close together share one. */
function lineCells(line: TextLine): CellReading[] {
  const columns: TextItem[][] = [];
  for (const item of line.items) {
    const column = columns[columns.length - 1];
    if (column && Math.round(item.x) - Math.round(column[0]!.x) < IMPORT_COLUMN_TOLERANCE) {
      column.push(item);
    } else {
      columns.push([item]);
    }
  }
  return columns.map((items) => ({
    left: items[0]!.x,
    right: Math.max(...items.map((item) => item.x + item.width)),
    items,
  }));
}

/**
 * The table that starts at line `start`: consecutive lines with the same
 * number of cells, each lined up with the first line's at one edge or in the
 * middle. A column lines up at its left edge unless wide gaps set its cells
 * apart from both neighbors: two lines of prose whose font changes at about
 * the same place have edges that meet there too.
 */
function tryDetectTable(lines: TextLine[], start: number, usual: UsualLook): MarkdownTable | null {
  const first = lineCells(lines[start]!);
  if (first.length < 2) return null;

  const fits = (row: CellReading[], column: number, align: ColumnAlign): boolean => {
    const cell = row[column]!;
    const gapBefore = cell.left - (row[column - 1]?.right ?? -Infinity);
    const gapAfter = (row[column + 1]?.left ?? Infinity) - cell.right;
    if (align !== 'left' && Math.min(gapBefore, gapAfter) <= IMPORT_COLUMN_TOLERANCE) return false;
    const edge = CELL_EDGES[align];
    return Math.abs(edge(cell) - edge(first[column]!)) <= IMPORT_COLUMN_TOLERANCE;
  };

  const rows = [first];
  let aligns = first.map((_cell, column) =>
    (['left', 'right', 'center'] as const).filter((align) => fits(first, column, align)),
  );
  for (let i = start + 1; i < lines.length; i++) {
    const row = lineCells(lines[i]!);
    if (row.length !== first.length) break;
    const left = aligns.map((options, column) =>
      options.filter((align) => fits(row, column, align)),
    );
    if (left.some((options) => options.length === 0)) break;
    aligns = left;
    rows.push(row);
  }
  if (rows.length < IMPORT_TABLE_MIN_ROWS) return null;

  // A header row is bold as it is.
  const header = rows[0]!.flatMap((cell) => styledRuns(cell.items, usual));
  const boldHeader = withoutCommonLook(header, ['bold']).every((run) => !run.bold);
  return {
    type: 'table',
    align: aligns.map(([align]) => (align === 'left' ? null : align!)),
    children: rows.map((row, index) => ({
      type: 'tableRow',
      children: row.map(({ items }) => ({
        type: 'tableCell',
        isHeader: index === 0,
        children: inlineNodes(
          styledRuns(items, { ...usual, bold: usual.bold || (index === 0 && boldHeader) }),
          { links: false },
        ),
      })),
    })),
  };
}
