/**
 * The TEXT() number-format subset: one run of digit placeholders (`0`/`#`)
 * with thousands separators, scaling commas and decimals, percent, literal
 * text around it, `General`, sections by sign, and the common date/time
 * tokens. Deliberately NOT a full ECMA-376 formatter: fractions, scientific
 * patterns, conditions, elapsed time and digits split by literals return
 * null, and TEXT turns that into #NUM!. A pattern is never half applied.
 */

import { decimalDigits, fixedText, formatGeneralCell, roundDigits } from './coerce.js';
import { datePartsFromSerial, timePartsFromSerial, weekdayFromSerial } from './dates.js';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const two = (n: number): string => String(n).padStart(2, '0');

interface Token {
  /** `date` is a run of one date letter; `point` is an unquoted `/`, `:` or stray `.`. */
  kind: 'literal' | 'point' | 'percent' | 'digits' | 'general' | 'date' | 'ampm';
  text: string;
}

/** One section of a pattern; null when it holds something this subset has not. */
type Section = Token[] | null;

const TOKENS: readonly [Token['kind'] | 'skip' | 'section', RegExp][] = [
  ['section', /;/y],
  ['literal', /"([^"]*)"|\\([^])/y],
  ['skip', /\[(?:black|blue|cyan|green|magenta|red|white|yellow|color ?\d+)\]/iy],
  ['general', /general/iy],
  ['ampm', /am\/pm|a\/p/iy],
  ['date', /y+|m+|d+|h+|s+/iy],
  ['digits', /[0#][0#.,]*|\.[0#][0#.,]*/y],
  ['percent', /%/y],
  ['point', /[./:]/y],
  // `_x` is a space as wide as x.
  ['literal', /_[^]/y],
  // Letters and signs that mean something else in a number format stay out.
  ['literal', /[^"\\[\]*?@_begn]/iy],
];

function tokenize(pattern: string): Section[] {
  const sections: Section[] = [[]];
  let at = 0;
  while (at < pattern.length) {
    let next = at;
    for (const [kind, matcher] of TOKENS) {
      matcher.lastIndex = at;
      const match = matcher.exec(pattern);
      if (!match) continue;
      next = matcher.lastIndex;
      if (kind === 'section') sections.push([]);
      else if (kind !== 'skip') {
        const text = match[1] ?? match[2] ?? (match[0].startsWith('_') ? ' ' : match[0]);
        sections[sections.length - 1]?.push({ kind, text });
      }
      break;
    }
    if (next === at) {
      sections[sections.length - 1] = null;
      next = at + 1;
    }
    at = next;
  }
  return sections;
}

function formatDate(serial: number, tokens: Token[], date1904: boolean): string | null {
  const parts = datePartsFromSerial(serial, date1904);
  if (!parts) return null;
  const time = timePartsFromSerial(serial);
  const hour = tokens.some((token) => token.kind === 'ampm') ? time.hour % 12 || 12 : time.hour;
  const pad = (value: number, run: number): string => (run === 1 ? String(value) : two(value));

  let out = '';
  let previous = '';
  for (const [index, { kind, text }] of tokens.entries()) {
    if (kind === 'literal' || kind === 'point') {
      out += text;
      continue;
    }
    if (kind === 'ampm') {
      const [am = '', pm = ''] = text.length > 3 ? ['AM', 'PM'] : text.split('/');
      out += time.hour < 12 ? am : pm;
      continue;
    }
    if (kind !== 'date') return null;
    const run = text.length;
    const letter = text[0]!.toLowerCase();
    if (letter === 'y') out += run <= 2 ? two(parts.year % 100) : String(parts.year);
    else if (letter === 'h') out += pad(hour, run);
    else if (letter === 's') out += pad(time.second, run);
    else if (letter === 'd') {
      const name = DAYS[weekdayFromSerial(serial, date1904)]!;
      out += run <= 2 ? pad(parts.day, run) : run === 3 ? name.slice(0, 3) : name;
    } else if (run <= 2) {
      // `m` is minutes after an hour token or before a seconds token.
      const next = tokens.slice(index + 1).find((token) => token.kind === 'date');
      const minutes = previous === 'h' || next?.text[0]?.toLowerCase() === 's';
      out += pad(minutes ? time.minute : parts.month, run);
    } else {
      const name = MONTHS[parts.month - 1]!;
      out += run === 3 ? name.slice(0, 3) : run === 5 ? name[0]! : name;
    }
    previous = letter;
  }
  return out;
}

/** `#,##0.00,`: whole placeholders, scaling commas, decimals, more scaling commas. */
const DIGIT_RUN = /^(#[#,]*[0,]*|0[0,]*)?(\.0*#*)?(,*)$/;

/** The digits of a positive number in one run of placeholders; null for an unsupported run. */
function formatDigits(
  abs: number,
  run: string,
  percents: number,
): { text: string; zero: boolean } | null {
  const match = DIGIT_RUN.exec(run);
  if (!match) return null;
  const whole = (match[1] ?? '').replace(/,+$/, '');
  const scalingCommas = (match[1] ?? '').length - whole.length + match[3]!.length;
  const decimals = match[2] === undefined ? 0 : match[2].length - 1;
  const required = (match[2]?.match(/0/g) ?? []).length;

  const { digits, exponent } = decimalDigits(abs);
  const shift = digits === '0' ? 0 : percents * 2 - scalingCommas * 3;
  const rounded = roundDigits({ digits, exponent: exponent + shift }, decimals, 'half');
  const [integer = '0', fraction = ''] = fixedText(rounded, decimals).split('.');

  const minDigits = (whole.match(/0/g) ?? []).length;
  let left = (integer === '0' ? '' : integer).padStart(minDigits, '0');
  if (whole.includes(',')) left = left.replace(/\B(?=(\d{3})+$)/g, ',');
  const tail = fraction.slice(required).replace(/0+$/, '');
  const right = match[2] === undefined ? '' : `.${fraction.slice(0, required)}${tail}`;
  return { text: left + right, zero: rounded.digits === '0' };
}

/** A section without date tokens. `sign` goes in front unless the number rounds to zero. */
function formatNumeric(value: number, tokens: Token[], sign: string): string | null {
  const percents = tokens.filter(({ kind }) => kind === 'percent').length;
  let placed = false;
  let zero = false;
  let out = '';
  for (const { kind, text } of tokens) {
    if (kind === 'literal' || kind === 'percent') {
      out += text;
      continue;
    }
    if (placed || (kind !== 'digits' && kind !== 'general')) return null;
    placed = true;
    if (kind === 'general') {
      if (percents > 0) return null;
      out += formatGeneralCell(Math.abs(value));
      continue;
    }
    const digits = formatDigits(Math.abs(value), text, percents);
    if (!digits) return null;
    out += digits.text;
    zero = digits.zero;
  }
  return zero ? out : sign + out;
}

/** Format `value` with an Excel-style pattern; null = unsupported pattern. */
export function formatNumberWithPattern(
  value: number,
  pattern: string,
  date1904: boolean,
): string | null {
  const sections = tokenize(pattern);
  if (sections.length > 4) return null;
  // positive;negative;zero;text. A negative section writes its own sign.
  const numeric = Math.min(sections.length, 3);
  const chosen = value < 0 && numeric > 1 ? 1 : value === 0 && numeric > 2 ? 2 : 0;
  const tokens = sections[chosen];
  if (!tokens || !Number.isFinite(value)) return null;
  if (tokens.some(({ kind }) => kind === 'date' || kind === 'ampm')) {
    return formatDate(value, tokens, date1904);
  }
  return formatNumeric(value, tokens, value < 0 && chosen === 0 ? '-' : '');
}
