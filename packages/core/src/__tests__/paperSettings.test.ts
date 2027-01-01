import { describe, expect, it } from 'vitest';
import {
  formatPaperLength,
  formatPaperNumber,
  hasPaperSettings,
  mergePaperDefaults,
  parsePaperLength,
  readPaperSettings,
  splitPaperSections,
} from '../doc';
import { parseMarkdown, stringifyMarkdown } from '../markdown';

const settingsOf = (frontmatter: string, defaults?: Parameters<typeof readPaperSettings>[1]) =>
  readPaperSettings(parseMarkdown(`---\n${frontmatter}\n---\n\nText\n`), defaults);

describe('paper lengths and numbers', () => {
  it('reads each unit as points', () => {
    expect(parsePaperLength('1in')).toBe(72);
    expect(parsePaperLength('2.54cm')).toBe(72);
    expect(parsePaperLength('25.4 mm')).toBe(72);
    expect(parsePaperLength('-.5in')).toBe(-36);
    expect(parsePaperLength(24)).toBe(24);
    expect(parsePaperLength('24')).toBe(24);
  });

  it('refuses what is not a length', () => {
    for (const value of ['wide', '1em', '1in 2in', '', null, undefined, NaN, {}]) {
      expect(parsePaperLength(value)).toBeNull();
    }
  });

  it('writes a length the way a person would', () => {
    expect(formatPaperLength(72)).toBe('1in');
    expect(formatPaperLength(36)).toBe('0.5in');
    expect(formatPaperLength(13.8)).toBe('13.8pt');
  });

  it('counts in each format', () => {
    expect(formatPaperNumber(4, 'decimal')).toBe('4');
    expect(formatPaperNumber(4, 'lower-roman')).toBe('iv');
    expect(formatPaperNumber(1994, 'upper-roman')).toBe('MCMXCIV');
    expect(formatPaperNumber(2, 'lower-alpha')).toBe('b');
    // As Word counts after Z.
    expect(formatPaperNumber(27, 'upper-alpha')).toBe('AA');
    expect(formatPaperNumber(28, 'upper-alpha')).toBe('BB');
  });
});

describe('squisq-page-setup', () => {
  it('is what makes a document paged', () => {
    expect(hasPaperSettings(parseMarkdown('---\ntitle: A\n---\n\nText'))).toBe(false);
    expect(hasPaperSettings(parseMarkdown('Text'))).toBe(false);
    expect(hasPaperSettings(parseMarkdown('---\nsquisq-page-setup:\n  size: a4\n---\n'))).toBe(
      true,
    );
    expect(
      hasPaperSettings(parseMarkdown('---\nsquisq-paper-styles:\n  body: { size: 11pt }\n---\n')),
    ).toBe(true);
  });

  it('reads every setting', () => {
    const { setup, problems } = settingsOf(`squisq-page-setup:
  size: a4
  orientation: landscape
  margins: { top: 1in, left: 1.5in }
  header-distance: 0.25in
  line-numbers: { count: 28, pitch: 24pt }
  rules: { left: double, footer: single }
  pages: lower-roman
  start: 3
  header: 'Draft | {[page]}'
  first-header: none`);
    expect(problems).toEqual([]);
    expect(setup).toMatchObject({
      width: 841.9,
      height: 595.3,
      margins: { top: 72, right: 72, bottom: 72, left: 108 },
      headerDistance: 18,
      footerDistance: 36,
      lineNumbers: { count: 28, pitch: 24 },
      rules: { left: 'double', right: 'none', header: 'none', footer: 'single' },
      pages: 'lower-roman',
      start: 3,
      header: 'Draft | {[page]}',
      firstHeader: null,
    });
  });

  it('takes margins as CSS does', () => {
    expect(settingsOf('squisq-page-setup:\n  margins: 1in 0.5in').setup.margins).toEqual({
      top: 72,
      right: 36,
      bottom: 72,
      left: 36,
    });
  });

  it('takes the pitch of margin numbers from the body when none is given', () => {
    const { setup } = settingsOf(`squisq-page-setup:
  line-numbers: 25
squisq-paper-styles:
  body: { line: 26pt }`);
    expect(setup.lineNumbers).toEqual({ count: 25, pitch: 26 });
  });

  it('leaves out what it cannot read, and says so', () => {
    const { setup, problems } = settingsOf(`squisq-page-setup:
  size: enormous
  margins: wide
  colour: red`);
    expect(setup.width).toBe(612);
    expect(setup.margins.left).toBe(72);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain('size "enormous"');
    expect(problems[2]).toContain('no setting called "colour"');
  });

  it('comes back unchanged from being written', () => {
    const source = `---
squisq-page-setup:
  size: letter
  margins: { top: 1in, left: 1.5in }
---

Text
`;
    const again = parseMarkdown(stringifyMarkdown(parseMarkdown(source)));
    expect(readPaperSettings(again).setup).toEqual(readPaperSettings(parseMarkdown(source)).setup);
  });
});

