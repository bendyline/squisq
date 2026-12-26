import { describe, expect, it, vi } from 'vitest';
import {
  extractDocumentText,
  type DocumentText,
  type DocumentTextKind,
  type DocumentTextOptions,
} from '../text/index';
import { drawing, pages, save, stream, toBytes, write, type PdfObjects } from './pdfFixtures';
import { makeZip } from './zipFixtures';

const extract = (file: string, options?: DocumentTextOptions): Promise<DocumentText> =>
  extractDocumentText(toBytes(file), options);

function find(
  { pieces }: DocumentText,
  source: string,
  kind: DocumentTextKind = 'text',
): string | undefined {
  return pieces.find((piece) => piece.source === source && piece.kind === kind)?.text;
}

/** Pages in a font that says what the letter B means, as hexadecimal UTF-16. */
function withLetterB(meaning: string, ...lines: string[]): PdfObjects {
  const map = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '1 begincodespacerange <00> <FF> endcodespacerange',
    `2 beginbfchar <41> <0041> <42> <${meaning}> endbfchar`,
    'endcmap end end',
  ].join('\n');
  return {
    ...pages(lines.map((line) => write(50, 700, line))),
    5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 10 0 R >>',
    10: stream('', map),
  };
}

const summary = ({ unread }: DocumentText): string[] =>
  unread.map(({ source, reason }) => `${source}: ${reason}`);

