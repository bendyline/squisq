/**
 * What exports without the player need from the site: pictures of diagrams and
 * charts, rows for data tables, and SVG attachments as pictures.
 *
 * DOCX and PDF have no renderer for Mermaid, timelines, ASCII diagrams, file
 * trees, drawings, layouts and charts, so without pictures those export as
 * source. PPTX draws them as native shapes, except Mermaid.
 * SVG islands are pictured only on request (`'svg'`, or `'all'` for PDF):
 * DOCX and PPTX embed them as vector art and use the pictures as fallbacks.
 */

import { resolveThemeForDoc } from '@bendyline/squisq/doc';
import {
  isSvgImageSource,
  readFrontmatterThemeId,
  svgSourceFromBytes,
} from '@bendyline/squisq/markdown';
import type { MarkdownDocument } from '@bendyline/squisq/markdown';
import { contrastRatio } from '@bendyline/squisq/schemas';
import type { Doc, Theme } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import type {
  DiagramPicture,
  ExportDiagramKind,
  RasterizedDiagrams,
} from '@bendyline/squisq-formats/diagrams';
import type { PreparedPlainHtmlDocument } from '@bendyline/squisq-formats/html-prepare';
import type { DiagramPictureOptions } from '@bendyline/squisq-react/diagram-pictures';
import type { ExportWarningHandler } from './exportHelpers';

const PAPER = '#ffffff';

/** The theme a document names in its frontmatter, if any. */
export function documentTheme(doc: MarkdownDocument): Theme | undefined {
  return readFrontmatterThemeId(doc.frontmatter) ? resolveThemeForDoc(doc) : undefined;
}

/**
 * How pictures for a Word or PDF page are drawn: in a light theme's colors, on
 * the page color Word paints or on PDF's white. Both formats turn a dark theme
 * over onto white paper, where its light inks would not read, so with one the
 * pictures keep the default colors.
 */
export function paperPictureOptions(
  doc: MarkdownDocument,
  format: 'docx' | 'pdf',
): DiagramPictureOptions | undefined {
  const theme = documentTheme(doc);
  if (!theme) return undefined;
  const { background } = theme.colors;
  if (contrastRatio(background, '#000000') < contrastRatio(background, PAPER)) return undefined;
  return { theme, background: format === 'docx' ? background : PAPER };
}

export async function pictureDiagrams(
  markdownDoc: MarkdownDocument,
  kinds: readonly ExportDiagramKind[] | 'all' | undefined,
  onWarning: ExportWarningHandler,
  pictureOptions?: DiagramPictureOptions,
): Promise<RasterizedDiagrams> {
  const [{ rasterizeDiagrams, EXPORT_DIAGRAM_KINDS }, { createDiagramPictureRenderer }] =
    await Promise.all([
      import('@bendyline/squisq-formats/diagrams'),
      import('@bendyline/squisq-react/diagram-pictures'),
    ]);
  return rasterizeDiagrams(markdownDoc, createDiagramPictureRenderer(pictureOptions), {
    kinds: kinds === 'all' ? EXPORT_DIAGRAM_KINDS : kinds,
    onWarning,
  });
}

/**
 * The Markdown with each `{[dataTable src=…]}` reference's first rows under
 * its heading, for Word and PDF, which can't carry the data file. Run it
 * before `pictureDiagrams`, so a chart fed by a data file is drawn too.
 */
export async function withDataTables(
  markdownDoc: MarkdownDocument,
  container: ContentContainer | null | undefined,
  onWarning: ExportWarningHandler,
): Promise<MarkdownDocument> {
  if (!container) return markdownDoc;
  const { materializeDataReferences, DATA_PREVIEW_ROWS } =
    await import('@bendyline/squisq-formats/data');
  return materializeDataReferences(markdownDoc, container, onWarning, {
    maxRows: DATA_PREVIEW_ROWS,
  });
}

/**
 * The Doc with each data reference's preview rows filled in — what the
 * editor preview shows — for exports rendered by the player (HTML, PPTX).
 */
