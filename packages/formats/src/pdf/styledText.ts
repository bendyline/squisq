/** Text of an imported PDF with the look of its fonts, and the Markdown it becomes. */

import type { MarkdownInlineNode, MarkdownLink } from '@bendyline/squisq/markdown';
import { IMPORT_URL_PATTERN } from './styles.js';

export interface TextLook {
  bold: boolean;
  italic: boolean;
  mono: boolean;
}

export interface StyledRun extends TextLook {
  text: string;
}

const PLAIN: TextLook = { bold: false, italic: false, mono: false };

/** A space that a PDF leaves out: between two words, or two lines. */
export const SPACE: StyledRun = { ...PLAIN, text: ' ' };

const hasWords = (run: StyledRun) => /[\p{L}\p{N}]/u.test(run.text);

const looksLike = (a: TextLook, b: TextLook) =>
  a.bold === b.bold && a.italic === b.italic && a.mono === b.mono;

/** `runs` without the first `length` characters. */
export function withoutStart(runs: readonly StyledRun[], length: number): StyledRun[] {
  let rest = length;
  return runs.flatMap((run) => {
    const cut = Math.min(rest, run.text.length);
    rest -= cut;
    return cut < run.text.length ? [{ ...run, text: run.text.slice(cut) }] : [];
  });
}

/**
 * `runs` without a look that all of their words have: it is then how the
 * heading, the quote or the table header is set, and marks no word in it.
 */
export function withoutCommonLook(
  runs: readonly StyledRun[],
  looks: readonly ('bold' | 'italic')[],
): StyledRun[] {
  const words = runs.filter((run) => !run.mono && hasWords(run));
  const common = looks.filter((look) => words.length > 0 && words.every((run) => run[look]));
  return runs.map((run) =>
    common.reduce<StyledRun>((out, look) => ({ ...out, [look]: false }), run),
  );
}

/**
 * Runs that look alike joined into one. A space takes the look that the text on
 * both sides of it shares, and so stays outside any other mark. A dash or a
 * comma keeps a look only beside words that have it too.
 */
function joinedRuns(runs: readonly StyledRun[]): StyledRun[] {
  const pieces = runs.flatMap((run) =>
    run.text.split(/(\s+)/).flatMap((text) => (text ? [{ ...run, text }] : [])),
  );
  const isSpace = (run: StyledRun) => run.text.trim() === '';
  while (pieces.length > 0 && isSpace(pieces[0]!)) pieces.shift();
  while (pieces.length > 0 && isSpace(pieces[pieces.length - 1]!)) pieces.pop();
  const beside = (index: number, step: 1 | -1): StyledRun | undefined => {
    let at = index + step;
    while (pieces[at] && isSpace(pieces[at]!)) at += step;
    return pieces[at];
  };
  const settled = pieces.map((run, index): StyledRun => {
    const [before, after] = [beside(index, -1), beside(index, 1)];
    if (isSpace(run)) {
      return {
        text: run.text,
        bold: !!before?.bold && !!after?.bold,
        italic: !!before?.italic && !!after?.italic,
        mono: !!before && !!after && before.mono && looksLike(before, after),
      };
    }
    if (run.mono || hasWords(run)) return run;
    const kept = [before, after].some((other) => other && hasWords(other) && looksLike(other, run));
    return kept ? run : { ...PLAIN, text: run.text };
  });

  const joined: StyledRun[] = [];
  for (const run of settled) {
    const last = joined[joined.length - 1];
    if (last && looksLike(last, run)) last.text += run.text;
    else joined.push({ ...run });
  }
  return joined;
}

/**
 * Runs as the inline Markdown of one block: bold, italic, code, and links where
 * URLs stand when asked for. Spaces at either end are left out.
 */
export function inlineNodes(
  runs: readonly StyledRun[],
  { links }: { links: boolean },
): MarkdownInlineNode[] {
  const textOf = (run: StyledRun): MarkdownInlineNode[] =>
    run.mono
      ? [{ type: 'inlineCode', value: run.text }]
      : links
        ? textWithLinks(run.text)
        : [{ type: 'text', value: run.text }];
  const italics = (group: StyledRun[]) =>
    marked(group, 'italic', 'emphasis', (inner) => inner.flatMap(textOf));
  return marked(joinedRuns(runs), 'bold', 'strong', italics);
}

/** The children of `runs`, with each stretch that has `look` inside a `type` node. */
function marked(
  runs: readonly StyledRun[],
  look: 'bold' | 'italic',
  type: 'strong' | 'emphasis',
  childrenOf: (runs: StyledRun[]) => MarkdownInlineNode[],
): MarkdownInlineNode[] {
  const stretches: StyledRun[][] = [];
  for (const run of runs) {
    const last = stretches[stretches.length - 1];
    if (last && last[0]![look] === run[look]) last.push(run);
    else stretches.push([run]);
  }
  return stretches.flatMap((stretch) => {
    const children = childrenOf(stretch);
    return stretch[0]![look] ? [{ type, children } as MarkdownInlineNode] : children;
  });
}

/**
 * A URL as it stands in running text, less the punctuation of the sentence
 * around it. A closing parenthesis is part of the URL when the opening one is.
 */
function withoutSentenceEnd(url: string): string {
  let open = 0;
  let end = 0;
  for (; end < url.length; end++) {
    if (url[end] === '(') open++;
    else if (url[end] === ')' && --open < 0) break;
  }
  while ('?!.,:;*_~\'"\u2019\u201d'.includes(url[end - 1]!)) end--;
  return url.slice(0, end);
}

/** A string as text nodes, and link nodes wherever URL patterns are found. */
function textWithLinks(text: string): MarkdownInlineNode[] {
  const nodes: MarkdownInlineNode[] = [];
  let end = 0;
  for (const match of text.matchAll(IMPORT_URL_PATTERN)) {
    const url = withoutSentenceEnd(match[0]);
    if (match.index > end) nodes.push({ type: 'text', value: text.slice(end, match.index) });
    nodes.push({ type: 'link', url, children: [{ type: 'text', value: url }] } as MarkdownLink);
    end = match.index + url.length;
  }
  if (end < text.length) nodes.push({ type: 'text', value: text.slice(end) });
  return nodes;
}
