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

import { parseMarkdown } from '@bendyline/squisq/markdown';
import { contrastRatio } from '@bendyline/squisq/schemas';

import { markdownDocToDocx, docToDocx } from '../docx/export';

// ============================================
// Helpers
// ============================================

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

function _getBodyParagraphs(doc: Document): Element[] {
  const body = doc.getElementsByTagName('w:body')[0];
  return Array.from(body.children).filter((el) => el.localName === 'p');
}

// ============================================
// Basic Structure
// ============================================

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

  // ============================================
  // Headings
  // ============================================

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

    // Verify heading styles are present
    expect(xmlText).toContain('w:val="Heading1"');
    expect(xmlText).toContain('w:val="Heading2"');
    expect(xmlText).toContain('w:val="Heading3"');

    // Verify heading text
    expect(xmlText).toContain('Title');
    expect(xmlText).toContain('Subtitle');
    expect(xmlText).toContain('Section');
  });

  // ============================================
  // Inline Formatting
  // ============================================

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

  // ============================================
  // Lists
  // ============================================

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

    // Should have numbering.xml
    expect(zip.file('word/numbering.xml')).not.toBeNull();

    const xmlText = await zip.file('word/document.xml')!.async('text');
    expect(xmlText).toContain('Item 1');
    expect(xmlText).toContain('Item 2');
    expect(xmlText).toContain('w:numId');

    // Numbering should be bullet type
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

  // ============================================
  // Tables
  // ============================================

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
    const brightness = (hex: string) => parseInt(hex.slice(0, 2), 16);
    // A tenth of the ink mixed into the page. A dark theme is turned over onto
    // white paper (Word prints no page colour), so its header is pale too.
    expect(brightness(await fill('standard'))).toBeGreaterThan(220);
    expect(brightness(await fill('cinematic'))).toBeGreaterThan(200);
  });

  it('turns a dark theme over onto paper: dark ink, no page colour, legible code', async () => {
    // The review's case: Gezellig in Word was cream text on a dark page that
    // printed as cream on white, with code near-white on light grey.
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

  // ============================================
  // Code Blocks
  // ============================================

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

  // ============================================
  // Blockquotes
  // ============================================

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

  // ============================================
  // Hyperlinks
  // ============================================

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

    // Check relationships
    const relsText = await zip.file('word/_rels/document.xml.rels')!.async('text');
    expect(relsText).toContain('https://example.com');
    expect(relsText).toContain('TargetMode="External"');
  });

  // ============================================
  // Thematic Break
  // ============================================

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

  // ============================================
  // Core Properties
  // ============================================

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

// ============================================
// docToDocx convenience wrapper
// ============================================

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
});

// ============================================
// Relationship ID Allocation (regression)
// ============================================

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
    expect(new Set(ids).size).toBe(ids.length);

    // Sanity: we really did generate enough rels to cross the old cliff.
    expect(rels.filter((r) => r.getAttribute('Type') === REL_TYPE_HYPERLINK)).toHaveLength(COUNT);
    expect(rels.filter((r) => r.getAttribute('Type') === REL_TYPE_IMAGE)).toHaveLength(COUNT);
    expect(ids.length).toBeGreaterThan(100);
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

    // The styles rel must not have been shadowed by a hyperlink/image rel.
    const stylesId = styles[0]!.getAttribute('Id');
    expect(rels.filter((r) => r.getAttribute('Id') === stylesId)).toHaveLength(1);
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
    expect(paragraph('A plain point')).not.toContain('<w:numId w:val="0"/>');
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
