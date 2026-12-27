/**
 * Rich table cells.
 *
 * A GFM table cell holds only inline content, so the Write view stores a cell
 * that holds blocks — a checklist, a list, several paragraphs — as one
 * sanitized HTML envelope on the row's single line:
 *
 *   | <div data-squisq-table-cell=""><ul data-type="taskList"><li data-checked="false" …>…</li></ul></div> |
 *
 * Parsed as Markdown, that is a run of inline HTML tags around the text, which
 * a renderer other than the editor would print verbatim. The text between them
 * is HTML too: a URL or a `*` in it is not Markdown.
 * {@link readRichTableCellHtml} turns the envelope into inline content
 * any renderer can draw: one line per paragraph or list item, list items
 * marked •, 1., ☐ or ☑, the lines joined by hard breaks, bold, italic, code
 * and links kept. The original envelope is returned too, so writing the
 * document back to Markdown reproduces the cell the editor can reopen.
 */

import type { HtmlNode, MarkdownInlineNode } from './types.js';
import { parseHtmlToNodes } from './htmlParse.js';

export const RICH_TABLE_CELL_OPEN = '<div data-squisq-table-cell="">';
const RICH_TABLE_CELL_CLOSE = '</div>';

/** Inline formatting a rich cell's HTML can carry into the readable form. */
type Mark =
  | { kind: 'strong' | 'emphasis' | 'delete' | 'code' }
  | { kind: 'link'; url: string; title: string | null };

type ListFrame = { kind: 'bullet' | 'task' } | { kind: 'ordered'; next: number };

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'li',
  'blockquote',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);
const HEADING_TAG = /^h[1-6]$/;

/** Escape text the way the Write view writes it into the envelope. */
function escapeCellText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\|/g, '&#124;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;');
}

function markOf(name: string, attributes: Record<string, string>): Mark | null {
  switch (name) {
    case 'strong':
    case 'b':
      return { kind: 'strong' };
    case 'em':
    case 'i':
      return { kind: 'emphasis' };
    case 's':
    case 'del':
    case 'strike':
      return { kind: 'delete' };
    case 'code':
      return { kind: 'code' };
    case 'a':
      return { kind: 'link', url: attributes.href ?? '', title: attributes.title || null };
    default:
      return null;
  }
}

function wrap(text: string, marks: readonly Mark[]): MarkdownInlineNode {
  let node: MarkdownInlineNode = marks.some((mark) => mark.kind === 'code')
    ? { type: 'inlineCode', value: text }
    : { type: 'text', value: text };
  for (let i = marks.length - 1; i >= 0; i--) {
    const mark = marks[i];
    if (mark.kind === 'code') continue;
    node =
      mark.kind === 'link'
        ? { type: 'link', url: mark.url, title: mark.title, children: [node] }
        : { type: mark.kind, children: [node] };
  }
  return node;
}

/**
 * When `children` (a table cell's parsed inline content) is a Write-view rich
 * cell, its readable inline form and its original HTML envelope; otherwise
 * null. Only cells made purely of the envelope's tags, text and line breaks
 * qualify, so an ordinary cell is never touched. `parseMarkdown` reads the
 * cell from its source instead, where its text can hold anything.
 */
export function readRichTableCell(
  children: readonly MarkdownInlineNode[],
): { inlines: MarkdownInlineNode[]; html: string } | null {
  const html: string[] = [];
  for (const child of children) {
    if (child.type === 'htmlInline') html.push(child.rawHtml);
    else if (child.type === 'text') html.push(escapeCellText(child.value));
    else return null;
  }
  if (html[0] !== RICH_TABLE_CELL_OPEN || html[html.length - 1] !== RICH_TABLE_CELL_CLOSE) {
    return null;
  }
  return readRichTableCellHtml(html.join(''));
}

/** {@link readRichTableCell} for a whole envelope as the source has it. */
export function readRichTableCellHtml(
  html: string,
): { inlines: MarkdownInlineNode[]; html: string } | null {
  const [envelope, ...beside] = parseHtmlToNodes(html);
  if (envelope?.type !== 'htmlElement' || beside.length > 0) return null;

  const lines: MarkdownInlineNode[][] = [[]];
  let lineHasText = false;
  const startLine = () => {
    if (lines[lines.length - 1].length > 0) lines.push([]);
    lineHasText = false;
  };

  const read = (
    nodes: readonly HtmlNode[],
    marks: readonly Mark[],
    lists: readonly ListFrame[],
  ): void => {
    for (const node of nodes) {
      if (node.type === 'htmlText') {
        // `\|` is the row's own spelling of a pipe.
        const text = node.value.replace(/\\\|/g, '|');
        lines[lines.length - 1].push(wrap(text, marks));
        lineHasText = true;
        continue;
      }
      if (node.type !== 'htmlElement') continue;
      const { tagName: name, attributes, children } = node;

      if (name === 'br') {
        lines.push([]);
        lineHasText = false;
      } else if (name === 'ul' || name === 'ol') {
        const start = Number.parseInt(attributes.start ?? '', 10);
        const list: ListFrame =
          name === 'ol'
            ? { kind: 'ordered', next: Number.isNaN(start) ? 1 : start }
            : { kind: attributes['data-type'] === 'taskList' ? 'task' : 'bullet' };
        read(children, marks, [...lists, list]);
      } else if (BLOCK_TAGS.has(name)) {
        // A paragraph inside a list item continues the item's own line. The item
        // itself always has a line of its own, even with nothing after its marker.
        if (lineHasText || name === 'li') startLine();
        if (name === 'li') {
          const list = lists[lists.length - 1];
          const indent = '  '.repeat(Math.max(0, lists.length - 1));
          const marker =
            list?.kind === 'task'
              ? attributes['data-checked'] === 'true'
                ? '☑ '
                : '☐ '
              : list?.kind === 'ordered'
                ? `${String(list.next++)}. `
                : '• ';
          lines[lines.length - 1].push({ type: 'text', value: indent + marker });
        }
        read(children, HEADING_TAG.test(name) ? [...marks, { kind: 'strong' }] : marks, lists);
        if (lineHasText || name === 'li') startLine();
      } else {
        const mark = markOf(name, attributes);
        read(children, mark ? [...marks, mark] : marks, lists);
      }
    }
  };
  read([envelope], [], []);

  const inlines: MarkdownInlineNode[] = [];
  lines
    .filter((line) => line.length > 0)
    .forEach((line, index) => {
      if (index > 0) inlines.push({ type: 'break' });
      inlines.push(...line);
    });
  return { inlines, html };
}

interface SourceNode {
  type: string;
  value?: string;
  children?: SourceNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
  data?: { richTableCell?: string };
}

/**
 * Keep, on each rich cell of a tree the Markdown parser just made from
 * `source`, the envelope as it was written: the parser has read the text in it
 * as Markdown.
 */
export function keepRichTableCellSource(tree: SourceNode, source: string): void {
  if (!source.includes(RICH_TABLE_CELL_OPEN)) return;
  // The parser does not count a byte order mark.
  const text = source.replace(/^\uFEFF/, '');
  const visit = (node: SourceNode): void => {
    if (node.type !== 'tableCell') {
      node.children?.forEach(visit);
      return;
    }
    const first = node.children?.[0];
    const last = node.children?.[node.children.length - 1];
    if (first?.value === RICH_TABLE_CELL_OPEN && last?.value === RICH_TABLE_CELL_CLOSE) {
      const html = text.slice(first.position?.start.offset, last.position?.end.offset);
      node.data = { ...node.data, richTableCell: html };
    }
  };
  visit(tree);
}
