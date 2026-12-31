/**
 * Sidecar data readers — the format implementations behind core's
 * `DataSourceReader` seam (`resolveDataReferences`).
 *
 * Core stays parser-free; these readers decode the actual bytes of a
 * `{[dataTable src=…]}` sidecar into the bounded `DataSourceTable` window the
 * projections render. CSV/TSV wrap the RFC-4180 parser, XLSX reuses the
 * import pipeline's typed region detection (`xlsxToTables`), and parquet
 * loads hyparquet lazily so its bytes never reach consumers that don't
 * reference parquet files.
 */

import type {
  DataSourceReader,
  DataSourceReadOptions,
  DataSourceTable,
} from '@bendyline/squisq/doc';
import { applyTableQuery, hasTableQuery } from '@bendyline/squisq/table';
import type { ViewIssue } from '@bendyline/squisq/table';
import { SIDECAR_CSV_LIMITS, parseCsv } from '../csv/index.js';
import { sniffCsvDelimiter } from '../csv/delimiter.js';
import { xlsxToTables } from '../xlsx/import.js';
import { columnLetter, type XlsxTable } from '../xlsx/tables.js';
import { parseCellRef } from '../xlsx/cells.js';

// ── Shared view-state application ────────────────────────────────────

/** The read options as a table query: view state plus summary. */
function queryOf(opts: DataSourceReadOptions) {
  return { sort: opts.sort, filter: opts.filter, summarize: opts.summarize };
}

/**
 * Apply the `sort`/`filter` and summary params over the FULL body before
 * windowing — the resolver can't do it (readers window before it sees rows),
 * so the query lives here. Returns the (possibly re-ordered, filtered or
 * summarized) table plus the counts and issues the resolver reports. Without
 * a summary this is exactly the view state the grid shows.
 */
function applyViewParams(
  headers: string[],
  body: string[][],
  opts: DataSourceReadOptions,
): {
  headers: string[];
  body: string[][];
  unfilteredTotalRows?: number;
  viewIssues?: ViewIssue[];
} {
  if (!hasTableQuery(queryOf(opts))) return { headers, body };
  const applied = applyTableQuery(headers, body, queryOf(opts));
  return {
    headers: applied.headers,
    body: applied.rows,
    ...(applied.filtered ? { unfilteredTotalRows: applied.unfilteredRowCount } : {}),
    ...(applied.issues.length > 0 ? { viewIssues: applied.issues } : {}),
  };
}

// ── CSV / TSV ────────────────────────────────────────────────────────

function csvToTable(rows: string[][], opts: DataSourceReadOptions): DataSourceTable {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const pad = (row: string[]): string[] =>
    row.length === width ? row : [...row, ...Array<string>(width - row.length).fill('')];

  const headerRow = opts.headerRow !== false;
  const headers =
    headerRow && rows.length > 0
      ? pad(rows[0])
      : Array.from({ length: width }, (_, i) => columnLetter(i));
  const rawBody = (headerRow ? rows.slice(1) : rows).map(pad);
  const viewed = applyViewParams(headers, rawBody, opts);
  const { body, unfilteredTotalRows, viewIssues } = viewed;

  return {
    headers: viewed.headers,
    rows: body.slice(0, opts.maxRows),
    totalRows: body.length,
    totalCols: viewed.headers.length,
    ...(unfilteredTotalRows !== undefined ? { unfilteredTotalRows } : {}),
    ...(viewIssues ? { viewIssues } : {}),
  };
}

export const csvDataReader: DataSourceReader = {
  extensions: ['csv', 'tsv'],
  async read(data, opts) {
    const text = new TextDecoder().decode(data);
    return csvToTable(parseCsv(text, sniffCsvDelimiter(text), SIDECAR_CSV_LIMITS), opts);
  },
};

/**
 * `read` is not told the file's extension, so `.tsv` has a reader of its own:
 * a comma in the header row must not decide how the file splits.
 */
const tsvDataReader: DataSourceReader = {
  extensions: ['tsv'],
  async read(data, opts) {
    const text = new TextDecoder().decode(data);
    return csvToTable(parseCsv(text, '\t', SIDECAR_CSV_LIMITS), opts);
  },
};

// ── XLSX ─────────────────────────────────────────────────────────────

/** Zero-based rect a table occupies, derived from its anchor + shape. */
function tableRect(
  table: XlsxTable,
): { top: number; left: number; bottom: number; right: number } | null {
  const ref = parseCellRef(table.anchor);
  if (!ref) return null;
  const height = table.rows.length + (table.hasHeader ? 1 : 0);
  return {
    top: ref.row,
    left: ref.col,
    bottom: ref.row + Math.max(height - 1, 0),
    right: ref.col + Math.max(table.columns.length - 1, 0),
  };
}

/**
 * Pick the region an `anchor` param addresses: exact anchor match first, then
 * the region containing the anchor cell (the sheet may have shifted a row
 * since import), then the largest region on the sheet.
 */
function pickTable(tables: XlsxTable[], anchor: string | undefined): XlsxTable | null {
  if (tables.length === 0) return null;
  if (anchor) {
    const exact = tables.find((t) => t.anchor.toUpperCase() === anchor.toUpperCase());
    if (exact) return exact;
    const target = parseCellRef(anchor);
    if (target) {
      const containing = tables.find((t) => {
        const rect = tableRect(t);
        return (
          !!rect &&
          target.row >= rect.top &&
          target.row <= rect.bottom &&
          target.col >= rect.left &&
          target.col <= rect.right
        );
      });
      if (containing) return containing;
    }
  }
  return tables.reduce((best, t) =>
    t.rows.length * t.columns.length > best.rows.length * best.columns.length ? t : best,
  );
}

