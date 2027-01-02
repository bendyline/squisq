/** The pictures of a document, embedded before anything is drawn. */

import type { PDFDocument, PDFImage } from 'pdf-lib';
import type { MarkdownDocument, MarkdownImage, MarkdownNode } from '@bendyline/squisq/markdown';
import { readImageDimensions } from '../shared/images.js';

export type PdfImages = ReadonlyMap<
  string,
  { data: ArrayBuffer | Uint8Array; contentType?: string; width?: number; height?: number }
>;

export interface EmbeddedPdfImage {
  image: PDFImage;
  width: number;
  height: number;
}

function collectImageUrls(nodes: readonly MarkdownNode[], into: Set<string>): Set<string> {
  for (const node of nodes) {
    if (node.type === 'image') into.add((node as MarkdownImage).url);
    const children = (node as { children?: unknown }).children;
    if (Array.isArray(children)) collectImageUrls(children as MarkdownNode[], into);
  }
  return into;
}

/** Embed every supplied PNG or JPEG the document references. */
export async function embedDocumentImages(
  pdfDoc: PDFDocument,
  doc: MarkdownDocument,
  images: PdfImages | undefined,
): Promise<Map<string, EmbeddedPdfImage>> {
  const embedded = new Map<string, EmbeddedPdfImage>();
  if (!images || images.size === 0) return embedded;
  for (const url of collectImageUrls(doc.children, new Set())) {
    const entry = images.get(url);
    if (!entry) continue;
    const bytes = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (!isPng && !isJpeg) continue;
    try {
      const image = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
      const pixels = readImageDimensions(bytes) ?? { width: image.width, height: image.height };
      const sized = Boolean(entry.width && entry.height);
      embedded.set(url, {
        image,
        width: sized ? (entry.width as number) : pixels.width,
        height: sized ? (entry.height as number) : pixels.height,
      });
    } catch {
      // A damaged image keeps its text note rather than failing the export.
    }
  }
  return embedded;
}
