/**
 * Built-in format definitions.
 *
 * Each definition loads its converter module lazily via `import()` inside the
 * method body, so importing the registry never eagerly bundles a heavy
 * converter (pdf-lib, jszip, the OOXML writers, …). The capability of each
 * format — which of import/export it supports — is expressed purely by which
 * methods are present.
 */

import { MemoryContentContainer, type ContentContainer } from '@bendyline/squisq/storage';
import {
  findNodesByType,
  parseMarkdown,
  stringifyMarkdown,
  type MarkdownDocument,
  type MarkdownNode,
  resolveReferences,
} from '@bendyline/squisq/markdown';
import type { Block, Doc } from '@bendyline/squisq/schemas';
import { isDataFilePath } from '@bendyline/squisq/doc';
import { ConversionError } from './errors.js';
import { markdownFidelityWarnings } from '../shared/fidelity.js';
import type {
  ConversionResult,
  BuiltinFormatOptions,
  ConvertOptions,
  FormatDefinition,
  NormalizedInput,
} from './types.js';
import { markdownLimitsFromConversion } from './limits.js';

// ── MIME constants ──────────────────────────────────────────────────

const MIME = {
  md: 'text/markdown',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  html: 'text/html',
  zip: 'application/zip',
  epub: 'application/epub+zip',
} as const;

// ── Small shared helpers ────────────────────────────────────────────

/** Normalize any binary export return shape to Uint8Array. */
async function toBytes(data: ArrayBuffer | Uint8Array | Blob): Promise<Uint8Array> {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  // Blob. Prefer the modern arrayBuffer() method; fall back to FileReader for
  // environments (e.g. some jsdom builds) whose Blob lacks it.
  if (typeof data.arrayBuffer === 'function') {
    return new Uint8Array(await data.arrayBuffer());
  }
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(data);
  });
  return new Uint8Array(buffer);
}

/** Blocks a tables-only export drops; a quote or list around a table counts by what else it holds. */
function countNonTableBlocks(nodes: readonly MarkdownNode[]): number {
  let count = 0;
  for (const node of nodes) {
    if (node.type === 'table' || node.type === 'heading') continue;
    const holdsTable = 'children' in node && findNodesByType(node, 'table').length > 0;
    count += holdsTable ? countNonTableBlocks(node.children) : 1;
  }
  return count;
}

/** The theme to apply: explicit option wins, then the doc's own theme. */
function resolveThemeId(input: NormalizedInput, options: ConvertOptions): string | undefined {
  return options.themeId ?? input.doc.themeId;
}

/** What a book or page is called: the caller's title, else the document's own, else its file's name. */
function titleOf(
  input: NormalizedInput,
  options: ConvertOptions,
  formatOptions: { title?: string },
): string {
  const own = (input.markdownDoc ?? input.doc).frontmatter?.title;
  return (
    options.title ??
    formatOptions.title ??
    (typeof own === 'string' && own.trim() ? own : input.baseName)
  );
}

function optionsFor<K extends keyof BuiltinFormatOptions>(
  options: ConvertOptions,
  id: K,
): BuiltinFormatOptions[K] {
  return {
    ...((options.formatOptions?.[id] ?? {}) as object),
    ...(options.signal ? { signal: options.signal } : {}),
  } as BuiltinFormatOptions[K];
}

/** The markdown shape an exporter needs — reuse the source's, else derive it. */
async function markdownOf(input: NormalizedInput): Promise<MarkdownDocument> {
  if (input.markdownDoc) return input.markdownDoc;
  const { docToMarkdown } = await import('@bendyline/squisq/doc');
  return docToMarkdown(input.doc);
}

const IMAGE_ASSET_RE = /\.(jpg|jpeg|png|gif|webp|svg|bmp|avif|ico)$/i;
/** Pictures that Word and PowerPoint draw too, but a browser does not. */
const OFFICE_IMAGE_RE = /\.(jpg|jpeg|png|gif|webp|svg|bmp|avif|ico|emf|wmf|tiff?)$/i;
const PDF_IMAGE_RE = /\.(jpg|jpeg|png)$/i;
const MEDIA_ASSET_RE = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|mp4|m4v|webm|ogv|mov)$/i;

/** Data sidecar files referenced via `{[dataTable src=…]}` + body links. */
const DATA_ASSET_RE = /\.(csv|tsv|xlsx|parquet)$/i;

