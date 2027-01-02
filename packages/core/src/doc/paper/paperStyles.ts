/**
 * Paper styles: the `squisq-paper-styles` frontmatter key. Each names a kind of
 * paragraph and says how it is set on paper; slides and web pages keep to the
 * theme.
 */

import type { MarkdownDocument } from '../../markdown/types.js';
import { listLevelNumber, type PaperLevelNumber, type PaperNumbering } from './numbering.js';
import {
  PAPER_NUMBER_FORMATS,
  isRecord,
  parsePaperLength,
  readFlowValue,
  roundPaperLength,
  type PaperNumberFormat,
} from './values.js';

export const PAPER_STYLES_FRONTMATTER_KEY = 'squisq-paper-styles';

export type PaperAlign = 'left' | 'center' | 'right' | 'justify';

/** How one kind of paragraph is set. Lengths are in points. */
export interface PaperStyle {
  /** `serif`, `sans`, `mono`, or the name of a typeface. */
  font: string;
  size: number;
  /** The height of every line, whatever is on it. */
  line: number;
  /** The first line's indent from `left`; negative hangs it out. */
  firstLine: number;
  left: number;
  right: number;
  before: number;
  after: number;
  align: PaperAlign;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  caps: boolean;
  /** Six hex digits, or null for the document's own ink. */
  color: string | null;
  number: PaperNumberFormat | null;
  /** `#` is the number, `#1` … `#6` those of the headings above it. Empty counts unseen. */
  numberText: string;
  keepWithNext: boolean;
  keepTogether: boolean;
  /** Keep at least two lines of a paragraph on each side of a page break. */
  widows: boolean;
  pageBreakBefore: boolean;
}

export type PaperStyleInput = Partial<Omit<PaperStyle, 'line'>> & {
  /** Points, or a multiple of single spacing. */
  line?: { points: number } | { times: number };
};

const HEADINGS = ['heading-1', 'heading-2', 'heading-3', 'heading-4', 'heading-5', 'heading-6'];
const CONTENTS = ['toc-1', 'toc-2', 'toc-3', 'toc-4', 'toc-5', 'toc-6'];

/** The styles squisq itself sets text in. Any other name is an author's own. */
export const BUILT_IN_PAPER_STYLES: readonly string[] = Object.freeze([
  'body',
  'quote',
  'list',
  'code',
  'table',
  'box',
  'signature',
  'footnote',
  'header',
  'footer',
  'line-number',
  'link',
  'citations',
  'citations-heading',
  ...CONTENTS,
  ...HEADINGS,
]);

/** Single spacing, as a share of the type size: what Times and Arial ask for. */
const SINGLE_SPACING = 1.15;

const LENGTH_KEYS = {
  size: 'size',
  'first-line': 'firstLine',
  left: 'left',
  right: 'right',
  before: 'before',
  after: 'after',
} as const;
const SWITCH_KEYS = {
  bold: 'bold',
  italic: 'italic',
  underline: 'underline',
  caps: 'caps',
  'keep-with-next': 'keepWithNext',
  'keep-together': 'keepTogether',
  widows: 'widows',
  'page-break-before': 'pageBreakBefore',
} as const;
function isKeyOf<T extends object>(keys: T, key: string): key is Extract<keyof T, string> {
  return Object.prototype.hasOwnProperty.call(keys, key);
}

const ALIGNS: readonly unknown[] = ['left', 'center', 'right', 'justify'];
const LINE_WORDS: Readonly<Record<string, number>> = { single: 1, double: 2 };

function readLine(value: unknown): PaperStyleInput['line'] | null {
  // `1.5` and `double` are multiples of single spacing; `24pt` is exact.
  const times = typeof value === 'number' ? value : LINE_WORDS[String(value)];
  if (times !== undefined) return times > 0 && times <= 10 ? { times } : null;
  const points = parsePaperLength(value);
  return points !== null && points >= 1 ? { points } : null;
}

