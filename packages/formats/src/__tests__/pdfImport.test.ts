/**
 * Tests for PDF import: pdfToMarkdownDoc, pdfToDoc.
 *
 * Builds PDFs with pdf-lib (adding known text), then imports them
 * via pdfToMarkdownDoc and inspects the resulting MarkdownDocument.
 *
 * NOTE: pdfjs-dist text extraction quality depends on the environment.
 * Standard fonts embedded by pdf-lib should produce readable text items.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import UPNG from '@pdf-lib/upng';

import { pdfToContainer, pdfToMarkdownDoc, pdfToDoc, insertImageBlocks } from '../pdf/import';
import type { ExtractedImage } from '../pdf/import';
import { markdownDocToPdf } from '../pdf/export';
import * as pdfjs from '../pdf/pdfjs';
import { pages, save, stream, toBytes } from './pdfFixtures';
import type {
  MarkdownHeading,
  MarkdownBlockNode,
  MarkdownCodeBlock,
  MarkdownDocument,
  MarkdownList,
  MarkdownListItem,
  MarkdownParagraph,
} from '@bendyline/squisq/markdown';
import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';

/** Structural shape shared by all markdown node types, for recursive walkers. */
type TreeNode = { type: string; value?: string; children?: TreeNode[] };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ============================================
// Helpers
// ============================================

/**
 * Create a simple PDF buffer with text drawn at specified sizes/positions.
 */
async function buildSimplePdf(
  lines: Array<{ text: string; x: number; y: number; fontSize: number; fontName?: string }>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]); // Letter

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const mono = await doc.embedFont(StandardFonts.Courier);

  for (const line of lines) {
    let font = regular;
    const fName = line.fontName?.toLowerCase() ?? '';
    if (fName.includes('bold')) font = bold;
    else if (fName.includes('italic') || fName.includes('oblique')) font = italic;
    else if (fName.includes('courier') || fName.includes('mono')) font = mono;

    page.drawText(line.text, {
      x: line.x,
      y: line.y,
      size: line.fontSize,
      font,
      color: rgb(0, 0, 0),
    });
  }

  return doc.save();
}

function flatText(node: MarkdownBlockNode | MarkdownListItem): string {
  const parts: string[] = [];
  function walk(n: TreeNode) {
    if (n.type === 'text' && n.value) parts.push(n.value);
    if (n.value && n.type === 'code') parts.push(n.value);
    if (n.value && n.type === 'inlineCode') parts.push(n.value);
    if (n.children) for (const c of n.children) walk(c);
  }
  walk(node);
  return parts.join('');
}

const listsOf = (md: MarkdownDocument): MarkdownList[] =>
  md.children.filter((node): node is MarkdownList => node.type === 'list');

// ============================================
// Basic Import
// ============================================

describe('grouping text into lines', () => {
  /** Import one page that holds a word at each of `heights`. */
  async function importWordsAt(heights: readonly number[]): Promise<MarkdownDocument> {
    const module = await pdfjs.loadPdfjs();
    const items = heights.map((y, i) => ({
      str: `w${i}`,
      transform: [12, 0, 0, 12, 10 + i * 40, y],
      width: 20,
      height: 12,
      fontName: 'f',
    }));
    const page = {
      view: [0, 0, 612, 792],
      getTextContent: async () => ({ items, styles: {} }),
      getAnnotations: async () => [],
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
      commonObjs: { has: () => false, get: () => undefined },
      objs: { has: () => false, get: () => undefined },
      cleanup: () => undefined,
    };
    const pdf = { numPages: 1, getPage: async () => page };
    vi.spyOn(pdfjs, 'loadPdfjs').mockResolvedValue({
      ...module,
      OPS: module.OPS,
      getDocument: () => ({ promise: Promise.resolve(pdf) }) as never,
    });
    return pdfToMarkdownDoc(new Uint8Array([1]));
  }

  it('joins words less than two points apart, with the line that began first', async () => {
    // 101.5 lies near the lines at 100 and at 103: it belongs to the one begun first.
    const text = stringifyMarkdown(await importWordsAt([103, 100, 101.5, 104.5]));
    expect(text.replace(/\s+/g, ' ').trim()).toContain('w0 w2 w3 ');
  });

  it('groups very many lines in reasonable time', async () => {
    const started = performance.now();
    await importWordsAt(Array.from({ length: 150_000 }, (_, i) => i * 3));
    expect(performance.now() - started).toBeLessThan(5_000);
  }, 30_000);
});

