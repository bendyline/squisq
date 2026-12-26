/**
 * Links in a slide's text. A layer's words become PowerPoint paragraphs from
 * its plain `paragraphs`, which hold no links, so each link is carried over
 * as a range of that text: from the layer's `html` where it has one, else by
 * finding the link's words from the authored Markdown on the slide.
 */

import { iconMarker, splitIconMarkers } from '@bendyline/squisq/icon-marker';
import { extractPlainText, type MarkdownNode } from '@bendyline/squisq/markdown';
import type {
  Layer,
  TableLayer,
  TextLayer,
  TextParagraph,
  TextParagraphTable,
} from '@bendyline/squisq/schemas';
import type { LinkTarget } from './drawingXml.js';
import { readHtmlMarks, squeeze } from './htmlMarks.js';
import { layerParagraphs } from './textFit.js';

/** A link over part of a text, as a half-open UTF-16 range. */
export interface TextLink {
  start: number;
  end: number;
  target: LinkTarget;
}

/** The links of each cell, header row first. */
type CellLinks = readonly (readonly TextLink[])[][];

export interface LinkedTable extends TextParagraphTable {
  links?: CellLinks;
}

export interface LinkedParagraph extends TextParagraph {
  links?: readonly TextLink[];
  table?: LinkedTable;
}

export interface LinkedTableLayer extends TableLayer {
  content: TableLayer['content'] & { links?: CellLinks };
}

/** The text from `start` to `end`, cut where a link begins or ends. */
export function splitAtLinks(
  text: string,
  start: number,
  end: number,
  links: readonly TextLink[] = [],
): { text: string; target?: LinkTarget }[] {
  const parts: { text: string; target?: LinkTarget }[] = [];
  let at = start;
  for (const link of links) {
    const from = Math.max(link.start, at);
    const to = Math.min(link.end, end);
    if (from >= to) continue;
    if (from > at) parts.push({ text: text.slice(at, from) });
    parts.push({ text: text.slice(from, to), target: link.target });
    at = to;
  }
  if (at < end) parts.push({ text: text.slice(at, end) });
  return parts;
}

/** One string of the slide, with its icon markers blanked, and the links found in it. */
interface LinkedText {
  text: string;
  links: TextLink[];
}

/** Markdown nodes whose words run on from the text before them. */
const INLINE_PARENTS: ReadonlySet<string> = new Set([
  'emphasis',
  'strong',
  'delete',
  'superscript',
  'subscript',
  'link',
  'linkReference',
  'textDirective',
]);

/**
 * `layers` with the links of their text and table cells attached. `source` is
 * the slide's authored heading and body; `resolve` turns a URL into the
 * slide's relationship, or null for a link the deck must not carry.
 */
export function withTextLinks(
  layers: readonly Layer[],
  source: readonly MarkdownNode[],
  resolve: (url: string) => LinkTarget | null,
): Layer[] {
  const texts: LinkedText[] = [];
  const track = (text: string): TextLink[] => {
    const links: TextLink[] = [];
    texts.push({ text: withoutIcons(text), links });
    return links;
  };
  const trackCells = (rows: readonly (readonly string[])[]) => rows.map((row) => row.map(track));

  const linked = layers.map((layer): Layer => {
    if (layer.type === 'table') {
      const { headers, rows } = layer.content;
      const content = { ...layer.content, links: trackCells([headers, ...rows]) };
      return { ...layer, content } satisfies LinkedTableLayer;
    }
    if (layer.type !== 'text') return layer;
    // Paragraphs would make a flow of plain columns one merged list.
    if (layer.content.flow && !layer.content.paragraphs) return layer;
    const first = texts.length;
    const paragraphs = layerParagraphs(layer).map((paragraph): LinkedParagraph => {
      const { table } = paragraph;
      return table
        ? { ...paragraph, table: { ...table, links: trackCells([table.header, ...table.rows]) } }
        : { ...paragraph, links: track(paragraph.text) };
    });
    linkFromHtml(layer, texts.slice(first), resolve);
    return { ...layer, content: { ...layer.content, paragraphs } };
  });

  linkFromSource(texts, source, resolve);
  return texts.some(({ links }) => links.length > 0) ? linked : [...layers];
}

/** Icon markers as blanks, so an offset here is the same offset in `text`. */
function withoutIcons(text: string): string {
  return splitIconMarkers(text)
    .map((run) =>
      run.type === 'text' ? run.text : ' '.repeat(iconMarker(run.family, run.name).length),
    )
    .join('');
}

/** The links the layer's HTML marks, at the characters they cover. */
function linkFromHtml(
  layer: TextLayer,
  texts: readonly LinkedText[],
  resolve: (url: string) => LinkTarget | null,
): void {
  const { html } = layer.content;
  if (!html?.includes('<a ')) return;
  const stream = texts.map(({ text }) => squeeze(text)).join('');
  const marks = readHtmlMarks(html, stream, ({ tagName }) => tagName === 'a') ?? [];
  const targets = marks.map(({ element }) => resolve(element.attributes['href'] ?? ''));

  let base = 0;
  for (const { text, links } of texts) {
    /** Where each character of the stream sits in this text. */
    const offsets = [...text.matchAll(/\S/g)].map((match) => match.index);
    marks.forEach(({ from, to }, index) => {
      const target = targets[index];
      if (!target || to <= base || from >= base + offsets.length) return;
      const start = offsets[Math.max(from - base, 0)]!;
      const last = offsets[Math.min(to - base, offsets.length) - 1]!;
      if (start <= last) links.push({ start, end: last + 1, target });
    });
    base += offsets.length;
  }
}

/**
 * The authored links whose words the slide shows as often as the Markdown
 * does: the nth time there is the nth time here. Words a template dropped or
 * repeated leave no way to tell which are the link's, so they stay plain.
 */
function linkFromSource(
  texts: readonly LinkedText[],
  source: readonly MarkdownNode[],
  resolve: (url: string) => LinkTarget | null,
): void {
  let written = '';
  const links: { from: number; to: number; url: string }[] = [];
  const read = (node: MarkdownNode): void => {
    const from = written.length;
    if (!('children' in node)) written += extractPlainText(node);
    else for (const child of node.children) read(child as MarkdownNode);
    if (node.type === 'link') links.push({ from, to: written.length, url: node.url });
    if (!INLINE_PARENTS.has(node.type) && 'children' in node) written += '\n';
  };
  for (const node of source) read(node);

  for (const { from, to, url } of links) {
    const words = written.slice(from, to).trim().split(/\s+/u);
    if (!words[0]) continue;
    const pattern = new RegExp(
      words.map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('\\s+'),
      'gu',
    );
    const authored = [...written.matchAll(pattern)];
    const shown = texts
      // Cheaper than the pattern where a slide holds hundreds of paragraphs.
      .filter(({ text }) => words.every((word) => text.includes(word)))
      .flatMap((entry) => [...entry.text.matchAll(pattern)].map((match) => ({ entry, match })));
    if (authored.length !== shown.length) continue;
    const found = shown[authored.findIndex(({ index }) => index >= from && index < to)];
    if (!found) continue;
    const start = found.match.index;
    const end = start + found.match[0].length;
    if (found.entry.links.some((link) => link.start < end && link.end > start)) continue;
    const target = resolve(url);
    if (target) found.entry.links.push({ start, end, target });
  }
  for (const { links: own } of texts) own.sort((a, b) => a.start - b.start);
}
