/**
 * Numbering: the `squisq-numbering` frontmatter key. A scheme numbers every
 * level of headings, or of lists, at once. A style of `squisq-paper-styles`
 * that says how it is numbered comes before the scheme, and a `:::style` block
 * around a list before both.
 */

import type {
  MarkdownBlockNode,
  MarkdownContainerDirective,
  MarkdownDocument,
  MarkdownHeading,
  MarkdownInlineNode,
} from '../../markdown/types.js';
import type { PaperHeading } from './outline.js';
import type { PaperStyle, PaperStyleInput, PaperStyleSheet } from './paperStyles.js';
import {
  PAPER_NUMBER_FORMATS,
  isRecord,
  parsePaperNumber,
  readFlowValue,
  type PaperNumberFormat,
} from './values.js';

export const NUMBERING_FRONTMATTER_KEY = 'squisq-numbering';

/** How one level is numbered: the part of a style that says so. */
export type PaperLevelNumber = Pick<PaperStyle, 'number' | 'numberText'>;

/** `outline`: I., A., 1., a., i. `decimal`: 1., 1.1, 1.1.1. `steps`: 1., a., i. */
export type PaperNumberScheme = 'outline' | 'decimal' | 'steps';

export interface HeadingNumbering {
  /** Null leaves the numbers to the heading styles. */
  scheme: PaperNumberScheme | null;
  /** The first level that prints a number. Those above it count, and print none. */
  from: number;
  /**
   * Whether a number typed in front of a numbered heading gives way to the one
   * that is printed. Otherwise a reader sees both.
   */
  typed: 'replace' | 'keep';
}

/** A scheme, or one way of counting for lists at every depth. */
export type PaperListNumbering = Exclude<PaperNumberScheme, 'decimal'> | PaperNumberFormat;

export interface PaperNumbering {
  headings: HeadingNumbering;
  /** What a list follows that says nothing itself. */
  lists: PaperListNumbering | null;
}

const level = (number: PaperNumberFormat, numberText = '#.'): PaperLevelNumber => ({
  number,
  numberText,
});

const OUTLINE: readonly PaperLevelNumber[] = [
  level('upper-roman'),
  level('upper-alpha'),
  level('decimal'),
  level('lower-alpha'),
  level('lower-roman'),
  level('decimal', '(#)'),
];
const STEPS: readonly PaperLevelNumber[] = [
  level('decimal'),
  level('lower-alpha'),
  level('lower-roman'),
];

const HEADING_SCHEMES: readonly unknown[] = ['outline', 'decimal', 'steps'];

/** Every numbering a list can have, schemes first. */
export const PAPER_LIST_NUMBERINGS: readonly PaperListNumbering[] = Object.freeze([
  'outline',
  'steps',
  ...PAPER_NUMBER_FORMATS,
]);

const readListNumbering = (value: unknown): PaperListNumbering | null =>
  PAPER_LIST_NUMBERINGS.find((known) => known === value) ?? null;

/** A document's `squisq-numbering`, with what it leaves open filled in. */
export function readPaperNumbering(
  frontmatter: MarkdownDocument['frontmatter'],
  problems: string[],
): PaperNumbering {
  const out: PaperNumbering = {
    headings: { scheme: null, from: 1, typed: 'replace' },
    lists: null,
  };
  const { headings } = out;
  const refuse = (key: string, value: unknown, expected: string): void => {
    problems.push(
      `${NUMBERING_FRONTMATTER_KEY}: ${key} "${String(value)}" was left out; it needs ${expected}.`,
    );
  };
  const readScheme = (key: string, value: unknown): void => {
    if (value === 'none' || value === false) headings.scheme = null;
    else if (HEADING_SCHEMES.includes(value)) headings.scheme = value as PaperNumberScheme;
    else refuse(key, value, 'outline, decimal, steps or none');
  };

  const source = readFlowValue(frontmatter?.[NUMBERING_FRONTMATTER_KEY]);
  if (source === undefined || source === null) return out;
  if (!isRecord(source)) {
    // The word alone numbers the headings.
    readScheme('the scheme', source);
    return out;
  }
  for (const [key, raw] of Object.entries(source)) {
    const value = readFlowValue(raw);
    if (key === 'lists') {
      out.lists = readListNumbering(value);
      if (!out.lists && value !== 'none' && value !== false) {
        refuse('lists', value, `none or one of ${PAPER_LIST_NUMBERINGS.join(', ')}`);
      }
    } else if (key !== 'headings') {
      problems.push(`${NUMBERING_FRONTMATTER_KEY} has no setting called "${key}".`);
    } else if (!isRecord(value)) readScheme('headings', value);
    else {
      for (const [name, each] of Object.entries(value)) {
        if (name === 'scheme') readScheme('the scheme of headings', each);
        else if (name === 'from') {
          if (typeof each === 'number' && Number.isInteger(each) && each >= 1 && each <= 6) {
            headings.from = each;
          } else refuse("headings' from", each, 'a heading level, 1 to 6');
        } else if (name === 'typed') {
          if (each === 'keep' || each === 'replace') headings.typed = each;
          else refuse("headings' typed", each, 'replace or keep');
        } else {
          problems.push(`${NUMBERING_FRONTMATTER_KEY}: headings has no setting called "${name}".`);
        }
      }
    }
  }
  return out;
}

