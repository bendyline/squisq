/**
 * Table summaries — the `groupBy=`/`aggregate=`/`bucket=`/`limit=` params a
 * table-fed block carries, so a chart can draw "revenue by region" or "orders
 * per month" from a file of individual rows without the author keeping a
 * summary table by hand. Like view state, the data is never touched: the
 * summary is part of the DOCUMENT, applied wherever the block's rows are read.
 *
 * Params (raw annotation strings; {@link parseTableSummarize} reads them
 * against the real headers):
 *
 *   groupBy     a column: one output row per distinct value (blank → "(blank)")
 *   bucket      year | quarter | month | week | day — group a date column by
 *               period instead of by exact value; periods come out in time
 *               order with empty periods filled in
 *   aggregate   sum (default) | mean | count | min | max | median
 *   valueColumns  the columns to aggregate (default: every numeric column
 *               other than the group column). `count` ignores them and
 *               writes one `Count` column.
 *   limit       keep the first N output rows, after any sort
 *   other       true: roll the rows past `limit` into one "Other" row (sum
 *               and count only)
 *   sample      N: keep N rows spread evenly through the table (no groupBy),
 *               for a scatter plot over a large file
 *
 * {@link applyTableQuery} runs a whole query in its one fixed order: filter
 * the source rows, sample or group them, sort the result, then limit. `sort`
 * names OUTPUT columns (`sort=Revenue:desc` after `groupBy=Region`), `filter`
 * names SOURCE columns.
 *
 * Numbers are read the way the chart engine reads them (`parseCellNumber`:
 * `$1,234`, `45%`, `(300)`), so a summary agrees with the chart drawn from it.
 * Output numbers are plain (`1234.5`), never formatted.
 *
 * Without summary params and without `formattedNumbers`, `applyTableQuery` is
 * exactly `applyTableViewState` — the sidecar readers keep the semantics the
 * grid's worker kernel is parity-tested against.
 */

import {
  isNumericColumn,
  parseCellNumber,
  resolveColumnRef,
} from '../doc/templates/chart/parse.js';
import { applyTableViewState } from './applyTableViewState.js';
import {
  inferNumericColumn,
  makeTableCollator,
  parseTableViewState,
  type SortTerm,
  type ViewIssue,
} from './viewState.js';

// ── Params ───────────────────────────────────────────────────────────

export type TableAggregate = 'sum' | 'mean' | 'count' | 'min' | 'max' | 'median';
export type TableBucket = 'year' | 'quarter' | 'month' | 'week' | 'day';

export const TABLE_AGGREGATES: readonly TableAggregate[] = [
  'sum',
  'mean',
  'count',
  'min',
  'max',
  'median',
];
export const TABLE_BUCKETS: readonly TableBucket[] = ['year', 'quarter', 'month', 'week', 'day'];

/** The annotation params a summary is written with. */
export const SUMMARIZE_PARAM_KEYS = [
  'groupBy',
  'bucket',
  'aggregate',
  'limit',
  'other',
  'sample',
] as const;

/** Raw summary params, as they ride a `{[…]}` annotation. */
export interface TableSummarizeParams {
  groupBy?: string;
  bucket?: string;
  aggregate?: string;
  /** Comma-separated; the block's own `valueColumns` param. */
  valueColumns?: string;
  limit?: string;
  other?: string;
  sample?: string;
}

/** Summary params read against real headers. */
export interface TableSummarizeSpec {
  /** Index of the group column, or null for no grouping. */
  groupBy: number | null;
  bucket: TableBucket | null;
  aggregate: TableAggregate;
  /** Indexes of the columns to aggregate; null = every numeric column. */
  valueColumns: number[] | null;
  limit: number | null;
  other: boolean;
  sample: number | null;
}

/** A whole query over a table: view state plus summary. */
export interface TableQuery {
  sort?: string;
  filter?: string;
  summarize?: TableSummarizeParams;
}

function present(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== '';
}