/**
 * Collect container files matching `pattern`, keyed by container path.
 * With `flattenBasenames`, each file is ALSO keyed by its bare filename,
 * unless that is another file's path — exporters that resolve by url (PPTX)
 * and the standalone player (HTML) match against one of those two keys. Data
 * assets skip the flattening: their body links carry the exact path, and a
 * bundle writer emits one file per map entry.
 */
async function collectContainerAssets(
  container: ContentContainer,
  pattern: RegExp,
  signal?: AbortSignal,
  flattenBasenames = true,
): Promise<Map<string, ArrayBuffer>> {
  const assets = new Map<string, ArrayBuffer>();
  const files = await container.listFiles();
  const paths = new Set(files.map((file) => file.path));
  for (let index = 0; index < files.length; index++) {
    if ((index & 63) === 0) signal?.throwIfAborted();
    const file = files[index]!;
    if (!pattern.test(file.path)) continue;
    const data = await container.readFile(file.path);
    if (!data) continue;
    assets.set(file.path, data);
    if (!flattenBasenames) continue;
    const basename = file.path.slice(file.path.lastIndexOf('/') + 1);
    if (!paths.has(basename)) assets.set(basename, data);
  }
  return assets;
}

/**
 * Assets by path, found as well under the other spellings a document may use
 * for the same file: `./images/a.png`, `images/my%20photo.png`, `a.png?v=2`.
 */
class AuthoredPathMap<T> extends Map<string, T> {
  override get(url: string): T | undefined {
    return super.get(this.pathOf(url));
  }

  override has(url: string): boolean {
    return super.has(this.pathOf(url));
  }

  private pathOf(url: string): string {
    if (super.has(url)) return url;
    const path = url.split(/[?#]/, 1)[0]!.replace(/^(?:\.\/)+/, '');
    if (super.has(path)) return path;
    try {
      return decodeURIComponent(path);
    } catch {
      return path;
    }
  }
}

async function collectContainerImages(
  container: ContentContainer,
  signal?: AbortSignal,
  pattern = IMAGE_ASSET_RE,
): Promise<Map<string, ArrayBuffer>> {
  return collectContainerAssets(container, pattern, signal);
}

/**
 * The warning for pictures the document shows from its container and a format
 * leaves out, because it draws only files that match `drawn`.
 */
async function leftOutPictureWarnings(
  input: NormalizedInput,
  formatLabel: string,
  drawn: RegExp,
  supplied?: ReadonlyMap<string, unknown>,
): Promise<string[]> {
  const files = (await input.container.listFiles())
    .map((file) => file.path)
    .filter((path) => OFFICE_IMAGE_RE.test(path) && !drawn.test(path));
  if (files.length === 0) return [];
  const byPath = new AuthoredPathMap<string>();
  for (const path of files) byPath.set(path.slice(path.lastIndexOf('/') + 1), path);
  for (const path of files) byPath.set(path, path);
  const shown = findNodesByType(resolveReferences(await markdownOf(input)), 'image');
  const leftOut = new Set(
    shown.flatMap((node) => {
      if (node.type !== 'image' || supplied?.has(node.url)) return [];
      return byPath.get(node.url) ?? [];
    }),
  );
  if (leftOut.size === 0) return [];
  return [
    `${formatLabel} left out ${leftOut.size} picture(s) in a format it cannot show: ${[...leftOut].join(', ')}.`,
  ];
}

/** The data files a Doc's `{[dataTable src=…]}` references point at. */
function dataReferenceSources(doc: Doc): Set<string> {
  const srcs = new Set<string>();
  const visit = (blocks: readonly Block[]): void => {
    for (const block of blocks) {
      const src = block.templateOverrides?.src;
      if (src && isDataFilePath(src)) srcs.add(src);
      if (block.children) visit(block.children);
    }
  };
  visit(doc.blocks);
  return srcs;
}

/**
 * Lossy-export warnings for `{[dataTable src=…]}` sidecar references: a
 * format that cannot carry the referenced file alongside the document
 * (single-file HTML, EPUB) shows its first rows and a dangling link.
 */
function dataReferenceWarnings(doc: Doc, formatLabel: string): string[] {
  return [...dataReferenceSources(doc)].map(
    (src) =>
      `${formatLabel} cannot embed the data sidecar "${src}"; the export shows its first rows and the link will not resolve outside the source container.`,
  );
}

/**
 * The Markdown with each data reference's first rows embedded under its
 * heading, for a document format: it cannot carry the referenced file, and
 * without this the reference is only a link.
 */
async function markdownWithDataPreview(
  input: NormalizedInput,
  warnings: string[],
): Promise<MarkdownDocument> {
  const markdownDoc = await markdownOf(input);
  if (dataReferenceSources(input.doc).size === 0) return markdownDoc;
  const { materializeDataReferences, DATA_PREVIEW_ROWS } = await import('../data/materialize.js');
  return materializeDataReferences(
    markdownDoc,
    input.container,
    (message) => warnings.push(message),
    { maxRows: DATA_PREVIEW_ROWS },
  );
}

/**
 * The Doc with each data reference's preview rows filled in — what the editor
 * preview and the player show — for formats rendered from the Doc.
 */
async function docWithDataPreview(input: NormalizedInput, warnings: string[]): Promise<Doc> {
  if (dataReferenceSources(input.doc).size === 0) return input.doc;
  const [{ resolveDataReferences }, { defaultDataReaders }] = await Promise.all([
    import('@bendyline/squisq/doc'),
    import('../data/readers.js'),
  ]);
  const { doc, diagnostics } = await resolveDataReferences(input.doc, input.container, {
    readers: defaultDataReaders(),
  });
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity !== 'info') warnings.push(diagnostic.message);
  }
  return doc;
}

