/**
 * Kernel protocol + the two guards that keep the toString() shipping trick
 * honest: the isolation guard (the kernel must close over NOTHING from
 * module scope — evaluated from source in a bare Function scope) and the
 * minify guard (tsup must never minify this package).
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FilterOp, TableViewState } from '@bendyline/squisq/table';
import {
  buildKernelSource,
  tableKernel,
  type KernelColumnPayload,
  type KernelResponse,
  type KernelScope,
} from '../store/kernel';
import { buildColumnarTable } from '../store/columns';
import { TableStoreClient } from '../store/client';

function drive(kernelFactory: (scope: KernelScope) => void) {
  const responses: KernelResponse[] = [];
  const scope: KernelScope = {
    onmessage: null,
    postMessage: (message) => responses.push(message),
  };
  kernelFactory(scope);
  return {
    responses,
    send(message: Parameters<NonNullable<KernelScope['onmessage']>>[0]['data']): KernelResponse {
      scope.onmessage?.({ data: message });
      return responses[responses.length - 1]!;
    },
  };
}

function initPayload() {
  const columnar = buildColumnarTable({
    headers: ['Region', 'Revenue'],
    cells: [
      ['West', 100],
      ['East', 2000],
      ['West', null],
      ['North', 30],
    ],
  });
  return columnar.columns.map((column): KernelColumnPayload => {
    if (column.kind === 'number' || column.kind === 'boolean') {
      return { name: column.name, kind: column.kind, data: column.data, valid: column.valid };
    }
    return { name: column.name, kind: column.kind, data: column.codes, dict: column.dict };
  });
}

describe('tableKernel protocol', () => {
  it('init → setView → rows returns sorted, windowed typed values', () => {
    const host = drive(tableKernel);
    host.send({ type: 'init', seq: 1, columns: initPayload(), rowCount: 4 });

    const viewResult = host.send({
      type: 'setView',
      seq: 2,
      sort: [{ col: 1, dir: 'asc' }],
      filter: [],
    });
    expect(viewResult).toMatchObject({ type: 'viewResult', viewRowCount: 4 });

    const rows = host.send({ type: 'rows', seq: 3, start: 0, count: 10 });
    expect(rows.type).toBe('rowsResult');
    if (rows.type === 'rowsResult') {
      // Numeric asc with the blank LAST; values come back typed.
      expect(rows.cells.map((row) => row[1])).toEqual([30, 100, 2000, null]);
      expect(rows.rowIds).toEqual([3, 0, 1, 2]);
    }
  });

  it('filters with numeric compare and reports view count', () => {
    const host = drive(tableKernel);
    host.send({ type: 'init', seq: 1, columns: initPayload(), rowCount: 4 });
    const viewResult = host.send({
      type: 'setView',
      seq: 2,
      sort: [],
      filter: [{ col: 1, op: '>=', value: '100' }],
    });
    expect(viewResult).toMatchObject({ viewRowCount: 2 });
  });

  it('edits mutate in place, never re-permute, and flag staleView', () => {
    const host = drive(tableKernel);
    host.send({ type: 'init', seq: 1, columns: initPayload(), rowCount: 4 });
    host.send({ type: 'setView', seq: 2, sort: [{ col: 1, dir: 'asc' }], filter: [] });

    const edit = host.send({
      type: 'applyEdits',
      seq: 3,
      edits: [{ rowId: 3, col: 1, value: 999999 }],
    });
    expect(edit).toMatchObject({ type: 'editResult', staleView: true });

    // Order unchanged (row 3 still first) but the value is updated.
    const rows = host.send({ type: 'rows', seq: 4, start: 0, count: 1 });
    expect(rows).toMatchObject({ type: 'rowsResult', rowIds: [3], cells: [['North', 999999]] });

    const calm = host.send({
      type: 'applyEdits',
      seq: 5,
      edits: [{ rowId: 0, col: 0, value: 'Northwest' }],
    });
    expect(calm).toMatchObject({ staleView: false }); // col 0 not in the sort
  });

  it('keeps an error or a text that a formula gives in a number or boolean column', async () => {
    const client = new TableStoreClient(
      {
        headers: ['Ratio', 'Ok'],
        cells: [
          [1, true],
          [2, true],
          [3, false],
          [null, null],
        ],
      },
      { forceLocal: true },
    );
    await client.applyEdits([
      { rowId: 1, col: 0, value: '#DIV/0!' },
      { rowId: 1, col: 1, value: '#N/A' },
    ]);
    const rowIds = async (view: TableViewState) => {
      await client.setView(view);
      return (await client.rows(0, 10)).rowIds;
    };
    const filter = (column: string, op: FilterOp, value: string) => ({
      sort: [],
      filter: [{ column, op, value }],
    });

    expect(await rowIds({ sort: [{ column: 'Ratio', dir: 'desc' }], filter: [] })).toEqual([
      2, 0, 1, 3,
    ]);
    expect((await client.rows(2, 1)).cells).toEqual([['#DIV/0!', '#N/A']]);
    expect(await rowIds({ sort: [{ column: 'Ok', dir: 'asc' }], filter: [] })).toEqual([
      2, 0, 1, 3,
    ]);
    expect(await rowIds(filter('Ratio', '=', ''))).toEqual([3]);
    expect(await rowIds(filter('Ratio', '=', '0'))).toEqual([]);
    expect(await rowIds(filter('Ratio', '<', '3'))).toEqual([0]);
    expect(await rowIds(filter('Ratio', '=', '#DIV/0!'))).toEqual([1]);
    expect(await client.distinct(0, 10)).toEqual({
      values: ['1', '3', '#DIV/0!'],
      totalDistinct: 3,
      hasBlank: true,
    });
    expect((await client.distinct(1, 10)).values).toEqual(['false', 'true', '#N/A']);

    await client.applyEdits([{ rowId: 1, col: 0, value: 8 }]);
    expect(await rowIds(filter('Ratio', '>', '3'))).toEqual([1]);
    client.dispose();
  });

  it('dictionary edits with NEW values re-rank correctly on next setView', () => {
    const host = drive(tableKernel);
    host.send({ type: 'init', seq: 1, columns: initPayload(), rowCount: 4 });
    // The first sort caches the ranks that the edit makes stale.
    host.send({ type: 'setView', seq: 2, sort: [{ col: 0, dir: 'asc' }], filter: [] });
    host.send({
      type: 'applyEdits',
      seq: 3,
      edits: [{ rowId: 3, col: 0, value: 'Aardvark' }],
    });
    host.send({ type: 'setView', seq: 4, sort: [{ col: 0, dir: 'asc' }], filter: [] });
    const rows = host.send({ type: 'rows', seq: 5, start: 0, count: 1 });
    expect(rows).toMatchObject({ type: 'rowsResult', rowIds: [3], cells: [['Aardvark', 30]] });
  });
});

describe('toString() shipping guards', () => {
  it('distinct sweeps the full source: dict order, blanks, orphaned entries', () => {
    const host = drive(tableKernel);
    host.send({ type: 'init', seq: 1, columns: initPayload(), rowCount: 4 });

    // Region (string dict): 'West','East','North' — sorted by collator.
    let res = host.send({ type: 'distinct', seq: 2, col: 0, limit: 100 });
    expect(res).toMatchObject({
      type: 'distinctResult',
      values: ['East', 'North', 'West'],
      totalDistinct: 3,
      hasBlank: false,
    });

    // Revenue (number): sorted numerically; the null cell reports hasBlank.
    res = host.send({ type: 'distinct', seq: 3, col: 1, limit: 100 });
    expect(res).toMatchObject({
      values: ['30', '100', '2000'],
      totalDistinct: 3,
      hasBlank: true,
    });

    // Edit the only 'North' away: the orphaned dictionary entry must not
    // appear (distinct reflects CELLS, not the dictionary), and the new
    // value joins the list.
    host.send({ type: 'applyEdits', seq: 4, edits: [{ rowId: 3, col: 0, value: 'South' }] });
    res = host.send({ type: 'distinct', seq: 5, col: 0, limit: 100 });
    expect(res).toMatchObject({ values: ['East', 'South', 'West'], totalDistinct: 3 });

    // The limit caps values but totalDistinct stays honest.
    res = host.send({ type: 'distinct', seq: 6, col: 0, limit: 2 });
    expect(res).toMatchObject({ values: ['East', 'South'], totalDistinct: 3 });
  });

  it('isolation: the kernel source runs in a bare scope with no module closure', () => {
    // Evaluate the SOURCE, not the reference. A closure over module scope
    // throws only when its line runs, so send every kind of request.
    const run = new Function('self', buildKernelSource());
    const host = drive((scope) => run(scope));
    host.send({ type: 'init', seq: 1, columns: initPayload(), rowCount: 4 });
    host.send({
      type: 'setView',
      seq: 2,
      sort: [{ col: 0, dir: 'asc' }],
      filter: [
        { col: 1, op: '>=', value: '30' },
        { col: 0, op: '~', value: 'st' },
      ],
    });
    host.send({ type: 'rows', seq: 3, start: 0, count: 10 });
    host.send({ type: 'applyEdits', seq: 4, edits: [{ rowId: 3, col: 0, value: 'South' }] });
    host.send({ type: 'distinct', seq: 5, col: 0, limit: 10 });
    expect(host.responses).toMatchObject([
      { type: 'ready' },
      { type: 'viewResult', viewRowCount: 2 },
      { type: 'rowsResult', rowIds: [1, 0] },
      { type: 'editResult' },
      { type: 'distinctResult', values: ['East', 'South', 'West'] },
    ]);
  });

  it('tsup never minifies this package', () => {
    const config = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../../tsup.config.ts'),
      'utf8',
    );
    expect(config).not.toMatch(/minify:\s*true/);
  });
});

describe('TableStoreClient (local host end-to-end)', () => {
  it('describe/setView/rows/applyEdits round-trip through the provider contract', async () => {
    const client = new TableStoreClient(
      {
        headers: ['Region', 'Revenue'],
        cells: [
          ['West', 100],
          ['East', 2000],
          ['North', 30],
        ],
      },
      { forceLocal: true },
    );

    const schema = await client.describe();
    expect(schema.columns).toEqual([
      { name: 'Region', kind: 'string' },
      { name: 'Revenue', kind: 'number' },
    ]);
    expect(schema.rowCount).toBe(3);

    const viewResult = await client.setView({
      sort: [{ column: 'Revenue', dir: 'desc' }],
      filter: [{ column: 'Region', op: '!=', value: 'North' }],
    });
    expect(viewResult.viewRowCount).toBe(2);
    expect(viewResult.issues).toEqual([]);

    const page = await client.rows(0, 10);
    expect(page.cells.map((row) => row[1])).toEqual([2000, 100]);

    const edited = await client.applyEdits([{ rowId: 1, col: 1, value: 5 }]);
    expect(edited.staleView).toBe(true);
    client.dispose();
  });

  it('distinct rides the provider contract through the local host', async () => {
    const client = new TableStoreClient(
      {
        headers: ['Region', 'Qty'],
        cells: [
          ['West', 1],
          ['East', 2],
          ['West', null],
        ],
      },
      { forceLocal: true },
    );
    const region = await client.distinct(0, 100);
    expect(region).toEqual({ values: ['East', 'West'], totalDistinct: 2, hasBlank: false });
    const qty = await client.distinct(1, 1);
    expect(qty).toEqual({ values: ['1'], totalDistinct: 2, hasBlank: true });
    client.dispose();
  });

  it('reports unknown view columns as issues without failing', async () => {
    const client = new TableStoreClient({ headers: ['A'], cells: [['x']] }, { forceLocal: true });
    const result = await client.setView({
      sort: [{ column: 'Nope', dir: 'asc' }],
      filter: [],
    });
    expect(result.issues.map((issue) => issue.code)).toEqual(['data-view-unknown-column']);
    expect(result.viewRowCount).toBe(1);
    client.dispose();
  });
});