export async function withDataPreviews(
  doc: Doc,
  container: ContentContainer | null | undefined,
  onWarning?: ExportWarningHandler,
): Promise<Doc> {
  if (!container) return doc;
  const [{ resolveDataReferences }, { defaultDataReaders }] = await Promise.all([
    import('@bendyline/squisq/doc'),
    import('@bendyline/squisq-formats/data'),
  ]);
  const resolved = await resolveDataReferences(doc, container, { readers: defaultDataReaders() });
  for (const { severity, message } of resolved.diagnostics) {
    if (severity !== 'info') onWarning?.(message);
  }
  return resolved.doc;
}

/**
 * A document ready for a plain (script-free) HTML page: data references
 * filled from the workspace's sidecars, diagrams and charts swapped for
 * pictures, returned as `data:` URLs to merge into the page's `images`, and
 * inline icons outlined for the page's `icons`. The pictures take the page's
 * theme: `theme` when given, else the document's own.
 */
export async function prepareForPlainHtml(
  markdownDoc: MarkdownDocument,
  container: ContentContainer | null | undefined,
  onWarning: ExportWarningHandler,
  theme: Theme | undefined = documentTheme(markdownDoc),
): Promise<PreparedPlainHtmlDocument> {
  const [{ prepareMarkdownDocForPlainHtml }, { plainHtmlIcons }, { createDiagramPictureRenderer }] =
    await Promise.all([
      import('@bendyline/squisq-formats/html-prepare'),
      import('@bendyline/squisq-formats/html-icons'),
      import('@bendyline/squisq-react/diagram-pictures'),
    ]);
  return prepareMarkdownDocForPlainHtml(markdownDoc, {
    renderDiagram: createDiagramPictureRenderer(
      theme && { theme, background: theme.colors.background },
    ),
    outlineIcons: plainHtmlIcons,
    container,
    onWarning,
  });
}

/**
 * PNG renderings of the SVG files among a document's attachments, keyed by
 * each file's trimmed text (the key DOCX's `svgIslandFallbacks` and PPTX's
 * `diagramImages` use) — the raster Office stores beside the vector art, and
 * what PDF, which has no vector picture, shows instead. Files that are not
 * usable SVGs are left out.
 */
export async function pictureSvgAttachments(
  attachments: ReadonlyMap<string, ArrayBuffer>,
  onWarning: ExportWarningHandler,
): Promise<Map<string, DiagramPicture>> {
  const pictures = new Map<string, DiagramPicture>();
  const svgs = [...attachments].filter(([name]) => isSvgImageSource(name));
  if (svgs.length === 0) return pictures;
  const { renderSvgIslandPicture } = await import('@bendyline/squisq-react/diagram-pictures');
  for (const [name, data] of svgs) {
    const source = svgSourceFromBytes(data).trim();
    try {
      const picture = await renderSvgIslandPicture(source);
      if (picture) pictures.set(source, picture);
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      onWarning(`The picture ${name} could not be drawn: ${reason}`);
    }
  }
  return pictures;
}

/**
 * A document's attachments in the shape the DOCX and PDF exporters take.
 * With `svgPictures`, each SVG is replaced by its PNG (PDF); otherwise SVGs
 * pass through and the exporter writes them as vector art (DOCX).
 */
export async function attachmentImages(
  attachments: ReadonlyMap<string, ArrayBuffer>,
  svgPictures?: ReadonlyMap<string, DiagramPicture>,
): Promise<
  Map<
    string,
    { data: ArrayBuffer | Uint8Array; contentType: string; width?: number; height?: number }
  >
> {
  const { inferMimeType } = await import('@bendyline/squisq-formats/html');
  const images = new Map<
    string,
    { data: ArrayBuffer | Uint8Array; contentType: string; width?: number; height?: number }
  >();
  for (const [name, data] of attachments) {
    if (svgPictures && isSvgImageSource(name)) {
      const picture = svgPictures.get(svgSourceFromBytes(data).trim());
      if (picture) {
        images.set(name, {
          data: picture.data,
          contentType: 'image/png',
          width: picture.width,
          height: picture.height,
        });
      }
      continue;
    }
    images.set(name, { data, contentType: inferMimeType(name) });
  }
  return images;
}
