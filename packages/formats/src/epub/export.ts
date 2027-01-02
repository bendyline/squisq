/**
 * EPUB 3 Export
 *
 * Converts a MarkdownDocument (or Doc) to an EPUB 3 file (.epub).
 *
 * An EPUB is a ZIP archive containing XHTML chapter files, images,
 * a package manifest (content.opf), and a navigation document (toc.xhtml).
 * Content is split into chapters at H1/H2 heading boundaries.
 *
 * @example
 * ```ts
 * import { markdownDocToEpub } from '@bendyline/squisq-formats/epub';
 *
 * const epub = await markdownDocToEpub(markdownDoc, {
 *   title: 'My Book',
 *   author: 'Jane Doe',
 * });
 * ```
 */

import JSZip from 'jszip';
import type { Doc, AudioSegment, Theme, ThemeRegistry } from '@bendyline/squisq/schemas';
import {
  ALERT_CSS,
  contrastRatio,
  isHex,
  resolveFontFamily,
  taskMarker,
} from '@bendyline/squisq/schemas';
import { docToMarkdown, resolveThemeForDoc, withoutPaperDirectives } from '@bendyline/squisq/doc';
import type {
  MarkdownDocument,
  MarkdownBlockNode,
  MarkdownInlineNode,
  MarkdownListItem,
  MarkdownNode,
  MarkdownTable,
  MarkdownTableCell,
} from '@bendyline/squisq/markdown';
import {
  isHtmlLineBreak,
  MARKDOWN_ALERT_KINDS,
  readAlert,
  readFrontmatterThemeId,
  sanitizeUrl,
  resolveReferences,
} from '@bendyline/squisq/markdown';
import { alertColorCss, alertHtml, hasAlerts, paperAlertColors } from '../shared/alerts.js';
import { withoutBlockTags } from '../shared/blockTags.js';
import { FootnoteIndex, footnoteIds, idSafe } from '../shared/footnotes.js';
import { exportImageBytes, svgIslandsAsImages } from '../shared/svgIslands.js';
import { escapeXml } from '../ooxml/xmlUtils.js';
import { inferMimeType, extractFilename } from '../html/imageUtils.js';
import { imageSizeAttributes } from '../shared/images.js';
import { containerBlocks, extractPlainText, stripHtmlTags } from '../shared/text.js';
import {
  collectInlineIconFamilies,
  fontAwesomeFaces,
  fontAwesomeFontData,
  fontAwesomeGlyph,
  type FontAwesomeFontFace,
} from '../shared/fontAwesome.js';

// ── Public API ────────────────────────────────────────────────────

export interface EpubExportOptions {
  /** Cancel at bounded export checkpoints. */
  signal?: AbortSignal;
  /** Book title (default: 'Untitled') */
  title?: string;
  /** Author name */
  author?: string;
  /** Book description / summary */
  description?: string;
  /** BCP-47 language code (default: 'en') */
  language?: string;
  /** Publisher name */
  publisher?: string;
  /** Squisq theme ID for CSS styling */
  themeId?: string;
  /** Explicit caller-owned registry for non-document custom themes. */
  themeRegistry?: ThemeRegistry;
  /** Pre-resolved image data keyed by relative path as it appears in the markdown */
  images?: Map<string, ArrayBuffer>;
  /** Cover image data (JPEG or PNG) */
  coverImage?: ArrayBuffer;
  /**
   * Audio narration data keyed by segment src/name.
   * When provided alongside audioSegments, EPUB 3 Media Overlays (SMIL)
   * are generated for synchronized audio playback.
   */
  audio?: Map<string, ArrayBuffer>;
  /**
   * Audio segment metadata (from Doc.audio.segments).
   * Required together with `audio` to generate Media Overlays.
   * Each segment's duration and startTime are used to build SMIL timing.
   */
  audioSegments?: AudioSegment[];
  /** Total narration in seconds, for the Media Overlay metadata (default: the chapters' sum) */
  totalDuration?: number;
}

/**
 * Convert a MarkdownDocument to an EPUB 3 file.
 *
 * Chapters are split at H1/H2 heading boundaries. All referenced images
 * (provided via `options.images`) are embedded in the archive.
 */
