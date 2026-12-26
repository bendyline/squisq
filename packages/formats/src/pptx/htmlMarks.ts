/**
 * What a text layer's `html` marks (alerts, links) and its plain `paragraphs`
 * leave out. The two are read as one stream of characters, spaces aside, so an
 * element covers the paragraphs' characters at the same place in the stream.
 */

import { parseHtmlToNodes, type HtmlElement, type HtmlNode } from '@bendyline/squisq/markdown';
import { stripIconMarkers } from '@bendyline/squisq/icon-marker';

/** An element, by the characters of the stream it covers. */
export interface HtmlMark {
  element: HtmlElement;
  from: number;
  to: number;
}

/** The characters `text` adds to the stream. */
export function squeeze(text: string): string {
  return stripIconMarkers(text).replace(/\s+/gu, '');
}

/** The outermost elements of `html` that `pick` takes, or null when its stream is not `stream`. */
export function readHtmlMarks(
  html: string,
  stream: string,
  pick: (element: HtmlElement) => boolean,
): HtmlMark[] | null {
  let read = '';
  const marks: HtmlMark[] = [];
  const visit = (node: HtmlNode, inside: boolean): void => {
    if (node.type === 'htmlText') read += squeeze(node.value);
    // List markers, icons and spacers, which paragraphs do not hold as text.
    if (node.type !== 'htmlElement' || node.attributes['aria-hidden'] === 'true') return;
    const picked = !inside && pick(node);
    const from = read.length;
    for (const child of node.children) visit(child, inside || picked);
    if (picked) marks.push({ element: node, from, to: read.length });
  };
  for (const node of parseHtmlToNodes(html)) visit(node, false);
  return read === stream ? marks : null;
}
