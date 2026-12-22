/** Types for reading every piece of text a document holds. */

import type { ZipSafetyLimits } from '../shared/zipSafety.js';

/** The document families {@link extractDocumentText} reads. */
export type DocumentTextFormat = 'docx' | 'xlsx' | 'pptx' | 'pdf';

/** Every {@link DocumentTextKind}, in the order a part's pieces are returned. */
export const DOCUMENT_TEXT_KINDS = [
  'text',
  'deleted',
  'formula',
  'script',
  'link',
  'detail',
] as const;

/**
 * What a piece of text is.
 *
 * - `text` — words in the document, whatever their formatting: hidden, white
 *   and off-page text included.
 * - `deleted` — paragraphs as they read before their tracked changes, and
 *   lines that only an earlier saved version inside a PDF has.
 * - `formula` — cell formulas, defined names, and Word field instructions.
 * - `script` — JavaScript in a PDF. Macros of Office are not read.
 * - `link` — addresses outside the file that a part points at.
 * - `detail` — text kept beside the content: alternative text, names,
 *   document variables, connection strings, comments in the markup, and any
 *   other long attribute value.
 */
export type DocumentTextKind = (typeof DOCUMENT_TEXT_KINDS)[number];

export interface DocumentTextPiece {
  /**
   * Where the text is, in words for a person: `Slide 3`, `Comments`,
   * `Sheet "Costs" (hidden)`, `Page 2 (outside the page)`. The part's path
   * when it has no better name.
   * Holds names taken from the document, so treat it as untrusted text.
   */
  source: string;
  kind: DocumentTextKind;
  /**
   * Path of the part inside the file, such as `word/comments.xml`. A part of
   * an embedded file reads `ppt/embeddings/Sheet1.xlsx!/xl/workbook.xml`. A
   * PDF has no such paths, so its parts read `pages/2` or `bookmarks`.
   */
  part: string;
  /** Plain text, one line per paragraph or row. Never blank. */
  text: string;
}

/**
 * Why a part was not read, or not read to its end.
 *
 * - `picture` — an image, or a PDF page that shows images. Words in them need
 *   text recognition.
 * - `macros` — a VBA project.
 * - `binary` — any other content that is not text: fonts, sound, OLE objects.
 * - `malformed` — content that cannot be parsed, that a parser may read
 *   differently from other programs, or whose letters cannot be told.
 * - `unsupported` — a kind of form this module does not know, or an embedded
 *   file with a password.
 * - `limit` — a size, depth or nesting limit was reached.
 */
export type UnreadReason = 'picture' | 'macros' | 'binary' | 'malformed' | 'unsupported' | 'limit';

export interface UnreadPart {
  /** As {@link DocumentTextPiece.source}. */
  source: string;
  /** As {@link DocumentTextPiece.part}. Empty when it is about the archive itself. */
  part: string;
  reason: UnreadReason;
}

export interface DocumentText {
  format: DocumentTextFormat;
  /** Every piece found, the main part first, then slides, sheets or pages in order. */
  pieces: DocumentTextPiece[];
  /**
   * Every part that was not read in full. A part in neither list was read and
   * has no text of its own: a workbook's strings, for one, appear in its sheets.
   */
  unread: UnreadPart[];
}

export interface DocumentTextOptions extends ZipSafetyLimits {
  /**
   * Most characters to return across all pieces. Default: 64 Mi. What does not
   * fit is listed in `unread` with the reason `limit`.
   */
  maxTextLength?: number;
  /**
   * Largest part to unpack, in bytes. Default: 64 MiB. A larger one is listed
   * in `unread`, and the others are still read. Parsing markup takes many times
   * its size in memory, so lower this for files from strangers. In a PDF it
   * applies to attached files only: pdf.js unpacks the rest without a limit, so
   * give a PDF from a stranger a process with a limit of its own.
   */
  maxPartBytes?: number;
  /** Most pages of a PDF to read. Default: 10,000. The others are listed in `unread`. */
  maxPages?: number;
  /**
   * Folder with the character maps of pdf.js, `pdfjs-dist/cmaps/`, ending in a
   * slash: a URL, or in Node a path. Some Chinese, Japanese and Korean PDFs
   * cannot be read without them, and are listed as `malformed`. Node finds an
   * installed `pdfjs-dist` by itself, so only browsers and bundles need this.
   */
  cMapUrl?: string;
}