/**
 * The summary params among a block's annotation params, or undefined when it
 * has none. `valueColumns` rides along only with a summary: on its own it is
 * the chart's choice of columns to plot, not a request to aggregate.
 */
export function summarizeParamsFrom(
  params: TableSummarizeParams | Readonly<Record<string, string | undefined>> | undefined,
): TableSummarizeParams | undefined {
  if (!params) return undefined;
  const record = params as Readonly<Record<string, string | undefined>>;
  const out: TableSummarizeParams = {};
  let any = false;
  for (const key of SUMMARIZE_PARAM_KEYS) {
    const value = record[key];
    if (present(value)) {
      out[key] = value;
      any = true;
    }
  }
  if (!any) return undefined;
  const valueColumns = record.valueColumns;
  if (present(valueColumns)) out.valueColumns = valueColumns;
  return out;
}

/** True when `query` would change the table in any way. */
export function hasTableQuery(query: TableQuery | undefined): boolean {
  return (
    !!query &&
    (present(query.sort) ||
      present(query.filter) ||
      summarizeParamsFrom(query.summarize) !== undefined)
  );
}

/** A stable string for cache keys. */
export function tableQueryKey(query: TableQuery | undefined): string {
  if (!query) return '';
  const summarize = summarizeParamsFrom(query.summarize);
  const parts = [query.sort ?? '', query.filter ?? ''];
  if (summarize) {
    for (const key of [...SUMMARIZE_PARAM_KEYS, 'valueColumns'] as const) {
      parts.push(`${key}=${summarize[key] ?? ''}`);
    }
  }
  return parts.join('\u0001');
}

function positiveInteger(raw: string | undefined): number | null {
  if (!present(raw)) return null;
  const value = Number(raw.trim());
  return Number.isInteger(value) && value > 0 ? value : null;
}

function truthy(raw: string | undefined): boolean {
  if (!present(raw)) return false;
  const value = raw.trim().toLowerCase();
  return value !== 'false' && value !== '0' && value !== 'no';
}

/**
 * Read raw summary params against `headers`. Never throws: an unknown column
 * or value is dropped with an issue, and null comes back when nothing is
 * left to do.
 */
export function parseTableSummarize(
  params: TableSummarizeParams | undefined,
  headers: readonly string[],
): { spec: TableSummarizeSpec | null; issues: ViewIssue[] } {
  const issues: ViewIssue[] = [];
  if (!params) return { spec: null, issues };
  const columns = [...headers];

  let groupBy: number | null = null;
  if (present(params.groupBy)) {
    groupBy = resolveColumnRef(params.groupBy, columns);
    if (groupBy === null) {
      issues.push({
        code: 'data-view-unknown-column',
        message: `groupBy column "${params.groupBy}" is not a header`,
      });
    }
  }

  let bucket: TableBucket | null = null;
  if (present(params.bucket)) {
    const wanted = params.bucket.trim().toLowerCase() as TableBucket;
    if (!TABLE_BUCKETS.includes(wanted)) {
      issues.push({
        code: 'data-summarize-invalid',
        message: `bucket "${params.bucket}" is not one of ${TABLE_BUCKETS.join(', ')}`,
      });
    } else if (groupBy === null) {
      issues.push({
        code: 'data-summarize-invalid',
        message: 'bucket needs a groupBy date column',
      });
    } else {
      bucket = wanted;
    }
  }

  let aggregate: TableAggregate = 'sum';
  if (present(params.aggregate)) {
    const wanted = params.aggregate.trim().toLowerCase();
    const alias = wanted === 'average' || wanted === 'avg' ? 'mean' : wanted;
    if (TABLE_AGGREGATES.includes(alias as TableAggregate)) {
      aggregate = alias as TableAggregate;
    } else {
      issues.push({
        code: 'data-summarize-invalid',
        message: `aggregate "${params.aggregate}" is not one of ${TABLE_AGGREGATES.join(', ')}`,
      });
    }
  }

  let valueColumns: number[] | null = null;
  if (groupBy !== null && present(params.valueColumns) && aggregate !== 'count') {
    valueColumns = [];
    for (const ref of params.valueColumns.split(',')) {
      if (!ref.trim()) continue;
      const index = resolveColumnRef(ref, columns);
      if (index === null) {
        issues.push({
          code: 'data-view-unknown-column',
          message: `valueColumns entry "${ref.trim()}" is not a header`,
        });
      } else if (index !== groupBy && !valueColumns.includes(index)) {
        valueColumns.push(index);
      }
    }
    if (valueColumns.length === 0) valueColumns = null;
  }

  const limit = positiveInteger(params.limit);
  if (present(params.limit) && limit === null) {
    issues.push({
      code: 'data-summarize-invalid',
      message: `limit "${params.limit}" is not a positive whole number`,
    });
  }
  const sample = positiveInteger(params.sample);
  if (present(params.sample) && sample === null) {
    issues.push({
      code: 'data-summarize-invalid',
      message: `sample "${params.sample}" is not a positive whole number`,
    });
  }
  const other = truthy(params.other) && (aggregate === 'sum' || aggregate === 'count');

  if (groupBy === null && limit === null && sample === null) return { spec: null, issues };
  return {
    spec: {
      groupBy,
      bucket,
      aggregate,
      valueColumns,
      limit,
      other: other && groupBy !== null && limit !== null,
      sample: groupBy === null ? sample : null,
    },
    issues,
  };
}

