/**
 * Drop Utilities
 *
 * File processing pipeline for dropped files. Classifies files by type,
 * processes media files into a MediaProvider, and converts text files
 * (.md, .txt, .docx) to markdown strings.
 */

import type { MediaProvider } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import {
  findNodesByType,
  stringifyMarkdown,
  type MarkdownDocument,
  type MarkdownImage,
} from '@bendyline/squisq/markdown';
import { classifyFile } from '../hooks/useFileDrop';
import { formatLinkDestination } from '../markdownDestination';
import { mediaMimeType } from '../mediaDragMime';
import { addMediaUnderUnusedName } from './addMediaUnderUnusedName';
import { reportStoredFile, reportUnstoredFile } from './unstoredFiles';

export { classifyFile };

/**
 * Partition an array of files into media, text, and data categories, plus
 * `other` for everything else (a .zip, a .dat) — which a drop attaches as a
 * link rather than discarding.
 */
export function partitionFiles(files: File[]): {
  media: File[];
  text: File[];
  data: File[];
  other: File[];
} {
  const media: File[] = [];
  const text: File[] = [];
  const data: File[] = [];
  const other: File[] = [];

  for (const file of files) {
    const cat = classifyFile(file);
    if (cat === 'media') media.push(file);
    else if (cat === 'text') text.push(file);
    else if (cat === 'data') data.push(file);
    else other.push(file);
  }

  return { media, text, data, other };
}

/**
 * The document's base name — the `<basename>` of the `<basename>_files/`
 * sidecar convention — from its container's document path. `'document'`
 * when there is no container, no path, or it cannot be read.
 */
export async function resolveDocBasename(
  container: ContentContainer | null | undefined,
): Promise<string> {
  if (!container) return 'document';
  try {
    const path = await container.getDocumentPath();
    const base = (path?.split('/').pop() ?? '').replace(/\.[^.]+$/, '');
    return base || 'document';
  } catch {
    return 'document';
  }
}

/**
 * Store a file under `name`, or the next unused one. Null when it could not be
 * read or stored, which the editor then says (`UnstoredFilesNotice`).
 */
export async function storeFile(
  file: File,
  mediaProvider: MediaProvider,
  { name, mimeType }: { name: string; mimeType: string },
): Promise<string | null> {
  const shownName = file.name || name;
  try {
    const data = await file.arrayBuffer().catch(() => null);
    if (!data?.byteLength) throw new Error('the file is empty or could not be read');
    const path = await addMediaUnderUnusedName(mediaProvider, name, data, mimeType);
    reportStoredFile(mediaProvider, shownName);
    return path;
  } catch (err: unknown) {
    reportUnstoredFile(mediaProvider, shownName, err);
    return null;
  }
}

/** {@link storeFile} for each file in turn, aligned with `files`. */
async function storeFiles(
  files: File[],
  mediaProvider: MediaProvider,
  describe: (file: File) => { name: string; mimeType: string },
): Promise<(string | null)[]> {
  const paths: (string | null)[] = [];
  for (const file of files) paths.push(await storeFile(file, mediaProvider, describe(file)));
  return paths;
}

/**
 * Add media files to a MediaProvider. Returns the relative paths
 * assigned by the provider, with `null` slots where a file could not
 * be processed — keeping the result aligned with the input array so
 * callers can correlate indices. A name that is already stored gets a
 * `-1`, `-2`, … suffix: no stored file is ever replaced.
 *
 * Two failure modes are handled defensively:
 *
 * 1. `file.arrayBuffer()` throws (`InvalidStateError` — "An operation
 *    that depends on state cached in an interface object was made but
 *    the state had changed since it was read from disk"). This happens
 *    with virtual drag sources whose File reference goes stale before
 *    the async read completes — Phone Link / iOS continuity / certain
 *    screenshot tools / etc.
 *
 * 2. `file.arrayBuffer()` returns a 0-byte buffer. Some virtual
 *    sources resolve the read successfully but with no payload,
 *    leaving an empty file in the media bin. We skip those so the
 *    bin doesn't accumulate placeholders.
 *
 * In both cases, as when the provider rejects, the file is reported rather
 * than thrown, so a single problematic file doesn't abort a multi-file drop.
 */
export async function processMediaFiles(
  files: File[],
  mediaProvider: MediaProvider,
): Promise<(string | null)[]> {
  return storeFiles(files, mediaProvider, (file) => ({
    name: file.name,
    mimeType: mediaMimeType(file),
  }));
}

/** MIME by data extension, for File objects whose `type` is empty. */
const DATA_EXT_MIME: Record<string, string> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  parquet: 'application/vnd.apache.parquet',
};

