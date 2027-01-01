import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownDocToDocx, type DocxExportOptions } from '../docx';
import {
  child,
  docxProblems,
  elements,
  paragraphOf,
  readDocx,
  value,
  words,
  type DocxParts,
} from './docxChecks';

const NOW = new Date('2027-03-04T12:00:00Z');
const fixture = (name: string): string =>
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'paper', `${name}.md`),
    'utf8',
  );

async function exported(
  markdown: string,
  options: DocxExportOptions = {},
): Promise<DocxParts & { warnings: string[] }> {
  const warnings: string[] = [];
  const bytes = await markdownDocToDocx(parseMarkdown(markdown), {
    now: NOW,
    onWarning: (warning) => warnings.push(warning),
    ...options,
  });
  return { ...(await readDocx(bytes)), warnings };
}

const paged = (body: string, settings = ''): string =>
  `---\nsquisq-page-setup:\n  size: letter\n${settings}\n---\n\n${body}\n`;

describe('whole documents', () => {
  it.each(['numbered-pages', 'agreement', 'article'])(
    '%s has nothing for Word to repair',
    async (name) => {
      const docx = await exported(fixture(name));
      expect(docx.warnings).toEqual([]);
      expect(await docxProblems(docx)).toEqual([]);
    },
  );

  it('writes the same file twice', async () => {
    const doc = parseMarkdown(fixture('agreement'));
    const [one, two] = await Promise.all([
      markdownDocToDocx(doc, { now: NOW }),
      markdownDocToDocx(doc, { now: NOW }),
    ]);
    const [a, b] = [await readDocx(one), await readDocx(two)];
    for (const name of a.names) {
      if (/\.(xml|rels)$/.test(name)) expect(await b.text(name), name).toBe(await a.text(name));
    }
  });

  it('leaves a document without paper settings to the plain exporter', async () => {
    const docx = await exported('# Title\n\nText');
    // Only paged documents have a style for body text.
    expect(await docx.text('word/styles.xml')).not.toContain('"BodyText"');
    expect(await (await exported(paged('Text'))).text('word/styles.xml')).toContain('"BodyText"');
  });
});

describe('pages', () => {
  it('gives each section its page', async () => {
    const docx = await exported(
      paged(
        ':::section{pages=lower-roman start=1}\nFront\n:::\n\n:::section{start=1 orientation=landscape margins="1in 2in"}\nMain\n:::',
        '  margins: 1.5in\n  header: Draft\n  first-header: none',
      ),
    );
    const sections = elements(await docx.xml('word/document.xml'), 'sectPr');
    expect(sections).toHaveLength(2);
    const [front, main] = sections as [Element, Element];
    expect(front.parentElement!.localName).toBe('pPr');
    expect(main.parentElement!.localName).toBe('body');
    expect([value(child(front, 'pgSz'), 'w'), value(child(front, 'pgSz'), 'h')]).toEqual([
      '12240',
      '15840',
    ]);
    expect(value(child(front, 'pgMar'), 'left')).toBe('2160');
    expect([
      value(child(front, 'pgNumType'), 'fmt'),
      value(child(front, 'pgNumType'), 'start'),
    ]).toEqual(['lowerRoman', '1']);
    expect(child(front, 'titlePg')).toBeDefined();
    expect(child(main, 'titlePg')).toBeUndefined();
    expect(value(child(main, 'pgSz'), 'orient')).toBe('landscape');
    expect(value(child(main, 'pgSz'), 'w')).toBe('15840');
    expect(value(child(main, 'pgMar'), 'left')).toBe('2880');
  });

  it('numbers the margin in a frame of the header, with its rules', async () => {
    const docx = await exported(
      paged(
        'Text',
        '  line-numbers: { count: 28, pitch: 24pt }\n  rules: { left: double, right: single }',
      ),
    );
    const header = await docx.xml('word/header1.xml');
    const numbers = elements(header, 'p').filter(
      (paragraph) => elements(paragraph, 'framePr').length > 0,
    );
    expect(numbers.map(words)).toEqual(Array.from({ length: 28 }, (_, index) => String(index + 1)));
    for (const number of numbers) {
      const spacing = child(child(number, 'pPr'), 'spacing');
      expect([value(spacing, 'line'), value(spacing, 'lineRule')]).toEqual(['480', 'exact']);
    }
    expect(header.getElementsByTagName('wp:anchor')).toHaveLength(3);
  });

  it('writes page numbers and dates as fields', async () => {
    const docx = await exported(paged('Text', "  footer: '{[date]} | | {[page]} of {[pages]}'"));
    const footer = (await docx.xml('word/footer1.xml')).documentElement;
    const codes = elements(footer, 'instrText').map((element) => element.textContent!.trim());
    expect(codes).toHaveLength(3);
    expect(codes[0]).toMatch(/^DATE/);
    expect(codes[1]).toBe('PAGE');
    expect(codes[2]).toMatch(/^NUMPAGES/);
    expect(words(footer)).toBe('March 4, 2027 1 of 1');
  });
});