describe('extractDocumentText: pages of a PDF', () => {
  it('joins the runs of a line, and keeps text that nobody sees', async () => {
    const result = await extract(
      save(
        pages(
          [
            'BT /F1 12 Tf 50 700 Td (Plain ) Tj [(sp) -20 (lit) -400 (word)] TJ ET\n' +
              `1 1 1 rg ${write(50, 600, 'white')} 0 g 3 Tr ${write(50, 550, 'invisible')} 0 Tr\n` +
              `/OC /Layer BDC ${write(50, 500, 'layer')} EMC\n` +
              '0 0 600 800 re f /Form Do',
            write(50, 700, 'second page', 'second line'),
          ],
          {
            resources: '/XObject << /Form 10 0 R >> /Properties << /Layer 11 0 R >>',
            catalog: '/OCProperties << /OCGs [11 0 R] /D << /OFF [11 0 R] >> >>',
            objects: {
              10: drawing('/Type /XObject /Subtype /Form', write(50, 400, 'form')),
              11: '<< /Type /OCG /Name (Draft) >>',
            },
          },
        ),
      ),
    );

    expect(result.format).toBe('pdf');
    expect(result.unread).toEqual([]);
    expect(find(result, 'Page 1')?.split(/\s*\n/)).toEqual([
      'Plain split word',
      'white',
      'invisible',
      'layer',
      'form',
    ]);
    expect(find(result, 'Page 2')).toBe('second page\nsecond line');
    expect(find(result, 'Names of layers and places', 'detail')).toBe('Draft');
  });

  it('reads text outside the page, and in patterns and masks', async () => {
    const result = await extract(
      save(
        pages(
          [
            `${write(50, 500, 'inside')}${write(900, 600, 'beside', 'the page')}` +
              `${write(50, 750, 'cropped')}${write(560, 300, 'over the edge')}` +
              '/Pattern cs /Dots scn 0 0 100 100 re f 0 0 100 100 re f /Faded gs 0 0 9 9 re f',
          ],
          {
            page: '/CropBox [0 0 600 700]',
            resources:
              '/Pattern << /Dots 10 0 R >> /ExtGState << /Faded << /SMask << /S /Luminosity /G 11 0 R >> >> >>',
            objects: {
              10: drawing(
                '/PatternType 1 /PaintType 1 /TilingType 1 /XStep 100 /YStep 100',
                write(5, 5, 'pattern'),
              ),
              11: drawing('/Subtype /Form /Group << /S /Transparency >>', write(5, 5, 'mask')),
            },
          },
        ),
      ),
    );

    expect(find(result, 'Page 1')).toMatch(/^inside\s+over the$/);
    expect(find(result, 'Page 1 (outside the page)')).toBe(
      'beside\nthe page\ncropped\nover the edge',
    );
    expect(find(result, 'Page 1 (patterns and masks)')).toBe('pattern\nmask');
  });

  it('keeps characters that no program shows', async () => {
    // To the font, B is a tag character: an invisible letter b.
    const result = await extract(save(withLetterB('DB40DC62', 'ABA', 'A')));

    expect(find(result, 'Page 1')).toBe('AA');
    expect(find(result, 'Page 1 (with invisible characters)')).toBe('A\u{e0062}A');
    expect(result.pieces.map(({ source }) => source)).not.toContain(
      'Page 2 (with invisible characters)',
    );
  });

  it('reads notes, links, form fields, stamps, descriptions and scripts', async () => {
    const result = await extract(
      save(
        pages([`/Figure << /MCID 0 >> BDC ${write(50, 700, 'words')} EMC`], {
          page: '/StructParents 0 /Annots [10 0 R 11 0 R 12 0 R 13 0 R 14 0 R] /AA << /O << /S /JavaScript /JS (page.js) >> >>',
          catalog:
            '/AcroForm << /Fields [13 0 R 18 0 R] >> /MarkInfo << /Marked true >> /StructTreeRoot 16 0 R ' +
            '/OpenAction << /S /JavaScript /JS (open.js) >>',
          objects: {
            10: '<< /Type /Annot /Subtype /Text /Rect [1 1 9 9] /F 2 /Contents (a hidden note) /T (Kim) >>',
            11: '<< /Type /Annot /Subtype /Link /Rect [1 1 9 9] /A << /S /URI /URI (https://x.test/?key=1) >> >>',
            12: '<< /Type /Annot /Subtype /Link /Rect [1 1 9 9] /A << /S /Launch /F (setup.exe) >> >>',
            13: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (field) /TU (help) /V (value) /DV (before) /Rect [1 1 9 9] /AA << /K << /S /JavaScript /JS (key.js) >> >> >>',
            14: '<< /Type /Annot /Subtype /Stamp /Rect [1 1 9 9] /AP << /N 15 0 R >> >>',
            15: drawing('/Type /XObject /Subtype /Form', write(5, 5, 'stamped')),
            16: '<< /Type /StructTreeRoot /K [17 0 R] /ParentTree << /Nums [0 [17 0 R]] >> >>',
            17: '<< /Type /StructElem /S /Figure /P 16 0 R /Pg 20 0 R /K 0 /Alt (a picture of a cat) >>',
            18: '<< /Subtype /Widget /FT /Tx /T (nowhere) /V (on no page) /Rect [1 1 9 9] >>',
          },
        }),
      ),
    );

    expect(find(result, 'Page 1', 'detail')).toBe('a picture of a cat');
    expect(find(result, 'Page 1', 'script')).toBe('page.js');
    const notes = 'Page 1 (notes and fields)';
    expect(find(result, notes)?.split('\n')).toEqual(['a hidden note', 'value', 'stamped']);
    expect(find(result, notes, 'link')).toBe('https://x.test/?key=1\nsetup.exe');
    expect(find(result, notes, 'script')).toBe('key.js');
    expect(find(result, notes, 'detail')?.split('\n').sort()).toEqual([
      'Kim',
      'before',
      'field',
      'help',
    ]);
    expect(find(result, 'Document', 'script')).toBe('open.js');
    expect(find(result, 'Form')).toBe('on no page');
    expect(result.unread).toEqual([]);
  });

  it('reads bookmarks and properties', async () => {
    const xmp =
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description xmlns:my="urn:my"><my:note>from the metadata</my:note></rdf:Description></rdf:RDF></x:xmpmeta>';
    const objects = pages([write(50, 700, 'words')], {
      catalog: '/Outlines 10 0 R /Metadata 12 0 R',
      objects: {
        10: '<< /Type /Outlines /First 11 0 R /Last 11 0 R /Count 1 >>',
        11: '<< /Title (Chapter) /Parent 10 0 R /A << /S /URI /URI (https://x.test/) >> >>',
        12: stream('/Type /Metadata /Subtype /XML', xmp),
        13: '<< /Title (Report) /Password (hunter2) >>',
      },
    });
    const result = await extract(save(objects, undefined, '/Root 1 0 R /Info 13 0 R'));

    expect(find(result, 'Bookmarks')).toBe('Chapter');
    expect(find(result, 'Bookmarks', 'link')).toBe('https://x.test/');
    expect(find(result, 'Document properties')).toBe('Title: Report\nPassword: hunter2');
    expect(result.pieces.find(({ part }) => part === 'metadata')?.text).toContain(
      'from the metadata',
    );
  });
});

