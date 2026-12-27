/**
 * Tests for DOCX export: markdownDocToDocx, docToDocx.
 *
 * Exports a MarkdownDocument to .docx, then unzips and inspects
 * the OOXML structure to verify correctness.
 */

import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import type {
  MarkdownDocument,
  MarkdownHeading,
  MarkdownList,
  MarkdownListItem,
  MarkdownTable,
  MarkdownTableRow,
  MarkdownTableCell,
  MarkdownCodeBlock,
  MarkdownBlockquote,
  MarkdownThematicBreak,
  MarkdownStrong,
  MarkdownEmphasis,
  MarkdownInlineCode,
  MarkdownLink,
  MarkdownContainerDirective,
} from '@bendyline/squisq/markdown';

import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import {
  contrastRatio,
  createThemeRegistry,
  DEFAULT_THEME,
  type Theme,
} from '@bendyline/squisq/schemas';

import { markdownDocToDocx, docToDocx } from '../docx/export';
import { docxToMarkdownDoc } from '../docx/import';

async function exportAndParse(
  doc: MarkdownDocument,
  options?: Parameters<typeof markdownDocToDocx>[1],
) {
  const buffer = await markdownDocToDocx(doc, options);
  expect(buffer).toBeInstanceOf(ArrayBuffer);
  expect(buffer.byteLength).toBeGreaterThan(0);

  const zip = await JSZip.loadAsync(buffer);
  return zip;
}

async function getDocumentXml(zip: JSZip): Promise<Document> {
  const text = await zip.file('word/document.xml')!.async('text');
  return new DOMParser().parseFromString(text, 'application/xml');
}