describe('styles', () => {
  const styles = `squisq-paper-styles:
  body: { font: serif, size: 12pt, line: 24pt, first-line: 0.5in }
  heading-1: { number: upper-roman, align: center, caps: true }
  heading-2: { number: upper-alpha, left: 0.5in, first-line: -0.5in }
  notice: { size: 10pt, line: 12pt, left: 1in, keep-together: true }`;
  const source = `---\n${styles}\n---\n\n# One\n\n## Two\n\nText *here*.\n\n> Quoted\n\n:::style{name=notice}\nNotice\n:::\n\n- item\n`;

  it('are Word styles that paragraphs only name', async () => {
    const docx = await exported(source);
    expect(await docxProblems(docx)).toEqual([]);
    const sheet = await docx.xml('word/styles.xml');
    const named = (name: string): Element =>
      elements(sheet, 'style').find(
        (style) => value(child(style, 'name'))!.toLowerCase() === name,
      )!;
    for (const [start, style] of [
      ['One', 'heading 1'],
      ['Two', 'heading 2'],
      ['Quoted', 'quote'],
      ['Notice', 'notice'],
    ] as const) {
      const paragraph = await paragraphOf(docx, start);
      const props = child(paragraph, 'pPr')!;
      expect(value(child(props, 'pStyle')), start).toBe(value(named(style), 'styleId'));
      expect(child(props, 'spacing'), start).toBeUndefined();
      expect(child(props, 'ind'), start).toBeUndefined();
    }
    const notice = named('notice');
    expect(value(child(child(notice, 'rPr'), 'sz'))).toBe('20');
    expect(value(child(child(notice, 'pPr'), 'ind'), 'left')).toBe('1440');
    expect(child(child(notice, 'pPr'), 'keepLines')).toBeDefined();
  });

  it('let Word number the headings', async () => {
    const docx = await exported(source);
    const levels = elements(await docx.xml('word/numbering.xml'), 'lvl').filter((level) =>
      child(level, 'pStyle'),
    );
    expect(
      levels.map((level) => [value(child(level, 'numFmt')), value(child(level, 'lvlText'))]),
    ).toEqual([
      ['upperRoman', '%1.'],
      ['upperLetter', '%2.'],
    ]);
    expect(words(await paragraphOf(docx, 'One'))).toBe('One');
  });

  it('let Word count a level that prints no number', async () => {
    const docx = await exported(
      '---\nsquisq-numbering:\n  headings: { scheme: decimal, from: 2 }\n  lists: steps\n---\n\n' +
        '# One\n\n## 1. Two\n\n### Three\n\n# Loose {.unnumbered}\n\n1. item\n   1. inner\n',
    );
    expect(await docxProblems(docx)).toEqual([]);
    const numbering = await docx.xml('word/numbering.xml');
    const shown = elements(numbering, 'lvl').map((level) => [
      value(child(level, 'numFmt')),
      value(child(level, 'lvlText')),
      value(child(level, 'suff')),
    ]);
    expect(shown.slice(0, 3)).toEqual([
      ['decimal', '', 'nothing'],
      ['decimal', '%2.', 'space'],
      ['decimal', '%2.%3', 'space'],
    ]);
    // The ordered lists come after the nine levels of headings.
    expect(shown.slice(9, 12).map(([format, text]) => [format, text])).toEqual([
      ['decimal', '%1.'],
      ['lowerLetter', '%2.'],
      ['lowerRoman', '%3.'],
    ]);
    expect(words(await paragraphOf(docx, 'Two'))).toBe('Two');
    const own = async (start: string): Promise<Element | undefined> =>
      child(child(await paragraphOf(docx, start), 'pPr'), 'numPr');
    expect(await own('One')).toBeUndefined();
    expect(value(child(await own('Loose'), 'numId'))).toBe('0');
  });

  it('define the numbers of single lists once each', async () => {
    const list = (marker: string): string => `1. ${marker}\n   1. ${marker} inner\n`;
    const docx = await exported(
      "---\nsquisq-paper-styles:\n  points: { number: lower-alpha, number-text: '(#)' }\n---\n\n" +
        `${list('plain')}\n:::style{name=points}\n${list('one')}\n:::\n\n` +
        `:::style{numbering=outline}\n${list('two')}\n:::\n\nSee § 12.\n\n` +
        `:::style{name=points}\n${list('three')}\n:::\n`,
    );
    expect(await docxProblems(docx)).toEqual([]);
    const numbering = await docx.xml('word/numbering.xml');
    // Headings, ordered lists, bullets, and the two that lists have of their own.
    const definitions = elements(numbering, 'abstractNum');
    expect(definitions).toHaveLength(5);
    const shownBy = async (start: string): Promise<string | null> => {
      const numbers = child(child(await paragraphOf(docx, start), 'pPr'), 'numPr');
      const use = elements(numbering, 'num').find(
        (each) => value(each, 'numId') === value(child(numbers, 'numId')),
      )!;
      const definition = definitions.find(
        (each) => value(each, 'abstractNumId') === value(child(use, 'abstractNumId')),
      )!;
      const level = Number(value(child(numbers, 'ilvl')));
      return value(child(elements(definition, 'lvl')[level]!, 'lvlText'));
    };
    expect(await shownBy('plain')).toBe('%1.');
    expect(await shownBy('one')).toBe('(%1)');
    expect(await shownBy('three inner')).toBe('(%2)');
    expect(await shownBy('two inner')).toBe('%2.');
    // Word, too, keeps the sign with its number.
    expect(await docx.text('word/document.xml')).toContain('See §\u00a012.');
  });

  it('name the Microsoft face that is as wide as ours', async () => {
    const docx = await exported(source);
    expect(await docx.text('word/styles.xml')).toContain('w:ascii="Times New Roman"');
  });

  it('keep the body level with margin numbers', async () => {
    const docx = await exported(
      `---\nsquisq-page-setup:\n  line-numbers: { count: 28, pitch: 24pt }\n${styles}\n---\n\nBefore\n\n> One line\n\nAfter\n`,
    );
    // One line of 12 leaves the text half a number down; 12 points more put it right.
    const after = child(child(await paragraphOf(docx, 'After'), 'pPr'), 'spacing');
    expect(value(after, 'before')).toBe('240');
  });
});

