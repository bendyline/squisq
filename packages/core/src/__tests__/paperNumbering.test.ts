import { describe, expect, it } from 'vitest';
import {
  blockListNumbering,
  checkPaperDocument,
  hasPaperSettings,
  listLevelNumber,
  outlinePaperHeadings,
  paperFrontmatter,
  parsePaperNumber,
  formatPaperNumber,
  readPaperSettings,
  withoutTypedNumbers,
  PAPER_NUMBER_FORMATS,
} from '../doc';
import { extractPlainText, findNodesByType, parseMarkdown, stringifyMarkdown } from '../markdown';
import type { MarkdownContainerDirective } from '../markdown';

const documentOf = (frontmatter: string, body: string) =>
  parseMarkdown(`---\n${frontmatter}\n---\n\n${body}`);

const printed = (frontmatter: string, body: string): string[] => {
  const doc = documentOf(frontmatter, body);
  const { styles } = readPaperSettings(doc);
  const shown = withoutTypedNumbers(doc, outlinePaperHeadings(doc, styles));
  return outlinePaperHeadings(shown, styles).map(({ number, text }) =>
    [number, text].filter((part) => part !== null).join(' '),
  );
};

const numbersOf = (frontmatter: string, body: string) => {
  const doc = documentOf(frontmatter, body);
  return outlinePaperHeadings(doc, readPaperSettings(doc).styles).map(({ number }) => number);
};

const LEVELS =
  '# a\n\n## b\n\n### c\n\n#### d\n\n##### e\n\n###### f\n\n## g\n\n### h\n\n# i\n\n## j\n';