function stringifyCell(value: string | number | boolean | null): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  return String(value);
}

export const xlsxDataReader: DataSourceReader = {
  extensions: ['xlsx'],
  async read(data, opts) {
    const tables = await xlsxToTables(data, {
      ...(opts.sheet !== undefined ? { sheet: opts.sheet } : {}),
    });
    if (opts.sheet !== undefined && tables.length === 0) {
      throw new Error(`worksheet "${opts.sheet}" not found or holds no tabular data`);
    }
    const table = pickTable(tables, opts.anchor);
    if (!table) {
      throw new Error('no tabular data found in workbook');
    }

    // `hasHeader` is region inference; an explicit `headerRow=false` param is
    // the author overriding it — the inferred header row is really data, and
    // columns fall back to sheet letters.
    const ref = parseCellRef(table.anchor);
    const demoteHeader = opts.headerRow === false && table.hasHeader;
    const headers = demoteHeader
      ? table.columns.map((_, i) => columnLetter((ref?.col ?? 0) + i))
      : table.columns.map((c) => c.name);
    const rawBody = demoteHeader
      ? [table.columns.map((c) => c.name), ...table.rows.map((row) => row.map(stringifyCell))]
      : table.rows.map((row) => row.map(stringifyCell));
    const viewed = applyViewParams(headers, rawBody, opts);
    const { body, unfilteredTotalRows, viewIssues } = viewed;

    return {
      headers: viewed.headers,
      rows: body.slice(0, opts.maxRows),
      totalRows: body.length,
      totalCols: viewed.headers.length,
      ...(unfilteredTotalRows !== undefined ? { unfilteredTotalRows } : {}),
      ...(viewIssues ? { viewIssues } : {}),
    };
  },
};

// ── Parquet ──────────────────────────────────────────────────────────

/**
 * The slice of hyparquet's API this reader touches, typed structurally so the
 * module name never appears in published declarations (the optional-peer
 * contract `harperOptionalPeer.test.ts` enforces for harper.js).
 */
interface HyparquetModule {
  parquetMetadata(buffer: ArrayBuffer): { num_rows: number | bigint };
  parquetSchema(metadata: unknown): { children: { element: { name: string } }[] };
  parquetRead(options: {
    file: ArrayBuffer;
    metadata?: unknown;
    rowStart?: number;
    rowEnd?: number;
    onComplete?: (rows: unknown[][]) => void;
  }): Promise<void>;
}

export const parquetDataReader: DataSourceReader = {
  extensions: ['parquet'],
  async read(data, opts) {
    // hyparquet is an OPTIONAL PEER reached only through this dynamic import
    // (the harper.js / ffmpegWasm semantics): consumers that never reference
    // a .parquet file ship zero bytes of it, and a build without the package
    // degrades to a clear per-block diagnostic instead of an install failure.
    let hyparquet: HyparquetModule;
    try {
      hyparquet = (await import('hyparquet')) as unknown as HyparquetModule;
    } catch {
      throw new Error('parquet support is not installed (missing optional dependency "hyparquet")');
    }

    const buffer =
      data instanceof ArrayBuffer ? data : (new Uint8Array(data).slice().buffer as ArrayBuffer);
    const metadata = hyparquet.parquetMetadata(buffer);
    const totalRows = Number(metadata.num_rows);
    const columnNames = hyparquet.parquetSchema(metadata).children.map((c) => c.element.name);

    // With view state or a summary active the whole file must be read
    // (sorting or grouping a window would see only the window); otherwise
    // read just the preview rows.
    const hasView = hasTableQuery(queryOf(opts));
    // A small file can declare very many rows, so the whole-file read has the
    // same limits as a CSV file; a preview reads only `maxRows` of them.
    const { maxRows, maxCells } = SIDECAR_CSV_LIMITS;
    if (hasView && totalRows > maxRows)
      throw new RangeError(`Parquet file exceeds the ${maxRows}-row safety limit`);
    if (hasView && totalRows * columnNames.length > maxCells)
      throw new RangeError(`Parquet file exceeds the ${maxCells}-cell safety limit`);
    const rows: string[][] = [];
    await hyparquet.parquetRead({
      file: buffer,
      metadata,
      rowStart: 0,
      rowEnd: hasView ? totalRows : Math.min(opts.maxRows, totalRows),
      onComplete(read) {
        for (const row of read) {
          rows.push(row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))));
        }
      },
    });

    const viewed = applyViewParams(columnNames, rows, opts);
    const { body, unfilteredTotalRows, viewIssues } = viewed;

    return {
      headers: viewed.headers,
      rows: body.slice(0, opts.maxRows),
      totalRows: hasView ? body.length : totalRows,
      totalCols: viewed.headers.length,
      ...(unfilteredTotalRows !== undefined ? { unfilteredTotalRows } : {}),
      ...(viewIssues ? { viewIssues } : {}),
    };
  },
};

/** The full reader set for `resolveDataReferences({ readers })`. */
export function defaultDataReaders(): DataSourceReader[] {
  return [
    { ...csvDataReader, extensions: ['csv'] },
    tsvDataReader,
    xlsxDataReader,
    parquetDataReader,
  ];
}
