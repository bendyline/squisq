/**
 * Shared plain-text helpers used by every format exporter.
 */

import type {
  HtmlNode,
  MarkdownBlockNode,
  MarkdownContainerDirective,
  MarkdownInlineNode,
} from '@bendyline/squisq/markdown';
import { isHtmlLineBreak, parseHtmlToNodes } from '@bendyline/squisq/markdown';

/** Elements whose content a page never shows as text. */
const UNSEEN_TAGS = new Set(['script', 'style']);

function htmlText(nodes: HtmlNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'htmlText') return node.value;
      if (node.type === 'htmlComment' || UNSEEN_TAGS.has(node.tagName)) return '';
      return htmlText(node.children);
    })
    .join('');
}

/** The text a reader would see of some raw HTML, with its entities decoded. */
export function stripHtmlTags(html: string): string {
  return htmlText(parseHtmlToNodes(html));
}

/** A `:::name[Label]` container as ordinary blocks: its label as a bold line, then its content. */
export function containerBlocks(node: MarkdownContainerDirective): MarkdownBlockNode[] {
  if (!node.label) return node.children;
  const label: MarkdownInlineNode = { type: 'text', value: node.label };
  return [
    { type: 'paragraph', children: [{ type: 'strong', children: [label] }] },
    ...node.children,
  ];
}

/** Flatten a single inline node to its plain-text content. */
export function inlineToPlainText(node: MarkdownInlineNode): string {
  switch (node.type) {
    case 'text':
    case 'inlineCode':
    case 'inlineMath':
      return node.value;
    case 'emphasis':
    case 'strong':
    case 'delete':
    case 'superscript':
    case 'subscript':
    case 'link':
    case 'linkReference':
      return extractPlainText(node.children);
    case 'textDirective':
      return node.children.length > 0 ? extractPlainText(node.children) : `:${node.name}`;
    case 'mention':
      return `@${node.displayName}`;
    case 'image':
    case 'imageReference':
      return node.alt ?? '';
    case 'inlineIcon':
      // Plain-text formats cannot associate one character with an embedded
      // icon face. Preserve the authored token instead of silently dropping it.
      return `{[${node.token}]}`;
    case 'break':
      return ' ';
    case 'htmlInline':
      return isHtmlLineBreak(node.rawHtml) ? ' ' : '';
    default:
      // A footnote marker: plain text has nowhere to put the note.
      return '';
  }
}

/** Flatten an array of inline nodes to their concatenated plain-text content. */
export function extractPlainText(nodes: MarkdownInlineNode[]): string {
  return nodes.map(inlineToPlainText).join('');
}