// ── Dates ────────────────────────────────────────────────────────────

const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** A calendar date; `month` is 0-based. */
export interface TableDate {
  year: number;
  month: number;
  day: number;
}

/** A month name or its abbreviation (`Mar`, `Sept`, `March`), as a 0-based month. */
function monthOf(word: string): number {
  const lower = word.toLowerCase().replace(/\.$/, '');
  if (lower.length < 3) return -1;
  return MONTH_NAMES.findIndex((name) => name.startsWith(lower));
}

function validDate(year: number, month: number, day: number): TableDate | null {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) return null;
  if (!Number.isInteger(month) || month < 0 || month > 11) return null;
  if (!Number.isInteger(day) || day < 1) return null;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return day <= days ? { year, month, day } : null;
}

/**
 * The date a cell names, in the unambiguous forms people and exports write:
 * `2026-03-14` (with any time after it), `2026/03/14`, `2026-03`, `2026`,
 * `Q1 2026`, `Mar 2026`, `March 14, 2026`, `14 March 2026`. A slashed
 * day-month order (`3/4/2026`) is ambiguous and reads as no date.
 */
export function parseTableDate(raw: string): TableDate | null {
  const text = raw.trim();
  if (!text) return null;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(text);
  if (match) return validDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(text);
  if (match) return validDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  match = /^(\d{4})-(\d{1,2})$/.exec(text);
  if (match) return validDate(Number(match[1]), Number(match[2]) - 1, 1);
  match = /^(\d{4})$/.exec(text);
  if (match) return validDate(Number(match[1]), 0, 1);
  match = /^q([1-4])[\s-]+(\d{4})$/i.exec(text);
  if (match) return validDate(Number(match[2]), (Number(match[1]) - 1) * 3, 1);
  match = /^(\d{4})[\s-]+q([1-4])$/i.exec(text);
  if (match) return validDate(Number(match[1]), (Number(match[2]) - 1) * 3, 1);
  match = /^([a-z]+\.?)\s+(\d{1,2}),?\s+(\d{4})$/i.exec(text);
  if (match) return validDate(Number(match[3]), monthOf(match[1]!), Number(match[2]));
  match = /^(\d{1,2})\s+([a-z]+\.?),?\s+(\d{4})$/i.exec(text);
  if (match) return validDate(Number(match[3]), monthOf(match[2]!), Number(match[1]));
  match = /^([a-z]+\.?),?\s+(\d{4})$/i.exec(text);
  if (match) return validDate(Number(match[2]), monthOf(match[1]!), 1);
  return null;
}

const DAY_MS = 86_400_000;

