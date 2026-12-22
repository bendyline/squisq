/**
 * @bendyline/squisq-formats
 *
 * Format converters for squisq documents. Converts between squisq's
 * MarkdownDocument / Doc and various file formats via Office Open XML.
 *
 * Supported formats:
 * - **DOCX** — Microsoft Word (import + export) ✅
 * - **PDF**  — Portable Document Format (import + export) ✅
 * - **PPTX** — Microsoft PowerPoint (import + export ✅; import extracts slide-level embedded images)
 * - **XLSX** — Microsoft Excel (import ✅, export ✅ tables-only)
 * - **CSV**  — Comma-separated values (import ✅, export ✅)
 * - **HTML** — import + export (single-file, ZIP, plain, and player-embedding)
 * - **EPUB** — export ✅
 *
 * All converters run in the browser — no server or native binaries required.
 * The shared `ooxml/` subpath export provides reusable OOXML infrastructure, and the
 * `registry` subpath exposes a format registry + `convert()` pipeline over all of the above.
 *
 * @example
 * ```ts
 * // Import from root
 * import { markdownDocToDocx, docxToMarkdownDoc } from '@bendyline/squisq-formats';
 *
 * // Or import from subpath
 * import { markdownDocToDocx } from '@bendyline/squisq-formats/docx';
 * import { createPackage } from '@bendyline/squisq-formats/ooxml';
 * ```
 */

// DOCX (fully implemented)
export { markdownDocToDocx, docToDocx, docxToMarkdownDoc, docxToDoc } from './docx/index.js';
export type { DocxExportOptions, DocxImportOptions } from './docx/index.js';

// PPTX (import + export)
export { markdownDocToPptx, docToPptx, pptxToMarkdownDoc, pptxToDoc } from './pptx/index.js';
export type { PptxExportOptions, PptxImportOptions } from './pptx/index.js';

// XLSX (import + export; export is tables-only → one worksheet per markdown table)
export {
  markdownDocToXlsx,
  docToXlsx,
  xlsxToMarkdownDoc,
  xlsxToDoc,
  xlsxToTables,
  gridToTables,
} from './xlsx/index.js';
export type {
  XlsxExportOptions,
  XlsxImportOptions,
  XlsxTable,
  XlsxTableColumn,
  XlsxTablesOptions,
} from './xlsx/index.js';

// CSV (import + export)
export { csvToMarkdownDoc, csvToDoc, markdownDocToCsv, parseCsv } from './csv/index.js';
export type { CsvImportOptions, CsvExportOptions } from './csv/index.js';

// PDF (fully implemented)
export {
  markdownDocToPdf,
  docToPdf,
  pdfToMarkdownDoc,
  pdfToDoc,
  configurePdfWorker,
} from './pdf/index.js';
export type { PdfExportOptions, PdfImportOptions } from './pdf/index.js';

// HTML (fully implemented)
export { docToHtml, docToHtmlZip, collectImagePaths } from './html/index.js';
export type { HtmlExportOptions, HtmlZipExportOptions } from './html/index.js';
export {
  htmlToMarkdown,
  htmlToMarkdownDoc,
  htmlToMarkdownDocSync,
  htmlToPlainText,
} from './html/index.js';
export type {
  HtmlImageDecision,
  HtmlImageInfo,
  HtmlImageResolver,
  HtmlImportOptions,
} from './html/index.js';

// EPUB (export)
export { markdownDocToEpub, docToEpub } from './epub/index.js';
export type { EpubExportOptions } from './epub/index.js';

// Theme inference from file imports (DOCX/PPTX/XLSX theme1.xml → Squisq Theme)
export { inferThemeFromFile, compileExtractedTheme } from './infer/index.js';
export type {
  InferThemeOptions,
  InferredFileTheme,
  ExtractedFileTheme,
  InferSourceFormat,
} from './infer/index.js';

// Format registry + programmatic convert()
export {
  convert,
  prepareConversion,
  createRegistry,
  defaultRegistry,
  defaultFormats,
  ConversionError,
  BUILTIN_FORMAT_IDS,
  DEFAULT_CONVERSION_LIMITS,
  resolveConversionLimits,
} from './registry/index.js';

// Every piece of text in an Office or PDF file, for search and inspection
export {
  extractDocumentText,
  DEFAULT_MAX_PAGES,
  DEFAULT_MAX_PART_BYTES,
  DEFAULT_MAX_TEXT_LENGTH,
  DOCUMENT_TEXT_KINDS,
} from './text/index.js';
export type {
  DocumentText,
  DocumentTextFormat,
  DocumentTextKind,
  DocumentTextOptions,
  DocumentTextPiece,
  UnreadPart,
  UnreadReason,
} from './text/index.js';

// Outside-in editing (rendered file ↔ hidden Markdown companion directory)
export {
  OUTSIDE_IN_FORMAT_IDS,
  OUTSIDE_IN_UPDATE_FROM_MARKDOWN_KEY,
  OUTSIDE_IN_OUTPUT_TEMPLATE_KEY,
  isOutsideInTargetPath,
  isOutsideInMarkdownEditingEnabled,
  resolveOutsideInLayout,
  chooseOutsideInMarkdownPath,
  readOutsideInMetadata,
  readOutsideInOutputTemplate,
  withOutsideInMetadata,
  withOutsideInMarkdownEditing,
  importOutsideInDocument,
  renderOutsideInDocument,
} from './outside-in/index.js';
export type {
  OutsideInFormatId,
  OutsideInLayout,
  OutsideInMetadata,
  ImportedOutsideInDocument,
  RenderOutsideInOptions,
} from './outside-in/index.js';

// Shared bounded-decompression errors/options used by DBK and OOXML imports.
export { ZipSafetyError } from './shared/zipSafety.js';
export type {
  ZipSafetyLimits,
  ZipSafetyErrorCode,
  ZipSafetyErrorOptions,
} from './shared/zipSafety.js';
export type {
  FormatId,
  ConversionResult,
  NormalizedInput,
  ConvertOptions,
  FormatDefinition,
  FormatRegistry,
  ConvertSource,
  ConversionErrorCode,
  ConversionErrorOptions,
  BuiltinFormatOptions,
  MarkdownFormatOptions,
  DbkFormatOptions,
  PreparedConversion,
  PreparedExportOptions,
  ConversionLimits,
} from './registry/index.js';
