/**
 * Reading the XML of Word files for import. Some writers leave out the
 * namespace, so elements and attributes are found by their local names too.
 */

import { NS_WML } from '../ooxml/namespaces.js';

/**
 * Get the first element child with a given local name.
 * Handles both namespaced and non-namespaced elements.
 */
export function getFirstChildElement(
  parent: Element | Document,
  localName: string,
): Element | null {
  for (const child of Array.from(parent.children ?? [])) {
    if (child.localName === localName) return child;
  }
  return null;
}

export function getAllChildElements(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  for (const child of Array.from(parent.children)) {
    if (child.localName === localName) result.push(child);
  }
  return result;
}

export function getAllElements(doc: Document | Element, localName: string): Element[] {
  // Try namespace-aware first
  const nsEls =
    'getElementsByTagNameNS' in doc ? doc.getElementsByTagNameNS(NS_WML, localName) : null;
  if (nsEls && nsEls.length > 0) return Array.from(nsEls);

  // Fallback: try with w: prefix
  const prefixed = doc.getElementsByTagName(`w:${localName}`);
  if (prefixed.length > 0) return Array.from(prefixed);

  // Final fallback: bare name
  return Array.from(doc.getElementsByTagName(localName));
}

/**
 * Get the first element with given local name in the document or subtree.
 */
export function getFirstElement(doc: Document | Element, localName: string): Element | null {
  const els = getAllElements(doc, localName);
  return els.length > 0 ? els[0] : null;
}

/**
 * Get a w:-prefixed attribute, trying namespace-aware first then fallback.
 */
export function getAttr(el: Element, localName: string): string | null {
  return el.getAttributeNS(NS_WML, localName) || el.getAttribute(`w:${localName}`) || null;
}

/** The whole number a direct child's `w:val` holds, or null when it holds none. */
export function childInt(parent: Element, localName: string): number | null {
  const child = getFirstChildElement(parent, localName);
  const value = child ? parseInt(getAttr(child, 'val') ?? '', 10) : NaN;
  return Number.isNaN(value) ? null : value;
}

export function hasChildElement(parent: Element, localName: string): boolean {
  return getFirstChildElement(parent, localName) !== null;
}

export function getParagraphStyleId(pPr: Element | null): string | null {
  if (!pPr) return null;
  const pStyle = getFirstChildElement(pPr, 'pStyle');
  if (!pStyle) return null;
  return getAttr(pStyle, 'val');
}

/**
 * Get all text content from an element: its w:t descendants, with the line
 * breaks, tabs and hyphens Word keeps as elements between them.
 */
export function getElementTextContent(el: Element): string {
  const parts: string[] = [];

  function walk(node: Element): void {
    // Properties hold tab stops, which share their name with a typed tab.
    if (node.localName === 'pPr' || node.localName === 'rPr') return;
    if (node.localName === 't') {
      parts.push(node.textContent ?? '');
    } else if (node.localName === 'br' || node.localName === 'cr') {
      parts.push('\n');
    } else if (node.localName === 'tab') {
      parts.push('\t');
    } else if (node.localName === 'noBreakHyphen') {
      parts.push('-');
    }
    for (const child of Array.from(node.children)) {
      walk(child);
    }
  }

  walk(el);
  return parts.join('');
}

/** The local names of everything inside, so that later searches know what is not there. */
export function localNames(el: Element): ReadonlySet<string> {
  const names = new Set<string>();
  const walk = (parent: Element): void => {
    for (const child of Array.from(parent.children)) {
      names.add(child.localName);
      walk(child);
    }
  };
  walk(el);
  return names;
}

/** Every element inside with the given local name, in document order. */
export function findDescendants(el: Element, localName: string): Element[] {
  const results: Element[] = [];
  const walk = (parent: Element): void => {
    for (const child of Array.from(parent.children)) {
      if (child.localName === localName) results.push(child);
      walk(child);
    }
  };
  walk(el);
  return results;
}
