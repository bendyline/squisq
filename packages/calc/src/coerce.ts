/**
 * Excel's implicit coercion and comparison rules — the part of a
 * spreadsheet engine correctness actually hinges on. Encoded facts:
 *
 *  - Numbers have 15 significant decimal digits. Rounding and text work on
 *    those digits, not on the binary value.
 *  - Arithmetic coerces: blank → 0, booleans → 1/0, numeric-looking text →
 *    its number (`"3"+4` is 7); other text → #VALUE!.
 *  - Text concatenation renders numbers without trailing zeros, and booleans
 *    as TRUE/FALSE; blank → "".
 *  - Comparison has a TYPE ORDER: every number < every text < every
 *    logical (FALSE < TRUE). Text compares case-insensitively.
 *  - Blank compared against a typed value coerces to that type's zero
 *    (0, "", FALSE) — so `A1=""` is TRUE for an empty cell.
 *  - Criteria strings (COUNTIF/SUMIF) carry their own mini-grammar: a
 *    leading comparison operator, else equality with `*`/`?` wildcards
 *    (`~` escapes) for text.
 */

import { VALUE_ERROR, isCalcError, parseErrorLiteral } from './errors.js';
import type { CalcErrorValue, CalcScalar, CalcValue } from './types.js';

// ── Decimal digits ───────────────────────────────────────────────────

/** Excel keeps 15 significant decimal digits of a number, and rounds on those. */
const SIGNIFICANT_DIGITS = 15;

/** A positive number as `d.ddd × 10^exponent`, with the digits in one string. */
export interface DecimalDigits {
  digits: string;
  exponent: number;
}

export function decimalDigits(abs: number): DecimalDigits {
  const [mantissa = '0', exponent = '0'] = abs.toExponential(SIGNIFICANT_DIGITS - 1).split('e');
  return {
    digits: mantissa.replace('.', '').replace(/0+$/, '') || '0',
    exponent: Number(exponent),
  };
}

export type RoundingMode = 'half' | 'up' | 'down';

/** Round to `decimals` places (negative: tens, hundreds…). `up` is away from zero. */
export function roundDigits(
  { digits, exponent }: DecimalDigits,
  decimals: number,
  mode: RoundingMode,
): DecimalDigits {
  const kept = exponent + 1 + decimals;
  if (digits === '0' || kept >= digits.length) return { digits, exponent };
  const head = kept > 0 ? Number(digits.slice(0, kept)) : 0;
  const away = mode === 'up' || (mode === 'half' && kept >= 0 && digits[kept]! >= '5');
  const rounded = String(away ? head + 1 : head);
  return { digits: rounded, exponent: rounded.length - 1 - decimals };
}

/** The number written out with exactly `decimals` places. */
export function fixedText({ digits, exponent }: DecimalDigits, decimals: number): string {
  const whole = exponent < 0 ? '0' : digits.slice(0, exponent + 1).padEnd(exponent + 1, '0');
  if (decimals <= 0) return whole;
  const fraction = exponent < 0 ? '0'.repeat(-exponent - 1) + digits : digits.slice(exponent + 1);
  return `${whole}.${fraction.slice(0, decimals).padEnd(decimals, '0')}`;
}

/** `1.5E+20`, with at most `count` digits. */
function scientificText(value: DecimalDigits, count: number): string {
  const { digits, exponent } = roundDigits(value, count - 1 - value.exponent, 'half');
  const mantissa = digits.replace(/0+$/, '') || '0';
  const fraction = mantissa.length > 1 ? `.${mantissa.slice(1)}` : '';
  const power = String(Math.abs(exponent)).padStart(2, '0');
  return `${mantissa[0]}${fraction}E${exponent < 0 ? '-' : '+'}${power}`;
}

/** Round the way Excel does: on the decimal digits, so 1.005 goes to 1.01. */
export function roundDecimal(value: number, decimals: number, mode: RoundingMode): number {
  if (!Number.isFinite(value) || Number.isNaN(decimals)) return value;
  const places = Math.min(Math.max(Math.trunc(decimals), -400), 400);
  const { digits, exponent } = roundDigits(decimalDigits(Math.abs(value)), places, mode);
  const abs = Number(`${digits}e${exponent - digits.length + 1}`);
  return value < 0 && abs !== 0 ? -abs : abs;
}

