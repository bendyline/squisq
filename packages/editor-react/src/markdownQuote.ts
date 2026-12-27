/**
 * Blockquotes for the Tiptap bridge: which lines are quote lines, and a
 * quote's body in both directions. A quote holds blocks, not just paragraphs
 * -- a list, task list, code block, table or nested quote must survive a save.
 *
 * A quote that opens with `[!NOTE]` is an alert. It stays a `<blockquote>`,
 * carrying its kind and title as attributes, so every command that works on a
 * quote works on it; `alerts/AlertExtension.ts` draws it.
 *
 * The bridge's converters are injected (`QuoteConverters`) because a quote's
 * nested blocks are converted by the bridge itself, which imports this module.
 */

import {
  alertMarkerLine,
  markdownAlertKind,
  parseMarkdown,
  readAlert,
  type MarkdownAlertKind,
} from '@bendyline/squisq/markdown';
import { isFenceClose, matchFenceOpen } from './markdownFence';
import { IMAGE_ROW, imageLineToHtml } from './tiptap/inlineMarkdown';

/** Three or more `-`, `*` or `_`, spaced or not: a rule. The regex source, past any indent. */
export const THEMATIC_BREAK = String.raw`(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$`;

/**
 * The attributes an alert's `<blockquote>` carries. The title is URI-encoded:
 * a DOM writes a `>` inside an attribute as it is, and the bridge's tag
 * patterns would take it for the end of the tag.
 */
export const ALERT_KIND_ATTR = 'data-squisq-alert';
export const ALERT_TITLE_ATTR = 'data-squisq-alert-title';

export function alertAttributes(kind: MarkdownAlertKind, title = ''): Record<string, string> {
  return {
    [ALERT_KIND_ATTR]: kind,
    ...(title ? { [ALERT_TITLE_ATTR]: encodeURIComponent(title) } : {}),
  };
}

export function decodeAlertTitle(value: string | null | undefined): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    // Hand-written or foreign markup: keep the words as they are.
    return value;
  }
}

/** A rule, or the images of one line. */
const RE_EMPTY_ELEMENT = new RegExp(`^<hr\\b[^>]*>|^${IMAGE_ROW}`, 'i');

/** The bridge conversions a quote body delegates its nested blocks to. */
export interface QuoteConverters {
  markdownToHtml(markdown: string): string;
  inlineToHtml(text: string): string;
  htmlToMarkdown(html: string): string;
  /** A paragraph's lines, escaped where one would read back as another block. */
  htmlToInline(html: string): string;
  matchBalancedTag(html: string, start: number, tag: string): { inner: string; end: number } | null;
}

/** A blockquote line: up to three spaces, `>`, an optional space, and maybe nothing else. */
const RE_QUOTE_LINE = /^ {0,3}>[ \t]?/;

export function isQuoteLine(line: string): boolean {
  return RE_QUOTE_LINE.test(line);
}

export function quoteLineContent(line: string): string {
  const content = line.replace(RE_QUOTE_LINE, '');
  return content.trim() ? content : '';
}

/** The kind and title on a `<blockquote …>` tag, or null for an ordinary quote. */
export function alertOfTag(tag: string): { kind: MarkdownAlertKind; title: string } | null {
  const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  const kind = markdownAlertKind(attribute(ALERT_KIND_ATTR));
  return kind ? { kind, title: decodeAlertTitle(attribute(ALERT_TITLE_ATTR)) } : null;
}

/** An alert's opening, and the body lines that follow it. */
export interface QuoteAlert {
  kind: MarkdownAlertKind;
  /** The author's title as written, or empty when the kind's name heads it. */
  title: string;
  body: string[];
  /** The body's first line sits straight under the marker, in the marker's paragraph. */
  underMarker: boolean;
}

const RE_ALERT_MARKER = /^\[!(\w+)\][^\S\n]*/;

/**
 * The alert a quote's body opens with, or null for an ordinary quote. Core's
 * own reader decides whether words beside the marker are a title or the
 * alert's text, so the Write view agrees with every other view.
 */
