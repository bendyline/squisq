/**
 * HTML Export Module — @bendyline/squisq-formats/html
 *
 * Exports squisq documents as self-contained HTML files or ZIP archives.
 *
 * Two export modes:
 *
 * 1. **Single HTML** (`docToHtml`) — Everything embedded in one file:
 *    - SquisqPlayer IIFE bundle inlined in `<script>`
 *    - Images base64-encoded as data URIs
 *    - Audio, when passed, as data URIs; timer-based playback without it
 *
 * 2. **ZIP Archive** (`docToHtmlZip`) — Multi-file package:
 *    - `index.html` referencing external `squisq-player.js`
 *    - `squisq-player.js` — the IIFE bundle
 *    - image files, at the paths the document uses
 *    - `audio/` — optional audio segment files (enables full playback)
 *
 * @example
 * ```ts
 * import { PLAYER_BUNDLE } from '@bendyline/squisq-react/standalone-source';
 * import { docToHtml, docToHtmlZip } from '@bendyline/squisq-formats/html';
 *
 * // Single HTML file
 * const html = docToHtml(doc, { playerScript: PLAYER_BUNDLE, images });
 *
 * // ZIP archive
 * const zipBlob = await docToHtmlZip(doc, { playerScript: PLAYER_BUNDLE, images, audio });
 * ```
 */

import type { Doc } from '@bendyline/squisq/schemas';
import JSZip from 'jszip';
import {
  generateInlineHtml,
  generateExternalHtml,
  type HtmlExportOptions,
} from './htmlTemplate.js';
import { extractFilename, shippedImageBytes } from './imageUtils.js';

// ── Public Types ───────────────────────────────────────────────────

export type { HtmlExportOptions };

/**
 * Normalize a doc-referenced path for use as a zip entry name. Strips
 * leading slashes and rejects any path that tries to escape the archive
 * root via `..` segments (a malicious or malformed doc shouldn't be able
 * to write outside the zip when extracted). Backslashes are folded to
 * forward slashes so Windows-authored paths still produce a consistent
 * tree across extractors.
 */
function sanitizeZipPath(path: string): string | null {
  const normalized = path.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return null;
  if (normalized.split('/').some((seg) => seg === '..')) return null;
  return normalized;
}

/**
 * The bare names under which `images` also holds a file in a folder, each with
 * that file's path. The player looks a picture up by either, so the archive
 * needs the bytes only once.
 */
function bareNameAliases(images: ReadonlyMap<string, ArrayBuffer>): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const [path, buffer] of images) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (name !== path && images.get(name) === buffer) aliases.set(name, path);
  }
  return aliases;
}

/**
 * Return a basename that does not collide with a prior archive member.
 *
 * Audio is flattened into a single `audio/` folder, so two segments from
 * different source directories can arrive with the same basename (e.g.
 * `takes/1/narration.webm` and `takes/2/narration.webm`). Without this,
 * the second write silently clobbers the first AND both map entries point
 * at the same bytes — the doc plays the wrong take with no error anywhere.
 */
function uniqueFilename(filename: string, used: ReadonlySet<string>): string {
  if (!used.has(filename)) return filename;
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : '';
  let suffix = 2;
  while (used.has(`${base}-${suffix}${ext}`)) suffix++;
  return `${base}-${suffix}${ext}`;
}

export interface HtmlZipExportOptions extends HtmlExportOptions {
  /**
   * Map of audio segment identifiers to binary audio data.
   * Keys should match the audio segment `name` or `url` fields in the Doc.
   * When provided, audio files are included in the ZIP and full playback is enabled.
   */
  audio?: Map<string, ArrayBuffer>;
}

// ── Single HTML Export ─────────────────────────────────────────────

/**
 * Export a Doc as a single, self-contained HTML file.
 *
 * The player JS is embedded inline, images and audio are base64-encoded as
 * data URIs, and playback uses a timer when no audio is passed.
 *
 * @param doc - The Doc to export
 * @param options - Export options (must include `playerScript`)
 * @returns Complete HTML document as a string
 *
 * @example
 * ```ts
 * const html = docToHtml(myDoc, {
 *   playerScript: PLAYER_BUNDLE,
 *   images: imageMap,
 *   title: 'My Document',
 *   mode: 'slideshow',
 * });
 * const blob = new Blob([html], { type: 'text/html' });
 * ```
 */
export function docToHtml(doc: Doc, options: HtmlExportOptions): string {
  options.signal?.throwIfAborted();
  return generateInlineHtml(doc, options);
}

// ── ZIP Archive Export ─────────────────────────────────────────────

/**
 * Export a Doc as a ZIP archive containing HTML, JS, images, and optionally audio.
 *
 * The archive structure:
 * ```
 * document.zip
 * ├── index.html           # HTML page referencing squisq-player.js
 * ├── squisq-player.js     # Standalone IIFE bundle
 * ├── photos/hero.jpg      # Image files, at the paths the document uses
 * └── audio/               # Optional audio segment files
 *     ├── intro.mp3
 *     └── ...
 * ```
 *
 * @param doc - The Doc to export
 * @param options - Export options (must include `playerScript`)
 * @returns A Promise resolving to a ZIP Blob
 *
 * @example
 * ```ts
 * const blob = await docToHtmlZip(myDoc, {
 *   playerScript: PLAYER_BUNDLE,
 *   images: imageMap,
 *   audio: audioMap,
 * });
 * // Trigger browser download
 * const url = URL.createObjectURL(blob);
 * ```
 */
