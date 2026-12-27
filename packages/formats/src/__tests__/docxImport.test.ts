/**
 * Tests for DOCX import: docxToMarkdownDoc, docxToDoc.
 *
 * Builds minimal .docx test fixtures programmatically using our own
 * OOXML writer (dogfooding the shared layer), then imports them.
 */

import { describe, it, expect } from 'vitest';
import { createPackage } from '../ooxml/writer';
import {
  NS_WML,
  NS_R,
  NS_DRAWINGML,
  NS_WP_DRAWING,
  REL_IMAGE,
  REL_OFFICE_DOCUMENT,
  REL_STYLES,
  REL_NUMBERING,
  REL_HYPERLINK,
  REL_HEADER,
  REL_FOOTER,
  CONTENT_TYPE_DOCX_DOCUMENT,
  CONTENT_TYPE_DOCX_STYLES,
  CONTENT_TYPE_DOCX_NUMBERING,
  CONTENT_TYPE_DOCX_HEADER,
  CONTENT_TYPE_DOCX_FOOTER,
} from '../ooxml/namespaces';
import { xmlDeclaration } from '../ooxml/xmlUtils';
import { docxToContainer, docxToMarkdownDoc, docxToDoc } from '../docx/import';
import type { DocxImportOptions } from '../docx/import';
import { docToMarkdown } from '@bendyline/squisq/doc';
import { stringifyMarkdown } from '@bendyline/squisq/markdown';
import type {
  MarkdownHeading,
  MarkdownParagraph,
  MarkdownList,
  MarkdownTable,
  MarkdownText,
  MarkdownStrong,
  MarkdownEmphasis,
  MarkdownStrikethrough,
  MarkdownLink,
  MarkdownInlineNode,
} from '@bendyline/squisq/markdown';

interface DocxFixtureOptions {
  bodyXml: string;
  stylesXml?: string;
  numberingXml?: string;
  documentRels?: Array<{
    id: string;
    type: string;
    target: string;
    targetMode?: 'External';
  }>;
  extraParts?: Array<{ path: string; content: string; contentType: string }>;
}

async function buildTestDocx(options: DocxFixtureOptions): Promise<ArrayBuffer> {
  const pkg = createPackage();

  const documentXml =
    xmlDeclaration() +
    `<w:document xmlns:w="${NS_WML}" xmlns:r="${NS_R}">` +
    `<w:body>${options.bodyXml}</w:body>` +
    `</w:document>`;
  pkg.addPart('word/document.xml', documentXml, CONTENT_TYPE_DOCX_DOCUMENT);

  if (options.stylesXml) {
    pkg.addPart('word/styles.xml', options.stylesXml, CONTENT_TYPE_DOCX_STYLES);
  } else {
    // Minimal default styles
    const defaultStyles =
      xmlDeclaration() +
      `<w:styles xmlns:w="${NS_WML}">` +
      `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/></w:style>` +
      `</w:styles>`;
    pkg.addPart('word/styles.xml', defaultStyles, CONTENT_TYPE_DOCX_STYLES);
  }

  if (options.numberingXml) {
    pkg.addPart('word/numbering.xml', options.numberingXml, CONTENT_TYPE_DOCX_NUMBERING);
  }

  for (const part of options.extraParts ?? []) {
    pkg.addPart(part.path, part.content, part.contentType);
  }

  pkg.addRelationship('', {
    id: 'rId1',
    type: REL_OFFICE_DOCUMENT,
    target: 'word/document.xml',
  });

  pkg.addRelationship('word/document.xml', {
    id: 'rIdStyles',
    type: REL_STYLES,
    target: 'styles.xml',
  });

  if (options.numberingXml) {
    pkg.addRelationship('word/document.xml', {
      id: 'rIdNumbering',
      type: REL_NUMBERING,
      target: 'numbering.xml',
    });
  }

  if (options.documentRels) {
    for (const rel of options.documentRels) {
      pkg.addRelationship('word/document.xml', {
        id: rel.id,
        type: rel.type,
        target: rel.target,
        ...(rel.targetMode ? { targetMode: rel.targetMode } : {}),
      });
    }
  }

  return pkg.toArrayBuffer();
}

/** Stand-in picture bytes, and the part and relationship that hold them. */
const PICTURE_BYTES = 'picture';
const PICTURE_PARTS = {
  documentRels: [{ id: 'rIdPic', type: REL_IMAGE, target: 'media/image1.png' }],
  extraParts: [{ path: 'word/media/image1.png', content: PICTURE_BYTES, contentType: 'image/png' }],
};

