/**
 * HTML around Markdown. A blank line ends an HTML block, so in
 *
 *     <details>
 *     <summary>More</summary>
 *
 *     Some **Markdown**.
 *
 *     </details>
 *
 * the parser gives the opening tags, the paragraph and the closing tag as three
 * siblings. `nestHtmlBlocks` puts what lies between a pair of tags back inside
 * the element, for a renderer that draws HTML elements.
 */

import { VOID_ELEMENTS, parseHtmlToNodes } from './htmlParse.js';
import { sanitizeHtmlNodes } from './sanitize.js';
import type { HtmlNode, HtmlText, MarkdownBlockNode, MarkdownHtmlBlock } from './types.js';

/** Elements whose content is text, whatever it looks like. */
const TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);

/** The Markdown each place-holding text node stands for. */
const enclosed = new WeakMap<HtmlText, MarkdownBlockNode[]>();

const nested = new WeakMap<readonly MarkdownBlockNode[], MarkdownBlockNode[]>();

/**
 * The Markdown that belongs at a text node of an HTML block made by
 * {@link nestHtmlBlocks}; undefined for ordinary text.
 */
export function enclosedMarkdown(node: HtmlText): MarkdownBlockNode[] | undefined {
  return enclosed.get(node);
}

/**
 * The blocks with each run from an HTML block that opens an element to the one
 * that closes it as a single HTML block. Draw a text node inside it as its
 * {@link enclosedMarkdown} when it has some. An element that is never closed
 * encloses nothing. Returns the same array when there is nothing to nest.
 */
export function nestHtmlBlocks(nodes: MarkdownBlockNode[]): MarkdownBlockNode[] {
  const known = nested.get(nodes);
  if (known) return known;
  const out: MarkdownBlockNode[] = [];
  let next = 0;
  for (const [from, to] of enclosingRuns(nodes)) {
    const block = nestRun(nodes.slice(from, to + 1));
    if (!block) continue;
    out.push(...nodes.slice(next, from), block);
    next = to + 1;
  }
  const result = next === 0 ? nodes : [...out, ...nodes.slice(next)];
  nested.set(nodes, result);
  return result;
}

/** Index pairs of the blocks that open and close an element, outermost only. */
function enclosingRuns(nodes: readonly MarkdownBlockNode[]): [from: number, to: number][] {
  const open: { name: string; at: number }[] = [];
  const openNames = new Map<string, number>();
  const count = (name: string, by: number) => openNames.set(name, (openNames.get(name) ?? 0) + by);
  const runs: [number, number][] = [];
  nodes.forEach((node, at) => {
    if (node.type !== 'htmlBlock') return;
    for (const { name, closes } of tagsOf(node.rawHtml)) {
      if (!closes) {
        open.push({ name, at });
        count(name, 1);
      } else if (openNames.get(name)) {
        // What is still open inside it, such as an `<li>`, ends with it.
        let last;
        do {
          last = open.pop()!;
          count(last.name, -1);
        } while (last.name !== name);
        if (last.at === at) continue;
        while (runs.length > 0 && runs[runs.length - 1][1] >= last.at) {
          last.at = Math.min(last.at, runs.pop()![0]);
        }
        runs.push([last.at, at]);
      }
    }
  });
  return runs;
}

/** The tags of a piece of HTML, without the void elements. Stops at one that never ends. */
function tagsOf(html: string): { name: string; closes: boolean }[] {
  const tags: { name: string; closes: boolean }[] = [];
  const start = /<(\/?)([a-z][^\s/>]*)|<!--/giy;
  let at = 0;
  while ((at = html.indexOf('<', at)) >= 0) {
    start.lastIndex = at;
    const match = start.exec(html);
    if (!match) {
      at += 1;
      continue;
    }
    if (!match[2]) {
      at = html.indexOf('-->', at + 4);
      if (at < 0) break;
      continue;
    }
    let quote = '';
    for (at = start.lastIndex; at < html.length; at++) {
      const char = html[at];
      if (quote) {
        if (char === quote) quote = '';
      } else if (char === '"' || char === "'") quote = char;
      else if (char === '>') break;
    }
    if (at >= html.length) break;
    const name = match[2].toLowerCase();
    if (!VOID_ELEMENTS.has(name)) tags.push({ name, closes: match[1] !== '' });
    if (!match[1] && TEXT_ELEMENTS.has(name)) {
      const end = new RegExp(`</${name}`, 'gi');
      end.lastIndex = at;
      if (!end.test(html)) break;
      at = end.lastIndex - name.length - 2;
    }
  }
  return tags;
}

/** One HTML block for a run of blocks; null when a part of it would not be shown. */
function nestRun(run: MarkdownBlockNode[]): MarkdownBlockNode | null {
  const html = run.flatMap((node) => (node.type === 'htmlBlock' ? [node.rawHtml] : []));
  let mark = 'data-squisq-blocks';
  while (html.some((raw) => raw.includes(mark))) mark += '-';

  // An `<hr>` holds the place, because the HTML parser puts one where it puts
  // any block: beside a `<p>` or a `<table>`, never inside.
  const places: MarkdownBlockNode[][] = [];
  let source = '';
  let place: MarkdownBlockNode[] | undefined;
  for (const node of run) {
    // A block without its source is drawn from its elements, like the Markdown.
    if (node.type === 'htmlBlock' && node.rawHtml) {
      source += `${node.rawHtml}\n`;
      place = undefined;
    } else if (place) {
      place.push(node);
    } else {
      place = [node];
      source += `<hr ${mark}="${places.length}">\n`;
      places.push(place);
    }
  }
  const fill = (nodes: HtmlNode[]): HtmlNode[] =>
    nodes.map((node) => {
      if (node.type !== 'htmlElement') return node;
      const index = node.attributes[mark];
      if (index === undefined) return { ...node, children: fill(node.children) };
      // U+FFFC stands for an object in the text, so the block is not taken for empty.
      const text: HtmlText = { type: 'htmlText', value: '\uFFFC' };
      enclosed.set(text, places[Number(index)]);
      return text;
    });
  const htmlChildren = fill(parseHtmlToNodes(source));
  if (countPlaces(sanitizeHtmlNodes(htmlChildren)) !== places.length) return null;
  const first = run[0] as MarkdownHtmlBlock;
  return { ...first, rawHtml: html.join('\n'), htmlChildren };
}

function countPlaces(nodes: HtmlNode[]): number {
  return nodes.reduce((sum, node) => {
    if (node.type === 'htmlElement') return sum + countPlaces(node.children);
    return node.type === 'htmlText' && enclosed.has(node) ? sum + 1 : sum;
  }, 0);
}
