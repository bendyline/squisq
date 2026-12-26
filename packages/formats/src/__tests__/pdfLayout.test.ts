import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownDocToPdf, type PdfExportOptions } from '../pdf/export';
import { drawnText, pageContent } from './pdfFixtures';
import { PNG } from './pngFixture';

/** Each page's decoded content stream, in page order. */
async function pageContents(markdown: string, options: PdfExportOptions = {}): Promise<string[]> {
  const pdf = await PDFDocument.load(await markdownDocToPdf(parseMarkdown(markdown), options));
  return pdf.getPages().map(pageContent);
}

/** 600 × 400 CSS px: 450 × 300 pt, a typical rendered diagram. */
const DIAGRAM: PdfExportOptions = {
  images: new Map([['flow.png', { data: PNG, contentType: 'image/png', width: 600, height: 400 }]]),
};

/** `count` one-line paragraphs, enough to push what follows down the page. */
function filler(count: number): string {
  return Array.from({ length: count }, (_unused, i) => `Filler line ${i + 1}.`).join('\n\n');
}

describe('PDF headings', () => {
  // A heading printed alone at the foot of a page, with what it introduces
  // on the next one ("Decision flow" above a diagram, in the 2.8.4 RC pass).
  it('never ends a page with a heading whose picture went to the next page', async () => {
    for (let lines = 14; lines <= 26; lines++) {
      const pages = await pageContents(
        `${filler(lines)}\n\n## Decision flow\n\n![Flow](flow.png)\n\nAfter the picture.`,
        DIAGRAM,
      );
      for (const page of pages) {
        expect(drawnText(page).trimEnd(), `${lines} filler lines`).not.toMatch(/Decision flow$/);
      }
      // The heading shares its page with the picture.
      const headingPage = pages.findIndex((page) => drawnText(page).includes('Decision flow'));
      expect(pages[headingPage], `${lines} filler lines`).toMatch(/\/Image-\d+ Do\b/);
    }
  });

  it('keeps a heading with the first lines of the text under it', async () => {
    for (let lines = 24; lines <= 30; lines++) {
      const pages = await pageContents(
        `${filler(lines)}\n\n## Next steps\n\nThe first line under the heading.\n\nAnother line.`,
      );
      for (const page of pages) {
        expect(drawnText(page).trimEnd(), `${lines} filler lines`).not.toMatch(/Next steps$/);
      }
    }
  });

  it('leaves a heading where it is when what follows fits', async () => {
    const [first, ...rest] = await pageContents(
      `${filler(3)}\n\n## Decision flow\n\n![Flow](flow.png)`,
      DIAGRAM,
    );
    expect(rest).toHaveLength(0);
    expect(drawnText(first!)).toContain('Decision flow');
  });
});

describe('PDF lists', () => {
  it.each(['1. a\n2.\n3. c', '1. a\n2.\n\nc'])(
    'gives an item without content a line of its own: %j',
    async (markdown) => {
      const [page] = await pageContents(markdown);
      const lines = [...page!.matchAll(/1 0 0 1 [\d.]+ ([\d.]+) Tm/g)].map((match) => match[1]);
      expect(drawnText(page!)).toMatch(/^1\.a2\.(3\.)?c$/);
      expect(new Set(lines).size).toBe(3);
    },
  );

  it('draws a picture that opens an item on the page of its marker', async () => {
    for (let lines = 14; lines <= 26; lines++) {
      const pages = await pageContents(`${filler(lines)}\n\n99. ![Flow](flow.png)`, DIAGRAM);
      const markerPage = pages.find((page) => drawnText(page).endsWith('99.'));
      expect(markerPage, `${lines} filler lines`).toMatch(/\/Image-\d+ Do\b/);
    }
  });
});

describe('PDF margins', () => {
  // 2 cm: the room left on a page can round to just under what fills it.
  it.each([
    ['a long code block', '```\n' + 'line\n'.repeat(100) + '```'],
    ['a picture as tall as the page', '<img src="flow.png" width="600" height="6000">'],
  ])('starts %s on the first page', async (_, markdown) => {
    const [first] = await pageContents(markdown, { ...DIAGRAM, margin: 56.693 });
    expect(first).toMatch(/ Tj| Do\b/);
  });
});

describe('PDF footnotes', () => {
  const DOC = [
    'Ferries carried 1.2 million riders.[^src]',
    '',
    '[^src]: Port Authority annual report.',
    '',
    '- Hire four deckhands',
    '- Publish the summer schedule',
  ].join('\n');

  // A definition printed where it was written, run on from the list after it
  // with nothing to set it apart.
  it('prints footnotes together at the end, under a short rule', async () => {
    const [page] = await pageContents(DOC);
    const text = drawnText(page!);
    expect(text.indexOf('Port Authority')).toBeGreaterThan(text.indexOf('summer schedule'));
    // The rule is a stroked line drawn after the last list item and before the note.
    const lastItem = page!.lastIndexOf('<', page!.indexOf(hex('schedule')));
    const note = page!.indexOf(hex('Port'));
    const rule = page!.slice(lastItem, note).match(/\bl\s+S\b/g) ?? [];
    expect(rule).toHaveLength(1);
  });

  it('prints no rule for a document without footnotes', async () => {
    const [page] = await pageContents('- Hire four deckhands\n- Publish the summer schedule\n');
    expect(page!.match(/\bl\s+S\b/g) ?? []).toHaveLength(0);
  });
});

function hex(text: string): string {
  return [...text].map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')).join('');
}

describe('PDF header and footer', () => {
  const now = new Date(2026, 11, 12);

  it('draws the header and footer on every page, numbered', async () => {
    const markdown =
      '---\nsquisq-header: Acme | Q3\nsquisq-footer: "{[date]} | Page {[page]} of {[pages]}"\n---\n\n' +
      filler(120);
    const pages = (await pageContents(markdown, { now })).map(drawnText);
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((text, index) => {
      expect(text).toContain('Acme');
      expect(text).toContain('Q3');
      expect(text).toContain('December 12, 2026');
      expect(text).toContain(`Page ${index + 1} of ${pages.length}`);
    });
  });

  it('draws a legacy docx footer as the footer, not as body text', async () => {
    const pages = (await pageContents('Body.\n\n:::docx-footer\nConfidential\n:::\n', { now })).map(
      drawnText,
    );
    expect(pages).toHaveLength(1);
    expect(pages[0].match(/Confidential/g)).toHaveLength(1);
    // Drawn last, after the body.
    expect(pages[0].indexOf('Confidential')).toBeGreaterThan(pages[0].indexOf('Body.'));
  });
});