describe('markdownDocToDocx', () => {
  it('exports unresolved wiki names as text without empty hyperlink relationships', async () => {
    const zip = await exportAndParse(parseMarkdown('See [[reference/missing]].'));
    const xml = await getDocumentXml(zip);
    expect(xml.getElementsByTagName('w:body')[0].textContent).toContain('reference/missing');
    expect(xml.getElementsByTagName('w:hyperlink')).toHaveLength(0);
  });

  it('produces a valid zip with required parts', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Hello' }] }],
    };

    const zip = await exportAndParse(doc);

    expect(zip.file('[Content_Types].xml')).not.toBeNull();
    expect(zip.file('_rels/.rels')).not.toBeNull();
    expect(zip.file('word/document.xml')).not.toBeNull();
    expect(zip.file('word/styles.xml')).not.toBeNull();
    expect(zip.file('word/settings.xml')).not.toBeNull();
    expect(zip.file('word/fontTable.xml')).not.toBeNull();
  });

  it('exports an empty document', async () => {
    const doc: MarkdownDocument = { type: 'document', children: [] };
    const zip = await exportAndParse(doc);
    const xmlDoc = await getDocumentXml(zip);
    const body = xmlDoc.getElementsByTagName('w:body')[0];
    expect(body).toBeDefined();
  });

  it('exports DOCX story directives to header and footer parts', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        { type: 'paragraph', children: [{ type: 'text', value: 'Body' }] },
        {
          type: 'containerDirective',
          name: 'docx-header',
          children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Header' }] }],
        } satisfies MarkdownContainerDirective,
        {
          type: 'containerDirective',
          name: 'docx-footer',
          children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Footer' }] }],
        } satisfies MarkdownContainerDirective,
      ],
    };

    const zip = await exportAndParse(doc);
    const documentXml = await zip.file('word/document.xml')!.async('text');
    const headerXml = await zip.file('word/header1.xml')!.async('text');
    const footerXml = await zip.file('word/footer1.xml')!.async('text');
    const relationships = await zip.file('word/_rels/document.xml.rels')!.async('text');

    expect(documentXml).toContain('<w:headerReference');
    expect(documentXml).toContain('<w:footerReference');
    expect(documentXml).not.toContain('Header');
    expect(headerXml).toContain('Header');
    expect(footerXml).toContain('Footer');
    expect(relationships).toContain('/relationships/header');
    expect(relationships).toContain('/relationships/footer');
  });

  it('writes only the default one of the headers an earlier import kept', async () => {
    const zip = await exportAndParse(
      parseMarkdown(
        ':::docx-header{type="first"}\nFirst page\n:::\n\n' +
          ':::docx-header{type="default"}\nEvery page\n:::\n\nBody\n',
      ),
    );
    const header = await zip.file('word/header1.xml')!.async('text');
    expect(header).toContain('Every page');
    expect(header).not.toContain('First page');
    expect(await zip.file('word/document.xml')!.async('text')).not.toContain('First page');
  });

  it('exports squisq-header / squisq-footer as Word header and footer with live fields', async () => {
    const doc = parseMarkdown(
      '---\n' +
        'squisq-header: "**Acme** | Q3"\n' +
        'squisq-footer: "{[date]} | Page {[page]} of {[pages]}"\n' +
        '---\n\nBody\n',
    );
    const buffer = await markdownDocToDocx(doc, { now: new Date(2026, 11, 12) });
    const zip = await JSZip.loadAsync(buffer);
    const headerXml = await zip.file('word/header1.xml')!.async('text');
    const footerXml = await zip.file('word/footer1.xml')!.async('text');
    const stylesXml = await zip.file('word/styles.xml')!.async('text');
    const documentXml = await zip.file('word/document.xml')!.async('text');

    expect(documentXml).not.toContain('squisq-header');
    // Left zone, then a tab to the right tab stop (no center zone).
    expect(headerXml).toMatch(
      /<w:pStyle w:val="Header"\/><\/w:pPr><w:r><w:rPr><w:b\/>.*Acme.*<w:r><w:tab\/><\/w:r><w:r><w:tab\/><\/w:r>.*Q3/,
    );
    expect(footerXml).toContain('<w:pStyle w:val="Footer"/>');
    expect(footerXml).toContain('w:instr=" DATE \\@ &quot;MMMM d, yyyy&quot; "');
    expect(footerXml).toContain('December 12, 2026');
    expect(footerXml).toContain('<w:fldSimple w:instr=" PAGE ">');
    expect(footerXml).toContain('<w:fldSimple w:instr=" NUMPAGES ">');
    expect(stylesXml).toContain('<w:style w:type="paragraph" w:styleId="Header">');
    expect(stylesXml).toContain('<w:tab w:val="right" w:pos="9360"/>');
  });

  it('aligns a centered or right-only row instead of tabbing to it', async () => {
    const doc = parseMarkdown(
      '---\nsquisq-header: Centered\nsquisq-footer: "| Right"\n---\n\nBody\n',
    );
    const zip = await JSZip.loadAsync(await markdownDocToDocx(doc));
    expect(await zip.file('word/header1.xml')!.async('text')).toContain('<w:jc w:val="center"/>');
    expect(await zip.file('word/footer1.xml')!.async('text')).toContain('<w:jc w:val="right"/>');
  });

  it('lets the frontmatter footer win over a legacy footer directive', async () => {
    const doc = parseMarkdown(
      '---\nsquisq-footer: New footer\n---\n\nBody\n\n:::docx-footer\nOld footer\n:::\n',
    );
    const zip = await JSZip.loadAsync(await markdownDocToDocx(doc));
    const footerXml = await zip.file('word/footer1.xml')!.async('text');
    const documentXml = await zip.file('word/document.xml')!.async('text');
    expect(footerXml).toContain('New footer');
    expect(footerXml).not.toContain('Old footer');
    expect(documentXml).not.toContain('Old footer');
  });

  it('exports headings with correct styles', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'heading',
          depth: 1,
          children: [{ type: 'text', value: 'Title' }],
        } satisfies MarkdownHeading,
        {
          type: 'heading',
          depth: 2,
          children: [{ type: 'text', value: 'Subtitle' }],
        } satisfies MarkdownHeading,
        {
          type: 'heading',
          depth: 3,
          children: [{ type: 'text', value: 'Section' }],
        } satisfies MarkdownHeading,
      ],
    };

    const zip = await exportAndParse(doc);
    const xmlText = await zip.file('word/document.xml')!.async('text');

    expect(xmlText).toContain('w:val="Heading1"');
    expect(xmlText).toContain('w:val="Heading2"');
    expect(xmlText).toContain('w:val="Heading3"');

    expect(xmlText).toContain('Title');
    expect(xmlText).toContain('Subtitle');
    expect(xmlText).toContain('Section');
  });

  it('exports bold text with w:b element', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [
            {
              type: 'strong',
              children: [{ type: 'text', value: 'bold text' }],
            } satisfies MarkdownStrong,
          ],
        },
      ],
    };

    const zip = await exportAndParse(doc);
    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('<w:b/>');
    expect(xmlText).toContain('bold text');
  });

  it('exports italic text with w:i element', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [
            {
              type: 'emphasis',
              children: [{ type: 'text', value: 'italic text' }],
            } satisfies MarkdownEmphasis,
          ],
        },
      ],
    };

    const zip = await exportAndParse(doc);
    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('<w:i/>');
    expect(xmlText).toContain('italic text');
  });

  it('exports inline code with monospace font', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [{ type: 'inlineCode', value: 'console.log()' } satisfies MarkdownInlineCode],
        },
      ],
    };

    const zip = await exportAndParse(doc);
    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('Consolas');
    expect(xmlText).toContain('console.log()');
  });

  it('exports prices in prose as text, not inline math', async () => {
    // Two dollar amounts in one paragraph used to parse as inline math, so the
    // exported quote read "45 per visit … 350" in a code font.
    const quote =
      'Weekly lawn care is $45 per visit and the cleanup is $350, so your first month is $530 total.';

    const zip = await exportAndParse(parseMarkdown(quote));
    const xml = await getDocumentXml(zip);
    const text = Array.from(xml.getElementsByTagName('w:t'))
      .map((t) => t.textContent)
      .join('');
    expect(text).toBe(quote);
    expect(await zip.file('word/document.xml')!.async('text')).not.toContain('Consolas');
  });

  it('exports unordered list with numbering', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'list',
          ordered: false,
          children: [
            {
              type: 'listItem',
              children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Item 1' }] }],
            } satisfies MarkdownListItem,
            {
              type: 'listItem',
              children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Item 2' }] }],
            } satisfies MarkdownListItem,
          ],
        } satisfies MarkdownList,
      ],
    };

    const zip = await exportAndParse(doc);

    expect(zip.file('word/numbering.xml')).not.toBeNull();

    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('Item 1');
    expect(xmlText).toContain('Item 2');
    expect(xmlText).toContain('w:numId');

    const numXml = await zip.file('word/numbering.xml')!.async('text');
    expect(numXml).toContain('w:val="bullet"');
  });

  it('exports ordered list with decimal numbering', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'list',
          ordered: true,
          children: [
            {
              type: 'listItem',
              children: [{ type: 'paragraph', children: [{ type: 'text', value: 'First' }] }],
            } satisfies MarkdownListItem,
          ],
        } satisfies MarkdownList,
      ],
    };

    const zip = await exportAndParse(doc);
    const numXml = await zip.file('word/numbering.xml')!.async('text');
    expect(numXml).toContain('w:val="decimal"');
  });

  it('exports tables with rows and cells', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'table',
          children: [
            {
              type: 'tableRow',
              children: [
                {
                  type: 'tableCell',
                  isHeader: true,
                  children: [{ type: 'text', value: 'Name' }],
                } satisfies MarkdownTableCell,
                {
                  type: 'tableCell',
                  isHeader: true,
                  children: [{ type: 'text', value: 'Value' }],
                } satisfies MarkdownTableCell,
              ],
            } satisfies MarkdownTableRow,
            {
              type: 'tableRow',
              children: [
                {
                  type: 'tableCell',
                  children: [{ type: 'text', value: 'A' }],
                } satisfies MarkdownTableCell,
                {
                  type: 'tableCell',
                  children: [{ type: 'text', value: '1' }],
                } satisfies MarkdownTableCell,
              ],
            } satisfies MarkdownTableRow,
          ],
        } satisfies MarkdownTable,
      ],
    };

    const zip = await exportAndParse(doc);
    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('<w:tbl>');
    expect(xmlText).toContain('<w:tr>');
    expect(xmlText).toContain('<w:tc>');
    expect(xmlText).toContain('Name');
    expect(xmlText).toContain('Value');
    // The header row reads as one: bold on a tint, and repeated on each page.
    const [header, body] = xmlText.split('</w:tr>');
    expect(header).toContain('<w:tblHeader/>');
    expect(header).toContain('<w:shd w:val="clear" w:color="auto" w:fill="E6E6E6"/>');
    expect(header).toContain('<w:b/>');
    expect(body).not.toContain('<w:shd');
    expect(body).not.toContain('<w:b/>');
    // One grid column per table column.
    expect(xmlText).toContain('<w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>');
  });

  it('shades a table header from the theme, on paper even for a dark theme', async () => {
    const doc = parseMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |\n');
    const fill = async (themeId: string) => {
      const zip = await JSZip.loadAsync(await markdownDocToDocx(doc, { themeId }));
      const xml = await zip.file('word/document.xml')!.async('text');
      return xml.match(/<w:shd w:val="clear" w:color="auto" w:fill="([0-9A-F]{6})"\/>/)?.[1] ?? '';
    };
    // A tenth of the ink mixed into the page. A dark theme is turned over onto
    // white paper (Word prints no page colour), so its header is pale too.
    expect(await fill('standard')).toBe('E7E8EA');
    expect(await fill('cinematic')).toBe('E7E7E8');
  });

  it('turns a dark theme over onto paper: dark ink, no page colour, legible code', async () => {
    // Gezellig in Word was cream text on a dark page that printed as cream on
    // white, with code near-white on light grey.
    const doc = parseMarkdown('# Plan\n\nBody text.\n\n```js\nconst answer = 42;\n```\n');
    const zip = await JSZip.loadAsync(await markdownDocToDocx(doc, { themeId: 'gezellig' }));
    const documentXml = await zip.file('word/document.xml')!.async('text');
    const stylesXml = await zip.file('word/styles.xml')!.async('text');
    expect(documentXml).not.toContain('<w:background');
    const inks = [...stylesXml.matchAll(/<w:color w:val="([0-9A-F]{6})"\/>/g)].map((m) => m[1]!);
    expect(inks.length).toBeGreaterThan(0);
    for (const ink of inks) {
      expect(contrastRatio(`#${ink}`, '#FFFFFF'), ink).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps every heading style with the paragraph after it', async () => {
    // A heading alone at the foot of a page, its text or picture on the next.
    const zip = await JSZip.loadAsync(await markdownDocToDocx(parseMarkdown('# Plan\n\nBody.')));
    const stylesXml = await zip.file('word/styles.xml')!.async('text');
    const headings = [
      ...stylesXml.matchAll(/<w:style [^>]*w:styleId="Heading\d"[\s\S]*?<\/w:style>/g),
    ];
    expect(headings).toHaveLength(6);
    for (const [style] of headings) expect(style).toContain('<w:pPr><w:keepNext/><w:keepLines/>');
  });

  it('exports code blocks with code styling', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'code',
          value: 'const x = 1;\nconst y = 2;',
        } satisfies MarkdownCodeBlock,
      ],
    };

    const zip = await exportAndParse(doc);
    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('const x = 1;');
    expect(xmlText).toContain('const y = 2;');
    expect(xmlText).toContain('Consolas');
  });

  it('exports blockquotes with quote style', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'blockquote',
          children: [{ type: 'paragraph', children: [{ type: 'text', value: 'A wise quote' }] }],
        } satisfies MarkdownBlockquote,
      ],
    };

    const zip = await exportAndParse(doc);
    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('Quote');
    expect(xmlText).toContain('A wise quote');
  });

  it('exports hyperlinks with relationship', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [
            {
              type: 'link',
              url: 'https://example.com',
              children: [{ type: 'text', value: 'click here' }],
            } satisfies MarkdownLink,
          ],
        },
      ],
    };

    const zip = await exportAndParse(doc);
    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('<w:hyperlink');
    expect(xmlText).toContain('click here');

    const relsText = await zip.file('word/_rels/document.xml.rels')!.async('text');
    expect(relsText).toContain('https://example.com');
    expect(relsText).toContain('TargetMode="External"');
  });

  it('exports thematic breaks', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [{ type: 'thematicBreak' } satisfies MarkdownThematicBreak],
    };

    const zip = await exportAndParse(doc);
    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('w:pBdr');
    expect(xmlText).toContain('w:bottom');
  });

  it('includes core properties when options are provided', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'test' }] }],
    };

    const zip = await exportAndParse(doc, {
      title: 'My Document',
      author: 'Test Author',
    });

    const coreXml = await zip.file('docProps/core.xml')?.async('text');
    expect(coreXml).toBeDefined();
    expect(coreXml).toContain('My Document');
    expect(coreXml).toContain('Test Author');
  });
});

