/**
 * Count-up formatting
 *
 * Pure helpers behind the `countUp` animation: parse the number out of a
 * statistic such as `"$1.2M"`, `"73%"` or `"12,000 km"`, then format the
 * value the layer should show at a given block time. Both the player and the
 * offline renderer call `formatCountUp(text, animation, blockTime)`, so the
 * digits on screen are a pure function of time — no interval, no state.
 *
 * Related files:
 * - `schemas/Doc.ts` — `Animation.count`
 * - `react/src/layers/TextLayer.tsx` — renders the formatted text
 * - `doc/templates/statHighlight.ts`, `comparisonBar.ts` — opt in
 */

import type { Animation, CountUpSpec } from '../../schemas/Doc.js';

/** A statistic split into the parts that stay fixed and the number that animates. */
export interface ParsedStat {
  prefix: string;
  value: number;
  /** Decimal places written in the source text. */
  decimals: number;
  /** Whether the source used thousands separators. */
  grouping: boolean;
  suffix: string;
}

/** The hyphen of "Top-10" or "COVID-19" joins the number to a word: it is no minus sign. */
const STAT_PATTERN = /^([^\d]*?(?:\p{L}[-−])?)([-−]?\d+(?:,\d+)*(?:\.\d+)?)(.*)$/su;
/** Digits in groups, whether thousands (`150,000`) or lakhs (`1,50,000`). */
const GROUPED_DIGITS = /^[1-9]\d{0,2}(?:,\d{2,3})*,\d{3}$/;
/** A unit of measure right after the number: "1943 feet" is a height, not a year. */
const MEASURE_UNIT =
  /^\s?(?:feet|foot|ft|metres?|meters?|m|km|kilomet(?:re|er)s?|miles?|mi|yards?|inch(?:es)?|cm|mm|acres?|hectares?|ha|kg|kilograms?|g|grams?|lbs?|pounds?|tons?|tonnes?|litres?|liters?|gallons?|people|residents|inhabitants|visitors|species|steps|pages|words|°[CF]?|degrees|mph|km\/h|knots|watts?|kW|MW|calories|dollars|euros)\b/i;

/**
 * Parse the first number in a statistic. Returns `null` for text without a
 * number (`"Unknown"`) or with a number a count-up would misrepresent:
 * a year (`1889`), since counting to a date is nonsense, and a number whose
 * separators are not the ones read here (`12,5 %`, `1.234,56`, `1.2.3`).
 */
export function parseStatNumber(text: string): ParsedStat | null {
  const match = STAT_PATTERN.exec(text.trim());
  if (!match) return null;
  const [, prefix, numeric, suffix] = match;
  const whole = numeric.replace(/^[-−]|\.\d+$/g, '');
  if (whole.includes(',') && !GROUPED_DIGITS.test(whole)) return null;
  if (/^[.,]\d/.test(suffix)) return null;
  const normalized = numeric.replace(/,/g, '').replace('−', '-');
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  const decimals = normalized.includes('.') ? normalized.split('.')[1].length : 0;
  // A year is four bare digits. "1,943 feet" is written with a separator and
  // "1943 m" with a unit: both are quantities, and count up like any other.
  const bare = /^-?\d{4}$/.test(numeric.replace('−', '-'));
  const looksLikeYear =
    bare && Math.abs(value) >= 1000 && Math.abs(value) <= 2999 && !/^[$€£¥]/.test(prefix);
  if (looksLikeYear && !/^[%KMB]/i.test(suffix.trim()) && !MEASURE_UNIT.test(suffix)) return null;
  return { prefix, value, decimals, grouping: numeric.includes(','), suffix };
}

/** Build the `count` spec for a statistic, or `null` when it cannot count up. */
export function countUpSpecFor(text: string): CountUpSpec | null {
  const parsed = parseStatNumber(text);
  if (!parsed) return null;
  return {
    from: 0,
    to: parsed.value,
    decimals: parsed.decimals,
    grouping: parsed.grouping,
    prefix: parsed.prefix,
    suffix: parsed.suffix,
  };
}

function easeOutCubic(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}

/** Format a number with fixed decimals and optional thousands separators. */
export function formatCountValue(value: number, decimals: number, grouping: boolean): string {
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole, fraction] = fixed.split('.');
  const grouped = grouping ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole;
  const sign = value < 0 && Number(fixed) !== 0 ? '-' : '';
  return `${sign}${grouped}${fraction ? `.${fraction}` : ''}`;
}

/**
 * The text a `countUp` layer shows at `blockTime` seconds into its block.
 * Before the animation's delay the layer shows the starting value; after
 * `delay + duration` it shows the authored text verbatim, so the final frame
 * is always exactly what the author wrote. An explicit `count` that is not the
 * number in the text wins over the text.
 */
export function formatCountUp(text: string, animation: Animation, blockTime: number): string {
  const written = countUpSpecFor(text);
  const count = animation.count ?? written;
  if (!count) return text;
  const delay = animation.delay ?? 0;
  const duration = animation.duration ?? 1.5;
  const progress = duration <= 0 ? 1 : Math.min(1, Math.max(0, (blockTime - delay) / duration));
  const isWritten =
    count.to === written?.to &&
    (count.prefix ?? '') === written.prefix &&
    (count.suffix ?? '') === written.suffix;
  if (progress >= 1 && isWritten) return text;
  const from = count.from ?? 0;
  const value = from + (count.to - from) * easeOutCubic(progress);
  return `${count.prefix ?? ''}${formatCountValue(value, count.decimals ?? 0, count.grouping ?? false)}${count.suffix ?? ''}`;
}
