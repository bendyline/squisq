/**
 * The directives a paged document is written with.
 *
 * - `:::section{pages=lower-roman start=1}` — pages with their own setup
 * - `:::columns-box{border="bottom right"}` — two columns, parted by `+++`
 * - `:::signature{name="Dana Lee" title="Editor"}` — a line to sign on
 * - `:::style{name=notice}` — paragraphs in a style of the author's own
 * - `::toc{depth=3}`, `::citations{group=kind}`, `::page-break`; words in
 *   brackets, `::toc[Contents]`, are the title of the list
 * - `:cite[text]{#id kind=book}` — marks a source
 * - `:ref[page 4]{to=id show=page}` — another heading's page, number or text
 *
 * All are ordinary directives, so a program that doesn't know them still
 * shows the words inside.
 */

import { parseMarkdown } from '../../markdown/parse.js';
import { extractPlainText } from '../../markdown/utils.js';
import type {
  MarkdownBlockNode,
  MarkdownContainerDirective,
  MarkdownDocument,
  MarkdownInlineNode,
  MarkdownLeafDirective,
  MarkdownNode,
  MarkdownParagraph,
  MarkdownTextDirective,
} from '../../markdown/types.js';
import { slugify } from '../slug.js';
import { isRecord, readFlowValue } from './values.js';

export const CITATION_KINDS_FRONTMATTER_KEY = 'squisq-citation-kinds';

const COLUMN_BREAK = '+++';

export function isPaperContainer<Name extends 'section' | 'columns-box' | 'signature' | 'style'>(
  node: MarkdownNode,
  name: Name,
): node is MarkdownContainerDirective & { name: Name } {
  return node.type === 'containerDirective' && node.name === name;
}

export function isPaperLeaf<Name extends 'toc' | 'citations' | 'page-break'>(
  node: MarkdownNode,
  name: Name,
): node is MarkdownLeafDirective & { name: Name } {
  return node.type === 'leafDirective' && node.name === name;
}

export function isPaperMark<Name extends 'cite' | 'ref'>(
  node: MarkdownNode,
  name: Name,
): node is MarkdownTextDirective & { name: Name } {
  return node.type === 'textDirective' && node.name === name;
}

/** The title a list has in its brackets, as `::toc[Contents]`. Null without one. */
export function listTitle(node: MarkdownLeafDirective): MarkdownParagraph | null {
  return node.children.length > 0 ? { type: 'paragraph', children: node.children } : null;
}

// ── Columns ──────────────────────────────────────────────────────────────

/** A paragraph cut at each line that is only `+++`; one piece when it has none. */
function splitParagraph(node: MarkdownParagraph): MarkdownInlineNode[][] {
  const pieces: MarkdownInlineNode[][] = [[]];
  for (const child of node.children) {
    if (child.type !== 'text' || !child.value.includes(COLUMN_BREAK)) {
      pieces[pieces.length - 1]!.push(child);
      continue;
    }
    const index = node.children.indexOf(child);
    const startsLine = index === 0 || node.children[index - 1]!.type === 'break';
    const endsLine = index === node.children.length - 1;
    const lines = child.value.split('\n');
    let kept: string[] = [];
    lines.forEach((line, at) => {
      const whole =
        line.trim() === COLUMN_BREAK &&
        (at > 0 || startsLine) &&
        (at < lines.length - 1 || endsLine);
      if (!whole) {
        kept.push(line);
        return;
      }
      if (kept.length > 0) {
        pieces[pieces.length - 1]!.push({ type: 'text', value: kept.join('\n') });
      }
      kept = [];
      pieces.push([]);
    });
    if (kept.length > 0) pieces[pieces.length - 1]!.push({ type: 'text', value: kept.join('\n') });
  }
  return pieces;
}

/** The columns of a `:::columns-box`: its content, parted at each `+++`. */
export function columnsOf(node: MarkdownContainerDirective): MarkdownBlockNode[][] {
  const columns: MarkdownBlockNode[][] = [[]];
  for (const child of node.children) {
    const pieces = child.type === 'paragraph' ? splitParagraph(child) : null;
    if (!pieces || pieces.length === 1) {
      columns[columns.length - 1]!.push(child);
      continue;
    }
    pieces.forEach((piece, index) => {
      if (index > 0) columns.push([]);
      if (piece.length > 0) {
        columns[columns.length - 1]!.push({ type: 'paragraph', children: piece });
      }
    });
  }
  return columns;
}

export interface ColumnsBoxSettings {
  /** The edges of the first column that are ruled; `box` and `all` name every edge. */
  border: { top: boolean; right: boolean; bottom: boolean; left: boolean };
  /** Each column's share of the width, adding up to 1. */
  widths: number[];
}