describe('docToDocx', () => {
  it('converts a Doc to docx', async () => {
    const doc = {
      articleId: 'test',
      duration: 10,
      blocks: [
        {
          id: 'block-1',
          startTime: 0,
          duration: 5,
          audioSegment: 0,
          sourceHeading: {
            type: 'heading' as const,
            depth: 1 as const,
            children: [{ type: 'text' as const, value: 'Test Heading' }],
          },
          contents: [
            {
              type: 'paragraph' as const,
              children: [{ type: 'text' as const, value: 'Body text' }],
            },
          ],
        },
      ],
      audio: { segments: [] },
    };

    const buffer = await docToDocx(doc);
    expect(buffer).toBeInstanceOf(ArrayBuffer);
    expect(buffer.byteLength).toBeGreaterThan(0);

    const zip = await JSZip.loadAsync(buffer);
    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('Test Heading');
    expect(xmlText).toContain('Body text');
  });

  it('applies the theme the Doc carries, unless the caller names one', async () => {
    const doc = { ...markdownToDoc(parseMarkdown('# Title\n')), themeId: 'cinematic' };
    const styles = async (options?: Parameters<typeof docToDocx>[1]) =>
      (await JSZip.loadAsync(await docToDocx(doc, options))).file('word/styles.xml')!.async('text');
    expect(await styles()).toContain('w:ascii="Crimson Text"');
    expect(await styles({ themeId: 'documentary' })).not.toContain('w:ascii="Crimson Text"');
  });
});

