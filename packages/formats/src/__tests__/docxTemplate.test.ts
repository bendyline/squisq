import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownDocToDocx, readDocxPaper, type DocxExportOptions } from '../docx';
import {
  child,
  docxProblems,
  elements,
  paragraphOf,
  readDocx,
  value,
  words,
  type DocxParts,
} from './docxChecks';

const NOW = new Date('2027-03-04T12:00:00Z');

/** A house file: its own styles, a header, a note, and CONTENT where the document goes. */
const HOUSE = `---
title: House
squisq-page-setup:
  size: a4
  margins: { top: 2in, left: 1.5in }
  header: 'Ref REFERENCE | {[page]}'
squisq-paper-styles:
  body: { font: Georgia, size: 11pt, line: 15pt, after: 6pt, align: justify }
  heading-1: { font: Georgia, size: 14pt, color: "#003366", number: upper-roman }
  pull-quote: { left: 2in, size: 10pt }
---

Cover for TITLE[^own]

CONTENT

Closing line

1. a list of the house

[^own]: A note of the house.
`;

/** The same file with its words changed to marks, as a person would type them in Word. */
async function houseFile(change: (xml: string) => string = (xml) => xml): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(
    await markdownDocToDocx(parseMarkdown(HOUSE), { now: NOW, onWarning: () => {} }),
  );
  for (const name of Object.keys(zip.files).filter((each) => each.endsWith('.xml'))) {
    const xml = await zip.file(name)!.async('text');
    const marked = xml
      .replace('CONTENT', '{[content]}')
      .replace('REFERENCE', '{[reference]}')
      // Word splits a word into runs wherever an edit was made.
      .replace(
        /(<w:t[^>]*>)Cover for TITLE(<\/w:t><\/w:r>)/,
        '$1Cover for {[ti$2<w:r><w:t>tle]}$2',
      );
    zip.file(name, name === 'word/document.xml' ? change(marked) : marked);
  }
  zip.file('word/custom.bin', 'kept as it is');
  const types = await zip.file('[Content_Types].xml')!.async('text');
  zip.file(
    '[Content_Types].xml',
    types.replace(
      '</Types>',
      '<Default Extension="bin" ContentType="application/octet-stream"/></Types>',
    ),
  );
  return zip.generateAsync({ type: 'uint8array' });
}

const DOC = `---
title: Survey
reference: NW-114
---

# What we found

Text with a note.[^1]

> Quoted

1. One
2. Two

:::style{name=pull-quote}
Pulled
:::

- bullet

[A link](https://example.com)

# What to do

[^1]: A note of the document.
`;

async function filled(
  template: Uint8Array,
  markdown = DOC,
  options: DocxExportOptions = {},
): Promise<DocxParts & { warnings: string[] }> {
  const warnings: string[] = [];
  const bytes = await markdownDocToDocx(parseMarkdown(markdown), {
    now: NOW,
    template,
    onWarning: (warning) => warnings.push(warning),
    ...options,
  });
  return { ...(await readDocx(bytes)), warnings };
}

let house: Uint8Array;
beforeAll(async () => {
  house = await houseFile();
});