export async function markdownDocToEpub(
  authoredDoc: MarkdownDocument,
  options: EpubExportOptions = {},
): Promise<ArrayBuffer> {
  options.signal?.throwIfAborted();
  // `{[…]}` block tags type content for the player; in a book they would print.
  const sourceDoc = withoutBlockTags(resolveReferences(withoutPaperDirectives(authoredDoc)));
  // SVG islands ship as image files like any other picture: each usable
  // ```svg fence becomes an image of core's sanitized re-serialization.
  const themeId = options.themeId ?? readFrontmatterThemeId(sourceDoc.frontmatter);
  const islandColor = themeId
    ? resolveThemeForDoc(sourceDoc, themeId, options.themeRegistry).colors.text
    : undefined;
  const { doc, images: islandImages } = svgIslandsAsImages(sourceDoc, { color: islandColor });
  const fmTitle = doc.frontmatter?.title;
  const fmAuthor = doc.frontmatter?.author;
  const title = options.title ?? (typeof fmTitle === 'string' ? fmTitle : 'Untitled');
  const author = options.author ?? (typeof fmAuthor === 'string' ? fmAuthor : '');
  const language = options.language ?? 'en';
  const description = options.description ?? '';
  const publisher = options.publisher ?? '';
  const uuid = createEpubUuid();
  const embeddedIconFonts = fontAwesomeFaces(collectInlineIconFamilies(doc));

  const chapters = splitIntoChapters(doc.children);
  // One index for the whole book: footnote numbers must not restart per chapter,
  // and a definition often sits in a different chapter from its citation.
  const footnoteIndex = new FootnoteIndex(doc);
  const citedAnywhere = withNotesTheyCite(citedIdentifiers(doc.children), footnoteIndex);
  const uncitedFootnotes = footnoteIndex
    .ordered()
    .filter((fn) => fn.definition && !citedAnywhere.has(fn.identifier))
    .map((fn) => fn.identifier);

  // Collect images referenced in the document, deduplicating filenames
  const imageEntries = collectDocImages(doc.children);
  const resolvedImages = new Map<string, { data: ArrayBuffer; mime: string; filename: string }>();
  const usedImageNames = new Set<string>();
  if (options.images || islandImages.size > 0) {
    let imageIndex = 0;
    for (const src of imageEntries) {
      if ((imageIndex++ & 63) === 0) options.signal?.throwIfAborted();
      // An attached SVG ships as core's sanitized re-serialization (left out,
      // so the reader shows its alt text, when it is not a usable SVG).
      const attached = options.images?.get(src);
      const data = islandImages.get(src)?.data ?? (attached && exportImageBytes(src, attached));
      if (attached && !data) {
        console.warn(
          `[squisq] markdownDocToEpub: left out "${src}", an SVG that is malformed or too large — ` +
            'the book shows its alt text instead.',
        );
      }
      if (data) {
        const filename = uniqueFilename(safeArchiveBasename(src, 'image'), usedImageNames);
        usedImageNames.add(filename);
        resolvedImages.set(src, { data, mime: inferMimeType(filename), filename });
      }
    }
  }

  // Generate theme CSS — honor an explicit themeId, else the doc's frontmatter
  // theme (`squisq-theme` / legacy), mirroring the other export formats.
  const css = generateStylesheet(themeId, doc, options.themeRegistry, embeddedIconFonts);

  const zip = new JSZip();

  // mimetype must be first entry, stored (not compressed)
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file('META-INF/container.xml', CONTAINER_XML);

  zip.file('OEBPS/styles.css', css);

  // OEBPS/fonts/* — only the Font Awesome faces used by this book.
  for (const face of embeddedIconFonts) {
    zip.file(`OEBPS/fonts/${face.fileStem}.otf`, await fontAwesomeFontData(face));
  }

  for (const [, img] of resolvedImages) {
    options.signal?.throwIfAborted();
    zip.file(`OEBPS/images/${img.filename}`, img.data);
  }

  // Cover image — detect PNG vs JPEG from magic bytes.
  // When provided, generates a cover.xhtml page in the spine so e-readers
  // (especially Kindle) display the cover as both thumbnail and first page.
  let coverFilename: string | undefined;
  if (options.coverImage) {
    const bytes = new Uint8Array(options.coverImage);
    const isPng =
      bytes.length >= 4 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47;
    coverFilename = uniqueFilename(isPng ? 'cover.png' : 'cover.jpg', usedImageNames);
    usedImageNames.add(coverFilename);
    zip.file(`OEBPS/images/${coverFilename}`, options.coverImage);

    // Generate cover XHTML page — full-bleed image, no margins
    const coverXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <meta charset="UTF-8"/>
  <title>Cover</title>
  <style>
    body { margin: 0; padding: 0; text-align: center; }
    img { max-width: 100%; max-height: 100%; }
  </style>
</head>
<body>
  <img src="../images/${escapeXml(coverFilename)}" alt="Cover"/>
</body>
</html>`;
    zip.file('OEBPS/chapters/cover.xhtml', coverXhtml);
  }

  // ── Audio narration ──────────────────────────────────────────────
  const audioMap = options.audio;
  const audioSegments = options.audioSegments;
  const hasAudio = audioMap && audioSegments && audioSegments.length > 0;
  // Per-segment audio file info, indexed by segment index (null if data missing)
  const segmentAudioFiles: ({ filename: string; mime: string } | null)[] = [];
  const allAudioFiles: { filename: string; mime: string }[] = [];
  const audioFilenameBySource = new Map<string, string>();
  const usedAudioFilenames = new Set<string>();

  if (hasAudio) {
    for (const seg of audioSegments) {
      const data = audioMap.get(seg.src) ?? audioMap.get(seg.name);
      if (data) {
        const sourceKey = seg.src || seg.name;
        let finalName = audioFilenameBySource.get(sourceKey);
        let isNewFile = false;
        if (!finalName) {
          const basename = safeArchiveBasename(sourceKey || 'narration', 'narration');
          const withExtension = basename.includes('.') ? basename : `${basename}.mp3`;
          finalName = uniqueFilename(withExtension, usedAudioFilenames);
          audioFilenameBySource.set(sourceKey, finalName);
          usedAudioFilenames.add(finalName);
          zip.file(`OEBPS/audio/${finalName}`, data);
          isNewFile = true;
        }
        const info = { filename: finalName, mime: inferMimeType(finalName) };
        segmentAudioFiles.push(info);
        if (isNewFile) allAudioFiles.push(info);
      } else {
        segmentAudioFiles.push(null);
      }
    }
  }

  // Build chapter-to-audio mapping for SMIL overlays
  const chapterAudio: (ChapterAudioInfo | null)[] = [];
  if (hasAudio && allAudioFiles.length > 0) {
    if (chapters.length !== audioSegments.length) {
      console.warn(
        `EPUB: ${chapters.length} chapters but ${audioSegments.length} audio segments — ` +
          `extra chapters will reuse the last segment's audio`,
      );
    }
    for (let i = 0; i < chapters.length; i++) {
      const segIdx = Math.min(i, audioSegments.length - 1);
      const seg = audioSegments[segIdx];
      const audioFile = segmentAudioFiles[segIdx];
      if (audioFile) {
        chapterAudio.push({
          audioFilename: audioFile.filename,
          duration: seg.duration,
        });
      } else {
        chapterAudio.push(null);
      }
    }
  }

  // OEBPS/chapters/*.xhtml + optional SMIL overlays
  const headings = headingTargets(chapters);
  const chapterFiles: ChapterFileInfo[] = [];
  for (let i = 0; i < chapters.length; i++) {
    const chap = chapters[i];
    const id = chapterId(i);
    const filename = `${id}.xhtml`;
    const audioInfo = chapterAudio[i] ?? null;

    // Render XHTML with element IDs for SMIL references when audio is present
    // A definition nobody cites has no chapter to belong to; park the leftovers
    // in the final chapter so the content still reaches the reader.
    const isLastChapter = i === chapters.length - 1;
    const { xhtml, ids } = renderChapterXhtml(
      chap.nodes,
      title,
      resolvedImages,
      audioInfo !== null,
      footnoteIndex,
      isLastChapter ? uncitedFootnotes : [],
      headings,
    );
    zip.file(`OEBPS/chapters/${filename}`, xhtml);

    let smilFilename: string | undefined;
    if (audioInfo) {
      smilFilename = `${id}.smil`;
      const smil = generateSmil(filename, audioInfo, ids);
      zip.file(`OEBPS/chapters/${smilFilename}`, smil);
    }

    chapterFiles.push({
      id,
      filename,
      title: chap.title,
      smilFilename,
      duration: audioInfo?.duration,
      svg: xhtml.includes('<svg '),
    });
  }

  // OEBPS/toc.xhtml (EPUB 3 nav)
  zip.file('OEBPS/toc.xhtml', generateTocXhtml(chapterFiles, title));

  zip.file(
    'OEBPS/content.opf',
    generateContentOpf({
      uuid,
      title,
      author,
      language,
      description,
      publisher,
      chapters: chapterFiles,
      images: resolvedImages,
      coverFilename,
      audioFiles: allAudioFiles,
      totalDuration: options.totalDuration,
      iconFonts: embeddedIconFonts,
    }),
  );

  const blob = await zip.generateAsync({
    type: 'arraybuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    // mimetype was already set to STORE above; JSZip respects per-file options
  });

  return blob;
}