function pictureXml(relId: string, alt: string): string {
  return (
    `<w:drawing><wp:inline xmlns:wp="${NS_WP_DRAWING}"><wp:docPr id="1" name="Picture 1" descr="${alt}"/>` +
    `<a:blip xmlns:a="${NS_DRAWINGML}" r:embed="${relId}"/></wp:inline></w:drawing>`
  );
}

describe('docxToMarkdownDoc', () => {
  it('imports headings based on paragraph style', async () => {
    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p>` +
        `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Subtitle</w:t></w:r></w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    expect(doc.type).toBe('document');
    expect(doc.children.length).toBe(2);

    expect(doc.children[0].type).toBe('heading');
    const h1 = doc.children[0] as MarkdownHeading;
    expect(h1.depth).toBe(1);
    expect(h1.children[0].type).toBe('text');
    expect((h1.children[0] as MarkdownText).value).toBe('Title');

    expect(doc.children[1].type).toBe('heading');
    const h2 = doc.children[1] as MarkdownHeading;
    expect(h2.depth).toBe(2);
    expect((h2.children[0] as MarkdownText).value).toBe('Subtitle');
  });

  it('imports plain paragraphs', async () => {
    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:r><w:t>Hello world</w:t></w:r></w:p>` +
        `<w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    expect(doc.children.length).toBe(2);
    expect(doc.children[0].type).toBe('paragraph');
    expect(((doc.children[0] as MarkdownParagraph).children[0] as MarkdownText).value).toBe(
      'Hello world',
    );
  });

  it('imports visible content inside controls, revisions, and text boxes once', async () => {
    const data = await buildTestDocx({
      bodyXml:
        `<w:p>` +
        `<w:r><w:t>Body </w:t></w:r>` +
        `<w:sdt><w:sdtContent><w:r><w:t>controlled </w:t></w:r></w:sdtContent></w:sdt>` +
        `<w:ins><w:r><w:t>inserted </w:t></w:r></w:ins>` +
        `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
        `<mc:Choice><w:drawing><w:txbxContent><w:p><w:r><w:t>text box</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice>` +
        `<mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t>fallback duplicate</w:t></w:r></w:p></w:txbxContent></w:pict></mc:Fallback>` +
        `</mc:AlternateContent>` +
        `</w:p>`,
    });

    const paragraph = docText(await docxToMarkdownDoc(data));
    expect(paragraph).toContain('Body controlled inserted text box');
    expect(paragraph).not.toContain('fallback duplicate');
  });

  it('skips empty paragraphs', async () => {
    const data = await buildTestDocx({
      bodyXml: `<w:p><w:pPr/></w:p><w:p><w:r><w:t>Text</w:t></w:r></w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    expect(doc.children.length).toBe(1);
    expect(((doc.children[0] as MarkdownParagraph).children[0] as MarkdownText).value).toBe('Text');
  });

  it('imports bold text', async () => {
    const data = await buildTestDocx({
      bodyXml: `<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>bold</w:t></w:r></w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    const para = doc.children[0] as MarkdownParagraph;
    expect(para.children[0].type).toBe('strong');
    const strong = para.children[0] as MarkdownStrong;
    expect(strong.children[0].type).toBe('text');
    expect((strong.children[0] as MarkdownText).value).toBe('bold');
  });

  it('imports italic text', async () => {
    const data = await buildTestDocx({
      bodyXml: `<w:p><w:r><w:rPr><w:i/></w:rPr><w:t>italic</w:t></w:r></w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    const para = doc.children[0] as MarkdownParagraph;
    expect(para.children[0].type).toBe('emphasis');
    const em = para.children[0] as MarkdownEmphasis;
    expect((em.children[0] as MarkdownText).value).toBe('italic');
  });

  it('imports strikethrough text', async () => {
    const data = await buildTestDocx({
      bodyXml: `<w:p><w:r><w:rPr><w:strike/></w:rPr><w:t>struck</w:t></w:r></w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    const para = doc.children[0] as MarkdownParagraph;
    const del = para.children[0] as MarkdownStrikethrough;
    expect(del.type).toBe('delete');
    expect((del.children[0] as MarkdownText).value).toBe('struck');
  });

  it('imports bold+italic combined formatting', async () => {
    const data = await buildTestDocx({
      bodyXml: `<w:p><w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>bold italic</w:t></w:r></w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    const para = doc.children[0] as MarkdownParagraph;
    // Should be strong > emphasis > text (bold wraps italic wraps text)
    const strong = para.children[0] as MarkdownStrong;
    expect(strong.type).toBe('strong');
    const em = strong.children[0] as MarkdownEmphasis;
    expect(em.type).toBe('emphasis');
    expect((em.children[0] as MarkdownText).value).toBe('bold italic');
  });

  it('merges adjacent plain text runs', async () => {
    const data = await buildTestDocx({
      bodyXml: `<w:p>` + `<w:r><w:t>Hello </w:t></w:r>` + `<w:r><w:t>world</w:t></w:r>` + `</w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    const para = doc.children[0] as MarkdownParagraph;
    expect(para.children.length).toBe(1);
    expect(para.children[0].type).toBe('text');
    expect((para.children[0] as MarkdownText).value).toBe('Hello world');
  });

  it('normalizes Word boundary spaces without emitting Markdown space entities', async () => {
    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:r><w:t xml:space="preserve"> Plain paragraph </w:t></w:r></w:p>` +
        `<w:p>` +
        `<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">The </w:t></w:r>` +
        `<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">Way to Heaven </w:t></w:r>` +
        `</w:p>` +
        `<w:p><w:r><w:t xml:space="preserve"> </w:t></w:r></w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    const markdown = stringifyMarkdown(doc);

    expect(doc.children).toHaveLength(2);
    expect(markdown).toBe('Plain paragraph\n\n*The* *Way to Heaven*\n');
    expect(markdown).not.toContain('&#x20;');
  });

  it('imports hyperlinks', async () => {
    const data = await buildTestDocx({
      bodyXml:
        `<w:p>` +
        `<w:hyperlink r:id="rId10">` +
        `<w:r><w:t>click me</w:t></w:r>` +
        `</w:hyperlink>` +
        `</w:p>`,
      documentRels: [
        {
          id: 'rId10',
          type: REL_HYPERLINK,
          target: 'https://example.com',
          targetMode: 'External',
        },
      ],
    });

    const doc = await docxToMarkdownDoc(data);
    const para = doc.children[0] as MarkdownParagraph;
    const link = para.children[0] as MarkdownLink;
    expect(link.type).toBe('link');
    expect(link.url).toBe('https://example.com');
    expect(link.children[0].type).toBe('text');
    expect((link.children[0] as MarkdownText).value).toBe('click me');
  });

  it('imports bullet lists', async () => {
    const numberingXml =
      xmlDeclaration() +
      `<w:numbering xmlns:w="${NS_WML}">` +
      `<w:abstractNum w:abstractNumId="1">` +
      `<w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>` +
      `</w:abstractNum>` +
      `<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>` +
      `</w:numbering>`;

    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>` +
        `<w:r><w:t>Item A</w:t></w:r></w:p>` +
        `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>` +
        `<w:r><w:t>Item B</w:t></w:r></w:p>`,
      numberingXml,
    });

    const doc = await docxToMarkdownDoc(data);
    expect(doc.children[0].type).toBe('list');
    const list = doc.children[0] as MarkdownList;
    expect(list.ordered).toBe(false);
    expect(list.children.length).toBe(2);
    expect(list.children[0].type).toBe('listItem');
    const listPara = list.children[0].children[0] as MarkdownParagraph;
    expect((listPara.children[0] as MarkdownText).value).toBe('Item A');
  });

  it('imports ordered lists', async () => {
    const numberingXml =
      xmlDeclaration() +
      `<w:numbering xmlns:w="${NS_WML}">` +
      `<w:abstractNum w:abstractNumId="2">` +
      `<w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>` +
      `</w:abstractNum>` +
      `<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>` +
      `</w:numbering>`;

    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr>` +
        `<w:r><w:t>First</w:t></w:r></w:p>` +
        `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr>` +
        `<w:r><w:t>Second</w:t></w:r></w:p>`,
      numberingXml,
    });

    const doc = await docxToMarkdownDoc(data);
    const list = doc.children[0] as MarkdownList;
    expect(list.type).toBe('list');
    expect(list.ordered).toBe(true);
  });

  it('retains nested list text after an empty parent numbering paragraph', async () => {
    const numberingXml =
      xmlDeclaration() +
      `<w:numbering xmlns:w="${NS_WML}">` +
      `<w:abstractNum w:abstractNumId="3">` +
      `<w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>` +
      `<w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/></w:lvl>` +
      `</w:abstractNum>` +
      `<w:num w:numId="3"><w:abstractNumId w:val="3"/></w:num>` +
      `</w:numbering>`;
    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr></w:p>` +
        `<w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr></w:pPr>` +
        `<w:r><w:t>Nested content survives</w:t></w:r></w:p>`,
      numberingXml,
    });

    expect(docText(await docxToMarkdownDoc(data))).toContain('Nested content survives');
  });

  it('imports tables', async () => {
    const data = await buildTestDocx({
      bodyXml:
        `<w:tbl>` +
        `<w:tr>` +
        `<w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>` +
        `<w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>` +
        `</w:tr>` +
        `<w:tr>` +
        `<w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>` +
        `<w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc>` +
        `</w:tr>` +
        `</w:tbl>`,
    });

    const doc = await docxToMarkdownDoc(data);
    expect(doc.children[0].type).toBe('table');
    const table = doc.children[0] as MarkdownTable;
    expect(table.children.length).toBe(2);
    expect(table.children[0].children.length).toBe(2);
    const cell00 = table.children[0].children[0];
    const cell01 = table.children[0].children[1];
    const cell10 = table.children[1].children[0];
    expect((cell00.children[0] as MarkdownText).value).toBe('A');
    expect((cell01.children[0] as MarkdownText).value).toBe('B');
    expect((cell10.children[0] as MarkdownText).value).toBe('1');
  });

  it('flattens nested table contents without losing their text', async () => {
    const data = await buildTestDocx({
      bodyXml:
        `<w:tbl><w:tr><w:tc>` +
        `<w:p><w:r><w:t>Outer</w:t></w:r></w:p>` +
        `<w:tbl><w:tr>` +
        `<w:tc><w:p><w:r><w:t>Nested A</w:t></w:r></w:p></w:tc>` +
        `<w:tc><w:p><w:r><w:t>Nested B</w:t></w:r></w:p></w:tc>` +
        `</w:tr></w:tbl>` +
        `</w:tc></w:tr></w:tbl>`,
    });

    expect(docText(await docxToMarkdownDoc(data))).toContain('Outer Nested A Nested B');
  });

  it('imports the default header and footer as squisq-header / squisq-footer', async () => {
    const headerXml =
      xmlDeclaration() +
      `<w:hdr xmlns:w="${NS_WML}"><w:p><w:r><w:t>Header text</w:t></w:r></w:p></w:hdr>`;
    const footerXml =
      xmlDeclaration() +
      `<w:ftr xmlns:w="${NS_WML}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr>` +
      `<w:r><w:t>Footer text</w:t></w:r></w:p></w:ftr>`;
    const firstXml =
      xmlDeclaration() +
      `<w:hdr xmlns:w="${NS_WML}"><w:p><w:r><w:t>Title page</w:t></w:r></w:p></w:hdr>`;
    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:r><w:t>Body text</w:t></w:r></w:p>` +
        `<w:sectPr><w:headerReference w:type="first" r:id="rIdFirst"/>` +
        `<w:headerReference w:type="default" r:id="rIdHeader"/>` +
        `<w:footerReference w:type="default" r:id="rIdFooter"/></w:sectPr>`,
      documentRels: [
        { id: 'rIdFirst', type: REL_HEADER, target: 'header2.xml' },
        { id: 'rIdHeader', type: REL_HEADER, target: 'header1.xml' },
        { id: 'rIdFooter', type: REL_FOOTER, target: 'footer1.xml' },
      ],
      extraParts: [
        { path: 'word/header1.xml', content: headerXml, contentType: CONTENT_TYPE_DOCX_HEADER },
        { path: 'word/header2.xml', content: firstXml, contentType: CONTENT_TYPE_DOCX_HEADER },
        { path: 'word/footer1.xml', content: footerXml, contentType: CONTENT_TYPE_DOCX_FOOTER },
      ],
    });

    const doc = await docxToMarkdownDoc(data);
    expect(doc.frontmatter).toEqual({
      'squisq-header': 'Header text |',
      'squisq-footer': 'Footer text',
    });
    expect(doc.children.some((node) => node.type === 'containerDirective')).toBe(false);
    expect(docText(doc)).toBe('Body text');
  });

  it('reads tabs as zones and PAGE / NUMPAGES / DATE fields as placeholders', async () => {
    const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const complexField = (instr: string, cached: string) =>
      `<w:r><w:fldChar w:fldCharType="begin"/></w:r>` +
      `<w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r>` +
      `<w:r><w:fldChar w:fldCharType="separate"/></w:r>` +
      run(cached) +
      `<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
    const footerXml =
      xmlDeclaration() +
      `<w:ftr xmlns:w="${NS_WML}"><w:p>` +
      `<w:r><w:rPr><w:b/></w:rPr><w:t>Acme</w:t></w:r><w:r><w:tab/></w:r>` +
      `<w:fldSimple w:instr=' DATE \\@ "MMMM d, yyyy" '>${run('May 1, 2026')}</w:fldSimple>` +
      `<w:r><w:tab/></w:r>` +
      run('Page ') +
      complexField('PAGE', '4') +
      run(' of ') +
      complexField('NUMPAGES', '9') +
      `</w:p></w:ftr>`;
    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:r><w:t>Body</w:t></w:r></w:p>` +
        `<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/></w:sectPr>`,
      documentRels: [{ id: 'rIdFooter', type: REL_FOOTER, target: 'footer1.xml' }],
      extraParts: [
        { path: 'word/footer1.xml', content: footerXml, contentType: CONTENT_TYPE_DOCX_FOOTER },
      ],
    });

    const doc = await docxToMarkdownDoc(data);
    expect(doc.frontmatter).toEqual({
      'squisq-footer': '**Acme** | {[date]} | Page {[page]} of {[pages]}',
    });
  });

  it('keeps a literal pipe in a header zone as text', async () => {
    const headerXml =
      xmlDeclaration() +
      `<w:hdr xmlns:w="${NS_WML}"><w:p><w:pPr><w:jc w:val="right"/></w:pPr>` +
      `<w:r><w:t>Q3 | Q4</w:t></w:r></w:p></w:hdr>`;
    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:r><w:t>Body</w:t></w:r></w:p>` +
        `<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/></w:sectPr>`,
      documentRels: [{ id: 'rIdHeader', type: REL_HEADER, target: 'header1.xml' }],
      extraParts: [
        { path: 'word/header1.xml', content: headerXml, contentType: CONTENT_TYPE_DOCX_HEADER },
      ],
    });
    expect((await docxToMarkdownDoc(data)).frontmatter).toEqual({
      'squisq-header': '| Q3 \\| Q4',
    });
  });

  it('handles empty document', async () => {
    const data = await buildTestDocx({ bodyXml: '' });
    const doc = await docxToMarkdownDoc(data);
    expect(doc.type).toBe('document');
    expect(doc.children.length).toBe(0);
  });

  it('imports line breaks', async () => {
    const data = await buildTestDocx({
      bodyXml: `<w:p><w:r><w:t>Before</w:t></w:r><w:r><w:br/></w:r><w:r><w:t>After</w:t></w:r></w:p>`,
    });

    const doc = await docxToMarkdownDoc(data);
    const para = doc.children[0] as MarkdownParagraph;
    expect(para.children.some((c: MarkdownInlineNode) => c.type === 'break')).toBe(true);
  });

  it('retains tabs as visible word boundaries', async () => {
    const data = await buildTestDocx({
      bodyXml: `<w:p><w:r><w:t>Before</w:t><w:tab/><w:t>After</w:t></w:r></w:p>`,
    });

    expect(docText(await docxToMarkdownDoc(data))).toBe('Before After');
  });
});

function docText(doc: Awaited<ReturnType<typeof docxToMarkdownDoc>>): string {
  const text: string[] = [];
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const value = node as { type?: string; value?: string; children?: unknown[] };
    if ((value.type === 'text' || value.type === 'code') && value.value) text.push(value.value);
    value.children?.forEach(visit);
  };
  visit(doc);
  return text.join(' ').replace(/\s+/g, ' ').trim();
}

describe('docxToDoc', () => {
  it('converts docx to a squisq Doc', async () => {
    const data = await buildTestDocx({
      bodyXml:
        `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Main Title</w:t></w:r></w:p>` +
        `<w:p><w:r><w:t>Some content here.</w:t></w:r></w:p>`,
    });

    const doc = await docxToDoc(data);
    expect(doc.blocks).toHaveLength(1);
    expect(stringifyMarkdown(docToMarkdown(doc))).toBe('# Main Title\n\nSome content here.\n');
  });
});

// ============================================
// Lists
// ============================================

/** A `w:numbering` part: each numId with its levels' formats, `decimal` starting at `start`. */
function numberingPart(lists: Record<string, string[]>, extra = '', start = 1): string {
  const ids = Object.keys(lists);
  return (
    xmlDeclaration() +
    `<w:numbering xmlns:w="${NS_WML}">` +
    ids
      .map(
        (id) =>
          `<w:abstractNum w:abstractNumId="${id}">` +
          lists[id]!.map(
            (format, ilvl) =>
              `<w:lvl w:ilvl="${ilvl}"><w:start w:val="${start}"/>` +
              `<w:numFmt w:val="${format}"/></w:lvl>`,
          ).join('') +
          `</w:abstractNum>`,
      )
      .join('') +
    ids
      .map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/>${extra}</w:num>`)
      .join('') +
    `</w:numbering>`
  );
}

function listParagraph(numId: number, ilvl: number, content: string): string {
  return (
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr>` +
    `<w:r>${content}</w:r></w:p>`
  );
}

describe('nested Word lists', () => {
  it('keeps every level of one numbering definition', async () => {
    const data = await buildTestDocx({
      numberingXml: numberingPart({ 1: ['bullet', 'decimal', 'bullet'] }),
      bodyXml: [
        [0, 'one'],
        [1, 'two'],
        [2, 'three'],
        [1, 'four'],
        [0, 'five'],
      ]
        .map(([ilvl, text]) => listParagraph(1, Number(ilvl), `<w:t>${text}</w:t>`))
        .join(''),
    });
    expect(stringifyMarkdown(await docxToMarkdownDoc(data))).toBe(
      '- one\n\n  1. two\n\n     - three\n\n  2. four\n\n- five\n',
    );
  });

  it('converts a picture in a nested item once', async () => {
    const data = await buildTestDocx({
      numberingXml: numberingPart({ 1: ['bullet', 'bullet'] }),
      bodyXml:
        listParagraph(1, 0, '<w:t>Parent</w:t>') + listParagraph(1, 1, pictureXml('rIdPic', '')),
      ...PICTURE_PARTS,
    });
    const container = await docxToContainer(data);
    const images = (await container.listFiles()).filter((file) => file.path.startsWith('images/'));
    expect(images.map((file) => file.path)).toEqual(['images/image1.png']);
    expect(await container.readDocument()).toContain('(images/image1.png)');
  });

  it('reads the number a list starts at, and a restart of it', async () => {
    const bodyXml = listParagraph(1, 0, '<w:t>first</w:t>');
    const startAt = async (numberingXml: string) =>
      (
        (await docxToMarkdownDoc(await buildTestDocx({ bodyXml, numberingXml })))
          .children[0] as MarkdownList
      ).start;
    expect(await startAt(numberingPart({ 1: ['decimal'] }, '', 5))).toBe(5);
    const restart = '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride>';
    expect(await startAt(numberingPart({ 1: ['decimal'] }, restart, 5))).toBe(3);
    expect(await startAt(numberingPart({ 1: ['decimal'] }))).toBeUndefined();
  });

  it('gives a list that starts at a deeper level the markers of that level', async () => {
    const data = await buildTestDocx({
      numberingXml: numberingPart({ 1: ['decimal', 'bullet'] }),
      bodyXml:
        listParagraph(1, 0, '<w:t>step one</w:t>') +
        '<w:p><w:r><w:t>Details:</w:t></w:r></w:p>' +
        listParagraph(1, 1, '<w:t>a</w:t>') +
        listParagraph(1, 1, '<w:t>b</w:t>') +
        listParagraph(1, 0, '<w:t>step two</w:t>'),
    });
    expect(stringifyMarkdown(await docxToMarkdownDoc(data))).toBe(
      '1. step one\n\nDetails:\n\n- a\n\n- b\n\n1. step two\n',
    );
  });
});

// ============================================
// Code and special characters
// ============================================

describe('Word characters that are elements', () => {
  it('reads consecutive code paragraphs as one block, line breaks and tabs included', async () => {
    const code = (runs: string) =>
      `<w:p><w:pPr><w:pStyle w:val="Code"/><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>` +
      `${runs}</w:p>`;
    const data = await buildTestDocx({
      bodyXml:
        code('<w:r><w:t>x = 1</w:t><w:br/><w:tab/><w:t>y = 2</w:t></w:r>') +
        '<w:bookmarkStart w:id="0" w:name="b"/>' +
        code('<w:r><w:t>a</w:t><w:noBreakHyphen/><w:t>b</w:t></w:r>') +
        '<w:p/>' +
        code('<w:r><w:t>other</w:t></w:r>'),
    });
    const doc = await docxToMarkdownDoc(data);
    expect(doc.children).toEqual([
      { type: 'code', value: 'x = 1\n\ty = 2\na-b' },
      { type: 'code', value: 'other' },
    ]);
  });

  it('keeps a non-breaking hyphen, in one run of formatting', async () => {
    const data = await buildTestDocx({
      bodyXml:
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>T</w:t><w:noBreakHyphen/><w:t>shirt</w:t></w:r>' +
        '<w:r><w:t xml:space="preserve"> 555</w:t><w:noBreakHyphen/><w:t>1234</w:t></w:r></w:p>',
    });
    expect(stringifyMarkdown(await docxToMarkdownDoc(data))).toBe('**T-shirt** 555-1234\n');
  });
});

// ============================================
// Pictures
// ============================================

describe('extractImages', () => {
  async function importPicture(
    alt: string,
    options?: DocxImportOptions,
  ): Promise<MarkdownInlineNode[]> {
    const data = await buildTestDocx({
      bodyXml: `<w:p><w:r>${pictureXml('rIdPic', alt)}</w:r></w:p>`,
      ...PICTURE_PARTS,
    });
    return ((await docxToMarkdownDoc(data, options)).children[0] as MarkdownParagraph).children;
  }

  it('gives the picture as a data URI', async () => {
    expect(await importPicture('Logo', { extractImages: true })).toEqual([
      { type: 'image', url: `data:image/png;base64,${btoa(PICTURE_BYTES)}`, alt: 'Logo' },
    ]);
  });

  it('stands a placeholder in its place when off, never a path the caller does not have', async () => {
    expect(await importPicture('Logo')).toEqual([{ type: 'text', value: '[Image: Logo]' }]);
    expect(await importPicture('', { extractImages: false })).toEqual([
      { type: 'text', value: '[Image]' },
    ]);
  });
});

// ============================================
// Styles
// ============================================

/** A `w:styles` part of `[id, name, extra XML, type]` styles. */
function stylesPart(styles: Array<[string, string, string?, string?]>): string {
  return (
    xmlDeclaration() +
    `<w:styles xmlns:w="${NS_WML}">` +
    styles
      .map(
        ([id, name, extra = '', type = 'paragraph']) =>
          `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${extra}</w:style>`,
      )
      .join('') +
    `</w:styles>`
  );
}

function styledParagraph(styleId: string, text: string, pPr = ''): string {
  return (
    `<w:p><w:pPr><w:pStyle w:val="${styleId}"/>${pPr}</w:pPr>` +
    `<w:r><w:t>${text}</w:t></w:r></w:p>`
  );
}

const numPr = (numId: number, ilvl = 0) =>
  `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`;

async function importMarkdown(options: DocxFixtureOptions): Promise<string> {
  return stringifyMarkdown(await docxToMarkdownDoc(await buildTestDocx(options)));
}

describe('paragraph and character styles', () => {
  it('knows quotes and code by the style name, whatever the language of the ids', async () => {
    const source = await importMarkdown({
      stylesXml: stylesPart([
        ['Zitat', 'Quote'],
        ['IntensivesZitat', 'Intense Quote'],
        ['NurText', 'Plain Text'],
        ['HTMLCode', 'HTML Code', '', 'character'],
      ]),
      bodyXml:
        styledParagraph('Zitat', 'quoted') +
        '<w:p><w:r><w:t>between</w:t></w:r></w:p>' +
        styledParagraph('IntensivesZitat', 'intense') +
        styledParagraph('NurText', 'let x') +
        '<w:p><w:r><w:rPr><w:rStyle w:val="HTMLCode"/></w:rPr><w:t>run()</w:t></w:r></w:p>',
    });
    expect(source).toBe('> quoted\n\nbetween\n\n> intense\n\n```\nlet x\n```\n\n`run()`\n');
  });

  it('reads a style as what the style it is based on is, unless it says otherwise', async () => {
    const basedOn = (id: string, extra = '') => `<w:basedOn w:val="${id}"/>${extra}`;
    const source = await importMarkdown({
      stylesXml: stylesPart([
        ['Heading1', 'heading 1', '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>'],
        [
          'TOCHeading',
          'TOC Heading',
          basedOn('Heading1', '<w:pPr><w:outlineLvl w:val="9"/></w:pPr>'),
        ],
        ['Chapter', 'Chapter', basedOn('Heading1')],
        ['Quote', 'Quote'],
        ['Epigraph', 'Epigraph', basedOn('Pull')],
        ['Pull', 'Pull', basedOn('Quote')],
        // Two styles based on each other must not hang the import.
        ['Loop', 'Loop', basedOn('Loop2')],
        ['Loop2', 'Loop 2', basedOn('Loop')],
      ]),
      bodyXml:
        styledParagraph('TOCHeading', 'Contents') +
        styledParagraph('Chapter', 'One') +
        styledParagraph('Epigraph', 'quoted') +
        styledParagraph('Loop', 'plain'),
    });
    expect(source).toBe('Contents\n\n# One\n\n> quoted\n\nplain\n');
  });

  it('keeps a numbered heading a heading', async () => {
    const source = await importMarkdown({
      numberingXml: numberingPart({ 3: ['decimal', 'decimal'] }),
      bodyXml:
        styledParagraph('Heading1', 'Introduction', numPr(3)) +
        '<w:p><w:r><w:t>Body.</w:t></w:r></w:p>' +
        styledParagraph('Heading2', 'Scope', numPr(3, 1)),
    });
    expect(source).toBe('# Introduction\n\nBody.\n\n## Scope\n');
  });

  it('reads lists whose numbering is in their style', async () => {
    const numbered = (numId: number) =>
      `<w:pPr><w:numPr><w:numId w:val="${numId}"/></w:numPr></w:pPr>`;
    const source = await importMarkdown({
      stylesXml: stylesPart([
        ['ListBullet', 'List Bullet', numbered(1)],
        ['ListBullet2', 'List Bullet 2', numbered(2)],
        ['ListNumber', 'List Number', numbered(3)],
        ['Steps', 'Steps', '<w:basedOn w:val="ListNumber"/>'],
      ]),
      // Word gives each of these styles a definition of one level.
      numberingXml: numberingPart({ 1: ['bullet'], 2: ['bullet'], 3: ['decimal'] }),
      bodyXml:
        styledParagraph('ListBullet', 'one') +
        styledParagraph('ListBullet2', 'inner') +
        styledParagraph('ListBullet', 'two') +
        styledParagraph('ListBullet', 'no bullet', numPr(0)) +
        styledParagraph('Steps', 'first') +
        styledParagraph('ListNumber', 'second'),
    });
    expect(source).toBe('- one\n\n  - inner\n\n- two\n\nno bullet\n\n1. first\n\n2. second\n');
  });

  it('reads every off spelling of a toggle', async () => {
    const run = (value: string) =>
      `<w:r><w:rPr><w:b w:val="${value}"/></w:rPr><w:t>${value} </w:t></w:r>`;
    const source = await importMarkdown({
      bodyXml: `<w:p>${['on', 'off', 'false', '0', '1'].map(run).join('')}</w:p>`,
    });
    expect(source).toBe('**on** off false 0 **1**\n');
  });
});

describe('link targets', () => {
  it('joins the address of an external link and its place in the page', async () => {
    const link = (anchor: string, id = 'rIdSite') =>
      `<w:hyperlink r:id="${id}" w:anchor="${anchor}"><w:r><w:t>site</w:t></w:r></w:hyperlink>`;
    const site = { type: REL_HYPERLINK, targetMode: 'External' as const };
    const source = await importMarkdown({
      bodyXml: `<w:p>${link('sec')}</w:p><w:p>${link('sec', 'rIdPlace')}</w:p>`,
      documentRels: [
        { ...site, id: 'rIdSite', target: 'https://example.com/page' },
        { ...site, id: 'rIdPlace', target: 'https://example.com/page#own' },
      ],
    });
    expect(source).toBe(
      '[site](https://example.com/page#sec)\n\n[site](https://example.com/page#own)\n',
    );
  });
});