describe('references', () => {
  const source = paged(
    '::toc\n\n# First {#first}\n\nSee :ref{to=second show=page} and [the second](#second).\n\n::page-break\n\n# Second {#second}\n\n:cite[*A Book*]{#book kind=book} and:cite[*A Book*, p. 2]{#book}.\n\n::citations{group=kind}',
  );

  it('are fields that hold the right numbers already', async () => {
    const docx = await exported(source);
    expect(await docxProblems(docx)).toEqual([]);
    const body = await docx.xml('word/document.xml');
    const codes = elements(body, 'instrText').map((element) => element.textContent!.trim());
    expect(codes.some((code) => code.startsWith('TOC '))).toBe(true);
    expect(codes.some((code) => code.startsWith('TOA '))).toBe(true);
    expect(codes.filter((code) => code.startsWith('TA '))).toHaveLength(2);
    expect(codes.some((code) => code.startsWith('PAGEREF '))).toBe(true);
    const lines = elements(body, 'p').map(words);
    expect(lines).toContain('First 1');
    expect(lines).toContain('Second 2');
    expect(lines).toContain('See 2 and the second.');
    expect(lines.some((line) => /^A Book 2$/.test(line))).toBe(true);
  });

  it('lead to bookmarks', async () => {
    const docx = await exported(source);
    const body = await docx.xml('word/document.xml');
    const names = new Set(elements(body, 'bookmarkStart').map((element) => value(element, 'name')));
    const anchors = elements(body, 'hyperlink')
      .map((element) => value(element, 'anchor'))
      .filter(Boolean);
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) expect(names.has(anchor), anchor!).toBe(true);
    for (const code of elements(body, 'instrText').map((element) => element.textContent!.trim())) {
      const target = /^(?:PAGEREF|REF) (\S+)/.exec(code)?.[1];
      if (target) expect(names.has(target), target).toBe(true);
    }
  });

  it('write each note once, and other citations of it as cross-references', async () => {
    const docx = await exported(paged('a[^n] b[^n] c[^m]\n\n[^n]: One\n\n[^m]: Two'));
    expect(await docxProblems(docx)).toEqual([]);
    const body = await docx.xml('word/document.xml');
    expect(elements(body, 'footnoteReference')).toHaveLength(2);
    const notes = elements(await docx.xml('word/footnotes.xml'), 'footnote').filter(
      (note) => !value(note, 'type'),
    );
    expect(notes.map(words)).toEqual(['One', 'Two']);
    const codes = elements(body, 'instrText').map((element) => element.textContent!.trim());
    expect(codes.some((code) => code.startsWith('NOTEREF '))).toBe(true);
  });
});