/**
 * A 24-byte PNG header — enough for `readImageDimensions` to read a 1x1 size.
 * The pixel data is irrelevant; these tests only inspect the OOXML wiring.
 */
const TINY_PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a, // signature
  0x00,
  0x00,
  0x00,
  0x0d,
  0x49,
  0x48,
  0x44,
  0x52, // IHDR chunk header
  0x00,
  0x00,
  0x00,
  0x01,
  0x00,
  0x00,
  0x00,
  0x01, // width = 1, height = 1
]);

async function getRelationships(zip: JSZip, path: string): Promise<Element[]> {
  const file = zip.file(path);
  expect(file, `expected ${path} to exist`).toBeTruthy();
  const xml = new DOMParser().parseFromString(await file!.async('text'), 'application/xml');
  return Array.from(xml.getElementsByTagName('Relationship'));
}

const REL_TYPE_STYLES =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles';
const REL_TYPE_NUMBERING =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering';
const REL_TYPE_HYPERLINK =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';
const REL_TYPE_IMAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';

describe('DOCX relationship ID allocation', () => {
  const COUNT = 120;

  /** 120 paragraphs, each carrying one hyperlink and one image, plus a list. */
  function bigDoc(): {
    doc: MarkdownDocument;
    images: Map<string, { data: Uint8Array; contentType: string }>;
  } {
    const images = new Map<string, { data: Uint8Array; contentType: string }>();
    const children: MarkdownDocument['children'] = [];

    for (let i = 0; i < COUNT; i++) {
      const url = `assets/img${i}.png`;
      images.set(url, { data: TINY_PNG, contentType: 'image/png' });
      children.push({
        type: 'paragraph',
        children: [
          {
            type: 'link',
            url: `https://example.com/page-${i}`,
            children: [{ type: 'text', value: `link ${i}` }],
          } as MarkdownLink,
          { type: 'image', url, alt: `image ${i}` },
        ],
      });
    }

    // A list forces numbering.xml + its relationship into the package.
    children.push({
      type: 'list',
      ordered: true,
      children: [
        {
          type: 'listItem',
          children: [{ type: 'paragraph', children: [{ type: 'text', value: 'item' }] }],
        } as MarkdownListItem,
      ],
    } as MarkdownList);

    return { doc: { type: 'document', children }, images };
  }

  it('emits unique relationship Ids with 120 hyperlinks and 120 images', async () => {
    const { doc, images } = bigDoc();
    const zip = await exportAndParse(doc, { images });
    const rels = await getRelationships(zip, 'word/_rels/document.xml.rels');

    const ids = rels.map((r) => r.getAttribute('Id')!);
    // The real bug: fixed rels started at a hardcoded rId100 while dynamic
    // rels counted up from rId1, so the 99th hyperlink duplicated the styles
    // rel and Word refused (or silently "repaired") the file.
    const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(duplicates).toEqual([]);

    // Sanity: we really did generate enough rels to cross the old cliff.
    expect(rels.filter((r) => r.getAttribute('Type') === REL_TYPE_HYPERLINK)).toHaveLength(COUNT);
    expect(rels.filter((r) => r.getAttribute('Type') === REL_TYPE_IMAGE)).toHaveLength(COUNT);
  });

  it('keeps the styles and numbering relationships intact alongside 120+ dynamic rels', async () => {
    const { doc, images } = bigDoc();
    const zip = await exportAndParse(doc, { images });
    const rels = await getRelationships(zip, 'word/_rels/document.xml.rels');

    const byType = (type: string) => rels.filter((r) => r.getAttribute('Type') === type);

    const styles = byType(REL_TYPE_STYLES);
    expect(styles).toHaveLength(1);
    expect(styles[0]!.getAttribute('Target')).toBe('styles.xml');
    expect(zip.file('word/styles.xml')).toBeTruthy();

    const numbering = byType(REL_TYPE_NUMBERING);
    expect(numbering).toHaveLength(1);
    expect(numbering[0]!.getAttribute('Target')).toBe('numbering.xml');
    expect(zip.file('word/numbering.xml')).toBeTruthy();
  });

  it('resolves every r:id referenced by document.xml to a declared relationship', async () => {
    const { doc, images } = bigDoc();
    const zip = await exportAndParse(doc, { images });
    const rels = await getRelationships(zip, 'word/_rels/document.xml.rels');
    const declared = new Set(rels.map((r) => r.getAttribute('Id')!));

    const xmlText = await zip.file('word/document.xml')!.async('text');
    const referenced = [...xmlText.matchAll(/r:(?:id|embed)="([^"]+)"/g)].map((m) => m[1]!);

    expect(referenced.length).toBe(COUNT * 2); // one hyperlink + one blip each
    const dangling = [...new Set(referenced)].filter((id) => !declared.has(id));
    expect(dangling).toEqual([]);
  });

  it('gives header and footer stories their own independent rels parts', async () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [
            {
              type: 'link',
              url: 'https://example.com/body',
              children: [{ type: 'text', value: 'body' }],
            } as MarkdownLink,
          ],
        },
        {
          type: 'containerDirective',
          name: 'docx-header',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'link',
                  url: 'https://example.com/head',
                  children: [{ type: 'text', value: 'head' }],
                } as MarkdownLink,
              ],
            },
          ],
        } as MarkdownContainerDirective,
      ],
    };

    const zip = await exportAndParse(doc);
    for (const path of ['word/_rels/document.xml.rels', 'word/_rels/header1.xml.rels']) {
      const ids = (await getRelationships(zip, path)).map((r) => r.getAttribute('Id')!);
      expect(new Set(ids).size).toBe(ids.length);
    }

    // The header's hyperlink must be declared on the header's own rels part.
    const headerRels = await getRelationships(zip, 'word/_rels/header1.xml.rels');
    expect(headerRels.filter((r) => r.getAttribute('Type') === REL_TYPE_HYPERLINK)).toHaveLength(1);
  });
});

