/**
 * Tests for PDF export: markdownDocToPdf, docToPdf.
 *
 * Exports various MarkdownDocuments to PDF, then re-opens the
 * resulting ArrayBuffers with pdf-lib to verify structure/metadata.
 */

import { describe, it, expect, vi } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import type {
  MarkdownDocument,
  MarkdownHeading,
  MarkdownParagraph,
  MarkdownList,
  MarkdownListItem,
  MarkdownTable,
  MarkdownTableRow,
  MarkdownTableCell,
  MarkdownCodeBlock,
  MarkdownBlockquote,
  MarkdownThematicBreak,
  MarkdownText,
  MarkdownStrong,
  MarkdownEmphasis,
  MarkdownInlineCode,
  MarkdownLink,
} from '@bendyline/squisq/markdown';

import { markdownDocToPdf, docToPdf } from '../pdf/export';
import type { Doc } from '@bendyline/squisq/schemas';
import { pageContent } from './pdfFixtures';
import { PNG } from './pngFixture';

// ============================================
// Helpers
// ============================================

async function exportAndLoad(
  doc: MarkdownDocument,
  options?: Parameters<typeof markdownDocToPdf>[1],
) {
  const buffer = await markdownDocToPdf(doc, options);
  expect(buffer).toBeInstanceOf(ArrayBuffer);
  expect(buffer.byteLength).toBeGreaterThan(0);
  return PDFDocument.load(buffer);
}

/** Each piece of text a page (the first) draws, where, how large, and how wide. */
async function drawnText(markdown: string, font = StandardFonts.Helvetica) {
  const pdf = await exportAndLoad(parseMarkdown(markdown));
  return pageText(pdf.getPages()[0]!, font);
}

async function pageText(page: PDFPage, font = StandardFonts.Helvetica) {
  const metrics = await (await PDFDocument.create()).embedFont(font);
  return [
    ...pageContent(page).matchAll(
      / ([\d.]+) Tf[\s\S]*?1 0 0 1 ([\d.]+) (-?[\d.]+) Tm\s*<([0-9A-F]*)> Tj/g,
    ),
  ].map(([, points, x, y, hex]) => {
    const size = Number(points);
    const text = (hex!.match(/../g) ?? [])
      .map((byte) => String.fromCharCode(parseInt(byte, 16)))
      .join('');
    const width = [...text].reduce((sum, c) => sum + metrics.widthOfTextAtSize(c, size), 0);
    return { text, size, x: Number(x), y: Number(y), right: Number(x) + width };
  });
}

function text(value: string): MarkdownText {
  return { type: 'text', value };
}

// ============================================
// Basic Structure
// ============================================

