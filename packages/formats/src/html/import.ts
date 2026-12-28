/**
 * HTML Import Module — @bendyline/squisq-formats/html
 *
 * Converts an HTML document (or fragment) into a squisq `MarkdownDocument`.
 * Built on the existing `parseHtmlToNodes` (parse5-backed) + `sanitizeHtmlNodes`
 * from `@bendyline/squisq/markdown`.
 *
 * The primary consumer is email: HTML mail bodies are hostile input, so the
 * parse is sanitized by default (scripts/styles/event handlers/dangerous URLs
 * stripped) before the tree is walked into markdown nodes.
 *
 * Entry points:
 *   - `htmlToMarkdownDoc(data, options?)` → `MarkdownDocument`, async as in the
 *     docx/pdf importers; `htmlToMarkdownDocSync` takes a string
 *   - `htmlToMarkdown(html, options?)` → markdown string (convenience for the
 *     string-in/string-out path email body conversion needs)
 *   - `htmlToPlainText(html, options?)` → the text a reader sees
 */

import {
  type MarkdownBlockNode,
  type MarkdownDocument,
  type MarkdownInlineNode,
  type MarkdownListItem,
  type MarkdownTableCell,
  type MarkdownTableRow,
  type HtmlElement,
  type HtmlNode,
  extractPlainText,
  markdownAlertKind,
  parseHtmlToNodes,
  sanitizeHtmlNodes,
  sanitizeUrl,
  stringifyMarkdown,
  videoEmbedFromIframe,
} from '@bendyline/squisq/markdown';
import { docToMarkdown } from '@bendyline/squisq/doc';
import { type Doc, taskMarker } from '@bendyline/squisq/schemas';
import { alertBlockquote } from '../shared/alerts.js';
import {
  extractFootnoteSection,
  linkFootnoteReferences,
  buildFootnoteDefinitions,
} from './footnoteImport.js';
import { extractFilename } from './imageUtils.js';
import { extractHtmlPageTemplateContent } from './pageTemplate.js';

/** An `<img>` as written, handed to an {@link HtmlImageResolver}. */
export interface HtmlImageInfo {
  /**
   * The `src` as written, before sanitizing — `cid:` and other schemes the
   * sanitizer would drop included — resolved against `baseUrl` when one is
   * given. Empty when the image has none.
   */
  src: string;
  /** The `alt` text, whitespace collapsed. Empty for a decorative image. */
  alt: string;
  title?: string;
  /** Declared width in CSS pixels (the attribute, else inline `style`). */
  width?: number;
  /** Declared height in CSS pixels (the attribute, else inline `style`). */
  height?: number;
}

/** What becomes of one image. */
export type HtmlImageDecision =
  /** An image at `url`, written as given (the resolver owns it), with `alt` when given. */
  | { action: 'image'; url: string; alt?: string }
  /** Text in place of the image; nothing when `text` is blank. */
  | { action: 'text'; text: string }
  | { action: 'drop' };

/**
 * Decides each image before the tree is sanitized, so a host can keep a
 * picture the message carries (`cid:`), point it at a copy it saved, or leave
 * a remote one behind. Never called for an image `dropHidden` or
 * `dropTrackingPixels` removed.
 */
export type HtmlImageResolver = (image: HtmlImageInfo) => HtmlImageDecision;

export interface HtmlImportOptions {
  /** Cancel before parsing. */
  signal?: AbortSignal;
  /** Maximum HTML source characters. Default: 16 MiB. */
  maxInputChars?: number;
  /**
   * What happens to HTML longer than `maxInputChars`: `'throw'` (default)
   * refuses it with a `RangeError`; `'truncate'` converts the first
   * `maxInputChars` characters.
   */
  oversize?: 'throw' | 'truncate';
  /**
   * Drop elements the page hides from its reader: the `hidden` attribute, and
   * inline `display: none`, `visibility: hidden`, `mso-hide: all`,
   * `opacity: 0`, or a zero width or height with `overflow: hidden`. Mail
   * hides its preview line and duplicate mobile copy this way. Default `false`.
   */
  dropHidden?: boolean;
  /**
   * Drop images declared at most 1 pixel wide or tall: open-tracking pixels
   * and spacers. Default `false`.
   */
  dropTrackingPixels?: boolean;
  /**
   * `'table'` (default) imports every `<table>` as a table. `'unwrap'` reads
   * tables used for page layout as ordinary content, row by row and cell by
   * cell: a table marked `role="presentation"` or `"none"`, one holding
   * another table, one with a single column (and no `<caption>` or
   * `<thead>`), or one with a cell holding a heading, list, quote, rule or more
   * than one block. Rows left with no content are dropped from the tables
   * that remain.
   */
  layoutTables?: 'table' | 'unwrap';
  /**
   * Images: `'keep'` (default) imports each as written; `'alt'` writes its
   * alt text instead (nothing for a decorative image); `'drop'` removes it;
   * a function decides each one. With anything but `'keep'`, a link whose
   * only content was an image that is gone is dropped too.
   */
  images?: 'keep' | 'alt' | 'drop' | HtmlImageResolver;
  /**
   * Resolve relative `href`, `src` and `poster` URLs against this absolute
   * URL, keeping only results that are `http(s)`. In-page `#fragment` links
   * and URLs that already name a scheme are left as written.
   */
  baseUrl?: string;
  /**
   * Import a squisq document embedded in the page (`<script
   * data-squisq-doc>`) in place of the page. Default `true`. Pass `false` for
   * untrusted HTML: an embedded document is taken as it is, so none of the
   * other options apply to it.
   */
  embeddedDocs?: boolean;
  /**
   * Strip scripts / styles / event handlers / dangerous URLs before walking
   * the tree. Default `true` — HTML email is untrusted; only disable for
   * trusted input where you want raw fidelity.
   */
  sanitize?: boolean;
  /**
   * Keep the page's `<title>` and `<meta name="description">` as frontmatter
   * `title` / `description`. Default `true`. Head content never becomes body
   * text either way; pass `false` where frontmatter is unwanted (for example
   * when converting an email body).
   */
  headMetadata?: boolean;
}

// ── tag classification ──────────────────────────────────────────────

const HEADINGS: Record<string, 1 | 2 | 3 | 4 | 5 | 6> = {
  h1: 1,
  h2: 2,
  h3: 3,
  h4: 4,
  h5: 5,
  h6: 6,
};

// Containers with no semantic block meaning — unwrap and walk their children.
const TRANSPARENT_BLOCK = new Set([
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'figure',
  'figcaption',
  'form',
  'fieldset',
  'legend',
  'address',
  'hgroup',
  'dialog',
  'menu',
  'search',
  'body',
  'html',
  'center',
]);

/** Elements a browser starts on a line of their own. */
const BLOCK_TAGS = new Set([
  ...TRANSPARENT_BLOCK,
  ...Object.keys(HEADINGS),
  'p',
  'pre',
  'blockquote',
  'hr',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'details',
  'summary',
  'iframe',
  'table',
  'caption',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
]);

// Elements that carry no content we want (and whose text must not leak).
const DROP = new Set(['script', 'style', 'head', 'title', 'noscript', 'template', 'svg']);