describe('DOCX export — images resized in the editor', () => {
  it('embeds an <img> the editor wrote at the size it was given', async () => {
    // The editor saves a resized image as raw HTML; it used to export as nothing.
    const doc = parseMarkdown('Before.\n\n<img alt="Shot" src="shot.png" width="192">\n\nAfter.');
    const zip = await exportAndParse(doc, {
      images: new Map([['shot.png', { data: TINY_PNG, contentType: 'image/png' }]]),
    });
    const xml = await zip.file('word/document.xml')!.async('text');
    // 192 CSS px = 2 in = 1828800 EMU; the 1×1 picture keeps its square shape.
    expect(xml).toContain('<wp:extent cx="1828800" cy="1828800"/>');
    expect(xml).toContain('descr="Shot"');
  });
});

describe('task lists', () => {
  it('lead each task with its box instead of a bullet', async () => {
    const zip = await exportAndParse(
      parseMarkdown('- [ ] Book the venue\n- [x] Pay the deposit\n\n- A plain point\n'),
    );
    const xml = await zip.file('word/document.xml')!.async('text');
    const paragraph = (text: string) =>
      xml.split('<w:p>').find((part) => part.includes(text)) ?? '';
    expect(paragraph('Book the venue')).toContain('☐ </w:t>');
    expect(paragraph('Book the venue')).toContain('<w:numId w:val="0"/>');
    expect(paragraph('Pay the deposit')).toContain('☑ </w:t>');
    // An ordinary item keeps its list numbering (its bullet).
    expect(paragraph('A plain point')).toMatch(/<w:numId w:val="[1-9]\d*"\/>/);
    expect(paragraph('A plain point')).not.toMatch(/[☐☑]/);
  });
});

describe('<br> in a table cell', () => {
  it('writes a line break, not run-together text', async () => {
    const zip = await exportAndParse(
      parseMarkdown('| Notes |\n| --- |\n| second row<br>continued |\n'),
    );
    const xml = await zip.file('word/document.xml')!.async('text');
    expect(xml).toMatch(/second row<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t[^>]*>continued/);
  });

  it('draws a checklist the Write view put in a cell, not its HTML', async () => {
    // Insert → Table leaves the caret in the first cell, so Insert → Task
    // List lands there; the editor stores that cell as an HTML envelope.
    const cell =
      '<div data-squisq-table-cell=""><ul data-type="taskList">' +
      '<li data-checked="false" data-type="taskItem"><div><p>Book venue</p></div></li>' +
      '<li data-checked="true" data-type="taskItem"><div><p>Pay deposit</p></div></li>' +
      '</ul></div>';
    const zip = await exportAndParse(parseMarkdown(`| ${cell} | B |\n| --- | --- |\n| c | d |\n`));
    const xml = await zip.file('word/document.xml')!.async('text');
    expect(xml).not.toContain('data-squisq-table-cell');
    expect(xml).not.toContain('taskItem');
    expect(xml).toMatch(/☐ <\/w:t>.*Book venue/);
    expect(xml).toMatch(/<w:br\/>.*☑ <\/w:t>.*Pay deposit/);
  });
});

describe('paragraph spacing', () => {
  async function stylesDoc(zip: JSZip): Promise<Document> {
    const text = await zip.file('word/styles.xml')!.async('text');
    return new DOMParser().parseFromString(text, 'application/xml');
  }

  function paragraphStyle(styles: Document, styleId: string): Element {
    const style = Array.from(styles.getElementsByTagName('w:style')).find(
      (el) => el.getAttribute('w:styleId') === styleId,
    );
    expect(style, `${styleId} style`).toBeDefined();
    return style!;
  }

  it('puts Word’s 8pt gap between blocks instead of stacking them flush', async () => {
    const zip = await exportAndParse(parseMarkdown('**Role**\n\nJan 2021 – Dec 2023\n'));
    const styles = await stylesDoc(zip);
    const defaults = styles.getElementsByTagName('w:pPrDefault')[0]!;
    const spacing = defaults.getElementsByTagName('w:spacing')[0];
    expect(spacing?.getAttribute('w:after')).toBe('160');
    // On Normal it would outrank the table cells' and lists' own spacing.
    expect(paragraphStyle(styles, 'Normal').getElementsByTagName('w:spacing')).toHaveLength(0);
  });

  it('keeps list items and code lines together, spacing only the block', async () => {
    const zip = await exportAndParse(parseMarkdown('- one\n- two\n\n```\na\nb\n```\n'));
    const styles = await stylesDoc(zip);
    for (const styleId of ['ListParagraph', 'Code']) {
      expect(
        paragraphStyle(styles, styleId).getElementsByTagName('w:contextualSpacing'),
        styleId,
      ).toHaveLength(1);
    }
  });

  it('leaves table cells unpadded', async () => {
    const zip = await exportAndParse(parseMarkdown('| A | B |\n| --- | :-: |\n| 1 | 2 |\n'));
    const xml = await getDocumentXml(zip);
    const cells = Array.from(xml.getElementsByTagName('w:tc'));
    expect(cells).toHaveLength(4);
    for (const cell of cells) {
      const spacing = cell.getElementsByTagName('w:spacing')[0];
      expect(spacing?.getAttribute('w:after')).toBe('0');
    }
    expect(cells[3]!.getElementsByTagName('w:jc')[0]?.getAttribute('w:val')).toBe('center');
  });
});

