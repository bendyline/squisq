/**
 * PPTX header and footer: the band on every slide with live slide-number and
 * date fields, numbered as the player numbers it, and read back on import.
 */

import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { docToPptx } from '../pptx/export';
import { pptxToMarkdownDoc } from '../pptx/import';
import { createPackage } from '../ooxml/writer';

const NOW = new Date(2026, 11, 12);
const FRONTMATTER =
  '---\ntitle: Quarterly review\n' +
  'squisq-header: "**Acme** | Q3 Review"\n' +
  'squisq-footer: "{[date]} | Page {[page]} of {[pages]}"\n---\n\n';
const SLIDES =
  '## Revenue {[content]}\n\nUp twelve percent.\n\n' +
  '## Costs {[content]}\n\nFlat.\n\n' +
  '## Outlook {[content]}\n\nSteady.\n';

async function slides(buffer: ArrayBuffer): Promise<{ zip: JSZip; xml: string[] }> {
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  return { zip, xml: await Promise.all(names.map((name) => zip.file(name)!.async('text'))) };
}

describe('docToPptx header and footer', () => {
  it('draws the band on every authored slide with live fields', async () => {
    const doc = markdownToDoc(parseMarkdown(FRONTMATTER + SLIDES));
    const { zip, xml } = await slides(await docToPptx(doc, { now: NOW }));
    const presentation = await zip.file('ppt/presentation.xml')!.async('text');

    // Slide 1 is the cover: no band, and the deck numbers from 0 so
    // PowerPoint's slide number agrees with "Page 1" on the first slide.
    expect(xml[0]).not.toContain('header-footer-');
    expect(presentation).toContain('firstSlideNum="0"');
    expect(xml).toHaveLength(4);
    xml.slice(1).forEach((slide, index) => {
      expect(slide).toContain('name="header-footer-header-0-left"');
      expect(slide).toContain('<a:t>Acme</a:t>');
      expect(slide).toMatch(
        /<a:fld id="\{[0-9A-F-]+\}" type="slidenum">.*?<a:t>\d+<\/a:t><\/a:fld>/,
      );
      expect(slide).toContain(`<a:t>${index + 1}</a:t></a:fld>`);
      expect(slide).toMatch(/type="datetime4">.*?<a:t>December 12, 2026<\/a:t>/);
      expect(slide).toContain('<a:t> of 3</a:t>');
    });
  });

  // A plain document's first section is only its title and opening sentence,
  // so the deck draws that slide as the cover. The slide after it is still
  // slide 1, as it is after a cover of its own.
  it('numbers from the slide after a cover drawn from the first section', async () => {
    const markdown =
      '---\nsquisq-footer: "Page {[page]} of {[pages]}"\n---\n\n' +
      '# Quarterly review\n\nThe quarter closed ahead of\nplan.\n\n' +
      SLIDES;
    const { zip, xml } = await slides(
      await docToPptx(markdownToDoc(parseMarkdown(markdown)), { now: NOW }),
    );
    expect(xml).toHaveLength(4);
    expect(xml[0]).not.toContain('header-footer-');
    expect(await zip.file('ppt/presentation.xml')!.async('text')).toContain('firstSlideNum="0"');
    xml.slice(1).forEach((slide, index) => {
      expect(slide).toContain(`<a:t>${index + 1}</a:t></a:fld>`);
      expect(slide).toContain('<a:t> of 3</a:t>');
    });
  });

  it('numbers from 1 when there is no cover slide', async () => {
    const doc = markdownToDoc(parseMarkdown(FRONTMATTER + SLIDES));
    const { zip, xml } = await slides(await docToPptx(doc, { now: NOW, includeCoverSlide: false }));
    expect(await zip.file('ppt/presentation.xml')!.async('text')).not.toContain('firstSlideNum');
    expect(xml).toHaveLength(3);
  });

  it('keeps a theme vignette off the slides when a band is drawn', async () => {
    const doc = markdownToDoc(parseMarkdown(FRONTMATTER + SLIDES));
    const { xml } = await slides(
      await docToPptx(doc, { now: NOW, themeId: 'cinematic', includeCoverSlide: false }),
    );
    for (const slide of xml) expect(slide).not.toContain('persistent-vignette');
  });

  it('writes nothing for a document without one', async () => {
    const doc = markdownToDoc(parseMarkdown(SLIDES));
    const { zip, xml } = await slides(await docToPptx(doc, { now: NOW }));
    expect(xml.join('')).not.toContain('header-footer-');
    expect(await zip.file('ppt/presentation.xml')!.async('text')).not.toContain('firstSlideNum');
  });
});