describe('squisq-paper-styles', () => {
  it('reads every setting of a style', () => {
    const { styles, problems } = settingsOf(`squisq-paper-styles:
  body: { font: Georgia, size: 11pt, line: double, align: justify, first-line: 0.5in }
  notice: { bold: true, italic: true, underline: true, caps: true, color: "#336699", left: 1in, right: 1in, before: 6pt, after: 12pt, keep-with-next: true, keep-together: true, widows: false, page-break-before: true }`);
    expect(problems).toEqual([]);
    expect(styles.get('body')).toMatchObject({
      font: 'Georgia',
      size: 11,
      line: 25.3,
      align: 'justify',
      firstLine: 36,
    });
    expect(styles.get('notice')).toMatchObject({
      font: 'Georgia',
      bold: true,
      italic: true,
      underline: true,
      caps: true,
      color: '336699',
      left: 72,
      right: 72,
      before: 6,
      after: 12,
      firstLine: 0,
      keepWithNext: true,
      keepTogether: true,
      widows: false,
      pageBreakBefore: true,
    });
    expect(styles.custom).toEqual(['notice']);
    expect(styles.has('notice')).toBe(true);
    expect(styles.has('other')).toBe(false);
  });

  it('sets quotations at half the line of open text', () => {
    const { styles } = settingsOf('squisq-paper-styles:\n  body: { size: 12pt, line: 24pt }');
    expect(styles.get('body').after).toBe(0);
    expect(styles.get('quote').line).toBe(12);
    expect(styles.get('heading-1')).toMatchObject({ size: 12, line: 24, before: 0, after: 0 });
  });

  it('keeps a style in proportion when only its size changes', () => {
    const { styles } = settingsOf(
      'squisq-paper-styles:\n  body: { size: 10pt, line: 15pt }\n  notice: { size: 20pt }',
    );
    expect(styles.get('notice').line).toBe(30);
  });

  it('names a setting it cannot read', () => {
    const { problems } = settingsOf(`squisq-paper-styles:
  body: { size: big, number: roman, glow: true }
  Bad Name: { size: 12pt }`);
    expect(problems).toHaveLength(4);
    expect(problems.join('\n')).toMatch(/body's size "big"/);
    expect(problems.join('\n')).toMatch(/one of decimal/);
    expect(problems.join('\n')).toMatch(/no setting called "glow"/);
    expect(problems.join('\n')).toMatch(/"Bad Name" was left out/);
  });
});

describe('paper defaults', () => {
  const house = {
    page: { width: 595.3, height: 841.9, margins: { left: 90 } },
    styles: { body: { font: 'Georgia', size: 11 }, quote: { italic: true } },
  };

  it('fills what a document leaves open', () => {
    const { setup, styles } = settingsOf(
      `squisq-page-setup:
  margins: { top: 2in }
squisq-paper-styles:
  body: { size: 12pt }`,
      house,
    );
    expect(setup.width).toBe(595.3);
    expect(setup.margins).toEqual({ top: 144, right: 72, bottom: 72, left: 90 });
    expect(styles.get('body')).toMatchObject({ font: 'Georgia', size: 12 });
    expect(styles.get('quote').italic).toBe(true);
  });

  it('merges margins and styles setting by setting', () => {
    expect(
      mergePaperDefaults(house, {
        page: { margins: { right: 10 } },
        styles: { body: { size: 9 }, list: { left: 5 } },
      }),
    ).toEqual({
      page: { width: 595.3, height: 841.9, margins: { left: 90, right: 10 } },
      styles: { body: { font: 'Georgia', size: 9 }, quote: { italic: true }, list: { left: 5 } },
    });
  });
});

describe('sections', () => {
  const sectionsOf = (markdown: string) => {
    const doc = parseMarkdown(markdown);
    return splitPaperSections(doc.children, readPaperSettings(doc));
  };

  it('is one section when the document has none', () => {
    expect(sectionsOf('One\n\nTwo')).toHaveLength(1);
    expect(sectionsOf('')).toHaveLength(1);
  });

  it('starts again after each section, with its own settings over the document’s', () => {
    const sections = sectionsOf(`---
squisq-page-setup:
  size: a5
  start: 9
  first-header: none
---

Front

:::section{pages=lower-roman start=1 margins="2in"}
Inside
:::

Back
`);
    expect(sections.map(({ setup }) => setup.start)).toEqual([9, 1, null]);
    expect(sections.map(({ setup }) => setup.pages)).toEqual(['decimal', 'lower-roman', 'decimal']);
    expect(sections.map(({ setup }) => setup.margins.left)).toEqual([72, 144, 72]);
    expect(sections.every(({ setup }) => setup.width === 419.55)).toBe(true);
    // A first page is the document's, or a section's that says so.
    expect(sections[0]!.setup.firstHeader).toBeNull();
    expect(sections[2]!.setup.firstHeader).toBeUndefined();
  });

  it('makes no pages for notes that stand between sections', () => {
    expect(sectionsOf(':::section\nA[^1]\n:::\n\n[^1]: Note\n\n:::section\nB\n:::\n')).toHaveLength(
      2,
    );
  });
});
