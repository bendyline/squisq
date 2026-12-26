/**
 * Running headers and footers in imported PDFs: the detector on synthetic
 * lines, and a PDF this package exports read back.
 */

import { describe, it, expect } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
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

  it('takes a document with more text items than a call takes arguments', () => {
    const lines = Array.from({ length: 30 }, (_unused, index) =>
      line(
        Math.floor(index / 10),
        700 - (index % 10) * 20,
        ...Array.from({ length: 10_000 }, (_none, i): [string, number] => ['x', i]),
      ),
    );
    expect(detectRunningHeaderFooter(lines, 3).body).toHaveLength(30);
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
  async function importFourPagePdf(footer: (index: number) => string) {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let index = 0; index < 4; index += 1) {
      const page = pdf.addPage([WIDTH, HEIGHT]);
      const text = footer(index);
      page.drawText(`Body text for fixture page ${index + 1}.`, { x: 72, y: 400, font, size: 12 });
      page.drawText(text, {
        x: (WIDTH - font.widthOfTextAtSize(text, 12)) / 2,
        y: 30,
        font,
        size: 12,
      });
    }
    return pdfToMarkdownDoc(await pdf.save());
  }

  it.each(['Issue 4', 'Issue 04'])('preserves a literal %s footer', async (footer) => {
    const imported = await importFourPagePdf(() => footer);
    expect(imported.frontmatter?.['squisq-footer']).toBe(footer);
  });

  it('retains printed page numbers when they do not start at one', async () => {
    const imported = await importFourPagePdf((index) => `Page ${index + 7}`);
    expect(imported.frontmatter?.['squisq-footer']).toBeUndefined();
    const body = JSON.stringify(imported.children);
    for (let page = 7; page <= 10; page += 1) expect(body).toContain(`Page ${page}`);
  });

  it('still recognizes one-based Page X of Y footers', async () => {
    const imported = await importFourPagePdf((index) => `Page ${index + 1} of 4`);
    expect(imported.frontmatter?.['squisq-footer']).toBe('Page {[page]} of {[pages]}');
  });

  it.each([
    [0, 200],
    [-300, -792],
  ])('finds them on pages whose box starts at %i, %i', async (left, bottom) => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let number = 1; number <= 4; number += 1) {
      const page = pdf.addPage([WIDTH, HEIGHT]);
      page.setMediaBox(left, bottom, WIDTH, HEIGHT);
      const draw = (text: string, x: number, y: number) =>
        page.drawText(text, { x: left + x, y: bottom + y, font, size: 12 });
      draw('Acme Corp', 72, 760);
      draw(`Body text for fixture page ${number}.`, 72, 400);
      draw(`Page ${number} of 4`, 270, 30);
    }
    const imported = await pdfToMarkdownDoc(await pdf.save());
    expect(imported.frontmatter).toEqual({
      'squisq-header': 'Acme Corp |',
      'squisq-footer': 'Page {[page]} of {[pages]}',
    });
    expect(imported.children).toHaveLength(4);
  });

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
