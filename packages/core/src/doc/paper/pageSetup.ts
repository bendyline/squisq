/**
 * Page setup: the `squisq-page-setup` frontmatter key, and the same settings
 * on a `:::section`.
 *
 * Settings are read leniently. One that cannot be understood is left out and
 * named in `problems`, so a typing error costs that setting and not the export.
 */

import type { MarkdownDocument } from '../../markdown/types.js';
import {
  PAPER_NUMBER_FORMATS,
  isRecord,
  parsePaperLength,
  readFlowValue,
  type PaperNumberFormat,
} from './values.js';

export const PAGE_SETUP_FRONTMATTER_KEY = 'squisq-page-setup';

export interface PaperSides {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Numbers in the left margin, `count` on every page, `pitch` points apart. */
export interface PaperLineNumbers {
  count: number;
  pitch: number;
}

export type PaperRule = 'none' | 'single' | 'double';

/** A page's rules: down the sides, and between the text and the header or footer. */
export interface PaperRules {
  left: PaperRule;
  right: PaperRule;
  header: PaperRule;
  footer: PaperRule;
}

/** How pages look and are counted. Lengths are in points. */
export interface PageSetup {
  width: number;
  height: number;
  margins: PaperSides;
  /** From the top of the page to the header, and from the footer to the bottom. */
  headerDistance: number;
  footerDistance: number;
  lineNumbers: PaperLineNumbers | null;
  rules: PaperRules;
  /** How page numbers are written. */
  pages: PaperNumberFormat;
  /** The first page's number; null carries on from the page before. */
  start: number | null;
  /**
   * Running lines in `squisq-header` syntax. Undefined is the document's own,
   * null is none.
   */
  header?: string | null;
  footer?: string | null;
  /** The same for the first page alone; undefined is like the other pages. */
  firstHeader?: string | null;
  firstFooter?: string | null;
}

/** The settings an author gave; what is absent comes from the setup around it. */
export type PageSetupInput = Partial<Omit<PageSetup, 'margins' | 'rules' | 'lineNumbers'>> & {
  margins?: Partial<PaperSides>;
  rules?: Partial<PaperRules>;
  /** `pitch` is absent when the body's line height is to be used. */
  lineNumbers?: { count: number; pitch?: number } | null;
  landscape?: boolean;
};

/** The sizes that have a name, in points, upright. */
export const PAGE_SIZES: Readonly<Record<string, readonly [number, number]>> = Object.freeze({
  letter: [612, 792],
  legal: [612, 1008],
  a4: [595.3, 841.9],
  a5: [419.55, 595.3],
});

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const RULE_SIDES = ['left', 'right', 'header', 'footer'] as const;

function readMargins(value: unknown): Partial<PaperSides> | null {
  if (isRecord(value)) {
    const sides: Partial<PaperSides> = {};
    for (const [side, length] of Object.entries(value)) {
      const points = parsePaperLength(length);
      if (!(SIDES as readonly string[]).includes(side) || points === null || points < 0) {
        return null;
      }
      sides[side as keyof PaperSides] = points;
    }
    return sides;
  }
  // One to four lengths, as in CSS: top, right, bottom, left.
  const lengths = String(value)
    .trim()
    .split(/\s+/)
    .map((part) => parsePaperLength(part));
  if (lengths.length > 4 || lengths.some((points) => points === null || points < 0)) return null;
  const [top, right = top, bottom = top, left = right] = lengths as number[];
  return { top, right, bottom, left };
}

function readSize(value: unknown): readonly [number, number] | null {
  if (typeof value === 'string' && PAGE_SIZES[value.trim().toLowerCase()]) {
    return PAGE_SIZES[value.trim().toLowerCase()]!;
  }
  const parts = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.trim().split(/\s*[x×]\s*|\s+/)
      : [];
  const [width, height] = parts.map((part) => parsePaperLength(part));
  // Word holds pages of up to 22 inches.
  const fits = (points: number | null | undefined): points is number =>
    typeof points === 'number' && points >= 72 && points <= 1584;
  return parts.length === 2 && fits(width) && fits(height) ? [width, height] : null;
}

function readLineNumbers(value: unknown): PageSetupInput['lineNumbers'] | undefined {
  if (value === 'none' || value === false) return null;
  const record = isRecord(value) ? value : { count: value };
  const count = Number(record.count);
  if (!Number.isInteger(count) || count < 1 || count > 200) return undefined;
  if (record.pitch === undefined) return { count };
  const pitch = parsePaperLength(record.pitch);
  return pitch !== null && pitch >= 4 ? { count, pitch } : undefined;
}

function readRules(value: unknown): Partial<PaperRules> | null {
  if (value === 'none') return { left: 'none', right: 'none', header: 'none', footer: 'none' };
  if (!isRecord(value)) return null;
  const rules: Partial<PaperRules> = {};
  for (const [side, rule] of Object.entries(value)) {
    if (!(RULE_SIDES as readonly string[]).includes(side)) return null;
    if (rule !== 'none' && rule !== 'single' && rule !== 'double') return null;
    rules[side as keyof PaperRules] = rule;
  }
  return rules;
}

const RUNNING_KEYS = {
  header: 'header',
  footer: 'footer',
  'first-header': 'firstHeader',
  'first-footer': 'firstFooter',
} as const;

/** Read one set of page settings, from frontmatter or a section's attributes. */
export function readPageSetupInput(
  source: Record<string, unknown>,
  where: string,
  problems: string[],
): PageSetupInput {
  const input: PageSetupInput = {};
  const refuse = (key: string, value: unknown, expected: string): void => {
    const shown = typeof value === 'string' ? value : JSON.stringify(value);
    problems.push(`${where}: ${key} "${shown}" was left out; it needs ${expected}.`);
  };
  for (const [key, raw] of Object.entries(source)) {
    const value = readFlowValue(raw);
    switch (key) {
      case 'size': {
        const size = readSize(value);
        if (size) [input.width, input.height] = size;
        else refuse(key, value, 'letter, legal, a4, a5 or [width, height]');
        break;
      }
      case 'orientation':
        if (value === 'landscape' || value === 'portrait') input.landscape = value === 'landscape';
        else refuse(key, value, 'portrait or landscape');
        break;
      case 'margins': {
        const margins = readMargins(value);
        if (margins) input.margins = margins;
        else refuse(key, value, 'lengths such as 1in or { top: 1in, left: 1.5in }');
        break;
      }
      case 'header-distance':
      case 'footer-distance': {
        const points = parsePaperLength(value);
        if (points === null || points < 0) refuse(key, value, 'a length such as 0.5in');
        else if (key === 'header-distance') input.headerDistance = points;
        else input.footerDistance = points;
        break;
      }
      case 'line-numbers': {
        const lineNumbers = readLineNumbers(value);
        if (lineNumbers !== undefined) input.lineNumbers = lineNumbers;
        else refuse(key, value, 'none, a count, or { count: 28, pitch: 24pt }');
        break;
      }
      case 'rules': {
        const rules = readRules(value);
        if (rules) input.rules = rules;
        else
          refuse(key, value, 'none, or none, single or double for left, right, header or footer');
        break;
      }
      case 'pages':
        if ((PAPER_NUMBER_FORMATS as readonly unknown[]).includes(value)) {
          input.pages = value as PaperNumberFormat;
        } else refuse(key, value, `one of ${PAPER_NUMBER_FORMATS.join(', ')}`);
        break;
      case 'start': {
        const start = Number(value);
        if (Number.isInteger(start) && start >= 0) input.start = start;
        else refuse(key, value, 'a whole number');
        break;
      }
      case 'header':
      case 'footer':
      case 'first-header':
      case 'first-footer':
        // The text itself, never the flow reading of it: `{[page]}` starts like a map.
        input[RUNNING_KEYS[key]] = raw === 'none' || raw === false ? null : String(raw);
        break;
      default:
        problems.push(`${where}: there is no setting called "${key}".`);
    }
  }
  return input;
}

const DEFAULT_SETUP: PageSetup = Object.freeze({
  width: 612,
  height: 792,
  margins: Object.freeze({ top: 72, right: 72, bottom: 72, left: 72 }),
  headerDistance: 36,
  footerDistance: 36,
  lineNumbers: null,
  rules: Object.freeze({ left: 'none', right: 'none', header: 'none', footer: 'none' }),
  pages: 'decimal',
  start: null,
});

/**
 * `input` over `base`: a section over its document, or a document over the
 * defaults (Letter, 1 inch). `bodyLine` is the line height that margin
 * numbers follow when they name no pitch of their own.
 */
export function resolvePageSetup(
  input: PageSetupInput,
  bodyLine: number,
  base: PageSetup = DEFAULT_SETUP,
): PageSetup {
  const { landscape, margins, rules, lineNumbers, ...rest } = input;
  const setup: PageSetup = {
    ...base,
    ...rest,
    margins: { ...base.margins, ...margins },
    rules: { ...base.rules, ...rules },
    lineNumbers:
      lineNumbers === undefined
        ? base.lineNumbers
        : lineNumbers && { count: lineNumbers.count, pitch: lineNumbers.pitch ?? bodyLine },
  };
  const isLandscape = setup.width > setup.height;
  if (landscape !== undefined && landscape !== isLandscape) {
    [setup.width, setup.height] = [setup.height, setup.width];
  }
  return setup;
}

/** The raw page settings of a document, or null when it has none. */
export function pageSetupSource(
  frontmatter: MarkdownDocument['frontmatter'],
): Record<string, unknown> | null {
  const value = readFlowValue(frontmatter?.[PAGE_SETUP_FRONTMATTER_KEY]);
  return isRecord(value) ? value : null;
}
