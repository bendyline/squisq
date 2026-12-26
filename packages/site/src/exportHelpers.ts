/**
 * Shared helpers for document exports from the site package.
 */

import { resolveMediaSchedule } from '@bendyline/squisq/schemas';
import type { Doc, MediaProvider } from '@bendyline/squisq/schemas';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import type { ContentContainer } from '@bendyline/squisq/storage';

/** Receives each thing an export could not carry over, for the author to read. */
export type ExportWarningHandler = (message: string) => void;

export interface MediaFile {
  data: ArrayBuffer;
  mimeType: string;
}

/** Tell the author which files are missing from what they just saved. */
export function warnAboutMissingFiles(
  names: Iterable<string>,
  onWarning: ExportWarningHandler,
): void {
  const list = [...new Set(names)];
  if (list.length > 0) onWarning(`Not found, so missing from the export: ${list.join(', ')}.`);
}

async function fetchMedia(url: string): Promise<MediaFile | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return { data: await res.arrayBuffer(), mimeType: res.headers.get('content-type') ?? '' };
  } catch {
    return null;
  }
}

/** Every file the provider lists, by its name. */
export async function collectMedia(
  mediaProvider: MediaProvider | null,
  onWarning: ExportWarningHandler,
): Promise<Map<string, MediaFile>> {
  const media = new Map<string, MediaFile>();
  if (!mediaProvider) return media;
  const missing: string[] = [];
  const entries = await mediaProvider.listMedia();
  const files = await Promise.all(
    entries.map(async (entry) => fetchMedia(await mediaProvider.resolveUrl(entry.name))),
  );
  entries.forEach((entry, index) => {
    const file = files[index];
    if (!file) missing.push(entry.name);
    else {
      media.set(entry.name, {
        data: file.data,
        mimeType: entry.mimeType || file.mimeType || 'application/octet-stream',
      });
    }
  });
  warnAboutMissingFiles(missing, onWarning);
  return media;
}

/** The same files as plain bytes, the shape the converters take. */
export async function collectMediaBytes(
  mediaProvider: MediaProvider | null,
  onWarning: ExportWarningHandler,
): Promise<Map<string, ArrayBuffer>> {
  const media = await collectMedia(mediaProvider, onWarning);
  return new Map([...media].map(([name, { data }]) => [name, data]));
}

/** A reference's file path: no `?query` or `#fragment`, percent-decoded, no `./`. */
export function referencedPath(reference: string): string {
  let path = reference.split(/[?#]/, 1)[0] ?? '';
  try {
    path = decodeURIComponent(path);
  } catch {
    // A bare `%` is part of the name.
  }
  return path.replace(/\\/g, '/').replace(/^(?:\.?\/)+/, '');
}

/** The file a reference in the document names, or null when there is none. */
export async function readReferencedMedia(
  mediaProvider: MediaProvider,
  reference: string,
): Promise<MediaFile | null> {
  for (const name of new Set([reference, referencedPath(reference)])) {
    // A provider hands back the name itself for a file it does not have.
    const url = await mediaProvider.resolveUrl(name);
    const file = url === name ? null : await fetchMedia(url);
    if (file) return file;
  }
  // A picture the site itself serves. Its fallback page is no picture.
  const served = await fetchMedia(reference);
  return served?.mimeType.startsWith('text/html') ? null : served;
}

/**
 * The document and everything stored beside it (media, data files, linked
 * documents, version history) in one container, for a Content Zip.
 */
export async function collectContentContainer(
  markdown: string,
  workspaceContainer: ContentContainer | null | undefined,
  mediaProvider: MediaProvider | null,
  onWarning: ExportWarningHandler,
): Promise<MemoryContentContainer> {
  const container = new MemoryContentContainer();
  // The live text takes the place of the stored copy, under the same name, so
  // the links back to it keep working.
  const documentPath = (await workspaceContainer?.getDocumentPath()) ?? 'index.md';
  for (const [name, file] of await collectMedia(mediaProvider, onWarning)) {
    await container.writeFile(name, file.data, file.mimeType);
  }
  for (const entry of (await workspaceContainer?.listFiles()) ?? []) {
    // A rendered copy of the document would be opened in place of the text.
    if (entry.path === 'doc.json' || entry.path === 'story.json') continue;
    if (entry.path === documentPath || (await container.exists(entry.path))) continue;
    const data = await workspaceContainer!.readFile(entry.path);
    if (data) await container.writeFile(entry.path, data, entry.mimeType);
  }
  await container.writeDocument(markdown, documentPath);
  return container;
}

/**
 * Collect images from a MediaProvider keyed by both the storage name and
 * any doc-referenced paths that resolve to the same filename. This handles
 * path mismatches where the Doc references `images/hero.jpg` but the
 * provider stores it as `hero.jpg` (or vice versa).
 */
export async function collectImagesForHtmlExport(
  doc: Doc,
  mediaProvider: MediaProvider | null,
  onWarning: ExportWarningHandler,
): Promise<Map<string, ArrayBuffer>> {
  if (!mediaProvider) return new Map();

  const { collectImagePaths, extractFilename } = await import('@bendyline/squisq-formats/html');

  const images = await collectMediaBytes(mediaProvider, onWarning);
  const byFilename = new Map([...images].map(([name, data]) => [extractFilename(name), data]));

  const missing: string[] = [];
  for (const docPath of collectImagePaths(doc)) {
    if (images.has(docPath)) continue;
    const data =
      images.get(referencedPath(docPath)) ??
      byFilename.get(extractFilename(docPath)) ??
      (await readReferencedMedia(mediaProvider, docPath))?.data;
    if (data) images.set(docPath, data);
    else missing.push(docPath);
  }
  warnAboutMissingFiles(missing, onWarning);

  return images;
}

/**
 * Collect the doc's audio (narration segments + scheduled audio clips,
 * including a document-anchored narration take and its timing sidecar)
 * from the workspace container for the HTML exports' `audio` map.
 */
export async function collectAudioForHtmlExport(
  doc: Doc,
  container: ContentContainer | null | undefined,
  onWarning: ExportWarningHandler,
): Promise<Map<string, ArrayBuffer> | undefined> {
  if (!container) return undefined;
  const srcs = new Set<string>();
  for (const segment of doc.audio?.segments ?? []) {
    if (segment.src) srcs.add(segment.src);
  }
  for (const clip of resolveMediaSchedule(doc)) {
    if (clip.kind === 'audio' && clip.src) srcs.add(clip.src);
  }
  const audio = new Map<string, ArrayBuffer>();
  const missing: string[] = [];
  for (const src of srcs) {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src)) continue;
    const path = (await container.exists(src)) ? src : referencedPath(src);
    const data = await container.readFile(path);
    if (!data) {
      missing.push(src);
      continue;
    }
    audio.set(src, data);
    const sidecar = await container.readFile(`${path}.timing.json`);
    if (sidecar) audio.set(`${src}.timing.json`, sidecar);
  }
  warnAboutMissingFiles(missing, onWarning);
  return audio.size > 0 ? audio : undefined;
}
