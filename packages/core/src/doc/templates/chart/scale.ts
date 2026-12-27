/**
 * Value-axis scale math: "nice" tick computation (Heckbert's nice-numbers
 * algorithm) and human display formatting for tick/value labels.
 */

/** Round a range to a "nice" number: 1, 2, or 5 × 10^k. */
function niceNum(range: number, round: boolean): number {
  const exponent = Math.floor(Math.log10(range));
  const fraction = range / 10 ** exponent;
  let niceFraction: number;
  if (round) {
    if (fraction < 1.5) niceFraction = 1;
    else if (fraction < 3) niceFraction = 2;
    else if (fraction < 7) niceFraction = 5;
    else niceFraction = 10;
  } else {
    if (fraction <= 1) niceFraction = 1;
    else if (fraction <= 2) niceFraction = 2;
    else if (fraction <= 5) niceFraction = 5;
    else niceFraction = 10;
  }
  return niceFraction * 10 ** exponent;
}

export interface NiceTicks {
  ticks: number[];
  niceMin: number;
  niceMax: number;
  step: number;
}

/**
 * Compute evenly spaced "nice" ticks covering [min, max].
 *
 * The returned domain [niceMin, niceMax] always contains the input domain.
 * Degenerate domains (min === max) are padded by one step so a flat series
 * still gets a usable axis. Callers decide zero-inclusion by passing
 * `Math.min(0, dataMin)` / `Math.max(0, dataMax)` (bars, columns, and
 * areas must be zero-based to be honest).
 */
export function niceTicks(min: number, max: number, targetCount = 5): NiceTicks {
  let lo = Number.isFinite(min) ? min : 0;
  let hi = Number.isFinite(max) ? max : 0;
  if (lo > hi) [lo, hi] = [hi, lo];
  if (lo === hi) {
    const pad = lo === 0 ? 1 : niceNum(Math.abs(lo), true);
    lo -= pad;
    hi += pad;
    if (min >= 0 && lo < 0) lo = 0; // don't invent negatives for flat non-negative data
  }

  const count = Math.max(2, targetCount);
  const range = niceNum(hi - lo, false);
  const step = niceNum(range / (count - 1), true);
  const niceMin = Math.floor(lo / step) * step;
  const niceMax = Math.ceil(hi / step) * step;

  const ticks: number[] = [];
  // Guard against float drift producing a missing final tick.
  for (let tick = niceMin; tick <= niceMax + step * 1e-6; tick += step) {
    // Snap near-zero float artifacts (e.g. 2.220e-16) back to 0.
    ticks.push(Math.abs(tick) < step * 1e-6 ? 0 : Number(tick.toPrecision(12)));
  }
  return { ticks, niceMin, niceMax, step };
}

/** Currency symbols written before the number, as people write money. */
const CURRENCY_UNITS = new Set(['$', '€', '£', '¥', '₹', '₩', '₽', '₺', '₪', '฿']);

/** Scales a currency unit can carry: `$K` is thousands of dollars. */
const CURRENCY_SCALES: Readonly<Record<string, number>> = {
  k: 1e3,
  thousand: 1e3,
  thousands: 1e3,
  m: 1e6,
  mn: 1e6,
  mm: 1e6,
  million: 1e6,
  millions: 1e6,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
  billions: 1e9,
};

interface ChartUnit {
  /** A currency symbol written before the number, or ''. */
  readonly currency: string;
  /** What one unit of the data is worth: 1000 for `$K`. */
  readonly scale: number;
  /** Anything else, written after the number. */
  readonly suffix: string;
}

/**
 * Read a `unit` param. A currency symbol goes before the number; with a
 * scale (`$K`, `€M`, `$ bn`) the data is in thousands, millions or billions,
 * so 4,210 `$K` reads `$4.2M` rather than a misleading `$4.2K`. A scale
 * without a currency (`M`, `m`) is left as written: it could be metres.
 */
