/**
 * readInput
 *
 * Unified input reader for the CLI. Accepts a path to a markdown file, a JSON
 * Doc file, a `.zip`/`.dbk` container, a folder, or any importable binary
 * format (`.docx`/`.pptx`/`.pdf`/`.xlsx`/`.csv`/`.html`/`.htm`) and always
 * resolves it to a fully-populated {@link ReadInputResult}: a `Doc`, a
 * `ContentContainer` holding the document + any bundled media, the parsed
 * `MarkdownDocument` when the source was markdown-shaped, and the detected
 * `sourceFormat`.
 *
 * Binary formats are dispatched through the shared format registry's importer
 * (preferring `importContainer`, falling back to `importDoc`); every path
 * derives the `Doc` via `markdownToDoc()` when the source is markdown-shaped.
 */

import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { mediaKindForUrl, parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
import type { MarkdownDocument } from '@bendyline/squisq/markdown';
import {
  hasPaperDirectives,
  markdownToDoc,
  resolveAudioMapping,
  resolveDataReferences,
  withoutPaperDirectives,
} from '@bendyline/squisq/doc';
import { resolveMediaSchedule, validateDocSchema } from '@bendyline/squisq/schemas';
import type { Doc, DocDiagnostic, DocSchemaIssue } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { zipToContainer } from '@bendyline/squisq-formats/container';
import { collectImagePaths } from '@bendyline/squisq-formats/html';
import { defaultRegistry } from '@bendyline/squisq-formats';
import type { ConvertOptions, FormatId } from '@bendyline/squisq-formats';
import type { DocxTrackedChanges } from '@bendyline/squisq-formats/docx';
import { mediaPathCandidates, stripUrlSuffix } from './containerMedia.js';
import { MAX_RENDER_MEDIA_FILES, MAX_RENDER_MEDIA_TOTAL_BYTES, mib } from './mediaBudget.js';

export interface ReadInputResult {
  /** The resolved document. Always present. */
  doc: Doc;
  /** Virtual file system holding the document plus any bundled media. */
  container: ContentContainer;
  /**
   * The parsed markdown document. Present when the source was markdown-shaped
   * (`.md`, container/folder markdown, or a binary format imported as
   * markdown); absent for JSON-Doc input.
   */
  markdownDoc?: MarkdownDocument;
  /** Detected source format id (registry id, or `md`/`json`/`dbk`/`folder`). */
  sourceFormat: FormatId;
  /**
   * What was wrong with the files beside the document (data tables, recordings,
   * skipped audio), and what reading an office file left out.
   */
  diagnostics: DocDiagnostic[];
}

export interface ReadInputOptions {
  /** Cancel filesystem traversal, import, or audio resolution at a bounded boundary. */
  signal?: AbortSignal;
  /**
   * Infer a Squisq theme from an OOXML source's theme part (PPTX today).
   * Default true — the importer carries it as frontmatter.
   */
  inferTheme?: boolean;
  /** Derive custom layout templates from PPTX slide layouts. Default true. */
  inferLayouts?: boolean;
  /**
   * Split each XLSX worksheet into its contiguous data islands, one anchored
   * block per island. Default true.
   */
  xlsxRegions?: boolean;
  /** Emit the companion formulas table for XLSX regions that have one. Default true. */
  xlsxFormulas?: boolean;
  /** Read a Word file's page setup, styles, sections and contents tables too. Default false. */
  keepPaper?: boolean;
  /** What to do with a Word file's tracked changes. Default `accept`. */
  trackedChanges?: DocxTrackedChanges;
}

/** The code of a note about something an office file holds that its Markdown doesn't. */
export const IMPORT_LOSS = 'import-loss';

/** Schema failure carrying diagnostics suitable for `squisq validate --json`. */
export class DocInputValidationError extends Error {
  readonly diagnostics: DocDiagnostic[];
  readonly issues: DocSchemaIssue[];

  constructor(source: string, issues: DocSchemaIssue[]) {
    const detail = issues.map(formatSchemaIssueForError).join('; ');
    super(`${source} is not a valid squisq Doc: ${detail}`);
    this.name = 'DocInputValidationError';
    this.issues = issues;
    this.diagnostics = issues.map((issue) => ({
      severity: 'error',
      code: 'invalid-doc-schema',
      message: `${issue.path} ${issue.message}`,
    }));
  }
}

function formatSchemaIssueForError(issue: DocSchemaIssue): string {
  if (issue.path === '$') {
    const got = /\(got ([^)]+)\)/.exec(issue.message)?.[1] ?? 'an invalid value';
    return `expected a JSON object, got ${got}`;
  }
  return `"${issue.path}" ${issue.message}`;
}