/** What a scheme asks of each heading style. Empty without one. */
export function headingNumberStyles({
  scheme,
  from,
}: HeadingNumbering): Record<string, PaperStyleInput> {
  if (!scheme) return {};
  const styles: Record<string, PaperStyleInput> = {};
  for (let depth = 1; depth <= 6; depth++) {
    const index = depth - from;
    let own: PaperLevelNumber;
    // A level that only counts still makes the ones under it begin again.
    if (index < 0) own = level('decimal', '');
    else if (scheme === 'decimal') {
      const above = Array.from({ length: index + 1 }, (_, at) => `#${from + at}`);
      own = level('decimal', index === 0 ? '#.' : above.join('.'));
    } else own = scheme === 'outline' ? OUTLINE[index]! : STEPS[index % STEPS.length]!;
    styles[`heading-${depth}`] = { ...own };
  }
  return styles;
}

/** How a list is numbered that stands `depth` lists deep. */
export function listLevelNumber(
  numbering: PaperListNumbering | PaperLevelNumber,
  depth: number,
): PaperLevelNumber {
  if (typeof numbering === 'object') return numbering;
  if (numbering === 'outline') return OUTLINE[depth % 5]!;
  return numbering === 'steps' ? STEPS[depth % STEPS.length]! : level(numbering);
}

/**
 * How the lists in a `:::style` block are numbered, when it says so: with
 * `numbering=steps`, or by the number of the style it names.
 */
export function blockListNumbering(
  node: MarkdownContainerDirective,
  styles: PaperStyleSheet,
): PaperListNumbering | PaperLevelNumber | null {
  const own = readListNumbering(node.attributes?.numbering);
  if (own) return own;
  const name = node.attributes?.name ?? '';
  if (!styles.custom.includes(name)) return null;
  const { number, numberText } = styles.get(name);
  return number ? { number, numberText } : null;
}

/** What a `numbering=` says that isn't one, in words for the author. */
export function listNumberingProblem(node: MarkdownContainerDirective): string | null {
  const value = node.attributes?.numbering;
  return value === undefined || readListNumbering(value)
    ? null
    : `:::style: numbering "${value}" was left out; it needs one of ${PAPER_LIST_NUMBERINGS.join(', ')}.`;
}

// ── Numbers typed by hand ────────────────────────────────────────────────

/** `I.`, `A)`, `(a)`, `1.` or `1.2` with words after it. */
const TYPED_RE =
  /^\s*(?:\((?<inside>[A-Za-z]{1,7}|\d{1,3})\)|(?<open>[A-Za-z]{1,7}|\d{1,3}(?:\.\d{1,3})*)[.)]|(?<parts>\d{1,3}(?:\.\d{1,3})+))\s+/;

interface TypedNumber {
  heading: PaperHeading;
  /** The number without what stands around it. */
  text: string;
  /** How many letters of the heading it takes up, the space after it included. */
  length: number;
  /** What it counts to, in each way of counting it can be read in: `C` is 3, or 100. */
  values: ReadonlyMap<PaperNumberFormat, number>;
}

/** The words a heading begins with, up to the first thing that is more than words. */
function leadingText(nodes: readonly MarkdownInlineNode[]): { text: string; isAll: boolean } {
  let text = '';
  for (const node of nodes) {
    if (node.type === 'text') text += node.value;
    else if (node.type === 'strong' || node.type === 'emphasis') {
      const inside = leadingText(node.children);
      text += inside.text;
      if (!inside.isAll) return { text, isAll: false };
    } else return { text, isAll: false };
  }
  return { text, isAll: true };
}

function typedNumber(heading: PaperHeading): TypedNumber | null {
  const { text, isAll } = leadingText(heading.node.children);
  const match = TYPED_RE.exec(text);
  // A number that is the whole heading is its text.
  if (!match || (isAll && match[0].length === text.length)) return null;
  const { inside, open, parts } = match.groups!;
  const number = (inside ?? open ?? parts)!;
  const last = number.slice(number.lastIndexOf('.') + 1);
  const values = new Map(
    PAPER_NUMBER_FORMATS.flatMap((format) => {
      const value = parsePaperNumber(last, format);
      return value === null ? [] : [[format, value] as const];
    }),
  );
  return values.size > 0 ? { heading, text: number, length: match[0].length, values } : null;
}

