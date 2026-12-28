/**
 * Quotes with remarks: passages that somebody marked in a text, and what they
 * say about them, kept as ordinary Markdown.
 *
 * ```markdown
 * ## Highlights
 *
 * > A lamp should be no brighter than the room needs.
 *
 * Ours is far too bright.
 * ```
 *
 * One section holds them. Each blockquote in it is a passage, and what follows
 * it, up to the next, is the remark. The text that is quoted is not touched, so
 * it can be somebody else's, a passage can cross a link or a paragraph, and
 * every Markdown app shows it. `findQuotes` finds the passages again in the
 * text as it is shown.
 *
 * All changes are edits of the source: the rest of the file stays as it was
 * written.
 */

import { readAlert } from './alerts.js';
import { parseMarkdown } from './parse.js';
import { plainTextToMarkdown } from './plainText.js';
import { applySourceTextEdits } from './sourceTextEdits.js';
import type { MarkdownBlockNode, MarkdownHeading } from './types.js';
import { extractPlainText } from './utils.js';

/** The section that holds the quotes. */
export interface QuoteSection {
  /** Its heading, compared without regard to case. */
  heading: string;
  /** The heading's level when the section is made. Default 2. */
  depth?: 1 | 2 | 3 | 4 | 5 | 6;
}

/** A passage, and what somebody says about it. */
export interface MarkdownQuote {
  /** The passage as plain text, with a blank line between its paragraphs. */
  text: string;
  /** The remark as Markdown, or an empty string. */
  remark: string;
}

/** A range of a text, in UTF-16 offsets. */
export interface TextRange {
  start: number;
  end: number;
}

interface SectionEntry extends MarkdownQuote, TextRange {
  /** Where the blockquote ends and the remark can begin. */
  quoteEnd: number;
}

interface FoundSection {
  heading: MarkdownHeading;
  nodes: MarkdownBlockNode[];
  entries: SectionEntry[];
  /** Where the next section starts, or the end of the source. */
  end: number;
}

const startOf = (node: MarkdownBlockNode): number => node.position?.start.offset ?? 0;
const endOf = (node: MarkdownBlockNode): number => node.position?.end.offset ?? 0;
const nameOf = (text: string): string => text.replace(/\s+/gu, ' ').trim().toLowerCase();

function findSection(source: string, { heading }: QuoteSection): FoundSection | null {
  const { children } = parseMarkdown(source, { parseHtml: false });
  const isHeading = (node: MarkdownBlockNode): node is MarkdownHeading => node.type === 'heading';
  const at = children.findIndex(
    (node) => isHeading(node) && nameOf(extractPlainText(node)) === nameOf(heading),
  );
  const found = children[at];
  if (!found || !isHeading(found)) return null;
  const rest = children.slice(at + 1);
  const next = rest.findIndex((node) => isHeading(node) && node.depth <= found.depth);
  const nodes = next < 0 ? rest : rest.slice(0, next);
  const entries: SectionEntry[] = [];
  for (const node of nodes) {
    if (node.type === 'blockquote' && !readAlert(node)) {
      const text = node.children
        .map((child) => extractPlainText(child, { softBreaks: 'space' }).trim())
        .filter(Boolean)
        .join('\n\n')
        .replace(/^\u2060/u, '');
      entries.push({
        text,
        remark: '',
        start: startOf(node),
        quoteEnd: endOf(node),
        end: endOf(node),
      });
      continue;
    }
    const entry = entries[entries.length - 1];
    if (entry) entry.end = endOf(node);
  }
  for (const entry of entries) entry.remark = source.slice(entry.quoteEnd, entry.end).trim();
  return { heading: found, nodes, entries, end: next < 0 ? source.length : startOf(rest[next]) };
}

/** The quotes in a section, in their order. None when there is no such section. */
export function readQuotes(source: string, section: QuoteSection): MarkdownQuote[] {
  const entries = findSection(source, section)?.entries ?? [];
  return entries.map(({ text, remark }) => ({ text, remark }));
}

/**
 * A passage as a blockquote. A passage that begins with `[!NOTE]` would be an
 * alert, even escaped, so a character that nobody sees goes before it.
 */