/** MIME type lookup by extension (common content types) */
const MIME_TYPES: Record<string, string> = {
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

/**
 * Binary extensions dispatched through the registry importer. `.md`, `.zip`,
 * `.dbk`, and `.json` are intentionally excluded — they have dedicated paths
 * that also detect bundled media / doc.json.
 */
const IMPORTER_EXTS = ['.docx', '.pptx', '.pdf', '.xlsx', '.csv', '.html', '.htm'];

function mimeFromExt(filePath: string): string {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Recursively walk a directory and return all file paths (relative to root).
 */
async function walkDir(root: string, prefix = '', signal?: AbortSignal): Promise<string[]> {
  throwIfAborted(signal);
  const entries = await readdir(root, { withFileTypes: true });
  throwIfAborted(signal);
  const paths: string[] = [];

  for (const entry of entries) {
    throwIfAborted(signal);
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      paths.push(...(await walkDir(join(root, entry.name), relPath, signal)));
    } else if (entry.isFile()) {
      paths.push(relPath);
    }
  }

  return paths;
}

/**
 * Read input from a file path (markdown, JSON Doc, ZIP/DBK container, folder,
 * or an importable binary format) and resolve it to a populated
 * {@link ReadInputResult}.
 */
export async function readInput(
  inputPath: string,
  options?: ReadInputOptions,
): Promise<ReadInputResult> {
  throwIfAborted(options?.signal);
  const result = await readInputRaw(inputPath, options);
  throwIfAborted(options?.signal);
  assertValidDoc(result.doc, inputPath);
  const { doc, diagnostics } = await resolveContainerContent(
    result.doc,
    result.container,
    options?.signal,
  );
  throwIfAborted(options?.signal);
  assertValidDoc(doc, inputPath);
  return { ...result, doc, diagnostics: [...result.diagnostics, ...diagnostics] };
}

/** Fill in what a document's container holds for it: narration and data tables. */
async function resolveContainerContent(
  source: Doc,
  container: ContentContainer,
  signal?: AbortSignal,
): Promise<{ doc: Doc; diagnostics: DocDiagnostic[] }> {
  // Audio rides in the container: a document-anchored narration take
  // (`{[audio src=… anchor=document]}` + timing sidecar) re-times the
  // block timeline, and per-block audio files map into segments — so
  // `squisq convert`/`video` exports pace exactly like the editor preview.
  const audioDoc = await resolveAudioMapping(source, container);
  throwIfAborted(signal);
  // Data sidecars ride in the container too: `{[dataTable src=…]}` blocks
  // resolve to bounded table previews, matching the editor preview. Failures
  // degrade to diagnostics inside the resolver, never a throw.
  const { defaultDataReaders } = await import('@bendyline/squisq-formats/data');
  const { doc, diagnostics } = await resolveDataReferences(audioDoc, container, {
    readers: defaultDataReaders(),
  });
  const known = new Set(source.diagnostics);
  const aboutAudio = (audioDoc.diagnostics ?? []).filter((item) => !known.has(item));
  return { doc, diagnostics: [...aboutAudio, ...diagnostics] };
}

/**
 * The Doc a rendered output (video, GIF, image) draws: `readInput`'s own, or
 * one read again from the Markdown when the author turned automatic templates
 * off, or wrote what only pages can show. Both hold the narration and data
 * tables of the container.
 */
export async function docForRender(
  input: ReadInputResult,
  options: { autoTemplates?: boolean },
): Promise<Doc> {
  const { markdownDoc } = input;
  if (!markdownDoc) return input.doc;
  if (options.autoTemplates !== false && !hasPaperDirectives(markdownDoc)) return input.doc;
  // The cover's title may come from the file name, which only `readInput` knows.
  const source = markdownToDoc(withoutPaperDirectives(markdownDoc), {
    autoTemplates: options.autoTemplates,
  });
  const { startBlock } = input.doc;
  const { doc } = await resolveContainerContent(
    startBlock ? { ...source, startBlock } : source,
    input.container,
  );
  return doc;
}

/** What an output of `inputPath` is called: the input's name, without a file's extension. */
export async function inputBaseName(inputPath: string): Promise<string> {
  const name = basename(inputPath);
  const info = await stat(inputPath).catch(() => null);
  return info?.isDirectory() ? name : basename(name, extname(name));
}

async function readInputRaw(
  inputPath: string,
  options?: ReadInputOptions,
): Promise<ReadInputResult> {
  throwIfAborted(options?.signal);
  const info = await stat(inputPath);
  throwIfAborted(options?.signal);

  if (info.isDirectory()) {
    return readFolder(inputPath, options?.signal);
  }

  const ext = extname(inputPath).toLowerCase();
  if (ext === '.zip' || ext === '.dbk') {
    return readContainer(inputPath, options?.signal);
  }

  if (ext === '.json') {
    return readDocJsonFile(inputPath, options?.signal);
  }

  if (IMPORTER_EXTS.includes(ext)) {
    const def = defaultRegistry().byExtension(ext);
    if (def && (def.importContainer || def.importDoc)) {
      return readViaImporter(inputPath, def, options);
    }
  }

  // Default: treat as a markdown file
  return readMarkdownFile(inputPath, options?.signal);
}

/** Read a file into an ArrayBuffer (a fresh copy, not a Buffer view). */
async function readArrayBuffer(filePath: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const data = await readBinaryFile(filePath, signal);
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

async function readBinaryFile(filePath: string, signal?: AbortSignal): Promise<Uint8Array> {
  throwIfAborted(signal);
  try {
    const data = await readFile(filePath, { signal });
    throwIfAborted(signal);
    return data;
  } catch (error: unknown) {
    throwIfAborted(signal);
    throw error;
  }
}

/** Read a text file. TextDecoder drops a byte-order mark, as reading from a container does. */
async function readUtf8File(filePath: string, signal?: AbortSignal): Promise<string> {
  return new TextDecoder().decode(await readBinaryFile(filePath, signal));
}

async function readMarkdownFile(filePath: string, signal?: AbortSignal): Promise<ReadInputResult> {
  const content = await readUtf8File(filePath, signal);
  const markdownDoc = parseMarkdown(content);
  const doc = markdownToDoc(markdownDoc, { fileName: basename(filePath) });
  const { container, diagnostics } = await buildBareMarkdownContainer(
    filePath,
    content,
    doc,
    signal,
  );
  return { doc, container, markdownDoc, sourceFormat: 'md', diagnostics };
}

/**
 * Build the same useful container shape for a bare markdown file that folder
 * and DBK inputs already provide. Only authored references, conventional
 * timing sidecars, and immediate sibling narration files are admitted; this
 * avoids sweeping an arbitrary source directory (for example a repository
 * root) into memory. Narration files the document does not name are read within
 * the render limits and skipped past them.
 */
async function buildBareMarkdownContainer(
  filePath: string,
  content: string,
  doc: Doc,
  signal?: AbortSignal,
): Promise<{ container: MemoryContentContainer; diagnostics: DocDiagnostic[] }> {
  const container = new MemoryContentContainer();
  await container.writeDocument(content, basename(filePath));
  throwIfAborted(signal);

  const refs = collectAuthoredAssetRefs(content, doc);
  const root = dirname(resolve(filePath));

  // Preserve the long-standing sibling-audio discovery behavior of folder
  // inputs without copying unrelated files from the whole directory tree.
  const siblingAudio = new Set<string>();
  for (const entry of await readdir(root, { withFileTypes: true })) {
    throwIfAborted(signal);
    // `take #1.mp3` is a file name, not a URL with a fragment.
    const isAudio = mediaKindForUrl(entry.name.replace(/[?#]/g, '_')) === 'audio';
    if (entry.isFile() && isAudio) siblingAudio.add(entry.name);
  }

  // Narration mapping recognizes both a consolidated timing.json and
  // per-file `<audio>.timing.json` sidecars.
  refs.add('timing.json');
  for (const ref of [...refs]) {
    const path = stripUrlSuffix(ref);
    if (mediaKindForUrl(path) === 'audio' || /\.(?:webm|mp4)$/i.test(path)) {
      refs.add(`${path}.timing.json`);
    }
  }
  for (const name of siblingAudio) refs.add(`${name}.timing.json`);

  const rootReal = await realpath(root);
  const loaded = new Set<string>();
  let totalBytes = 0;
  const skipped: string[] = [];
  for (const ref of [...refs, ...siblingAudio]) {
    throwIfAborted(signal);
    const asset = await findSiblingAsset(root, rootReal, ref);
    if (!asset || loaded.has(asset.path)) continue;
    if (
      !refs.has(ref) &&
      (loaded.size >= MAX_RENDER_MEDIA_FILES ||
        totalBytes + asset.size > MAX_RENDER_MEDIA_TOTAL_BYTES)
    ) {
      skipped.push(asset.path);
      continue;
    }
    const data = await readBinaryFile(asset.real, signal);
    await container.writeFile(asset.path, data, mimeFromExt(asset.path));
    loaded.add(asset.path);
    totalBytes += data.byteLength;
  }

  const diagnostics: DocDiagnostic[] = skipped.length
    ? [
        {
          severity: 'info',
          code: 'sibling-audio-skipped',
          message:
            `Left out audio files the document does not name, past the limit of ` +
            `${mib(MAX_RENDER_MEDIA_TOTAL_BYTES)} and ${MAX_RENDER_MEDIA_FILES} files: ` +
            skipped.join(', '),
        },
      ]
    : [];
  return { container, diagnostics };
}

/** The file under `root` that an authored reference names, if there is one. */
async function findSiblingAsset(
  root: string,
  rootReal: string,
  authoredRef: string,
): Promise<{ path: string; real: string; size: number } | null> {
  for (const path of mediaPathCandidates(authoredRef)) {
    const absolute = resolve(root, ...path.split('/'));
    if (!isContainedPath(root, absolute)) continue;
    try {
      const real = await realpath(absolute);
      if (!isContainedPath(rootReal, real)) continue;
      const info = await stat(real);
      if (info.isFile()) return { path, real, size: info.size };
    } catch (error: unknown) {
      if (!isMissingFileError(error)) throw error;
    }
  }
  return null;
}

function collectAuthoredAssetRefs(content: string, doc: Doc): Set<string> {
  const refs = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value.trim()) refs.add(value.trim());
  };

  const scanObject = (value: unknown, seen = new Set<object>()): void => {
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) scanObject(item, seen);
      return;
    }
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (
        typeof item === 'string' &&
        ['src', 'url', 'heroSrc', 'posterSrc', 'staticSrc', 'videoSrc', 'imageSrc'].includes(key)
      ) {
        add(item);
      } else {
        scanObject(item, seen);
      }
    }
  };
  scanObject(doc);
  // What the render page draws, pictures named in the frontmatter included.
  for (const path of collectImagePaths(doc)) add(path);

  for (const segment of doc.audio.segments) add(segment.src);
  for (const clip of resolveMediaSchedule(doc)) add(clip.src);

  // Raw HTML media, CSS font/image URLs, markdown destinations, and Squisq
  // annotations are all legal authoring paths. The filesystem confinement
  // check below remains authoritative for every extracted spelling.
  const patterns = [
    /\b(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi,
    /\b(?:src|audio|video|image|font)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s}\]]+))/gi,
    /\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)/gi,
    /!?\[[^\]]*\]\(\s*<?([^\s)>]+)>?/g,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content))) add(match.slice(1).find(Boolean));
  }

  return refs;
}