function parseUnit(unit: string | undefined): ChartUnit {
  const trimmed = unit?.trim() ?? '';
  const currency = [...trimmed][0] ?? '';
  if (CURRENCY_UNITS.has(currency)) {
    const rest = trimmed.slice(currency.length).trim().toLowerCase();
    if (!rest) return { currency, scale: 1, suffix: '' };
    const scale = CURRENCY_SCALES[rest];
    if (scale) return { currency, scale, suffix: '' };
  }
  return { currency: '', scale: 1, suffix: trimmed };
}

/**
 * Put a unit on a formatted magnitude the way it is written: a currency
 * symbol before the number (`-$4.2K`), a percent sign straight after it
 * (`45%`), any other unit after a space (`42 km`).
 */
function withUnit(sign: string, magnitude: string, unit: ChartUnit): string {
  if (unit.currency) return `${sign}${unit.currency}${magnitude}`;
  if (!unit.suffix) return `${sign}${magnitude}`;
  if (unit.suffix === '%') return `${sign}${magnitude}%`;
  return `${sign}${magnitude} ${unit.suffix}`;
}

/** Decimals that tell `value` from its neighbours `step` away, and no fewer than `least`. */
function decimalsFor(value: number, least: number, step: number): number {
  let decimals = least;
  while (decimals < 12 && Math.abs(Number(value.toFixed(decimals)) - value) > step * 0.01)
    decimals += 1;
  return decimals;
}

/**
 * A magnitude of a thousand or more as thousands, millions or billions, or
 * null below that. The unit is the one the rounded number reaches, so 999,600
 * reads "1.0M" beside a million rather than "1000K".
 */
export function compactMagnitude(abs: number, step = Infinity): string | null {
  if (abs < 1_000) return null;
  const thousands = abs / 1_000;
  const least = Number(thousands.toFixed(1)) >= 10 ? 0 : 1;
  const inThousands = thousands.toFixed(decimalsFor(thousands, least, step / 1_000));
  if (Number(inThousands) < 1_000) return `${inThousands}K`;
  const millions = abs / 1_000_000;
  const inMillions = millions.toFixed(decimalsFor(millions, 1, step / 1_000_000));
  if (Number(inMillions) < 1_000) return `${inMillions}M`;
  const billions = abs / 1_000_000_000;
  return `${billions.toFixed(decimalsFor(billions, 1, step / 1_000_000_000))}B`;
}

/** A magnitude in full: two decimals, or two digits of one too small to show in two decimals. */
function plainMagnitude(abs: number, step = Infinity): string {
  const least = abs > 0 && abs < 0.1 ? Math.min(12, 1 - Math.floor(Math.log10(abs))) : 2;
  return abs.toLocaleString('en-US', { maximumFractionDigits: decimalsFor(abs, least, step) });
}

/**
 * Format a value for tick/value labels: K/M/B suffixes for large magnitudes,
 * grouping otherwise, optional unit.
 */
export function formatChartValue(value: number, unit?: string): string {
  return formatChartTick(value, Infinity, unit);
}

/**
 * Format one tick of an axis whose ticks are `step` apart: `formatChartValue`
 * with as many decimals as keep it from reading like the tick beside it.
 */
export function formatChartTick(value: number, step: number, unit?: string): string {
  if (!Number.isFinite(value)) return '—';
  const parsed = parseUnit(unit);
  const abs = Math.abs(value) * parsed.scale;
  const apart = step * parsed.scale;
  const text =
    compactMagnitude(abs, apart)?.replace(/\.0(?=\D)/u, '') ?? plainMagnitude(abs, apart);
  return withUnit(value < 0 ? '-' : '', text, parsed);
}

/**
 * Format a value printed on its own mark (`showValues`): exact below 10,000
 * ("1,320", as a narrator reads it), compact above. Ticks may round because
 * they are a scale; a value label is the datum, and "2K" for both 1,990 and
 * 2,050 says two different bars are equal.
 */
export function formatChartDataValue(value: number, unit?: string): string {
  const parsed = parseUnit(unit);
  if (!Number.isFinite(value) || Math.abs(value) * parsed.scale >= 10_000) {
    return formatChartValue(value, unit);
  }
  return withUnit(value < 0 ? '-' : '', plainMagnitude(Math.abs(value) * parsed.scale), parsed);
}
