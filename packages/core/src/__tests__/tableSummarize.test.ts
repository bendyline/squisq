import { describe, expect, it } from 'vitest';
import {
  applyTableQuery,
  applyTableViewState,
  parseTableDate,
  parseTableSummarize,
  parseTableViewState,
  summarizeParamsFrom,
  tableQueryKey,
} from '../table';

const ORDERS_HEADERS = ['Date', 'Region', 'Units', 'Revenue'];
const ORDERS: string[][] = [
  ['2026-01-05', 'North', '3', '$1,200'],
  ['2026-01-20', 'South', '1', '$300'],
  ['2026-02-02', 'North', '2', '$800'],
  ['2026-04-11', 'East', '5', '$2,000'],
  ['2026-04-12', 'North', '1', '$400'],
  ['', 'South', '2', '$500'],
];

describe('summarizeParamsFrom', () => {
  it('returns undefined without a summary param', () => {
    expect(summarizeParamsFrom({ sort: 'Revenue', valueColumns: 'Revenue' })).toBeUndefined();
  });

  it('carries valueColumns only alongside a summary', () => {
    expect(summarizeParamsFrom({ groupBy: 'Region', valueColumns: 'Revenue', unit: '$' })).toEqual({
      groupBy: 'Region',
      valueColumns: 'Revenue',
    });
  });
});

describe('parseTableSummarize', () => {
  it('resolves columns by name or index and defaults to sum', () => {
    const { spec, issues } = parseTableSummarize(
      { groupBy: 'region', valueColumns: 'Revenue,2' },
      ORDERS_HEADERS,
    );
    expect(issues).toEqual([]);
    expect(spec).toMatchObject({ groupBy: 1, aggregate: 'sum', valueColumns: [3, 2] });
  });

  it('reports unknown columns and bad values without throwing', () => {
    const { spec, issues } = parseTableSummarize(
      { groupBy: 'Nope', aggregate: 'total', bucket: 'decade', limit: '-2' },
      ORDERS_HEADERS,
    );
    expect(spec).toBeNull();
    expect(issues.map((issue) => issue.code)).toEqual([
      'data-view-unknown-column',
      'data-summarize-invalid',
      'data-summarize-invalid',
      'data-summarize-invalid',
    ]);
  });

  it('keeps other only with a limit and an additive aggregate', () => {
    expect(
      parseTableSummarize({ groupBy: 'Region', other: 'true' }, ORDERS_HEADERS).spec?.other,
    ).toBe(false);
    expect(
      parseTableSummarize(
        { groupBy: 'Region', limit: '2', other: 'true', aggregate: 'mean' },
        ORDERS_HEADERS,
      ).spec?.other,
    ).toBe(false);
    expect(
      parseTableSummarize({ groupBy: 'Region', limit: '2', other: 'true' }, ORDERS_HEADERS).spec
        ?.other,
    ).toBe(true);
  });
});

describe('parseTableDate', () => {
  it.each([
    ['2026-03-14', { year: 2026, month: 2, day: 14 }],
    ['2026-03-14T09:30:00Z', { year: 2026, month: 2, day: 14 }],
    ['2026/3/4', { year: 2026, month: 2, day: 4 }],
    ['2026-03', { year: 2026, month: 2, day: 1 }],
    ['2026', { year: 2026, month: 0, day: 1 }],
    ['Q2 2026', { year: 2026, month: 3, day: 1 }],
    ['2026-Q4', { year: 2026, month: 9, day: 1 }],
    ['Mar 2026', { year: 2026, month: 2, day: 1 }],
    ['September 2026', { year: 2026, month: 8, day: 1 }],
    ['March 14, 2026', { year: 2026, month: 2, day: 14 }],
    ['14 Sept 2026', { year: 2026, month: 8, day: 14 }],
  ])('reads %s', (text, expected) => {
    expect(parseTableDate(text)).toEqual(expected);
  });

  it.each(['3/4/2026', '2026-02-30', 'Mayday 2026', 'soon', '12', ''])('rejects %s', (text) => {
    expect(parseTableDate(text)).toBeNull();
  });
});

