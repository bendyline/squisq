/** Paper settings as the frontmatter an author would write for them. */

import type { MarkdownDocument } from '../../markdown/types.js';
import {
  PAGE_SETUP_FRONTMATTER_KEY,
  PAGE_SIZES,
  resolvePageSetup,
  type PageSetup,
  type PageSetupInput,
} from './pageSetup.js';
import {
  PAPER_STYLES_FRONTMATTER_KEY,
  resolvePaperStyles,
  type PaperStyle,
  type PaperStyleInput,
} from './paperStyles.js';
import type { PaperDefaults } from './settings.js';
import { formatPaperLength } from './values.js';

/** A setting as frontmatter holds it. */
export type PaperSetting = string | number | boolean | { [key: string]: PaperSetting };

/** Settings on one line, for an attribute. Text that would be read as something else is quoted. */
function flow(value: PaperSetting): string {
  if (typeof value === 'object') {
    const entries = Object.entries(value).map(([key, each]) => `${key}: ${flow(each)}`);
    return `{ ${entries.join(', ')} }`;
  }
  if (typeof value !== 'string') return String(value);
  return /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(value) && Number.isNaN(Number(value))
    ? value
    : `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

const points = (length: number): string => `${Math.round(length * 100) / 100}pt`;

function sizeName(width: number, height: number): string | null {
  const isSame = (a: number, b: number): boolean => Math.abs(a - b) < 0.6;
  const found = Object.entries(PAGE_SIZES).find(
    ([, [w, h]]) => isSame(w, Math.min(width, height)) && isSame(h, Math.max(width, height)),
  );
  return found?.[0] ?? null;
}

/** Page settings by the names `squisq-page-setup` uses. */
export function writePageSetup(page: PageSetupInput): Record<string, PaperSetting> {
  const out: Record<string, PaperSetting> = {};
  if (page.width !== undefined && page.height !== undefined) {
    const name = sizeName(page.width, page.height);
    if (name) {
      out.size = name;
      if (page.width > page.height) out.orientation = 'landscape';
    } else out.size = `${points(page.width)} x ${points(page.height)}`;
  }
  if (page.margins) {
    const sides = (['top', 'right', 'bottom', 'left'] as const).flatMap((side) => {
      const length = page.margins![side];
      return length === undefined ? [] : [[side, formatPaperLength(length)] as const];
    });
    const same = sides.length === 4 && sides.every(([, length]) => length === sides[0]![1]);
    if (sides.length > 0) out.margins = same ? sides[0]![1] : Object.fromEntries(sides);
  }
  if (page.headerDistance !== undefined) {
    out['header-distance'] = formatPaperLength(page.headerDistance);
  }
  if (page.footerDistance !== undefined) {
    out['footer-distance'] = formatPaperLength(page.footerDistance);
  }
  if (page.lineNumbers === null) out['line-numbers'] = 'none';
  else if (page.lineNumbers) {
    const { count, pitch } = page.lineNumbers;
    out['line-numbers'] = pitch === undefined ? count : { count, pitch: points(pitch) };
  }
  if (page.rules) {
    const rules = Object.entries(page.rules).filter(([, rule]) => rule !== undefined);
    if (rules.length > 0) {
      out.rules = rules.every(([, rule]) => rule === 'none') ? 'none' : Object.fromEntries(rules);
    }
  }
  if (page.pages !== undefined) out.pages = page.pages;
  if (typeof page.start === 'number') out.start = page.start;
  for (const [key, value] of [
    ['header', page.header],
    ['footer', page.footer],
    ['first-header', page.firstHeader],
    ['first-footer', page.firstFooter],
  ] as const) {
    if (value !== undefined) out[key] = value ?? 'none';
  }
  return out;
}

/** Page settings as the attributes of a `:::section`. */
export function paperSectionAttributes(page: PageSetupInput): Record<string, string> {
  return Object.fromEntries(
    Object.entries(writePageSetup(page)).map(([key, value]) => [
      key,
      typeof value === 'object' ? flow(value) : String(value),
    ]),
  );
}

/** One style's settings, as `squisq-paper-styles` has them. */
export function writePaperStyle(style: PaperStyleInput): Record<string, PaperSetting> {
  const out: Record<string, PaperSetting> = {};
  const add = (key: string, value: PaperSetting | undefined): void => {
    if (value !== undefined) out[key] = value;
  };
  const length = (key: string, value: number | undefined): void =>
    add(key, value === undefined ? undefined : formatPaperLength(value));
  add('font', style.font);
  add('size', style.size === undefined ? undefined : points(style.size));
  if (style.line) {
    add('line', 'points' in style.line ? points(style.line.points) : style.line.times);
  }
  length('first-line', style.firstLine);
  length('left', style.left);
  length('right', style.right);
  add('before', style.before === undefined ? undefined : points(style.before));
  add('after', style.after === undefined ? undefined : points(style.after));
  add('align', style.align);
  add('bold', style.bold);
  add('italic', style.italic);
  add('underline', style.underline);
  add('caps', style.caps);
  add('color', typeof style.color === 'string' ? `#${style.color}` : undefined);
  if (style.number !== undefined) add('number', style.number ?? 'none');
  if (style.numberText !== undefined) add('number-text', style.numberText || 'none');
  add('keep-with-next', style.keepWithNext);
  add('keep-together', style.keepTogether);
  add('widows', style.widows);
  add('page-break-before', style.pageBreakBefore);
  return out;
}