async function collectContainerDocxImages(
  container: ContentContainer,
  signal?: AbortSignal,
): Promise<Map<string, { data: ArrayBuffer; contentType: string }>> {
  const images = await collectContainerImages(container, signal, OFFICE_IMAGE_RE);
  const { extToMime } = await import('../shared/images.js');
  return new Map(
    [...images].map(([path, data]) => [
      path,
      { data, contentType: extToMime(path.split('.').pop() ?? '') },
    ]),
  );
}

/** Copy a container and make its primary document match the normalized source. */
async function snapshotContainerWithDocument(
  input: NormalizedInput,
  { signal, limits }: ConvertOptions,
): Promise<ContentContainer> {
  const snapshot = new MemoryContentContainer();
  const entries = await input.container.listFiles();
  for (let index = 0; index < entries.length; index++) {
    if ((index & 63) === 0) signal?.throwIfAborted();
    const entry = entries[index]!;
    const data = await input.container.readFile(entry.path);
    if (data) await snapshot.writeFile(entry.path, new Uint8Array(data), entry.mimeType);
  }
  const documentPath = (await input.container.getDocumentPath()) ?? 'index.md';
  const markdown = stringifyMarkdown(await markdownOf(input), {
    signal,
    limits: markdownLimitsFromConversion(limits),
  });
  await snapshot.writeDocument(markdown, documentPath);
  return snapshot;
}

/** Resolve the player IIFE bundle or throw a helpful missing-dependency error. */
async function requirePlayerScript(options: ConvertOptions, format: string): Promise<string> {
  const script = await options.resolvePlayerScript?.();
  if (!script) {
    throw new ConversionError('missing-dependency', 'HTML export needs a player script.', {
      format,
      hint: "pass resolvePlayerScript, e.g. () => import('@bendyline/squisq-react/standalone-source').then(m => m.PLAYER_BUNDLE)",
    });
  }
  return script;
}

function ok(bytes: Uint8Array, mimeType: string, warnings: string[] = []): ConversionResult {
  // suggestedFilename is filled in by convert() once the baseName is known.
  return { bytes, mimeType, suggestedFilename: '', warnings };
}

/** What a Word file holds that its Markdown can't goes to the conversion's own warnings. */
function docxImportOptions(options: ConvertOptions): BuiltinFormatOptions['docx'] {
  const raw = optionsFor(options, 'docx');
  return {
    ...raw,
    onWarning: (message) => {
      options.onWarning?.(message);
      raw.onWarning?.(message);
    },
  };
}

/**
 * Narrow the untyped per-format escape hatch (`options.formatOptions.pptx`)
 * into the PPTX importer's options. Theme + layout inference default ON;
 * only an explicit `false` disables them.
 */
function pptxImportOptionsFrom(options: ConvertOptions): BuiltinFormatOptions['pptx'] {
  const raw = optionsFor(options, 'pptx');
  return {
    ...raw,
    inferTheme: raw?.inferTheme !== false,
    inferLayouts: raw?.inferLayouts !== false,
  };
}