describe('boxes', () => {
  it('sets columns as a table with the borders asked for', async () => {
    const docx = await exported(
      paged(
        ':::columns-box{border="bottom right" widths="3 1"}\nLeft\n+++\nRight\n\n| a | b |\n| - | - |\n| 1 | 2 |\n:::',
      ),
    );
    expect(await docxProblems(docx)).toEqual([]);
    const [table] = elements(await docx.xml('word/document.xml'), 'tbl');
    const widths = elements(child(table, 'tblGrid')!, 'gridCol').map((column) =>
      Number(value(column, 'w')),
    );
    expect(widths[0]! / widths[1]!).toBeCloseTo(3, 0);
    const first = elements(table!, 'tcBorders')[0]!;
    const drawn = Array.from(first.children)
      .filter((side) => value(side) === 'single')
      .map((side) => side.localName);
    expect(drawn).toEqual(['bottom', 'right']);
  });

  it('takes the height that Word adds for a border from all lines of the last paragraph', async () => {
    const linesOf = async (left: string): Promise<string[]> => {
      const docx = await exported(
        paged(`:::columns-box{border="bottom"}\n${left}\n+++\nRight\n:::`),
      );
      const [cell] = elements(await docx.xml('word/document.xml'), 'tc');
      return elements(cell!, 'spacing').map((spacing) => value(spacing, 'line')!);
    };
    const [one] = await linesOf('One');
    const [three] = await linesOf('One\\\nTwo\\\nThree');
    const given = (line: string | undefined): number => 276 - Number(line);
    expect(given(one)).toBe(15);
    expect(given(three)).toBe(5);
  });

  it('draws a line to sign on', async () => {
    const docx = await exported(
      paged(':::signature{name="Dana Lee" title="Editor" date="March 4"}\n:::'),
    );
    const lines = elements(await docx.xml('word/document.xml'), 'p')
      .map(words)
      .filter(Boolean);
    expect(lines).toEqual(expect.arrayContaining(['March 4', 'Dana Lee', 'Editor']));
  });
});
