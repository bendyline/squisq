import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { layoutPaper, type PaperLayout, type PaperLayoutOptions, type PaperPage } from '../layout';

/**
 * Pages of 20 letters by 10 lines: Courier New's letters are a hair over 0.6 of
 * their size wide, so at 10 points 20 need 120.02, and a line is 12 high.
 */
const PAGE = `squisq-page-setup:
  size: [265pt, 264pt]
  margins: 72pt`;
const BODY = 'body: { font: mono, size: 10pt, line: 12pt, after: 0pt }';

const layoutOf = (
  markdown: string,
  { page = PAGE, styles = '', options = {} as PaperLayoutOptions } = {},
): Promise<PaperLayout> =>
  layoutPaper(
    parseMarkdown(`---\n${page}\nsquisq-paper-styles:\n  ${BODY}\n${styles}\n---\n\n${markdown}\n`),
    options,
  );

const bodyOf = (page: PaperPage): string[] =>
  page.lines.filter(({ region }) => region === 'body').map(({ text }) => text);
const notesOf = (page: PaperPage): string[] =>
  page.lines.filter(({ region }) => region === 'note').map(({ text }) => text);
/** Paragraphs of one line each. */
const lines = (count: number, from = 1): string =>
  Array.from({ length: count }, (_, index) => `line ${index + from}`).join('\n\n');
/** One paragraph of so many lines. */
const long = (count: number): string =>
  Array.from(
    { length: count },
    (_, index) => `aaaaaaaaaaaaaaaa ${String(index + 1).padStart(3, '0')}`,
  ).join(' ');

describe('pages', () => {
  it('fills a page and goes on to the next', async () => {
    const layout = await layoutOf(lines(12));
    expect(layout.warnings).toEqual([]);
    expect(layout.pages.map((page) => bodyOf(page).length)).toEqual([10, 2]);
    expect(layout.pages[0]).toMatchObject({
      width: 265,
      height: 264,
      bodyTop: 72,
      bodyBottom: 192,
    });
    // The first baseline is 80% down a line of 12.
    expect(layout.pages[0]!.lines[0]!.y).toBeCloseTo(81.6);
    expect(layout.pages[1]!.lines[0]!.y).toBeCloseTo(81.6);
  });

  it('breaks paragraphs at the width of the text', async () => {
    const [page] = (await layoutOf('aaaa bbbb cccc dddd eeee')).pages;
    expect(bodyOf(page!)).toEqual(['aaaa bbbb cccc dddd', 'eeee']);
  });

  it('prints an empty document as one empty page', async () => {
    const layout = await layoutOf('');
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0]!.lines).toEqual([]);
  });

  it('starts a page at a page break, and not twice', async () => {
    const layout = await layoutOf('A\n\n::page-break\n\nB');
    expect(layout.pages.map(bodyOf)).toEqual([['A'], ['B']]);
  });

  it('says so when something is taller than the page', async () => {
    const layout = await layoutOf('big', {
      styles: '  body: { font: mono, size: 10pt, line: 200pt }',
    });
    expect(layout.pages).toHaveLength(1);
    expect(layout.warnings.join()).toContain('taller than the page');
  });
});

describe('keeping lines together', () => {
  it('leaves no single line of a paragraph behind or ahead', async () => {
    const orphan = await layoutOf(`${lines(9)}\n\n${long(3)}`);
    expect(orphan.pages.map((page) => bodyOf(page).length)).toEqual([9, 3]);
    const widow = await layoutOf(`${lines(6)}\n\n${long(5)}`);
    expect(widow.pages.map((page) => bodyOf(page).length)).toEqual([9, 2]);
  });

  it('breaks anywhere when a style allows it', async () => {
    const layout = await layoutOf(`${lines(9)}\n\n${long(3)}`, { styles: '', page: PAGE });
    const loose = await layoutPaper(
      parseMarkdown(
        `---\n${PAGE}\nsquisq-paper-styles:\n  body: { font: mono, size: 10pt, line: 12pt, after: 0pt, widows: false }\n---\n\n${lines(9)}\n\n${long(3)}\n`,
      ),
    );
    expect(layout.pages.map((page) => bodyOf(page).length)).toEqual([9, 3]);
    expect(loose.pages.map((page) => bodyOf(page).length)).toEqual([10, 2]);
  });

  it('keeps a heading with the text under it', async () => {
    const layout = await layoutOf(`${lines(9)}\n\n# Title\n\n${long(2)}`, {
      styles: '  heading-1: { font: mono, size: 10pt, line: 12pt, before: 0pt, after: 0pt }',
    });
    expect(bodyOf(layout.pages[1]!)[0]).toBe('Title');
    expect(layout.headings[0]!.page).toBe(1);
  });

  it('breaks what is kept together when it is longer than a page', async () => {
    const layout = await layoutOf(`:::style{name=block}\n${long(14)}\n:::`, {
      styles: '  block: { keep-together: true }',
    });
    expect(layout.pages.map((page) => bodyOf(page).length)).toEqual([10, 4]);
  });
});