const INLINE_STRONG = new Set(['strong', 'b']);
const INLINE_EM = new Set(['em', 'i']);
const INLINE_DEL = new Set(['del', 's', 'strike']);
const INLINE_SUP = new Set(['sup']);
const INLINE_SUB = new Set(['sub']);
const INLINE_CODE = new Set(['code', 'kbd', 'samp', 'tt']);
// Tags with no Markdown counterpart: their CHILDREN are kept, the tag dropped.
const INLINE_TRANSPARENT = new Set([
  'span',
  'font',
  'abbr',
  'acronym',
  'mark',
  'small',
  'big',
  'u',
  'ins',
  'cite',
  'q',
  'time',
  'var',
  'dfn',
  'data',
  'output',
  'label',
  'bdi',
  'bdo',
  'nobr',
  'wbr',
  'ruby',
  'rb',
  'rt',
  'rp',
  'picture',
  'source',
]);

const isElement = (n: HtmlNode): n is HtmlElement => n.type === 'htmlElement';
const isText = (n: HtmlNode): n is { type: 'htmlText'; value: string } => n.type === 'htmlText';

const collapseWs = (s: string): string => s.replace(/\s+/g, ' ');

/** Longest `title` / `description` kept from the page head. */
const HEAD_METADATA_MAX_CHARS = 1024;

// ── head content ────────────────────────────────────────────────────

function headMetadataValue(raw: string): string | undefined {
  // eslint-disable-next-line no-control-regex -- strip control characters from page metadata
  const value = collapseWs(raw.replace(/[\u0000-\u001f\u007f]/g, ' ')).trim();
  return value ? value.slice(0, HEAD_METADATA_MAX_CHARS) : undefined;
}

/**
 * The page's own `<title>` and `<meta name="description">`. The fragment
 * parse flattens `<html>`/`<head>`, so head elements surface at the top
 * level; nested ones (an SVG's `<title>` tooltip) are not page metadata.
 */
function readHeadMetadata(nodes: HtmlNode[]): Record<string, string> {
  const metadata: Record<string, string> = {};
  const visit = (list: HtmlNode[]) => {
    for (const node of list) {
      if (!isElement(node)) continue;
      const tag = node.tagName.toLowerCase();
      if (tag === 'html' || tag === 'head') {
        visit(node.children);
      } else if (tag === 'title' && metadata.title === undefined) {
        const title = headMetadataValue(textContent(node));
        if (title) metadata.title = title;
      } else if (
        tag === 'meta' &&
        metadata.description === undefined &&
        node.attributes.name?.toLowerCase() === 'description'
      ) {
        const description = headMetadataValue(node.attributes.content ?? '');
        if (description) metadata.description = description;
      }
    }
  };
  visit(nodes);
  return metadata;
}

/**
 * Remove elements whose text must never become document content. This runs
 * BEFORE sanitizing: the sanitizer unwraps elements it does not allow (such
 * as `<title>`) and keeps their text.
 */
function dropContentlessElements(nodes: HtmlNode[]): HtmlNode[] {
  return nodes.flatMap((node): HtmlNode[] => {
    if (!isElement(node)) return [node];
    if (DROP.has(node.tagName.toLowerCase())) return [];
    return [{ ...node, children: dropContentlessElements(node.children) }];
  });
}

// ── before sanitizing ───────────────────────────────────────────────
//
// Hidden elements, pixel sizes and `cid:` images are read from what the
// sanitizer removes (`style`, `hidden`, non-web schemes), so these passes run
// on the tree as written.

/**
 * Carries a task's checked state through the sanitizer, which drops `<input>`.
 * Any the document wrote is cleared first.
 */
const TASK_STATE_ATTR = 'data-squisq-task-state';

const firstContent = (node: HtmlElement): HtmlNode | undefined =>
  node.children.find((child) => isElement(child) || textContent(child).trim());

/**
 * The box, bullet or number a squisq slide draws in an element of its own,
 * in place of the list's marker.
 */
function slideMarker(node: HtmlElement): HtmlElement | undefined {
  if (!('data-squisq-task' in node.attributes || 'data-squisq-build-row' in node.attributes)) {
    return undefined;
  }
  const first = firstContent(node);
  return first && isElement(first) && first.attributes['aria-hidden'] === 'true'
    ? first
    : undefined;
}

/** The checked state of a `<li>` that opens with a check box, else undefined. */
function taskState(item: HtmlElement): boolean | undefined {
  const marker = slideMarker(item);
  if (marker) {
    const box = textContent(marker).trim();
    return box === taskMarker(true) ? true : box === taskMarker(false) ? false : undefined;
  }
  const first = firstContent(item);
  if (!first || !isElement(first)) return undefined;
  const tag = first.tagName.toLowerCase();
  if (tag === 'p' || tag === 'label' || slideMarker(first)) return taskState(first);
  if (tag !== 'input' || first.attributes.type?.toLowerCase() !== 'checkbox') return undefined;
  return first.attributes.checked !== undefined;
}

function taskAttributes(item: HtmlElement): Record<string, string> {
  const { [TASK_STATE_ATTR]: _written, ...attributes } = item.attributes;
  const checked = taskState(item);
  return checked === undefined ? attributes : { ...attributes, [TASK_STATE_ATTR]: String(checked) };
}

/** Attributes that hold the address of a picture until a script loads it. */
const LAZY_SRC_ATTRS = ['data-src', 'data-lazy-src', 'data-original'] as const;

/** The width a picture is wanted in, when a `srcset` offers several. */
const SRCSET_WIDTH = 1200;

/**
 * One address out of a `srcset`: the narrowest picture of at least
 * {@link SRCSET_WIDTH} pixels, else the widest; without widths, the one for an
 * ordinary screen. An address may hold commas, so only a comma at its end or
 * after its descriptor ends a candidate.
 */
function srcsetUrl(srcset: string | undefined): string | undefined {
  const candidates: { url: string; size: number; wide: boolean }[] = [];
  const text = srcset ?? '';
  for (let at = 0; at < text.length;) {
    if (/[\s,]/u.test(text[at]!)) {
      at++;
      continue;
    }
    const start = at;
    while (at < text.length && !/\s/u.test(text[at]!)) at++;
    const url = text.slice(start, at).replace(/,$/u, '');
    let descriptor = '';
    if (text[at - 1] !== ',') {
      const comma = text.indexOf(',', at);
      const end = comma < 0 ? text.length : comma;
      descriptor = text.slice(at, end).trim();
      at = end;
    }
    const match = /^(\d+(?:\.\d+)?)([wx])$/u.exec(descriptor);
    candidates.push({ url, size: match ? Number(match[1]) : 1, wide: match?.[2] === 'w' });
  }
  const bySize = candidates.sort((a, b) => a.size - b.size);
  const wide = bySize.filter((candidate) => candidate.wide);
  if (wide.length === 0) return bySize[0]?.url;
  return (wide.find((candidate) => candidate.size >= SRCSET_WIDTH) ?? wide[wide.length - 1])?.url;
}

/**
 * An `<img>` with its picture's address in `src`. Without one, or with only a
 * `data:` stand-in, the picture is in `srcset`, in a `<source>` beside it, or
 * where a script finds it later.
 */
function imageAttributes(
  img: HtmlElement,
  sources: readonly HtmlElement[],
): Record<string, string> {
  const { attributes } = img;
  const src = attributes.src?.trim() ?? '';
  if (src && !/^data:/iu.test(src)) return attributes;
  const lazy = LAZY_SRC_ATTRS.map((name) => attributes[name]?.trim());
  const sets = [img, ...sources].flatMap((node) => [
    srcsetUrl(node.attributes['data-srcset']),
    srcsetUrl(node.attributes.srcset),
  ]);
  const url = [...lazy, ...sets].find((found) => found && !/^data:/iu.test(found));
  return url ? { ...attributes, src: url } : attributes;
}