describe('extractDocumentText: versions and files in a PDF', () => {
  it('gives the lines that only an earlier version has', async () => {
    const first = save(pages([write(50, 700, 'same', 'key-old'), write(50, 700, 'other')]));
    const second = save({ 21: stream('', write(50, 700, 'same', 'key-new')) }, first);
    const result = await extract(save({ 23: stream('', write(50, 700, 'changed')) }, second));

    expect(find(result, 'Page 1')).toBe('same\nkey-new');
    expect(
      result.pieces
        .filter(({ kind }) => kind === 'deleted')
        .map(({ source, text }) => [source, text]),
    ).toEqual([
      ['Page 2', 'other'],
      ['Page 1', 'key-old'],
    ]);
    expect(result.unread).toEqual([]);
  });

  it('looks into a limited number of earlier versions, and says so', async () => {
    let file = save(pages([write(50, 700, 'version 0')]));
    for (let version = 1; version <= 12; version++) {
      file = save({ 21: stream('', write(50, 700, `version ${version}`)) }, file);
    }
    const result = await extract(file);

    expect(result.pieces.filter(({ kind }) => kind === 'deleted')).toHaveLength(10);
    expect(summary(result)).toEqual(['Earlier versions: limit']);
  });

  it('lists what a limit cut off in an earlier version', async () => {
    const words = 'the words that both of the versions have';
    const first = save(pages([write(50, 700, words, 'old line'), write(50, 700, 'second')]));
    const file = save(
      {
        2: '<< /Type /Pages /Kids [20 0 R] /Count 1 >>',
        21: stream('', write(50, 700, words)),
      },
      first,
    );
    const deleted = ({ pieces }: DocumentText) =>
      pieces.filter(({ kind }) => kind === 'deleted').map(({ text }) => text);

    const all = await extract(file);
    expect(deleted(all)).toEqual(['old line', 'second']);
    expect(all.unread).toEqual([]);

    const onePage = await extract(file, { maxPages: 1 });
    expect(deleted(onePage)).toEqual(['old line']);
    expect(summary(onePage)).toEqual(['Page 2: limit']);

    // What the versions share counts once, so all of it fits exactly.
    const length = all.pieces.reduce((sum, { text }) => sum + text.length, 0);
    expect(await extract(file, { maxTextLength: length })).toEqual(all);
    expect(summary(await extract(file, { maxTextLength: words.length + 2 }))).toEqual([
      'Page 1: limit',
      'Page 2: limit',
    ]);
  });

  const attach = (name: string, content: string): string =>
    save(
      pages([write(50, 700, 'outer')], {
        catalog: `/Names << /EmbeddedFiles << /Names [(a) 10 0 R] >> >>`,
        objects: {
          10: `<< /Type /Filespec /F (${name}) /Desc (about it) /EF << /F 11 0 R >> >>`,
          11: stream('/Type /EmbeddedFile', content),
        },
      }),
    );

  it('reads attached files of every kind', async () => {
    const text = await extract(attach('note.txt', 'attached words'));
    expect(find(text, 'Attached file note.txt', 'detail')).toBe('note.txt\nabout it');
    expect(find(text, 'Attached file note.txt')).toBe('attached words');

    const inner = await extract(attach('in.pdf', save(pages([write(50, 700, 'inner')]))));
    expect(inner.pieces).toContainEqual({
      source: 'Attached file in.pdf: Page 1',
      kind: 'text',
      part: 'attachments/in.pdf!/pages/1',
      text: 'inner',
    });
    // The end of the attached file is not an earlier version of this one.
    expect(inner.pieces.map(({ kind }) => kind)).not.toContain('deleted');

    const picture = await extract(attach('a.png', '\x89PNG\0\0'));
    expect(summary(picture)).toEqual(['Attached file a.png: picture']);
    const mention = await extract(attach('a.txt', 'A file that starts with %PDF-1.7'));
    expect(find(mention, 'Attached file a.txt')).toBe('A file that starts with %PDF-1.7');
  });

  it('stops at files attached too deeply', async () => {
    let file = save(pages([write(50, 700, 'level 5')]));
    for (let level = 4; level >= 1; level--) file = attach(`${level}.pdf`, file);
    const result = await extract(file);

    expect(result.pieces.filter(({ text }) => text === 'outer')).toHaveLength(4);
    expect(result.unread.map(({ reason }) => reason)).toEqual(['limit']);
  });

  it('reads a PDF in an Office file, and an Office file in a PDF', async () => {
    const main =
      '<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>office</w:t></w:r></w:p></w:body></w:document>';
    const pdf = toBytes(save(pages([write(50, 700, 'inner')])));
    const word = await makeZip({ 'word/document.xml': main, 'word/embeddings/a.pdf': pdf });

    expect(
      (await extractDocumentText(word)).pieces.map(({ source, text }) => [source, text]),
    ).toEqual([
      ['Document', 'office'],
      ['Embedded file a.pdf: Page 1', 'inner'],
    ]);
    const outer = await extract(
      attach('a.docx', String.fromCharCode(...(await makeZip({ 'word/document.xml': main })))),
    );
    expect(find(outer, 'Attached file a.docx: Document')).toBe('office');
  });
});

