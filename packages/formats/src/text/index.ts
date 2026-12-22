/**
 * @bendyline/squisq-formats Text Module
 *
 * Every piece of text a document holds, for search, indexing and inspection.
 *
 * The importers answer "what does a reader see?" and return Markdown. This
 * module answers "what does this file contain?" and returns plain text, with
 * the place each piece came from: hidden and white text, comments, tracked
 * deletions, field instructions, formulas, link addresses, document
 * properties, custom data and embedded files included. In a PDF also text
 * outside the page, notes, form fields, scripts and earlier saved versions.
 *
 * @example
 * ```ts
 * import { extractDocumentText } from '@bendyline/squisq-formats/text';
 *
 * const { format, pieces, unread } = await extractDocumentText(bytes);
 * pieces[0]; // { source: 'Document', kind: 'text', part: 'word/document.xml', text: '…' }
 * unread; // [{ source: 'word/media/image1.png', part: 'word/media/image1.png', reason: 'picture' }]
 * ```
 */

export {
  DEFAULT_MAX_PAGES,
  DEFAULT_MAX_PART_BYTES,
  DEFAULT_MAX_TEXT_LENGTH,
  extractDocumentText,
} from './documentText.js';
// What it throws, so that callers need no other entry point to tell them apart.
export { ConversionError } from '../registry/errors.js';
export { ZipSafetyError } from '../shared/zipSafety.js';
export { DOCUMENT_TEXT_KINDS } from './types.js';
export type {
  DocumentText,
  DocumentTextFormat,
  DocumentTextKind,
  DocumentTextOptions,
  DocumentTextPiece,
  UnreadPart,
  UnreadReason,
} from './types.js';