/**
 * Convert a squisq Doc to an EPUB 3 file.
 *
 * Convenience wrapper: Doc → MarkdownDocument → EPUB.
 * When the Doc has audio segments and `options.audio` is provided,
 * EPUB 3 Media Overlays are generated for narrated playback.
 */
export async function docToEpub(doc: Doc, options: EpubExportOptions = {}): Promise<ArrayBuffer> {
  const markdownDoc = docToMarkdown(doc);

  // Thread the Doc's theme and audio segment metadata into options
  const epubOptions: EpubExportOptions = { ...options, themeId: options.themeId ?? doc.themeId };
  if (doc.audio?.segments?.length && !epubOptions.audioSegments) {
    epubOptions.audioSegments = doc.audio.segments;
  }
  if (doc.duration && !epubOptions.totalDuration) {
    epubOptions.totalDuration = doc.duration;
  }

  return markdownDocToEpub(markdownDoc, epubOptions);
}

// ── Chapter Splitting ─────────────────────────────────────────────

interface Chapter {
  title: string;
  nodes: MarkdownBlockNode[];
}

interface ChapterFileInfo {
  id: string;
  filename: string;
  title: string;
  smilFilename?: string;
  duration?: number;
  /** Whether it holds inline SVG (an alert's icon), which the manifest declares. */
  svg?: boolean;
}

interface ChapterAudioInfo {
  audioFilename: string;
  duration: number;
}

function chapterId(index: number): string {
  return `chapter-${String(index + 1).padStart(3, '0')}`;
}

interface HeadingTarget {
  node: MarkdownNode;
  id: string;
  file: string;
}

/**
 * The element id for a heading's own id: as written, unless it is no XML name
 * or could be the id of a note, a narrated block or another heading.
 */
function headingElementId(own: string): string {
  return /^(?!p\d+$|fn-|fnref-|h-)[A-Za-z_][\w.-]*$/.test(own) ? own : `h-${idSafe(own)}`;
}

/**
 * The headings that carry an id of their own (`{#install}`), by that id. The
 * first of two headings with one id gets the links.
 */
function headingTargets(chapters: readonly Chapter[]): Map<string, HeadingTarget> {
  const targets = new Map<string, HeadingTarget>();
  chapters.forEach((chapter, index) => {
    const file = `${chapterId(index)}.xhtml`;
    const visit = (nodes: readonly MarkdownNode[]): void => {
      for (const node of nodes) {
        // A note is printed where it is cited, which can be another chapter.
        if (node.type === 'footnoteDefinition') continue;
        const own = node.type === 'heading' ? node.attributes?.id : undefined;
        if (own && !targets.has(own)) targets.set(own, { node, id: headingElementId(own), file });
        if ('children' in node && node.children) visit(node.children as MarkdownNode[]);
      }
    };
    visit(chapter.nodes);
  });
  return targets;
}

/** Where a link in the book leads: a `#id` to the chapter that holds the heading. */
function linkTarget(url: string, headings: EpubRenderCtx['headings']): string {
  if (!headings || !url.startsWith('#')) return url;
  let own = url.slice(1);
  try {
    own = decodeURIComponent(own);
  } catch {
    // A bare `%` is part of the id.
  }
  const target = headings.get(own);
  return target ? `${target.file}#${target.id}` : url;
}

function splitIntoChapters(nodes: MarkdownBlockNode[]): Chapter[] {
  const chapters: Chapter[] = [];
  let currentNodes: MarkdownBlockNode[] = [];
  let currentTitle = 'Untitled';

  for (const node of nodes) {
    if (node.type === 'heading' && node.depth <= 2) {
      if (currentNodes.length > 0) {
        chapters.push({ title: currentTitle, nodes: currentNodes });
      }
      currentTitle = extractPlainText(node.children);
      currentNodes = [node];
    } else {
      currentNodes.push(node);
    }
  }

  if (currentNodes.length > 0) {
    chapters.push({ title: currentTitle, nodes: currentNodes });
  }

  // If no chapters were created, wrap everything as one
  if (chapters.length === 0) {
    chapters.push({ title: 'Untitled', nodes: [] });
  }

  return chapters;
}

// ── Image Collection ──────────────────────────────────────────────

