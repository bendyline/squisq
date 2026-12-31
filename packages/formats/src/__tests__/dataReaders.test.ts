/**
 * Sidecar data readers (`@bendyline/squisq-formats/data`) — the format
 * implementations behind core's `resolveDataReferences` seam.
 *
 * The XLSX cases go through a real workbook built by `markdownDocToXlsx`, so
 * anchor addressing is tested against the same bytes the exporter produces.
 * Parquet reads go through the checked-in `fixtures/data-sample.parquet`,
 * generated (reproducibly) by `scripts/generate-parquet-fixture.mjs` with
 * hyparquet-writer.
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ByteWriter, ParquetWriter, schemaFromColumnData } from 'hyparquet-writer';
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import {
  csvDataReader,
  xlsxDataReader,
  parquetDataReader,
  defaultDataReaders,
} from '../data/readers';
import { markdownDocToXlsx } from '../xlsx/export';

const enc = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;

function fixtureBytes(): ArrayBuffer {
  const path = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'data-sample.parquet');
  const buf = readFileSync(path);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe('csvDataReader', () => {
  it('reads a bounded window with header and totals', async () => {
    const lines = ['Region,Revenue'];
    for (let i = 0; i < 120; i++) lines.push(`R${i},${i * 10}`);
    const table = await csvDataReader.read(enc(lines.join('\n')), { maxRows: 50 });

    expect(table.headers).toEqual(['Region', 'Revenue']);
    expect(table.rows.length).toBe(50);
    expect(table.rows[0]).toEqual(['R0', '0']);
    expect(table.totalRows).toBe(120);
    expect(table.totalCols).toBe(2);
  });

  it('treats headerRow=false as all-data with lettered columns', async () => {
    const table = await csvDataReader.read(enc('a,b\nc,d\n'), { maxRows: 10, headerRow: false });

    expect(table.headers).toEqual(['A', 'B']);
    expect(table.rows).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(table.totalRows).toBe(2);
  });

  it('sniffs tab delimiters for .tsv content', async () => {
    const table = await csvDataReader.read(enc('Name\tQty\nWidget\t3\n'), { maxRows: 10 });

    expect(table.headers).toEqual(['Name', 'Qty']);
    expect(table.rows).toEqual([['Widget', '3']]);
  });

  it('splits a .tsv on tabs when its header holds a comma', async () => {
    const reader = defaultDataReaders().find((r) => r.extensions.includes('tsv'))!;
    const table = await reader.read(enc('City, State\tPop\nAustin, TX\t1\n'), { maxRows: 10 });

    expect(table.headers).toEqual(['City, State', 'Pop']);
    expect(table.rows).toEqual([['Austin, TX', '1']]);
  });

  it('pads ragged rows to the widest width', async () => {
    const table = await csvDataReader.read(enc('A,B,C\n1\n2,3\n'), { maxRows: 10 });

    expect(table.rows).toEqual([
      ['1', '', ''],
      ['2', '3', ''],
    ]);
    expect(table.totalCols).toBe(3);
  });
});

describe('xlsxDataReader', () => {
  const fixtureMarkdown = [
    '# Sales',
    '',
    '## Q3 Revenue {[dataTable sheet=Sales anchor=B4]}',
    '',
    '| Region | Revenue |',
    '| ------ | ------- |',
    '| North  | 1200    |',
    '| South  | 900     |',
    '',
    '## Side table {[dataTable sheet=Sales anchor=F4]}',
    '',
    '| Item   | Qty |',
    '| ------ | --- |',
    '| Widget | 3   |',
    '',
  ].join('\n');

  async function fixture(): Promise<ArrayBuffer> {
    return markdownDocToXlsx(parseMarkdown(fixtureMarkdown));
  }

  it('addresses a region by sheet + exact anchor', async () => {
    const table = await xlsxDataReader.read(await fixture(), {
      sheet: 'Sales',
      anchor: 'B4',
      maxRows: 50,
    });

    expect(table.headers).toEqual(['Region', 'Revenue']);
    expect(table.rows).toEqual([
      ['North', '1200'],
      ['South', '900'],
    ]);
    expect(table.totalRows).toBe(2);
    expect(table.totalCols).toBe(2);
  });

  it('addresses the second region on the same sheet', async () => {
    const table = await xlsxDataReader.read(await fixture(), {
      sheet: 'Sales',
      anchor: 'F4',
      maxRows: 50,
    });

    expect(table.headers).toEqual(['Item', 'Qty']);
    expect(table.rows).toEqual([['Widget', '3']]);
  });

  it('falls back to the region containing a drifted anchor', async () => {
    const table = await xlsxDataReader.read(await fixture(), {
      sheet: 'Sales',
      anchor: 'C5',
      maxRows: 50,
    });

    expect(table.headers).toEqual(['Region', 'Revenue']);
  });

  it('falls back to the largest region when no anchor is given', async () => {
    const table = await xlsxDataReader.read(await fixture(), { sheet: 'Sales', maxRows: 50 });

    expect(table.headers).toEqual(['Region', 'Revenue']);
  });

  it('throws a worksheet-naming error for a missing sheet', async () => {
    await expect(
      xlsxDataReader.read(await fixture(), { sheet: 'Nope', maxRows: 50 }),
    ).rejects.toThrow(/worksheet/i);
  });

  it('demotes an inferred header when headerRow=false', async () => {
    const table = await xlsxDataReader.read(await fixture(), {
      sheet: 'Sales',
      anchor: 'B4',
      headerRow: false,
      maxRows: 50,
    });

    expect(table.headers).toEqual(['B', 'C']);
    expect(table.rows[0]).toEqual(['Region', 'Revenue']);
    expect(table.rows[1]).toEqual(['North', '1200']);
    expect(table.totalRows).toBe(3);
  });

  it('bounds the preview window', async () => {
    const table = await xlsxDataReader.read(await fixture(), {
      sheet: 'Sales',
      anchor: 'B4',
      maxRows: 1,
    });

    expect(table.rows).toEqual([['North', '1200']]);
    expect(table.totalRows).toBe(2);
  });
});

describe('view-state application (sort/filter before windowing)', () => {
  it('sorts the FULL body before the window — not just the preview', async () => {
    // 120 rows with descending values; ascending sort must surface the LAST
    // source rows first, which a window-then-sort would never show.
    const lines = ['Id,Amount'];
    for (let i = 0; i < 120; i++) lines.push(`T${i},${1000 - i}`);
    const table = await csvDataReader.read(enc(lines.join('\n')), {
      maxRows: 3,
      sort: 'Amount',
    });

    expect(table.rows.map((r) => r[1])).toEqual(['881', '882', '883']);
    expect(table.totalRows).toBe(120);
    expect(table.unfilteredTotalRows).toBeUndefined();
    expect(table.viewIssues).toBeUndefined();
  });

  it('filters before windowing and reports both counts', async () => {
    const lines = ['Region,Amount'];
    for (let i = 0; i < 50; i++) lines.push(`${i % 2 ? 'West' : 'East'},${i}`);
    const table = await csvDataReader.read(enc(lines.join('\n')), {
      maxRows: 10,
      filter: 'Region=West',
    });

    expect(table.rows.every((r) => r[0] === 'West')).toBe(true);
    expect(table.totalRows).toBe(25);
    expect(table.unfilteredTotalRows).toBe(50);
  });

  it('reads a large CSV past the inline parser caps (sidecar tier limits)', async () => {
    // 30k rows × 5 cols = 150k cells — over both conservative parseCsv
    // defaults. The sidecar readers window AFTER a full-body read, so they
    // must carry SIDECAR_CSV_LIMITS or big files dead-end at the cap.
    const lines = ['A,B,C,D,E'];
    for (let i = 0; i < 30_000; i++) lines.push(`r${i},${30_000 - i},2,3,4`);
    const table = await csvDataReader.read(enc(lines.join('\n') + '\n'), {
      maxRows: 3,
      sort: 'B',
    });
    expect(table.totalRows).toBe(30_000);
    expect(table.rows).toHaveLength(3);
    expect(table.rows[0]![1]).toBe('1'); // full-body sort surfaced the tail
  });

  it('applies the extended text ops through the reader path', async () => {
    const csv = enc('Name,Amount\nNorth,1\nNorthwest,2\nSouth,3\nnorthern,4\n');

    const starts = await csvDataReader.read(csv, { maxRows: 10, filter: 'Name^~No' });
    expect(starts.rows.map((r) => r[0])).toEqual(['North', 'Northwest', 'northern']);

    const ends = await csvDataReader.read(csv, { maxRows: 10, filter: 'Name$~west' });
    expect(ends.rows.map((r) => r[0])).toEqual(['Northwest']);

    // `*` makes starts-with case-sensitive, so 'northern' drops out.
    const cs = await csvDataReader.read(csv, { maxRows: 10, filter: 'Name^~*No' });
    expect(cs.rows.map((r) => r[0])).toEqual(['North', 'Northwest']);

    const notContains = await csvDataReader.read(csv, { maxRows: 10, filter: 'Name!~north' });
    expect(notContains.rows.map((r) => r[0])).toEqual(['South']);
  });

  it('combines multi-term sort with an AND filter', async () => {
    const csv = enc(
      'Region,Rep,Amount\nWest,Ann,5\nWest,Bo,9\nEast,Cy,9\nWest,Ann,1\nEast,Dee,2\n',
    );
    const table = await csvDataReader.read(csv, {
      maxRows: 10,
      sort: 'Amount:desc,Rep',
      filter: 'Region=West;Amount>1',
    });
    expect(table.rows).toEqual([
      ['West', 'Bo', '9'],
      ['West', 'Ann', '5'],
    ]);
    expect(table.totalRows).toBe(2);
    expect(table.unfilteredTotalRows).toBe(5);
  });

  it('surfaces view issues instead of throwing', async () => {
    const table = await csvDataReader.read(enc('A,B\n1,2\n'), {
      maxRows: 10,
      sort: 'Nope:desc',
    });

    expect(table.viewIssues?.map((i) => i.code)).toEqual(['data-view-unknown-column']);
    expect(table.rows).toEqual([['1', '2']]);
  });

  it('applies view state to XLSX regions', async () => {
    const markdown = [
      '## Data {[dataTable sheet=Data anchor=A1]}',
      '',
      '| Region | Revenue |',
      '| ------ | ------- |',
      '| West   | 100     |',
      '| East   | 900     |',
      '| West   | 500     |',
      '',
    ].join('\n');
    const bytes = await markdownDocToXlsx(parseMarkdown(markdown));

    const table = await xlsxDataReader.read(bytes, {
      sheet: 'Data',
      anchor: 'A1',
      maxRows: 10,
      sort: 'Revenue:desc',
      filter: 'Region=West',
    });

    expect(table.rows).toEqual([
      ['West', '500'],
      ['West', '100'],
    ]);
    expect(table.unfilteredTotalRows).toBe(3);
  });

  it('applies view state to parquet (full read when view active)', async () => {
    const table = await parquetDataReader.read(fixtureBytes(), {
      maxRows: 2,
      sort: 'revenue:desc',
    });

    expect(table.rows.map((r) => r[0])).toEqual(['East', 'North']);
    expect(table.totalRows).toBe(6);
  });

  it('summarizes the FULL body before the window', async () => {
    const lines = ['Date,Region,Revenue'];
    for (let i = 0; i < 300; i++) {
      const month = String((i % 3) + 1).padStart(2, '0');
      lines.push(`2026-${month}-10,${i % 2 === 0 ? 'North' : 'South'},${String(i)}`);
    }
    const byRegion = await csvDataReader.read(enc(lines.join('\n')), {
      maxRows: 50,
      sort: 'Revenue:desc',
      summarize: { groupBy: 'Region', valueColumns: 'Revenue' },
    });
    expect(byRegion.headers).toEqual(['Region', 'Revenue']);
    // Odd rows (South) sum to 22,500; even rows (North) to 22,350.
    expect(byRegion.rows).toEqual([
      ['South', '22500'],
      ['North', '22350'],
    ]);
    expect(byRegion.totalRows).toBe(2);
    expect(byRegion.totalCols).toBe(2);

    const byMonth = await csvDataReader.read(enc(lines.join('\n')), {
      maxRows: 50,
      summarize: { groupBy: 'Date', bucket: 'month', aggregate: 'count' },
    });
    expect(byMonth.rows).toEqual([
      ['Jan 2026', '100'],
      ['Feb 2026', '100'],
      ['Mar 2026', '100'],
    ]);
  });

  it('summarizes parquet from a full read', async () => {
    const summarize = { aggregate: 'count', groupBy: 'active' } as const;
    const table = await parquetDataReader.read(fixtureBytes(), { maxRows: 5, summarize });
    expect(table.headers).toEqual(['active', 'Count']);
    // Every row was read: the counts add up to the file's six rows.
    expect(table.rows).toEqual([
      ['true', '3'],
      ['false', '2'],
      ['(blank)', '1'],
    ]);
    const window = await parquetDataReader.read(fixtureBytes(), { maxRows: 1, summarize });
    expect(window.rows).toHaveLength(1);
    expect(window.totalRows).toBe(3);
  });

  it('embeds the summary a chart shows when materializing for export', async () => {
    const { materializeDataReferences } = await import('../data/materialize');
    const { MemoryContentContainer } = await import('@bendyline/squisq/storage');
    const container = new MemoryContentContainer();
    await container.writeFile(
      'r_files/data/orders.csv',
      enc('Region,Units\nNorth,3\nSouth,1\nNorth,2\n'),
    );
    const doc = parseMarkdown(
      '## Units {[barChart src=r_files/data/orders.csv groupBy=Region]}\n\n[orders.csv](r_files/data/orders.csv)\n',
    );
    const out = await materializeDataReferences(doc, container);
    const table = out.children.find((node) => node.type === 'table');
    expect(table).toBeDefined();
    const cells = (
      table as { children: { children: { children: { value?: string }[] }[] }[] }
    ).children.map((row) => row.children.map((cell) => cell.children[0]?.value ?? ''));
    expect(cells).toEqual([
      ['Region', 'Units'],
      ['North', '5'],
      ['South', '1'],
    ]);
  });
});

describe('parquetDataReader', () => {
  it('reads headers, typed values, and totals from a real file', async () => {
    const table = await parquetDataReader.read(fixtureBytes(), { maxRows: 50 });

    expect(table.headers).toEqual(['region', 'revenue', 'units', 'active']);
    expect(table.totalRows).toBe(6);
    expect(table.totalCols).toBe(4);
    expect(table.rows[0]).toEqual(['North', '1200.5', '12', 'true']);
    // A null cell stringifies to the empty string, like every other reader.
    expect(table.rows[4]).toEqual(['Central', '1010', '10', '']);
  });

  it('bounds the preview window while totalRows reports the full count', async () => {
    const table = await parquetDataReader.read(fixtureBytes(), { maxRows: 2 });

    expect(table.rows).toHaveLength(2);
    expect(table.totalRows).toBe(6);
  });

  it('refuses to read a file whole when it declares too many rows or cells', async () => {
    // Three real rows, and a footer that declares more, as a crafted file can.
    // Writing that many values for real takes too long here.
    const declaring = (rows: number, columns: number) => {
      const columnData = Array.from({ length: columns }, (_, i) => ({
        name: `c${i}`,
        data: [7, 7, 7],
        type: 'INT32' as const,
      }));
      const writer = new ByteWriter();
      const file = new ParquetWriter({ writer, schema: schemaFromColumnData({ columnData }) });
      void file.write({ columnData });
      file.num_rows = BigInt(rows);
      void file.finish();
      return writer.getBuffer();
    };
    const sort = 'c0:asc';
    const long = declaring(2_000_001, 1);
    expect(long.byteLength).toBeLessThan(100_000);
    await expect(parquetDataReader.read(long, { maxRows: 5, sort })).rejects.toThrow(
      'Parquet file exceeds the 2000000-row safety limit',
    );
    await expect(
      parquetDataReader.read(declaring(200_001, 100), { maxRows: 5, sort }),
    ).rejects.toThrow('Parquet file exceeds the 20000000-cell safety limit');
    // A preview reads only its own rows, so it still works.
    const preview = await parquetDataReader.read(long, { maxRows: 2 });
    expect(preview).toMatchObject({ rows: [['7'], ['7']], totalRows: 2_000_001 });
  });

  it('rejects non-parquet bytes with a parse error', async () => {
    await expect(
      parquetDataReader.read(enc('not parquet at all'), { maxRows: 10 }),
    ).rejects.toThrow(/parquet file invalid/);
  });
});

describe('defaultDataReaders', () => {
  it('covers every planned extension exactly once', () => {
    const extensions = defaultDataReaders().flatMap((r) => r.extensions);
    expect([...extensions].sort()).toEqual(['csv', 'parquet', 'tsv', 'xlsx']);
  });
});