describe('markdownDocToPdf', () => {
  it('produces a valid PDF for an empty document', async () => {
    const doc: MarkdownDocument = { type: 'document', children: [] };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('sets title and author metadata', async () => {
    const doc: MarkdownDocument = { type: 'document', children: [] };
    const pdf = await exportAndLoad(doc, { title: 'Test Title', author: 'Test Author' });
    expect(pdf.getTitle()).toBe('Test Title');
    expect(pdf.getAuthor()).toBe('Test Author');
  });

  it('renders a single paragraph', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [text('Hello, World!')],
        } as MarkdownParagraph,
      ],
    };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBe(1);
  });

  it('renders headings at various depths', async () => {
    const children: MarkdownHeading[] = [1, 2, 3, 4, 5, 6].map((d) => ({
      type: 'heading',
      depth: d as 1 | 2 | 3 | 4 | 5 | 6,
      children: [text(`Heading Level ${d}`)],
    }));
    const doc: MarkdownDocument = { type: 'document', children };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('renders inline formatting (bold, italic, code)', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [
            text('Normal '),
            { type: 'strong', children: [text('bold')] } as MarkdownStrong,
            text(' '),
            { type: 'emphasis', children: [text('italic')] } as MarkdownEmphasis,
            text(' '),
            { type: 'inlineCode', value: 'code' } as MarkdownInlineCode,
          ],
        } as MarkdownParagraph,
      ],
    };
    // Should not throw
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBe(1);
  });

  it('renders a clickable link annotation', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [
            text('See '),
            {
              type: 'link',
              url: 'https://example.com',
              children: [text('Example')],
            } as MarkdownLink,
          ],
        } as MarkdownParagraph,
      ],
    };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).node.Annots()?.size()).toBe(1);
  });

  it('does not create annotations for unsafe link schemes', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [
            {
              type: 'link',
              url: 'javascript:alert(1)',
              children: [text('Unsafe')],
            } as MarkdownLink,
          ],
        } as MarkdownParagraph,
      ],
    };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
  });

  it('renders unordered and ordered lists', async () => {
    const unordered: MarkdownList = {
      type: 'list',
      ordered: false,
      children: [
        {
          type: 'listItem',
          children: [{ type: 'paragraph', children: [text('Apple')] } as MarkdownParagraph],
        } as MarkdownListItem,
        {
          type: 'listItem',
          children: [{ type: 'paragraph', children: [text('Banana')] } as MarkdownParagraph],
        } as MarkdownListItem,
      ],
    };
    const ordered: MarkdownList = {
      type: 'list',
      ordered: true,
      children: [
        {
          type: 'listItem',
          children: [{ type: 'paragraph', children: [text('First')] } as MarkdownParagraph],
        } as MarkdownListItem,
        {
          type: 'listItem',
          children: [{ type: 'paragraph', children: [text('Second')] } as MarkdownParagraph],
        } as MarkdownListItem,
      ],
    };
    const doc: MarkdownDocument = { type: 'document', children: [unordered, ordered] };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('renders a code block', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'code',
          value: 'function hello() {\n  return "world";\n}',
        } as MarkdownCodeBlock,
      ],
    };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBe(1);
  });

  it('renders a blockquote', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'blockquote',
          children: [{ type: 'paragraph', children: [text('Quoted text')] } as MarkdownParagraph],
        } as MarkdownBlockquote,
      ],
    };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBe(1);
  });

  it('renders a table', async () => {
    const row = (cells: string[], isHeader: boolean): MarkdownTableRow => ({
      type: 'tableRow',
      children: cells.map(
        (c) =>
          ({
            type: 'tableCell',
            isHeader,
            children: [text(c)],
          }) as MarkdownTableCell,
      ),
    });

    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'table',
          children: [
            row(['Name', 'Age', 'City'], true),
            row(['Alice', '30', 'NYC'], false),
            row(['Bob', '25', 'LA'], false),
          ],
        } as MarkdownTable,
      ],
    };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('renders a thematic break', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        { type: 'paragraph', children: [text('Before')] } as MarkdownParagraph,
        { type: 'thematicBreak' } as MarkdownThematicBreak,
        { type: 'paragraph', children: [text('After')] } as MarkdownParagraph,
      ],
    };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBe(1);
  });

  it('uses A4 page size when specified', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [{ type: 'paragraph', children: [text('A4 page')] } as MarkdownParagraph],
    };
    const pdf = await exportAndLoad(doc, { pageSize: 'a4' });
    const page = pdf.getPage(0);
    const { width, height } = page.getSize();
    // A4 is approximately 595 × 842
    expect(width).toBeCloseTo(595.28, 0);
    expect(height).toBeCloseTo(841.89, 0);
  });

  it('paginates long documents', async () => {
    const children: MarkdownParagraph[] = [];
    // Each paragraph is a few lines — 100 paragraphs should overflow a page
    for (let i = 0; i < 100; i++) {
      children.push({
        type: 'paragraph',
        children: [text(`Paragraph number ${i + 1}. This is some body text to fill the page.`)],
      });
    }
    const doc: MarkdownDocument = { type: 'document', children };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBeGreaterThan(1);
  });

  it('handles nested lists', async () => {
    const inner: MarkdownList = {
      type: 'list',
      ordered: false,
      children: [
        {
          type: 'listItem',
          children: [{ type: 'paragraph', children: [text('Nested item')] } as MarkdownParagraph],
        } as MarkdownListItem,
      ],
    };
    const outer: MarkdownList = {
      type: 'list',
      ordered: false,
      children: [
        {
          type: 'listItem',
          children: [
            { type: 'paragraph', children: [text('Outer item')] } as MarkdownParagraph,
            inner,
          ],
        } as MarkdownListItem,
      ],
    };
    const doc: MarkdownDocument = { type: 'document', children: [outer] };
    const pdf = await exportAndLoad(doc);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
  });
});