function epochDay(date: TableDate): number {
  return Math.round(Date.UTC(date.year, date.month, date.day) / DAY_MS);
}

function isoDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** A date's period as an ordinal that counts up one period at a time (weeks: by 7 days). */
function bucketOrdinal(date: TableDate, bucket: TableBucket): number {
  switch (bucket) {
    case 'year':
      return date.year;
    case 'quarter':
      return date.year * 4 + Math.floor(date.month / 3);
    case 'month':
      return date.year * 12 + date.month;
    case 'week': {
      const day = epochDay(date);
      // 1970-01-01 was a Thursday; Monday-start weeks.
      const weekday = (((day + 3) % 7) + 7) % 7;
      return day - weekday;
    }
    case 'day':
      return epochDay(date);
  }
}

function bucketStep(bucket: TableBucket): number {
  return bucket === 'week' ? 7 : 1;
}

/** A period's label: `2026`, `Q1 2026`, `Mar 2026`, or the ISO date a week or day starts. */
export function bucketLabel(ordinal: number, bucket: TableBucket): string {
  switch (bucket) {
    case 'year':
      return String(ordinal);
    case 'quarter':
      return `Q${String((ordinal % 4) + 1)} ${String(Math.floor(ordinal / 4))}`;
    case 'month':
      return `${MONTH_LABELS[ordinal % 12]!} ${String(Math.floor(ordinal / 12))}`;
    case 'week':
    case 'day':
      return isoDay(ordinal);
  }
}

/** Periods filled in between the first and last, at most this many in all. */
const MAX_FILLED_PERIODS = 1000;

// ── Aggregation ──────────────────────────────────────────────────────

/** A plain number string: no grouping, no float noise. */
export function formatTableNumber(value: number): string {
  if (!Number.isFinite(value)) return '';
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toPrecision(12)));
}

function aggregateValues(values: readonly number[], aggregate: TableAggregate): number | null {
  if (values.length === 0) return null;
  switch (aggregate) {
    case 'sum':
      return values.reduce((sum, value) => sum + value, 0);
    case 'mean':
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    case 'min':
      return values.reduce((least, value) => Math.min(least, value));
    case 'max':
      return values.reduce((most, value) => Math.max(most, value));
    case 'median': {
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1
        ? sorted[middle]!
        : (sorted[middle - 1]! + sorted[middle]!) / 2;
    }
    case 'count':
      return values.length;
  }
}

/** Every row's cell in `column`, as the chart engine would read it. */
function numbersIn(rows: readonly (readonly string[])[], column: number): (number | null)[] {
  return rows.map((row) => parseCellNumber(row[column] ?? ''));
}

export interface SummarizedTable {
  headers: string[];
  rows: string[][];
  issues: ViewIssue[];
}

/** The name the `count` aggregate's column takes, unless a header already has it. */
function countHeader(headers: readonly string[]): string {
  return headers.some((header) => header.trim().toLowerCase() === 'count')
    ? 'Count of rows'
    : 'Count';
}

/**
 * Group (or sample) `rows` by `spec`. Sorting and limiting are
 * {@link applyTableQuery}'s; this keeps groups in time order for a bucket and
 * in order of first appearance otherwise.
 */