describe('extractDocumentText: what it does not read in a PDF', () => {
  it('names the pages with pictures, also where no text is', async () => {
    const image = '/Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8';
    const inline = 'q BI /W 1 /H 1 /CS /G /BPC 8 ID x EI Q';
    const result = await extract(
      save(
        pages([`${write(50, 700, 'words')} /Im Do`, write(50, 700, 'none'), inline], {
          resources: '/XObject << /Im 10 0 R >>',
          objects: { 10: stream(image, 'x') },
        }),
      ),
    );

    expect(find(result, 'Page 1')).toBe('words');
    expect(summary(result)).toEqual(['Page 1: picture', 'Page 3: picture']);
  });

  it('reads what it can of a damaged page, and lists the page', async () => {
    const result = await extract(
      save(
        pages([
          `${write(50, 700, 'before')} /Nothing Do ${write(50, 600, 'after')}`,
          write(50, 700, 'fine'),
        ]),
      ),
    );

    expect(find(result, 'Page 1')?.split(/\s+/)).toEqual(['before', 'after']);
    expect(find(result, 'Page 2')).toBe('fine');
    expect(summary(result)).toEqual(['Page 1: malformed']);
  });

  it('lists a page whose font does not say what its letters are', async () => {
    const result = await extract(save(withLetterB('0081', 'ABAB', 'AAAA')));

    expect(summary(result)).toEqual(['Page 1: malformed']);
  });

  it.each([
    ['scripts', 'Document', '/JavaScript', '<< /S /JavaScript /JS (named.js) >>'],
    ['attached files', 'Attached files', '/EmbeddedFiles', '<< /Type /Filespec /F (a.txt) >>'],
    ['names of places', 'Names of layers and places', '/Dests', '[20 0 R /Fit]'],
  ])('lists the %s when their list is damaged', async (_, source, key, value) => {
    const result = await extract(
      save(
        pages([write(50, 700, 'words')], {
          catalog: `/Names << ${key} 10 0 R >> /OpenAction << /S /JavaScript /JS (open.js) >>`,
          objects: {
            // The same names twice, which pdf.js refuses.
            10: '<< /Kids [11 0 R 11 0 R] >>',
            11: `<< /Names [(a) ${value}] /Limits [(a) (a)] >>`,
          },
        }),
      ),
    );

    expect(find(result, 'Page 1')).toBe('words');
    expect(summary(result)).toEqual([`${source}: malformed`]);
  });

  it('lists an attached file whose content is not there', async () => {
    const result = await extract(
      save(
        pages([write(50, 700, 'words')], {
          catalog: '/Names << /EmbeddedFiles << /Names [(a) 10 0 R] >> >>',
          objects: { 10: '<< /Type /Filespec /F (note.txt) /EF << /F 77 0 R >> >>' },
        }),
      ),
    );

    expect(find(result, 'Attached file note.txt', 'detail')).toBe('note.txt');
    expect(summary(result)).toEqual(['Attached file note.txt: malformed']);
  });

  it('lists film and sound', async () => {
    const result = await extract(
      save(
        pages([write(50, 700, 'words')], {
          page: '/Annots [<< /Type /Annot /Subtype /RichMedia /Rect [1 1 9 9] >>]',
        }),
      ),
    );

    expect(summary(result)).toEqual(['Page 1: binary']);
  });

  it('prints nothing', async () => {
    const print = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await extract(save(pages(['/Nothing Do'])));

    expect(print).not.toHaveBeenCalled();
    print.mockRestore();
  });
});

describe('extractDocumentText: input and limits of a PDF', () => {
  const three = save(pages(['one', 'two', 'three'].map((word) => write(50, 700, word))));

  it('leaves the bytes of the caller as they are', async () => {
    const bytes = toBytes(three);
    const before = bytes.slice();
    await extractDocumentText(bytes);

    expect(bytes).toEqual(before);
    expect(find(await extractDocumentText(new Blob([before])), 'Page 3')).toBe('three');
  });

  it('stops at the limits for text and pages, and lists what it left out', async () => {
    const text = await extract(three, { maxTextLength: 5 });
    expect(text.pieces.map((piece) => piece.text)).toEqual(['one']);
    expect(summary(text)).toEqual(['Page 2: limit', 'Page 3: limit']);

    const some = await extract(three, { maxPages: 1 });
    expect(some.pieces.map((piece) => piece.text)).toEqual(['one']);
    expect(summary(some)).toEqual(['Pages 2 to 3: limit']);
    await expect(extract(three, { maxPages: -1 })).rejects.toThrow(RangeError);
  });

  it('preserves a cancellation reason', async () => {
    const reason = new Error('stop');

    await expect(extract(three, { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
  });

  it('refuses a file with a password, and one that is damaged', async () => {
    const locked = save(
      pages(['']),
      undefined,
      `/Root 1 0 R /ID [(a) (a)] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O (${'o'.repeat(32)}) /U (${'u'.repeat(32)}) >>`,
    );

    await expect(extract(locked)).rejects.toMatchObject({ code: 'unsupported-input' });
    await expect(extract('%PDF-1.7\nnothing else')).rejects.toMatchObject({
      code: 'invalid-input',
    });
  });
});