describe('space between paragraphs', () => {
  const styles = '  one: { before: 6pt, after: 10pt }\n  two: { before: 4pt, after: 2pt }';
  const gapOf = async (markdown: string): Promise<number> => {
    const [page] = (await layoutOf(markdown, { styles })).pages;
    return page!.lines[1]!.y - page!.lines[0]!.y - 12;
  };

  it('is the larger of what the two ask for, as in Word', async () => {
    expect(await gapOf(':::style{name=one}\nA\n:::\n\n:::style{name=two}\nB\n:::')).toBeCloseTo(10);
    expect(await gapOf(':::style{name=two}\nA\n:::\n\n:::style{name=one}\nB\n:::')).toBeCloseTo(6);
  });

  it('is dropped at the top of a page, but not where the document begins', async () => {
    const layout = await layoutOf(
      `:::style{name=one}\nA\n:::\n\n::page-break\n\n:::style{name=one}\nB\n:::`,
      { styles },
    );
    expect(layout.pages.map((page) => page.lines[0]!.top)).toEqual([78, 72]);
  });
});

describe('notes', () => {
  it('prints a note at the foot of the page that cites it', async () => {
    const layout = await layoutOf(`${lines(8)}\n\ncited[^n]\n\n${lines(3, 9)}\n\n[^n]: Short.`, {
      styles: '  footnote: { size: 10pt, line: 12pt }',
    });
    // Eight lines, one blank for the rule, one for the note: the cited line moves with its note.
    expect(layout.pages.map(notesOf)).toEqual([[], ['1 Short.']]);
    expect(bodyOf(layout.pages[1]!)[0]).toBe('cited1');
    const note = layout.pages[1]!.lines.find(({ region }) => region === 'note')!;
    expect(note.top + note.height).toBeCloseTo(192);
    expect(note.words).toBe(1);
  });

  it('wants room for the space after a paragraph over notes, as Word does', async () => {
    const styles =
      '  footnote: { size: 10pt, line: 12pt }\n  open: { after: 6pt }\n  tight: { after: 0pt }';
    // Ten lines fit. The last of eight is the styled one; the note and its rule take two.
    const pagesOf = async (style: string, note: string): Promise<number> => {
      const rest = lines(note ? 6 : 8);
      const last = `:::style{name=${style}}\nlast\n:::`;
      return (await layoutOf(`first${note}\n\n${rest}\n\n${last}\n\n[^n]: Short.`, { styles }))
        .pages.length;
    };
    expect(await pagesOf('tight', '[^n]')).toBe(1);
    expect(await pagesOf('open', '[^n]')).toBe(2);
    expect(await pagesOf('open', '')).toBe(1);
  });

  it('wants no such room after a table, whose space belongs to what follows', async () => {
    const table = '| a |\n| - |';
    const styles = `  footnote: { size: 10pt, line: 12pt }\n  table: { size: 10pt, line: 12pt, after: 40pt }`;
    const layout = await layoutOf(`first[^n]\n\n${lines(5)}\n\n${table}\n\n[^n]: Short.`, {
      styles,
    });
    expect(layout.pages).toHaveLength(1);
  });

  it('runs a long note on to the next page', async () => {
    const layout = await layoutOf(`cited[^n]\n\n${lines(4)}\n\n[^n]: ${long(12)}`, {
      styles: '  footnote: { size: 10pt, line: 12pt }',
    });
    const counts = layout.pages.map((page) => notesOf(page).length);
    expect(counts.length).toBe(2);
    expect(counts[0]! + counts[1]!).toBe(13);
    expect(counts[0]).toBeGreaterThan(1);
    // The rule above the rest of a note is as wide as the text.
    const rule = layout.pages[1]!.items.find(
      ({ kind, region }) => kind === 'rule' && region === 'note',
    );
    expect(rule).toMatchObject({ x1: 72, x2: 193 });
  });

  it('prints a note once that is cited twice, and names one that is never cited', async () => {
    const layout = await layoutOf('a[^n] and b[^n]\n\n[^n]: Once.\n\n[^m]: Lost.');
    expect(layout.pages.flatMap(notesOf)).toEqual(['1 Once.']);
    expect(layout.warnings.join()).toContain('Note "m" is not printed');
  });
});