function readStyle(
  name: string,
  source: Record<string, unknown>,
  problems: string[],
): PaperStyleInput {
  const style: PaperStyleInput = {};
  const refuse = (key: string, value: unknown, expected: string): void => {
    problems.push(
      `${PAPER_STYLES_FRONTMATTER_KEY}: ${name}'s ${key} "${String(value)}" was left out; it needs ${expected}.`,
    );
  };
  for (const [key, raw] of Object.entries(source)) {
    const value = readFlowValue(raw);
    if (isKeyOf(LENGTH_KEYS, key)) {
      const points = parsePaperLength(value);
      const field = LENGTH_KEYS[key];
      const allowed =
        points !== null &&
        (field === 'firstLine' || points >= 0) &&
        (field !== 'size' || points >= 1);
      if (allowed) style[field] = points;
      else refuse(key, value, 'a length such as 12pt or 0.5in');
    } else if (isKeyOf(SWITCH_KEYS, key)) {
      if (typeof value === 'boolean') style[SWITCH_KEYS[key]] = value;
      else refuse(key, value, 'true or false');
    } else if (key === 'font') {
      const font = String(value).trim();
      // A typeface name goes into files other programs read.
      if (/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,60}$/u.test(font)) style.font = font;
      else refuse(key, value, 'serif, sans, mono or the name of a typeface');
    } else if (key === 'line') {
      const line = readLine(value);
      if (line) style.line = line;
      else refuse(key, value, 'single, double, a multiple such as 1.5, or a length such as 24pt');
    } else if (key === 'align') {
      if (ALIGNS.includes(value)) style.align = value as PaperAlign;
      else refuse(key, value, 'left, center, right or justify');
    } else if (key === 'color') {
      const hex = /^#?([0-9a-f]{6})$/i.exec(String(value).trim());
      if (hex) style.color = hex[1]!.toUpperCase();
      else refuse(key, value, 'a colour such as "#333333"');
    } else if (key === 'number') {
      if (value === 'none' || value === false) style.number = null;
      else if ((PAPER_NUMBER_FORMATS as readonly unknown[]).includes(value)) {
        style.number = value as PaperNumberFormat;
      } else refuse(key, value, `none or one of ${PAPER_NUMBER_FORMATS.join(', ')}`);
    } else if (key === 'number-text') {
      const text = String(value);
      if (value === 'none') style.numberText = '';
      else if (/#/.test(text) && text.length <= 40) style.numberText = text;
      else refuse(key, value, 'text with a # where the number goes, such as "#.", or none');
    } else {
      problems.push(`${PAPER_STYLES_FRONTMATTER_KEY}: ${name} has no setting called "${key}".`);
    }
  }
  return style;
}

/** The styles a document asks for, or null when it has no `squisq-paper-styles`. */
export function readPaperStyleInputs(
  frontmatter: MarkdownDocument['frontmatter'],
  problems: string[],
): Map<string, PaperStyleInput> | null {
  const value = readFlowValue(frontmatter?.[PAPER_STYLES_FRONTMATTER_KEY]);
  if (!isRecord(value)) return null;
  const styles = new Map<string, PaperStyleInput>();
  for (const [name, raw] of Object.entries(value)) {
    const source = readFlowValue(raw);
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(name) || !isRecord(source)) {
      problems.push(
        `${PAPER_STYLES_FRONTMATTER_KEY}: "${name}" was left out; a style is a lower-case name with settings.`,
      );
      continue;
    }
    styles.set(name, readStyle(name, source, problems));
  }
  return styles;
}

/** Every style of a document, worked out in full. */
export interface PaperStyleSheet {
  /** A style by name. One the document doesn't define looks like the body. */
  get(name: string): PaperStyle;
  /** How a list is numbered that stands `depth` lists deep and says nothing itself. */
  listNumber(depth: number): PaperLevelNumber;
  /** The names an author made up, in the order they were written. */
  readonly custom: readonly string[];
  has(name: string): boolean;
}

