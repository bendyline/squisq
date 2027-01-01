import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { measureDocument } from '../layout';
import { markdownDocToPdf, type PdfExportOptions } from '../pdf';
import { loadPdfjsWithWorker } from '../pdf/pdfjs';

const NOW = new Date('2027-03-04T12:00:00Z');
const fixture = (name: string): string =>
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'paper', `${name}.md`),
    'utf8',
  );

interface TextItem {
  type?: string;
  id?: string;
  str?: string;
  transform: number[];
  width: number;
}
interface StructNode {
  role?: string;
  alt?: string;
  type?: string;
  id?: string;
  children?: StructNode[];
}
interface OutlineItem {
  title: string;
  dest: unknown;
  items: OutlineItem[];
}
interface Page {
  getTextContent(options?: object): Promise<{ items: TextItem[] }>;
  getStructTree(): Promise<StructNode | null>;
  getAnnotations(): Promise<
    Array<{ subtype: string; url?: string; dest?: unknown; rect: number[] }>
  >;
}
interface Pdf {
  numPages: number;
  getPage(number: number): Promise<Page>;
  getPageLabels(): Promise<string[] | null>;
  getOutline(): Promise<OutlineItem[] | null>;
  getMarkInfo(): Promise<{ Marked: boolean } | null>;
  getMetadata(): Promise<{ info: Record<string, unknown> }>;
}

async function exported(markdown: string, options: PdfExportOptions = {}) {
  const warnings: string[] = [];
  const bytes = await markdownDocToPdf(parseMarkdown(markdown), {
    now: NOW,
    onWarning: (warning) => warnings.push(warning),
    ...options,
  });
  const pdfjs = await loadPdfjsWithWorker();
  const pdf = (await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), verbosity: 0 })
    .promise) as Pdf;
  return { pdf, warnings, bytes };
}

const paged = (body: string, settings = ''): string =>
  `---\nsquisq-page-setup:\n  size: letter\n${settings}\n---\n\n${body}\n`;

/** The parts of a page as `Role(words Role(words))`. */
async function tagsOf(page: Page): Promise<string> {
  const { items } = await page.getTextContent({ includeMarkedContent: true });
  const words = new Map<string, string>();
  const open: Array<string | undefined> = [];
  for (const item of items) {
    if (item.type?.startsWith('beginMarkedContent')) open.push(item.id);
    else if (item.type === 'endMarkedContent') open.pop();
    else {
      const id = [...open].reverse().find(Boolean);
      if (id) words.set(id, (words.get(id) ?? '') + (item.str ?? ''));
    }
  }
  const write = (node: StructNode): string =>
    node.type === 'content'
      ? (words.get(node.id!) ?? '').trim()
      : node.type
        ? ''
        : `${node.role}${node.alt ? `[${node.alt}]` : ''}(${(node.children ?? []).map(write).filter(Boolean).join(' ')})`;
  const root = await page.getStructTree();
  return (root?.children ?? []).map(write).join(' ');
}

describe('what a paged PDF says about itself', () => {
  it('has the parts of the document, in order, for a screen reader', async () => {
    const { pdf } = await exported(
      paged(
        '# Title\n\nSome **bold** [link](https://example.com).\n\n> Quoted\n\n- one\n\n| a |\n| - |\n| b |',
        "  header: 'Not part of it'",
      ),
    );
    expect(await pdf.getMarkInfo()).toMatchObject({ Marked: true });
    expect(await tagsOf(await pdf.getPage(1))).toBe(
      'Document(H1(Title) P(Some bold Link(link) .) BlockQuote(P(Quoted)) ' +
        'L(LI(Lbl(•) LBody(P(one)))) Table(TR(TH(a)) TR(TD(b))))',
    );
  });

  it('describes pictures', async () => {
    const { pdf } = await exported(paged('![A grey dot](dot.png)'), {
      images: new Map([['dot.png', { data: DOT, contentType: 'image/png' }]]),
    });
    expect(await tagsOf(await pdf.getPage(1))).toContain('Figure[A grey dot]');
  });

  it('lists its headings with their numbers, one inside the other', async () => {
    const { pdf } = await exported(fixture('agreement'));
    const outline = (await pdf.getOutline())!;
    expect(outline.map(({ title }) => title)).toEqual([
      'Contents',
      '1. What is sold',
      '2. Price and payment',
      '3. Delivery',
      '4. Ending the agreement',
    ]);
    expect(outline[4]!.items.map(({ title }) => title)).toEqual([
      '4.1 By notice',
      '4.2 For breach',
    ]);
  });

  it('calls its pages what is printed on them', async () => {
    const { pdf } = await exported(fixture('agreement'));
    expect(await pdf.getPageLabels()).toEqual(['i', '1', '2']);
    const other = await exported(paged('A\n\n::page-break\n\nB', '  start: 41'));
    expect(await other.pdf.getPageLabels()).toEqual(['41', '42']);
  });

  it('keeps its title and dates', async () => {
    const { pdf } = await exported(fixture('article'));
    const { info } = await pdf.getMetadata();
    expect(info).toMatchObject({
      Title: 'Counting Return Flow',
      CreationDate: 'D:20270304120000Z',
    });
  });
});