function collectDocImages(nodes: MarkdownBlockNode[]): Set<string> {
  const images = new Set<string>();

  function walkBlock(node: MarkdownBlockNode): void {
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        node.children.forEach(walkInline);
        break;
      case 'blockquote':
      case 'containerDirective':
      case 'footnoteDefinition':
        node.children.forEach(walkBlock);
        break;
      case 'list':
        node.children.forEach((item) => item.children.forEach(walkBlock));
        break;
      case 'table':
        node.children.forEach((row) =>
          row.children.forEach((cell) => cell.children.forEach(walkInline)),
        );
        break;
      default:
        break;
    }
  }

  function walkInline(node: MarkdownInlineNode): void {
    if (node.type === 'image' && node.url && !node.url.startsWith('data:')) {
      images.add(node.url);
    }
    if ('children' in node && Array.isArray(node.children)) {
      (node.children as MarkdownInlineNode[]).forEach(walkInline);
    }
  }

  nodes.forEach(walkBlock);
  return images;
}

// ── XHTML Rendering ───────────────────────────────────────────────

type ImageMap = Map<string, { data: ArrayBuffer; mime: string; filename: string }>;

/**
 * Every footnote identifier cited in `nodes`, at any depth. A definition among
 * them is a note of its own, so what it cites does not count.
 */
function citedIdentifiers(nodes: readonly unknown[], into = new Set<string>()): Set<string> {
  for (const raw of nodes) {
    const node = raw as { type?: string; identifier?: string; children?: unknown[] };
    if (node?.type === 'footnoteDefinition') continue;
    if (node?.type === 'footnoteReference' && node.identifier) into.add(node.identifier);
    if (Array.isArray(node?.children)) citedIdentifiers(node.children, into);
  }
  return into;
}

/** The cited notes, plus the notes those cite, and so on. */
function withNotesTheyCite(cited: Iterable<string>, index: FootnoteIndex): Set<string> {
  const definitions = new Map(index.ordered().map((fn) => [fn.identifier, fn.definition]));
  const all = new Set(cited);
  // A Set also visits what is added to it while it is walked.
  for (const identifier of all) citedIdentifiers(definitions.get(identifier)?.children ?? [], all);
  return all;
}

/**
 * A chapter's footnotes as an EPUB 3 `<aside epub:type="footnotes">`.
 *
 * Definitions render to '' where they stand (see `blockToXhtml`) and reappear
 * here, so the note sits at the end of the chapter that cites it rather than
 * wherever the markdown author happened to write it. Numbering comes from the
 * DOCUMENT-wide index, so a note first cited in chapter 3 keeps its number.
 */
function renderFootnotesXhtml(identifiers: readonly string[], ctx: EpubRenderCtx): string {
  const index = ctx.footnotes;
  if (!index || identifiers.length === 0) return '';
  const wanted = withNotesTheyCite(identifiers, index);
  const notes = index.ordered().filter((fn) => wanted.has(fn.identifier));
  if (notes.length === 0) return '';
  const items = notes.map((fn) => {
    const { def } = footnoteIds(fn.identifier);
    const body = fn.definition
      ? fn.definition.children.map((c) => blockToXhtml(c, ctx)).join('')
      : '';
    return `<li value="${fn.number}" id="${escapeXml(def)}" epub:type="footnote">${body}</li>`;
  });
  return (
    `\n<aside class="squisq-footnotes" epub:type="footnotes"><hr/>\n<ol>\n` +
    items.join('\n') +
    `\n</ol>\n</aside>`
  );
}

/**
 * Render one chapter's XHTML, with the element IDs actually emitted: a node
 * that renders to nothing gets none, so the SMIL overlay must not predict them.
 */
function renderChapterXhtml(
  nodes: MarkdownBlockNode[],
  bookTitle: string,
  images: ImageMap,
  addIds = false,
  footnotes?: FootnoteIndex,
  trailingFootnotes: readonly string[] = [],
  headings?: EpubRenderCtx['headings'],
): { xhtml: string; ids: string[] } {
  const ids: string[] = [];
  const nextId = (own?: string) => {
    const id = own ?? `p${ids.length + 1}`;
    ids.push(id);
    return id;
  };
  const ctx: EpubRenderCtx = { images, footnotes, headings, cited: new Set<string>() };
  const rendered = nodes.map((n) => blockToXhtml(n, ctx, addIds ? nextId : undefined)).join('\n');
  // Footnotes cited in THIS chapter, plus any the caller could not place.
  const body = rendered + renderFootnotesXhtml([...(ctx.cited ?? []), ...trailingFootnotes], ctx);
  const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(bookTitle)}</title>
  <link rel="stylesheet" type="text/css" href="../styles.css"/>
</head>
<body>
${body}
</body>
</html>`;
  return { xhtml, ids };
}

/**
 * What the XHTML renderers need threaded through the whole node walk.
 */
interface EpubRenderCtx {
  images: ImageMap;
  /** Document-wide numbering, so numbers stay coherent across chapters. */
  footnotes?: FootnoteIndex;
  /** The headings of the whole book that a `#id` link can lead to. */
  headings?: ReadonlyMap<string, HeadingTarget>;
  /** Identifiers cited while rendering the CURRENT chapter. */
  cited?: Set<string>;
}