describe('squisq-numbering', () => {
  it('numbers every level of headings by one scheme', () => {
    expect(numbersOf('squisq-numbering: outline', LEVELS)).toEqual(
      ['I.', 'A.', '1.', 'a.', 'i.', '(1)', 'B.', '1.', 'II.', 'A.'], //
    );
    expect(numbersOf('squisq-numbering: { headings: decimal }', LEVELS)).toEqual(
      ['1.', '1.1', '1.1.1', '1.1.1.1', '1.1.1.1.1', '1.1.1.1.1.1', '1.2', '1.2.1', '2.', '2.1'], //
    );
    expect(numbersOf('squisq-numbering:\n  headings: steps', LEVELS).slice(0, 4)).toEqual(
      ['1.', 'a.', 'i.', '1.'], //
    );
  });

  it('prints no number above the level it begins at, and begins again under each', () => {
    const body = '# Facts\n\n## a\n\n## b\n\n# Argument\n\n## c\n\n### d\n';
    expect(numbersOf('squisq-numbering:\n  headings: { scheme: outline, from: 2 }', body)).toEqual([
      null,
      'I.',
      'II.',
      null,
      'I.',
      'A.',
    ]);
    expect(numbersOf('squisq-numbering: { headings: { scheme: decimal, from: 2 } }', body)).toEqual(
      [null, '1.', '2.', null, '1.', '1.1'],
    );
  });

  it('makes a document paged, and gives way to a style that says otherwise', () => {
    expect(hasPaperSettings(documentOf('squisq-numbering: outline', 'Text'))).toBe(true);
    expect(
      numbersOf(
        "squisq-numbering: outline\nsquisq-paper-styles:\n  heading-1: { number-text: 'Part #:' }\n  heading-2: { number: none }",
        '# a\n\n## b\n\n### c\n',
      ),
    ).toEqual(['Part I:', null, '1.']);
  });

  it('numbers lists by how deep they stand, unless their style does', () => {
    const stylesOf = (frontmatter: string) =>
      readPaperSettings(documentOf(frontmatter, 'Text')).styles;
    const levels = (frontmatter: string) =>
      [0, 1, 2, 3].map((depth) => {
        const { number, numberText } = stylesOf(frontmatter).listNumber(depth);
        return numberText.replace('#', formatPaperNumber(2, number ?? 'decimal'));
      });
    expect(levels('squisq-numbering: { lists: steps }')).toEqual(['2.', 'b.', 'ii.', '2.']);
    expect(levels('squisq-numbering: { lists: outline }')).toEqual(['II.', 'B.', '2.', 'b.']);
    expect(levels('squisq-numbering: outline')).toEqual(['2.', '2.', '2.', '2.']);
    expect(
      levels(
        "squisq-numbering: { lists: steps }\nsquisq-paper-styles:\n  list: { number: lower-roman, number-text: '(#)' }",
      ),
    ).toEqual(['(ii)', '(ii)', '(ii)', '(ii)']);
  });

  it('numbers a single list by the block around it', () => {
    const doc = documentOf(
      "squisq-paper-styles:\n  points: { number: lower-alpha, number-text: '(#)' }\n  notice: { size: 9pt }",
      ':::style{name=points}\n:::\n\n:::style{name=points numbering=steps}\n:::\n\n:::style{name=notice}\n:::\n\n:::style{numbering=decimal}\n:::\n\n:::style{numbering=fancy}\n:::\n',
    );
    const { styles } = readPaperSettings(doc);
    const blocks = findNodesByType(doc, 'containerDirective') as MarkdownContainerDirective[];
    expect(blocks.map((block) => blockListNumbering(block, styles))).toEqual([
      { number: 'lower-alpha', numberText: '(#)' },
      'steps',
      null,
      'decimal',
      null,
    ]);
    expect(listLevelNumber('decimal', 3)).toEqual({ number: 'decimal', numberText: '#.' });
    expect(checkPaperDocument(doc).map(({ message }) => message)).toEqual([
      expect.stringContaining('numbering "fancy" was left out'),
    ]);
  });

  it('names what it cannot read', () => {
    const problems = checkPaperDocument(
      documentOf(
        'squisq-numbering:\n  headings: { scheme: fancy, from: 9, typed: maybe, color: red }\n  lists: fancier\n  tables: outline',
        '# One\n',
      ),
    ).map(({ message }) => message);
    expect(problems).toHaveLength(6);
    expect(problems.join('\n')).toMatch(
      /"fancy"[^]*"9"[^]*"maybe"[^]*"color"[^]*"fancier"[^]*"tables"/,
    );
    expect(
      checkPaperDocument(documentOf('squisq-numbering: 7', '# One\n')).map(({ code }) => code),
    ).toEqual(['paper-setting']);
  });

  it('can count without a number, and is written so', () => {
    const styles = {
      'heading-1': { number: 'decimal' as const, numberText: '' },
      'heading-2': { number: 'decimal' as const },
    };
    const frontmatter = paperFrontmatter({ styles });
    const doc = parseMarkdown(
      stringifyMarkdown({ ...parseMarkdown('# a\n\n## b\n\n# c\n\n## d\n'), frontmatter }),
    );
    const headings = outlinePaperHeadings(doc, readPaperSettings(doc).styles);
    expect(headings.map(({ number }) => number)).toEqual([null, '1.', null, '1.']);
    expect(headings.every(({ counted }) => counted)).toBe(true);
  });
});