describe('readDocxPaper', () => {
  it('reads the page and the styles of a Word file', async () => {
    const paper = await readDocxPaper(house);
    expect(paper.page).toMatchObject({
      width: 595.3,
      height: 841.9,
      margins: { top: 144, left: 108 },
    });
    expect(paper.styles?.['heading-1']).toMatchObject({
      font: 'Georgia',
      size: 14,
      color: '003366',
      bold: true,
      number: 'upper-roman',
      numberText: '#.',
    });
    expect(paper.styles?.['pull-quote']).toMatchObject({ left: 144, size: 10 });
    expect(paper.styles?.body).toMatchObject({ align: 'justify', after: 6, line: { points: 15 } });
  });

  it('refuses what is not a Word document', async () => {
    await expect(readDocxPaper(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });
});

describe('a document in a supplied Word file', () => {
  it('takes the place of the mark, and leaves nothing for Word to repair', async () => {
    const docx = await filled(house);
    expect(docx.warnings).toEqual([]);
    expect(await docxProblems(docx)).toEqual([]);
    const lines = elements(await docx.xml('word/document.xml'), 'p')
      .map(words)
      .filter(Boolean);
    expect(lines).toEqual([
      'Cover for Survey',
      'What we found',
      'Text with a note.',
      'Quoted',
      'One',
      'Two',
      'Pulled',
      'bullet',
      'A link',
      'What to do',
      'Closing line',
      'a list of the house',
    ]);
  });

  it('uses the file’s styles, and adds none that it has', async () => {
    const before = await readDocx(house);
    const docx = await filled(house);
    const idOf = async (parts: DocxParts, name: string): Promise<string | null> => {
      const sheet = await parts.xml('word/styles.xml');
      const style = elements(sheet, 'style').find(
        (each) => value(child(each, 'name'))?.toLowerCase() === name,
      );
      return value(style, 'styleId');
    };
    for (const [start, name] of [
      ['What we found', 'heading 1'],
      ['Pulled', 'pull quote'],
      ['Quoted', 'quote'],
    ] as const) {
      const props = child(await paragraphOf(docx, start), 'pPr');
      expect(value(child(props, 'pStyle'))).toBe(await idOf(before, name));
      expect(child(props, 'spacing'), start).toBeUndefined();
      expect(child(props, 'ind'), start).toBeUndefined();
    }
    const names = elements(await docx.xml('word/styles.xml'), 'style').map((style) =>
      value(child(style, 'name')),
    );
    expect(new Set(names).size).toBe(names.length);
  });

  it('keeps its page, header, lists, notes and every other part', async () => {
    const docx = await filled(house);
    expect(await docx.text('word/custom.bin')).toBe('kept as it is');
    const body = await docx.xml('word/document.xml');
    expect(value(elements(body, 'pgMar')[0], 'top')).toBe('2880');
    const header = docx.names.filter((name) => /header\d+\.xml$/.test(name));
    const texts = await Promise.all(
      header.map(async (name) => words((await docx.xml(name)).documentElement)),
    );
    expect(texts.some((text) => text.startsWith('Ref NW-114'))).toBe(true);
    const notes = elements(await docx.xml('word/footnotes.xml'), 'footnote').filter(
      (note) => !value(note, 'type'),
    );
    expect(notes.map(words)).toEqual(['A note of the house.', 'A note of the document.']);
    const listOf = async (start: string) =>
      value(elements(await paragraphOf(docx, start), 'numId')[0]);
    expect(await listOf('One')).not.toBe(await listOf('a list of the house'));
  });

  it('names what the document doesn’t say', async () => {
    const docx = await filled(house, '---\ntitle: T\n---\n\nText');
    expect(docx.warnings).toEqual([expect.stringContaining('"{[reference]}"')]);
  });

  it('puts in the document’s own title and dates, and not the template’s', async () => {
    const docx = await filled(house, '---\nreference: x\n---\n\nText', { title: 'Given' });
    const core = await docx.text('docProps/core.xml');
    expect(core).toContain('>Given<');
    expect(core).not.toContain('>House<');
    expect(core).toContain('2027-03-04T12:00:00Z');
  });

  it('writes what the document asks for differently beside the styles', async () => {
    const docx = await filled(
      house,
      '---\ntitle: T\nreference: r\nsquisq-paper-styles:\n  pull-quote: { left: 1in }\n---\n\n:::style{name=pull-quote}\nPulled\n:::\n',
    );
    const props = child(await paragraphOf(docx, 'Pulled'), 'pPr');
    expect(value(child(props, 'ind'), 'left')).toBe('1440');
  });

  it('brings its own header and sections when it has them', async () => {
    const docx = await filled(
      house,
      `---
title: T
reference: r
squisq-page-setup:
  footer: 'Mine {[page]}'
---

:::section{pages=lower-roman start=1}
Front
:::

:::section{start=1 orientation=landscape line-numbers=20}
Main

![A dot](dot.png) :icon[x]
:::
`,
      {
        images: new Map([['dot.png', { data: DOT, contentType: 'image/png' }]]),
      },
    );
    expect(await docxProblems(docx)).toEqual([]);
    const sections = elements(await docx.xml('word/document.xml'), 'sectPr');
    expect(sections).toHaveLength(2);
    expect(value(child(sections[0], 'pgNumType'), 'fmt')).toBe('lowerRoman');
    expect(value(child(sections[1], 'pgSz'), 'orient')).toBe('landscape');
    expect(docx.names.some((name) => name.startsWith('word/media/content1'))).toBe(true);
    const stories = docx.names.filter((name) => /word\/(header|footer)\d+\.xml$/.test(name));
    const texts = await Promise.all(
      stories.map(async (name) => words((await docx.xml(name)).documentElement)),
    );
    expect(texts.filter((text) => text.startsWith('Mine')).length).toBeGreaterThan(0);
  });
});

/** One grey pixel. */
const DOT = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==',
  ),
  (letter) => letter.charCodeAt(0),
);