function blockToXhtml(
  node: MarkdownBlockNode,
  ctx: EpubRenderCtx,
  nextId?: (own?: string) => string,
): string {
  // Allocate the ID lazily: a node that renders to '' must not consume one,
  // or the SMIL overlay points at an ID that was never written.
  let cached: string | undefined;
  const idAttr = (own?: string): string => {
    if (!nextId) return own ? ` id="${own}"` : '';
    cached ??= ` id="${nextId(own)}"`;
    return cached;
  };

  switch (node.type) {
    case 'heading': {
      const tag = `h${node.depth}`;
      const target = node.attributes?.id && ctx.headings?.get(node.attributes.id);
      const own = target && target.node === node ? target.id : undefined;
      return `<${tag}${idAttr(own)}>${inlinesToXhtml(node.children, ctx)}</${tag}>`;
    }

    case 'paragraph':
      return `<p${idAttr()}>${inlinesToXhtml(node.children, ctx)}</p>`;

    case 'blockquote':
    case 'containerDirective': {
      const alert = readAlert(node);
      if (!alert && node.type === 'containerDirective') {
        // Word's running header and footer have no place on a book's pages.
        if (node.name === 'docx-header' || node.name === 'docx-footer') return '';
        return containerBlocks(node)
          .map((c) => blockToXhtml(c, ctx, nextId))
          .join('\n');
      }
      const attributes = idAttr();
      const body = `\n${node.children.map((c) => blockToXhtml(c, ctx, nextId)).join('\n')}\n`;
      return alert
        ? alertHtml(alert, body, { xhtml: true, attributes })
        : `<blockquote${attributes}>${body}</blockquote>`;
    }

    case 'list': {
      const tag = node.ordered ? 'ol' : 'ul';
      const start = node.start ?? 1;
      const startAttr = node.ordered && start !== 1 ? ` start="${start}"` : '';
      const items = node.children.map((item) => listItemToXhtml(item, ctx)).join('\n');
      return `<${tag}${idAttr()}${startAttr}>\n${items}\n</${tag}>`;
    }

    case 'code': {
      const langAttr = node.lang ? ` class="language-${escapeXml(node.lang)}"` : '';
      return `<pre${idAttr()}><code${langAttr}>${escapeXml(node.value)}</code></pre>`;
    }

    case 'thematicBreak':
      return `<hr${idAttr()}/>`;

    case 'table':
      return tableToXhtml(node, ctx, idAttr());

    case 'htmlBlock': {
      // Strip HTML tags for XHTML safety — raw HTML may not be well-formed XML
      const text = stripHtmlTags(node.rawHtml).trim();
      return text ? `<p${idAttr()}>${escapeXml(text)}</p>` : '';
    }

    case 'math':
      return `<p${idAttr()} class="math">${escapeXml(node.value)}</p>`;

    default:
      return '';
  }
}

function listItemToXhtml(item: MarkdownListItem, ctx: EpubRenderCtx): string {
  const [first, ...rest] = item.children;
  // A task's box is a character, as in the Word export: reading systems differ
  // on whether they draw form controls at all.
  const box =
    typeof item.checked === 'boolean'
      ? `<span class="task-box">${taskMarker(item.checked)}</span> `
      : '';
  const open = box ? '<li class="task">' : '<li>';
  if (first?.type !== 'paragraph') {
    return `${open}${box}${item.children.map((c) => blockToXhtml(c, ctx)).join('\n')}</li>`;
  }
  const lead = `${box}${inlinesToXhtml(first.children, ctx)}`;
  // Unwrap single <p> inside <li> for cleaner output
  if (rest.length === 0) return `${open}${lead}</li>`;
  return `${open}<p>${lead}</p>\n${rest.map((c) => blockToXhtml(c, ctx)).join('\n')}</li>`;
}

function tableToXhtml(table: MarkdownTable, ctx: EpubRenderCtx, idAttr = ''): string {
  const rows = table.children;
  if (rows.length === 0) return `<table${idAttr}></table>`;

  const headerRow = rows[0];
  const bodyRows = rows.slice(1);
  const align = table.align ?? [];

  function cellToXhtml(cell: MarkdownTableCell, tag: 'th' | 'td', colIndex: number): string {
    const a = align[colIndex];
    const style = a ? ` style="text-align: ${a}"` : '';
    return `<${tag}${style}>${inlinesToXhtml(cell.children, ctx)}</${tag}>`;
  }

  const thead = `<thead><tr>${headerRow.children.map((c, i) => cellToXhtml(c, 'th', i)).join('')}</tr></thead>`;
  const tbody =
    bodyRows.length > 0
      ? `<tbody>${bodyRows.map((row) => `<tr>${row.children.map((c, i) => cellToXhtml(c, 'td', i)).join('')}</tr>`).join('')}</tbody>`
      : '';

  return `<table${idAttr}>${thead}${tbody}</table>`;
}

function inlinesToXhtml(nodes: MarkdownInlineNode[], ctx: EpubRenderCtx): string {
  return nodes.map((n) => inlineToXhtml(n, ctx)).join('');
}