/** `<b style="font-weight: normal">`, which Google Docs wraps a whole clipboard in. */
function isUnsetMark(node: HtmlElement, tag: string): boolean {
  if (INLINE_STRONG.has(tag)) {
    const weight = inlineStyle(node.attributes.style).get('font-weight');
    return weight === 'normal' || Number.parseInt(weight ?? '', 10) < 600;
  }
  return INLINE_EM.has(tag) && inlineStyle(node.attributes.style).get('font-style') === 'normal';
}

/**
 * Read what the sanitizer takes away: each checklist item's state goes on its
 * `<li>`, a picture's address in its `src`, a mark its style turns off becomes
 * a `<span>`, and a page region such as `<section>` becomes a `<div>`, so that
 * its text stays apart from the next one's.
 */
function readWrittenMarkup(nodes: HtmlNode[], sources: readonly HtmlElement[] = []): HtmlNode[] {
  return nodes.map((node): HtmlNode => {
    if (!isElement(node)) return node;
    const tag = node.tagName.toLowerCase();
    const marker = slideMarker(node);
    const own =
      tag === 'picture'
        ? node.children.filter(isElement).filter((child) => tagOf(child) === 'source')
        : sources;
    return {
      ...node,
      // The sanitizer drops a form with its content; that stays its decision.
      ...(TRANSPARENT_BLOCK.has(tag) && tag !== 'form'
        ? { tagName: 'div' }
        : isUnsetMark(node, tag)
          ? { tagName: 'span' }
          : {}),
      ...(tag === 'li' ? { attributes: taskAttributes(node) } : {}),
      ...(tag === 'img' ? { attributes: imageAttributes(node, own) } : {}),
      children: readWrittenMarkup(
        node.children.filter((child) => child !== marker),
        own,
      ),
    };
  });
}

/**
 * Carries an image's index in the resolver's decisions through the sanitizer,
 * which keeps `data-*` attributes. Every `<img>` gets its own value when a
 * resolver runs, overwriting any the document wrote; the walk reads it only on
 * `<img>` and only then.
 */
const IMAGE_DECISION_ATTR = 'data-squisq-image';

interface PrepareContext {
  dropHidden: boolean;
  dropTrackingPixels: boolean;
  baseUrl: string | undefined;
  resolveImage: HtmlImageResolver | undefined;
  decisions: HtmlImageDecision[];
}

/** An inline `style` attribute as lowercase property → value, `!important` removed. */
function inlineStyle(style: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!style) return out;
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon <= 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration
      .slice(colon + 1)
      .replace(/!\s*important/gi, '')
      .trim()
      .toLowerCase();
    if (property) out.set(property, value);
  }
  return out;
}

const isZeroLength = (value: string | undefined): boolean =>
  value !== undefined && Number.parseFloat(value) === 0;

function isHiddenElement(node: HtmlElement): boolean {
  if ('hidden' in node.attributes) return true;
  const style = inlineStyle(node.attributes.style);
  if (style.size === 0) return false;
  if (style.get('display') === 'none') return true;
  const visibility = style.get('visibility');
  if (visibility === 'hidden' || visibility === 'collapse') return true;
  if (style.get('mso-hide') === 'all') return true;
  if (isZeroLength(style.get('opacity'))) return true;
  const clipped = ['overflow', 'overflow-x', 'overflow-y'].some((p) => style.get(p) === 'hidden');
  return (
    clipped &&
    ['width', 'max-width', 'height', 'max-height'].some((p) => isZeroLength(style.get(p)))
  );
}

/** A length in CSS pixels: a bare number or `Npx`. Percentages and other units are not. */
function pixelLength(value: string | undefined): number | undefined {
  const match = value === undefined ? null : /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(value);
  return match ? Number(match[1]) : undefined;
}