export function summarizeTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  spec: TableSummarizeSpec,
): SummarizedTable {
  const issues: ViewIssue[] = [];
  if (spec.groupBy === null) {
    const all = rows.map((row) => [...row]);
    if (spec.sample === null || all.length <= spec.sample) {
      return { headers: [...headers], rows: all, issues };
    }
    const picked: string[][] = [];
    for (let index = 0; index < spec.sample; index++) {
      picked.push(all[Math.floor((index * all.length) / spec.sample)]!);
    }
    return { headers: [...headers], rows: picked, issues };
  }

  const group = spec.groupBy;
  const valueColumns =
    spec.aggregate === 'count'
      ? []
      : (spec.valueColumns ??
        headers
          .map((_, index) => index)
          .filter((index) => index !== group && isNumericColumn(rows as string[][], index)));
  const numeric = valueColumns.map((column) => numbersIn(rows, column));

  interface Group {
    label: string;
    ordinal: number;
    members: number[];
  }
  const groups = new Map<string, Group>();
  let undated = 0;
  rows.forEach((row, rowIndex) => {
    const cell = (row[group] ?? '').trim();
    let key: string;
    let label: string;
    let ordinal: number;
    if (spec.bucket) {
      const date = parseTableDate(cell);
      if (!date) {
        undated++;
        return;
      }
      ordinal = bucketOrdinal(date, spec.bucket);
      key = String(ordinal);
      label = bucketLabel(ordinal, spec.bucket);
    } else {
      label = cell === '' ? '(blank)' : cell;
      key = label;
      ordinal = groups.size;
    }
    let entry = groups.get(key);
    if (!entry) {
      entry = { label, ordinal, members: [] };
      groups.set(key, entry);
    }
    entry.members.push(rowIndex);
  });
  if (undated > 0) {
    issues.push({
      code: 'data-summarize-dropped',
      message: `${String(undated)} ${undated === 1 ? 'row has' : 'rows have'} no date in "${headers[group] ?? ''}" and ${undated === 1 ? 'was' : 'were'} left out`,
    });
  }

  let ordered = [...groups.values()];
  if (spec.bucket) {
    ordered.sort((a, b) => a.ordinal - b.ordinal);
    const step = bucketStep(spec.bucket);
    const first = ordered[0]?.ordinal;
    const last = ordered[ordered.length - 1]?.ordinal;
    if (
      first !== undefined &&
      last !== undefined &&
      (last - first) / step + 1 <= MAX_FILLED_PERIODS
    ) {
      const byOrdinal = new Map(ordered.map((entry) => [entry.ordinal, entry]));
      ordered = [];
      for (let ordinal = first; ordinal <= last; ordinal += step) {
        ordered.push(
          byOrdinal.get(ordinal) ?? {
            label: bucketLabel(ordinal, spec.bucket),
            ordinal,
            members: [],
          },
        );
      }
    }
  }

  const outHeaders =
    spec.aggregate === 'count'
      ? [headers[group] ?? '', countHeader(headers)]
      : [headers[group] ?? '', ...valueColumns.map((column) => headers[column] ?? '')];
  // An empty period sums or counts to zero; it has no mean, minimum or median.
  const emptyValue = spec.aggregate === 'sum' || spec.aggregate === 'count' ? '0' : '';
  const outRows = ordered.map((entry) => {
    if (spec.aggregate === 'count') return [entry.label, String(entry.members.length)];
    return [
      entry.label,
      ...numeric.map((values) => {
        if (entry.members.length === 0) return emptyValue;
        const found = entry.members
          .map((member) => values[member])
          .filter((value): value is number => value !== null && value !== undefined);
        const result = aggregateValues(found, spec.aggregate);
        return result === null ? '' : formatTableNumber(result);
      }),
    ];
  });
  return { headers: outHeaders, rows: outRows, issues };
}

// ── Sorting formatted numbers ────────────────────────────────────────

/**
 * Stable sort where a column of formatted numbers (`$1,200`, `45%`) sorts by
 * value. Blank cells sort last in either direction, as in the view state.
 */
