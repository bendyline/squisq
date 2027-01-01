import { describe, expect, it } from 'vitest';
import {
  collectPaperSources,
  columnsOf,
  groupPaperSources,
  isPaperContainer,
  isPaperLeaf,
  outlinePaperHeadings,
  readColumnsBox,
  readPaperSettings,
} from '../doc';
import { extractPlainText, parseMarkdown } from '../markdown';
import type { MarkdownContainerDirective, MarkdownLeafDirective } from '../markdown';

const outlineOf = (styles: string, body: string) => {
  const doc = parseMarkdown(`---\nsquisq-paper-styles:\n${styles}\n---\n\n${body}`);
  return outlinePaperHeadings(doc, readPaperSettings(doc).styles);
};

describe('heading numbers', () => {
  it('counts each level in its own format', () => {
    const headings = outlineOf(
      '  heading-1: { number: upper-roman }\n  heading-2: { number: upper-alpha }',
      '# One\n\n## A\n\n## B\n\n# Two\n\n## C\n\n### Deep\n',
    );
    expect(headings.map(({ number }) => number)).toEqual(['I.', 'A.', 'B.', 'II.', 'A.', null]);
  });

  it('builds a number from other levels', () => {
    const headings = outlineOf(
      "  heading-1: { number: decimal, number-text: 'Part #:' }\n  heading-2: { number: lower-alpha, number-text: '#1.#2' }",
      '# One\n\n## A\n\n## B\n',
    );
    expect(headings.map(({ number }) => number)).toEqual(['Part 1:', '1.a', '1.b']);
  });

  it('leaves out what is marked, and the title of a contents table', () => {
    const headings = outlineOf(
      '  heading-1: { number: decimal }',
      '# Contents\n\n::toc\n\n# Preface {.unnumbered}\n\n# One\n\n# Hidden {.unlisted}\n',
    );
    expect(headings.map(({ number, unlisted }) => [number, unlisted])).toEqual([
      [null, true],
      [null, false],
      ['1.', false],
      ['2.', true],
    ]);
  });

  it('gives every heading an id of its own', () => {
    const headings = outlineOf(
      '  heading-1: {}',
      '# Notes\n\n# Notes\n\n# Other {#notes-2}\n\n:::section\n# Inside\n:::\n',
    );
    const ids = headings.map(({ id }) => id);
    expect(ids[0]).toBe('notes');
    expect(ids[2]).toBe('notes-2');
    expect(ids[3]).toBe('inside');
    expect(new Set(ids).size).toBe(4);
  });
});

describe(':::columns-box', () => {
  const boxOf = (markdown: string) => {
    const node = parseMarkdown(markdown).children[0]!;
    expect(isPaperContainer(node, 'columns-box')).toBe(true);
    return node as MarkdownContainerDirective;
  };
  const textOf = (columns: ReturnType<typeof columnsOf>) =>
    columns.map((column) => column.map((node) => extractPlainText(node)));

  it('parts columns at +++, with and without blank lines around it', () => {
    expect(textOf(columnsOf(boxOf(':::columns-box\nA\n\n+++\n\nB\n:::')))).toEqual([['A'], ['B']]);
    expect(textOf(columnsOf(boxOf(':::columns-box\nA\n+++\nB\n\nC\n:::')))).toEqual([
      ['A'],
      ['B', 'C'],
    ]);
  });

  it('keeps marks around the break, and +++ inside a line', () => {
    const columns = columnsOf(boxOf(':::columns-box\n**A** and\n+++\n*B* 1 +++ 2\n:::'));
    expect(textOf(columns)).toEqual([['A and'], ['B 1 +++ 2']]);
  });

  it('reads borders and widths', () => {
    const box = boxOf(':::columns-box{border="bottom right" widths="2 1"}\nA\n+++\nB\n:::');
    const settings = readColumnsBox(box, 2);
    expect(settings.border).toEqual({ top: false, right: true, bottom: true, left: false });
    expect(settings.widths[0]).toBeCloseTo(2 / 3);
    expect(readColumnsBox(box, 3).widths).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });
});

describe('sources', () => {
  const doc = parseMarkdown(`---
squisq-citation-kinds: { book: Books, report: Reports and papers }
---

See :cite[*River Law*, 3rd ed.]{#river kind=book} and :cite["A Note on Gauges"]{#gauges kind=report}.
Again :cite[River Law at 12]{#river}, and :cite[Zoning Code § 4]{#zoning full="Zoning Code" kind=statute}.
Also :cite[Plain source].
`);

  it('joins the places that cite one source', () => {
    const sources = collectPaperSources(doc);
    expect(sources.map(({ id, kind, plainText }) => [id, kind, plainText])).toEqual([
      ['river', 'book', 'River Law, 3rd ed.'],
      ['gauges', 'report', '"A Note on Gauges"'],
      ['zoning', 'statute', 'Zoning Code'],
      ['plain-source', null, 'Plain source'],
    ]);
    expect(sources[0]!.marks).toHaveLength(2);
  });

  const indexOf = (directive: string) => {
    const node = parseMarkdown(directive).children[0]! as MarkdownLeafDirective;
    expect(isPaperLeaf(node, 'citations')).toBe(true);
    return groupPaperSources(collectPaperSources(doc), node, doc.frontmatter).map(
      ({ label, sources }) => [label, sources.map(({ id }) => id)],
    );
  };

  it('lists them in the alphabet, without quotation marks', () => {
    expect(indexOf('::citations')).toEqual([[null, ['gauges', 'plain-source', 'river', 'zoning']]]);
  });

  it('groups them by kind, in the order the document gives', () => {
    expect(indexOf('::citations{group=kind}')).toEqual([
      ['Books', ['river']],
      ['Reports and papers', ['gauges']],
      ['Statute', ['zoning']],
      ['Other', ['plain-source']],
    ]);
  });

  it('can list one kind', () => {
    expect(indexOf('::citations{kind=book}')).toEqual([[null, ['river']]]);
  });
});