export async function docToHtmlZip(doc: Doc, options: HtmlZipExportOptions): Promise<Blob> {
  options.signal?.throwIfAborted();
  const {
    playerScript,
    images,
    audio,
    mode = 'slideshow',
    title,
    autoPlay,
    showCodeCopyButton,
    captionStyle,
    captionPosition,
    basePath,
    themeId,
    themeRegistry,
  } = options;

  const zip = new JSZip();

  zip.file('squisq-player.js', playerScript);

  // Images keep their authored paths: the player writes a raw-HTML
  // `<img src="folder/file.png">` as authored, without the path map, so a
  // renamed file would 404. Data sidecars passed in this map rely on it too.
  const imagePathMap: Record<string, string> = {};
  if (images) {
    const aliases = bareNameAliases(images);
    let imageIndex = 0;
    for (const [originalPath, buffer] of images.entries()) {
      if ((imageIndex++ & 63) === 0) options.signal?.throwIfAborted();
      if (aliases.has(originalPath)) continue;
      const zipPath = sanitizeZipPath(originalPath);
      if (!zipPath) {
        // The doc still references this image, so dropping it silently
        // leaves a broken reference in an otherwise "successful" export.
        console.warn(
          `[squisq] docToHtmlZip: skipped image with unsafe path "${originalPath}" — ` +
            'the exported document will have a broken reference to it.',
        );
        continue;
      }
      const bytes = shippedImageBytes(originalPath, buffer, 'docToHtmlZip');
      if (!bytes) continue;
      zip.file(zipPath, bytes);
      imagePathMap[originalPath] = zipPath;
    }
    for (const [alias, path] of aliases) {
      const zipPath = imagePathMap[path];
      if (zipPath) imagePathMap[alias] = zipPath;
    }
  }

  const audioPathMap: Record<string, string> = {};
  if (audio) {
    let audioIndex = 0;
    const usedAudioNames = new Set<string>();
    const audioPaths = new Map<ArrayBuffer, string>();
    for (const [segmentKey, buffer] of audio.entries()) {
      if ((audioIndex++ & 63) === 0) options.signal?.throwIfAborted();
      // Container media keeps its authored path, including scheduled clips.
      // Reuse that member instead of writing an alias over another asset.
      if (imagePathMap[segmentKey] && images?.get(segmentKey) === buffer) {
        audioPathMap[segmentKey] = imagePathMap[segmentKey]!;
        continue;
      }
      const written = audioPaths.get(buffer);
      if (written) {
        audioPathMap[segmentKey] = written;
        continue;
      }
      const filename = extractFilename(segmentKey);
      const named = filename.includes('.') ? filename : `${filename}.mp3`;
      // Flattening to audio/<basename> can collide across source folders —
      // disambiguate rather than let the later segment win.
      for (const existing of Object.keys(zip.files)) {
        if (existing.startsWith('audio/')) usedAudioNames.add(existing.slice(6));
      }
      const finalName = uniqueFilename(named, usedAudioNames);
      usedAudioNames.add(finalName);
      const zipPath = `audio/${finalName}`;
      zip.file(zipPath, buffer);
      audioPaths.set(buffer, zipPath);
      audioPathMap[segmentKey] = zipPath;
    }
  }

  const html = generateExternalHtml(doc, {
    playerScriptPath: 'squisq-player.js',
    imagePathMap: Object.keys(imagePathMap).length > 0 ? imagePathMap : undefined,
    audioPathMap: Object.keys(audioPathMap).length > 0 ? audioPathMap : undefined,
    mode,
    title,
    autoPlay,
    showCodeCopyButton,
    captionStyle,
    captionPosition,
    basePath,
    themeId,
    themeRegistry,
  });
  zip.file('index.html', html);

  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

// ── Re-exports ─────────────────────────────────────────────────────

export { collectImagePaths, generateExternalHtml } from './htmlTemplate.js';
export { inferMimeType, arrayBufferToBase64DataUrl, extractFilename } from './imageUtils.js';
export { markdownDocToPlainHtml, markdownDocToPlainHtmlParts } from './plainHtml.js';
export type { PlainHtmlExportOptions, PlainHtmlIcon, PlainHtmlParts } from './plainHtml.js';
// The preparation step (`prepareMarkdownDocForPlainHtml`) and the icon
// outliner are their own entries, `/html-prepare` and `/html-icons`: what they
// reach (data readers, Font Awesome faces) must stay out of a bundle of `/html`.
export {
  HTML_PAGE_TEMPLATE_CONTENT_END,
  HTML_PAGE_TEMPLATE_CONTENT_START,
  HTML_PAGE_TEMPLATE_IMAGE_SLOT,
  HtmlPageTemplateError,
  applyHtmlPageTemplate,
  extractHtmlPageTemplateContent,
  inspectHtmlPageTemplate,
  isHtmlPageTemplate,
} from './pageTemplate.js';
export type {
  HtmlPageTemplateContent,
  HtmlPageTemplateImage,
  HtmlPageTemplateInspection,
  HtmlPageTemplateIssue,
  HtmlPageTemplateOptions,
} from './pageTemplate.js';
export { markdownDocsToPlainHtmlBundle, collectLinkRefs } from './plainHtmlBundle.js';
export type { PlainHtmlBundleOptions } from './plainHtmlBundle.js';
export { markdownDocsToHtmlBundle } from './docsHtmlBundle.js';
export type { HtmlBundleOptions } from './docsHtmlBundle.js';

// ── Import (HTML → MarkdownDocument) ────────────────────────────────
export {
  htmlToMarkdown,
  htmlToMarkdownDoc,
  htmlToMarkdownDocSync,
  htmlToPlainText,
} from './import.js';
export type {
  HtmlImageDecision,
  HtmlImageInfo,
  HtmlImageResolver,
  HtmlImportOptions,
} from './import.js';