describe('footnote bodies', () => {
  const PIXEL = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  async function part(zip: JSZip, path: string): Promise<Document> {
    const text = await zip.file(path)!.async('text');
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    expect(xml.getElementsByTagName('parsererror'), path).toHaveLength(0);
    return xml;
  }

  it('keeps the links and pictures of a note with the footnotes part', async () => {
    const zip = await exportAndParse(
      parseMarkdown(
        'See [home](https://home.test)[^1].\n\n[^1]: See [the site](https://note.test) ![dot](a.png).\n',
      ),
      { images: new Map([['a.png', { data: PIXEL, contentType: 'image/png' }]]) },
    );
    const notes = await part(zip, 'word/footnotes.xml');
    const rels = await part(zip, 'word/_rels/footnotes.xml.rels');
    const targets = new Map(
      Array.from(rels.getElementsByTagName('Relationship')).map((rel) => [
        rel.getAttribute('Id'),
        rel.getAttribute('Target'),
      ]),
    );
    const link = notes.getElementsByTagName('w:hyperlink')[0]!;
    expect(targets.get(link.getAttribute('r:id'))).toBe('https://note.test');
    const picture = notes.getElementsByTagName('a:blip')[0]!;
    const media = targets.get(picture.getAttribute('r:embed'))!;
    expect(zip.file(`word/${media}`)).toBeTruthy();

    const documentRels = await zip.file('word/_rels/document.xml.rels')!.async('text');
    expect(documentRels).toContain('https://home.test');
    expect(documentRels).not.toContain('https://note.test');
    expect(documentRels).not.toContain(media);
  });

  it('keeps every kind of block, ending in a paragraph', async () => {
    const zip = await exportAndParse(
      parseMarkdown(
        'Text[^1].\n\n[^1]: Intro\n\n    - item a\n\n    > quoted\n\n    ```\n    code()\n    ```\n\n' +
          '    | A |\n    | --- |\n    | cell |\n',
      ),
    );
    const notes = await part(zip, 'word/footnotes.xml');
    const [, , note] = Array.from(notes.getElementsByTagName('w:footnote'));
    for (const words of ['Intro', 'item a', 'quoted', 'code()', 'cell']) {
      expect(note!.textContent).toContain(words);
    }
    expect(note!.getElementsByTagName('w:tbl')).toHaveLength(1);
    expect(note!.lastElementChild!.localName).toBe('p');
  });

  it('writes a definition indented under another as a note of its own', async () => {
    const zip = await exportAndParse(
      parseMarkdown('One[^a] and two[^b].\n\n[^a]: Note A.\n\n    [^b]: Note B nested.\n'),
    );
    const notes = await part(zip, 'word/footnotes.xml');
    const texts = Array.from(notes.getElementsByTagName('w:footnote')).map((n) => n.textContent);
    expect(texts).toContain(' Note A.');
    expect(texts).toContain(' Note B nested.');
  });

  it('begin with the number of the note, on a line of its own before anything but text', async () => {
    const zip = await exportAndParse(
      parseMarkdown('A[^1] B[^2].\n\n[^1]: Words.\n\n[^2]:\n    - item\n'),
    );
    const notes = await part(zip, 'word/footnotes.xml');
    const [, , words, list] = Array.from(notes.getElementsByTagName('w:footnote'));
    for (const note of [words!, list!]) {
      const first = note.getElementsByTagName('w:p')[0]!;
      expect(first.getElementsByTagName('w:footnoteRef')).toHaveLength(1);
      expect(note.getElementsByTagName('w:footnoteRef')).toHaveLength(1);
    }
    expect(words!.getElementsByTagName('w:p')).toHaveLength(1);
    expect(list!.getElementsByTagName('w:p')[0]!.textContent?.trim()).toBe('');
  });

  /** The marks of the body in order, and the ids the notes part holds. */
  async function marks(doc: MarkdownDocument) {
    const zip = await exportAndParse(doc);
    const ids = (parent: Document, name: string) =>
      Array.from(parent.getElementsByTagName(name)).map((el) => el.getAttribute('w:id'));
    const body = await part(zip, 'word/document.xml');
    const notes = await part(zip, 'word/footnotes.xml');
    return { body, notes, marks: ids(body, 'w:footnoteReference'), ids: ids(notes, 'w:footnote') };
  }

  it('mark each note once in the body, since Word rejects a file that does so twice', async () => {
    const source = 'One[^a] and again[^a], then[^b].\n\n[^a]: Note A.\n\n[^b]: As in[^a].\n';
    const { body, notes, marks: found } = await marks(parseMarkdown(source));
    expect(found).toEqual(['1', '2']);
    // The other citations are Word's cross-references to the bookmarked mark.
    const bookmark = body.getElementsByTagName('w:bookmarkStart')[0]!;
    expect(bookmark.nextElementSibling!.getElementsByTagName('w:footnoteReference')).toHaveLength(
      1,
    );
    const fields = [body, notes].map((xml) => xml.getElementsByTagName('w:fldSimple')[0]!);
    for (const field of fields) {
      expect(field.getAttribute('w:instr')).toContain(
        `NOTEREF ${bookmark.getAttribute('w:name')} `,
      );
      expect(field.textContent).toBe('1');
    }
  });

  it('give a mark at the end to a note the text does not cite, and every mark a note', async () => {
    const { body, marks: found } = await marks(
      parseMarkdown('One[^a].\n\n[^a]: See[^b].\n\n[^b]: Note B.\n\n[^c]: Uncited.\n'),
    );
    expect(found).toEqual(['1', '2', '3']);
    const paragraphs = Array.from(body.getElementsByTagName('w:p'));
    expect(paragraphs[1]!.getElementsByTagName('w:footnoteReference')).toHaveLength(2);

    const dangling = await marks({
      type: 'document',
      children: [
        { type: 'paragraph', children: [{ type: 'footnoteReference', identifier: 'gone' }] },
      ],
    });
    expect(dangling.ids).toContain(dangling.marks[0]);
  });
});