/**
 * The typed numbers among headings that stand side by side. Headings begin with
 * a letter and a full stop for other reasons too ("A. Smith's account"), so
 * these must count: from one, from where the level left off, or one by one.
 */
function countedAmong(
  typed: readonly TypedNumber[],
  earlier: PaperNumberFormat | undefined,
): { format: PaperNumberFormat; numbers: TypedNumber[] } | null {
  let best: { format: PaperNumberFormat; numbers: TypedNumber[] } | null = null;
  for (const format of PAPER_NUMBER_FORMATS) {
    const numbers = typed.filter(({ values }) => values.has(format));
    if (numbers.length <= (best?.numbers.length ?? 0)) continue;
    const [first, second] = numbers.map(({ values }) => values.get(format)!);
    const only = numbers[0]!;
    const isCounting =
      format === earlier ||
      (second === undefined
        ? first === 1 &&
          // One capital letter may be an initial, unless the same letter is printed anyway.
          (format !== 'upper-alpha' ||
            only.heading.number?.replace(/[^\p{L}\p{N}]/gu, '') === only.text)
        : first === 1 || second === first! + 1);
    if (isCounting) best = { format, numbers };
  }
  return best;
}

/** The numbers typed in front of headings that get a number, or count without one, anyway. */
function findTypedNumbers(headings: readonly PaperHeading[]): TypedNumber[] {
  const found: TypedNumber[] = [];
  const open: Array<TypedNumber[] | undefined> = [];
  const formats: Array<PaperNumberFormat | undefined> = [];
  const close = (from: number): void => {
    for (let depth = from; depth <= 6; depth++) {
      const counted = open[depth] && countedAmong(open[depth]!, formats[depth]);
      if (counted) {
        formats[depth] = counted.format;
        found.push(...counted.numbers);
      }
      open[depth] = undefined;
    }
  };
  for (const heading of headings) {
    close(heading.depth + 1);
    const typed = heading.counted ? typedNumber(heading) : null;
    if (typed) (open[heading.depth] ??= []).push(typed);
  }
  close(1);
  return found;
}

/** Inline content without its first `length` letters, and without what that leaves empty. */
function withoutLeading(
  nodes: readonly MarkdownInlineNode[],
  length: number,
): MarkdownInlineNode[] {
  let rest = length;
  return nodes.flatMap((node): MarkdownInlineNode[] => {
    if (rest === 0) return [node];
    if (node.type === 'text') {
      const taken = Math.min(rest, node.value.length);
      rest -= taken;
      return taken < node.value.length ? [{ ...node, value: node.value.slice(taken) }] : [];
    }
    if (node.type !== 'strong' && node.type !== 'emphasis') return [node];
    const size = leadingText(node.children).text.length;
    const children = withoutLeading(node.children, rest);
    rest -= Math.min(rest, size);
    return children.length > 0 ? [{ ...node, children }] : [];
  });
}

/**
 * The document without the numbers typed in front of its numbered headings,
 * which would be printed beside the real ones. Each such heading keeps the id it
 * had, so links to it still lead there. A heading marked `{.unnumbered}` keeps
 * what was typed.
 */
export function withoutTypedNumbers(
  doc: MarkdownDocument,
  headings: readonly PaperHeading[],
): MarkdownDocument {
  const typed = findTypedNumbers(headings);
  if (typed.length === 0) return doc;
  const changed = new Map<MarkdownBlockNode, MarkdownHeading>(
    typed.map(({ heading: { node, id }, length }) => [
      node,
      {
        ...node,
        children: withoutLeading(node.children, length),
        attributes: { ...node.attributes, id },
      },
    ]),
  );
  const visit = (nodes: readonly MarkdownBlockNode[]): MarkdownBlockNode[] =>
    nodes.map((node) => {
      const own = changed.get(node);
      if (own) return own;
      if (node.type === 'heading' || !('children' in node) || !holdsHeading(node, changed)) {
        return node;
      }
      return {
        ...node,
        children: visit(node.children as MarkdownBlockNode[]),
      } as MarkdownBlockNode;
    });
  return { ...doc, children: visit(doc.children) };
}

function holdsHeading(
  node: MarkdownBlockNode,
  headings: ReadonlyMap<MarkdownBlockNode, MarkdownHeading>,
): boolean {
  if (headings.has(node)) return true;
  return (
    'children' in node &&
    (node.children as MarkdownBlockNode[]).some((child) => holdsHeading(child, headings))
  );
}