export function readQuoteAlert(body: string[]): QuoteAlert | null {
  const marker = RE_ALERT_MARKER.exec(body[0] ?? '');
  if (!marker || !markdownAlertKind(marker[1])) return null;
  const [node] = parseMarkdown(body.map((line) => `> ${line}`).join('\n')).children;
  const alert = node ? readAlert(node) : null;
  if (!alert) return null;
  const beside = body[0].slice(marker[0].length).trimEnd();
  const rest = body.slice(1);
  if (beside && !alert.customTitle) {
    return { kind: alert.kind, title: '', body: [beside, ...rest], underMarker: false };
  }
  return {
    kind: alert.kind,
    // A hard break may end the title's line; it is not part of the title.
    title: beside.replace(/\\$/, '').trimEnd(),
    // A bare `>` under the marker only sets it off from the text.
    body: rest[0] === '' ? rest.slice(1) : rest,
    underMarker: rest[0] !== '',
  };
}

/** A first line that Markdown reads as its own block straight after the marker. */
const RE_OPENS_UNDER_MARKER = /^> (?:[-*+]\s+\S|1[.)]\s+\S|```|~~~|#{1,6}(?:\s|$)|>)/;

/** `lines` (a quote's `>` lines) as the alert of this kind and title. */
export function alertLines(kind: MarkdownAlertKind, title: string, lines: string[]): string[] {
  // A table, rule or late-numbered list needs a bare `>` before it: straight
  // under the marker it would be read as part of the marker's paragraph.
  const first = lines[0] ?? '>';
  const apart = RE_QUOTE_BLOCK_START.test(quoteLineContent(first));
  return [
    `> ${alertMarkerLine(kind, title)}`,
    ...(apart && !RE_OPENS_UNDER_MARKER.test(first) ? ['>'] : []),
    ...lines,
  ];
}

/**
 * Quote-body lines that open a nested block rather than an inline paragraph:
 * a list or task item, fence, table row, ATX heading, thematic break, or a
 * nested quote. Media lines stay inline, as they always have inside quotes.
 */
const RE_QUOTE_BLOCK_START = new RegExp(
  '^ {0,3}(?:#{1,6}(?:\\s|$)|>|[-*+]\\s|\\d+[.)]\\s|```|~~~|\\||' + THEMATIC_BREAK + ')',
);
const RE_LIST_ITEM_LINE = /^\s*(?:[-*+]|\d+[.)])\s/;
/** A numbered item that is not the first: it cannot start a list in the middle of a paragraph. */
const RE_LATE_NUMBER = /^ {0,3}(?!0*1[.)])\d+[.)]\s/;

/**
 * Index one past the last line of the nested block that starts at `start`.
 * A fence runs to its closing fence; a table or nested quote runs while its
 * marker repeats; a list runs through its items, indented continuations and
 * any blank line that the list itself continues past. Headings and rules are
 * one line.
 */
function quoteBlockRunEnd(body: string[], start: number): number {
  const first = body[start].trimStart();
  const fence = matchFenceOpen(body[start]);
  if (fence) {
    for (let k = start + 1; k < body.length; k++) {
      if (isFenceClose(body[k], fence)) return k + 1;
    }
    return body.length;
  }
  const repeats = (marker: string) => {
    let k = start + 1;
    while (k < body.length && body[k].trimStart().startsWith(marker)) k++;
    return k;
  };
  if (first.startsWith('|')) return repeats('|');
  if (first.startsWith('>')) return repeats('>');
  if (!RE_LIST_ITEM_LINE.test(body[start])) return start + 1;
  const continuesList = (line: string | undefined) =>
    line !== undefined && (RE_LIST_ITEM_LINE.test(line) || /^\s+\S/.test(line));
  let k = start + 1;
  while (k < body.length) {
    if (continuesList(body[k])) {
      k++;
    } else if (body[k] === '' && continuesList(body[k + 1])) {
      k += 2;
    } else {
      break;
    }
  }
  return k;
}