describe('list numbering', () => {
  it('starts an ordered list at its own number, at its own level only', async () => {
    const zip = await exportAndParse(parseMarkdown('5. five\n\n   3. inner\n\n6. six\n'));
    const xml = new DOMParser().parseFromString(
      await zip.file('word/numbering.xml')!.async('text'),
      'application/xml',
    );
    const starts = Array.from(xml.getElementsByTagName('w:abstractNum')).map((def) =>
      Array.from(def.getElementsByTagName('w:start'))
        .slice(0, 3)
        .map((el) => el.getAttribute('w:val')),
    );
    expect(starts).toEqual([
      ['5', '1', '1'],
      ['1', '3', '1'],
    ]);
  });

  it('gives every item its marker and its indent, deeper than the nine levels Word has', async () => {
    const depths = Array.from({ length: 12 }, (_, depth) => depth);
    const source = depths.map((depth) => `${'  '.repeat(depth)}- level ${depth}\n`).join('');
    const bytes = await markdownDocToDocx(parseMarkdown(`${source}\n  Back at level 0.\n`));
    const xml = await getDocumentXml(await JSZip.loadAsync(bytes));
    const items = Array.from(xml.getElementsByTagName('w:p')).slice(0, depths.length);
    const levels = items.map((p) => p.getElementsByTagName('w:ilvl')[0]?.getAttribute('w:val'));
    expect(levels).toEqual(depths.map((depth) => String(Math.min(depth, 8))));
    const lefts = items.map((p) => p.getElementsByTagName('w:ind')[0]?.getAttribute('w:left'));
    expect(lefts.slice(9)).toEqual(['7200', '7920', '8640']);

    const back = stringifyMarkdown(await docxToMarkdownDoc(bytes));
    for (const depth of depths)
      expect(back).toMatch(new RegExp(`^ {${depth * 2}}- level ${depth}$`, 'm'));
  });

  it('starts an ordered list deeper than nine levels at its own number', async () => {
    const outer = Array.from({ length: 9 }, (_, depth) => `${'  '.repeat(depth)}- a\n`).join('');
    const zip = await exportAndParse(parseMarkdown(`${outer}\n${'  '.repeat(9)}4. four\n`));
    const xml = new DOMParser().parseFromString(
      await zip.file('word/numbering.xml')!.async('text'),
      'application/xml',
    );
    const last = Array.from(xml.getElementsByTagName('w:abstractNum')).slice(-1)[0]!;
    const starts = Array.from(last.getElementsByTagName('w:start'));
    expect(starts.slice(-1)[0]!.getAttribute('w:val')).toBe('4');
  });
});

describe('reference-style links and images', () => {
  it('are written as the links and images they stand for', async () => {
    const zip = await exportAndParse(
      parseMarkdown('See [the *guide*][g] and ![dot][d].\n\n[g]: https://guide.test\n[d]: a.png\n'),
      { images: new Map([['a.png', { data: new Uint8Array(8), contentType: 'image/png' }]]) },
    );
    const link = (await getDocumentXml(zip)).getElementsByTagName('w:hyperlink')[0]!;
    expect(link.textContent).toBe('the guide');
    expect(await zip.file('word/_rels/document.xml.rels')!.async('text')).toContain(
      'https://guide.test',
    );
    expect(zip.file('word/media/image1.png')).toBeTruthy();
  });

  it('keep their words without a definition, as mentions and directives do', async () => {
    const xml = await getDocumentXml(
      await exportAndParse({
        type: 'document',
        children: [
          {
            type: 'paragraph',
            children: [
              {
                type: 'linkReference',
                identifier: 'x',
                referenceType: 'full',
                children: [{ type: 'text', value: 'words ' }],
              },
              { type: 'imageReference', identifier: 'y', referenceType: 'full', alt: 'a chart' },
              { type: 'mention', targetKind: 'user', targetId: '1', displayName: 'Jane Doe' },
              { type: 'textDirective', name: 'kbd', children: [{ type: 'text', value: ' Esc' }] },
            ],
          },
        ],
      }),
    );
    expect(xml.documentElement.textContent).toBe('words [Image: a chart]@Jane Doe Esc');
  });
});

describe('text that looks like markup', () => {
  it('keeps a literal <> from a raw HTML block', async () => {
    const zip = await exportAndParse(parseMarkdown('<div>SELECT * WHERE a <> b</div>\n'));
    expect((await getDocumentXml(zip)).documentElement.textContent).toBe('SELECT * WHERE a <> b');
  });

  it('prints the text of raw HTML, not its entities, styles or comments', async () => {
    const zip = await exportAndParse(
      parseMarkdown(
        '<p>Fish &amp; chips</p>\n\n<style>p{color:red}</style>\n\n<!-- note a > b -->\n',
      ),
    );
    expect((await getDocumentXml(zip)).documentElement.textContent).toBe('Fish & chips');
  });

  it('keeps the label of a directive container above its content', async () => {
    const zip = await exportAndParse(parseMarkdown(':::details[Packing list]\nGate code.\n:::\n'));
    expect((await getDocumentXml(zip)).documentElement.textContent).toBe('Packing listGate code.');
  });
});

