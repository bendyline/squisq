import type { HtmlElement, HtmlNode } from './types.js';
import { videoEmbedFromIframe, videoEmbedIframeAttributes } from './videoEmbed.js';

export type HtmlPolicy = 'strip' | 'sanitize' | 'trusted';

export type UrlKind = 'link' | 'media';

export const SAFE_LINK_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'mailto', 'tel']);
const SAFE_MEDIA_SCHEMES = new Set(['http', 'https', 'blob']);

/** Schemes that can execute script — never allowed, even via extraLinkSchemes. */
const NEVER_ALLOWED_SCHEMES = new Set(['javascript', 'vbscript', 'data']);

export interface SanitizeUrlOptions {
  /**
   * Extra lowercase schemes allowed for `kind: 'link'` — the host-app escape
   * hatch for custom link protocols it intercepts itself (e.g. an app-internal
   * navigation scheme). Executable schemes are refused regardless.
   */
  extraLinkSchemes?: readonly string[];
}

const SAFE_DATA_MEDIA_RE =
  /^data:(?:image\/(?!svg\+xml)[a-z0-9.+-]+|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+);/i;

const SAFE_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'blockquote',
  'br',
  'caption',
  'cite',
  'code',
  'col',
  'colgroup',
  'data',
  'dd',
  'del',
  'details',
  'dfn',
  'div',
  'dl',
  'dt',
  'em',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'ins',
  'kbd',
  'li',
  'mark',
  'ol',
  'p',
  'pre',
  'q',
  's',
  'samp',
  'small',
  'source',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'track',
  'u',
  'ul',
  'var',
  'video',
  'audio',
]);

const DROP_WITH_CONTENT_TAGS = new Set([
  'base',
  'button',
  'embed',
  'iframe',
  'input',
  'link',
  'meta',
  'object',
  'option',
  'script',
  'select',
  'style',
  'svg',
  'template',
  'textarea',
]);

const GLOBAL_ATTRS = new Set(['class', 'id', 'title', 'role']);

const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'target', 'rel']),
  audio: new Set(['src', 'controls', 'preload', 'muted', 'loop']),
  col: new Set(['span', 'width']),
  colgroup: new Set(['span']),
  data: new Set(['value']),
  del: new Set(['datetime']),
  img: new Set(['src', 'alt', 'width', 'height', 'loading', 'decoding']),
  ins: new Set(['datetime']),
  li: new Set(['value']),
  ol: new Set(['start', 'type']),
  q: new Set(['cite']),
  source: new Set(['src', 'type', 'media']),
  td: new Set(['colspan', 'rowspan', 'align']),
  th: new Set(['colspan', 'rowspan', 'align', 'scope']),
  time: new Set(['datetime']),
  track: new Set(['src', 'kind', 'label', 'srclang', 'default']),
  video: new Set([
    'src',
    'poster',
    'width',
    'height',
    'controls',
    'preload',
    'muted',
    'loop',
    'playsinline',
  ]),
};

const SAFE_ATTR_NAME_RE = /^[a-z][a-z0-9:_.-]*$/;
const SAFE_OL_TYPES = new Set(['1', 'a', 'A', 'i', 'I']);
const SAFE_PRELOAD_VALUES = new Set(['none', 'metadata', 'auto']);
const SAFE_TRACK_KINDS = new Set(['subtitles', 'captions', 'descriptions', 'chapters', 'metadata']);

/**
 * Sanitize a URL for a rendered link or media attribute.
 *
 * Relative URLs are allowed. Absolute URLs are restricted to schemes that
 * cannot execute script in a document context, and the network path of a
 * Windows share (`\\server\share`) is refused: opening one can send the
 * reader's Windows sign-in to that server. Media URLs additionally allow
 * `blob:` and image/audio/video `data:` URLs because Squisq uses both for
 * browser-local media previews and self-contained exports.
 */
export function sanitizeUrl(
  url: string | null | undefined,
  kind: UrlKind = 'link',
  options?: SanitizeUrlOptions,
): string | null {
  if (typeof url !== 'string') return null;

  const trimmed = url.trim();
  if (!trimmed) return null;

  const compact = stripUrlSchemeNoise(trimmed);
  if (/^(?:\\[\\/]|\/\\)/.test(compact)) return null;
  const colon = compact.indexOf(':');
  const firstPathChar = firstIndexOfAny(compact, ['/', '?', '#']);
  const hasScheme = colon >= 0 && (firstPathChar < 0 || colon < firstPathChar);

  if (!hasScheme) return trimmed;

  const scheme = compact.slice(0, colon).toLowerCase();
  if (kind === 'media') {
    if (scheme === 'data') return SAFE_DATA_MEDIA_RE.test(compact) ? trimmed : null;
    return SAFE_MEDIA_SCHEMES.has(scheme) ? trimmed : null;
  }

  if (SAFE_LINK_SCHEMES.has(scheme)) return trimmed;
  if (options?.extraLinkSchemes?.includes(scheme) && !NEVER_ALLOWED_SCHEMES.has(scheme)) {
    return trimmed;
  }
  return null;
}

/**
 * Return a sanitized copy of an HtmlNode tree. The original parsed tree is left
 * untouched so markdown stringify can still preserve source fidelity.
 */
