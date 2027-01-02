/**
 * Lays a document out for the page preview: the pages its PDF and Word file
 * have, because the same code sets them.
 */

import { hasPaperSettings, type DataSourceTable, type PaperDefaults } from '@bendyline/squisq/doc';
import {
  findNodesByType,
  isSvgImageSource,
  parseMarkdown,
  resolveReferences,
  type MarkdownDocument,
  type MarkdownImage,
  type WikiLinkSupport,
} from '@bendyline/squisq/markdown';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import type { DiagramRasterizer } from '@bendyline/squisq-formats/diagrams';
import type { PaperFace, PaperFontFiles, PaperLayout } from '@bendyline/squisq-formats/layout';
import { sanitizedSvgImageUrl } from '@bendyline/squisq-react';
import { isExternalUrl, normalizeMalformedAssetUrl } from '../utils/normalizeMalformedAssetUrl';
import { resolveReadableWikiLinks } from '../wikiLinkEditing';

/** What an app gives its exports too, so the preview has the same pages. */
export interface PaperPreviewOptions {
  /** Settings for what a document leaves open; the exporters' `paper` option. */
  paper?: PaperDefaults;
  /** Typefaces by the name `squisq-paper-styles` uses; the exporters' `fonts` option. */
  fonts?: Readonly<Record<string, PaperFontFiles>>;
}

/** Whether a document is previewed as pages rather than as one long page. */
export function hasPages(
  doc: Pick<MarkdownDocument, 'frontmatter'> | null,
  options?: PaperPreviewOptions,
): boolean {
  return !!options?.paper || (!!doc && hasPaperSettings(doc));
}

export interface PaperPagesSource extends PaperPreviewOptions {
  markdown: string;
  wikiLinks?: WikiLinkSupport | null;
  mediaProvider?: MediaProvider | null;
  /** The workspace holding the files data tables are filled from. */
  container?: ContentContainer | null;
  dataTableCache?: Map<string, Promise<DataSourceTable>>;
  signal?: AbortSignal;
}

export interface PaperPages {
  layout: PaperLayout;
  /** The address each picture loads from, by its address in the Markdown. */
  pictures: ReadonlyMap<string, string>;
  /** Lets go of the pictures. */
  release(): void;
}

let diagramRenderer: Promise<DiagramRasterizer> | null = null;
/** Draws on white paper, and remembers what it drew. */
function loadDiagramRenderer(): Promise<DiagramRasterizer> {
  diagramRenderer ??= Promise.all([
    import('@bendyline/squisq-formats/diagrams'),
    import('@bendyline/squisq-react/diagram-pictures'),
  ]).then(([diagrams, pictures]) =>
    diagrams.cachingDiagramRasterizer(pictures.createDiagramPictureRenderer()),
  );
  return diagramRenderer;
}

/** A picture's own size, or null for one that doesn't load. */
function pictureSize(url: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () =>
      resolve(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : null,
      );
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

async function addressOf(
  url: string,
  mediaProvider: MediaProvider | null | undefined,
): Promise<string> {
  // A Word import may have `http://<doc>_files/foo.png` for a file beside the document.
  const recovered = normalizeMalformedAssetUrl(url);
  if (!mediaProvider || (!recovered && isExternalUrl(url))) return url;
  const path = recovered ?? url;
  const address = await mediaProvider.resolveUrl(path);
  return isSvgImageSource(path) ? sanitizedSvgImageUrl(address) : address;
}

export async function layOutPages(source: PaperPagesSource): Promise<PaperPages> {
  const { container, mediaProvider, signal, wikiLinks } = source;
  const [{ layoutPaper }, { materializeDataReferences, DATA_PREVIEW_ROWS }, diagrams, render] =
    await Promise.all([
      import('@bendyline/squisq-formats/layout'),
      import('@bendyline/squisq-formats/data'),
      import('@bendyline/squisq-formats/diagrams'),
      loadDiagramRenderer(),
    ]);
  let doc = parseMarkdown(source.markdown);
  if (wikiLinks) doc = await resolveReadableWikiLinks(doc, wikiLinks);
  const warnings: string[] = [];
  const onWarning = (message: string): void => {
    warnings.push(message);
  };
  // As the exports do: a chart fed by a data file is drawn too.
  if (container) {
    doc = await materializeDataReferences(doc, container, onWarning, {
      maxRows: DATA_PREVIEW_ROWS,
      tableCache: source.dataTableCache,
    });
  }
  signal?.throwIfAborted();
  const drawn = await diagrams.rasterizeDiagrams(doc, render, {
    kinds: diagrams.EXPORT_DIAGRAM_KINDS,
    signal,
    onWarning,
  });
  doc = resolveReferences(drawn.markdownDoc);

  const made: string[] = [];
  const release = (): void => made.forEach((url) => URL.revokeObjectURL(url));
  try {
    const pictures = new Map<string, string>();
    const sizes = new Map<string, { data: Uint8Array; width: number; height: number }>();
    for (const [url, { data, contentType, width, height }] of drawn.images) {
      const address = URL.createObjectURL(new Blob([data as BlobPart], { type: contentType }));
      made.push(address);
      pictures.set(url, address);
      sizes.set(url, { data: new Uint8Array(), width, height });
    }
    const named = new Set(findNodesByType<MarkdownImage>(doc, 'image').map(({ url }) => url));
    await Promise.all(
      [...named].map(async (url) => {
        if (pictures.has(url)) return;
        const address = await addressOf(url, mediaProvider).catch(() => '');
        const size = address ? await pictureSize(address) : null;
        if (!size) return;
        pictures.set(url, address);
        sizes.set(url, { data: new Uint8Array(), ...size });
      }),
    );
    signal?.throwIfAborted();
    const layout = await layoutPaper(doc, {
      images: sizes,
      paper: source.paper,
      fonts: source.fonts,
      signal,
    });
    layout.warnings.unshift(...warnings);
    return { layout, pictures, release };
  } catch (error: unknown) {
    release();
    throw error;
  }
}

// ── Typefaces ────────────────────────────────────────────────────────────

const installed = new WeakMap<Document, Map<Uint8Array, string>>();

/**
 * The CSS for a face, in a given document. A font file is added to the
 * document the first time, under a name of its own; a face every reader has
 * is asked for by name.
 */
export function cssFace(
  face: PaperFace,
  owner: Document,
): { fontFamily: string; fontWeight: number; fontStyle: string } {
  if ('standard' in face.source) {
    return {
      fontFamily: face.source.standard.startsWith('Courier')
        ? '"Courier New", "Liberation Mono", Courier, monospace'
        : 'Arial, "Liberation Sans", Helvetica, sans-serif',
      fontWeight: face.bold ? 700 : 400,
      fontStyle: face.italic ? 'italic' : 'normal',
    };
  }
  const { bytes } = face.source;
  let names = installed.get(owner);
  if (!names) installed.set(owner, (names = new Map()));
  let name = names.get(bytes);
  if (!name) {
    name = `squisq-paper-${names.size + 1}`;
    names.set(bytes, name);
    const FontFaceOf = (owner.defaultView as (Window & typeof globalThis) | null)?.FontFace;
    if (FontFaceOf && owner.fonts) {
      const font = new FontFaceOf(name, bytes as BufferSource);
      owner.fonts.add(font);
      // A face that fails to load is drawn with the fallback, in the same width.
      font.load().catch(() => undefined);
    }
  }
  return {
    fontFamily: `"${name}", "Times New Roman", serif`,
    fontWeight: 400,
    fontStyle: 'normal',
  };
}