describe('where the mark is', () => {
  it('may be nowhere: the document takes the place of all the text', async () => {
    const template = await houseFile((xml) => xml.replace('{[content]}', 'Words'));
    const docx = await filled(template);
    expect(await docxProblems(docx)).toEqual([]);
    const lines = elements(await docx.xml('word/document.xml'), 'p')
      .map(words)
      .filter(Boolean);
    expect(lines[0]).toBe('What we found');
    expect(lines).not.toContain('Closing line');
    expect(value(elements(await docx.xml('word/document.xml'), 'pgMar')[0], 'top')).toBe('2880');
  });

  it('may be in a table cell, where sections are left out', async () => {
    const template = await houseFile((xml) =>
      xml.replace(
        /<w:p>(?:(?!<\/w:p>).)*\{\[content\]\}.*?<\/w:p>/,
        '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid><w:tr><w:tc>$&</w:tc></w:tr></w:tbl>',
      ),
    );
    const docx = await filled(
      template,
      '---\ntitle: T\nreference: r\n---\n\n:::section\n| a |\n| - |\n| b |\n:::\n\n:::section\n| c |\n| - |\n| d |\n:::\n',
    );
    expect(docx.warnings).toEqual([expect.stringContaining('no sections')]);
    expect(await docxProblems(docx)).toEqual([]);
    expect(elements(await docx.xml('word/document.xml'), 'sectPr')).toHaveLength(1);
  });

  it('may end a section of the file', async () => {
    const template = await houseFile((xml) => {
      const section = /<w:sectPr>.*?<\/w:sectPr>/.exec(xml)![0];
      return xml.replace(
        /<w:p>(?:(?!<\/w:p>).)*(<w:r>(?:(?!<\/w:p>).)*\{\[content\]\}.*?)<\/w:p>/,
        `<w:p><w:pPr>${section.replace('w:top="2880"', 'w:top="1000"')}</w:pPr>$1</w:p>`,
      );
    });
    const docx = await filled(template);
    expect(await docxProblems(docx)).toEqual([]);
    const tops = elements(await docx.xml('word/document.xml'), 'pgMar').map((each) =>
      value(each, 'top'),
    );
    expect(tops).toEqual(['1000', '2880']);
  });

  it('is told of when page numbers in the contents depend on it', async () => {
    const withContents = '---\ntitle: T\nreference: r\n---\n\n::toc\n\n# One\n';
    expect((await filled(house, withContents)).warnings).toEqual([
      expect.stringContaining('No font file was given for "Georgia", so page numbers'),
      expect.stringContaining('may be too low'),
    ]);
    const numbered = withContents.replace(
      'reference: r',
      'reference: r\nsquisq-page-setup:\n  start: 1',
    );
    expect((await filled(house, numbered)).warnings).toHaveLength(1);
  });
});

describe('files that bring more than words', () => {
  it('leaves macros behind', async () => {
    const zip = await JSZip.loadAsync(house);
    zip.file('word/vbaProject.bin', 'macros');
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('text');
    zip.file(
      'word/_rels/document.xml.rels',
      rels.replace(
        '</Relationships>',
        '<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>',
      ),
    );
    const types = await zip.file('[Content_Types].xml')!.async('text');
    zip.file(
      '[Content_Types].xml',
      types.replace(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
        'application/vnd.ms-word.template.macroEnabledTemplate.main+xml',
      ),
    );
    const docx = await filled(await zip.generateAsync({ type: 'uint8array' }));
    expect(docx.names).not.toContain('word/vbaProject.bin');
    expect(await docx.text('word/_rels/document.xml.rels')).not.toContain('vbaProject');
    expect(await docx.text('[Content_Types].xml')).not.toContain('macroEnabled');
    expect(await docxProblems(docx)).toEqual([]);
  });
});