describe('applyTableQuery', () => {
  it('is exactly the view state without a summary', () => {
    const query = { sort: 'Units:desc', filter: 'Region=North' };
    const expected = applyTableViewState(
      ORDERS_HEADERS,
      ORDERS,
      parseTableViewState(query.sort, query.filter, ORDERS_HEADERS).view,
    );
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, query);
    expect(applied.rows).toEqual(expected.rows);
    expect(applied.headers).toEqual(ORDERS_HEADERS);
    expect(applied.filtered).toBe(true);
    expect(applied.summarized).toBe(false);
  });

  it('sums formatted numbers by group, in order of first appearance', () => {
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, {
      summarize: { groupBy: 'Region', valueColumns: 'Revenue' },
    });
    expect(applied.headers).toEqual(['Region', 'Revenue']);
    expect(applied.rows).toEqual([
      ['North', '2400'],
      ['South', '800'],
      ['East', '2000'],
    ]);
    expect(applied.summarized).toBe(true);
  });

  it('aggregates every numeric column when none is named', () => {
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, {
      summarize: { groupBy: 'Region', aggregate: 'mean' },
    });
    expect(applied.headers).toEqual(['Region', 'Units', 'Revenue']);
    expect(applied.rows[0]).toEqual(['North', '2', '800']);
  });

  it.each([
    ['min', '-3'],
    ['max', '199999'],
  ])('finds the %s of a group of 200,000 rows', (aggregate, expected) => {
    const rows = Array.from({ length: 200_000 }, (_, i) => ['West', String(i === 7 ? -3 : i)]);
    const result = applyTableQuery(['Region', 'Units'], rows, {
      summarize: { groupBy: 'Region', aggregate },
    });
    expect(result.rows).toEqual([['West', expected]]);
  });

  it('sorts numbers in hexadecimal by value', () => {
    const rows = [['0x10'], ['0x02'], [''], ['0x0A']];
    for (const formattedNumbers of [true, false])
      expect(
        applyTableQuery(['H'], rows, { sort: 'H' }, { formattedNumbers }).rows.map(
          ([cell]) => cell,
        ),
      ).toEqual(['0x02', '0x0A', '0x10', '']);
  });

  it('counts rows per group in a Count column', () => {
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, {
      summarize: { groupBy: 'Region', aggregate: 'count', valueColumns: 'Revenue' },
    });
    expect(applied.headers).toEqual(['Region', 'Count']);
    expect(applied.rows).toEqual([
      ['North', '3'],
      ['South', '2'],
      ['East', '1'],
    ]);
  });

  it('sorts the summary by an output column, then limits it', () => {
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, {
      sort: 'Revenue:desc',
      summarize: { groupBy: 'Region', valueColumns: 'Revenue', limit: '2', other: 'true' },
    });
    expect(applied.rows).toEqual([
      ['North', '2400'],
      ['East', '2000'],
      ['Other', '800'],
    ]);
  });

  it('filters source columns before grouping', () => {
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, {
      filter: 'Units>=2',
      summarize: { groupBy: 'Region', valueColumns: 'Units' },
    });
    // South's first order (1 unit) is filtered out, so East is met first.
    expect(applied.rows).toEqual([
      ['North', '5'],
      ['East', '5'],
      ['South', '2'],
    ]);
    expect(applied.filtered).toBe(true);
    expect(applied.unfilteredRowCount).toBe(ORDERS.length);
  });

  it('buckets dates by month in time order, filling empty months', () => {
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, {
      summarize: { groupBy: 'Date', bucket: 'month', valueColumns: 'Revenue' },
    });
    expect(applied.rows).toEqual([
      ['Jan 2026', '1500'],
      ['Feb 2026', '800'],
      ['Mar 2026', '0'],
      ['Apr 2026', '2400'],
    ]);
    expect(applied.issues).toEqual([expect.objectContaining({ code: 'data-summarize-dropped' })]);
  });

  it('leaves an empty period blank for a mean', () => {
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, {
      summarize: { groupBy: 'Date', bucket: 'month', valueColumns: 'Units', aggregate: 'mean' },
    });
    expect(applied.rows[2]).toEqual(['Mar 2026', '']);
  });

  it('buckets by quarter and by week', () => {
    expect(
      applyTableQuery(ORDERS_HEADERS, ORDERS, {
        summarize: { groupBy: 'Date', bucket: 'quarter', aggregate: 'count' },
      }).rows,
    ).toEqual([
      ['Q1 2026', '3'],
      ['Q2 2026', '2'],
    ]);
    const weeks = applyTableQuery(ORDERS_HEADERS, ORDERS.slice(0, 2), {
      summarize: { groupBy: 'Date', bucket: 'week', aggregate: 'count' },
    }).rows;
    // 2026-01-05 is a Monday; 2026-01-20 falls in the week of the 19th.
    expect(weeks.map((row) => row[0])).toEqual(['2026-01-05', '2026-01-12', '2026-01-19']);
    expect(weeks.map((row) => row[1])).toEqual(['1', '0', '1']);
  });

  it('labels a blank group "(blank)" rather than dropping it', () => {
    const applied = applyTableQuery(
      ['Team', 'Score'],
      [
        ['', '1'],
        ['A', '2'],
        ['', '3'],
      ],
      {
        summarize: { groupBy: 'Team' },
      },
    );
    expect(applied.rows).toEqual([
      ['(blank)', '4'],
      ['A', '2'],
    ]);
  });

  it('samples rows evenly without grouping', () => {
    const rows = Array.from({ length: 100 }, (_, index) => [String(index), String(index * 2)]);
    const applied = applyTableQuery(['X', 'Y'], rows, { summarize: { sample: '4' } });
    expect(applied.rows.map((row) => row[0])).toEqual(['0', '25', '50', '75']);
  });

  it('limits plain rows after a sort', () => {
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, {
      sort: 'Revenue:desc',
      summarize: { limit: '2' },
    });
    expect(applied.rows.map((row) => row[3])).toEqual(['$2,000', '$1,200']);
  });

  it('sorts formatted numbers by value when asked', () => {
    const rows = [
      ['A', '$900'],
      ['B', '$4,200'],
      ['C', '$1,000'],
    ];
    expect(
      applyTableQuery(['Name', 'Fee'], rows, { sort: 'Fee:desc' }, { formattedNumbers: true }).rows,
    ).toEqual([
      ['B', '$4,200'],
      ['C', '$1,000'],
      ['A', '$900'],
    ]);
  });

  it('reports a sort column the summary does not output', () => {
    const applied = applyTableQuery(ORDERS_HEADERS, ORDERS, {
      sort: 'Date',
      summarize: { groupBy: 'Region', valueColumns: 'Revenue' },
    });
    expect(applied.issues).toEqual([expect.objectContaining({ code: 'data-view-unknown-column' })]);
  });
});

describe('tableQueryKey', () => {
  it('differs when a summary param differs', () => {
    expect(tableQueryKey({ summarize: { groupBy: 'Region' } })).not.toBe(
      tableQueryKey({ summarize: { groupBy: 'Region', aggregate: 'mean' } }),
    );
    expect(tableQueryKey({ sort: 'A' })).toBe(tableQueryKey({ sort: 'A', summarize: {} }));
  });
});