describe('links', () => {
  it('lead to web pages and to headings', async () => {
    const { pdf } = await exported(
      paged('[out](https://example.com) [in](#end) [gone](#nowhere)\n\n::page-break\n\n# End'),
    );
    const links = await (await pdf.getPage(1)).getAnnotations();
    expect(links.map(({ subtype }) => subtype)).toEqual(['Link', 'Link']);
    expect(links[0]!.url).toBe('https://example.com/');
    expect(links[1]!.dest).toEqual([
      expect.anything(),
      { name: 'XYZ' },
      null,
      expect.any(Number),
      null,
    ]);
  });
});

describe('what is drawn', () => {
  it('is where the layout says, line by line', async () => {
    const { pdf } = await exported(fixture('numbered-pages'));
    const { items } = await (await pdf.getPage(1)).getTextContent();
    const numbers = items.filter(
      ({ str, transform }) => /^\d+$/.test(str ?? '') && transform[4]! < 100,
    );
    expect(numbers).toHaveLength(28);
    // 28 lines of 24 from an inch below the top: baselines at 80% of each.
    numbers.forEach(({ transform }, index) => {
      expect(transform[5]).toBeCloseTo(792 - 72 - (index + 0.8) * 24, 1);
    });
  });

  it('embeds its serif face, with only the letters it needs', async () => {
    const { bytes } = await exported(paged('Short.'));
    expect(bytes.byteLength).toBeLessThan(60_000);
  });

  it('is the same each time', async () => {
    const [one, two] = await Promise.all([
      exported(fixture('article')),
      exported(fixture('article')),
    ]);
    expect(new Uint8Array(one.bytes)).toEqual(new Uint8Array(two.bytes));
  });
});

describe('settings from the caller', () => {
  it('make any document a paged one', async () => {
    const { pdf } = await exported('# One\n\nText', {
      paper: { styles: { 'heading-1': { number: 'upper-roman' } } },
    });
    expect((await pdf.getOutline())![0]!.title).toBe('I. One');
  });
});

describe('measureDocument', () => {
  it.each(['numbered-pages', 'agreement', 'article'])('agrees with the PDF of %s', async (name) => {
    const source = fixture(name);
    const { pdf } = await exported(source);
    const measure = await measureDocument(parseMarkdown(source), { now: NOW });
    expect(measure.pages).toBe(pdf.numPages);
    expect(measure.sections.reduce((sum, { pages }) => sum + pages, 0)).toBe(pdf.numPages);
    expect(measure.sections.reduce((sum, { words }) => sum + words, 0)).toBe(measure.words);
    const labels = (await pdf.getPageLabels()) ?? [];
    for (const { page } of measure.headings) expect(labels[page.index - 1]).toBe(page.label);
  });

  it('counts lines and words as a person would, with the notes apart', async () => {
    const measure = await measureDocument(
      parseMarkdown(
        paged(
          '# A title\n\nFour words of text.[^1]\n\n- one item\n\n| a b | c |\n| - | - |\n\n[^1]: Three more words.',
        ),
      ),
    );
    expect(measure).toMatchObject({ pages: 1, lines: 4, words: 11, noteLines: 1, noteWords: 3 });
  });

  it('says where headings and sources are', async () => {
    const measure = await measureDocument(
      parseMarkdown(
        paged(
          ':::section{pages=lower-roman start=1}\n# One\n\n:cite[A Book]{#b kind=book}\n:::\n\n:::section{start=1}\n# Two {#two}\n\n:cite[A Book]{#b}\n:::',
        ),
      ),
    );
    expect(measure.headings.map(({ id, page }) => [id, page.index, page.label])).toEqual([
      ['one', 1, 'i'],
      ['two', 2, '1'],
    ]);
    expect(measure.sources).toEqual([
      {
        id: 'b',
        kind: 'book',
        text: 'A Book',
        pages: [
          { index: 1, label: 'i' },
          { index: 2, label: '1' },
        ],
      },
    ]);
  });

  it('measures a document without paper settings from the PDF it has always had', async () => {
    const markdown = `# One\n\n${'Words of some length in a paragraph. '.repeat(300)}\n\n## Two\n\nEnd.[^1]\n\n[^1]: A note.`;
    const measure = await measureDocument(parseMarkdown(markdown));
    const { pdf } = await exported(markdown);
    expect(measure.pages).toBe(pdf.numPages);
    expect(measure.pages).toBeGreaterThan(1);
    expect(measure.words).toBe(1 + 300 * 7 + 1 + 1);
    expect(measure.noteWords).toBe(2);
    expect(measure.headings.map(({ id, page }) => [id, page.index])).toEqual([
      ['one', 1],
      ['two', measure.pages],
    ]);
  });

  it('stops when it is told to', async () => {
    const stop = AbortSignal.abort();
    await expect(measureDocument(parseMarkdown('Text'), { signal: stop })).rejects.toThrow();
  });
});

/** One grey pixel. */
const DOT = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==',
  ),
  (letter) => letter.charCodeAt(0),
);