/** Round down. 4.35*100 is 434.99999999999994, which Excel takes as 435. */
export const floorDecimal = (value: number): number =>
  roundDecimal(value, 0, value < 0 ? 'up' : 'down');

/** Round up, with the same 15 digits. */
export const ceilDecimal = (value: number): number =>
  roundDecimal(value, 0, value < 0 ? 'down' : 'up');

/** The number of characters `&` and the text functions give a number, without its sign. */
const TEXT_WIDTH = 20;

/** A number as text in `&` and the text functions: up to 15 digits, `1E+20` when long. */
export function formatGeneral(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  if (!Number.isFinite(value)) return String(value);
  const sign = value < 0 ? '-' : '';
  const parts = decimalDigits(Math.abs(value));
  const { digits, exponent } = parts;
  if (Math.abs(exponent) <= TEXT_WIDTH) {
    const plain = fixedText(parts, digits.length - 1 - exponent);
    if (plain.length <= TEXT_WIDTH) return sign + plain;
  }
  return sign + scientificText(parts, Math.abs(exponent) >= 100 ? 14 : 15);
}

/** A number in the `General` format, which has room for 11 characters. */
export function formatGeneralCell(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const sign = value < 0 ? '-' : '';
  const parts = decimalDigits(Math.abs(value));
  const { digits, exponent } = parts;
  if (exponent < 11) {
    const decimals = Math.max(0, 9 - Math.max(0, exponent));
    const padded = fixedText(roundDigits(parts, decimals, 'half'), decimals);
    const text = decimals > 0 ? padded.replace(/\.?0+$/, '') : padded;
    const exact = digits.length - 1 - exponent <= decimals;
    if (text.length <= 11 && (exponent >= -4 || exact)) return sign + text;
  }
  return sign + scientificText(parts, Math.abs(exponent) >= 100 ? 5 : 6);
}

// ── Coercion ─────────────────────────────────────────────────────────

