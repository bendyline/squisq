import { describe, expect, it } from 'vitest';
import { StandardFonts } from 'pdf-lib';
import type { PaperFace } from '../layout/faces';
import { countWords, setLines, spansWidth } from '../layout/lines';
import type { Span } from '../layout/spans';

/** Every letter and space is 1 wide at a size of 1. */
const face: PaperFace = {
  key: 'test',
  bold: false,
  italic: false,
  source: { standard: StandardFonts.Courier },
  covers: () => true,
  measure: (text) => Array.from(text).length,
};
const span = (text: string, more: Partial<Span> = {}): Span => ({
  text,
  face,
  size: 1,
  color: '000000',
  shift: 0,
  ...more,
});
const textOf = (spans: Span[], width: number, justify = false): string[] =>
  setLines(spans, { first: width, other: width }, justify).map(({ text }) => text.trimEnd());

describe('breaking lines', () => {
  it('puts as many words on a line as fit', () => {
    expect(textOf([span('one two three four')], 9)).toEqual(['one two', 'three', 'four']);
    expect(textOf([span('one two')], 7)).toEqual(['one two']);
  });

  it('gives the first line its own room', () => {
    const lines = setLines([span('one two three')], { first: 3, other: 9 });
    expect(lines.map(({ text }) => text.trimEnd())).toEqual(['one', 'two three']);
  });

  it('breaks after every hyphen and dash, as Word does, and after no other mark', () => {
    expect(textOf([span('well-known')], 6)).toEqual(['well-', 'known']);
    expect(textOf([span('then\u2014now')], 6)).toEqual(['then\u2014', 'now']);
    expect(textOf([span('a=-5')], 3)).toEqual(['a=-', '5']);
    expect(textOf([span('(pp. 3\u2013)')], 7)).toEqual(['(pp. 3\u2013', ')']);
    expect(textOf([span('see and/or')], 8)).toEqual(['see', 'and/or']);
    expect(textOf([span('to a\u2014\u00a0b')], 5)).toEqual(['to', 'a\u2014\u00a0b']);
  });

  it('breaks after a hyphen where bold text begins, but not before a note', () => {
    expect(textOf([span('co-'), span('op')], 4)).toEqual(['co-', 'op']);
    expect(textOf([span('a co'), span('-op')], 5)).toEqual(['a co-', 'op']);
    expect(textOf([span('a co'), span('-op')], 4)).toEqual(['a', 'co-', 'op']);
    expect(textOf([span('so then\u2014'), span('1', { note: 'a' })], 8)).toEqual([
      'so',
      'then\u20141',
    ]);
  });

  it('breaks between Chinese characters', () => {
    expect(textOf([span('中文字符')], 2)).toEqual(['中文', '字符']);
  });

  it('keeps a word whole that is made of several spans', () => {
    expect(textOf([span('see '), span('bold'), span(', then')], 7)).toEqual([
      'see',
      'bold,',
      'then',
    ]);
  });

  it('cuts a word that is wider than the line', () => {
    expect(textOf([span('abcdefgh')], 3)).toEqual(['abc', 'def', 'gh']);
  });

  it('never fails for want of room', () => {
    expect(textOf([span('ab')], 0)).toEqual(['a', 'b']);
  });

  it('breaks where the author did', () => {
    expect(textOf([span('a'), span('', { lineBreak: true }), span('b')], 9)).toEqual(['a', 'b']);
  });

  it('does not count the spaces at the end of a line', () => {
    const [line] = setLines([span('one two')], { first: 4, other: 4 });
    expect(line!.width).toBe(3);
  });
});

describe('justified lines', () => {
  const edges = (spans: Span[], width: number) =>
    setLines(spans, { first: width, other: width }, true).map(({ items }) => {
      const last = items[items.length - 1]!;
      return last.x + last.width;
    });

  it('reaches both sides, but for the last line', () => {
    expect(edges([span('aa bb cccc')], 6)).toEqual([6, 4]);
  });

  it('squeezes the spaces for a word that is a little too wide, as Word does', () => {
    // Ten words of 5 and nine spaces of 1: 59 wide. 57 takes 0.22 off each space.
    const words = new Array(10).fill('aaaaa').join(' ');
    expect(textOf([span(words)], 57, true)).toHaveLength(1);
    expect(edges([span(words)], 57)[0]).toBeCloseTo(57);
    // Without justifying, or past a quarter of a space, the word moves down.
    expect(textOf([span(words)], 57)).toHaveLength(2);
    expect(textOf([span(words)], 56, true)).toHaveLength(2);
  });

  it('stretches rather than squeezes when that moves the spaces less', () => {
    // With the "i": 20 wide on 19.8. Without it, every space is already nearly right.
    expect(textOf([span('aaaa aaaa aaaa aaa i next')], 19.8, true)[0]).toBe('aaaa aaaa aaaa aaa i');
    expect(textOf([span('aaaa aaaa aaaa aaaaa i next')], 21.1, true)[0]).toBe(
      'aaaa aaaa aaaa aaaaa',
    );
  });

  it('runs an underline through the stretched spaces', () => {
    const [line] = setLines(
      [span('aa bb cccc', { underline: true })],
      { first: 6, other: 6 },
      true,
    );
    expect(line!.items[0]).toMatchObject({ text: 'aa ', width: 3, markWidth: 4 });
  });
});

describe('what a line carries', () => {
  it('keeps the notes and links of its words', () => {
    const lines = setLines(
      [span('one'), span('1', { note: 'a', shift: 0.35, size: 0.65 }), span(' two', { link: 'x' })],
      { first: 4, other: 4 },
    );
    expect(lines.map(({ notes }) => notes)).toEqual([['a'], []]);
    expect(lines[0]!.items[1]).toMatchObject({ text: '1', y: -0.35, size: 0.65 });
    expect(lines[1]!.items[0]!.link).toBe('x');
  });

  it('measures spans end to end', () => {
    expect(spansWidth([span('ab'), span('cd', { size: 2 })])).toBe(6);
  });
});

describe('countWords', () => {
  it('counts what stands between spaces', () => {
    expect(countWords(' one  two-three four ')).toBe(3);
    expect(countWords('')).toBe(0);
  });

  it('counts a word once that runs over a line end', () => {
    expect(countWords('known fact', 'a well-')).toBe(1);
    expect(countWords('known fact', 'a well -')).toBe(2);
  });
});