const quoteLines = (text: string): string =>
  plainTextToMarkdown(text.replace(/^(?=\[!)/u, '\u2060'), { linkify: false })
    .trim()
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');

/**
 * `write` with the remark as it is, if the source then still holds what
 * `expected` says. A heading, a quote or a fence that is never closed would
 * change what comes after it: such a remark is written as plain text.
 */
function writeRemark(
  section: QuoteSection,
  expected: readonly MarkdownQuote[],
  remark: string,
  write: (remark: string) => string,
): string {
  const written = write(remark);
  const found = readQuotes(written, section);
  const isKept =
    found.length === expected.length &&
    found.every((quote, at) => quote.remark === expected[at].remark);
  return isKept ? written : write(plainTextToMarkdown(remark, { linkify: false }).trim());
}

const newlineOf = (source: string): string => (source.includes('\r\n') ? '\r\n' : '\n');
const normalized = (text: string): string => text.replace(/\r\n?/gu, '\n').trim();

/**
 * Add a quote at the end of its section, which is made at the end of the
 * source when it is not there. A passage without any text adds nothing.
 */
export function addQuote(
  source: string,
  section: QuoteSection,
  quote: { text: string; remark?: string },
): string {
  const text = normalized(quote.text);
  if (!text) return source;
  const newline = newlineOf(source);
  const found = findSection(source, section);
  const last = found && (found.nodes[found.nodes.length - 1] ?? found.heading);
  const remark = normalized(quote.remark ?? '').replace(/\n/gu, newline);
  const expected = [...(found?.entries ?? []), { text, remark }];
  return writeRemark(section, expected, remark, (said) => {
    const blocks = [quoteLines(text), said].filter(Boolean);
    if (last) {
      const added = ['', ...blocks].join('\n\n').replace(/\r?\n/gu, newline);
      const at = endOf(last);
      return applySourceTextEdits(source, [
        { start: at, end: at, text: source.slice(at).trim() ? added : added + newline },
      ]);
    }
    const title = plainTextToMarkdown(section.heading, { linkify: false }).trim();
    const before = source.trimEnd();
    const all = [`${'#'.repeat(section.depth ?? 2)} ${title}`, ...blocks].join('\n\n');
    const lines = `${before ? '\n\n' : ''}${all}\n`.replace(/\r?\n/gu, newline);
    return before + lines;
  });
}

/** Say something else about the quote at `index`, or nothing (`''`). */
export function setQuoteRemark(
  source: string,
  section: QuoteSection,
  index: number,
  remark: string,
): string {
  const entries = findSection(source, section)?.entries ?? [];
  const entry = entries[index];
  if (!entry) return source;
  const newline = newlineOf(source);
  const next = normalized(remark).replace(/\n/gu, newline);
  if (next === entry.remark) return source;
  const expected = entries.map((one, at) => (at === index ? { ...one, remark: next } : one));
  return writeRemark(section, expected, next, (said) =>
    applySourceTextEdits(source, [
      {
        start: entry.quoteEnd,
        end: entry.end,
        text: said ? `\n\n${said}`.replace(/\r?\n/gu, newline) : '',
      },
    ]),
  );
}

/** Remove the quote at `index` with its remark, and a section that is then empty. */
export function removeQuote(source: string, section: QuoteSection, index: number): string {
  const found = findSection(source, section);
  const entry = found?.entries[index];
  if (!found || !entry) return source;
  const isOnly =
    found.entries.length === 1 && found.nodes.every((node) => startOf(node) >= entry.start);
  const before = source.slice(0, isOnly ? startOf(found.heading) : entry.start).trimEnd();
  const after = source.slice(found.entries[index + 1]?.start ?? found.end);
  const newline = newlineOf(source);
  if (!after.trim()) return before && before + newline;
  return before ? before + newline + newline + after : after;
}

// ── Finding a passage again ─────────────────────────────────────────

/**
 * What makes no difference between two ways to show a text: white space, which
 * a browser lays out anew, and characters that nobody sees.
 */
const UNSEEN = /[\s\u00ad\u200b-\u200d\u2060\ufeff]/u;

/** A text without its white space, and where each character of it was. */
function squeeze(text: string): { value: string; offsets: number[] } {
  let value = '';
  const offsets: number[] = [];
  for (let at = 0; at < text.length; at++) {
    if (UNSEEN.test(text[at])) continue;
    value += text[at];
    offsets.push(at);
  }
  return { value, offsets };
}

/**
 * Where each quote stands in a text. White space makes no difference, so the
 * text can be the source, what a browser selected, or the text nodes of a page
 * one after another.
 *
 * A quote that is not there, or that is there more than once, gives `null`:
 * marking another passage than the one somebody meant is worse than marking
 * none. {@link quotableRange} makes a selection one that is found again.
 */
export function findQuotes(text: string, quotes: readonly string[]): (TextRange | null)[] {
  if (quotes.length === 0) return [];
  const { value, offsets } = squeeze(text);
  return quotes.map((quote) => {
    const wanted = squeeze(quote).value;
    const at = onlyPlace(value, wanted);
    return at < 0 ? null : { start: offsets[at], end: offsets[at + wanted.length - 1] + 1 };
  });
}

/** Where `wanted` stands in `value`, or -1 when it is not there exactly once. */
function onlyPlace(value: string, wanted: string): number {
  const at = wanted ? value.indexOf(wanted) : -1;
  return at >= 0 && value.indexOf(wanted, at + 1) < 0 ? at : -1;
}

/** The most text that is read or added on each side of a selection. */
const CONTEXT_CHARS = 300;

/** A character of a script that puts no spaces between its words. */
const UNSPACED =
  '[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}]\\p{M}*';
const LETTERS = '[\\p{L}\\p{N}\\p{M}_]+';
/** A word, a sign, or white space. */
const WORD_RE = new RegExp(`${UNSPACED}|${LETTERS}(?:['\u2019]${LETTERS})*|\\s+|\\S`, 'gu');

/** Words and what stands between them, around a place in one line of a text. */
function wordsAround(text: string, from: number, to: number): TextRange[] {
  const lineStart = Math.max(text.lastIndexOf('\n', from - 1) + 1, from - CONTEXT_CHARS);
  const newline = text.indexOf('\n', to);
  const lineEnd = Math.min(newline < 0 ? text.length : newline, to + CONTEXT_CHARS);
  return Array.from(text.slice(lineStart, lineEnd).matchAll(WORD_RE), ({ index, 0: word }) => ({
    start: lineStart + index,
    end: lineStart + index + word.length,
  }));
}

/**
 * The passage to quote for a selection: whole words, without white space at
 * its ends, and wide enough to be the only one like it, so that
 * {@link findQuotes} finds it again. It grows by a word on each side, within
 * the lines that it starts and ends in. One that stays ambiguous there is
 * returned as it was selected. `null` when nothing visible is selected.
 */
export function quotableRange(text: string, selection: TextRange): TextRange | null {
  let start = Math.max(0, Math.min(selection.start, selection.end));
  let end = Math.min(text.length, Math.max(selection.start, selection.end));
  while (start < end && UNSEEN.test(text[start])) start++;
  while (end > start && UNSEEN.test(text[end - 1])) end--;
  if (start === end) return null;

  const words = wordsAround(text, start, end);
  let first = words.findIndex((word) => word.end > start);
  let last = words.length - 1;
  while (words[last].start >= end) last--;
  const passage = (): TextRange => ({ start: words[first].start, end: words[last].end });
  const { value } = squeeze(text);
  const isAlone = ({ start: from, end: to }: TextRange): boolean =>
    onlyPlace(value, squeeze(text.slice(from, to)).value) >= 0;

  const selected = passage();
  const step = (by: -1 | 1): boolean => {
    let at = by < 0 ? first : last;
    do at += by;
    while (words[at] && UNSEEN.test(text[words[at].start]));
    if (!words[at]) return false;
    if (by < 0) first = at;
    else last = at;
    return true;
  };
  while (!isAlone(passage())) {
    const grewAfter = step(1);
    const grewBefore = step(-1);
    if (!grewAfter && !grewBefore) return selected;
  }
  return passage();
}