// ── Definitions ─────────────────────────────────────────────────────

export function defaultFormats(): FormatDefinition[] {
  const md: FormatDefinition = {
    id: 'md',
    templateAnnotationHandling: 'preserved',
    label: 'Markdown',
    mimeType: MIME.md,
    extensions: ['.md', '.markdown'],
    async importDoc(data, options): Promise<MarkdownDocument> {
      const raw = optionsFor(options, 'md').parse ?? {};
      return parseMarkdown(new TextDecoder().decode(data), {
        ...raw,
        signal: options.signal,
        limits: raw.limits ?? markdownLimitsFromConversion(options.limits),
      });
    },
    async exportDoc(input, options): Promise<ConversionResult> {
      const raw = optionsFor(options, 'md').stringify ?? {};
      const text = stringifyMarkdown(await markdownOf(input), {
        ...raw,
        signal: options.signal,
        limits: raw.limits ?? markdownLimitsFromConversion(options.limits),
      });
      return ok(new TextEncoder().encode(text), MIME.md);
    },
  };

  const docx: FormatDefinition = {
    id: 'docx',
    templateAnnotationHandling: 'ignored',
    label: 'Word (DOCX)',
    mimeType: MIME.docx,
    extensions: ['.docx'],
    async importContainer(data, options): Promise<ContentContainer> {
      const { docxToContainer } = await import('../docx/index.js');
      return docxToContainer(data, docxImportOptions(options));
    },
    async importDoc(data, options): Promise<MarkdownDocument> {
      const { docxToMarkdownDoc } = await import('../docx/index.js');
      return docxToMarkdownDoc(data, docxImportOptions(options));
    },
    async exportDoc(input, options): Promise<ConversionResult> {
      const { markdownDocToDocx } = await import('../docx/index.js');
      const raw = optionsFor(options, 'docx');
      const warnings: string[] = [];
      const markdownDoc = await markdownWithDataPreview(input, warnings);
      const containerImages = await collectContainerDocxImages(input.container, options.signal);
      const images = new AuthoredPathMap([...containerImages, ...(raw.images ?? new Map())]);
      const buf = await markdownDocToDocx(markdownDoc, {
        ...raw,
        ...(options.title !== undefined ? { title: options.title } : {}),
        themeId: resolveThemeId(input, options),
        themeRegistry: options.themeRegistry ?? raw.themeRegistry,
        images,
        onWarning: (message) => {
          warnings.push(message);
          raw.onWarning?.(message);
        },
      });
      return ok(await toBytes(buf), MIME.docx, [
        ...markdownFidelityWarnings(markdownDoc, 'docx'),
        ...warnings,
      ]);
    },
  };

  const pdf: FormatDefinition = {
    id: 'pdf',
    templateAnnotationHandling: 'ignored',
    label: 'PDF',
    mimeType: MIME.pdf,
    extensions: ['.pdf'],
    async importContainer(data, options): Promise<ContentContainer> {
      const { pdfToContainer } = await import('../pdf/index.js');
      return pdfToContainer(data, optionsFor(options, 'pdf'));
    },
    async importDoc(data, options): Promise<MarkdownDocument> {
      const { pdfToMarkdownDoc } = await import('../pdf/index.js');
      return pdfToMarkdownDoc(data, optionsFor(options, 'pdf'));
    },
    async exportDoc(input, options): Promise<ConversionResult> {
      const { markdownDocToPdf } = await import('../pdf/index.js');
      const raw = optionsFor(options, 'pdf');
      // PDF export substitutes characters the standard-14 fonts can't encode
      // (emoji/CJK/Cyrillic/…) rather than failing. Route that note into the
      // structured warnings channel instead of letting it hit console.warn.
      const pdfWarnings: string[] = [];
      const markdownDoc = resolveReferences(await markdownWithDataPreview(input, pdfWarnings));
      // Same image sources as DOCX: the container's files, then caller-supplied ones.
      const containerImages = await collectContainerDocxImages(input.container, options.signal);
      const images = new AuthoredPathMap([...containerImages, ...(raw.images ?? new Map())]);
      const buf = await markdownDocToPdf(markdownDoc, {
        ...raw,
        ...(options.title !== undefined ? { title: options.title } : {}),
        themeId: resolveThemeId(input, options),
        themeRegistry: options.themeRegistry ?? raw.themeRegistry,
        images,
        onWarning: (message) => {
          pdfWarnings.push(message);
          raw.onWarning?.(message);
        },
      });
      return ok(await toBytes(buf), MIME.pdf, [
        ...markdownFidelityWarnings(markdownDoc, 'pdf'),
        ...(await leftOutPictureWarnings(input, 'PDF export', PDF_IMAGE_RE, raw.images)),
        ...pdfWarnings,
      ]);
    },
  };

  const pptx: FormatDefinition = {
    id: 'pptx',
    templateAnnotationHandling: 'rendered',
    label: 'PowerPoint (PPTX)',
    mimeType: MIME.pptx,
    extensions: ['.pptx'],
    async importContainer(data, options): Promise<ContentContainer> {
      const { pptxToContainer } = await import('../pptx/index.js');
      return pptxToContainer(data, pptxImportOptionsFrom(options));
    },
    async importDoc(data, options): Promise<MarkdownDocument> {
      const { pptxToMarkdownDoc } = await import('../pptx/index.js');
      return pptxToMarkdownDoc(data, pptxImportOptionsFrom(options));
    },
    async exportDoc(input, options): Promise<ConversionResult> {
      // `docToPptx`, not `markdownDocToPptx`: this format declares
      // `templateAnnotationHandling: 'rendered'`, and only the Doc path
      // materializes template layers. The markdown path segments on H1/H2
      // headings alone, so a deck whose slides are `###` headings came out
      // with entire sections collapsed into one slide.
      const { docToPptx } = await import('../pptx/index.js');
      const raw = optionsFor(options, 'pptx');
      const markdownDoc = await markdownOf(input);
      const containerImages = await collectContainerImages(
        input.container,
        options.signal,
        OFFICE_IMAGE_RE,
      );
      const images = new AuthoredPathMap([...containerImages, ...(raw.images ?? new Map())]);
      const pptxWarnings: string[] = [];
      const doc = await docWithDataPreview(input, pptxWarnings);
      const buf = await docToPptx(doc, {
        ...raw,
        ...(options.title !== undefined ? { title: options.title } : {}),
        themeId: resolveThemeId(input, options),
        themeRegistry: options.themeRegistry ?? raw.themeRegistry,
        images,
        onWarning: (message) => {
          pptxWarnings.push(message);
          raw.onWarning?.(message);
        },
      });
      return ok(await toBytes(buf), MIME.pptx, [
        ...markdownFidelityWarnings(markdownDoc, 'pptx'),
        ...pptxWarnings,
      ]);
    },
  };

  const xlsx: FormatDefinition = {
    id: 'xlsx',
    // Not 'ignored': a `{[dataTable sheet=… anchor=…]}` annotation decides which
    // worksheet a table lands on and at which cell, so annotations demonstrably
    // affect the exported result.
    templateAnnotationHandling: 'preserved',
    label: 'Excel (XLSX)',
    mimeType: MIME.xlsx,
    extensions: ['.xlsx'],
    async importContainer(data, options): Promise<ContentContainer> {
      const { xlsxToContainer } = await import('../xlsx/index.js');
      return xlsxToContainer(data, optionsFor(options, 'xlsx'));
    },
    async importDoc(data, options): Promise<MarkdownDocument> {
      const { xlsxToMarkdownDoc } = await import('../xlsx/index.js');
      return xlsxToMarkdownDoc(data, optionsFor(options, 'xlsx'));
    },
    async exportDoc(input, options): Promise<ConversionResult> {
      const { markdownDocToXlsx } = await import('../xlsx/index.js');
      const { materializeDataReferences } = await import('../data/materialize.js');
      const warnings: string[] = [];
      // A `{[dataTable src=…]}` reference has no inline table and would
      // silently vanish from a tables-only export — resolve it to the FULL
      // source table first (values only; sidecar formulas warn).
      const markdownDoc = await materializeDataReferences(
        await markdownOf(input),
        input.container,
        (message) => warnings.push(message),
      );
      // XLSX fidelity is tables-only: `table` nodes become worksheets and
      // headings name them, but every other block (prose, lists, images,
      // code, …) is dropped. Count those and warn honestly.
      const omitted = countNonTableBlocks(markdownDoc.children);
      if (omitted > 0) {
        warnings.push(`XLSX export is tables-only; ${omitted} non-table block(s) were omitted.`);
      }
      const raw = optionsFor(options, 'xlsx');
      const blob = await markdownDocToXlsx(markdownDoc, {
        ...raw,
        ...(options.title !== undefined ? { title: options.title } : {}),
        // Placement problems (a bad anchor, overlapping regions) degrade rather
        // than throw, so they have to reach the caller as conversion warnings.
        onWarning: (message) => {
          warnings.push(message);
          raw.onWarning?.(message);
        },
      });
      return ok(await toBytes(blob), MIME.xlsx, warnings);
    },
  };

  const csv: FormatDefinition = {
    id: 'csv',
    templateAnnotationHandling: 'ignored',
    label: 'CSV',
    mimeType: MIME.csv,
    extensions: ['.csv'],
    async importContainer(data, options): Promise<ContentContainer> {
      const { csvToContainer } = await import('../csv/index.js');
      return csvToContainer(data, optionsFor(options, 'csv'));
    },
    async importDoc(data, options): Promise<MarkdownDocument> {
      const { csvToMarkdownDoc } = await import('../csv/index.js');
      return csvToMarkdownDoc(data, optionsFor(options, 'csv'));
    },
    async exportDoc(input, options): Promise<ConversionResult> {
      const { markdownDocToCsv } = await import('../csv/index.js');
      const { materializeDataReferences } = await import('../data/materialize.js');
      const warnings: string[] = [];
      const markdownDoc = await materializeDataReferences(
        await markdownOf(input),
        input.container,
        (message) => warnings.push(message),
      );
      const raw = optionsFor(options, 'csv');
      const tableCount = findNodesByType(markdownDoc, 'table').length;
      if (tableCount === 0) warnings.push('CSV export found no table to export.');
      if (tableCount > 1 && raw.tableIndex === undefined) {
        warnings.push(
          `Document has ${tableCount} tables; CSV export emitted only the first. Use the csv converter's tableIndex option to select another.`,
        );
      }
      const text = markdownDocToCsv(markdownDoc, raw);
      return ok(new TextEncoder().encode(text), MIME.csv, warnings);
    },
  };

  const html: FormatDefinition = {
    id: 'html',
    templateAnnotationHandling: 'rendered',
    label: 'HTML (single file)',
    mimeType: MIME.html,
    extensions: ['.html', '.htm'],
    async importDoc(data, options): Promise<MarkdownDocument> {
      const { htmlToMarkdownDoc } = await import('../html/index.js');
      const { images, ...raw } = optionsFor(options, 'html');
      // A Map is the export half of the shared bag, not an import policy.
      return htmlToMarkdownDoc(data, {
        ...raw,
        ...(typeof images === 'object' ? {} : { images }),
      });
    },
    // No importContainer: an HTML file carries no image files to extract, and
    // each `<img src>` is kept as written.
    async exportDoc(input, options): Promise<ConversionResult> {
      const { images: suppliedImages, ...raw } = optionsFor(options, 'html');
      // A policy or resolver is the import half of the shared bag, not image bytes.
      const extraImages = typeof suppliedImages === 'object' ? suppliedImages : undefined;
      const warnings = await leftOutPictureWarnings(
        input,
        'HTML export',
        IMAGE_ASSET_RE,
        extraImages,
      );
      const doc = await docWithDataPreview(input, warnings);
      if (raw.playerScriptPath) {
        const { generateExternalHtml } = await import('../html/index.js');
        const htmlText = generateExternalHtml(doc, {
          ...raw,
          playerScriptPath: raw.playerScriptPath,
          title: titleOf(input, options, raw),
          mode: raw.mode ?? 'static',
          themeId: resolveThemeId(input, options),
          themeRegistry: options.themeRegistry ?? raw.themeRegistry,
        });
        return ok(new TextEncoder().encode(htmlText), MIME.html, warnings);
      }

      const playerScript = await requirePlayerScript(options, 'html');
      const { docToHtml } = await import('../html/index.js');
      const containerImages = await collectContainerImages(input.container, options.signal);
      const media = await collectContainerAssets(
        input.container,
        MEDIA_ASSET_RE,
        options.signal,
        false,
      );
      const images = new Map([...containerImages, ...media, ...(extraImages ?? new Map())]);
      const htmlText = docToHtml(doc, {
        ...raw,
        playerScript,
        images,
        audio: new Map([...media, ...(raw.audio ?? new Map())]),
        title: titleOf(input, options, raw),
        mode: raw.mode ?? 'static',
        themeId: resolveThemeId(input, options),
        themeRegistry: options.themeRegistry ?? raw.themeRegistry,
      });
      return ok(new TextEncoder().encode(htmlText), MIME.html, [
        ...dataReferenceWarnings(input.doc, 'Single-file HTML'),
        ...warnings,
      ]);
    },
  };

  const htmlzip: FormatDefinition = {
    id: 'htmlzip',
    templateAnnotationHandling: 'rendered',
    label: 'HTML (ZIP archive)',
    mimeType: MIME.zip,
    extensions: ['.html.zip'],
    async exportDoc(input, options): Promise<ConversionResult> {
      const playerScript = await requirePlayerScript(options, 'htmlzip');
      const { docToHtmlZip } = await import('../html/index.js');
      const raw = optionsFor(options, 'htmlzip');
      const containerImages = await collectContainerImages(input.container, options.signal);
      const media = await collectContainerAssets(
        input.container,
        MEDIA_ASSET_RE,
        options.signal,
        false,
      );
      // Data sidecars ride into the archive at their exact container paths
      // (no basename flattening) so `{[dataTable src=…]}` body links resolve
      // after unzip.
      const containerData = await collectContainerAssets(
        input.container,
        DATA_ASSET_RE,
        options.signal,
        false,
      );
      const images = new Map([
        ...containerImages,
        ...containerData,
        ...media,
        ...(raw.images ?? new Map()),
      ]);
      const warnings = await leftOutPictureWarnings(
        input,
        'HTML export',
        IMAGE_ASSET_RE,
        raw.images,
      );
      const doc = await docWithDataPreview(input, warnings);
      const blob = await docToHtmlZip(doc, {
        ...raw,
        playerScript,
        images,
        audio: new Map([...media, ...(raw.audio ?? new Map())]),
        title: titleOf(input, options, raw),
        mode: raw.mode ?? 'static',
        themeId: resolveThemeId(input, options),
        themeRegistry: options.themeRegistry ?? raw.themeRegistry,
      });
      return ok(await toBytes(blob), MIME.zip, warnings);
    },
  };

  const epub: FormatDefinition = {
    id: 'epub',
    templateAnnotationHandling: 'ignored',
    label: 'EPUB',
    mimeType: MIME.epub,
    extensions: ['.epub'],
    async exportDoc(input, options): Promise<ConversionResult> {
      const { markdownDocToEpub } = await import('../epub/index.js');
      const raw = optionsFor(options, 'epub');
      const warnings: string[] = [];
      const markdownDoc = await markdownWithDataPreview(input, warnings);
      const containerImages = await collectContainerImages(input.container, options.signal);
      const images = new AuthoredPathMap([...containerImages, ...(raw.images ?? new Map())]);
      const buf = await markdownDocToEpub(markdownDoc, {
        ...raw,
        title: titleOf(input, options, raw),
        themeId: resolveThemeId(input, options),
        themeRegistry: options.themeRegistry ?? raw.themeRegistry,
        images,
      });
      return ok(await toBytes(buf), MIME.epub, [
        ...markdownFidelityWarnings(markdownDoc, 'epub'),
        ...(await leftOutPictureWarnings(input, 'EPUB export', IMAGE_ASSET_RE, raw.images)),
        ...dataReferenceWarnings(input.doc, 'EPUB'),
        ...warnings,
      ]);
    },
  };

  const dbk: FormatDefinition = {
    id: 'dbk',
    templateAnnotationHandling: 'preserved',
    label: 'Squisq container (DBK)',
    mimeType: MIME.zip,
    extensions: ['.dbk', '.zip'],
    async importContainer(data, options): Promise<ContentContainer> {
      const { zipToContainer } = await import('../container/index.js');
      return zipToContainer(data, optionsFor(options, 'dbk'));
    },
    async exportDoc(input, options): Promise<ConversionResult> {
      const { containerToZip } = await import('../container/index.js');
      const blob = await containerToZip(
        await snapshotContainerWithDocument(input, options),
        optionsFor(options, 'dbk'),
      );
      return ok(await toBytes(blob), MIME.zip);
    },
  };

  return [md, docx, pdf, pptx, xlsx, csv, html, htmlzip, epub, dbk];
}