// ============================================
// docToPdf convenience wrapper
// ============================================

describe('docToPdf', () => {
  it('converts a Doc object to PDF', async () => {
    const doc: Doc = {
      articleId: 'test-article',
      duration: 3,
      audio: { segments: [] },
      blocks: [
        {
          id: 'block-1',
          startTime: 0,
          duration: 3,
          audioSegment: 0,
          template: 'title',
        },
      ],
    };
    const buffer = await docToPdf(doc);
    expect(buffer).toBeInstanceOf(ArrayBuffer);
    expect(buffer.byteLength).toBeGreaterThan(0);
  });
});

// ============================================
// Unencodable Characters (regression)
// ============================================

describe('markdownDocToPdf with characters outside WinAnsi', () => {
  /** Emoji + CJK + Cyrillic + arrows across every text-bearing block type. */
  function nastyDoc(): MarkdownDocument {
    return {
      type: 'document',
      children: [
        {
          type: 'heading',
          depth: 1,
          children: [text('Status \u{1F600} — “ready”')],
        } as MarkdownHeading,
        {
          type: 'paragraph',
          children: [
            text('Cyrillic Жизнь, CJK 中文, arrow → done. '),
            { type: 'strong', children: [text('Ещё \u{1F680}')] } as MarkdownStrong,
            { type: 'inlineCode', value: 'ключ → значение' } as MarkdownInlineCode,
          ],
        } as MarkdownParagraph,
        {
          type: 'code',
          value: 'const emoji = "\u{1F600}";\n\tconst 中文 = "value";',
        } as MarkdownCodeBlock,
        {
          type: 'blockquote',
          children: [{ type: 'paragraph', children: [text('引用 — quoted \u{1F4A1}')] }],
        } as MarkdownBlockquote,
        {
          type: 'list',
          ordered: false,
          children: [
            {
              type: 'listItem',
              children: [{ type: 'paragraph', children: [text('Пункт → один')] }],
            },
          ],
        } as MarkdownList,
        {
          type: 'table',
          children: [
            {
              type: 'tableRow',
              children: [
                { type: 'tableCell', isHeader: true, children: [text('列 \u{1F4CA}')] },
                { type: 'tableCell', isHeader: true, children: [text('Значение')] },
              ],
            },
            {
              type: 'tableRow',
              children: [
                { type: 'tableCell', children: [text('中文 → x')] },
                { type: 'tableCell', children: [text('\u{1F44D}')] },
              ],
            },
          ],
        } as MarkdownTable,
      ],
    };
  }

  it('resolves instead of throwing, and produces a real PDF', async () => {
    // The bug: pdf-lib throws `WinAnsi cannot encode "…"`, so ONE emoji
    // anywhere failed the whole conversion.
    const buffer = await markdownDocToPdf(nastyDoc(), { onWarning: () => {} });

    expect(buffer).toBeInstanceOf(ArrayBuffer);
    expect(buffer.byteLength).toBeGreaterThan(1000);

    const loaded = await PDFDocument.load(buffer);
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('survives a literal tab and an embedded newline in author text', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        { type: 'paragraph', children: [text('col1\tcol2\nsecond line')] } as MarkdownParagraph,
      ],
    };
    await expect(markdownDocToPdf(doc)).resolves.toBeInstanceOf(ArrayBuffer);
  });

  it('draws every character of it with the bundled fonts, replacing nothing', async () => {
    const warnings: string[] = [];
    await markdownDocToPdf(nastyDoc(), { onWarning: (m) => warnings.push(m) });

    // DejaVu draws the Cyrillic and arrows, Noto Emoji the emoji, and Noto
    // Sans SC the CJK.
    expect(warnings).toEqual([]);
  });

  it('warns exactly once per export through the onWarning channel', async () => {
    const warnings: string[] = [];
    const doc = nastyDoc();
    // Thai is in none of the bundled fonts, here twice.
    doc.children.push(
      { type: 'paragraph', children: [text('ภาษาไทย')] } as MarkdownParagraph,
      { type: 'paragraph', children: [text('สวัสดี')] } as MarkdownParagraph,
    );
    await markdownDocToPdf(doc, { onWarning: (m) => warnings.push(m) });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('character(s)');
    expect(warnings[0]).toContain('such as Thai or Devanagari');
    expect(warnings[0]).not.toMatch(/"[ЖЕё→中\u{1F600}]"/u);
  });

  it('names the missing Unicode font when the caller turns it off', async () => {
    const warnings: string[] = [];
    await markdownDocToPdf(nastyDoc(), {
      unicodeFonts: false,
      onWarning: (m) => warnings.push(m),
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('embedded Unicode font');
  });

  it('stays silent for documents the standard fonts can render', async () => {
    const warnings: string[] = [];
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [text('Café — “smart quotes”, en–dash, ellipsis… €5 ™')],
        } as MarkdownParagraph,
      ],
    };
    await markdownDocToPdf(doc, { onWarning: (m) => warnings.push(m) });
    expect(warnings).toEqual([]);
  });

  it('falls back to console.warn when no onWarning is supplied', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const doc = nastyDoc();
      doc.children.push({ type: 'paragraph', children: [text('ภาษาไทย')] } as MarkdownParagraph);
      await markdownDocToPdf(doc);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(String(spy.mock.calls[0]![0])).toContain('PDF export replaced');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('PDF export — images resized in the editor', () => {
  it('draws an <img> the editor wrote at the size it was given', async () => {
    // The editor saves a resized image as raw HTML; it used to print as code.
    const pdf = await exportAndLoad(
      parseMarkdown('Before.\n\n<img alt="Shot" src="shot.png" width="192">\n\nAfter.'),
      { images: new Map([['shot.png', { data: PNG, contentType: 'image/png' }]]) },
    );
    // 192 CSS px is 144 pt; the 1×1 picture keeps its square shape.
    expect(pageContent(pdf.getPages()[0]!)).toMatch(/\b144 0 0 144 [\d.]+ [\d.]+ cm\b/);
  });
});

describe('word spacing', () => {
  it('advances by the width it draws, so kerned words keep their spaces', async () => {
    // pdf-lib draws the standard fonts without kerning but measured them with
    // it, so "Type" ended before its glyphs did and the space after it was
    // drawn inside the word ("Typeto").
    const shows = await drawnText('Type to add text.');
    const word = shows.findIndex((show) => show.text === 'Type');
    expect(word).toBeGreaterThanOrEqual(0);
    const { size, x } = shows[word]!;
    expect(shows[word + 1]?.text).toBe(' ');

    const helvetica = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const drawn = [...'Type'].reduce((sum, c) => sum + helvetica.widthOfTextAtSize(c, size), 0);
    // The kerned measure is visibly shorter, so the two cannot be confused.
    expect(helvetica.widthOfTextAtSize('Type', size)).toBeLessThan(drawn - 0.5);
    expect(shows[word + 1]!.x - x).toBeCloseTo(drawn, 2);
  });
});

describe('tables and long words', () => {
  const TABLE = [
    '| Name | Value | Notes |',
    '| --- | --- | --- |',
    '| beta | 2 | second row<br>continued |',
    '| superlongunbrokentoken-1792190847694-abcdefghijklmnopqrstuvwxyz-abcdefghijklmnopqrstuvwxyz | 3 | third row |',
  ].join('\n');

  it('breaks the line at a <br> in a table cell instead of printing the tag', async () => {
    const shows = await drawnText(TABLE);
    expect(shows.some((show) => show.text.includes('<br'))).toBe(false);
    const second = shows.find((show) => show.text === 'second')!;
    const continued = shows.find((show) => show.text === 'continued')!;
    expect(continued.x).toBeCloseTo(second.x, 2);
    expect(continued.y).toBeLessThan(second.y);
  });

  it('keeps a long unbroken token inside its column', async () => {
    const shows = await drawnText(TABLE);
    const three = shows.find((show) => show.text === '3')!;
    const token =
      'superlongunbrokentoken-1792190847694-abcdefghijklmnopqrstuvwxyz-abcdefghijklmnopqrstuvwxyz';
    const pieces = shows.filter((show) => show.text.length > 5 && token.includes(show.text));
    // The token wraps onto more than one line, and none of it reaches the
    // Value column, where it used to overprint the "3".
    expect(new Set(pieces.map((show) => show.y)).size).toBeGreaterThan(1);
    for (const piece of pieces) expect(piece.right).toBeLessThan(three.x);
  });

  it('sizes columns to their content', async () => {
    const shows = await drawnText(TABLE);
    const value = shows.find((show) => show.text === 'Value')!;
    const notes = shows.find((show) => show.text === 'Notes')!;
    // Letter page, 72pt margins: an equal share would be 156pt.
    expect(notes.x - value.x).toBeLessThan(100);
  });

  it('wraps a long URL at the margin instead of running off the page', async () => {
    const url = `https://example.com/${'segment/'.repeat(20)}end`;
    const shows = await drawnText(`Paragraph: ${url}`);
    expect(shows.length).toBeGreaterThan(2);
    for (const show of shows) expect(show.right).toBeLessThanOrEqual(612 - 72 + 0.01);
  });

  const LONG_LINE = `    const total = ${'price + '.repeat(17)}tax;`;
  it.each([
    ['a code block', '```js\n', '\n```'],
    ['a math block', '$$\n', '\n$$'],
    ['an HTML block', '<div>\n', '\n</div>'],
  ])('wraps a long line of %s at the margin, keeping every character', async (_, open, close) => {
    for (const line of [LONG_LINE, `    ${'x'.repeat(200)}`]) {
      const shows = await drawnText(`${open}${line}\nend${close}`, StandardFonts.Courier);
      for (const show of shows) expect(show.right).toBeLessThanOrEqual(612 - 72 + 0.01);
      const drawn = shows.map((show) => show.text).join('');
      expect(drawn).toContain(`${line.trimEnd()}end`);
      // The rows after the first are lines of their own.
      expect(new Set(shows.map((show) => show.y)).size).toBe(shows.length);
    }
  });

  it('carries a table row taller than a page over to the next pages', async () => {
    const lines = Array.from({ length: 120 }, (_unused, i) => `L${i + 1}.`);
    const pdf = await exportAndLoad(
      parseMarkdown(`Before.\n\n| A | B |\n| --- | --- |\n| ${lines.join('<br>')} | side |`),
    );
    const drawn = (await Promise.all(pdf.getPages().map((page) => pageText(page)))).flat();
    expect(drawn.map((show) => show.text).filter((text) => /^L\d+\.$/.test(text))).toEqual(lines);
    for (const show of drawn) expect(show.y).toBeGreaterThanOrEqual(72);
    expect(pdf.getPageCount()).toBe(3);
  });

  it('draws the name of a mention and the note of a reference-style image', async () => {
    const lineOf = async (markdown: string, font: StandardFonts) =>
      (await drawnText(markdown, font)).map((show) => show.text).join('');
    expect(await lineOf('Hi @[Jane](user:jane)!', StandardFonts.Helvetica)).toContain('Hi @Jane!');
    expect(
      await lineOf('![Our logo][l]\n\n[l]: logo.png\n', StandardFonts.HelveticaOblique),
    ).toContain('[Image: Our logo]');
  });

  it('prints the label of a directive container in bold above its content', async () => {
    const markdown = ':::details[Ending]\nThe end.\n:::';
    const textIn = async (font: StandardFonts) =>
      (await drawnText(markdown, font)).map((show) => show.text).join('');
    expect(await textIn(StandardFonts.HelveticaBold)).toContain('Ending');
    expect(await textIn(StandardFonts.Helvetica)).toContain('The end.');
  });

  it('gives a reference-style link its target', async () => {
    const pdf = await exportAndLoad(parseMarkdown('[guide][g]\n\n[g]: https://example.com/guide'));
    expect(pdf.getPage(0).node.Annots()?.size()).toBe(1);
  });

  it('makes a link in a table cell clickable', async () => {
    const pdf = await exportAndLoad(
      parseMarkdown('| Site |\n| --- |\n| [Example](https://example.com) |'),
    );
    expect(pdf.getPage(0).node.Annots()?.size()).toBe(1);
  });

  it('aligns the cells of a column as the Markdown says', async () => {
    const shows = await drawnText(
      '| wide | centre | amount |\n| --- | :-: | --: |\n| a | b | 5 |\n| c | d | 12,500 |',
    );
    const at = (text: string) => shows.find((show) => show.text === text)!;
    expect(at('a').x).toBeCloseTo(at('c').x, 2);
    expect(at('5').right).toBeCloseTo(at('12,500').right, 2);
    // Letter page, 72pt margins, 6pt of cell padding.
    expect(at('5').right).toBeCloseTo(612 - 72 - 6, 2);
    expect(at('b').x + at('b').right).toBeCloseTo(at('d').x + at('d').right, 2);
    expect(at('b').x).toBeGreaterThan(at('a').x + 50);
  });

  it.each([
    ['a paragraph', 'H<sub>2</sub>O x<sup>3</sup> `code`'],
    ['a table cell', '| a |\n| --- |\n| H<sub>2</sub>O x<sup>3</sup> `code` |'],
  ])('sets smaller text of %s on, below or above one baseline', async (_, markdown) => {
    const shows = await drawnText(markdown);
    const baseline = (text: string) => shows.find((show) => show.text === text)!.y;
    expect(baseline('2')).toBeLessThan(baseline('O'));
    expect(baseline('3')).toBeGreaterThan(baseline('x'));
    expect(baseline('code')).toBeCloseTo(baseline('O'), 2);
  });
});

describe('inline code', () => {
  it('is bold inside bold text and struck out inside struck-out text', async () => {
    const pdf = await exportAndLoad(parseMarkdown('**`strong`** ~~`gone`~~'));
    const page = pdf.getPages()[0]!;
    const content = pageContent(page);
    expect(content).toMatch(/\/Courier-Bold-\S+ [\d.]+ Tf/);
    const gone = (await pageText(page, StandardFonts.Courier)).find(
      (show) => show.text === 'gone',
    )!;
    const line = content
      .match(/([\d.]+) ([\d.]+) m\s+([\d.]+) \2 l\s+S/)!
      .slice(1)
      .map(Number);
    expect(line[0]).toBeCloseTo(gone.x, 2);
    expect(line[2]).toBeCloseTo(gone.right, 2);
    expect(line[1]).toBeGreaterThan(gone.y);
    expect(line[1]).toBeLessThan(gone.y + gone.size);
  });
});