const COMPARED = [
  'font',
  'size',
  'firstLine',
  'left',
  'right',
  'before',
  'after',
  'align',
  'bold',
  'italic',
  'underline',
  'caps',
  'color',
  'number',
  'numberText',
  'keepWithNext',
  'keepTogether',
  'widows',
  'pageBreakBefore',
] as const satisfies ReadonlyArray<keyof PaperStyle>;

/** A style's settings that squisq would not have given it anyway. */
function differences(style: PaperStyle, usual: PaperStyle): PaperStyleInput {
  const out: PaperStyleInput = {};
  const isSame = (a: unknown, b: unknown): boolean =>
    typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.05 : a === b;
  for (const key of COMPARED) {
    if (!isSame(style[key], usual[key])) Object.assign(out, { [key]: style[key] });
  }
  // How numbers are written matters only where there are any.
  if (style.number === null) delete out.numberText;
  // A size given alone would change the line height with it.
  const line = out.size === undefined ? usual.line : (usual.line / usual.size) * style.size;
  if (!isSame(Math.round(line * 20) / 20, style.line)) out.line = { points: style.line };
  return out;
}

/**
 * The frontmatter for these settings. Styles are written as far as they differ
 * from what squisq would use for them, so that the result is as short as what
 * an author would write.
 */
export function paperFrontmatter(
  settings: PaperDefaults,
): NonNullable<MarkdownDocument['frontmatter']> {
  const out: NonNullable<MarkdownDocument['frontmatter']> = {};
  const given = new Map(Object.entries(settings.styles ?? {}));
  const styles = resolvePaperStyles(given);
  const body = resolvePaperStyles(new Map()).get('body');
  const written: Record<string, Record<string, PaperSetting>> = {};
  const own = differences(styles.get('body'), body);
  // The space after the body follows from its line height, unless it is said.
  delete own.after;
  const bodyOnly = new Map<string, PaperStyleInput>([['body', own]]);
  const { after } = styles.get('body');
  if (Math.abs(resolvePaperStyles(bodyOnly).get('body').after - after) >= 0.05) own.after = after;
  if (Object.keys(own).length > 0) written.body = writePaperStyle(own);
  for (const name of given.keys()) {
    if (name === 'body') continue;
    const usual = resolvePaperStyles(new Map([...bodyOnly, [name, {}]])).get(name);
    const own = differences(styles.get(name), usual);
    if (Object.keys(own).length > 0 || styles.custom.includes(name)) {
      written[name] = writePaperStyle(own);
    }
  }
  const page = writePageSetup(usefulPage(settings.page ?? {}, styles.get('body').line));
  out[PAGE_SETUP_FRONTMATTER_KEY] = Object.keys(page).length > 0 ? page : { size: 'letter' };
  if (Object.keys(written).length > 0) out[PAPER_STYLES_FRONTMATTER_KEY] = written;
  return out;
}

/** Page settings without those that say what is so anyway. The size always stays. */
export function usefulPage(
  page: PageSetupInput,
  line: number,
  over?: PageSetupInput,
): PageSetupInput {
  const usual = resolvePageSetup(over ?? {}, line);
  const own = resolvePageSetup(page, line, usual);
  const out: PageSetupInput = { ...page };
  const isSame = (a: number, b: number): boolean => Math.abs(a - b) < 0.05;
  if (over && isSame(own.width, usual.width) && isSame(own.height, usual.height)) {
    delete out.width;
    delete out.height;
  }
  const sides = (['top', 'right', 'bottom', 'left'] as const).filter(
    (side) => page.margins?.[side] !== undefined && !isSame(own.margins[side], usual.margins[side]),
  );
  if (sides.length === 0) delete out.margins;
  else if (over) out.margins = Object.fromEntries(sides.map((side) => [side, own.margins[side]]));
  for (const key of ['headerDistance', 'footerDistance'] as const) {
    if (isSame(own[key], usual[key])) delete out[key];
  }
  if (own.pages === usual.pages) delete out.pages;
  if (JSON.stringify(own.lineNumbers) === JSON.stringify(usual.lineNumbers)) delete out.lineNumbers;
  const rules = Object.entries(own.rules).filter(
    ([side, rule]) => rule !== usual.rules[side as keyof PageSetup['rules']],
  );
  if (rules.length === 0) delete out.rules;
  else out.rules = Object.fromEntries(rules);
  for (const key of ['header', 'footer', 'firstHeader', 'firstFooter'] as const) {
    if (over && own[key] === usual[key]) delete out[key];
  }
  return out;
}