describe('pdfToMarkdownDoc', () => {
  // PDF.js cold-loading and fake-worker startup can exceed Vitest's 5s default,
  // and has occasionally crossed 30s when the Windows CI runner is saturated
  // by the full parallel test suite.
  it('returns an empty document for a blank PDF', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const buffer = await doc.save();

    const md = await pdfToMarkdownDoc(buffer);
    expect(md.type).toBe('document');
    expect(md.children.length).toBe(0);
  }, 60_000);

  it("leaves the caller's bytes intact", async () => {
    // pdf.js transfers the typed array it parses to its worker, detaching the
    // buffer. Passing the caller's bytes straight through emptied them, so a
    // host saving the original PDF after the import wrote zero bytes.
    const bytes = await buildSimplePdf([{ text: 'Keep me', x: 72, y: 700, fontSize: 11 }]);
    const length = bytes.byteLength;
    const asArrayBuffer = bytes.slice().buffer;

    await pdfToMarkdownDoc(bytes);
    await pdfToContainer(asArrayBuffer);

    expect(bytes.byteLength).toBe(length);
    expect(asArrayBuffer.byteLength).toBe(length);
  }, 60_000);

  it('imports a single paragraph', async () => {
    const buffer = await buildSimplePdf([{ text: 'Hello World', x: 72, y: 700, fontSize: 11 }]);
    const md = await pdfToMarkdownDoc(buffer);
    expect(md.children.length).toBeGreaterThanOrEqual(1);

    // The first block should contain "Hello World"
    const allText = md.children.map(flatText).join(' ');
    expect(allText).toContain('Hello');
    expect(allText).toContain('World');
  });

  it('detects a heading by font size', async () => {
    const buffer = await buildSimplePdf([
      { text: 'Big Title', x: 72, y: 700, fontSize: 24 },
      { text: 'Body text here.', x: 72, y: 660, fontSize: 11 },
    ]);
    // Provide explicit bodyFontSize — with only 2 lines auto-detection
    // picks the first seen size (24) which masks the heading.
    const md = await pdfToMarkdownDoc(buffer, { bodyFontSize: 11 });

    // Find heading block
    const headings = md.children.filter((c) => c.type === 'heading');
    expect(headings.length).toBeGreaterThanOrEqual(1);
    if (headings.length > 0) {
      const h = headings[0] as MarkdownHeading;
      expect(h.depth).toBeLessThanOrEqual(2);
      expect(flatText(h)).toContain('Title');
    }
  });

  it('reads bold and italic from the names of the fonts', async () => {
    const at = (text: string, x: number, y: number, fontName?: string) => ({
      ...{ text, x, y, fontSize: 11 },
      fontName,
    });
    const buffer = await buildSimplePdf([
      at('The first line is plain, and then', 72, 700),
      at('some words', 230, 700, 'Helvetica-Bold'),
      at('stay bold', 72, 686, 'Helvetica-Bold'),
      at('before others', 122, 686),
      at('lean over.', 194, 686, 'Helvetica-Oblique'),
    ]);
    expect(stringifyMarkdown(await pdfToMarkdownDoc(buffer)).trim()).toBe(
      'The first line is plain, and then **some words stay bold** before others *lean over.*',
    );
  });

  it('gives back the marks of an exported document', async () => {
    const markdown = [
      '# A plain title',
      'With **bold**, *italic*, ***both*** and `code words`, and un**break**able ones.',
      '> A quote with an *important* word.',
      '- An item with **bold — and `code`**\n\n- Another',
      '1. An *italic* item\n\n2. Another',
      '| Name | Value |\n| ---- | ----- |\n| *a*  | **1** |\n| b    | 2     |',
    ].join('\n\n');
    const pdf = await markdownDocToPdf(parseMarkdown(markdown));
    expect(stringifyMarkdown(await pdfToMarkdownDoc(pdf)).trim()).toBe(markdown);
  });

  it('takes no mark from the way a whole heading, quote or document is set', async () => {
    const quote = await buildSimplePdf([
      ...[700, 686, 672].map((y) => ({ text: 'Upright words.', x: 72, y, fontSize: 11 })),
      { text: 'Said once,', x: 110, y: 640, fontSize: 11, fontName: 'Helvetica-Oblique' },
      { text: 'said twice.', x: 110, y: 626, fontSize: 11, fontName: 'Helvetica-Oblique' },
    ]);
    const title = { text: 'Big Title', x: 72, y: 700, fontSize: 24, fontName: 'Helvetica-Bold' };
    const heading = await buildSimplePdf([title, { ...title, text: 'Body', y: 660, fontSize: 11 }]);
    const heavy = await buildSimplePdf([{ ...title, text: 'All of it is bold.', fontSize: 11 }]);
    const read = async (bytes: Uint8Array) =>
      stringifyMarkdown(await pdfToMarkdownDoc(bytes, { bodyFontSize: 11 }));
    for (const bytes of [quote, heading, heavy]) expect(await read(bytes)).not.toMatch(/[*]/);
  });

  it('detects monospace text as inline code', async () => {
    const buffer = await buildSimplePdf([
      { text: 'const x = 1;', x: 72, y: 700, fontSize: 10, fontName: 'Courier' },
    ]);
    const md = await pdfToMarkdownDoc(buffer);
    expect(md.children.length).toBeGreaterThanOrEqual(1);

    // Monospace lines should become code blocks or inline code
    function hasCode(node: TreeNode): boolean {
      if (node.type === 'code' || node.type === 'inlineCode') return true;
      if (node.children) return node.children.some(hasCode);
      return false;
    }
    expect(md.children.some(hasCode)).toBe(true);
  });

  it('detects consecutive monospace lines as a code block', async () => {
    const buffer = await buildSimplePdf([
      { text: 'function hello() {', x: 72, y: 700, fontSize: 10, fontName: 'Courier' },
      { text: '  return 42;', x: 72, y: 686, fontSize: 10, fontName: 'Courier' },
      { text: '}', x: 72, y: 672, fontSize: 10, fontName: 'Courier' },
    ]);
    const md = await pdfToMarkdownDoc(buffer);

    const codeBlocks = md.children.filter((c) => c.type === 'code');
    expect(codeBlocks.length).toBeGreaterThanOrEqual(1);
    if (codeBlocks.length > 0) {
      const cb = codeBlocks[0] as MarkdownCodeBlock;
      expect(cb.value).toContain('function');
      expect(cb.value).toContain('return');
    }
  });

  it('detects bullet list items', async () => {
    const buffer = await buildSimplePdf([
      { text: '\u2022 First item', x: 72, y: 700, fontSize: 11 },
      { text: '\u2022 Second item', x: 72, y: 684, fontSize: 11 },
    ]);
    const md = await pdfToMarkdownDoc(buffer);

    expect(listsOf(md).map((list) => [list.ordered, list.children.map(flatText)])).toEqual([
      [false, ['First item', 'Second item']],
    ]);
  });

  it('detects ordered list items', async () => {
    const buffer = await buildSimplePdf([
      { text: '1. First step', x: 72, y: 700, fontSize: 11 },
      { text: '2. Second step', x: 72, y: 684, fontSize: 11 },
    ]);
    const md = await pdfToMarkdownDoc(buffer);

    expect(listsOf(md).map((list) => [list.ordered, list.children.map(flatText)])).toEqual([
      [true, ['First step', 'Second step']],
    ]);
  });

  it('detects indented text as blockquote', async () => {
    const buffer = await buildSimplePdf([
      { text: 'Normal paragraph.', x: 72, y: 720, fontSize: 11 },
      { text: 'This is a quote.', x: 110, y: 700, fontSize: 11 },
    ]);
    const md = await pdfToMarkdownDoc(buffer, { detectBlockquotes: true });

    const quotes = md.children.filter((c) => c.type === 'blockquote');
    expect(quotes.map(flatText)).toEqual(['This is a quote.']);
  });

  it('detects URLs in text as links', async () => {
    const buffer = await buildSimplePdf([
      { text: 'Visit https://example.com for more.', x: 72, y: 700, fontSize: 11 },
    ]);
    const md = await pdfToMarkdownDoc(buffer, { detectLinks: true });

    function hasLink(node: TreeNode): boolean {
      if (node.type === 'link') return true;
      if (node.children) return node.children.some(hasLink);
      return false;
    }
    expect(md.children.some(hasLink)).toBe(true);
  });

  it('leaves the punctuation around a URL out of its link', async () => {
    const lines = [
      ['See https://a.test/page. Then go on.', 'https://a.test/page'],
      ['It is at https://a.test/x, or elsewhere.', 'https://a.test/x'],
      ['Is it https://a.test/why?', 'https://a.test/why'],
      ['An article (https://a.test/Squid_(food)) on it.', 'https://a.test/Squid_(food)'],
      ['An article (https://a.test/Squid).', 'https://a.test/Squid'],
      ['A search: https://a.test/?q=1.5&r=a.b;', 'https://a.test/?q=1.5&r=a.b'],
      ['He said "https://a.test/quoted".', 'https://a.test/quoted'],
      ['Kept whole: https://a.test/a/ here', 'https://a.test/a/'],
    ];
    for (const [text, url] of lines) {
      const md = await pdfToMarkdownDoc(
        await buildSimplePdf([{ text: text!, x: 72, y: 700, fontSize: 11 }]),
      );
      const { children } = md.children[0] as MarkdownParagraph;
      expect(flatText(md.children[0]!)).toBe(text);
      expect(children.find((node) => node.type === 'link')).toMatchObject({
        url,
        children: [{ value: url }],
      });
    }
  });

  it('leaves URLs as text when asked to, in paragraphs and in lists', async () => {
    const buffer = await buildSimplePdf([
      { text: 'Visit https://example.com for more.', x: 72, y: 700, fontSize: 11 },
      { text: '\u2022 See https://example.com now', x: 72, y: 660, fontSize: 11 },
    ]);
    const md = await pdfToMarkdownDoc(buffer, { detectLinks: false });
    expect(md.children.map((node) => node.type)).toEqual(['paragraph', 'list']);
    expect(JSON.stringify(md)).not.toContain('"link"');
  });

  it('handles multi-page documents', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    for (let p = 0; p < 3; p++) {
      const page = doc.addPage([612, 792]);
      page.drawText(`Page ${p + 1} content`, {
        x: 72,
        y: 700,
        size: 11,
        font,
      });
    }
    const buffer = await doc.save();

    const md = await pdfToMarkdownDoc(buffer);
    expect(md.children.map(flatText)).toEqual([
      'Page 1 content',
      'Page 2 content',
      'Page 3 content',
    ]);
  });

  it('respects bodyFontSize option', async () => {
    // If we say body is 14pt, then a 16pt line should still be heading
    // but borderline 13pt would not be
    const buffer = await buildSimplePdf([
      { text: 'Medium heading', x: 72, y: 700, fontSize: 16 },
      { text: 'Body text at 14pt', x: 72, y: 670, fontSize: 14 },
    ]);
    const md = await pdfToMarkdownDoc(buffer, { bodyFontSize: 14 });

    const headings = md.children.filter((c) => c.type === 'heading');
    expect(headings.length).toBeGreaterThanOrEqual(1);
  });

  it('accepts Uint8Array input', async () => {
    const buffer = await buildSimplePdf([{ text: 'Uint8Array test', x: 72, y: 700, fontSize: 11 }]);
    const uint8 = new Uint8Array(buffer);
    const md = await pdfToMarkdownDoc(uint8);
    expect(md.children.length).toBeGreaterThanOrEqual(1);
  });

  it('finishes when an indented line is larger than the body text, or monospace', async () => {
    const subtitle = await pdfToMarkdownDoc(
      await buildSimplePdf([
        { text: 'Jane Author', x: 240, y: 720, fontSize: 12 },
        { text: 'The first line of the text.', x: 72, y: 660, fontSize: 10 },
        { text: 'The second line of the text.', x: 72, y: 646, fontSize: 10 },
      ]),
    );
    expect(subtitle.children.map(flatText)).toEqual([
      'Jane Author',
      'The first line of the text. The second line of the text.',
    ]);

    const code = await pdfToMarkdownDoc(
      await buildSimplePdf([
        { text: 'The first line of the text.', x: 72, y: 700, fontSize: 10 },
        { text: 'The second line of the text.', x: 72, y: 686, fontSize: 10 },
        { text: 'npm test', x: 110, y: 640, fontSize: 10, fontName: 'Courier' },
      ]),
      { detectCodeBlocks: false },
    );
    expect(code.children.map(flatText).join(' ')).toContain('npm test');
  }, 10_000);

  /** The Markdown of lines set as one block of 11pt text. */
  async function importedLines(...lines: string[]): Promise<string> {
    const bytes = await buildSimplePdf(
      lines.map((text, index) => ({ text, x: 72, y: 700 - index * 14, fontSize: 11 })),
    );
    return stringifyMarkdown(await pdfToMarkdownDoc(bytes)).trim();
  }

  it.each([
    ['agreed on the final', 'budget. The vote was unanimous and closed the', 'meeting. All left.'],
    ['The survey was last done in', '1999. The next one is due.'],
    ['The dose was raised for vitamin', 'C. The other doses stayed the same.'],
    ['See the note on page', '12. The table there has the totals.'],
    ['The low that night was', '-5 degrees, and the high was 2.'],
    ['The result', '\u2014 a surprise to all \u2014 was read out.'],
    ['Written by', 'J. Smith and others.'],
  ])('keeps the first word of a wrapped line: %s / %s', async (...lines) => {
    expect(await importedLines(...lines)).toBe(lines.join(' '));
  });

  it('keeps a mark that starts a line and is not a bullet', async () => {
    expect(await importedLines('-5 degrees was the low.')).toBe('-5 degrees was the low.');
    expect(await importedLines('*Prices exclude tax.')).toBe('\\*Prices exclude tax.');
    expect(await importedLines('\u2014 Albert Einstein')).toBe('\u2014 Albert Einstein');
    expect(await importedLines('Yes. That is the plan.')).toBe('Yes. That is the plan.');
  });

  it('still reads numbered, lettered and dashed lists, each with its own numbers', async () => {
    const bytes = await buildSimplePdf([
      { text: 'The steps are:', x: 72, y: 700, fontSize: 11 },
      { text: '3. Third', x: 72, y: 686, fontSize: 11 },
      { text: '4. Fourth', x: 72, y: 672, fontSize: 11 },
      { text: 'a) Apples', x: 72, y: 658, fontSize: 11 },
      { text: 'b) Pears', x: 72, y: 644, fontSize: 11 },
      { text: 'i. One', x: 72, y: 630, fontSize: 11 },
      { text: 'ii. Two', x: 72, y: 616, fontSize: 11 },
      { text: '- Tea', x: 72, y: 602, fontSize: 11 },
      { text: '- Coffee', x: 72, y: 588, fontSize: 11 },
    ]);
    const md = await pdfToMarkdownDoc(bytes);
    expect(listsOf(md).map((list) => [list.start ?? null, list.children.map(flatText)])).toEqual([
      [3, ['Third', 'Fourth']],
      [null, ['Apples', 'Pears']],
      [null, ['One', 'Two']],
      [null, ['Tea', 'Coffee']],
    ]);
  });

  it('can disable table detection', async () => {
    const buffer = await buildSimplePdf([
      { text: 'Col A', x: 72, y: 700, fontSize: 11 },
      { text: 'Col B', x: 250, y: 700, fontSize: 11 },
      { text: 'Val 1', x: 72, y: 684, fontSize: 11 },
      { text: 'Val 2', x: 250, y: 684, fontSize: 11 },
    ]);
    const types = async (options?: { detectTables: boolean }) =>
      (await pdfToMarkdownDoc(buffer, options)).children.map((node) => node.type);
    expect(await types()).toEqual(['table']);
    expect(await types({ detectTables: false })).toEqual(['paragraph']);
  });

  it('reads back an exported table: its alignment, and cells drawn in pieces', async () => {
    const table = [
      '| Fish  | Kind |  Price |',
      '| ----- | :--: | -----: |',
      '| Cod   |   A  | **5**% |',
      '| Trout | long | 12,500 |',
    ].join('\n');
    const pdf = await markdownDocToPdf(parseMarkdown(table));
    expect(stringifyMarkdown(await pdfToMarkdownDoc(pdf)).trim()).toBe(table);
  });

  it('takes no table from justified text whose words change font', async () => {
    const bytes = await buildSimplePdf([
      { text: 'The vote was', x: 72, y: 700, fontSize: 11 },
      { text: 'unanimous', x: 142, y: 700, fontSize: 11, fontName: 'Helvetica-Bold' },
      { text: 'and it closed', x: 72, y: 686, fontSize: 11 },
      { text: 'the talks', x: 154, y: 686, fontSize: 11, fontName: 'Helvetica-Bold' },
    ]);
    const md = await pdfToMarkdownDoc(bytes);
    expect(md.children.map((node) => node.type)).toEqual(['paragraph']);
  });

  it('takes no table from indented lines whose font changes at the same place', async () => {
    const bytes = await buildSimplePdf([
      { text: 'Battery:', x: 120, y: 700, fontSize: 11, fontName: 'Helvetica-Bold' },
      { text: 'on', x: 168, y: 700, fontSize: 11 },
      { text: 'Fuel quantity:', x: 90, y: 686, fontSize: 11, fontName: 'Helvetica-Bold' },
      { text: 'full', x: 168, y: 686, fontSize: 11 },
    ]);
    const md = await pdfToMarkdownDoc(bytes);
    expect(md.children.map((node) => node.type)).not.toContain('table');
  });
});