export function readColumnsBox(
  node: MarkdownContainerDirective,
  columns: number,
): ColumnsBoxSettings {
  const named = new Set((node.attributes?.border ?? '').toLowerCase().split(/[\s,]+/));
  const every = named.has('all') || named.has('box');
  const shares = (node.attributes?.widths ?? '')
    .split(/[\s,:]+/)
    .filter(Boolean)
    .map((part) => parseFloat(part));
  const usable = shares.length === columns && shares.every((share) => share > 0);
  const widths = usable ? shares : new Array<number>(columns).fill(1);
  const total = widths.reduce((sum, width) => sum + width, 0);
  return {
    border: {
      top: every || named.has('top'),
      right: every || named.has('right'),
      bottom: every || named.has('bottom'),
      left: every || named.has('left'),
    },
    widths: widths.map((width) => width / total),
  };
}

// ── Sources ──────────────────────────────────────────────────────────────

export interface PaperSource {
  id: string;
  kind: string | null;
  /** How the index lists it. */
  text: MarkdownInlineNode[];
  plainText: string;
  /** Every place that cites it, in reading order. */
  marks: MarkdownTextDirective[];
}

export function citationId(node: MarkdownTextDirective): string {
  return node.attributes?.id || slugify(extractPlainText(node));
}

/** One line of Markdown as inline nodes. */
function inlineMarkdown(source: string): MarkdownInlineNode[] {
  const [first, ...others] = parseMarkdown(source).children;
  return first?.type === 'paragraph' && others.length === 0
    ? first.children
    : [{ type: 'text', value: source }];
}

function marksIn(node: MarkdownNode, found: MarkdownTextDirective[]): void {
  if (isPaperMark(node, 'cite')) found.push(node);
  if ('children' in node && Array.isArray(node.children)) {
    for (const child of node.children as MarkdownNode[]) marksIn(child, found);
  }
}

/**
 * The sources a document cites. A source is listed by the `full` text of the
 * first citation that has one, for where the running text adds a page or
 * shortens the title, else by the words of the first that names a kind.
 */
export function collectPaperSources(doc: Pick<MarkdownDocument, 'children'>): PaperSource[] {
  const marks: MarkdownTextDirective[] = [];
  for (const node of doc.children) marksIn(node, marks);
  const byId = new Map<string, MarkdownTextDirective[]>();
  for (const mark of marks) {
    const id = citationId(mark);
    byId.set(id, [...(byId.get(id) ?? []), mark]);
  }
  return [...byId].map(([id, cited]) => {
    const full = cited.find((mark) => mark.attributes?.full)?.attributes?.full;
    const named = cited.find((mark) => mark.attributes?.kind);
    const text = full
      ? inlineMarkdown(full)
      : (named ?? cited.find((mark) => mark.children.length > 0) ?? cited[0]!).children;
    return {
      id,
      kind: named?.attributes?.kind ?? null,
      text,
      plainText: extractPlainText({ type: 'paragraph', children: text })
        .replace(/\s+/g, ' ')
        .trim(),
      marks: cited,
    };
  });
}

export interface PaperSourceGroup {
  kind: string | null;
  /** Null for sources listed without a heading. */
  label: string | null;
  sources: PaperSource[];
}

const SORTER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Quotation marks and brackets before a title don't count in the alphabet. */
const sortKey = (source: PaperSource): string => source.plainText.replace(/^[^\p{L}\p{N}]+/u, '');

/**
 * The sources as an index lists them: in the alphabet, and by kind when asked.
 * `squisq-citation-kinds` gives each kind its heading and the order they are
 * in; a kind it doesn't name follows under its own name.
 */
export function groupPaperSources(
  sources: readonly PaperSource[],
  node: MarkdownLeafDirective,
  frontmatter: MarkdownDocument['frontmatter'],
): PaperSourceGroup[] {
  const sorted = [...sources].sort((a, b) => SORTER.compare(sortKey(a), sortKey(b)));
  const only = node.attributes?.kind;
  const wanted = only ? sorted.filter((source) => source.kind === only) : sorted;
  if (node.attributes?.group !== 'kind') {
    return wanted.length > 0 ? [{ kind: null, label: null, sources: wanted }] : [];
  }
  const value = readFlowValue(frontmatter?.[CITATION_KINDS_FRONTMATTER_KEY]);
  const labels = new Map(
    isRecord(value) ? Object.entries(value).map(([kind, label]) => [kind, String(label)]) : [],
  );
  const kinds = new Set<string | null>(labels.keys());
  for (const source of sources) if (source.kind) kinds.add(source.kind);
  kinds.add(null);
  return [...kinds].flatMap((kind) => {
    const members = wanted.filter((source) => source.kind === kind);
    if (members.length === 0) return [];
    const label =
      kind === null
        ? (labels.get('other') ?? 'Other')
        : (labels.get(kind) ?? kind.charAt(0).toUpperCase() + kind.slice(1).replace(/-/g, ' '));
    return [{ kind, label, sources: members }];
  });
}