describe('numbers and references', () => {
  const styles = `  heading-1: { font: mono, size: 10pt, line: 12pt, before: 0pt, after: 0pt, number: upper-roman }
  toc-1: { font: mono, line: 12pt, right: 0pt, after: 0pt }`;

  it('fills a contents table with the pages it ends up on', async () => {
    const chapters = Array.from(
      { length: 12 },
      (_, index) => `# Part ${'ABCDEFGHIJKL'[index]}\n\ntext`,
    ).join('\n\n');
    const layout = await layoutOf(`::toc\n\n${chapters}`, { styles });
    const entries = layout.pages
      .flatMap(bodyOf)
      .filter((text) => /^[IVX]+\. Part [A-L].*\d$/.test(text));
    expect(entries).toHaveLength(12);
    for (const [index, entry] of entries.entries()) {
      const printed = Number(/(\d+)$/.exec(entry)![1]);
      expect(printed).toBe(layout.headings[index]!.page + 1);
    }
    expect(layout.headings[0]!.page).toBeGreaterThan(0);
  });

  it('sets the title a list has in brackets over it', async () => {
    const layout = await layoutOf('::toc[In short]\n\n# One', { styles });
    expect(bodyOf(layout.pages[0]!)[0]).toBe('In short');
    expect(layout.headings.map(({ text }) => text)).toEqual(['One']);
    const title = layout.pages[0]!.items.find((item) => item.kind === 'text');
    expect(title).toMatchObject({ text: 'In short', face: { bold: true } });
  });

  it('shows the number, page and text of what a reference leads to', async () => {
    const layout = await layoutOf(
      ':ref[x]{to=end show=number} :ref[x]{to=end show=page} :ref[x]{to=end show=text}\n\n::page-break\n\n# One\n\n# The End {#end}',
      { styles },
    );
    expect(bodyOf(layout.pages[0]!)).toEqual(['II 2 The End']);
    const linked = layout.pages[0]!.items.filter(
      (item) => item.kind === 'text' && item.target === 'end',
    );
    expect(linked.length).toBeGreaterThan(0);
  });

  it('numbers headings by a scheme, in place of numbers typed by hand', async () => {
    const layout = await layoutOf(
      '::toc\n\n# Facts\n\n# Claims\n\n## I. First\n\n### A. Part\n\n## II. Second\n\nSee :ref{to=ii-second}.',
      {
        page: `${PAGE}\nsquisq-numbering:\n  headings: { scheme: outline, from: 2 }`,
        styles: [1, 2, 3]
          .map(
            (depth) =>
              `  heading-${depth}: { font: mono, size: 10pt, line: 12pt, before: 0pt, after: 0pt }\n` +
              `  toc-${depth}: { font: mono, line: 12pt, left: 0pt, right: 0pt, after: 0pt }`,
          )
          .join('\n'),
      },
    );
    const printed = layout.pages.flatMap(bodyOf);
    expect(printed.slice(5)).toEqual([
      'Facts',
      'Claims',
      'I. First',
      'A. Part',
      'II. Second',
      'See II.',
    ]);
    expect(printed[0]).toMatch(/^Facts\W+\d$/);
    expect(printed[2]).toMatch(/^I\. First\W+\d$/);
    expect(layout.headings.map(({ id }) => id)).toContain('ii-second');
    expect(layout.warnings).toEqual([]);
  });

  it('numbers lists inside lists as the document says', async () => {
    const list = '1. a\n   1. b\n      1. c\n   2. d\n2. e';
    const markers = async (numbering: string): Promise<string[]> =>
      (await layoutOf(list, { page: `${PAGE}${numbering}` })).pages
        .flatMap(bodyOf)
        .map((text) => text.split(/\s/)[0]!);
    expect(await markers('')).toEqual(['1.', '1.', '1.', '2.', '2.']);
    expect(await markers('\nsquisq-numbering: { lists: steps }')).toEqual([
      '1.',
      'a.',
      'i.',
      'b.',
      '2.',
    ]);
  });

  it('numbers one list by what the block around it says', async () => {
    const list = '1. a\n   1. b\n2. c';
    const layout = await layoutOf(
      [
        list,
        `:::style{numbering=outline}\n${list}\n:::`,
        `:::style{name=points}\n${list}\n:::`,
        `:::style{name=points numbering=upper-alpha}\n${list}\n:::`,
        `:::style{numbering=fancy}\n${list}\n:::`,
      ].join('\n\n'),
      {
        page: `${PAGE}\nsquisq-numbering: { lists: steps }`,
        styles: "  points: { number: lower-alpha, number-text: '(#)' }",
      },
    );
    const markers = layout.pages.flatMap(bodyOf).map((text) => text.split(' ')[0]);
    const usual = ['1.', 'a.', '2.'];
    expect(markers).toEqual([
      ...usual,
      ...['I.', 'A.', 'II.'],
      ...['(a)', '(a)', '(b)'],
      ...['A.', 'A.', 'B.'],
      ...usual,
    ]);
    expect(layout.warnings).toEqual([
      expect.stringMatching(/^:::style: numbering "fancy" was left out; it needs one of outline,/),
    ]);
  });

  it('keeps a section or paragraph sign on the line of its number', async () => {
    // 20 letters fit, and "see para. 12, at ¶ 9" would be cut before its last.
    const layout = await layoutOf('see page 12 and at ¶ 9.\n\nsee page 12 under § \n123 *now*.');
    expect(bodyOf(layout.pages[0]!)).toEqual([
      'see page 12 and at',
      '¶ 9.',
      'see page 12 under',
      '§ 123 now.',
    ]);
  });

  it('keeps the words of a reference that leads nowhere, and says so', async () => {
    const layout = await layoutOf('See :ref[part 9]{to=gone}.');
    expect(bodyOf(layout.pages[0]!)).toEqual(['See part 9.']);
    expect(layout.warnings.join()).toContain('leads to "gone"');
  });

  it('lists each source with the pages that cite it', async () => {
    const layout = await layoutOf(
      ':cite[Alpha]{#a kind=book}\n\n::page-break\n\n:cite[at 9]{#a} and :cite[Beta]{#b}\n\n::page-break\n\n::citations',
      { styles: '  citations: { font: mono, left: 0pt, first-line: 0pt, right: 0pt }' },
    );
    expect(layout.sources.map(({ id, pages }) => [id, pages])).toEqual([
      ['a', [0, 1]],
      ['b', [1]],
    ]);
    expect(bodyOf(layout.pages[2]!)[0]).toMatch(/^Alpha.*1, 2$/);
    expect(bodyOf(layout.pages[2]!)[1]).toMatch(/^Beta.*2$/);
  });

  it('says passim for a source that is everywhere', async () => {
    const layout = await layoutOf(
      ':cite[Alpha]{#a}\n\n::page-break\n\n:cite[Alpha]{#a}\n\n::citations{passim=2}',
      { styles: '  citations: { font: mono, left: 0pt, first-line: 0pt, right: 0pt }' },
    );
    expect(bodyOf(layout.pages[1]!)[1]).toMatch(/^Alpha.*passim$/);
  });
});