export function sanitizeHtmlNodes(nodes: HtmlNode[], options?: SanitizeUrlOptions): HtmlNode[] {
  const out: HtmlNode[] = [];
  for (const node of nodes) {
    out.push(...sanitizeHtmlNode(node, options));
  }
  return out;
}

function sanitizeHtmlNode(node: HtmlNode, options?: SanitizeUrlOptions): HtmlNode[] {
  switch (node.type) {
    case 'htmlText':
      return [node];
    case 'htmlComment':
      return [];
    case 'htmlElement':
      return sanitizeHtmlElement(node, options);
  }
}

function sanitizeHtmlElement(node: HtmlElement, options?: SanitizeUrlOptions): HtmlNode[] {
  const tag = node.tagName.toLowerCase();

  if (tag === 'iframe') return sanitizeVideoEmbedIframe(node);
  if (DROP_WITH_CONTENT_TAGS.has(tag)) return [];

  const children = sanitizeHtmlNodes(node.children, options);
  if (!SAFE_TAGS.has(tag)) return children;

  return [
    {
      type: 'htmlElement',
      tagName: tag,
      attributes: sanitizeAttrs(tag, node.attributes, options),
      children,
      selfClosing: node.selfClosing,
    },
  ];
}

/**
 * A hosted-video player iframe (YouTube, Vimeo, …) survives as a fresh element
 * whose `src` is rebuilt from the provider's validated video id and whose
 * attributes are the canonical player set — nothing the author wrote is kept
 * except an integer `width`/`height` and the `title`. Every other iframe is
 * dropped with its content.
 */
function sanitizeVideoEmbedIframe(node: HtmlElement): HtmlNode[] {
  const found = videoEmbedFromIframe(node);
  if (!found) return [];
  const attributes = videoEmbedIframeAttributes(found.embed, found.title);
  for (const [rawName, value] of Object.entries(node.attributes)) {
    const name = rawName.toLowerCase();
    if ((name === 'width' || name === 'height') && isNonNegativeInteger(value)) {
      attributes[name] = value.trim();
    }
  }
  return [{ type: 'htmlElement', tagName: 'iframe', attributes, children: [], selfClosing: false }];
}

function sanitizeAttrs(
  tag: string,
  attrs: Record<string, string>,
  options?: SanitizeUrlOptions,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(attrs)) {
    const name = rawName.toLowerCase();
    if (!isAllowedAttr(tag, name)) continue;

    const value = String(rawValue);
    const safeValue = sanitizeAttrValue(tag, name, value, options);
    if (safeValue === null) continue;
    out[name] = safeValue;
  }
  if (tag === 'a' && out.target === '_blank') {
    out.rel = ensureRelTokens(out.rel, ['noopener', 'noreferrer']);
  }
  return out;
}

function isAllowedAttr(tag: string, name: string): boolean {
  if (!SAFE_ATTR_NAME_RE.test(name)) return false;
  if (name.startsWith('on')) return false;
  if (name.startsWith('aria-') || name.startsWith('data-')) return true;
  if (GLOBAL_ATTRS.has(name)) return true;
  return TAG_ATTRS[tag]?.has(name) ?? false;
}

function sanitizeAttrValue(
  tag: string,
  name: string,
  value: string,
  options?: SanitizeUrlOptions,
): string | null {
  if (name === 'href') return sanitizeUrl(value, 'link', options);
  if (name === 'src' || name === 'poster') return sanitizeUrl(value, 'media');
  if (
    (name === 'width' ||
      name === 'height' ||
      name === 'span' ||
      name === 'colspan' ||
      name === 'rowspan' ||
      name === 'value') &&
    !isNonNegativeInteger(value)
  ) {
    return null;
  }
  if (name === 'start' && !isInteger(value)) return null;
  if (name === 'type' && tag === 'ol' && !SAFE_OL_TYPES.has(value)) return null;
  if (name === 'preload' && !SAFE_PRELOAD_VALUES.has(value)) return null;
  if (name === 'kind' && tag === 'track' && !SAFE_TRACK_KINDS.has(value)) return null;
  if (name === 'align' && value !== 'left' && value !== 'right' && value !== 'center') return null;
  if (name === 'target')
    return value === '_blank' || value === '_self' || value === '_parent' || value === '_top'
      ? value
      : null;
  if (name === 'rel') return sanitizeRel(value);
  return value;
}

function sanitizeRel(value: string): string {
  return relTokens(value).join(' ');
}

function ensureRelTokens(value: string | undefined, required: string[]): string {
  const tokens = new Set(value ? relTokens(value) : []);
  for (const token of required) tokens.add(token);
  return Array.from(tokens).join(' ');
}

function relTokens(value: string): string[] {
  const tokens = value
    .split(/\s+/)
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean)
    .filter((token) => /^[a-z0-9_-]+$/.test(token));
  return Array.from(new Set(tokens));
}

function isInteger(value: string): boolean {
  return /^-?\d+$/.test(value.trim());
}

function isNonNegativeInteger(value: string): boolean {
  return /^\d+$/.test(value.trim());
}

function firstIndexOfAny(value: string, needles: string[]): number {
  let result = -1;
  for (const needle of needles) {
    const index = value.indexOf(needle);
    if (index >= 0 && (result < 0 || index < result)) result = index;
  }
  return result;
}

function stripUrlSchemeNoise(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f || char.trim() === '') continue;
    out += char;
  }
  return out;
}