describe('fonts', () => {
  const BODY = parseMarkdown('# Title\n\nBody\n');

  async function partXml(
    path: string,
    options: Parameters<typeof markdownDocToDocx>[1],
  ): Promise<Document> {
    const zip = await exportAndParse(BODY, options);
    return new DOMParser().parseFromString(await zip.file(path)!.async('text'), 'application/xml');
  }

  /** The typeface of the document defaults and of Heading 1. */
  async function typefaces(options: Parameters<typeof markdownDocToDocx>[1]) {
    const styles = await partXml('word/styles.xml', options);
    const ascii = (parent: Element) =>
      parent.getElementsByTagName('w:rFonts')[0]!.getAttribute('w:ascii');
    const heading = Array.from(styles.getElementsByTagName('w:style')).find(
      (el) => el.getAttribute('w:styleId') === 'Heading1',
    )!;
    return [ascii(styles.getElementsByTagName('w:docDefaults')[0]!), ascii(heading)];
  }

  it.each(['standard', 'standard-dark', 'gezellig'])(
    'writes a face Word can find for the CSS keywords of %s',
    async (themeId) => {
      expect((await typefaces({ themeId }))[0]).toBe('Segoe UI');
    },
  );

  it('falls back to Calibri when a theme names a stack nobody knows', async () => {
    const theme: Theme = {
      ...DEFAULT_THEME,
      id: 'unknown-stack',
      typography: {
        ...DEFAULT_THEME.typography,
        bodyFont: { stackId: 'unknown-id' },
        titleFont: { stackId: 'unknown-id' },
      },
    };
    const themeRegistry = createThemeRegistry([theme]);
    expect(await typefaces({ themeId: theme.id, themeRegistry })).toEqual(['Calibri', 'Calibri']);
  });

  it('sets the body size from defaultFontSize', async () => {
    const styles = await partXml('word/styles.xml', { defaultFontSize: 10.5 });
    const defaults = styles.getElementsByTagName('w:docDefaults')[0]!;
    expect(defaults.getElementsByTagName('w:sz')[0]!.getAttribute('w:val')).toBe('21');
    expect(defaults.getElementsByTagName('w:szCs')[0]!.getAttribute('w:val')).toBe('21');
  });

  it('describes only Calibri as Calibri in the font table', async () => {
    const fonts = async (options: Parameters<typeof markdownDocToDocx>[1]) =>
      Array.from((await partXml('word/fontTable.xml', options)).getElementsByTagName('w:font')).map(
        (font) => [
          font.getAttribute('w:name'),
          font.getElementsByTagName('w:panose1')[0]?.getAttribute('w:val'),
          font.getElementsByTagName('w:family')[0]?.getAttribute('w:val'),
        ],
      );
    expect((await fonts({}))[0]).toEqual(['Calibri', '020F0502020204030204', 'swiss']);
    expect((await fonts({ defaultFont: 'Georgia' }))[0]).toEqual(['Georgia', undefined, 'auto']);
    expect((await fonts({ themeId: 'cinematic' }))[0]).toEqual(['Crimson Text', undefined, 'auto']);
  });
});

describe('link text', () => {
  it('looks like a link in every kind of formatting, struck out when the link is', async () => {
    const xml = await getDocumentXml(
      await exportAndParse(
        parseMarkdown('[plain **bold** `code`](https://a.test) and ~~[gone](https://b.test)~~\n'),
        { themeId: 'documentary' },
      ),
    );
    const runs = Array.from(xml.getElementsByTagName('w:hyperlink')).flatMap((link) =>
      Array.from(link.getElementsByTagName('w:r')),
    );
    expect(runs.map((run) => run.textContent)).toEqual(['plain ', 'bold', ' ', 'code', 'gone']);
    for (const run of runs) {
      const value = (name: string) =>
        run.getElementsByTagName(name)[0]?.getAttribute('w:val') ?? undefined;
      expect([value('w:rStyle'), value('w:color'), value('w:u')], run.textContent ?? '').toEqual([
        'Hyperlink',
        '0563C1',
        'single',
      ]);
    }
    expect(runs[1]!.getElementsByTagName('w:b')).toHaveLength(1);
    expect(runs[3]!.getElementsByTagName('w:rFonts')).toHaveLength(1);
    expect(runs.map((run) => run.getElementsByTagName('w:strike').length)).toEqual([0, 0, 0, 0, 1]);
  });

  it('keeps strikethrough, superscript and subscript inside the link', async () => {
    const xml = await getDocumentXml(
      await exportAndParse(
        parseMarkdown('[a ~~b~~ c<sup>2</sup> d<sub>3</sub>](https://a.test)\n'),
      ),
    );
    const link = xml.getElementsByTagName('w:hyperlink')[0]!;
    const formats = Array.from(link.getElementsByTagName('w:r')).map((run) => [
      run.textContent,
      // The schema fixes this order.
      ...Array.from(run.getElementsByTagName('w:rPr')[0]!.children).map(
        (part) => `${part.localName}=${part.getAttribute('w:val') ?? ''}`,
      ),
    ]);
    const look = ['color=0563C1', 'u=single'];
    expect(formats).toEqual([
      ['a ', 'rStyle=Hyperlink', ...look],
      ['b', 'rStyle=Hyperlink', 'strike=', ...look],
      [' c', 'rStyle=Hyperlink', ...look],
      ['2', 'rStyle=Hyperlink', ...look, 'vertAlign=superscript'],
      [' d', 'rStyle=Hyperlink', ...look],
      ['3', 'rStyle=Hyperlink', ...look, 'vertAlign=subscript'],
    ]);
  });
});

describe('list items of several paragraphs', () => {
  it('number the item once and indent the rest of it', async () => {
    const source =
      '1. one\n\n   more of one\n\n   - inner\n\n     more of inner\n\n   last of one\n\n2. two\n';
    const bytes = await markdownDocToDocx(parseMarkdown(source));
    const xml = await getDocumentXml(await JSZip.loadAsync(bytes));
    const paragraphs = Array.from(xml.getElementsByTagName('w:p')).map((p) => [
      p.textContent,
      p.getElementsByTagName('w:numPr').length,
      p.getElementsByTagName('w:ind')[0]?.getAttribute('w:left') ?? null,
    ]);
    expect(paragraphs).toEqual([
      ['one', 1, null],
      ['more of one', 0, '720'],
      ['inner', 1, null],
      ['more of inner', 0, '1440'],
      ['last of one', 0, '720'],
      ['two', 1, null],
    ]);
    expect(stringifyMarkdown(await docxToMarkdownDoc(bytes))).toBe(source);
  });
});

describe('videos below the top level', () => {
  it('stay links whether or not the document also has a video of its own', async () => {
    const alert = '> [!NOTE]\n> https://youtu.be/aqz-KE-bpKQ\n';
    for (const [source, videos] of [
      [alert, 0],
      [`https://youtu.be/dQw4w9WgXcQ\n\n${alert}`, 1],
    ] as const) {
      const xml = await (
        await exportAndParse(parseMarkdown(source))
      )
        .file('word/document.xml')!
        .async('text');
      expect(xml.match(/webVideoPr/g)?.length ?? 0).toBe(videos);
    }
  });
});