describe('pptxToMarkdownDoc header and footer', () => {
  it('reads back what docToPptx drew, and keeps it out of the slide bodies', async () => {
    const doc = markdownToDoc(parseMarkdown(FRONTMATTER + SLIDES));
    const imported = await pptxToMarkdownDoc(await docToPptx(doc, { now: NOW }), {
      inferTheme: false,
      inferLayouts: false,
    });
    // Slide text reaches PowerPoint without its bold, so the header comes back plain.
    expect(imported.frontmatter).toEqual({
      'squisq-header': 'Acme | Q3 Review',
      'squisq-footer': '{[date]} | Page {[page]} of {[pages]}',
    });
    const body = JSON.stringify(imported.children);
    expect(body).not.toContain('Acme');
    expect(body).not.toContain('December');
  });

  it("reads PowerPoint's footer, date and slide-number placeholders", async () => {
    const placeholder = (type: string, inner: string) =>
      `<p:sp><p:nvSpPr><p:cNvPr id="9" name="${type}"/><p:cNvSpPr/>` +
      `<p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:spPr/>` +
      `<p:txBody><a:bodyPr/><a:p>${inner}</a:p></p:txBody></p:sp>`;
    const slide = (title: string, n: number) =>
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
      `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ` +
      `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<p:cSld><p:spTree>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>` +
      `<p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp>` +
      placeholder('ftr', '<a:r><a:t>Confidential</a:t></a:r>') +
      placeholder('dt', '<a:fld id="{1}" type="datetime1"><a:t>5/1/2026</a:t></a:fld>') +
      placeholder('sldNum', `<a:fld id="{2}" type="slidenum"><a:t>${n}</a:t></a:fld>`) +
      `</p:spTree></p:cSld></p:sld>`;
    const pkg = createPackage();
    const relsNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const slideRel = `${relsNs}/slide`;
    pkg.addPart(
      'ppt/presentation.xml',
      `<?xml version="1.0" encoding="UTF-8"?><p:presentation ` +
        `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${relsNs}">` +
        `<p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst>` +
        `</p:presentation>`,
      'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
    );
    pkg.addRelationship('ppt/presentation.xml', {
      id: 'rId1',
      type: slideRel,
      target: 'slides/slide1.xml',
    });
    pkg.addRelationship('ppt/presentation.xml', {
      id: 'rId2',
      type: slideRel,
      target: 'slides/slide2.xml',
    });
    pkg.addRelationship('', {
      id: 'rId1',
      type: `${relsNs}/officeDocument`,
      target: 'ppt/presentation.xml',
    });
    const slideType = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
    pkg.addPart('ppt/slides/slide1.xml', slide('One', 1), slideType);
    pkg.addPart('ppt/slides/slide2.xml', slide('Two', 2), slideType);

    const imported = await pptxToMarkdownDoc(await pkg.toArrayBuffer(), {
      inferTheme: false,
      inferLayouts: false,
    });
    expect(imported.frontmatter).toEqual({
      'squisq-footer': '{[date:short]} | Confidential | {[page]}',
    });
    expect(JSON.stringify(imported.children)).not.toContain('Confidential');
  });
});
