/**
 * Plain (script-free) HTML downloads: one self-contained file, a page with its
 * files, and a set of linked pages.
 */

import {
  isSvgImageSource,
  parseMarkdown,
  parseSvgIsland,
  rewriteMarkdownReferences,
  stringifyMarkdown,
  svgIslandMarkup,
  svgSourceFromBytes,
} from '@bendyline/squisq/markdown';
import type { HtmlNode, MarkdownDocument, MarkdownNode } from '@bendyline/squisq/markdown';
import {
  HEADER_FOOTER_ALIGNS,
  isMediaAnnotationName,
  parseStandaloneAnnotation,
  resolveDocHeaderFooter,
} from '@bendyline/squisq/doc';
import type { MediaProvider, Theme } from '@bendyline/squisq/schemas';
import { ScopedContentContainer } from '@bendyline/squisq/storage';
import type { ContentContainer } from '@bendyline/squisq/storage';
import type { PreparedPlainHtmlDocument } from '@bendyline/squisq-formats/html-prepare';
import { createEntryAwareDocumentReader } from './exportPreparation';
import { readReferencedMedia, referencedPath, warnAboutMissingFiles } from './exportHelpers';
import type { ExportWarningHandler } from './exportHelpers';

export interface PlainHtmlExportOptions {
  title: string;
  theme?: Theme;
  mediaProvider: MediaProvider | null;
  onWarning: ExportWarningHandler;
}

/** A page's own files, fetched once and named as the page refers to them. */
async function readPageMedia(
  prepared: PreparedPlainHtmlDocument,
  { mediaProvider, onWarning }: PlainHtmlExportOptions,
): Promise<Map<string, { data: ArrayBuffer | Uint8Array; mimeType: string }>> {
  const media = new Map<string, { data: ArrayBuffer | Uint8Array; mimeType: string }>();
  if (!mediaProvider) return media;
  const refs = [...collectMediaRefs(prepared.markdownDoc)].filter(
    (ref) => !isExternalRef(ref) && !prepared.images.has(ref),
  );
  const files = await Promise.all(refs.map((ref) => readReferencedMedia(mediaProvider, ref)));
  const missing: string[] = [];
  refs.forEach((ref, index) => {
    const file = files[index];
    const data = file && exportedBytes(ref, file.data);
    if (data) media.set(ref, { data, mimeType: file.mimeType });
    else missing.push(ref);
  });
  warnAboutMissingFiles(missing, onWarning);
  return media;
}

/** A file as an export carries it: an SVG only ever as core's sanitized copy. */
function exportedBytes(name: string, data: ArrayBuffer): ArrayBuffer | Uint8Array | null {
  if (!isSvgImageSource(name)) return data;
  const parsed = parseSvgIsland(svgSourceFromBytes(data));
  return parsed.ok ? new TextEncoder().encode(svgIslandMarkup(parsed.island)) : null;
}

/** One HTML file that holds its pictures and clips. */
export async function buildPlainHtmlPage(
  prepared: PreparedPlainHtmlDocument,
  options: PlainHtmlExportOptions,
): Promise<string> {
  const { arrayBufferToBase64DataUrl, inferMimeType, markdownDocToPlainHtml } =
    await import('@bendyline/squisq-formats/html');
  const images = new Map(prepared.images);
  for (const [ref, { data, mimeType }] of await readPageMedia(prepared, options)) {
    const type =
      mimeType && mimeType !== 'application/octet-stream'
        ? mimeType
        : inferMimeType(referencedPath(ref));
    images.set(ref, arrayBufferToBase64DataUrl(new Uint8Array(data).buffer, type));
  }
  return markdownDocToPlainHtml(prepared.markdownDoc, {
    title: options.title,
    theme: options.theme,
    images,
    icons: prepared.icons,
  });
}