/** The built-in look of each style, over the body's. */
function builtIn(name: string, body: PaperStyle): Partial<PaperStyle> {
  // Text set at more than about one and a half lines is open: space between
  // paragraphs would only break its rhythm. Single spacing is then half a line,
  // so two lines of a quotation take the place of one.
  const open = body.line > body.size * 1.5 * SINGLE_SPACING;
  const single = (size: number): number => (open ? body.line / 2 : size * SINGLE_SPACING);
  const gap = open ? 0 : 6;
  const heading = HEADINGS.indexOf(name);
  if (heading >= 0) {
    const size = open ? body.size : body.size * [1.6, 1.35, 1.15, 1, 1, 1][heading]!;
    return {
      size,
      line: open ? body.line : size * SINGLE_SPACING,
      align: 'left',
      bold: true,
      italic: heading > 3,
      before: gap * 2,
      after: gap,
      keepWithNext: true,
      keepTogether: true,
    };
  }
  const contents = CONTENTS.indexOf(name);
  if (contents >= 0) {
    return { line: single(body.size), align: 'left', left: contents * 18, right: 36, after: gap };
  }
  switch (name) {
    case 'quote':
      return { line: single(body.size), left: 36, right: 36, after: body.after };
    case 'list':
      return { left: 36, firstLine: -18 };
    case 'code':
      return {
        font: 'mono',
        size: body.size * 0.85,
        line: single(body.size * 0.85),
        align: 'left',
      };
    case 'table':
      return { line: single(body.size), align: 'left', after: 0 };
    case 'box':
      return { line: single(body.size), align: 'left', after: 0 };
    case 'signature':
      return { line: single(body.size), align: 'left', left: 234, after: 0, keepTogether: true };
    case 'footnote': {
      const size = Math.max(1, body.size - 2);
      return { size, line: single(size), after: 0 };
    }
    case 'header':
    case 'footer':
    case 'line-number':
      return { line: single(body.size), align: 'left', after: 0 };
    case 'citations':
      return {
        line: single(body.size),
        align: 'left',
        left: 36,
        firstLine: -36,
        right: 36,
        after: 6,
      };
    case 'citations-heading':
      return {
        line: single(body.size),
        align: 'left',
        bold: true,
        before: 6,
        after: 6,
        keepWithNext: true,
      };
    default:
      return {};
  }
}

const BASE: PaperStyle = Object.freeze({
  font: 'serif',
  size: 12,
  line: 12 * SINGLE_SPACING,
  firstLine: 0,
  left: 0,
  right: 0,
  before: 0,
  after: 0,
  align: 'left',
  bold: false,
  italic: false,
  underline: false,
  caps: false,
  color: null,
  number: null,
  numberText: '#.',
  keepWithNext: false,
  keepTogether: false,
  widows: true,
  pageBreakBefore: false,
});

function applied(base: PaperStyle, input: PaperStyleInput | undefined): PaperStyle {
  const { line, ...rest } = input ?? {};
  const style = { ...base, ...rest };
  // Word sets type in half points, and lines would break elsewhere in any other size.
  style.size = Math.round(style.size * 2) / 2;
  // A new size without a line height keeps the spacing it had, in proportion.
  if (line) style.line = 'points' in line ? line.points : line.times * style.size * SINGLE_SPACING;
  else if (input?.size !== undefined) style.line = (base.line / base.size) * style.size;
  style.line = roundPaperLength(style.line);
  return style;
}

/**
 * Work out every style: an author's settings, over squisq's own, over the body.
 * `lists` is what numbered lists follow where the `list` style has no number of
 * its own.
 */
export function resolvePaperStyles(
  inputs: ReadonlyMap<string, PaperStyleInput> | null,
  lists: PaperNumbering['lists'] = null,
): PaperStyleSheet {
  const plain = applied(BASE, inputs?.get('body'));
  const open = plain.line > plain.size * 1.5 * SINGLE_SPACING;
  const body: PaperStyle = {
    ...plain,
    after: inputs?.get('body')?.after ?? (open ? 0 : 8),
  };
  const styles = new Map<string, PaperStyle>([['body', body]]);
  const get = (name: string): PaperStyle => {
    const known = styles.get(name);
    if (known) return known;
    // Only how letters look and how far apart lines are carries over.
    const inherited: PaperStyle = {
      ...body,
      firstLine: 0,
      left: 0,
      right: 0,
      before: 0,
      number: null,
      numberText: '#.',
      keepWithNext: false,
      keepTogether: false,
      pageBreakBefore: false,
      ...(BUILT_IN_PAPER_STYLES.includes(name) ? { bold: false, italic: false } : {}),
    };
    const style = applied({ ...inherited, ...builtIn(name, body) }, inputs?.get(name));
    styles.set(name, style);
    return style;
  };
  return {
    get,
    listNumber: (depth) => {
      if (lists && !inputs?.get('list')?.number) return listLevelNumber(lists, depth);
      const { number, numberText } = get('list');
      return { number, numberText };
    },
    custom: [...(inputs?.keys() ?? [])].filter((name) => !BUILT_IN_PAPER_STYLES.includes(name)),
    has: (name) => BUILT_IN_PAPER_STYLES.includes(name) || Boolean(inputs?.has(name)),
  };
}
