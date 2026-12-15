/**
 * Running headers and footers in imported PDFs: the detector on synthetic
 * lines, and a PDF this package exports read back.
 */

import { describe, it, expect } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { detectRunningHeaderFooter, type RunningLineCandidate } from '../pdf/runningLines';
import { markdownDocToPdf } from '../pdf/export';
import { pdfToMarkdownDoc } from '../pdf/import';

const WIDTH = 612;
const HEIGHT = 792;

function line(page: number, y: number, ...items: Array<[string, number]>): RunningLineCandidate {
  return {
    page,
    y,
    fontSize: 10,
    items: items.map(([str, x]) => ({ str, x, width: str.length * 5 })),
    pageWidth: WIDTH,
    pageHeight: HEIGHT,
  };
}

/** `pages` pages: a header, a body line, a footer with the page number. */
function document(pages: number): RunningLineCandidate[] {
  return Array.from({ length: pages }, (_unused, page) => [
    line(page, 760, ['Acme Corp', 72], ['Q3 Review', 480]),
    line(page, 400, [`Body text on page ${page + 1}`, 72]),
    line(page, 30, [`Page ${page + 1} of ${pages}`, 280]),
  ]).flat();
}

describe('detectRunningHeaderFooter', () => {
  it('takes a repeated top and bottom line out of the body as zones', () => {
    const result = detectRunningHeaderFooter(document(5), 5);
    expect(result.header).toBe('Acme Corp | Q3 Review');
    expect(result.footer).toBe('Page {[page]} of {[pages]}');
    expect(result.body.map((l) => l.items[0].str)).toEqual([
      'Body text on page 1',
      'Body text on page 2',
      'Body text on page 3',
      'Body text on page 4',
      'Body text on page 5',
    ]);
  });

  it('leaves a short document alone', () => {
    const lines = document(2);
    expect(detectRunningHeaderFooter(lines, 2)).toEqual({ body: lines });
  });

  it('leaves a repeated line away from the page edge in the body', () => {
    const lines = Array.from({ length: 4 }, (_unused, page) => line(page, 400, ['Note', 72]));
    expect(detectRunningHeaderFooter(lines, 4)).toEqual({ body: lines });
  });

  it('needs the line on most pages', () => {
    const lines = [
      ...document(6).filter((l) => l.y !== 30),
      line(0, 30, ['Draft', 280]),
      line(1, 30, ['Draft', 280]),
    ];
    const result = detectRunningHeaderFooter(lines, 6);
    expect(result.footer).toBeUndefined();
    expect(result.body.some((l) => l.items[0].str === 'Draft')).toBe(true);
  });

  it('escapes Markdown in the running text', () => {
    const lines = Array.from({ length: 3 }, (_unused, page) => [
      line(page, 400, ['Body', 72]),
      line(page, 30, ['A | *B*', 280]),
    ]).flat();
    expect(detectRunningHeaderFooter(lines, 3).footer).toBe('A \\| \\*B\\*');
  });
});

describe('PDF import of running headers and footers', () => {
  it('reads back the header and footer a squisq PDF draws', async () => {
    const filler = Array.from({ length: 140 }, (_unused, i) => `Filler line ${i + 1}.`).join(
      '\n\n',
    );
    const source = parseMarkdown(
      `---\nsquisq-header: Acme | Q3\nsquisq-footer: "Page {[page]} of {[pages]}"\n---\n\n${filler}\n`,
    );
    const imported = await pdfToMarkdownDoc(await markdownDocToPdf(source));
    expect(imported.frontmatter).toEqual({
      'squisq-header': 'Acme | Q3',
      'squisq-footer': 'Page {[page]} of {[pages]}',
    });
    // The body keeps its text (uniform filler lines may read as a table) and
    // loses the running lines.
    const text = JSON.stringify(imported.children);
    expect(text).not.toContain('Acme');
    expect(text).not.toContain('Page');
    expect(text).toContain('140.');
  });
});