/** A ZIP of `index.html` with its pictures and clips beside it, at their own paths. */
export async function buildPlainHtmlZip(
  prepared: PreparedPlainHtmlDocument,
  options: PlainHtmlExportOptions,
): Promise<Blob> {
  const [{ markdownDocToPlainHtml }, { default: JSZip }] = await Promise.all([
    import('@bendyline/squisq-formats/html'),
    import('jszip'),
  ]);
  const zip = new JSZip();
  const images = new Map(prepared.images);
  const outside: string[] = [];
  for (const [ref, { data }] of await readPageMedia(prepared, options)) {
    const path = referencedPath(ref);
    if (path.split('/').includes('..')) {
      outside.push(ref);
      continue;
    }
    zip.file(path, data);
    const fragment = ref.includes('#') ? ref.slice(ref.indexOf('#')) : '';
    images.set(ref, path.split('/').map(encodeURIComponent).join('/') + fragment);
  }
  warnAboutMissingFiles(outside, options.onWarning);
  zip.file(
    'index.html',
    markdownDocToPlainHtml(prepared.markdownDoc, {
      title: options.title,
      theme: options.theme,
      images,
      icons: prepared.icons,
    }),
  );
  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

/**
 * A ZIP of the document and every Markdown file it links to, each as a page.
 * Every page is prepared like a single one: `prepare` fills its data tables and
 * swaps its diagrams and charts for pictures.
 */
export async function buildLinkedHtmlZip(
  container: ContentContainer,
  currentMarkdown: string,
  prepare: (
    doc: MarkdownDocument,
    container: ContentContainer,
  ) => Promise<PreparedPlainHtmlDocument>,
  { title, theme, onWarning }: Omit<PlainHtmlExportOptions, 'mediaProvider'>,
): Promise<Blob> {
  const { markdownDocsToPlainHtmlBundle } = await import('@bendyline/squisq-formats/html');
  // The container's primary document is the entry page.
  const entryPath = (await container.getDocumentPath()) ?? 'index.md';
  const readSource = createEntryAwareDocumentReader(container, entryPath, currentMarkdown);
  const pictures = new Map<string, ArrayBuffer>();
  // Filled as pages are read; the bundler draws a page after reading it.
  const icons: PreparedPlainHtmlDocument['icons'] = new Map();
  const missing: string[] = [];
  let pages = 0;

  // The bundler reads pages as text and pictures as files, so the prepared
  // page goes in as Markdown and its pictures as files beside it.
  const readDocument = async (path: string): Promise<string | null> => {
    const source = await readSource(path);
    if (source === null) return null;
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const prepared = await prepare(
      parseMarkdown(source),
      folder ? new ScopedContentContainer(container, folder) : container,
    );
    for (const [name, icon] of prepared.icons) icons.set(name, icon);
    if (prepared.images.size === 0) return stringifyMarkdown(prepared.markdownDoc);
    // Pages in one folder must not share a picture name.
    const prefix = `page-${++pages}-`;
    for (const [url, dataUrl] of prepared.images) {
      // Decoded here: the site's content policy lets no fetch read a data: URL.
      const bytes = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
      const picture = Uint8Array.from(bytes, (char) => char.charCodeAt(0));
      pictures.set(`${folder ? `${folder}/` : ''}${prefix}${url}`, picture.buffer);
    }
    return rewriteMarkdownReferences(stringifyMarkdown(prepared.markdownDoc), {
      rewriteUrl: (url) => (prepared.images.has(url) ? prefix + url : undefined),
    });
  };

  const zip = await markdownDocsToPlainHtmlBundle({
    entryPath,
    readDocument,
    readBinary: async (path) => {
      const data = pictures.get(path) ?? (await container.readFile(path));
      if (!data) missing.push(path);
      return data;
    },
    title,
    theme,
    icons,
  });
  warnAboutMissingFiles(missing, onWarning);
  return zip;
}

function isExternalRef(url: string): boolean {
  return /^(?:data|blob|https?):|^\/\//i.test(url);
}

/**
 * Every picture, clip and poster a plain page draws: Markdown images, raw HTML
 * media, `{[audio|video src=…]}` tags, and the header and footer.
 */
export function collectMediaRefs(doc: MarkdownDocument): Set<string> {
  const refs = new Set<string>();
  const definitions = new Map<string, string>();
  const referenced = new Set<string>();
  const add = (url: string | undefined): void => {
    if (url) refs.add(url);
  };
  const visitHtml = (nodes: readonly HtmlNode[]): void => {
    for (const node of nodes) {
      if (node.type !== 'htmlElement') continue;
      if (/^(?:img|video|audio|source)$/i.test(node.tagName)) {
        add(node.attributes.src);
        add(node.attributes.poster);
      }
      visitHtml(node.children);
    }
  };
  const visit = (node: MarkdownNode): void => {
    if (node.type === 'image') add(node.url);
    if (node.type === 'imageReference') referenced.add(node.identifier);
    // Of two definitions with one name, the first counts.
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
    if (node.type === 'htmlBlock' || node.type === 'htmlInline') visitHtml(node.htmlChildren);
    if ('children' in node) (node.children as MarkdownNode[]).forEach(visit);
  };
  doc.children.forEach(visit);
  for (const identifier of referenced) add(definitions.get(identifier));
  for (const child of doc.children) {
    const tag = parseStandaloneAnnotation(child);
    if (tag?.template && isMediaAnnotationName(tag.template)) add(tag.params.src);
  }
  const { header, footer } = resolveDocHeaderFooter(doc);
  for (const row of [...(header?.rows ?? []), ...(footer?.rows ?? [])]) {
    for (const align of HEADER_FOOTER_ALIGNS) (row[align] ?? []).forEach(visit);
  }
  return refs;
}
