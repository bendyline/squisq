/**
 * Parity contract: the worker kernel and core's `applyTableViewState`
 * reference implementation must order and filter identically. The kernel
 * copies the typing/collation rules by necessity (zero-import constraint);
 * this suite is what keeps the copies honest.
 *
 * Fixtures run through BOTH paths as STRING matrices (the reference works
 * on strings; the client ingests the same strings so column typing follows
 * the shared inference rule on both sides).
 */

import { describe, expect, it } from 'vitest';
import { applyTableViewState, parseTableViewState } from '@bendyline/squisq/table';
import { TableStoreClient } from '../store/client';

const HEADERS = ['Region', 'Revenue', 'Tag', 'Code'];
const ROWS: string[][] = [
  ['West', '100', 'v2', '007'],
  ['East', '2000', 'v10', '12'],
  ['West', '', 'v1', '9'],
  ['North', '30', 'v10', ''],
  ['South', '-5.5', 'V2', '007'],
  ['East', '100', '', '0'],
];

const CASES: { sort?: string; filter?: string }[] = [
  { sort: 'Revenue' },
  { sort: 'Revenue:desc' },
  { sort: 'Tag' },
  { sort: 'Code' }, // leading-zero column stays text
  { sort: 'Region,Revenue:desc' },
  { filter: 'Region=West' },
  { filter: 'Revenue>=100' },
  { filter: 'Revenue<100' },
  { filter: 'Tag~v1' },
  { filter: 'Tag!~v1' },
  { filter: 'Revenue=' },
  { sort: 'Revenue:desc', filter: 'Region!=North' },
  { sort: 'Tag,Region', filter: 'Revenue!=' },
  // Operator extensions: anchors + the case-sensitivity modifier.
  { filter: 'Region^~w' },
  { filter: 'Region^~*W' },
  { filter: 'Region$~st' },
  { filter: 'Region$~*ST' },
  { filter: 'Region=west' },
  { filter: 'Region=*west' },
  { filter: 'Tag~*V' },
  { filter: 'Tag!~*V' },
  { sort: 'Revenue:desc', filter: 'Region^~s;Revenue>50' },
];

/** One-off tables: the values the main fixture cannot hold side by side. */
const TABLES: {
  title: string;
  headers: string[];
  rows: string[][];
  sort?: string;
  filter?: string;
}[] = [
  {
    title: 'a blank made of spaces leaves its column numeric (sort)',
    headers: ['N'],
    rows: [['-5'], [' '], ['3'], ['-10']],
    sort: 'N',
  },
  {
    title: 'a blank made of spaces leaves its column numeric (filter)',
    headers: ['N'],
    rows: [['-5'], [' '], ['3'], ['-10']],
    filter: 'N>-6',
  },
  {
    title: 'descending keeps the source order of values that collate equal',
    headers: ['Code'],
    rows: [['007'], ['7'], ['x']],
    sort: 'Code:desc',
  },
  {
    title: 'values that collate equal fall through to the next sort term',
    headers: ['Tag', 'B'],
    rows: [
      ['v1', '2'],
      ['v01', '1'],
    ],
    sort: 'Tag,B',
  },
  {
    title: 'padding around a text does not sort',
    headers: ['R'],
    rows: [['East'], [' West'], ['Alpha']],
    sort: 'R',
  },
  ...['Price~.50', 'Price$~00', 'Price^~1e', 'Price!~0', 'Price=10.50', 'Price=1000'].map(
    (filter) => ({
      title: `a number is matched as it is written: ${filter}`,
      headers: ['Price'],
      rows: [['10.50'], ['3.00'], ['1e3'], [' 7 '], ['']],
      filter,
    }),
  ),
];

async function kernelOrder(
  headers: string[],
  rows: string[][],
  sort?: string,
  filter?: string,
): Promise<number[]> {
  const client = new TableStoreClient(
    { headers, cells: rows.map((row) => [...row]) },
    { forceLocal: true },
  );
  const { view } = parseTableViewState(sort, filter, headers);
  await client.setView(view);
  const page = await client.rows(0, rows.length);
  client.dispose();
  return page.rowIds;
}

describe('kernel vs applyTableViewState parity', () => {
  for (const testCase of CASES) {
    it(`agrees on sort=${testCase.sort ?? '∅'} filter=${testCase.filter ?? '∅'}`, async () => {
      const { view } = parseTableViewState(testCase.sort, testCase.filter, HEADERS);
      const reference = applyTableViewState(HEADERS, ROWS, view);
      const kernel = await kernelOrder(HEADERS, ROWS, testCase.sort, testCase.filter);
      expect(kernel).toEqual(reference.rowIds);
    });
  }

  it.each(TABLES)('$title', async ({ headers, rows, sort, filter }) => {
    const { view } = parseTableViewState(sort, filter, headers);
    const reference = applyTableViewState(headers, rows, view);
    expect(await kernelOrder(headers, rows, sort, filter)).toEqual(reference.rowIds);
  });
});
