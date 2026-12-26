/**
 * HTML ↔ HtmlNode Conversion
 *
 * Parses raw HTML strings into the squisq HtmlNode tree representation
 * using hast-util-from-html (parse5-backed), and serializes HtmlNode trees
 * back to HTML strings with a lightweight custom serializer.
 */

import { fromHtml } from 'hast-util-from-html';
import type { HtmlNode } from './types.js';

// ============================================
// Hast → HtmlNode conversion
// ============================================

/** What hast records about an element parsed with `verbose`. */
interface HastElementData {
  position?: { properties?: Record<string, { start?: { offset?: number } } | undefined> };
}

/**
 * Mapping from hast DOM-style property names to HTML attribute names.
 * Only includes names where the property and attribute differ.
 */
const HAST_PROP_TO_ATTR = new Map([
  ['className', 'class'],
  ['htmlFor', 'for'],
  ['httpEquiv', 'http-equiv'],
  ['acceptCharset', 'accept-charset'],
]);

/** Attributes whose value is a list with commas; hast hands every list back as an array. */
const COMMA_LISTS = new Set(['accept', 'coords']);

/** HTML elements that never take a closing tag. */
export const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** The attribute a hast property stands for, for the few elements with no source of their own. */
function propertyToAttribute(prop: string): string {
  const renamed = HAST_PROP_TO_ATTR.get(prop);
  if (renamed) return renamed;

  // data-* attributes: dataFooBar → data-foo-bar, data1x → data-1x
  if (/^data[A-Z\d]/.test(prop)) {
    const name = prop.slice(4).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
    return 'data-' + name.replace(/^-/, '');
  }

  // aria-* attributes have one hyphen: ariaLabelledBy → aria-labelledby
  if (/^aria[A-Z]/.test(prop)) return 'aria-' + prop.slice(4).toLowerCase();

  // Most HTML attributes are lowercase (tabIndex → tabindex, readOnly → readonly, etc.)
  return prop.toLowerCase();
}

/** Where a hast element comes from. */
interface HastSource {
  html: string;
  /** Inside `<svg>`, whose attribute names can have capitals. */
  svg: boolean;
}

/**
 * The attribute's name as the source has it, because a hast property name does
 * not say which name it came from: `strokeWidth` was `stroke-width`, `viewBox`
 * was `viewBox`. Case only counts in SVG, and only where hast agrees with it.
 */
function attributeName(
  prop: string,
  data: HastElementData | undefined,
  { html, svg }: HastSource,
): string {
  const offset = data?.position?.properties?.[prop]?.start?.offset;
  const written =
    offset === undefined ? null : /^[^\t\n\f\r />][^\t\n\f\r />=]*/.exec(html.slice(offset));
  if (!written) return propertyToAttribute(prop);
  return svg && written[0] === prop ? prop : written[0].toLowerCase();
}

function convertHastProperties(
  properties: Record<string, unknown>,
  data: HastElementData | undefined,
  source: HastSource,
): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value === false || value === undefined || value === null) continue;

    const attrName = attributeName(key, data, source);

    if (value === true) {
      attrs[attrName] = '';
    } else if (Array.isArray(value)) {
      attrs[attrName] = value.join(COMMA_LISTS.has(attrName) ? ',' : ' ');
    } else {
      attrs[attrName] = String(value);
    }
  }
  return attrs;
}

function hastChildrenToNodes(children: unknown[], source: HastSource): HtmlNode[] {
  const result: HtmlNode[] = [];
  for (const child of children) {
    const node = hastNodeToHtmlNode(child as Record<string, unknown>, source);
    if (node) result.push(node);
  }
  return result;
}

/** SVG elements that hold HTML. */
const HTML_IN_SVG = new Set(['foreignObject', 'desc', 'title']);

function hastNodeToHtmlNode(node: Record<string, unknown>, source: HastSource): HtmlNode | null {
  switch (node.type) {
    case 'element': {
      const tagName = node.tagName as string;
      const properties = (node.properties ?? {}) as Record<string, unknown>;
      const children = (node.children ?? []) as unknown[];
      const svg = source.svg || tagName === 'svg';
      return {
        type: 'htmlElement',
        tagName,
        attributes: convertHastProperties(properties, node.data as HastElementData | undefined, {
          html: source.html,
          svg,
        }),
        children: hastChildrenToNodes(children, {
          html: source.html,
          svg: svg && !HTML_IN_SVG.has(tagName),
        }),
        selfClosing: VOID_ELEMENTS.has(tagName) && children.length === 0,
      };
    }
    case 'text':
      return {
        type: 'htmlText',
        value: node.value as string,
      };
    case 'comment':
      return {
        type: 'htmlComment',
        value: node.value as string,
      };
    case 'doctype':
      // Doctype nodes are rare in markdown HTML; skip them
      return null;
    default:
      return null;
  }
}

function toHast(html: string): ReturnType<typeof fromHtml> {
  try {
    return fromHtml(html, { fragment: true, verbose: true });
  } catch {
    // `verbose` throws on an attribute named `constructor`.
    return fromHtml(html, { fragment: true });
  }
}

// ============================================
// Public API
// ============================================

/**
 * Parse a raw HTML string into an HtmlNode[] tree.
 *
 * Uses the HTML5 parsing algorithm (via parse5) for correct handling of
 * self-closing tags, optional end tags, entity decoding, etc.
 */
export function parseHtmlToNodes(html: string): HtmlNode[] {
  if (!html || !html.trim()) return [];

  try {
    return hastChildrenToNodes(toHast(html).children as unknown[], { html, svg: false });
  } catch {
    // If parsing fails, return the raw text as a single text node
    return [{ type: 'htmlText', value: html }];
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Escape text content. Parsing DECODES entities (`&lt;img&gt;` becomes the
 * text `<img>`), so writing a text node back verbatim would turn escaped text
 * into live markup — after the sanitizer has already passed it as text.
 */
function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Elements whose content the parser keeps as raw text (no entity decoding). */
const RAW_TEXT_ELEMENTS = new Set(['script', 'style']);

function stringifyNode(node: HtmlNode, rawText = false): string {
  switch (node.type) {
    case 'htmlElement': {
      const attrs = Object.entries(node.attributes)
        .map(([k, v]) => (v === '' ? k : `${k}="${escapeHtmlAttr(v)}"`))
        .join(' ');
      const open = attrs ? `<${node.tagName} ${attrs}>` : `<${node.tagName}>`;

      if (node.selfClosing) return open;

      const raw = RAW_TEXT_ELEMENTS.has(node.tagName.toLowerCase());
      const inner = node.children.map((child) => stringifyNode(child, raw)).join('');
      return `${open}${inner}</${node.tagName}>`;
    }
    case 'htmlText':
      return rawText ? node.value : escapeHtmlText(node.value);
    case 'htmlComment':
      return `<!--${node.value}-->`;
  }
}

/**
 * Serialize an HtmlNode[] tree back to an HTML string.
 */
export function stringifyHtmlNodes(nodes: HtmlNode[]): string {
  return nodes.map((node) => stringifyNode(node)).join('');
}
