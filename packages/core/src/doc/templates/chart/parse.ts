/**
 * Numeric parsing + column-role resolution for the chart engine.
 *
 * Table cells arrive as plain strings (the markdown table projection).
 * The parser is tolerant of the formatting people actually put in tables
 * — currency symbols, thousands separators, percent signs, accounting
 * negatives — but never invents data: a cell that doesn't parse is
 * `null` (a gap), not zero.
 *
 * Blocks authored as JSON (typed `headers`/`rows` rather than a markdown
 * table) naturally carry numbers — `["Birds", 216]`. `normalizeChartTable`
 * stringifies every cell where the table enters the engine, so those plot
 * like their markdown equivalents instead of throwing.
 */

import type { ChartData, ChartTableData } from './types.js';

/** Share of non-empty cells that must parse for a column to count as numeric. */
const NUMERIC_COLUMN_THRESHOLD = 0.6;

/** A number as a range or margin writes its bounds: `87`, `-1.5`, `1,200`, `$40`, `12%`. */
const BOUND = String.raw`[+\-−]?[$€£¥]?\d[\d,]*(?:\.\d+)?%?`;

/** `88.0 (87–89)`, `88.0 [87, 89]`: a value followed by the range it lies in. */
const VALUE_WITH_RANGE = new RegExp(
  String.raw`^(.*?\d.*?)\s*[([]\s*${BOUND}\s*(?:[\-–—]|to|,)\s*${BOUND}\s*[)\]]$`,
  'iu',
);

/** `4.2 ± 0.3`, `4.2 +/- 0.3`: a value and its margin. */
const VALUE_WITH_MARGIN = new RegExp(String.raw`^(.*?\d.*?)\s*(?:±|\+/-|\+-)\s*${BOUND}$`, 'u');

/** A number followed by a word that may be a unit: `17.6 GB`, `120ms`. */
const TRAILING_UNIT = /^(.*\d\.?)\s*([^\d\s.,%()]{1,5})$/u;

/**
 * Units of measure a cell may carry after its number: sizes, durations,
 * rates, frequencies, power, mass, length and temperature. Never a bare
 * scale letter (`K`, `m`, `B`), which would multiply the value, not label it.
 */
const MEASUREMENT_UNIT =
  /^(?:[KMGTP]i?B|[kmgt]b|bytes?|bps|[KMG]bps|ns|µs|us|ms|sec|secs|min|mins|hrs?|[kMG]?Hz|[kMG]?W|[kM]?Wh|kg|mg|lbs?|oz|km|cm|mm|mi|ft|°[CF]|°|pts?|x|×|fps|tok\/s|t\/s)$/u;

/** Cells that stand for "no value": a gap, not text. */
const PLACEHOLDER_CELL = /^(?:[-–—]+|n\/?a|tbd|tba|\?+|…|\.\.\.)$/iu;

/** True when `cell` is a placeholder for a missing value (`--`, `—`, `N/A`). */
export function isPlaceholderCell(cell: string): boolean {
  return PLACEHOLDER_CELL.test(cell.trim());
}

function cellText(cell: unknown): string {
  if (typeof cell === 'string') return cell;
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(cell) : '';
  return typeof cell === 'object' ? '' : String(cell);
}

/**
 * Coerce a typed table to the all-string shape the engine parses: numeric
 * and boolean cells become their text, missing/null/object cells become
 * empty, and non-array rows are dropped.
 */
export function normalizeChartTable(table: { headers?: unknown; rows?: unknown }): ChartTableData {
  const headers = Array.isArray(table.headers) ? table.headers.map(cellText) : [];
  const rows = Array.isArray(table.rows)
    ? table.rows.filter(Array.isArray).map((row: unknown[]) => row.map(cellText))
    : [];
  return { headers, rows };
}

/**
 * Parse one table cell to a number, or null when it isn't numeric.
 *
 * Handles: `$1,234.56`, `45%`, `(300)` (accounting negative), `1 234`
 * (grouped by any printed space), leading `+`/`-`, a unit of measure after the
 * number (`17.6 GB`, `120 ms`, `22.5 °C`), and a value written with its
 * range or margin (`88.0 (87–89)`, `4.2 ± 0.3`), which reads as the value.
 * Placeholder cells (`—`, `--`, `N/A`, empty) and mixed text (`12 units`)
 * return null. K/M/B suffixes are deliberately not parsed — "5m" is
 * ambiguous between millions and metres — and neither is any word outside
 * `MEASUREMENT_UNIT`, so a scale word never passes as a unit.
 */