function inlineToXhtml(node: MarkdownInlineNode, ctx: EpubRenderCtx): string {
  switch (node.type) {
    case 'text':
      return escapeXml(node.value);

    case 'strong':
      return `<strong>${inlinesToXhtml(node.children, ctx)}</strong>`;

    case 'emphasis':
      return `<em>${inlinesToXhtml(node.children, ctx)}</em>`;

    case 'delete':
      return `<del>${inlinesToXhtml(node.children, ctx)}</del>`;

    case 'superscript':
      return `<sup>${inlinesToXhtml(node.children, ctx)}</sup>`;

    case 'footnoteReference': {
      if (!ctx.footnotes) return '';
      const { number, occurrence } = ctx.footnotes.cite(node.identifier);
      const { ref, def } = footnoteIds(node.identifier, occurrence);
      ctx.cited?.add(node.identifier);
      // `epub:type="noteref"` is what lets a reading system show the note as a
      // popup instead of jumping the reader to the end of the chapter.
      return (
        `<sup class="squisq-footnote-ref" epub:type="noteref">` +
        `<a href="#${escapeXml(def)}" id="${escapeXml(ref)}">${number}</a></sup>`
      );
    }

    case 'subscript':
      return `<sub>${inlinesToXhtml(node.children, ctx)}</sub>`;

    case 'inlineCode':
      return `<code>${escapeXml(node.value)}</code>`;

    case 'link': {
      const href = sanitizeUrl(linkTarget(node.url, ctx.headings), 'link');
      if (!href) return inlinesToXhtml(node.children, ctx);
      const titleAttr = node.title ? ` title="${escapeXml(node.title)}"` : '';
      return `<a href="${escapeXml(href)}"${titleAttr}>${inlinesToXhtml(node.children, ctx)}</a>`;
    }

    case 'image': {
      const alt = escapeXml(node.alt ?? '');
      const resolved = ctx.images.get(node.url);
      const safeSrc = resolved
        ? archiveHref('../images', resolved.filename)
        : sanitizeUrl(node.url, 'media');
      if (!safeSrc) return alt;
      // A file that was not supplied is not in the book.
      if (!resolved && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(safeSrc)) {
        return `<em>[Image: ${alt || escapeXml(node.url)}]</em>`;
      }
      const src = escapeXml(safeSrc);
      return `<img src="${src}" alt="${alt}"${imageSizeAttributes(node)}/>`;
    }

    case 'break':
      return '<br/>';

    case 'inlineMath':
      return `<span class="math">${escapeXml(node.value)}</span>`;

    case 'htmlInline':
      // `<br>` is how a table cell breaks a line. Other tags are stripped for
      // XHTML safety.
      if (isHtmlLineBreak(node.rawHtml)) return '<br/>';
      return escapeXml(stripHtmlTags(node.rawHtml));

    case 'inlineIcon': {
      const glyph = fontAwesomeGlyph(node.family, node.name);
      return glyph
        ? `<span class="squisq-fa-${node.family}">${escapeXml(glyph)}</span>`
        : escapeXml(`{[${node.token}]}`);
    }

    // References without a definition, and nodes only the player draws: their
    // words are still the author's.
    case 'linkReference':
      return inlinesToXhtml(node.children, ctx);

    case 'textDirective':
      return node.children.length > 0
        ? inlinesToXhtml(node.children, ctx)
        : escapeXml(`:${node.name}`);

    case 'imageReference':
      return escapeXml(node.alt ?? '');

    case 'mention':
      return escapeXml(`@${node.displayName}`);

    default:
      return '';
  }
}

/**
 * Produce an EPUB identifier without assuming `crypto.randomUUID()` exists.
 * `randomUUID` is unavailable in older/non-secure browser contexts; use
 * `getRandomValues` when possible and retain a non-cryptographic last resort
 * because this UUID is an identifier, not a security token.
 */
function createEpubUuid(): string {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.randomUUID === 'function') return webCrypto.randomUUID();

  const bytes = new Uint8Array(16);
  if (typeof webCrypto?.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes);
  } else {
    let seed = Date.now() ^ Math.floor(Math.random() * 0x7fffffff);
    for (let i = 0; i < bytes.length; i++) {
      seed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      bytes[i] = seed & 0xff;
    }
  }
  // RFC 4122 version 4 / variant 1 bits.
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Flatten an external path to a safe archive basename. Percent-escapes are
 * decoded, since a reader decodes a URL before it looks for the entry, and
 * the characters EPUB forbids in entry names become `_`.
 */
