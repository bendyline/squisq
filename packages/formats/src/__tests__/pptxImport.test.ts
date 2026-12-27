/**
 * Tests for PPTX import: pptxToMarkdownDoc. Builds a minimal .pptx fixture with
 * the shared OOXML writer, then imports it.
 */

import { describe, expect, it } from 'vitest';
import type {
  MarkdownDocument,
  MarkdownHeading,
  MarkdownList,
  MarkdownParagraph,
  MarkdownText,
} from '@bendyline/squisq/markdown';
import { readCustomThemesFromFrontmatter } from '@bendyline/squisq/doc';
import { NS_DRAWINGML, NS_PML, NS_R, REL_OFFICE_DOCUMENT, REL_SLIDE } from '../ooxml/namespaces';
import { createPackage } from '../ooxml/writer';
import { xmlDeclaration } from '../ooxml/xmlUtils';
import { markdownDocToPptx } from '../pptx/export';
import { pptxToContainer, pptxToMarkdownDoc } from '../pptx/import';

/** Distinctive PNG-signature-prefixed payload so round-trip fidelity is checkable. */
const IMAGE_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);

async function buildTestPptx(
  title = '<a:r><a:t>My Title</a:t></a:r>',
  firstBullet = '<a:r><a:t>First bullet</a:t></a:r>',
  shapes = '',
): Promise<ArrayBuffer> {
  const pkg = createPackage();

  pkg.addPart(
    'ppt/presentation.xml',
    `${xmlDeclaration()}<p:presentation xmlns:p="${NS_PML}" xmlns:r="${NS_R}">` +
      `<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
    'application/xml',
  );
  pkg.addPart(
    'ppt/slides/slide1.xml',
    `${xmlDeclaration()}<p:sld xmlns:p="${NS_PML}" xmlns:a="${NS_DRAWINGML}"><p:cSld><p:spTree>` +
      `<p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>` +
      `<p:txBody><a:p>${title}</a:p></p:txBody></p:sp>` +
      `<p:sp><p:txBody>` +
      `<a:p>${firstBullet}</a:p>` +
      `<a:p><a:r><a:t>Second bullet</a:t></a:r></a:p>` +
      `</p:txBody></p:sp>` +
      shapes +
      `</p:spTree></p:cSld></p:sld>`,
    'application/xml',
  );

  pkg.addRelationship('', {
    id: 'rId1',
    type: REL_OFFICE_DOCUMENT,
    target: 'ppt/presentation.xml',
  });
  pkg.addRelationship('ppt/presentation.xml', {
    id: 'rId1',
    type: REL_SLIDE,
    target: 'slides/slide1.xml',
  });

  return pkg.toArrayBuffer();
}

describe('pptxToMarkdownDoc', () => {
  it('imports a slide as a heading + bullet list', async () => {
    const doc = await pptxToMarkdownDoc(await buildTestPptx());
    expect(doc.type).toBe('document');

    const heading = doc.children[0] as MarkdownHeading;
    expect(heading.type).toBe('heading');
    expect(heading.depth).toBe(2);
    expect((heading.children[0] as MarkdownText).value).toBe('My Title');

    const list = doc.children[1] as MarkdownList;
    expect(list.type).toBe('list');
    expect(list.children).toHaveLength(2);
    const firstItemPara = list.children[0]!.children[0] as MarkdownParagraph;
    expect((firstItemPara.children[0] as MarkdownText).value).toBe('First bullet');
  });
});

describe('pptxToMarkdownDoc — line breaks', () => {
  it('keeps the words on either side of a line break apart', async () => {
    const broken = (first: string, second: string) =>
      `<a:r><a:t>${first}</a:t></a:r><a:br><a:rPr lang="en-US"/></a:br><a:r><a:t>${second}</a:t></a:r>`;
    const table =
      `<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody>` +
      `<a:p>${broken('Net', 'sales')}</a:p></a:txBody></a:tc></a:tr></a:tbl>` +
      `</a:graphicData></a:graphic></p:graphicFrame>`;
    const doc = await pptxToMarkdownDoc(
      await buildTestPptx(
        broken('Annual Report', '2024'),
        broken('Roses are red', 'violets are blue'),
        table,
      ),
    );
    const text = (value: string) => ({ type: 'text', value });
    expect(doc.children[0]).toMatchObject({
      type: 'heading',
      children: [text('Annual Report 2024')],
    });
    const list = doc.children[1] as MarkdownList;
    expect((list.children[0]!.children[0] as MarkdownParagraph).children).toEqual([
      text('Roses are red'),
      { type: 'break' },
      text('violets are blue'),
    ]);
    expect(doc.children[2]).toMatchObject({
      type: 'table',
      children: [{ children: [{ children: [text('Net sales')] }] }],
    });
  });
});

describe('pptxToContainer (embedded image import)', () => {
  const deckWithImage: MarkdownDocument = {
    type: 'document',
    children: [
      { type: 'heading', depth: 2, children: [{ type: 'text', value: 'Picture Slide' }] },
      { type: 'paragraph', children: [{ type: 'image', url: 'photo.png', alt: 'A photo' }] },
    ],
  };

  async function buildDeck(): Promise<ArrayBuffer> {
    return markdownDocToPptx(deckWithImage, {
      images: new Map([['photo.png', IMAGE_BYTES.buffer]]),
    });
  }

  it('extracts embedded images into the container and references them', async () => {
    const container = await pptxToContainer(await buildDeck());

    // The extracted image exists at the docx-style images/imageN.ext path.
    expect(await container.exists('images/image1.png')).toBe(true);

    // The bytes survived the round-trip verbatim.
    const bytes = await container.readFile('images/image1.png');
    expect(bytes).not.toBeNull();
    expect(new Uint8Array(bytes!)).toEqual(IMAGE_BYTES);

    // The markdown references the extracted image (no dangling ref).
    const markdown = await container.readDocument();
    expect(markdown).toContain('images/image1.png');
  });

  it('does not emit dangling image refs without extractImages', async () => {
    const doc = await pptxToMarkdownDoc(await buildDeck());
    const hasImage = doc.children.some(
      (b) => b.type === 'paragraph' && b.children.some((c) => c.type === 'image'),
    );
    expect(hasImage).toBe(false);
  });
});

describe('theme inference defaults (ON)', () => {
  const simpleDoc: MarkdownDocument = {
    type: 'document',
    children: [{ type: 'heading', depth: 2, children: [{ type: 'text', value: 'Hello' }] }],
  };

  it('carries the deck theme in frontmatter on an export → import round trip', async () => {
    const deck = await markdownDocToPptx(simpleDoc, {});
    const imported = await pptxToMarkdownDoc(deck);
    // The exporter writes the stock Office theme part; import infers it.
    expect(imported.frontmatter?.['squisq-theme']).toBe('custom-office-theme');
    const themes = readCustomThemesFromFrontmatter(imported.frontmatter);
    expect(themes).toHaveLength(1);
    expect(themes![0]!.seedColors?.primary).toBe('#4472c4');
    expect(themes![0]!.seedColors?.background).toBe('#ffffff');
  });

  it('produces the legacy frontmatter-free import when inference is disabled', async () => {
    const deck = await markdownDocToPptx(simpleDoc, {});
    const imported = await pptxToMarkdownDoc(deck, { inferTheme: false, inferLayouts: false });
    expect(imported.frontmatter).toBeUndefined();
  });

  it('imports decks without theme parts cleanly (no frontmatter, no failure)', async () => {
    const doc = await pptxToMarkdownDoc(await buildTestPptx());
    expect(doc.frontmatter).toBeUndefined();
  });
});

describe('pptxToMarkdownDoc — bullets of a text box', () => {
  /** The body of a slide whose shape is `placeholder` with the list style `style`. */
  async function bodyOf(placeholder: string, style: string) {
    const paragraph = (properties: string, text: string) =>
      `<a:p>${properties}<a:r><a:t>${text}</a:t></a:r></a:p>`;
    const shape =
      `<p:sp><p:nvSpPr><p:nvPr>${placeholder}</p:nvPr></p:nvSpPr><p:txBody><a:lstStyle>${style}</a:lstStyle>` +
      paragraph('', 'one') +
      paragraph('<a:pPr lvl="1"/>', 'two') +
      paragraph('<a:pPr lvl="1"><a:buAutoNum type="arabicPeriod"/></a:pPr>', 'three') +
      '</p:txBody></p:sp>';
    const doc = await pptxToMarkdownDoc(await buildTestPptx(undefined, undefined, shape));
    // Behind the title and the list every one of these decks has.
    return doc.children
      .slice(2)
      .map((node) => (node.type === 'list' ? [node.ordered, node.children.length] : node.type));
  }

  it('are off where the box switches them off', async () => {
    const off = '<a:lvl1pPr><a:buNone/></a:lvl1pPr><a:lvl2pPr><a:buNone/></a:lvl2pPr>';
    expect(await bodyOf('<p:ph idx="1"/>', off)).toEqual(['paragraph', 'paragraph', [true, 1]]);
  });

  it('are on where the box switches them on, level by level', async () => {
    const on = '<a:lvl2pPr><a:buChar char="•"/></a:lvl2pPr>';
    expect(await bodyOf('', on)).toEqual(['paragraph', [false, 2]]);
  });
});

describe('pptxToMarkdownDoc — decks built from text boxes', () => {
  // A deck with no title placeholders (Squisq's own exports, and many other
  // generators) read back as "Slide 1", "Slide 2"… with every line a bullet.
  it('reads a Squisq deck back with its titles, paragraphs, lists and tasks', async () => {
    const { docToPptx } = await import('../pptx/export');
    const { markdownToDoc, buildPreviewDoc } = await import('@bendyline/squisq/doc');
    const { parseMarkdown } = await import('@bendyline/squisq/markdown');
    const source = markdownToDoc(
      parseMarkdown(
        '# Offsite plan\n\nTwo days by the water.\n\n## Agenda\n\nWhy we meet.\n\n- Arrive\n- Workshop\n\n' +
          '## To do\n\n- [ ] Book the venue\n- [x] Pay the deposit\n',
      ),
      { articleId: 'import-text-boxes', generateCoverBlock: false },
    );
    const doc = await pptxToMarkdownDoc(await docToPptx(buildPreviewDoc(source)));
    const headings = doc.children
      .filter((node): node is MarkdownHeading => node.type === 'heading')
      .map((heading) => (heading.children[0] as MarkdownText).value);
    expect(headings).toEqual(['Offsite plan', 'Agenda', 'To do']);
    expect(headings.join(' ')).not.toMatch(/Slide \d/);

    const agenda = doc.children.indexOf(
      doc.children.find(
        (node) =>
          node.type === 'heading' &&
          (node as MarkdownHeading).children.some((c) => (c as MarkdownText).value === 'Agenda'),
      )!,
    );
    expect(doc.children[agenda + 1]?.type).toBe('paragraph');
    const list = doc.children[agenda + 2] as MarkdownList;
    expect(list.type).toBe('list');
    expect(list.children).toHaveLength(2);

    const lists = doc.children.filter((node): node is MarkdownList => node.type === 'list');
    const tasks = lists[lists.length - 1];
    expect(tasks?.children.map((item) => item.checked)).toEqual([false, true]);
  });
});