describe('sections', () => {
  it('numbers pages as each section says', async () => {
    const layout = await layoutOf(
      ':::section{pages=lower-roman start=1}\nA\n\n::page-break\n\nB\n:::\n\n:::section{start=1}\nC\n:::\n\nD',
    );
    expect(layout.pages.map(({ label }) => label)).toEqual(['i', 'ii', '1', '2']);
    expect(layout.sections.map(({ firstPage, pageCount }) => [firstPage, pageCount])).toEqual([
      [0, 2],
      [2, 1],
      [3, 1],
    ]);
  });

  it('prints headers and footers, with others on a first page', async () => {
    const layout = await layoutOf('A\n\n::page-break\n\nB', {
      page: `${PAGE}\n  header: 'Left | {[page]} | Right'\n  footer: '{[page]} of {[pages]}'\n  first-header: none`,
      styles: '  header: { font: mono }',
    });
    const running = (page: PaperPage, region: string) =>
      page.lines.filter((line) => line.region === region).map(({ text }) => text);
    expect(running(layout.pages[0]!, 'header')).toEqual([]);
    expect(running(layout.pages[1]!, 'header')).toEqual(['Left 2 Right']);
    expect(layout.pages.map((page) => running(page, 'footer')[0])).toEqual(['1 of 2', '2 of 2']);
  });
});