const NUMBER_TEXT = /^[+-]?((?:\d+|[1-9]\d{0,2}(?:,\d{3})+)\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** Text that Excel would accept as a number in arithmetic (incl. `%` and `1,000`). */
export function numberFromText(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const percent = trimmed.endsWith('%');
  const body = percent ? trimmed.slice(0, -1).trim() : trimmed;
  if (!NUMBER_TEXT.test(body)) return null;
  const value = Number(body.replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  return percent ? value / 100 : value;
}

/** Arithmetic coercion. Errors pass through. */
export function toNumber(value: CalcValue): number | CalcErrorValue {
  if (isCalcError(value)) return value;
  if (value === null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const parsed = numberFromText(value);
  return parsed === null ? VALUE_ERROR : parsed;
}

/** Concatenation/text coercion. Errors pass through. */
export function toText(value: CalcValue): string | CalcErrorValue {
  if (isCalcError(value)) return value;
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return formatGeneral(value);
}

/** Logical coercion: 0/blank → FALSE, numbers → TRUE, "TRUE"/"FALSE" text. */
export function toLogical(value: CalcValue): boolean | CalcErrorValue {
  if (isCalcError(value)) return value;
  if (value === null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const upper = value.trim().toUpperCase();
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  return VALUE_ERROR;
}

function typeRank(value: CalcScalar): number {
  if (typeof value === 'number') return 0;
  if (typeof value === 'string') return 1;
  return 2;
}

/**
 * Excel comparison: -1 | 0 | 1. Blank coerces to the OTHER side's zero
 * value; mixed types order number < text < logical.
 */
export function compareValues(a: CalcValue, b: CalcValue): number | CalcErrorValue {
  if (isCalcError(a)) return a;
  if (isCalcError(b)) return b;
  let left: CalcScalar;
  let right: CalcScalar;
  if (a === null && b === null) return 0;
  if (a === null) {
    right = b as CalcScalar;
    left = typeof right === 'number' ? 0 : typeof right === 'string' ? '' : false;
  } else if (b === null) {
    left = a as CalcScalar;
    right = typeof left === 'number' ? 0 : typeof left === 'string' ? '' : false;
  } else {
    left = a;
    right = b;
  }

  const rankDiff = typeRank(left) - typeRank(right);
  if (rankDiff !== 0) return rankDiff < 0 ? -1 : 1;

  if (typeof left === 'number' && typeof right === 'number') {
    return left === right ? 0 : left < right ? -1 : 1;
  }
  if (typeof left === 'string' && typeof right === 'string') {
    const l = left.toLowerCase();
    const r = right.toLowerCase();
    return l === r ? 0 : l < r ? -1 : 1;
  }
  const l = left ? 1 : 0;
  const r = right ? 1 : 0;
  return l === r ? 0 : l < r ? -1 : 1;
}

// ── Wildcards + criteria ─────────────────────────────────────────────

let wildcardCache: Map<string, RegExp> | null = null;

/** Excel wildcard pattern (`*`, `?`, `~` escape) → case-insensitive RegExp. */
export function wildcardToRegExp(pattern: string): RegExp {
  wildcardCache ??= new Map();
  const cached = wildcardCache.get(pattern);
  if (cached) return cached;
  let out = '^';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '~') {
      // A `~` with nothing after it escapes nothing, and Excel ignores it.
      out += (pattern[i + 1] ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      i++;
    } else if (ch === '*') {
      out += '.*';
    } else if (ch === '?') {
      out += '.';
    } else {
      out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  out += '$';
  const re = new RegExp(out, 'is');
  if (wildcardCache.size > 500) wildcardCache.clear();
  wildcardCache.set(pattern, re);
  return re;
}

export function hasWildcard(pattern: string): boolean {
  return /[*?]/.test(pattern.replace(/~[*?]/g, ''));
}

export type CriteriaPredicate = (value: CalcValue) => boolean;

/**
 * COUNTIF/SUMIF criteria: `">=10"`, `"<>done"`, `"West*"`, `10`, `"10"`.
 *
 * Excel's rules: a blank criterion cell means 0. `5` and `"=5"` also take the
 * text "5", but `"<>5"` leaves out only the number; the orderings compare one
 * type only. `<>` takes everything else, blanks and errors included. `""`
 * matches blank and empty-text cells, `"="` only blank ones, and `"<>"` all
 * the others.
 */
export function buildCriteria(criterion: CalcValue): CriteriaPredicate {
  const opMatch = typeof criterion === 'string' ? /^(<=|>=|<>|=|<|>)(.*)$/s.exec(criterion) : null;
  const op = opMatch?.[1] ?? '=';
  const operand = criteriaOperand(opMatch ? opMatch[2]! : criterion);

  if (opMatch && operand === '' && (op === '=' || op === '<>')) {
    return (value) => (value === null) === (op === '=');
  }
  if (op === '=') return criteriaEquality(operand);
  if (op === '<>') {
    if (typeof operand === 'number') return (value) => value !== operand;
    const equal = criteriaEquality(operand);
    return (value) => !equal(value);
  }

  return (value) => {
    if (value === null || typeof value !== typeof operand) return false;
    const cmp = compareValues(value, operand);
    if (isCalcError(cmp)) return false;
    switch (op) {
      case '<':
        return cmp < 0;
      case '>':
        return cmp > 0;
      case '<=':
        return cmp <= 0;
      default:
        return cmp >= 0;
    }
  };
}

/** The operand re-types itself: `">=10"` compares numerically. */
function criteriaOperand(criterion: CalcValue): CalcScalar | CalcErrorValue {
  if (criterion === null) return 0;
  if (typeof criterion !== 'string') return criterion;
  const upper = criterion.trim().toUpperCase();
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  return numberFromText(criterion) ?? parseErrorLiteral(upper) ?? criterion;
}

function criteriaEquality(operand: CalcScalar | CalcErrorValue): CriteriaPredicate {
  if (isCalcError(operand)) {
    return (value) => isCalcError(value) && value.code === operand.code;
  }
  if (typeof operand === 'number') {
    return (value) =>
      value === operand || (typeof value === 'string' && numberFromText(value) === operand);
  }
  if (typeof operand === 'boolean') return (value) => value === operand;
  if (operand === '') return (value) => value === null || value === '';
  // The matcher also strips the escapes of a pattern without a live wildcard
  // ("a~*b" matches literal "a*b").
  if (hasWildcard(operand) || operand.includes('~')) {
    const pattern = wildcardToRegExp(operand);
    return (value) => typeof value === 'string' && pattern.test(value);
  }
  return (value) => typeof value === 'string' && compareValues(value, operand) === 0;
}