/**
 * HTML for a quote's body (its lines with the `> ` removed). Plain lines keep
 * the bridge's convention -- one paragraph per line, a bare `>` an empty
 * paragraph -- while a run of block syntax parses as those blocks.
 *
 * A bare `>` directly after a nested block is the separator
 * `quoteBodyToMarkdown` writes there, not an empty paragraph.
 *
 * A number other than 1 straight under words is one of them, as every other
 * view reads it. `underMarker`: the body follows an alert's marker line with
 * nothing between, which counts as words.
 */
export function quoteBodyToHtml(
  body: string[],
  convert: QuoteConverters,
  underMarker = false,
): string {
  const parts: string[] = [];
  let afterBlock = false;
  let underWords = underMarker;
  for (let k = 0; k < body.length;) {
    const content = body[k];
    const words = underWords && RE_LATE_NUMBER.test(content);
    if (!words && RE_QUOTE_BLOCK_START.test(content)) {
      const end = quoteBlockRunEnd(body, k);
      parts.push(convert.markdownToHtml(body.slice(k, end).join('\n')));
      afterBlock = true;
      underWords = false;
      k = end;
      continue;
    }
    if (content === '' && afterBlock) {
      afterBlock = false;
      k++;
      continue;
    }
    // A picture is a block in the editor: a paragraph around it would stay behind, empty.
    const images = imageLineToHtml(content);
    underWords = content !== '' && !images;
    if (images) parts.push(...images);
    else parts.push(content ? `<p>${convert.inlineToHtml(content)}</p>` : '<p></p>');
    afterBlock = false;
    k++;
  }
  return parts.join('');
}

/**
 * Markdown lines (each `>`-prefixed) for a blockquote's inner HTML: the
 * inverse of `quoteBodyToHtml`. Paragraphs and pictures write one `> ` line
 * each, an empty paragraph a bare `>`; any other block -- a list, task list, code block,
 * table, rule or nested quote -- is serialized in full and prefixed, then
 * separated from whatever follows by a bare `>` so CommonMark readers do not
 * fold the next paragraph into it.
 */
export function quoteBodyToMarkdown(inner: string, convert: QuoteConverters): string[] {
  const out: string[] = [];
  let rest = inner.trim();
  let afterBlock = false;
  while (rest.length > 0) {
    const paragraph = /^<p\b[^>]*>(.*?)<\/p>/s.exec(rest);
    if (paragraph) {
      if (afterBlock) out.push('>');
      afterBlock = false;
      const inline = convert.htmlToInline(paragraph[1]);
      // An empty quote paragraph is the separator `markdownToTiptap` read
      // from a bare `>`; write it back the same way.
      if (!inline.trim()) {
        out.push('>');
      } else {
        for (const quoteLine of inline.split('\n')) out.push('> ' + quoteLine);
      }
      rest = rest.slice(paragraph[0].length).trimStart();
      continue;
    }
    const empty = RE_EMPTY_ELEMENT.exec(rest);
    const tag = /^<([a-z][a-z0-9]*)\b/i.exec(rest)?.[1];
    const element = empty
      ? { end: empty[0].length }
      : tag
        ? convert.matchBalancedTag(rest, 0, tag)
        : null;
    if (!element) {
      // Unrecognized markup: keep its text rather than drop it.
      if (afterBlock) out.push('>');
      const inline = convert.htmlToInline(rest);
      for (const quoteLine of inline.split('\n')) out.push(inline.trim() ? '> ' + quoteLine : '>');
      break;
    }
    const blockLines = convert
      .htmlToMarkdown(rest.slice(0, element.end))
      .replace(/\n+$/, '')
      .split('\n');
    const underWords = (out[out.length - 1] ?? '>') !== '>' && RE_LATE_NUMBER.test(blockLines[0]);
    if (afterBlock || underWords) out.push('>');
    for (const blockLine of blockLines) out.push(blockLine ? '> ' + blockLine : '>');
    afterBlock = !empty || /^<hr/i.test(empty[0]);
    rest = rest.slice(element.end).trimStart();
  }
  return out;
}
