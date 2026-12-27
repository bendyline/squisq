/**
 * ingestSidecarBytes — sidecar bytes → the grid's neutral IngestTable, with
 * the CSV source conventions the save path must reproduce and XLSX sheet
 * region selection.
 */

import { describe, expect, it, vi } from 'vitest';
import { markdownDocToXlsx } from '@bendyline/squisq-formats/xlsx';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { createXlsxFormulaSession } from '../dataCard/formulaSupport';
import { ingestSidecarBytes } from '../dataCard/ingestAdapters';

/** Cells of the first sheet, as [row, column], that the reader reports as part of an array range. */
const arrayCells = vi.hoisted((): [number, number][] => []);
vi.mock('@bendyline/squisq-formats/xlsx', async (original) => {
  const xlsx = await original<typeof import('@bendyline/squisq-formats/xlsx')>();
  return {
    ...xlsx,
    xlsxToCellGrids: async (bytes: ArrayBuffer) => {
      const grids = await xlsx.xlsxToCellGrids(bytes);
      for (const [row, col] of arrayCells) grids.sheets[0]!.cells[row]![col]!.inArrayRange = true;
      return grids;
    },
  };
});

function encode(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

describe('ingestSidecarBytes — csv/tsv', () => {
  it('parses a plain CSV with header into headers + nullable cells', async () => {
    const result = await ingestSidecarBytes(encode('Item,Qty\nwidget,2\n,\n'), 'csv', {});
    expect(result.ingest.headers).toEqual(['Item', 'Qty']);
    expect(result.ingest.cells).toEqual([
      ['widget', '2'],
      [null, null],
    ]);
    expect(result.readOnlyReason).toBeUndefined();
    expect(result.csv).toMatchObject({
      delimiter: ',',
      newline: '\n',
      trailingNewline: true,
      bom: false,
      hasHeader: true,
    });
    // The save baseline keeps the header row and raw strings.
    expect(result.csv!.rows[0]).toEqual(['Item', 'Qty']);
  });

  it('honors headerRow=false with generated column names', async () => {
    const result = await ingestSidecarBytes(encode('1,2\n3,4\n'), 'csv', { headerRow: false });
    expect(result.ingest.headers).toEqual(['Column 1', 'Column 2']);
    expect(result.ingest.cells).toHaveLength(2);
    expect(result.csv!.hasHeader).toBe(false);
  });

  it('sniffs BOM + CRLF and strips the BOM from parsed content', async () => {
    const result = await ingestSidecarBytes(encode('\uFEFFA,B\r\nx,1\r\n'), 'csv', {});
    expect(result.csv).toMatchObject({ bom: true, newline: '\r\n' });
    expect(result.ingest.headers).toEqual(['A', 'B']);
  });

  it('detects tab delimiters in a .csv and always in .tsv', async () => {
    const sniffed = await ingestSidecarBytes(encode('A\tB\nx\t1\n'), 'csv', {});
    expect(sniffed.csv!.delimiter).toBe('\t');
    const tsv = await ingestSidecarBytes(encode('A\tB\nx\t1\n'), 'tsv', {});
    expect(tsv.csv!.delimiter).toBe('\t');
  });

  it('pads ragged rows and names blank headers', async () => {
    const result = await ingestSidecarBytes(encode('A,,C\nx\ny,2,3\n'), 'csv', {});
    expect(result.ingest.headers).toEqual(['A', 'Column 2', 'C']);
    expect(result.ingest.cells[0]).toEqual(['x', null, null]);
  });

  it('ingests a large CSV past the inline parser caps (the sidecar tier limits)', async () => {
    // 30k rows × 5 cols = 150k cells — over BOTH conservative parseCsv
    // defaults (100k cells / 10k rows). Sidecar data exists because it is
    // big; the grid ingest must ride SIDECAR_CSV_LIMITS, not the inline caps.
    const lines = ['A,B,C,D,E'];
    for (let i = 0; i < 30_000; i++) lines.push(`r${i},1,2,3,4`);
    const result = await ingestSidecarBytes(encode(lines.join('\n') + '\n'), 'csv', {});
    expect(result.ingest.headers).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(result.ingest.cells).toHaveLength(30_000);
    expect(result.readOnlyReason).toBeUndefined();
  });
});

describe('ingestSidecarBytes — xlsx', () => {
  async function workbookBytes(): Promise<ArrayBuffer> {
    const markdown = [
      '## Sales',
      '',
      '| Region | Revenue |',
      '| --- | --- |',
      '| West | 100 |',
      '| East | 250 |',
      '',
      '## Costs',
      '',
      '| Line | Amount |',
      '| --- | --- |',
      '| Ops | 40 |',
    ].join('\n');
    return markdownDocToXlsx(parseMarkdown(markdown));
  }

  it('selects the named sheet region and carries the save address map', async () => {
    const bytes = await workbookBytes();
    const result = await ingestSidecarBytes(bytes, 'xlsx', { sheet: 'Costs' });
    expect(result.ingest.headers).toEqual(['Line', 'Amount']);
    expect(result.ingest.cells).toHaveLength(1);
    expect(result.csv).toBeUndefined();
    // Editable via in-place patching: address meta instead of a read-only chip.
    expect(result.readOnlyReason).toBeUndefined();
    expect(result.xlsx).toMatchObject({ sheet: 'Costs', hasHeader: true });
  });

  it('locks the cells of an array formula or a data table, with or without an engine', async () => {
    arrayCells.push([2, 1]);
    try {
      const { xlsx } = await ingestSidecarBytes(await workbookBytes(), 'xlsx', { sheet: 'Sales' });
      expect([...xlsx!.locked]).toEqual(['1:1']);
      const session = (await createXlsxFormulaSession(xlsx!))!;
      expect([session.isCellLocked(0, 1), session.isCellLocked(1, 1)]).toEqual([false, true]);
      session.dispose();
    } finally {
      arrayCells.length = 0;
    }
  });

  it('falls back to the largest region when no sheet/anchor is given', async () => {
    const bytes = await workbookBytes();
    const result = await ingestSidecarBytes(bytes, 'xlsx', {});
    expect(result.ingest.headers).toEqual(['Region', 'Revenue']);
    expect(result.ingest.cells).toHaveLength(2);
    expect(result.xlsx?.sheet).toBe('Sales');
  });
});

describe('ingestSidecarBytes — unsupported', () => {
  it('throws on an unknown extension', async () => {
    await expect(ingestSidecarBytes(encode('x'), 'exe', {})).rejects.toThrow(/unsupported/);
  });
});