function imageInfo(attributes: Record<string, string>): HtmlImageInfo {
  const style = inlineStyle(attributes.style);
  const width = pixelLength(attributes.width) ?? pixelLength(style.get('width'));
  const height = pixelLength(attributes.height) ?? pixelLength(style.get('height'));
  const title = collapseWs(attributes.title ?? '').trim();
  return {
    src: (attributes.src ?? '').trim(),
    alt: collapseWs(attributes.alt ?? '').trim(),
    ...(title ? { title } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
  };
}

function isTrackingPixel(attributes: Record<string, string>): boolean {
  const { width, height } = imageInfo(attributes);
  return (width !== undefined && width <= 1) || (height !== undefined && height <= 1);
}

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** `value` against `base` when it is relative and resolves to http(s); else as written. */
function resolveRelativeUrl(value: string, base: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('#') || HAS_SCHEME.test(trimmed)) return value;
  try {
    const url = new URL(trimmed, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : value;
  } catch {
    return value;
  }
}

const URL_ATTRIBUTES = ['href', 'src', 'poster'] as const;

function resolveUrlAttributes(
  attributes: Record<string, string>,
  base: string,
): Record<string, string> {
  let out = attributes;
  for (const name of URL_ATTRIBUTES) {
    const value = attributes[name];
    if (value === undefined) continue;
    const resolved = resolveRelativeUrl(value, base);
    if (resolved === value) continue;
    if (out === attributes) out = { ...attributes };
    out[name] = resolved;
  }
  return out;
}

function prepareNodes(nodes: HtmlNode[], ctx: PrepareContext): HtmlNode[] {
  return nodes.flatMap((node): HtmlNode[] => {
    if (!isElement(node)) return [node];
    if (ctx.dropHidden && isHiddenElement(node)) return [];
    const tag = node.tagName.toLowerCase();
    if (tag === 'img' && ctx.dropTrackingPixels && isTrackingPixel(node.attributes)) return [];
    let attributes = ctx.baseUrl
      ? resolveUrlAttributes(node.attributes, ctx.baseUrl)
      : node.attributes;
    if (tag === 'img' && ctx.resolveImage) {
      const index = ctx.decisions.push(ctx.resolveImage(imageInfo(attributes))) - 1;
      attributes = { ...attributes, [IMAGE_DECISION_ATTR]: String(index) };
    }
    return [{ ...node, attributes, children: prepareNodes(node.children, ctx) }];
  });
}

// ── whitespace ──────────────────────────────────────────────────────

type InlineParent = Extract<
  MarkdownInlineNode,
  { type: 'strong' | 'emphasis' | 'delete' | 'link' | 'superscript' | 'subscript' }
>;

const INLINE_PARENT_TYPES = new Set<string>([
  'strong',
  'emphasis',
  'delete',
  'link',
  'superscript',
  'subscript',
]);

const isInlineParent = (node: MarkdownInlineNode): node is InlineParent =>
  INLINE_PARENT_TYPES.has(node.type);

/** Remove trailing spaces from the end of a run, dropping emptied text nodes. */
function trimRunEnd(run: MarkdownInlineNode[]): void {
  for (let last = run[run.length - 1]; last?.type === 'text'; last = run[run.length - 1]) {
    const value = last.value.replace(/ +$/, '');
    if (value) {
      run[run.length - 1] = { ...last, value };
      return;
    }
    run.pop();
  }
}

function mergeAdjacentText(run: MarkdownInlineNode[]): MarkdownInlineNode[] {
  const out: MarkdownInlineNode[] = [];
  for (const node of run) {
    const previous = out[out.length - 1];
    if (node.type === 'text' && previous?.type === 'text') {
      out[out.length - 1] = { ...previous, value: previous.value + node.value };
    } else if (isInlineParent(node)) {
      out.push({ ...node, children: mergeAdjacentText(node.children) } as MarkdownInlineNode);
    } else {
      out.push(node);
    }
  }
  return out;
}

/**
 * Where a block element starts or ends inside inline content, as in a table
 * cell holding two paragraphs. It becomes a line break when there is text on
 * both sides of it, and nothing otherwise.
 */
const BLOCK_EDGE: MarkdownInlineNode = { type: 'break' };

/**
 * Lay out one block's inline content the way a browser does: whitespace runs
 * collapse across element boundaries, vanish at the block's edges, and sit
 * outside emphasis and links rather than inside them. Line breaks do too: one
 * at the end of a block shows nothing. Markdown preserves what it is given —
 * edge spaces come out as `&#x20;` and neither `** bold **` nor a mark ending
 * in a line break is emphasis — so pretty-printed HTML must be normalized here.
 */
function normalizeInlineWhitespace(inlines: MarkdownInlineNode[]): MarkdownInlineNode[] {
  // At the start of a block, leading whitespace is dropped as if a space preceded it.
  const state = { spaced: true, lineHasContent: false, atEdge: false };
  const pushBreak = (out: MarkdownInlineNode[]): void => {
    trimRunEnd(out);
    out.push({ type: 'break' });
  };
  const startContent = (out: MarkdownInlineNode[]): void => {
    if (state.atEdge && state.lineHasContent) pushBreak(out);
    state.atEdge = false;
    state.lineHasContent = true;
  };
  const walk = (run: MarkdownInlineNode[]): MarkdownInlineNode[] => {
    const out: MarkdownInlineNode[] = [];
    for (const node of run) {
      if (node === BLOCK_EDGE) {
        state.atEdge = true;
        state.spaced = true;
      } else if (node.type === 'text') {
        const value = state.spaced ? node.value.replace(/^ +/, '') : node.value;
        if (!value) continue;
        startContent(out);
        out.push({ ...node, value });
        state.spaced = value.endsWith(' ');
      } else if (node.type === 'break') {
        pushBreak(out);
        state.spaced = true;
        state.atEdge = false;
        state.lineHasContent = false;
      } else if (isInlineParent(node)) {
        const children = walk(node.children);
        while (children[0]?.type === 'break') {
          children.shift();
          pushBreak(out);
        }
        let breaksAfter = 0;
        for (; children[children.length - 1]?.type === 'break'; breaksAfter++) children.pop();
        // A leading space inside the container belongs before it.
        const first = children[0];
        if (first?.type === 'text' && first.value.startsWith(' ')) {
          const value = first.value.replace(/^ +/, '');
          if (value) children[0] = { ...first, value };
          else children.shift();
          out.push({ type: 'text', value: ' ' });
        }
        // A trailing space inside the container belongs after it.
        const last = children[children.length - 1];
        const trailing = last?.type === 'text' && last.value.endsWith(' ');
        if (trailing) trimRunEnd(children);
        if (children.length > 0) {
          out.push({ ...node, children } as MarkdownInlineNode);
        } else if (node.type === 'link' && !isPageLink(node.url)) {
          startContent(out);
          out.push({ ...node, children: [{ type: 'text', value: node.url }] });
          state.spaced = false;
        }
        if (trailing) out.push({ type: 'text', value: ' ' });
        for (; breaksAfter > 0; breaksAfter--) pushBreak(out);
      } else {
        startContent(out);
        out.push(node);
        state.spaced = false;
      }
    }
    return out;
  };
  const out = walk(inlines);
  trimRunEnd(out);
  while (out[out.length - 1]?.type === 'break') {
    out.pop();
    trimRunEnd(out);
  }
  return mergeAdjacentText(out);
}

/**
 * Inline content for one block, laid out as a browser would show it, inside
 * the marks and link that hold the block.
 */
function blockInlines(nodes: HtmlNode[], ctx: WalkContext): MarkdownInlineNode[] {
  let inlines = inlinesFromNodes(nodes, ctx);
  if (!isBlankInlines(inlines)) {
    for (const wrapper of ctx.wrappers) inlines = [{ ...wrapper, children: inlines }];
  }
  return normalizeInlineWhitespace(inlines);
}

// ── walk context ────────────────────────────────────────────────────

/** A mark or link without its content. */
type InlineWrapper =
  | { type: 'strong' | 'emphasis' | 'delete' | 'superscript' | 'subscript' }
  | { type: 'link'; url: string };

/** Whether a link leads to a place in its own page. */
const isPageLink = (url: string): boolean => url.startsWith('#');

interface WalkContext {
  /** `'resolved'`: each `<img>` carries its decision's index. */
  images: 'keep' | 'alt' | 'drop' | 'resolved';
  decisions: readonly HtmlImageDecision[];
  unwrapLayoutTables: boolean;
  /** The inline elements around the current block, innermost first. */
  wrappers: readonly InlineWrapper[];
  /** The language that an element around a code block names for it. */
  codeLanguage?: string;
}

/** Schemes a resolver's URL may not use, whatever the host returned. */
const EXECUTABLE_URL = /^\s*(?:javascript|vbscript):/i;

/** Text standing in for an image, spaced so it never fuses with its neighbors. */
const imageText = (text: string): MarkdownInlineNode[] => {
  const value = collapseWs(text).trim();
  return value ? [{ type: 'text', value: ` ${value} ` }] : [];
};

function imageInlines(node: HtmlElement, ctx: WalkContext): MarkdownInlineNode[] {
  const alt = node.attributes.alt;
  if (ctx.images === 'drop') return [];
  if (ctx.images === 'alt') return imageText(alt ?? '');
  if (ctx.images === 'resolved') {
    const index = Number(node.attributes[IMAGE_DECISION_ATTR]);
    const decision = Number.isInteger(index) ? ctx.decisions[index] : undefined;
    if (!decision || decision.action === 'drop') return [];
    if (decision.action === 'text') return imageText(decision.text);
    if (!decision.url || EXECUTABLE_URL.test(decision.url)) return [];
    const kept = decision.alt ?? alt;
    return [{ type: 'image', url: decision.url, ...(kept ? { alt: kept } : {}) }];
  }
  const url = node.attributes.src ?? '';
  return url ? [{ type: 'image', url, ...(alt ? { alt } : {}) }] : [];
}

function containsImage(node: HtmlElement): boolean {
  return node.children.some(
    (child) => isElement(child) && (child.tagName.toLowerCase() === 'img' || containsImage(child)),
  );
}

const isBlankInlines = (nodes: MarkdownInlineNode[]): boolean =>
  nodes.every((n) => n.type === 'break' || (n.type === 'text' && !n.value.trim()));

// ── inline conversion ───────────────────────────────────────────────

/** Move boundary whitespace outside marks so CommonMark can represent them. */
function appendMarkedInlines(
  output: MarkdownInlineNode[],
  type: 'strong' | 'emphasis' | 'delete',
  input: MarkdownInlineNode[],
): void {
  const children = [...input];
  let leading = '';
  let trailing = '';
  while (children[0]?.type === 'text') {
    const first = children[0];
    const space = /^ +/.exec(first.value)?.[0] ?? '';
    if (!space) break;
    leading += space;
    if (space.length === first.value.length) children.shift();
    else {
      children[0] = { ...first, value: first.value.slice(space.length) };
      break;
    }
  }
  while (children[children.length - 1]?.type === 'text') {
    const last = children[children.length - 1];
    if (last.type !== 'text') break;
    const space = / +$/.exec(last.value)?.[0] ?? '';
    if (!space) break;
    trailing = space + trailing;
    if (space.length === last.value.length) children.pop();
    else {
      children[children.length - 1] = { ...last, value: last.value.slice(0, -space.length) };
      break;
    }
  }
  if (leading) output.push({ type: 'text', value: leading });
  if (children.length) output.push({ type, children });
  if (trailing) output.push({ type: 'text', value: trailing });
}

function inlinesFromNodes(nodes: HtmlNode[], ctx: WalkContext): MarkdownInlineNode[] {
  const out: MarkdownInlineNode[] = [];
  for (const node of nodes) {
    if (isText(node)) {
      const value = collapseWs(node.value);
      if (value) out.push({ type: 'text', value });
      continue;
    }
    if (!isElement(node)) continue; // comment
    const tag = node.tagName.toLowerCase();
    if (DROP.has(tag)) continue;

    if (tag === 'br') {
      out.push({ type: 'break' });
    } else if (INLINE_STRONG.has(tag)) {
      appendMarkedInlines(out, 'strong', inlinesFromNodes(node.children, ctx));
    } else if (INLINE_EM.has(tag)) {
      appendMarkedInlines(out, 'emphasis', inlinesFromNodes(node.children, ctx));
    } else if (INLINE_DEL.has(tag)) {
      appendMarkedInlines(out, 'delete', inlinesFromNodes(node.children, ctx));
    } else if (INLINE_SUP.has(tag)) {
      out.push({ type: 'superscript', children: inlinesFromNodes(node.children, ctx) });
    } else if (INLINE_SUB.has(tag)) {
      out.push({ type: 'subscript', children: inlinesFromNodes(node.children, ctx) });
    } else if (INLINE_CODE.has(tag)) {
      // A line break in the source is only a space here, as in any other text.
      out.push(...inlineCodeLines(codeText(node, (value) => value.replace(/\s*\n\s*/g, ' '))));
    } else if (tag === 'pre') {
      out.push(BLOCK_EDGE, ...inlineCodeLines(codeText(node)), BLOCK_EDGE);
    } else if (tag === 'a') {
      const url = node.attributes.href?.trim() ?? '';
      const wrapper = inlineWrapper(node, tag);
      const children = inlinesFromNodes(
        node.children,
        wrapper ? { ...ctx, wrappers: [wrapper, ...ctx.wrappers] } : ctx,
      );
      // A named anchor is a place to link to, not a link.
      if (!url) {
        out.push(...children);
        continue;
      }
      // A logo or button that was only a picture leaves nothing to click.
      if (ctx.images !== 'keep' && isBlankInlines(children) && containsImage(node)) continue;
      // An empty link to a place in the page is an icon that a style draws.
      if (children.length === 0 && isPageLink(url)) continue;
      out.push({
        type: 'link',
        url,
        children: children.length > 0 ? children : [{ type: 'text', value: url }],
      });
    } else if (tag === 'img') {
      out.push(...imageInlines(node, ctx));
    } else if (tag === 'iframe') {
      out.push(BLOCK_EDGE, ...videoLink(node), BLOCK_EDGE);
    } else if (mediaFileUrl(node, tag)) {
      out.push(...mediaFileInlines(node, tag, ctx));
    } else if (BLOCK_TAGS.has(tag)) {
      out.push(BLOCK_EDGE, ...inlinesFromNodes(node.children, ctx), BLOCK_EDGE);
    } else {
      // Unknown / transparent inline (span, font, …): flatten children.
      out.push(...inlinesFromNodes(node.children, ctx));
    }
  }
  return out;
}

/** Flatten an element's descendant text. */
function textContent(node: HtmlNode): string {
  if (isText(node)) return node.value;
  if (isElement(node)) return node.children.map(textContent).join('');
  return '';
}

/**
 * The text of code, with `<br>` and the edges of block elements (a `<div>` per
 * line) as line breaks. `readText` maps each text node's own value.
 */
function codeText(node: HtmlElement, readText = (value: string): string => value): string {
  let out = '';
  let atEdge = false;
  const endLine = () => {
    if (atEdge) out += '\n';
    atEdge = false;
  };
  const walk = (nodes: HtmlNode[]) => {
    for (const child of nodes) {
      if (isText(child)) {
        const value = readText(child.value);
        if (!value) continue;
        // A line break written between two line elements is the same break.
        if (value.startsWith('\n')) atEdge = false;
        endLine();
        out += value;
      } else if (isElement(child)) {
        const tag = child.tagName.toLowerCase();
        if (tag === 'br') {
          endLine();
          out += '\n';
          continue;
        }
        const edge = () => {
          if (BLOCK_TAGS.has(tag) && out && !out.endsWith('\n')) atEdge = true;
        };
        edge();
        walk(child.children);
        edge();
      }
    }
  };
  walk(node.children);
  return out;
}

/** Inline code, one span per line. */
function inlineCodeLines(code: string): MarkdownInlineNode[] {
  return code
    .split('\n')
    .flatMap((value, index): MarkdownInlineNode[] => [
      ...(index > 0 ? [{ type: 'break' as const }] : []),
      ...(value ? [{ type: 'inlineCode' as const, value }] : []),
    ]);
}

const LANGUAGE_CLASS = /^lang(?:uage)?-([\w+#.-]+)$/u;
/** GitHub's `highlight-source-shell` and `highlight-text-html-basic`. */
const SCOPE_CLASS = /^highlight-(?:source|text)-([\w+#.]+)/u;
/** Sphinx's `highlight-python`, which always comes with `notranslate`. */
const SPHINX_CLASS = /^highlight-([\w+#.]+)$/u;
/** SyntaxHighlighter's `brush: js`, spread over two classes. */
const BRUSH_CLASS = /(?:^|\s)brush:\s*([\w+#.-]+)/u;
/** Classes whose one neighbor is the language: highlight.js, and Pandoc. */
const LANGUAGE_NEIGHBORS = new Set(['hljs', 'sourceCode']);
/** What a highlighter writes for code without a language. */
const NO_LANGUAGE = new Set(['default', 'none', 'nohighlight', 'plain', 'text', 'undefined']);

/** The language an element's classes and `data-` attributes name for its code. */
function codeLanguageOf(node: HtmlElement): string | undefined {
  const classes = classesOf(node);
  const first = (pattern: RegExp): string | undefined =>
    classes.map((name) => pattern.exec(name)?.[1]).find((found) => found !== undefined);
  const named = first(LANGUAGE_CLASS);
  if (named) return named;
  const neighbor =
    classes.length === 2 && classes.some((name) => LANGUAGE_NEIGHBORS.has(name))
      ? classes.find((name) => !LANGUAGE_NEIGHBORS.has(name))
      : undefined;
  return [
    node.attributes['data-language']?.trim(),
    node.attributes['data-lang']?.trim(),
    BRUSH_CLASS.exec(node.attributes.class ?? '')?.[1],
    first(SCOPE_CLASS),
    classes.includes('notranslate') ? first(SPHINX_CLASS) : undefined,
    neighbor,
  ].find((found) => found && /^[\w+#.-]+$/u.test(found) && !NO_LANGUAGE.has(found));
}

/** The most text beside a code block, such as a file name or a copy button. */
const CODE_LABEL_CHARS = 40;

/**
 * The language that an element names for the one code block it is there for.
 * One that holds more than that says something about the page: `lang-en`.
 */
function wrappedCodeLanguage(node: HtmlElement): string | undefined {
  const language = codeLanguageOf(node);
  if (!language) return undefined;
  let blocks = 0;
  let beside = 0;
  // Stops at the first sign of a page, which can be large and hold many such elements.
  const isOnlyCode = (nodes: HtmlNode[]): boolean =>
    nodes.every((child) => {
      if (isText(child)) beside += child.value.trim().length;
      else if (tagOf(child) === 'pre') blocks++;
      else if (isElement(child) && !isOnlyCode(child.children)) return false;
      return blocks <= 1 && beside <= CODE_LABEL_CHARS;
    });
  return isOnlyCode(node.children) && blocks === 1 ? language : undefined;
}

/** A code block, with the language that it or an element around it names. */
function codeFromElement(pre: HtmlElement, around: string | undefined): MarkdownBlockNode {
  const code = pre.children
    .filter(isElement)
    .find((child) => child.tagName.toLowerCase() === 'code');
  const lang = (code && codeLanguageOf(code)) ?? codeLanguageOf(pre) ?? around;
  return {
    type: 'code',
    ...(lang ? { lang } : {}),
    value: stripTrailingNewline(codeText(pre)),
  };
}

/**
 * A YouTube/Vimeo/… player as a link, else nothing: any other iframe has no
 * markdown counterpart. A paragraph that is only the link renders as the
 * player again and reads as a link anywhere else.
 */
function videoLink(node: HtmlElement): MarkdownInlineNode[] {
  const video = videoEmbedFromIframe(node);
  if (!video) return [];
  const url = video.embed.watchUrl;
  return [{ type: 'link', url, children: [{ type: 'text', value: video.title ?? url }] }];
}

/**
 * The file a `<video>` or `<audio>` plays: its own `src`, else its first
 * `<source>` with an address a link can hold. Null for any other element, and
 * for a player without one, whose content is then all there is to keep.
 */
function mediaFileUrl(node: HtmlElement, tag: string): string | null {
  if (tag !== 'video' && tag !== 'audio') return null;
  const sources = node.children.filter(isElement).filter((c) => c.tagName === 'source');
  for (const { attributes } of [node, ...sources]) {
    const url = sanitizeUrl(attributes.src, 'link');
    if (url) return url;
  }
  return null;
}

/**
 * A player as a link to its file, spaced so it never fuses with the text
 * beside it. The player's content is only for browsers that cannot play it.
 */
function mediaFileInlines(node: HtmlElement, tag: string, ctx: WalkContext): MarkdownInlineNode[] {
  const url = mediaFileUrl(node, tag);
  if (!url) return [];
  const { title, 'aria-label': label } = node.attributes;
  const text = collapseWs(title || label || '').trim() || fileNameOf(url);
  const inlines: MarkdownInlineNode[] = [{ type: 'text', value: text }];
  // A link cannot hold a link: the one around the player keeps its address.
  const linked = ctx.wrappers.some((wrapper) => wrapper.type === 'link');
  const space: MarkdownInlineNode = { type: 'text', value: ' ' };
  return [
    space,
    ...(linked ? inlines : [{ type: 'link' as const, url, children: inlines }]),
    space,
  ];
}

function fileNameOf(url: string): string {
  const name = extractFilename(url);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

// ── block conversion ────────────────────────────────────────────────

function blocksFromNodes(nodes: HtmlNode[], ctx: WalkContext): MarkdownBlockNode[] {
  const out: MarkdownBlockNode[] = [];
  let inlineBuffer: HtmlNode[] = [];

  const flush = () => {
    if (inlineBuffer.length === 0) return;
    const inlines = blockInlines(inlineBuffer, ctx);
    inlineBuffer = [];
    if (inlines.length > 0) out.push({ type: 'paragraph', children: inlines });
  };

  for (const node of nodes) {
    if (isText(node)) {
      inlineBuffer.push(node);
      continue;
    }
    if (!isElement(node)) continue;
    const tag = node.tagName.toLowerCase();
    if (DROP.has(tag)) continue;

    const block = blockForElement(node, tag, ctx);
    if (block === 'inline') {
      inlineBuffer.push(node);
    } else if (block) {
      flush();
      out.push(...block);
    }
  }
  flush();
  return out;
}

/** Returns the block node(s) for a block element, `'inline'` for inline ones. */
function blockForElement(
  node: HtmlElement,
  tag: string,
  ctx: WalkContext,
): MarkdownBlockNode[] | 'inline' | null {
  if (tag in HEADINGS) {
    const children = blockInlines(withoutPermalinks(node.children), ctx);
    // A heading whose only content was a picture that is gone is not a heading.
    if (children.length === 0 && ctx.images !== 'keep') return [];
    return [{ type: 'heading', depth: HEADINGS[tag]!, children }];
  }
  if (tag === 'p') {
    // The one block a `<p>` can hold: an embedded player.
    if (containsTag(node, BLOCK_TAGS)) return blocksFromNodes(node.children, ctx);
    const children = blockInlines(node.children, ctx);
    return children.length > 0 ? [{ type: 'paragraph', children }] : [];
  }
  if (tag === 'br') return 'inline';
  if (tag === 'hr') return [{ type: 'thematicBreak' }];
  if (tag === 'iframe') {
    const children = videoLink(node);
    return children.length > 0 ? [{ type: 'paragraph', children }] : [];
  }
  if (tag === 'blockquote') {
    return [{ type: 'blockquote', children: blocksFromNodes(node.children, ctx) }];
  }
  if (tag === 'pre') {
    return [codeFromElement(node, ctx.codeLanguage)];
  }
  if (tag === 'ul' || tag === 'ol') {
    return [listFromElement(node, tag === 'ol', ctx)];
  }
  if (tag === 'table') {
    if (ctx.unwrapLayoutTables && isLayoutTable(node)) return unwrapLayoutTable(node, ctx);
    const table = tableFromElement(node, ctx);
    return [...captionBlocks(node, ctx), ...(table ? [table] : [])];
  }
  const alert = alertFromElement(node, ctx);
  if (alert) return [alert];
  if (tag === 'img' || INLINE_CODE.has(tag) || mediaFileUrl(node, tag)) return 'inline';
  const wrapper = inlineWrapper(node, tag);
  if (wrapper || tag === 'a' || INLINE_TRANSPARENT.has(tag)) {
    if (!containsTag(node, BLOCK_TAGS)) return 'inline';
    // Blocks inside a mark or a link: the blocks stay apart and each carries it.
    const blocks = blocksFromNodes(
      node.children,
      wrapper
        ? { ...ctx, wrappers: [wrapper, ...ctx.wrappers.filter((w) => w.type !== wrapper.type)] }
        : ctx,
    );
    // A link around empty blocks still has its address to show.
    return blocks.length === 0 && wrapper?.type === 'link' ? 'inline' : blocks;
  }
  // A container or an unknown element: only its content survives.
  const codeLanguage = wrappedCodeLanguage(node);
  return blocksFromNodes(node.children, codeLanguage ? { ...ctx, codeLanguage } : ctx);
}

/**
 * A heading's content without the link to the heading itself, which shows as
 * `#`, `¶` or an icon.
 */
function withoutPermalinks(nodes: HtmlNode[]): HtmlNode[] {
  return nodes.flatMap((node): HtmlNode[] => {
    if (!isElement(node)) return [node];
    if (
      tagOf(node) === 'a' &&
      isPageLink(node.attributes.href?.trim() ?? '') &&
      !/[\p{L}\p{N}]/u.test(textContent(node)) &&
      !containsImage(node)
    ) {
      return [];
    }
    return [{ ...node, children: withoutPermalinks(node.children) }];
  });
}

/** The mark or link an inline element stands for, if it is one. */
function inlineWrapper(node: HtmlElement, tag: string): InlineWrapper | undefined {
  if (INLINE_STRONG.has(tag)) return { type: 'strong' };
  if (INLINE_EM.has(tag)) return { type: 'emphasis' };
  if (INLINE_DEL.has(tag)) return { type: 'delete' };
  if (INLINE_SUP.has(tag)) return { type: 'superscript' };
  if (INLINE_SUB.has(tag)) return { type: 'subscript' };
  const url = tag === 'a' ? node.attributes.href?.trim() : undefined;
  return url ? { type: 'link', url } : undefined;
}

const classesOf = (node: HtmlElement): string[] =>
  (node.attributes.class ?? '').split(/\s+/u).filter(Boolean);

/**
 * A note, tip or warning set apart from the text: the markup squisq's own HTML
 * exports write (`squisq-md-alert-note`) and GitHub's (`markdown-alert-note`).
 * Its title line is the alert's, not text of its own.
 */
function alertFromElement(node: HtmlElement, ctx: WalkContext): MarkdownBlockNode | null {
  const kind = classesOf(node)
    .map((name) => markdownAlertKind(/^(?:squisq-md|markdown)-alert-(\w+)$/u.exec(name)?.[1]))
    .find((found) => found !== undefined);
  if (!kind) return null;
  const isTitle = (child: HtmlNode): child is HtmlElement =>
    isElement(child) &&
    classesOf(child).some((name) => /^(?:squisq-md|markdown)-alert-title$/u.test(name));
  const title = node.children.find(isTitle);
  const children = blocksFromNodes(
    node.children.filter((child) => child !== title),
    ctx,
  );
  return alertBlockquote(kind, title ? textContent(title) : '', children);
}

/**
 * Whether a list item is written without paragraphs of its own: a line, and
 * perhaps a list under it. A list of these has no blank lines in Markdown.
 */
function isTightItem(item: HtmlElement, blocks: readonly MarkdownBlockNode[]): boolean {
  return (
    !item.children.some((child) => tagOf(child) === 'p') &&
    blocks.every(({ type }, at) => type === 'list' || (at === 0 && type === 'paragraph'))
  );
}

function listFromElement(node: HtmlElement, ordered: boolean, ctx: WalkContext): MarkdownBlockNode {
  const items: MarkdownListItem[] = [];
  let tight = true;
  // Some editors write a nested list beside the `<li>` it belongs to.
  let outside: HtmlNode[] = [];
  const flushOutside = () => {
    const blocks = blocksFromNodes(outside, ctx);
    outside = [];
    if (blocks.length === 0) return;
    const previous = items[items.length - 1];
    if (previous) previous.children.push(...blocks);
    else items.push({ type: 'listItem', children: blocks });
    if (blocks.some(({ type }) => type !== 'list')) tight = false;
  };
  for (const child of node.children) {
    if (isElement(child) && child.tagName.toLowerCase() === 'li') {
      flushOutside();
      const blocks = blocksFromNodes(child.children, ctx);
      if (!isTightItem(child, blocks)) tight = false;
      const checked = child.attributes[TASK_STATE_ATTR];
      items.push({
        type: 'listItem',
        ...(checked !== undefined ? { checked: checked === 'true' } : {}),
        children: blocks,
      });
    } else {
      outside.push(child);
    }
  }
  flushOutside();
  const startAttr = node.attributes.start;
  const start = ordered && startAttr ? Number.parseInt(startAttr, 10) : undefined;
  return {
    type: 'list',
    ordered,
    ...(start !== undefined && Number.isFinite(start) ? { start } : {}),
    ...(tight ? { spread: false } : {}),
    children: tight ? items.map((item) => ({ ...item, spread: false })) : items,
  };
}

/** A table row is one line of Markdown, so a line break in a cell is a `<br>`. */
function cellLineBreaks(inlines: MarkdownInlineNode[]): MarkdownInlineNode[] {
  return inlines.map((node): MarkdownInlineNode => {
    if (node.type === 'break') {
      const br: HtmlElement = {
        type: 'htmlElement',
        tagName: 'br',
        attributes: {},
        children: [],
        selfClosing: true,
      };
      return { type: 'htmlInline', rawHtml: '<br>', htmlChildren: [br] };
    }
    return isInlineParent(node)
      ? ({ ...node, children: cellLineBreaks(node.children) } as MarkdownInlineNode)
      : node;
  });
}

/** A table's `<caption>`, which goes before it: Markdown tables have none. */
function captionBlocks(table: HtmlElement, ctx: WalkContext): MarkdownBlockNode[] {
  return table.children.flatMap((child) =>
    tagOf(child) === 'caption' ? blocksFromNodes((child as HtmlElement).children, ctx) : [],
  );
}

function tableFromElement(node: HtmlElement, ctx: WalkContext): MarkdownBlockNode | null {
  const rows: MarkdownTableRow[] = [];
  for (const row of tableRowElements(node)) {
    const cells: MarkdownTableCell[] = tableCellElements(row).map((cell) => ({
      type: 'tableCell',
      children: cellLineBreaks(blockInlines(cell.children, ctx)),
    }));
    if (cells.length === 0) continue;
    if (ctx.unwrapLayoutTables && cells.every((cell) => cell.children.length === 0)) continue;
    rows.push({ type: 'tableRow', children: cells });
  }
  if (rows.length === 0) return null;
  return { type: 'table', children: rows };
}

// ── layout tables ───────────────────────────────────────────────────

const tagOf = (node: HtmlNode): string | undefined =>
  isElement(node) ? node.tagName.toLowerCase() : undefined;

/** A table's own rows: direct, or in its `thead` / `tbody` / `tfoot`. */
function tableRowElements(table: HtmlElement): HtmlElement[] {
  const rows: HtmlElement[] = [];
  for (const child of table.children) {
    const tag = tagOf(child);
    if (tag === 'tr') rows.push(child as HtmlElement);
    else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
      for (const row of (child as HtmlElement).children) {
        if (tagOf(row) === 'tr') rows.push(row as HtmlElement);
      }
    }
  }
  return rows;
}

const tableCellElements = (row: HtmlElement): HtmlElement[] =>
  row.children.filter((cell): cell is HtmlElement => {
    const tag = tagOf(cell);
    return tag === 'td' || tag === 'th';
  });

/** Elements whose presence in a cell means the cell is a page region, not a datum. */
const LAYOUT_CONTENT = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'blockquote',
  'hr',
]);
/** Block children that count toward "more than one block". */
const CELL_BLOCKS = new Set(['p', 'div', 'table', 'pre', ...LAYOUT_CONTENT]);

function containsTag(node: HtmlElement, tags: ReadonlySet<string>): boolean {
  return node.children.some((child) => {
    const tag = tagOf(child);
    return tag !== undefined && (tags.has(tag) || containsTag(child as HtmlElement, tags));
  });
}

const TABLE_TAG = new Set(['table']);

function isLayoutCell(cell: HtmlElement): boolean {
  if (containsTag(cell, LAYOUT_CONTENT)) return true;
  let blocks = 0;
  for (const child of cell.children) {
    const tag = tagOf(child);
    if (tag !== undefined && CELL_BLOCKS.has(tag) && ++blocks > 1) return true;
  }
  return false;
}

/**
 * Whether a table lays out a page rather than holding data. Mail and older
 * web pages are built from nested tables; a data table rarely nests one or
 * puts headings and paragraphs in its cells.
 */
function isLayoutTable(table: HtmlElement): boolean {
  const role = table.attributes.role?.trim().toLowerCase();
  if (role === 'presentation' || role === 'none') return true;
  const rows = tableRowElements(table);
  const cells = rows.flatMap(tableCellElements);
  if (cells.some((cell) => containsTag(cell, TABLE_TAG))) return true;
  const hasHeader = table.children.some((c) => tagOf(c) === 'caption' || tagOf(c) === 'thead');
  if (hasHeader) return false;
  if (rows.every((row) => tableCellElements(row).length <= 1)) return true;
  return cells.some(isLayoutCell);
}

/** A layout table's content in reading order: each cell's blocks, row by row. */
function unwrapLayoutTable(table: HtmlElement, ctx: WalkContext): MarkdownBlockNode[] {
  const out = captionBlocks(table, ctx);
  for (const row of tableRowElements(table)) {
    for (const cell of tableCellElements(row)) out.push(...blocksFromNodes(cell.children, ctx));
  }
  return out;
}

const stripTrailingNewline = (s: string): string => s.replace(/\n+$/, '');

// ── public API ──────────────────────────────────────────────────────

function toHtmlString(data: ArrayBuffer | Uint8Array | string): string {
  if (typeof data === 'string') return data;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return new TextDecoder('utf-8').decode(bytes);
}

function findEmbeddedSquisqDoc(nodes: HtmlNode[]): HtmlElement | undefined {
  for (const node of nodes) {
    if (!isElement(node)) continue;
    if (node.tagName.toLowerCase() === 'script' && 'data-squisq-doc' in node.attributes) {
      return node;
    }
    const nested = findEmbeddedSquisqDoc(node.children);
    if (nested) return nested;
  }
  return undefined;
}

function parseEmbeddedSquisqDoc(script: HtmlElement): Doc {
  const version = script.attributes['data-squisq-doc'];
  if (version !== '1') {
    throw new Error(`Unsupported embedded Squisq Doc version "${version || '(missing)'}"`);
  }

  let value: unknown;
  try {
    value = JSON.parse(textContent(script));
  } catch {
    throw new SyntaxError('Invalid embedded Squisq Doc JSON');
  }

  if (
    value === null ||
    typeof value !== 'object' ||
    typeof (value as Partial<Doc>).articleId !== 'string' ||
    !Number.isFinite((value as Partial<Doc>).duration) ||
    !Array.isArray((value as Partial<Doc>).blocks) ||
    (value as Partial<Doc>).audio === null ||
    typeof (value as Partial<Doc>).audio !== 'object'
  ) {
    throw new TypeError('Embedded Squisq Doc has an invalid shape');
  }

  return value as Doc;
}

/** Parse HTML into a squisq `MarkdownDocument`. */
export function htmlToMarkdownDocSync(
  html: string,
  options: HtmlImportOptions = {},
): MarkdownDocument {
  options.signal?.throwIfAborted();
  const maxInputChars = options.maxInputChars ?? 16 * 1024 * 1024;
  if (!Number.isSafeInteger(maxInputChars) || maxInputChars < 0) {
    throw new RangeError('maxInputChars must be a non-negative safe integer');
  }
  if (html.length > maxInputChars) {
    if (options.oversize !== 'truncate') {
      throw new RangeError(`HTML exceeds the ${maxInputChars}-character safety limit`);
    }
    html = html.slice(0, maxInputChars);
  }
  const nodes = parseHtmlToNodes(html);
  const embedded = options.embeddedDocs === false ? undefined : findEmbeddedSquisqDoc(nodes);
  if (embedded) return docToMarkdown(parseEmbeddedSquisqDoc(embedded));
  // Footnotes are lifted out BEFORE sanitization, because the markers ARE the structure: a
  // `<section data-footnotes>` is not on the sanitizer's element allowlist, so
  // by the time it has run the wrapper is gone and only a bare `<ol>` remains.
  // Both halves are sanitized below, so nothing skips the filter — the pass
  // only reads the shape, it never trusts the content.
  const headMetadata = options.headMetadata === false ? {} : readHeadMetadata(nodes);
  // A page generated from a page template marks the document it carries;
  // everything outside the markers is the template's chrome, not content.
  const templated = extractHtmlPageTemplateContent(html);
  const contentNodes = templated === null ? nodes : parseHtmlToNodes(templated);
  const resolveImage = typeof options.images === 'function' ? options.images : undefined;
  const prepare: PrepareContext = {
    dropHidden: options.dropHidden === true,
    dropTrackingPixels: options.dropTrackingPixels === true,
    baseUrl: options.baseUrl,
    resolveImage,
    decisions: [],
  };
  const written = readWrittenMarkup(dropContentlessElements(contentNodes));
  const prepared =
    prepare.dropHidden || prepare.dropTrackingPixels || prepare.baseUrl || resolveImage
      ? prepareNodes(written, prepare)
      : written;
  const { nodes: bodyNodes, bodies, identifiers } = extractFootnoteSection(prepared);
  const clean = (input: HtmlNode[]): HtmlNode[] =>
    options.sanitize === false ? input : sanitizeHtmlNodes(input);
  const ctx: WalkContext = {
    images: resolveImage
      ? 'resolved'
      : typeof options.images === 'string'
        ? options.images
        : 'keep',
    decisions: prepare.decisions,
    unwrapLayoutTables: options.layoutTables === 'unwrap',
    wrappers: [],
  };

  const children = blocksFromNodes(clean(bodyNodes), ctx);
  if (bodies.size > 0) {
    linkFootnoteReferences(children, identifiers ?? new Map());
    const definitions = new Map<string, MarkdownBlockNode[]>();
    for (const [id, body] of bodies) definitions.set(id, blocksFromNodes(clean(body), ctx));
    children.push(...buildFootnoteDefinitions(definitions));
  }
  return {
    type: 'document',
    children,
    ...(Object.keys(headMetadata).length > 0 ? { frontmatter: headMetadata } : {}),
  };
}

/** Async, ArrayBuffer-accepting entry mirroring docx/pdf importers. */
export async function htmlToMarkdownDoc(
  data: ArrayBuffer | Uint8Array | string,
  options: HtmlImportOptions = {},
): Promise<MarkdownDocument> {
  return htmlToMarkdownDocSync(toHtmlString(data), options);
}

/** Convenience string→string conversion (used for email HTML bodies). */
export function htmlToMarkdown(html: string, options: HtmlImportOptions = {}): string {
  return stringifyMarkdown(htmlToMarkdownDocSync(html, options), { signal: options.signal });
}

/**
 * The text a reader sees: entities decoded, markup and head content removed,
 * whitespace laid out as a browser would, blocks separated by a blank line.
 * Takes the same options as {@link htmlToMarkdown}; images become their alt
 * text unless `images` says otherwise, and there is never frontmatter.
 */
export function htmlToPlainText(html: string, options: HtmlImportOptions = {}): string {
  const doc = htmlToMarkdownDocSync(html, {
    ...options,
    images: options.images ?? 'alt',
    headMetadata: false,
  });
  return doc.children
    .map((block) => extractPlainText(block).trim())
    .filter(Boolean)
    .join('\n\n');
}