// ============================================
// insertImageBlocks — page-level image placement (pure)
// ============================================

describe('insertImageBlocks', () => {
  /** Build a synthetic paragraph block carrying a marker text value. */
  function para(label: string): MarkdownParagraph {
    return { type: 'paragraph', children: [{ type: 'text', value: label }] };
  }

  /** Build a synthetic extracted image on a given page (the data is irrelevant here). */
  function img(index: number, page: number): ExtractedImage {
    return { path: `images/image${index}.png`, data: new ArrayBuffer(0), page };
  }

  /** Extract a flat list of block descriptors: paragraph label or image url. */
  function describeBlocks(blocks: MarkdownBlockNode[]): string[] {
    return blocks.map((b) => {
      if (b.type === 'paragraph') {
        const child = (b as MarkdownParagraph).children[0];
        if (child && child.type === 'image') return `img:${child.url}`;
        if (child && child.type === 'text') return `p:${child.value}`;
      }
      return b.type;
    });
  }

  it('is a no-op when there are no images', () => {
    const blocks = [para('A'), para('B')];
    const pages = [0, 0];
    const result = insertImageBlocks(blocks, pages, []);
    expect(result).toBe(blocks);
  });

  it('places an image after the last block of its page', () => {
    // Page 0: A, B   Page 1: C
    const blocks = [para('A'), para('B'), para('C')];
    const pages = [0, 0, 1];
    const result = insertImageBlocks(blocks, pages, [img(1, 0)]);
    expect(describeBlocks(result)).toEqual(['p:A', 'p:B', 'img:images/image1.png', 'p:C']);
  });

  it('places images on the correct page in a multi-page document', () => {
    // Page 0: A   Page 1: B   Page 2: C
    const blocks = [para('A'), para('B'), para('C')];
    const pages = [0, 1, 2];
    const result = insertImageBlocks(blocks, pages, [img(1, 2), img(2, 0)]);
    // image2 → after A (page 0), image1 → after C (page 2)
    expect(describeBlocks(result)).toEqual([
      'p:A',
      'img:images/image2.png',
      'p:B',
      'p:C',
      'img:images/image1.png',
    ]);
  });

  it('preserves image order within the same page', () => {
    const blocks = [para('A'), para('B')];
    const pages = [0, 0];
    const result = insertImageBlocks(blocks, pages, [img(1, 0), img(2, 0)]);
    expect(describeBlocks(result)).toEqual([
      'p:A',
      'p:B',
      'img:images/image1.png',
      'img:images/image2.png',
    ]);
  });

  it('falls back to the nearest preceding page for an image-only page', () => {
    // Page 0: A   Page 1: (no blocks)   image on page 1 → after A
    const blocks = [para('A'), para('B')];
    const pages = [0, 2];
    // Image on page 1 has no blocks; nearest preceding page with blocks is 0 → after A.
    const result = insertImageBlocks(blocks, pages, [img(1, 1)]);
    expect(describeBlocks(result)).toEqual(['p:A', 'img:images/image1.png', 'p:B']);
  });

  it('appends at the end when no preceding page has blocks', () => {
    // Only page 5 has blocks; image on page 2 has no preceding page → append at end.
    const blocks = [para('A'), para('B')];
    const pages = [5, 5];
    const result = insertImageBlocks(blocks, pages, [img(1, 2)]);
    expect(describeBlocks(result)).toEqual(['p:A', 'p:B', 'img:images/image1.png']);
  });

  it('appends all images when there are no text blocks', () => {
    const result = insertImageBlocks([], [], [img(1, 0), img(2, 3)]);
    expect(describeBlocks(result)).toEqual(['img:images/image1.png', 'img:images/image2.png']);
  });
});

