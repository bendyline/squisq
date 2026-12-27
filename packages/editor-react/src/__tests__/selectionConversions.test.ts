import { describe, expect, it } from 'vitest';
import {
  selectionToTable,
  selectionToTableMarkdown,
  selectionToTaskItems,
  selectionToTaskListMarkdown,
} from '../selectionConversions';

describe('selectionToTable', () => {
  it('detects consistently pipe-delimited rows, including outer pipes', () => {
    expect(selectionToTable('| Name | Role |\n| Ada | Engineer |')).toEqual([
      ['Name', 'Role'],
      ['Ada', 'Engineer'],
    ]);
  });

  it('detects CSV rows without splitting quoted commas', () => {
    expect(selectionToTable('Name,Notes\nAda,"Math, logic"')).toEqual([
      ['Name', 'Notes'],
      ['Ada', 'Math, logic'],
    ]);
  });

  it('retains literal quotes in comma-delimited cells', () => {
    expect(selectionToTable('Item,Size\nDisplay,5" screen')[1]).toEqual(['Display', '5" screen']);
  });

  it.each([
    ['tab', 'Name\tRole\nAda\tEngineer'],
    ['multispace', 'Name    Role\nAda     Engineer'],
  ] as const)('detects %s-delimited rows', (_delimiter, text) => {
    expect(selectionToTable(text)).toEqual([
      ['Name', 'Role'],
      ['Ada', 'Engineer'],
    ]);
  });

  it.each([
    [
      'last',
      'Name\tRole\nAda\t',
      [
        ['Name', 'Role'],
        ['Ada', ''],
      ],
    ],
    [
      'first',
      '\tQ1\tQ2\r\nSales\t1\t2',
      [
        ['', 'Q1', 'Q2'],
        ['Sales', '1', '2'],
      ],
    ],
    [
      'no',
      '\tName\tRole\n\tAda\tEngineer',
      [
        ['Name', 'Role'],
        ['Ada', 'Engineer'],
      ],
    ],
    [
      'no',
      'Name\tRole\nAda\tEngineer\t',
      [
        ['Name', 'Role'],
        ['Ada', 'Engineer'],
      ],
    ],
  ] as const)('keeps an empty %s cell of tab-separated rows (%j)', (_cell, text, rows) => {
    expect(selectionToTable(text)).toEqual(rows);
  });

  it('falls back to one column when delimiter counts are inconsistent', () => {
    expect(selectionToTable('One,Two\nThree\nFour,Five,Six')).toEqual([
      ['One,Two'],
      ['Three'],
      ['Four,Five,Six'],
    ]);
  });

  it('keeps a line of dashes that belongs to no table', () => {
    expect(selectionToTable('One | Two\n---\nThree | Four')).toEqual([
      ['One | Two'],
      ['---'],
      ['Three | Four'],
    ]);
  });

  it('leaves a Markdown table as it is, its alignment included', () => {
    const table = '| A | B |\n| --- | :-: |\n| 1 | 2 |';
    expect(selectionToTable(table)).toEqual([
      ['A', 'B'],
      ['1', '2'],
    ]);
    expect(selectionToTableMarkdown(table)).toBe(table);
  });

  it('uses the first row as the Markdown header and escapes cell pipes', () => {
    expect(selectionToTableMarkdown('Name,Notes\nAda,A | B')).toBe(
      '| Name | Notes |\n| --- | --- |\n| Ada | A \\| B |',
    );
  });
});

describe('selectionToTaskListMarkdown', () => {
  it('turns non-empty selected lines into unchecked tasks', () => {
    expect(selectionToTaskListMarkdown('Buy milk\n\nCall Sam')).toBe(
      '- [ ] Buy milk\n- [ ] Call Sam',
    );
  });

  it('normalizes list markers and retains existing checked state', () => {
    const text = '- first\n2. second\n- [x] already done';
    expect(selectionToTaskItems(text)).toEqual([
      { checked: false, text: 'first' },
      { checked: false, text: 'second' },
      { checked: true, text: 'already done' },
    ]);
    expect(selectionToTaskListMarkdown(text)).toBe('- [ ] first\n- [ ] second\n- [x] already done');
  });
});
