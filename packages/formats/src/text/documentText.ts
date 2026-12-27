/** Reads all the text of a document, whatever its format, and of the files inside it. */

import { ConversionError } from '../registry/errors.js';
import { prepareZipInput } from '../shared/zipEntryCount.js';
import { throwIfZipAborted } from '../shared/zipLimits.js';
import {
  DEFAULT_MAX_ZIP_UNCOMPRESSED_BYTES,
  openBoundedZipArchive,
  ZipSafetyError,
  type ZipSafetyErrorCode,
} from '../shared/zipSafety.js';
import { openPackage, readPackage } from './officeText.js';
import { readPdf } from './pdfText.js';
import {
  decodePlainText,
  isPdf,
  isZip,
  reasonForBinary,
  startsWith,
  TextBudget,
  withinLimits,
  type FileToRead,
  type Reading,
} from './reading.js';
import type { DocumentText, DocumentTextOptions, UnreadReason } from './types.js';

export const DEFAULT_MAX_TEXT_LENGTH = 64 * 1024 * 1024;
export const DEFAULT_MAX_PART_BYTES = 64 * 1024 * 1024;
export const DEFAULT_MAX_PAGES = 10_000;

/** A workbook in a deck in a document. Anything deeper is listed as unread. */
const MAX_EMBEDDING_DEPTH = 3;

const LIMIT_CODES: ReadonlySet<ZipSafetyErrorCode> = new Set<ZipSafetyErrorCode>([
  'archive-too-large',
  'compression-ratio-exceeded',
  'entry-too-large',
  'too-many-entries',
]);

/**
 * Extract every piece of text from a PDF or an Office file: DOCX, XLSX or PPTX,
 * their macro-enabled and template variants included.
 *
 * Use it to search, index or inspect a document. To convert one for reading,
 * use the importers, which rebuild the document a reader sees.
 *
 * Content that is not text, and content that cannot be parsed, is listed in
 * `unread`; it does not make the call fail. pdf.js is loaded with the first PDF.
 *
 * @throws ConversionError `unsupported-input` for files with a password and
 *   pre-2007 Office files; `invalid-input` for a damaged PDF, and for an archive
 *   that is not an Office file; `missing-dependency` when pdf.js cannot load its worker.
 * @throws ZipSafetyError when an Office file is damaged or passes a limit.
 */
export async function extractDocumentText(
  data: ArrayBuffer | Uint8Array | Blob,
  options: DocumentTextOptions = {},
): Promise<DocumentText> {
  const {
    maxTextLength = DEFAULT_MAX_TEXT_LENGTH,
    maxPartBytes = DEFAULT_MAX_PART_BYTES,
    maxPages = DEFAULT_MAX_PAGES,
    cMapUrl,
    ...limits
  } = options;
  for (const [name, value] of Object.entries({ maxTextLength, maxPartBytes, maxPages })) {
    if (!(value >= 0)) throw new RangeError(`${name} must be zero or more.`);
  }

  const { input, bytes = new Uint8Array() } = await prepareZipInput(data, limits.signal);
  const file: FileToRead = {
    bytes,
    source: 'File',
    part: '',
    sourcePrefix: '',
    partPrefix: '',
    depth: 0,
  };
  const shared = {
    budget: new TextBudget(maxTextLength),
    limits,
    maxPartBytes,
    maxPages,
    cMapUrl,
  };

  if (!isZip(bytes) && isPdf(bytes)) {
    const result: DocumentText = { format: 'pdf', pieces: [], unread: [] };
    const reading: Reading = { ...shared, result, archives: [] };
    await readEmbedded(await readPdf(file, reading), reading);
    return result;
  }
  if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    throw new ConversionError(
      'unsupported-input',
      'This Office file is password-protected, or in the format used before 2007.',
    );
  }

  const archive = await openBoundedZipArchive(input, limits);
  const pkg = await openPackage(file, archive, shared);
  if (!pkg.main?.format) {
    throw new ConversionError('invalid-input', 'This is not a Word, Excel or PowerPoint file.');
  }
  const result: DocumentText = { format: pkg.main.format, pieces: [], unread: [] };
  const reading: Reading = { ...shared, result, archives: [archive] };
  await readEmbedded(await readPackage(pkg, reading), reading);
  return result;
}

/** After their container, so that they get only what it leaves of the limits. */
async function readEmbedded(files: readonly FileToRead[], reading: Reading): Promise<void> {
  const { archives, budget, limits, maxPartBytes, result } = reading;
  for (const file of files) {
    throwIfZipAborted(limits.signal);
    const { bytes, part, source } = file;
    const addUnread = (reason: UnreadReason): void => {
      result.unread.push({ source, part, reason });
    };
    if (file.depth > MAX_EMBEDDING_DEPTH || budget.exhausted || bytes.byteLength > maxPartBytes) {
      addUnread('limit');
      continue;
    }
    try {
      if (isZip(bytes)) {
        const allowed = limits.maxUncompressedBytes ?? DEFAULT_MAX_ZIP_UNCOMPRESSED_BYTES;
        const used = archives.reduce((sum, archive) => sum + archive.emittedUncompressedBytes, 0);
        const archive = await openBoundedZipArchive(bytes, {
          ...limits,
          maxUncompressedBytes: Math.max(0, allowed - used),
        });
        archives.push(archive);
        await readEmbedded(
          await readPackage(await openPackage(file, archive, reading), reading),
          reading,
        );
        continue;
      }
      if (isPdf(bytes)) {
        await readEmbedded(await readPdf(file, reading), reading);
        continue;
      }
    } catch (error: unknown) {
      throwIfZipAborted(limits.signal);
      if (error instanceof ZipSafetyError) {
        addUnread(LIMIT_CODES.has(error.code) ? 'limit' : 'malformed');
        continue;
      }
      if (!(error instanceof ConversionError)) throw error;
      addUnread(error.code === 'unsupported-input' ? 'unsupported' : 'malformed');
      if (error.code === 'unsupported-input') continue;
      // Not a PDF after all. It can still be text that speaks of one.
    }
    const text = decodePlainText(bytes);
    if (text === undefined) {
      if (!isPdf(bytes)) addUnread(reasonForBinary(part));
    } else if (!withinLimits(() => budget.take(text))) {
      addUnread('limit');
    } else if (text.trim()) {
      result.pieces.push({ source, kind: 'text', part, text });
    }
  }
}