describe('margin numbers', () => {
  const page = `squisq-page-setup:
  size: [265pt, 264pt]
  margins: 72pt
  line-numbers: { count: 5, pitch: 24pt }
  rules: { left: double, right: single }`;
  const layoutNumbered = (markdown: string) =>
    layoutPaper(
      parseMarkdown(
        `---\n${page}\nsquisq-paper-styles:\n  body: { font: mono, size: 10pt, line: 24pt }\n  quote: { line: 12pt, left: 0pt, right: 0pt, after: 0pt }\n---\n\n${markdown}\n`,
      ),
    );

  it('stand level with the lines of text', async () => {
    const layout = await layoutNumbered(lines(5));
    const numbers = layout.pages[0]!.items.filter(
      (item) => item.kind === 'text' && item.region === 'line-number',
    );
    expect(numbers.map((item) => (item.kind === 'text' ? item.text : ''))).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);
    const baselines = layout.pages[0]!.lines.map(({ y }) => y);
    numbers.forEach((item, index) => {
      expect(item.kind === 'text' && item.y).toBeCloseTo(baselines[index]!);
    });
    const rules = layout.pages[0]!.items.filter((item) => item.kind === 'rule');
    expect(rules).toHaveLength(3);
  });

  it('are met again after text with closer lines', async () => {
    // Three lines of 12 end halfway between two numbers.
    const layout = await layoutNumbered(`first\n\n> ${long(3)}\n\nafter\n\nagain`);
    const after = layout.pages[0]!.lines.find(({ text }) => text === 'after')!;
    expect((after.top - 72) % 24).toBeCloseTo(0);
    const block = [...layout.blocks].find(
      ([node]) => node.type === 'paragraph' && JSON.stringify(node).includes('"after"'),
    )!;
    expect(block[1].levelling).toEqual([12]);
  });
});

describe('pictures', () => {
  const images = new Map([['dot.png', { data: new Uint8Array(), width: 40, height: 20 }]]);

  it('stand alone in the middle, as large as they are', async () => {
    const layout = await layoutOf('![A dot](dot.png)', { options: { images } });
    const picture = layout.pages[0]!.items.find(({ kind }) => kind === 'picture');
    expect(picture).toMatchObject({ x: 117.5, y: 72, width: 30, height: 15, alt: 'A dot' });
  });

  it('are set between the words around them', async () => {
    const layout = await layoutOf('before ![A dot](dot.png) after', { options: { images } });
    const [page] = layout.pages;
    expect(bodyOf(page!)).toEqual(['before', 'after']);
    const picture = page!.items.find(({ kind }) => kind === 'picture');
    expect(picture).toMatchObject({ y: 84 });
    // The picture, and 6 points under it.
    expect(page!.lines[1]!.top).toBeCloseTo(105);
  });

  it('are named when nobody supplied them', async () => {
    const layout = await layoutOf('before ![A dot](other.png) after');
    expect(bodyOf(layout.pages[0]!).join(' ')).toBe('before [Image: A dot] after');
  });

  it('shrink to the page', async () => {
    const tall = new Map([['dot.png', { data: new Uint8Array(), width: 400, height: 4000 }]]);
    const layout = await layoutOf('![A dot](dot.png)', { options: { images: tall } });
    expect(layout.pages).toHaveLength(1);
    expect(layout.warnings).toEqual([]);
  });
});

describe('typefaces', () => {
  it('fits as many letters of code on a line as Word does', async () => {
    const page = 'squisq-page-setup:\n  size: letter\n  margins: 1in';
    // 78 letters of 6 points would fill 6.5 inches exactly. Courier New's are wider.
    const layout = await layoutOf(`\`\`\`\n${'x'.repeat(78)}\n\`\`\``, {
      page,
      styles: '  code: { size: 10pt }',
    });
    expect(bodyOf(layout.pages[0]!).map((line) => line.length)).toEqual([77, 1]);
  });

  it('names one it has no file for', async () => {
    const layout = await layoutOf('text', { styles: '  quote: { font: Garamond }' });
    expect(layout.warnings.join()).toContain('No font file was given for "Garamond"');
  });
});
