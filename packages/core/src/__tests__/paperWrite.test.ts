import { describe, expect, it } from 'vitest';
import {
  paperFrontmatter,
  paperSectionAttributes,
  readPageSetupInput,
  readPaperSettings,
  resolvePageSetup,
  usefulPage,
  writePaperStyle,
  type PageSetupInput,
} from '../doc/index.js';
import { parseMarkdown, stringifyMarkdown } from '../markdown/index.js';

describe('paperFrontmatter', () => {
  it('writes only what squisq would not do anyway', () => {
    const settings = {
      page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
      styles: {
        body: { font: 'serif', size: 12, line: { points: 24 }, after: 0, firstLine: 36 },
        quote: { left: 36, right: 36, line: { points: 12 } },
        notice: { align: 'center' as const, color: '336699' },
      },
    };
    expect(paperFrontmatter(settings)).toEqual({
      'squisq-page-setup': { size: 'letter' },
      'squisq-paper-styles': {
        body: { line: '24pt', 'first-line': '0.5in' },
        notice: { align: 'center', color: '#336699' },
      },
    });
  });

  it('says the same once it was written and read again', () => {
    const page: PageSetupInput = {
      width: 500,
      height: 700,
      margins: { top: 72, right: 36, bottom: 50.5, left: 108 },
      headerDistance: 20,
      lineNumbers: { count: 28, pitch: 24 },
      rules: { left: 'double', right: 'single' },
      pages: 'lower-roman',
      start: 3,
      firstHeader: null,
      firstFooter: 'Draft "A" | {[page]}',
    };
    const styles = {
      body: { font: 'Aptos Display', size: 11, line: { points: 14.5 }, after: 3 },
      'heading-1': { number: 'upper-roman' as const, numberText: 'Part #:', caps: true, size: 11 },
    };
    const frontmatter = paperFrontmatter({ page, styles });
    const again = parseMarkdown(stringifyMarkdown({ type: 'document', children: [], frontmatter }));
    const read = readPaperSettings(again);
    const expected = readPaperSettings({}, { page, styles });
    expect(read.problems).toEqual([]);
    expect(read.setup).toEqual(expected.setup);
    for (const name of ['body', 'heading-1', 'quote', 'footnote']) {
      expect(read.styles.get(name)).toEqual(expected.styles.get(name));
    }
  });
});

describe('a section', () => {
  const base: PageSetupInput = {
    width: 612,
    height: 792,
    lineNumbers: { count: 28 },
    header: 'Report',
  };

  it('names only what sets it apart', () => {
    const own = {
      ...base,
      header: null,
      lineNumbers: null,
      pages: 'lower-roman' as const,
      start: 1,
    };
    expect(paperSectionAttributes(usefulPage(own, 24, base))).toEqual({
      'line-numbers': 'none',
      pages: 'lower-roman',
      start: '1',
      header: 'none',
    });
    expect(paperSectionAttributes(usefulPage({ ...base }, 24, base))).toEqual({});
  });

  it('has lists of settings on one line, which are read back', () => {
    const own: PageSetupInput = {
      ...base,
      margins: { top: 100, left: 90 },
      rules: { left: 'double' },
      lineNumbers: { count: 20, pitch: 30 },
    };
    const attributes = paperSectionAttributes(usefulPage(own, 24, base));
    expect(attributes).toMatchObject({
      margins: '{ top: 100pt, left: 1.25in }',
      rules: '{ left: double }',
      'line-numbers': '{ count: 20, pitch: 30pt }',
    });
    const problems: string[] = [];
    const input = readPageSetupInput(attributes, ':::section', problems);
    const usual = resolvePageSetup(base, 24);
    expect(problems).toEqual([]);
    expect(resolvePageSetup(input, 24, usual)).toEqual(resolvePageSetup(own, 24, usual));
  });
});

describe('writePaperStyle', () => {
  it('uses the names an author would', () => {
    expect(
      writePaperStyle({
        line: { times: 2 },
        firstLine: -18,
        left: 18,
        keepWithNext: true,
        number: null,
      }),
    ).toEqual({
      line: 2,
      'first-line': '-0.25in',
      left: '0.25in',
      number: 'none',
      'keep-with-next': true,
    });
  });
});