function sortRows(
  headers: readonly string[],
  rows: readonly string[][],
  terms: readonly SortTerm[],
): string[][] {
  const index = new Map(headers.map((header, at) => [header, at] as const));
  const collator = makeTableCollator();
  const keyed = terms
    .map((term) => ({ term, column: index.get(term.column) }))
    .filter((entry): entry is { term: SortTerm; column: number } => entry.column !== undefined)
    .map(({ term, column }) => {
      const strict = inferNumericColumn(rows, column);
      // Plain numbers in any notation JavaScript reads ("0x1F"), as the view state sorts them.
      const parsed = strict
        ? rows.map((row) => Number(row[column] ?? ''))
        : numbersIn(rows, column);
      const formatted =
        !strict &&
        rows.every((row, at) => (row[column] ?? '').trim() === '' || parsed[at] !== null);
      return { term, column, numbers: strict || formatted ? parsed : null };
    });
  if (keyed.length === 0) return [...rows];
  const order = rows.map((_, at) => at);
  order.sort((a, b) => {
    for (const { term, column, numbers } of keyed) {
      const left = (rows[a]![column] ?? '').trim();
      const right = (rows[b]![column] ?? '').trim();
      if (left === '' || right === '') {
        if (left === '' && right === '') continue;
        return left === '' ? 1 : -1;
      }
      const comparison = numbers
        ? (numbers[a] ?? 0) - (numbers[b] ?? 0)
        : collator.compare(left, right);
      if (comparison !== 0) return term.dir === 'desc' ? -comparison : comparison;
    }
    return a - b;
  });
  return order.map((at) => rows[at]!);
}

// ── The whole query ──────────────────────────────────────────────────

export interface AppliedTableQuery {
  /** Output headers: the source's, or the summary's columns. */
  headers: string[];
  rows: string[][];
  /** Source rows before the filter. */
  unfilteredRowCount: number;
  /** The filter removed at least one row. */
  filtered: boolean;
  /** A summary (group, sample or limit) was applied. */
  summarized: boolean;
  issues: ViewIssue[];
}

export interface ApplyTableQueryOptions {
  /**
   * Sort columns of formatted numbers (`$1,200`) by value. On for tables
   * written in a document, which carry formatting; the sidecar readers keep
   * the view state's exact semantics unless a summary is applied.
   */
  formattedNumbers?: boolean;
}

/**
 * Run `query` over a table: filter the source rows, sample or group them,
 * sort the result, then limit it (rolling the rest into "Other" when asked).
 */
export function applyTableQuery(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  query: TableQuery,
  options: ApplyTableQueryOptions = {},
): AppliedTableQuery {
  const parsedSummary = parseTableSummarize(summarizeParamsFrom(query.summarize), headers);
  const issues: ViewIssue[] = [...parsedSummary.issues];
  const spec = parsedSummary.spec;

  if (!spec && !options.formattedNumbers) {
    const { view, issues: viewIssues } = parseTableViewState(query.sort, query.filter, headers);
    const applied = applyTableViewState(headers, rows, view);
    return {
      headers: [...headers],
      rows: applied.rows.map((row) => [...row]),
      unfilteredRowCount: applied.unfilteredRowCount,
      filtered: applied.rows.length !== applied.unfilteredRowCount,
      summarized: false,
      issues: [...issues, ...viewIssues],
    };
  }

  const filterView = parseTableViewState(undefined, query.filter, headers);
  issues.push(...filterView.issues);
  const kept = applyTableViewState(headers, rows, filterView.view).rows;

  let outHeaders = [...headers];
  let outRows = kept.map((row) => [...row]);
  if (spec) {
    const summary = summarizeTable(headers, kept, spec);
    outHeaders = summary.headers;
    outRows = summary.rows;
    issues.push(...summary.issues);
  }

  if (present(query.sort)) {
    const sortView = parseTableViewState(query.sort, undefined, outHeaders);
    issues.push(...sortView.issues);
    outRows = sortRows(outHeaders, outRows, sortView.view.sort);
  }

  if (spec?.limit && outRows.length > spec.limit) {
    const rest = outRows.slice(spec.limit);
    outRows = outRows.slice(0, spec.limit);
    if (spec.other) {
      const totals = outHeaders
        .slice(1)
        .map((_, offset) =>
          rest.reduce((sum, row) => sum + (parseCellNumber(row[offset + 1] ?? '') ?? 0), 0),
        );
      outRows.push(['Other', ...totals.map(formatTableNumber)]);
    }
  }

  return {
    headers: outHeaders,
    rows: outRows,
    unfilteredRowCount: rows.length,
    filtered: kept.length !== rows.length,
    summarized: spec !== null,
    issues,
  };
}