/**
 * Store data files (csv/tsv/xlsx/parquet) into the container behind a
 * MediaProvider, under a caller-supplied directory prefix — conventionally
 * `dataSidecarPrefix(docBasename)`, i.e. `<docbasename>_files/data/`.
 *
 * Same defensive read handling, unused names and index-aligned `null` slots
 * as {@link processMediaFiles}.
 */
export async function processDataFiles(
  files: File[],
  mediaProvider: MediaProvider,
  dataDirPrefix: string,
): Promise<(string | null)[]> {
  return storeFiles(files, mediaProvider, (file) => ({
    name: dataSidecarName(file.name, dataDirPrefix),
    mimeType: dataMimeType(file),
  }));
}

/** Where a data file named `fileName` belongs in the document's data folder. */
export function dataSidecarName(fileName: string, dataDirPrefix: string): string {
  return `${dataDirPrefix}${fileName.split(/[\\/]/).pop() || 'data'}`;
}

/** A data file's MIME type, from its extension when the browser has none. */
export function dataMimeType(file: Pick<File, 'name' | 'type'>): string {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return file.type || DATA_EXT_MIME[extension] || 'application/octet-stream';
}

/**
 * Read a text-content file and return its content as a markdown string.
 *
 * - `.md` and `.txt` files are read as UTF-8 text directly
 * - `.docx` files are converted to markdown via `@bendyline/squisq-formats/docx`.
 *   Their pictures are stored through `mediaProvider` and referenced by the
 *   stored names; one that cannot be stored, or has no provider to go to,
 *   stays in the text as a `data:` URL.
 */
export async function processTextFile(
  file: File,
  mediaProvider?: MediaProvider | null,
): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

  if (ext === 'docx') {
    const buffer = await file.arrayBuffer();
    const { docxToMarkdownDoc } = await import('@bendyline/squisq-formats/docx');
    const markdownDoc = await docxToMarkdownDoc(buffer, { extractImages: true });
    if (mediaProvider) await storeEmbeddedPictures(markdownDoc, file.name, mediaProvider);
    return stringifyMarkdown(markdownDoc);
  }

  return await file.text();
}

const EMBEDDED_FILE_RE = /data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)/g;

const PICTURE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
  'application/octet-stream': 'bin',
};

/**
 * Move the base64 pictures of an imported document into files, in the body
 * and in the running header and footer its frontmatter carries.
 */
async function storeEmbeddedPictures(
  doc: MarkdownDocument,
  fileName: string,
  mediaProvider: MediaProvider,
): Promise<void> {
  const images = findNodesByType<MarkdownImage>(doc, 'image');
  const frontmatterText = JSON.stringify(doc.frontmatter ?? null);
  const stem = fileName.replace(/\.[^.]+$/, '').replace(/\s+/g, '-') || 'document';
  const stored = new Map<string, string>();
  let count = 0;
  for (const text of [...images.map((image) => image.url), frontmatterText]) {
    for (const [url, mimeType = '', base64 = ''] of text.matchAll(EMBEDDED_FILE_RE)) {
      if (stored.has(url)) continue;
      count += 1;
      const extension = PICTURE_EXTENSIONS[mimeType] ?? mimeType.split('/').pop();
      try {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const name = `${stem}-image${count}.${extension}`;
        stored.set(url, await addMediaUnderUnusedName(mediaProvider, name, bytes, mimeType));
      } catch (err: unknown) {
        console.warn(
          `[squisq-editor] Failed to save a picture of "${fileName}" — it stays in the text:`,
          err instanceof Error ? err.message : err,
        );
        stored.set(url, url);
      }
    }
  }
  for (const image of images) image.url = stored.get(image.url) ?? image.url;
  if (doc.frontmatter && stored.size > 0) {
    doc.frontmatter = withStoredPictures(doc.frontmatter, stored) as typeof doc.frontmatter;
  }
}

function withStoredPictures(value: unknown, stored: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') {
    return value.replace(EMBEDDED_FILE_RE, (url) => {
      const path = stored.get(url);
      return path === undefined || path === url ? url : formatLinkDestination(path);
    });
  }
  if (Array.isArray(value)) return value.map((item) => withStoredPictures(item, stored));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withStoredPictures(item, stored)]),
    );
  }
  return value;
}

/**
 * Process multiple text files and concatenate their content.
 */
export async function processTextFiles(
  files: File[],
  mediaProvider?: MediaProvider | null,
): Promise<string> {
  const results: string[] = [];

  for (const file of files) {
    const content = await processTextFile(file, mediaProvider);
    results.push(content);
  }

  return results.join('\n\n');
}