describe('numbers typed by hand', () => {
  const OUTLINE = 'squisq-numbering: { headings: { scheme: outline, from: 2 } }';

  it('give way to the ones that are printed', () => {
    expect(
      printed(
        OUTLINE,
        '# ARGUMENT\n\n## I. The first claim\n\n### A. Its first part\n\n### B) Its second\n\n## III. The second claim\n\n### (a) One thing\n\n### (b) Another\n',
      ),
    ).toEqual([
      'ARGUMENT',
      'I. The first claim',
      'A. Its first part',
      'B. Its second',
      'II. The second claim',
      'A. One thing',
      'B. Another',
    ]);
  });

  it('give way in any form, whatever letters they are set in', () => {
    expect(
      printed(
        'squisq-numbering: decimal',
        '# 1\\. Scope\n\n## 1.1 *Who* reads this\n\n## **1.2.** Terms\n\n# **2. Method** in use\n',
      ),
    ).toEqual(['1. Scope', '1.1 Who reads this', '1.2 Terms', '2. Method in use']);
  });

  it('give way where a style numbers the heading, and where its level only counts', () => {
    expect(
      printed(
        'squisq-paper-styles:\n  heading-1: { number: upper-roman }',
        '# I. One\n\n# II. Two\n\n## 1. Under it\n',
      ),
    ).toEqual(['I. One', 'II. Two', '1. Under it']);
    expect(
      printed(OUTLINE, '# I. Introduction\n\n# II. Argument\n\n## A. Claim\n\n## B. Claim\n'),
    ).toEqual(['Introduction', 'Argument', 'I. Claim', 'II. Claim']);
  });

  it('are told from words that only look like them', () => {
    const same = (body: string) => {
      const doc = documentOf(OUTLINE, body);
      expect(
        withoutTypedNumbers(doc, outlinePaperHeadings(doc, readPaperSettings(doc).styles)),
      ).toBe(doc);
    };
    same('# a\n\n## A. Smith was told\n\n## The reply\n');
    same('# a\n\n## U.S. law applies\n\n## D. Jones agreed\n');
    same('# a\n\n## 2024. A year of change\n\n## 3.5 million people\n');
    same('# a\n\n## Mr. Ellis\n\n## I.\n\n## 1 harbor\n');
    same('# a\n\n## II. The second of them only\n');
    same('# a\n\n## I. Kept as typed {.unnumbered}\n\n## II. And this {.unnumbered}\n');
  });

  it('are found though a count goes on from another section, or skips one', () => {
    expect(
      printed(
        OUTLINE,
        '# One\n\n## 1. a\n\n## 2. b\n\n# Two\n\n## 3. c\n\n## Plain\n\n## 5. d\n\n# Three\n\n## B. Once\n\n## C. Twice\n',
      ),
    ).toEqual([
      'One',
      'I. a',
      'II. b',
      'Two',
      'I. c',
      'II. Plain',
      'III. d',
      'Three',
      'I. Once',
      'II. Twice',
    ]);
  });

  it('leave a lone letter alone, unless the same one is printed', () => {
    expect(printed(OUTLINE, '# a\n\n## b\n\n### A. The only point\n\n## A. Smith\n')).toEqual([
      'a',
      'I. b',
      'A. The only point',
      'II. A. Smith',
    ]);
  });

  it('leave links to their headings working, inside containers too', () => {
    const doc = documentOf(OUTLINE, ':::section\n# a\n\n> ## I. The claim\n\n## II. Other\n:::\n');
    const { styles } = readPaperSettings(doc);
    const before = outlinePaperHeadings(doc, styles);
    const after = outlinePaperHeadings(withoutTypedNumbers(doc, before), styles);
    expect(before[1]!.id).toBe('i-the-claim');
    expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
    expect(after.map(({ node }) => extractPlainText(node))).toEqual(['a', 'The claim', 'Other']);
    // What the author wrote is as it was.
    expect(extractPlainText(before[1]!.node)).toBe('I. The claim');
  });

  it('stay when the document says so', () => {
    const doc = documentOf(
      'squisq-numbering:\n  headings: { scheme: outline, typed: keep }',
      '# a',
    );
    expect(readPaperSettings(doc).numbering.headings).toEqual({
      scheme: 'outline',
      from: 1,
      typed: 'keep',
    });
  });
});

describe('numbers in words', () => {
  it('are read as they are written', () => {
    for (const format of PAPER_NUMBER_FORMATS) {
      for (const value of [1, 4, 9, 26, 27, 52, 88, 399]) {
        expect(parsePaperNumber(formatPaperNumber(value, format), format), format).toBe(value);
      }
    }
    expect(parsePaperNumber('IIII', 'upper-roman')).toBeNull();
    expect(parsePaperNumber('iv', 'upper-roman')).toBeNull();
    expect(parsePaperNumber('AB', 'upper-alpha')).toBeNull();
    expect(parsePaperNumber('', 'decimal')).toBeNull();
    expect(parsePaperNumber('0', 'decimal')).toBeNull();
  });
});
