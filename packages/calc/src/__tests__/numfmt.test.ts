/**
 * `formatNumberWithPattern` — the TEXT() subset formatter, tested at its
 * own seam. Date-token parsing (am/pm, weekday/month names, m-vs-minutes
 * disambiguation), numeric patterns, and multi-section handling.
 */

import { describe, expect, it } from 'vitest';
import { formatNumberWithPattern } from '../numfmt.js';
import { serialFromIso } from '../dates.js';

// 2026-03-05 14:07:09 — a Thursday.
const STAMP = serialFromIso('2026-03-05', false)! + (14 * 3600 + 7 * 60 + 9) / 86400;

const fmt = (value: number, pattern: string): string | null =>
  formatNumberWithPattern(value, pattern, false);

describe('date patterns', () => {
  it('core tokens', () => {
    expect(fmt(STAMP, 'yyyy-mm-dd')).toBe('2026-03-05');
    expect(fmt(STAMP, 'd/m/yy')).toBe('5/3/26');
    expect(fmt(STAMP, 'hh:mm:ss')).toBe('14:07:09');
    expect(fmt(serialFromIso('2024-03-05 09:07', false)!, 'hh:mm')).toBe('09:07');
  });

  it('m after an hour token means minutes', () => {
    expect(fmt(STAMP, 'h:mm')).toBe('14:07');
    expect(fmt(STAMP, 'mm')).toBe('03'); // no hour before it → month
  });

  it('takes m as minutes next to hours or seconds, whatever stands between', () => {
    expect(fmt(STAMP, 'h-mm')).toBe('14-07');
    expect(fmt(STAMP, 'mm.ss')).toBe('07.09');
    expect(fmt(STAMP, 'd mm h mm ss')).toBe('5 03 14 07 09');
    expect(fmt(STAMP, 'h mm d mm')).toBe('14 07 5 03');
  });

  it('am/pm switches to a 12-hour clock', () => {
    const morning = STAMP - 12 / 24; // 02:07:09
    expect(fmt(STAMP, 'h:mm AM/PM')).toMatch(/^2:07 PM$/i);
    expect(fmt(morning, 'h:mm AM/PM')).toMatch(/^2:07 AM$/i);
  });

  it('weekday and month names', () => {
    expect(fmt(STAMP, 'dddd')).toBe('Thursday');
    expect(fmt(STAMP, 'ddd')).toBe('Thu');
    expect(fmt(STAMP, 'mmmm yyyy')).toBe('March 2026');
    expect(fmt(STAMP, 'mmm')).toBe('Mar');
    expect(fmt(STAMP, 'mmmmm')).toBe('M');
    expect(fmt(STAMP, 'yyy')).toBe('2026');
  });

  it('negative serials cannot be dates', () => {
    expect(fmt(-1, 'yyyy-mm-dd')).toBeNull();
  });
});

describe('numeric patterns', () => {
  it('decimals, thousands, percent', () => {
    expect(fmt(1234.5, '0.00')).toBe('1234.50');
    expect(fmt(1234567.891, '#,##0.0')).toBe('1,234,567.9');
    expect(fmt(0.125, '0.0%')).toBe('12.5%');
    expect(fmt(-42, '0')).toBe('-42');
    expect(fmt(7, '000')).toBe('007');
  });

  it('quoted literals survive', () => {
    expect(fmt(5, '0" units"')).toBe('5 units');
  });

  it('multi-section formats use the first section', () => {
    expect(fmt(7, '0.0;(0.0);"zero"')).toBe('7.0');
  });

  it('General is a plain render', () => {
    expect(fmt(3.5, 'General')).toBe('3.5');
  });

  it.each([
    [0.1 + 0.2, '0.3'],
    [1 / 3, '0.333333333'],
    [-100_000 / 3, '-33333.33333'],
    [9.9999999999, '10'],
    [12_345_678_902, '12345678902'],
    [99_999_999_999.9, '1E+11'],
    [123_456_789_012, '1.23457E+11'],
    [1.23456789e100, '1.2346E+100'],
    [0.000123456789, '0.000123457'],
    [0.00001, '0.00001'],
    [0.0000123456789, '1.23457E-05'],
    [1e-10, '1E-10'],
    [0, '0'],
  ])('General fits %d in 11 characters', (value, text) => {
    expect(fmt(value, 'General')).toBe(text);
  });

  it.each([
    [1.005, '0.00', '1.01'],
    [0.285, '0%', '29%'],
    [0.285, '0.0%', '28.5%'],
    [1.45, '0.0', '1.5'],
    [8.325, '$0.00', '$8.33'],
    [99.995, '0.00', '100.00'],
    [-2.5, '0', '-3'],
    [-0.001, '0.00', '0.00'],
    [1e21, '0.00', '1000000000000000000000.00'],
    [1.5e30, '#,##0', '1,500,000,000,000,000,000,000,000,000,000'],
  ])('rounds %d with %s on its decimal digits', (value, pattern, text) => {
    expect(fmt(value, pattern)).toBe(text);
  });

  it.each([
    [5, '0.##', '5.'],
    [0, '#,###', ''],
    [0.5, '.00', '.50'],
    [12.5, '.00', '12.50'],
    [5, '0,000', '0,005'],
    [1_234_567, '#,##0,', '1,235'],
    [1_234_567, '0.0,,', '1.2'],
    [1234, '0,.0', '1.2'],
    [5, '0%%', '50000%%'],
    [-1234.5, '$#,##0.00', '-$1,234.50'],
    [5, '0\\ \\k\\g', '5 kg'],
    [12, '#,##0.00_)', '12.00 '],
    [1234.5, '#,##0.00;[Red]-#,##0.00', '1,234.50'],
    [1_234_567, 'General" x"', '1234567 x'],
  ])('formats %d with %s', (value, pattern, text) => {
    expect(fmt(value, pattern)).toBe(text);
  });

  it.each([
    [-7, '0.0;(0.0);"zero"', '(7.0)'],
    [0, '0.0;(0.0);"zero"', 'zero'],
    [-0.001, '0.00;(0.00);"zero"', '(0.00)'],
    [-7, '0.0;;"zero"', ''],
    [-7, '0;"below"', 'below'],
    [-5, '"abc"', '-abc'],
    [-5, 'General;(General)', '(5)'],
    [-5, 'yyyy;0', '5'],
    [5, '0;0;0;@', '5'],
    [5, '', ''],
  ])('picks the section of %d in %s', (value, pattern, text) => {
    expect(fmt(value, pattern)).toBe(text);
  });

  it.each([
    '# ?/?',
    '0.00E+00',
    '000-00-0000',
    '# ##0',
    '0 units',
    '[h]:mm',
    '[>100]0;0.0',
    '[$\u20ac-407]0.00',
    '0/0',
    '* 0',
    '@',
    'yyyy0',
    'ss.00',
    '0"open',
    '0;0;0;0;0',
  ])('supports no part of %s', (pattern) => {
    expect(fmt(45_000.5, pattern)).toBeNull();
  });
});
