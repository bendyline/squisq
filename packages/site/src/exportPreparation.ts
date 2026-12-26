import {
  buildPreviewDoc,
  docToMarkdown,
  markdownToDoc,
  resolveAudioMapping,
  readableDoc,
} from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import type { MarkdownDocument } from '@bendyline/squisq/markdown';
import type { Doc, MediaProvider } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { resolveVideoDurations } from '@bendyline/squisq-react';
import { applyTransform, extractDocImages } from '@bendyline/squisq/transform';
import { withDataPreviews } from './exportDiagrams';
import type { ExportWarningHandler } from './exportHelpers';

export interface ExportPreparationOptions {
  transformStyle?: string;
  themeId?: string;
  /** Plain semantic exports deliberately preserve the authored markdown. */
  applyTransform?: boolean;
}

/** Where a document's own files are, for an export that plays or draws them. */
export interface RenderedDocFiles {
  workspaceContainer?: ContentContainer | null;
  mediaProvider?: MediaProvider | null;
  onWarning?: ExportWarningHandler;
}

function applyExportOptions(doc: Doc, options: ExportPreparationOptions): Doc {
  if (options.applyTransform !== false && options.transformStyle) {
    doc = applyTransform(doc, options.transformStyle, {
      themeId: options.themeId || undefined,
      images: extractDocImages(doc.blocks),
    }).doc;
  }
  if (options.themeId && doc.themeId !== options.themeId) {
    doc = { ...doc, themeId: options.themeId };
  }
  return doc;
}

function prepareDocFromMarkdown(
  markdown: MarkdownDocument,
  options: ExportPreparationOptions,
): Doc {
  return applyExportOptions(markdownToDoc(markdown), options);
}

/** Prepare the Doc the PowerPoint export renders. */
export function prepareExportDoc(source: string, options: ExportPreparationOptions = {}): Doc {
  return prepareDocFromMarkdown(parseMarkdown(source), options);
}

/**
 * The Doc a player export renders, with what lives in the document's files read
 * in. Each block is held open for the videos it plays (measured through
 * `mediaProvider`) before the narration timing goes on, so a recorded take has
 * the last word; data references get their preview rows.
 */
export async function prepareRenderedDoc(
  markdown: MarkdownDocument,
  { workspaceContainer, mediaProvider, onWarning }: RenderedDocFiles,
): Promise<Doc> {
  const timed = await resolveVideoDurations(markdownToDoc(markdown), {
    provider: mediaProvider ?? null,
  });
  if (!workspaceContainer) return timed;
  return withDataPreviews(
    await resolveAudioMapping(timed, workspaceContainer),
    workspaceContainer,
    onWarning,
  );
}

/**
 * Prepare the slides a video export plays: the ones the editor's Video preview
 * shows.
 *
 * Narration deliberately precedes visual transforms: transformed slides then
 * inherit the recorded block timings instead of being paced from reading-time
 * estimates, and the MP4 audio timeline receives the full narration duration.
 * Throws when a saved presentation no longer fits the text.
 */
export async function prepareVideoExportDoc(
  source: string,
  options: ExportPreparationOptions = {},
  workspaceContainer?: ContentContainer | null,
  mediaProvider?: MediaProvider | null,
): Promise<Doc> {
  const doc = applyExportOptions(
    await prepareRenderedDoc(parseMarkdown(source), { workspaceContainer, mediaProvider }),
    options,
  );

  // A take anchored to the whole document is timed against every block.
  const narrated = !!doc.documentMedia?.some((clip) => clip.anchor === 'document');
  const slides = buildPreviewDoc(doc, { omitUntouchedPlaceholders: !narrated });
  const invalid = slides.diagnostics?.find((item) => item.code === 'presentation-invalid');
  if (invalid) throw new Error(invalid.message);
  const narrationEnd = (doc.audio?.segments ?? []).reduce(
    (end, segment) => Math.max(end, segment.startTime + segment.duration),
    0,
  );
  return {
    ...slides,
    // Narration may outlast the slides.
    duration: Math.max(slides.duration, narrationEnd),
    // The projection's placeholder segment stands for no file. A saved
    // presentation's clock segment stays: its slides are timed against it.
    audio: slides.presentationApplied ? slides.audio : doc.audio,
  };
}

/** Prepare markdown-based formats while allowing plain HTML to stay lossless. */
export function prepareExportMarkdown(
  source: string,
  options: ExportPreparationOptions = {},
): MarkdownDocument {
  const markdown = parseMarkdown(source);
  const prepared =
    options.applyTransform === false || !options.transformStyle
      ? markdown
      : docToMarkdown(readableDoc(prepareDocFromMarkdown(markdown, options)));
  if (!options.themeId) return prepared;
  return {
    ...prepared,
    frontmatter: { ...(prepared.frontmatter ?? {}), 'squisq-theme': options.themeId },
  };
}

function normalizeDocumentPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

/**
 * Build a workspace reader whose entry document is the live editor buffer.
 * Sibling documents still come from storage, but an unsaved entry can never be
 * silently replaced with its last persisted version during linked export.
 */
export function createEntryAwareDocumentReader(
  container: ContentContainer,
  entryPath: string,
  currentMarkdown: string,
): (path: string) => Promise<string | null> {
  const normalizedEntry = normalizeDocumentPath(entryPath);
  const decoder = new TextDecoder();
  return async (path: string) => {
    if (normalizeDocumentPath(path) === normalizedEntry) return currentMarkdown;
    const data = await container.readFile(path);
    return data ? decoder.decode(data) : null;
  };
}