function isContainedPath(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    ((error as { code?: unknown }).code === 'ENOENT' ||
      (error as { code?: unknown }).code === 'ENOTDIR')
  );
}

function assertValidDoc(value: unknown, source: string): asserts value is Doc {
  const issues = validateDocSchema(value);
  if (issues.length > 0) throw new DocInputValidationError(source, issues);
}

/**
 * Parse and validate a Doc JSON payload.
 *
 * A malformed file fails here, with the field named. A bad `duration` would
 * otherwise reach ffmpeg as `adelay=NaN`.
 *
 * Validation is delegated to the canonical runtime schema in
 * `@bendyline/squisq/schemas`, so JSON input receives the same structural
 * contract as every other normalized CLI input.
 *
 * @param content - Raw JSON text.
 * @param source - Path/label used in error messages.
 */
export function parseDocJson(content: string, source: string): Doc {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${source} is not valid JSON: ${detail}`);
  }

  assertValidDoc(parsed, source);
  return parsed;
}

/**
 * Read a standalone Doc JSON file. The container is empty (no media bundled);
 * callers should populate it or set basePath for media resolution.
 */
async function readDocJsonFile(filePath: string, signal?: AbortSignal): Promise<ReadInputResult> {
  const content = await readUtf8File(filePath, signal);
  const doc = parseDocJson(content, filePath);
  const container = new MemoryContentContainer();
  return { doc, container, sourceFormat: 'json', diagnostics: [] };
}

/**
 * Dispatch an importable binary format (docx/pptx/pdf/…) through the registry
 * importer. Prefers `importContainer` (extracts media alongside the markdown),
 * falling back to `importDoc` wrapped in a fresh container.
 */
async function readViaImporter(
  filePath: string,
  def: import('@bendyline/squisq-formats').FormatDefinition,
  options?: ReadInputOptions,
): Promise<ReadInputResult> {
  const signal = options?.signal;
  throwIfAborted(signal);
  const buffer = await readArrayBuffer(filePath, signal);
  const diagnostics: DocDiagnostic[] = [];
  const convertOptions: ConvertOptions = {
    signal,
    onWarning: (message) => diagnostics.push({ severity: 'info', code: IMPORT_LOSS, message }),
    formatOptions: {
      [def.id]: {
        inferTheme: options?.inferTheme !== false,
        inferLayouts: options?.inferLayouts !== false,
        regions: options?.xlsxRegions !== false,
        formulas: options?.xlsxFormulas !== false,
        keepPaper: options?.keepPaper,
        trackedChanges: options?.trackedChanges,
      },
    },
  };

  let container: ContentContainer;
  let markdownDoc: MarkdownDocument;
  if (def.importContainer) {
    throwIfAborted(signal);
    container = await def.importContainer(buffer, convertOptions);
    throwIfAborted(signal);
    const text = await container.readDocument();
    throwIfAborted(signal);
    markdownDoc = text ? parseMarkdown(text) : { type: 'document', children: [] };
  } else {
    // importDoc is guaranteed present by the caller's guard.
    throwIfAborted(signal);
    markdownDoc = await def.importDoc!(buffer, convertOptions);
    throwIfAborted(signal);
    const mem = new MemoryContentContainer();
    await mem.writeDocument(stringifyMarkdown(markdownDoc));
    throwIfAborted(signal);
    container = mem;
  }

  return {
    doc: markdownToDoc(markdownDoc, { fileName: basename(filePath) }),
    container,
    markdownDoc,
    sourceFormat: def.id,
    diagnostics,
  };
}

/**
 * Known filenames for Doc JSON inside containers and folders.
 * Checked in priority order before falling back to markdown discovery.
 */
const DOC_JSON_NAMES = ['doc.json', 'story.json'];

/** Resolve a container that may hold either a doc.json or a markdown document. */
async function resolveContainer(
  container: ContentContainer,
  sourceFormat: FormatId,
  missingMessage: string,
  signal?: AbortSignal,
  coverFileName?: string,
): Promise<ReadInputResult> {
  // Check for Doc JSON first.
  for (const name of DOC_JSON_NAMES) {
    throwIfAborted(signal);
    const jsonData = await container.readFile(name);
    throwIfAborted(signal);
    if (jsonData) {
      const doc = parseDocJson(new TextDecoder().decode(jsonData), name);
      return { doc, container, sourceFormat, diagnostics: [] };
    }
  }

  throwIfAborted(signal);
  const markdown = await container.readDocument();
  throwIfAborted(signal);
  if (!markdown) {
    throw new Error(missingMessage);
  }

  const markdownDoc = parseMarkdown(markdown);
  return {
    doc: markdownToDoc(markdownDoc, { fileName: coverFileName }),
    container,
    markdownDoc,
    sourceFormat,
    diagnostics: [],
  };
}

async function readContainer(filePath: string, signal?: AbortSignal): Promise<ReadInputResult> {
  throwIfAborted(signal);
  const container = await zipToContainer(await readArrayBuffer(filePath, signal));
  throwIfAborted(signal);
  return resolveContainer(
    container,
    'dbk',
    `No markdown document or doc.json found in container: ${filePath}`,
    signal,
    basename(filePath),
  );
}

async function readFolder(dirPath: string, signal?: AbortSignal): Promise<ReadInputResult> {
  throwIfAborted(signal);
  const container = new MemoryContentContainer();
  const files = await walkDir(dirPath, '', signal);
  throwIfAborted(signal);

  for (const relPath of files) {
    throwIfAborted(signal);
    const absPath = join(dirPath, relPath);
    const data = await readBinaryFile(absPath, signal);
    throwIfAborted(signal);
    await container.writeFile(
      relPath,
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      mimeFromExt(relPath),
    );
    throwIfAborted(signal);
  }

  return resolveContainer(
    container,
    'folder',
    `No markdown document or doc.json found in folder: ${dirPath}`,
    signal,
    basename(dirPath),
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason !== undefined) throw signal.reason;
  const error = new Error('Input reading was cancelled');
  error.name = 'AbortError';
  throw error;
}