describe('pdfToDoc', () => {
  it('converts PDF to a Doc object', async () => {
    const buffer = await buildSimplePdf([
      { text: 'Test Title', x: 72, y: 700, fontSize: 24 },
      { text: 'Some body text.', x: 72, y: 660, fontSize: 11 },
    ]);
    const doc = await pdfToDoc(buffer);
    expect(doc.blocks.flatMap((block) => block.contents ?? []).map(flatText)).toEqual([
      'Test Title',
      'Some body text.',
    ]);
  });
});

describe('configurePdfWorker', () => {
  it('sets the worker pdf.js loads, in Node too and after a first import', async () => {
    const options = (await pdfjs.loadPdfjs()).GlobalWorkerOptions!;
    const own = options.workerSrc;
    try {
      for (const url of ['file:///app/pdf.worker.mjs', 'file:///app/other.worker.mjs']) {
        pdfjs.configurePdfWorker(url);
        await pdfjs.loadPdfjs();
        expect(options.workerSrc).toBe(url);
      }
    } finally {
      pdfjs.configurePdfWorker('');
      options.workerSrc = own;
    }
  });

  it('leaves Node its own worker when given an address only a browser can load', async () => {
    const options = (await pdfjs.loadPdfjs()).GlobalWorkerOptions!;
    const own = options.workerSrc;
    try {
      for (const url of ['https://cdn.example/pdf.worker.mjs', '/assets/pdf.worker.mjs']) {
        pdfjs.configurePdfWorker(url);
        await pdfjs.loadPdfjsWithWorker();
        expect(options.workerSrc).toBe(own);
      }
    } finally {
      pdfjs.configurePdfWorker('');
      options.workerSrc = own;
    }
  });
});