export function parseCellNumber(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  let text = raw.replace(/\s/gu, ' ').trim();
  if (!text) return null;

  // A value with its range or margin: the value is the number.
  const ranged = VALUE_WITH_RANGE.exec(text) ?? VALUE_WITH_MARGIN.exec(text);
  if (ranged) text = ranged[1].trim();

  // A unit of measure after the number is formatting, like a currency sign.
  const unit = TRAILING_UNIT.exec(text);
  if (unit && MEASUREMENT_UNIT.test(unit[2])) text = unit[1].trim();

  // Accounting negative: (1,234) → -1234
  let negative = false;
  const accounting = /^\((.*)\)$/.exec(text);
  if (accounting) {
    negative = true;
    text = accounting[1].trim();
  }

  // Leading currency symbols and trailing percent sign are formatting, not data.
  text = text.replace(/^([+-]?)\s*[$€£¥]\s*/, '$1');
  text = text.replace(/%$/, '').trim();

  // Thousands separators: commas, and spaces used as digit grouping.
  text = text.replace(/,/g, '');
  if (/^[+-]?\d{1,3}(?: \d{3})+(?:\.\d+)?$/.test(text)) {
    text = text.replace(/ /g, '');
  }

  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

/** Whether a column holds mostly numeric data (≥60% of non-empty cells parse). */
export function isNumericColumn(rows: string[][], colIndex: number): boolean {
  let nonEmpty = 0;
  let numeric = 0;
  for (const row of rows) {
    const cell = (row[colIndex] ?? '').trim();
    // A placeholder ("--", "N/A") marks a missing value, not text.
    if (!cell || isPlaceholderCell(cell)) continue;
    nonEmpty += 1;
    if (parseCellNumber(cell) !== null) numeric += 1;
  }
  return numeric > 0 && numeric / Math.max(1, nonEmpty) >= NUMERIC_COLUMN_THRESHOLD;
}

/**
 * Resolve a column reference — a header name (case-insensitive) or a
 * 0-based index — to a column index, or null when it matches nothing.
 */
export function resolveColumnRef(ref: string, headers: string[]): number | null {
  const text = String(ref).trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const byName = headers.findIndex((h) => h.trim().toLowerCase() === lower);
  if (byName >= 0) return byName;
  if (/^\d+$/.test(text)) {
    const index = Number(text);
    if (index < headers.length) return index;
  }
  return null;
}

/**
 * Map a string table + column-role options to plottable data.
 *
 * Label column defaults to the first column; value columns default to
 * every numeric column that isn't the label column. Returns null when no
 * value column resolves — the "table exists but isn't chartable" case,
 * which callers treat the same as having no table at all.
 */
export function buildChartData(
  table: ChartTableData,
  options: { labelColumn?: string; valueColumns?: string[] } = {},
): ChartData | null {
  const { headers, rows } = normalizeChartTable(table);
  if (headers.length === 0 || rows.length === 0) return null;

  const warnings: string[] = [];

  let labelIndex = 0;
  if (options.labelColumn !== undefined && String(options.labelColumn).trim() !== '') {
    const resolved = resolveColumnRef(String(options.labelColumn), headers);
    if (resolved === null) {
      warnings.push(
        `labelColumn "${options.labelColumn}" matches no column; using the first column`,
      );
    } else {
      labelIndex = resolved;
    }
  }

  let valueIndexes: number[] = [];
  const requested = (options.valueColumns ?? [])
    .map((ref) => String(ref))
    .filter((ref) => ref.trim() !== '');
  if (requested.length > 0) {
    for (const ref of requested) {
      const resolved = resolveColumnRef(ref, headers);
      if (resolved === null) {
        warnings.push(`valueColumns entry "${ref}" matches no column; skipped`);
      } else if (!valueIndexes.includes(resolved)) {
        valueIndexes.push(resolved);
      }
    }
  } else {
    valueIndexes = headers
      .map((_, index) => index)
      .filter((index) => index !== labelIndex && isNumericColumn(rows, index));
  }

  if (valueIndexes.length === 0) return null;

  return {
    labels: rows.map((row) => (row[labelIndex] ?? '').trim()),
    labelHeader: headers[labelIndex] ?? '',
    labelNumbers: rows.map((row) => parseCellNumber(row[labelIndex] ?? '')),
    series: valueIndexes.map((index) => ({
      name: (headers[index] ?? `Column ${index + 1}`).trim() || `Column ${index + 1}`,
      values: rows.map((row) => parseCellNumber(row[index] ?? '')),
    })),
    warnings,
  };
}