function safeArchiveBasename(path: string, fallback: string): string {
  let filename = extractFilename(path.replace(/\\/g, '/'));
  try {
    filename = decodeURIComponent(filename);
  } catch {
    // A bare `%` is part of the name.
  }
  const safe = filename.replace(/[\p{Cc}\p{Cs}"*/:<>?\\|]/gu, '_').trim();
  return !safe || safe === '.' || safe === '..' ? fallback : safe;
}

/** The URL, as an attribute value, of an archive entry in `directory`. */
function archiveHref(directory: string, filename: string): string {
  return `${directory}/${encodeURIComponent(filename)}`;
}

/**
 * Derive an OPF manifest `id` from a filename that collides with no prior
 * manifest entry. The `<prefix>-` head keeps the result a valid XML NCName
 * (which may not start with a digit); `used` is mutated with the result.
 */
function uniqueManifestId(prefix: string, filename: string, used: Set<string>): string {
  const base = `${prefix}-${filename.replace(/[^a-zA-Z0-9]/g, '-')}`;
  let id = base;
  let suffix = 2;
  while (used.has(id)) id = `${base}-${suffix++}`;
  used.add(id);
  return id;
}

/** Return a basename that does not collide with a prior archive member. */
function uniqueFilename(filename: string, used: ReadonlySet<string>): string {
  if (!used.has(filename)) return filename;
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : '';
  let suffix = 2;
  while (used.has(`${base}-${suffix}${ext}`)) suffix++;
  return `${base}-${suffix}${ext}`;
}

// ── SMIL Media Overlays ───────────────────────────────────────────

/**
 * Generate an EPUB 3 Media Overlay (SMIL) file for a chapter.
 * Maps block-level elements to audio clip ranges for synchronized narration.
 *
 * `elementIds` are the IDs `renderChapterXhtml` actually emitted — every
 * `<text src>` below therefore resolves to a real element by construction.
 * Do NOT re-derive them by walking the nodes again: epubcheck rejects a
 * fragment pointing at a nonexistent ID, and a node that renders to nothing
 * is exactly the case a second traversal gets wrong.
 */
function generateSmil(
  chapterFilename: string,
  audioInfo: ChapterAudioInfo,
  elementIds: readonly string[],
): string {
  // A chapter with no addressable elements gets no pars.
  if (elementIds.length === 0) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops" version="3.0">
  <body>
    <seq id="seq-1" epub:textref="${chapterFilename}">
    </seq>
  </body>
</smil>`;
  }

  // Distribute audio duration evenly across elements (best effort without word-level timing)
  const clipDuration = audioInfo.duration / elementIds.length;
  const pars: string[] = [];

  for (let i = 0; i < elementIds.length; i++) {
    const clipStart = formatTime(i * clipDuration, true);
    const clipEnd = formatTime((i + 1) * clipDuration, true);
    pars.push(
      `    <par id="par-${i + 1}">` +
        `\n      <text src="${chapterFilename}#${escapeXml(elementIds[i]!)}"/>` +
        `\n      <audio src="${archiveHref('../audio', audioInfo.audioFilename)}" clipBegin="${clipStart}" clipEnd="${clipEnd}"/>` +
        `\n    </par>`,
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops" version="3.0">
  <body>
    <seq id="seq-1" epub:textref="${chapterFilename}">
${pars.join('\n')}
    </seq>
  </body>
</smil>`;
}

/** A SMIL clock value; `fractional` writes the milliseconds of a whole second too. */
function formatTime(seconds: number, fractional = false): string {
  // Rounded before it is split, or 59.9996 s would read 0:00:60.000.
  const ms = Math.round(seconds * 1000);
  const pad = (value: number, length = 2) => String(value).padStart(length, '0');
  const fraction = fractional || ms % 1000 !== 0 ? `.${pad(ms % 1000, 3)}` : '';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(totalSeconds % 60)}${fraction}`;
}

// ── Package Documents ─────────────────────────────────────────────

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

interface OpfParams {
  uuid: string;
  title: string;
  author: string;
  language: string;
  description: string;
  publisher: string;
  chapters: ChapterFileInfo[];
  images: ImageMap;
  coverFilename?: string;
  audioFiles?: { filename: string; mime: string }[];
  totalDuration?: number;
  iconFonts: FontAwesomeFontFace[];
}

function generateContentOpf(params: OpfParams): string {
  const {
    uuid,
    title,
    author,
    language,
    description,
    publisher,
    chapters,
    images,
    coverFilename,
    audioFiles,
    totalDuration,
    iconFonts,
  } = params;
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const narrated = chapters.filter((c) => c.smilFilename);

  const manifestItems: string[] = [
    '    <item id="toc" href="toc.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="css" href="styles.css" media-type="text/css"/>',
  ];

  for (const face of iconFonts) {
    manifestItems.push(
      `    <item id="font-${face.family}" href="fonts/${face.fileStem}.otf" media-type="font/otf"/>`,
    );
  }

  if (coverFilename) {
    const mime = inferMimeType(coverFilename);
    manifestItems.push(
      `    <item id="cover-image" href="images/${escapeXml(coverFilename)}" media-type="${mime}" properties="cover-image"/>`,
    );
    manifestItems.push(
      '    <item id="cover-page" href="chapters/cover.xhtml" media-type="application/xhtml+xml"/>',
    );
  }

  for (const chap of chapters) {
    const chapterAttrs =
      (chap.svg ? ' properties="svg"' : '') +
      (chap.smilFilename ? ` media-overlay="${chap.id}-overlay"` : '');
    manifestItems.push(
      `    <item id="${chap.id}" href="chapters/${escapeXml(chap.filename)}" media-type="application/xhtml+xml"${chapterAttrs}/>`,
    );
    if (chap.smilFilename) {
      manifestItems.push(
        `    <item id="${chap.id}-overlay" href="chapters/${escapeXml(chap.smilFilename)}" media-type="application/smil+xml"/>`,
      );
    }
  }

  // Manifest IDs are xml:id values — they MUST be unique across the whole
  // package. Deriving one by squashing every non-alphanumeric character to
  // '-' is lossy, so distinct filenames collapse onto the same ID
  // (`photo-1.png` and `photo 1.png` both yield `img-photo-1-png`),
  // producing a duplicate xml:id and an invalid OPF. Uniquify the derived
  // ID rather than pretend the mapping is injective.
  const usedManifestIds = new Set<string>(['cover-image', 'cover-page']);
  for (const chap of chapters) {
    usedManifestIds.add(chap.id);
    if (chap.smilFilename) usedManifestIds.add(`${chap.id}-overlay`);
  }

  if (audioFiles) {
    const usedAudioNames = new Set<string>();
    for (const af of audioFiles) {
      if (usedAudioNames.has(af.filename)) continue;
      usedAudioNames.add(af.filename);
      const audioId = uniqueManifestId('audio', af.filename, usedManifestIds);
      manifestItems.push(
        `    <item id="${audioId}" href="${archiveHref('audio', af.filename)}" media-type="${af.mime}"/>`,
      );
    }
  }

  const usedFilenames = new Set<string>();
  for (const [, img] of images) {
    if (usedFilenames.has(img.filename)) continue;
    usedFilenames.add(img.filename);
    const imgId = uniqueManifestId('img', img.filename, usedManifestIds);
    manifestItems.push(
      `    <item id="${imgId}" href="${archiveHref('images', img.filename)}" media-type="${img.mime}"/>`,
    );
  }

  // Spine — cover page first (if present), then chapters
  const spineEntries: string[] = [];
  if (coverFilename) {
    spineEntries.push('    <itemref idref="cover-page"/>');
  }
  for (const chap of chapters) {
    spineEntries.push(`    <itemref idref="${chap.id}"/>`);
  }
  const spineItems = spineEntries.join('\n');

  const metaParts = [
    `    <dc:identifier id="uid">urn:uuid:${uuid}</dc:identifier>`,
    `    <dc:title>${escapeXml(title)}</dc:title>`,
    `    <dc:language>${escapeXml(language)}</dc:language>`,
    `    <meta property="dcterms:modified">${modified}</meta>`,
  ];
  if (author) metaParts.push(`    <dc:creator>${escapeXml(author)}</dc:creator>`);
  if (description) metaParts.push(`    <dc:description>${escapeXml(description)}</dc:description>`);
  if (publisher) metaParts.push(`    <dc:publisher>${escapeXml(publisher)}</dc:publisher>`);

  if (narrated.length > 0) {
    // EPUB 3 asks for the duration of every overlay, and of them all together.
    let sum = 0;
    for (const chap of narrated) {
      const duration = chap.duration ?? 0;
      sum += duration;
      metaParts.push(
        `    <meta property="media:duration" refines="#${chap.id}-overlay">${formatTime(duration)}</meta>`,
      );
    }
    metaParts.push(
      `    <meta property="media:duration">${formatTime(totalDuration || sum)}</meta>`,
    );
    metaParts.push('    <meta property="media:active-class">epub-media-overlay-active</meta>');
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
${metaParts.join('\n')}
  </metadata>
  <manifest>
${manifestItems.join('\n')}
  </manifest>
  <spine>
${spineItems}
  </spine>
</package>`;
}

function generateTocXhtml(chapters: ChapterFileInfo[], bookTitle: string): string {
  const navItems = chapters
    .map(
      (chap) =>
        `      <li><a href="chapters/${escapeXml(chap.filename)}">${escapeXml(chap.title)}</a></li>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(bookTitle)}</title>
  <link rel="stylesheet" type="text/css" href="styles.css"/>
</head>
<body>
  <nav epub:type="toc">
    <h1>Table of Contents</h1>
    <ol>
${navItems}
    </ol>
  </nav>
</body>
</html>`;
}

// ── Stylesheet ────────────────────────────────────────────────────

/** Whether a theme colour has the contrast body text needs on a white page. */
function readsOnPaper(color: string | undefined): boolean {
  return !!color && isHex(color) && contrastRatio(color, '#ffffff') >= 4.5;
}

function generateStylesheet(
  themeId: string | undefined,
  doc?: MarkdownDocument,
  registry?: ThemeRegistry,
  iconFonts: FontAwesomeFontFace[] = [],
): string {
  let themeVars = '';
  let theme: Theme | undefined;
  if (themeId) {
    theme = resolveThemeForDoc(doc, themeId, registry);
    // The page of an e-book belongs to its reader (paper, sepia, night), so
    // the theme never paints one — `--epub-bg` only records its colour for a
    // host that wants it — and only its inks that read on paper are used: a
    // dark theme's near-white text on a reader's white page was invisible.
    // Ink that fails falls back to the stylesheet's own.
    const ink = [theme.colors.primary, theme.colors.secondary, theme.colors.highlight].find(
      (color) => readsOnPaper(color),
    );
    themeVars = `
  --epub-bg: ${theme.colors.background};${
    readsOnPaper(theme.colors.text) ? `\n  --epub-text: ${theme.colors.text};` : ''
  }${ink ? `\n  --epub-primary: ${ink};` : ''}
  --epub-heading-font: ${resolveFontFamily(theme.typography.titleFont, 'serif')};
  --epub-body-font: ${resolveFontFamily(theme.typography.bodyFont, 'sans-serif')};`;
  }

  const iconCss = iconFonts
    .map(
      (face) => `@font-face {
  font-family: '${face.typeface}';
  src: url('fonts/${face.fileStem}.otf') format('opentype');
  font-style: normal;
  font-weight: normal;
}

.squisq-fa-${face.family} {
  font-family: '${face.typeface}';
  font-style: normal;
  font-weight: normal;
}`,
    )
    .join('\n\n');

  return `/* Squisq EPUB Stylesheet */
${iconCss}
:root {${themeVars}
}

body {
  font-family: var(--epub-body-font, Georgia, 'Times New Roman', serif);
  color: var(--epub-text, #1a1a1a);
  line-height: 1.7;
  margin: 1em 2em;
  max-width: 40em;
}

h1, h2, h3, h4, h5, h6 {
  font-family: var(--epub-heading-font, system-ui, sans-serif);
  color: var(--epub-primary, #1a1a1a);
  margin-top: 1.5em;
  margin-bottom: 0.5em;
  line-height: 1.3;
}

h1 { font-size: 2em; }
h2 { font-size: 1.5em; }
h3 { font-size: 1.25em; }

p {
  margin: 0.8em 0;
}

a {
  color: var(--epub-primary, #2563eb);
}

img {
  max-width: 100%;
  height: auto;
}

pre {
  background: #f5f5f5;
  padding: 1em;
  overflow-x: auto;
  border-radius: 4px;
  font-size: 0.9em;
  line-height: 1.4;
}

code {
  font-family: 'Courier New', Courier, monospace;
  font-size: 0.9em;
}

li.task {
  list-style: none;
}

p > code, li > code {
  background: #f0f0f0;
  padding: 0.1em 0.3em;
  border-radius: 3px;
}

blockquote {
  border-left: 3px solid var(--epub-primary, #d1d5db);
  margin: 1em 0;
  padding: 0.5em 1em;
  color: #4b5563;
}

table {
  border-collapse: collapse;
  width: 100%;
  margin: 1em 0;
}

th, td {
  border: 1px solid #d1d5db;
  padding: 0.5em 0.75em;
  text-align: left;
}

th {
  background: #f3f4f6;
  font-weight: 600;
}

hr {
  border: none;
  border-top: 1px solid #d1d5db;
  margin: 2em 0;
}

ul, ol {
  margin: 0.8em 0;
  padding-left: 1.5em;
}

li {
  margin: 0.3em 0;
}

.math {
  font-family: 'Courier New', Courier, monospace;
  font-style: italic;
}

/* Media Overlay active highlight (narration sync) */
.epub-media-overlay-active {
  background-color: rgba(37, 99, 235, 0.12);
}
${hasAlerts(doc?.children ?? []) ? `\n${alertCss(theme)}` : ''}`;
}

/**
 * The shared alert styles, with each kind's rule and title also stated as
 * plain colours: many e-readers know neither `var()` nor `color-mix()`. The
 * tint stays with the shared rule, since only a reader that can mix it over
 * its own page (sepia, night) should paint it.
 */
function alertCss(theme: Theme | undefined): string {
  const colors = paperAlertColors(theme);
  const plain = MARKDOWN_ALERT_KINDS.map(
    (kind) =>
      `.squisq-md-alert-${kind} { border-left: 4px solid ${colors[kind]}; }\n` +
      `.squisq-md-alert-${kind} > .squisq-md-alert-title { color: ${colors[kind]}; }`,
  );
  return `${ALERT_CSS}${alertColorCss(colors)}\n${plain.join('\n')}\n`;
}