describe('pdfToContainer image extraction', () => {
  it('extracts an image-only PDF under Node without a DOM canvas', async () => {
    const encoded = atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=',
    );
    const png = Uint8Array.from(encoded, (char) => char.charCodeAt(0));
    const pdf = await PDFDocument.create();
    const image = await pdf.embedPng(png);
    const page = pdf.addPage([72, 72]);
    page.drawImage(image, { x: 0, y: 0, width: 72, height: 72 });
    const bytes = await pdf.save();

    vi.stubGlobal('document', undefined);
    const container = await pdfToContainer(bytes);

    expect(await container.exists('images/image1.png')).toBe(true);
    const extracted = new Uint8Array((await container.readFile('images/image1.png'))!);
    expect([...extracted.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(await container.readDocument()).toContain('images/image1.png');
  });

  /** A PDF whose pages each draw the same 16 x 16 picture, given as its samples. */
  function pictureOnPages(pageCount: number, dictionary: string, samples: number[]): Uint8Array {
    const picture = stream(
      `/Type /XObject /Subtype /Image /Width 16 /Height 16 ${dictionary}`,
      String.fromCharCode(...samples),
    );
    const contents = Array.from({ length: pageCount }, () => 'q 64 0 0 64 100 100 cm /Im1 Do Q');
    return toBytes(
      save(pages(contents, { resources: '/XObject << /Im1 10 0 R >>', objects: { 10: picture } })),
    );
  }
  const RED = Array.from({ length: 256 }, () => [255, 0, 0]).flat();
  const RGB = '/ColorSpace /DeviceRGB /BitsPerComponent 8';

  /** The pixels of an extracted picture, as RGBA. */
  async function pixels(
    container: Awaited<ReturnType<typeof pdfToContainer>>,
    path = 'images/image1.png',
  ): Promise<number[][]> {
    const file = await container.readFile(path);
    if (!file) throw new Error(`${path} was not extracted`);
    const rgba = new Uint8Array(UPNG.toRGBA8(UPNG.decode(file))[0]!);
    return Array.from({ length: rgba.length / 4 }, (_unused, i) => [
      ...rgba.subarray(i * 4, i * 4 + 4),
    ]);
  }

  it('finishes when several pages draw the same image', async () => {
    const signal = AbortSignal.timeout(8_000);
    const container = await pdfToContainer(pictureOnPages(4, RGB, RED), { signal });
    const paths = [...(await container.readDocument())!.matchAll(/images\/image\d+\.png/g)];
    // One picture for each page. pdf.js shares it from the second page on, and
    // what it shares is written once.
    expect(paths.map(([path]) => path)).toEqual([
      'images/image1.png',
      'images/image2.png',
      'images/image2.png',
      'images/image2.png',
    ]);
    for (const path of ['images/image1.png', 'images/image2.png']) {
      expect((await pixels(container, path)).every((pixel) => pixel.join() === '255,0,0,255')).toBe(
        true,
      );
    }
  }, 10_000);

  it('rejects when it is aborted while it waits for the last image', async () => {
    const abort = new AbortController();
    const module = await pdfjs.loadPdfjs();
    vi.spyOn(pdfjs, 'loadPdfjs').mockResolvedValue({
      ...module,
      OPS: module.OPS,
      getDocument: (params) => ({
        promise: (async () => {
          const pdf = (await module.getDocument(params).promise) as {
            numPages: number;
            getPage(number: number): Promise<{ objs: { get: unknown } }>;
          };
          return {
            numPages: pdf.numPages,
            getPage: async (number: number) => {
              const page = await pdf.getPage(number);
              // The image never arrives.
              page.objs.get = () => void setTimeout(() => abort.abort(new Error('stop')), 0);
              return page;
            },
          };
        })(),
      }),
    });
    await expect(
      pdfToContainer(pictureOnPages(1, RGB, RED), { signal: abort.signal }),
    ).rejects.toThrow('stop');
  });

  it('extracts images where pdf.js would hand over bitmaps, as it does in a browser', async () => {
    class Canvas {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        return {
          createImageData: (width: number, height: number) => ({
            data: new Uint8ClampedArray(width * height * 4),
          }),
          putImageData: () => undefined,
        };
      }
      transferToImageBitmap() {
        return { width: this.width, height: this.height };
      }
    }
    vi.stubGlobal('OffscreenCanvas', Canvas);
    const module = await pdfjs.loadPdfjs();
    vi.spyOn(pdfjs, 'loadPdfjs').mockResolvedValue({
      ...module,
      OPS: module.OPS,
      // pdf.js takes this default from the platform it runs on.
      getDocument: (params) => module.getDocument({ isOffscreenCanvasSupported: true, ...params }),
    });

    const container = await pdfToContainer(pictureOnPages(1, RGB, RED));
    expect(await container.exists('images/image1.png')).toBe(true);
    expect(await container.readDocument()).toContain('images/image1.png');
  });

  it('reads a one-bit image as black and white pixels', async () => {
    // Each row: eight black pixels, then eight white ones.
    const samples = Array.from({ length: 16 }, () => [0x00, 0xff]).flat();
    const bytes = pictureOnPages(1, '/ColorSpace /DeviceGray /BitsPerComponent 1', samples);
    const expected = Array.from({ length: 256 }, (_unused, i) =>
      i % 16 < 8 ? [0, 0, 0, 255] : [255, 255, 255, 255],
    );
    expect(await pixels(await pdfToContainer(bytes))).toEqual(expected);
  });
});
