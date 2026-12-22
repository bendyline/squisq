import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import {
  extractDocumentText,
  type DocumentText,
  type DocumentTextKind,
  type DocumentTextOptions,
} from '../text/index';

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const NAMESPACES = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  `xmlns:r="${OFFICE}"`,
].join(' ');
const SHEET = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}"`;

type Files = Record<string, string | Uint8Array>;

function relationships(...links: [id: string, type: string, target: string][]): string {
  const entries = links.map(([id, type, target]) => {
    const mode = /^[a-z]+:/.test(target) ? ' TargetMode="External"' : '';
    const uri = type.includes('/') ? `${PACKAGE}/relationships/${type}` : `${OFFICE}/${type}`;
    return `<Relationship Id="${id}" Type="${uri}" Target="${target}"${mode}/>`;
  });
  return `<Relationships xmlns="${PACKAGE}/relationships">${entries.join('')}</Relationships>`;
}

function zip(files: Files): Promise<Uint8Array> {
  const archive = new JSZip();
  for (const [path, content] of Object.entries(files)) archive.file(path, content);
  return archive.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

function word(body: string, more: Files = {}): Files {
  return {
    '_rels/.rels': relationships(['rId1', 'officeDocument', 'word/document.xml']),
    'word/document.xml': `<w:document ${NAMESPACES}><w:body>${body}</w:body></w:document>`,
    ...more,
  };
}

function workbook(sheets: string[], strings: string[] = [], more: Files = {}): Files {
  const files: Files = {
    '_rels/.rels': relationships(['rId1', 'officeDocument', 'xl/workbook.xml']),
    'xl/workbook.xml': `<workbook ${SHEET}><sheets>${sheets
      .map((_, i) => `<sheet name="Sheet${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships(
      ...sheets.map((_, i): [string, string, string] => [
        `rId${i + 1}`,
        'worksheet',
        `worksheets/sheet${i + 1}.xml`,
      ]),
      ['rId99', 'sharedStrings', 'sharedStrings.xml'],
    ),
    'xl/sharedStrings.xml': `<sst ${SHEET}>${strings.map((s) => `<si>${s}</si>`).join('')}</sst>`,
  };
  sheets.forEach((rows, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] =
      `<worksheet ${SHEET}><sheetData>${rows}</sheetData></worksheet>`;
  });
  return { ...files, ...more };
}

async function extract(files: Files, options?: DocumentTextOptions): Promise<DocumentText> {
  return extractDocumentText(await zip(files), options);
}

function find(
  { pieces }: DocumentText,
  source: string,
  kind: DocumentTextKind = 'text',
): string | undefined {
  return pieces.find((piece) => piece.source === source && piece.kind === kind)?.text;
}

const p = (runs: string): string => `<w:p>${runs}</w:p>`;
const r = (text: string, properties = ''): string =>
  `<w:r><w:rPr>${properties}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;

describe('extractDocumentText: Word', () => {
  it('joins runs, whatever their formatting, and keeps hidden and white text', async () => {
    const result = await extract(
      word(
        p(r('split') + r('Bold', '<w:b/>') + r('Word')) +
          p(r('hidden', '<w:vanish/>')) +
          p(r('white', '<w:color w:val="FFFFFF"/>')) +
          p('<w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t></w:r>') +
          p('<w:r><w:t>x</w:t><w:noBreakHyphen/><w:sym w:font="Symbol" w:char="F041"/></w:r>'),
      ),
    );

    expect(result.format).toBe('docx');
    expect(result.unread).toEqual([]);
    expect(find(result, 'Document')).toBe('splitBoldWord\nhidden\nwhite\na\tb\nc\nx-A');
  });

  it('gives a tracked paragraph as it reads now and as it read before', async () => {
    const removed = '<w:del w:author="Kim"><w:r><w:delText>old</w:delText></w:r></w:del>';
    const added = `<w:ins w:author="Kim">${r('new')}</w:ins>`;
    const moved = `<w:moveFrom>${r('moved')}</w:moveFrom>`;
    const result = await extract(
      word(p(r('key-') + removed + added) + p(moved) + p(r('untouched'))),
    );

    expect(find(result, 'Document')).toBe('key-new\nuntouched');
    expect(find(result, 'Document', 'deleted')).toBe('key-old\nmoved');
    expect(find(result, 'Document', 'detail')).toBe('Kim');
  });

  it('reads field instructions split over runs, and the addresses of links', async () => {
    const mark = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
    const code = (text: string): string => `<w:r><w:instrText>${text}</w:instrText></w:r>`;
    const result = await extract(
      word(
        p(
          mark('begin') +
            code('HYPERLINK "https://x.test/') +
            code('?key=1"') +
            mark('separate') +
            r('shown') +
            mark('end'),
        ) + p(`<w:fldSimple w:instr="INCLUDETEXT secret.txt">${r('result')}</w:fldSimple>`),
        {
          'word/_rels/document.xml.rels': relationships(
            ['rId1', 'hyperlink', 'https://y.test/?token=2'],
            ['rId2', 'attachedTemplate', 'file:///Users/kim/a.dotm'],
          ),
        },
      ),
    );

    expect(find(result, 'Document')).toBe('shown\nresult');
    expect(find(result, 'Document', 'formula')).toBe(
      'HYPERLINK "https://x.test/?key=1"\nINCLUDETEXT secret.txt',
    );
    expect(find(result, 'Document', 'link')).toBe(
      'https://y.test/?token=2\nfile:///Users/kim/a.dotm',
    );
  });

  it('reads every other part, and says where each piece came from', async () => {
    const story = (root: string, text: string): string =>
      `<w:${root} ${NAMESPACES}>${p(r(text))}</w:${root}>`;
    const result = await extract(
      word(p(r('body')), {
        '_rels/.rels': relationships(
          ['rId1', 'officeDocument', 'word/document.xml'],
          ['rId2', 'metadata/core-properties', 'docProps/core.xml'],
          ['rId3', 'custom-properties', 'docProps/custom.xml'],
        ),
        'word/_rels/document.xml.rels': relationships(
          ['rId1', 'comments', 'comments.xml'],
          ['rId2', 'header', 'header1.xml'],
          ['rId3', 'footnotes', 'footnotes.xml'],
          ['rId4', 'customXml', '../customXml/item1.xml'],
          ['rId5', 'settings', 'settings.xml'],
        ),
        'word/comments.xml': story('comments', 'a comment'),
        'word/header1.xml': story('hdr', 'a header'),
        'word/footnotes.xml': story('footnotes', 'a footnote'),
        'word/settings.xml': `<w:settings ${NAMESPACES}><w:docVars><w:docVar w:name="pw" w:val="abc"/></w:docVars></w:settings>`,
        'word/orphan.xml': story('p', 'nothing points here'),
        'word/notes.txt': 'plain text',
        'customXml/item1.xml': '<login><password>hunter2</password><!-- ask Kim --></login>',
        'docProps/core.xml': `<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Plan</dc:title></cp:coreProperties>`,
        'docProps/custom.xml':
          '<Properties xmlns:vt="urn:vt"><property pid="2" name="ApiKey"><vt:lpwstr>k-1</vt:lpwstr></property></Properties>',
      }),
    );

    expect(result.unread).toEqual([]);
    expect(find(result, 'Comments')).toBe('a comment');
    expect(find(result, 'Header')).toBe('a header');
    expect(find(result, 'Footnotes')).toBe('a footnote');
    expect(find(result, 'Document settings', 'detail')).toBe('pw: abc');
    expect(find(result, 'word/orphan.xml')).toBe('nothing points here');
    expect(find(result, 'word/notes.txt')).toBe('plain text');
    expect(find(result, 'Custom data')).toBe('password: hunter2');
    expect(find(result, 'Custom data', 'detail')).toBe('ask Kim');
    expect(find(result, 'Document properties')).toBe('title: Plan');
    expect(result.pieces.find(({ part }) => part === 'docProps/custom.xml')?.text).toBe(
      'ApiKey: k-1',
    );
  });

  it('reads both versions of alternate content, without repeating the same text', async () => {
    const box = (text: string): string => `<w:txbxContent>${p(r(text))}</w:txbxContent>`;
    const alternatives = (choice: string, fallback: string): string =>
      `<w:r><mc:AlternateContent><mc:Choice Requires="wps">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent></w:r>`;
    const result = await extract(
      word(
        p(r('be') + alternatives(box('same'), box('same')) + r('fore')) +
          p(alternatives(box('shown'), box('only in the fallback'))) +
          p('<w:r><w:pict><v:shape><v:textpath string="DRAFT"/></v:shape></w:pict></w:r>'),
      ),
    );

    expect(find(result, 'Document')?.split('\n').sort()).toEqual([
      'before',
      'only in the fallback',
      'same',
      'shown',
    ]);
    expect(find(result, 'Document', 'detail')).toBe('DRAFT');
  });

  it('keeps a table row of short cells on one line', async () => {
    const cell = (...lines: string[]): string =>
      `<w:tc>${lines.map((line) => p(r(line))).join('')}</w:tc>`;
    const row = (...cells: string[]): string => `<w:tr>${cells.join('')}</w:tr>`;
    const result = await extract(
      word(
        `<w:tbl>${row(cell('Password'), cell('hunter2'))}${row(cell('one', 'two'), cell('three'))}</w:tbl>`,
      ),
    );

    expect(find(result, 'Document')).toBe('Password\thunter2\none\ntwo\nthree');
  });

  it('reads alternative text and long attribute values, and leaves out layout', async () => {
    const result = await extract(
      word(
        p(
          '<w:r><wp:docPr id="1" name="Picture 1" descr="A chart"/><wp:posOffset>12345</wp:posOffset>' +
            '<a:ext uri="{28A0092B-C50C-407E-A947-70E740481C1C}" made-up="ghp_0123456789abcdefghij"/>' +
            '<a:bodyPr anchor="ctr"/></w:r>',
        ),
      ),
    );

    expect(find(result, 'Document')).toBeUndefined();
    expect(find(result, 'Document', 'detail')?.split('\n').sort()).toEqual([
      'A chart',
      'Picture 1',
      'ghp_0123456789abcdefghij',
    ]);
  });

  it('keeps text in custom data that borrows the names of Word elements', async () => {
    const result = await extract(
      word('', { 'customXml/item1.xml': '<x><del>one</del><tab>two</tab><p>th<b>re</b>e</p></x>' }),
    );

    expect(find(result, 'customXml/item1.xml')).toBe('del: one\ntab: two\np: three');
  });
});

describe('extractDocumentText: Excel', () => {
  it('reads values, formulas, hidden sheets and what no cell uses any more', async () => {
    const files = workbook(
      [
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1"><v>42</v></c></row>' +
          '<row r="2"><c r="A2" t="str"><f>WEBSERVICE("https://x.test")</f><v>cached</v></c></row>' +
          '<row r="3"><c r="A3" t="inlineStr"><is><r><t>in</t></r><r><t>line</t></r></is></c></row>',
        '<row r="1"><c r="A1"><v>7</v></c></row>',
      ],
      ['<t>Password</t>', '<r><t>hun</t></r><r><t>ter2</t></r>', '<t>left behind</t>'],
    );
    files['xl/workbook.xml'] =
      `<workbook ${SHEET}><sheets><sheet name="Costs" sheetId="1" r:id="rId1"/>` +
      '<sheet name="Keys" sheetId="2" state="veryHidden" r:id="rId2"/></sheets>' +
      '<definedNames><definedName name="Rate">"s3cret"</definedName></definedNames></workbook>';
    const result = await extract(files);

    expect(result.format).toBe('xlsx');
    expect(result.unread).toEqual([]);
    expect(find(result, 'Sheet "Costs"')).toBe('Password\thunter2\t42\ncached\ninline');
    expect(find(result, 'Sheet "Costs"', 'formula')).toBe('A2: =WEBSERVICE("https://x.test")');
    expect(find(result, 'Sheet "Keys" (hidden)')).toBe('7');
    expect(find(result, 'Workbook', 'formula')).toBe('Rate = "s3cret"');
    expect(find(result, 'Cell text (in no cell)')).toBe('left behind');
  });

  it('reads comments, pivot data and connections', async () => {
    const files = workbook(['<row r="1"><c r="A1"><v>1</v></c></row>'], [], {
      'xl/worksheets/_rels/sheet1.xml.rels': relationships([
        'rId1',
        'comments',
        '../comments1.xml',
      ]),
      'xl/comments1.xml': `<comments ${SHEET}><authors><author>Kim</author></authors><commentList><comment ref="A1"><text><r><t>do not </t></r><r><t>share</t></r></text></comment></commentList></comments>`,
      'xl/pivotCache/records1.xml': `<pivotCacheRecords ${SHEET}><r><s v="from a deleted sheet"/><n v="12"/></r></pivotCacheRecords>`,
      'xl/connections.xml': `<connections ${SHEET}><connection id="1" name="db"><dbPr connection="Password=p" command="SELECT 1"/></connection></connections>`,
    });
    const result = await extract(files);

    expect(find(result, 'Comments (Sheet "Sheet1")')).toBe('Kim\ndo not share');
    expect(find(result, 'xl/pivotCache/records1.xml', 'detail')).toBe('from a deleted sheet\n12');
    expect(find(result, 'xl/connections.xml', 'detail')).toBe('db\nPassword=p\nSELECT 1');
  });
});

describe('extractDocumentText: PowerPoint', () => {
  const text = (value: string): string =>
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/></p:nvSpPr><p:txBody><a:p><a:r><a:t>${value}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const slide = (value: string, attributes = ''): string =>
    `<p:sld ${NAMESPACES} ${attributes}><p:cSld><p:spTree>${text(value)}</p:spTree></p:cSld></p:sld>`;

  it('reads slides in deck order, with notes, comments, layouts and orphans', async () => {
    const result = await extract({
      '_rels/.rels': relationships(['rId1', 'officeDocument', 'ppt/presentation.xml']),
      'ppt/presentation.xml': `<p:presentation ${NAMESPACES}><p:sldIdLst><p:sldId id="256" r:id="rId8"/><p:sldId id="257" r:id="rId7"/></p:sldIdLst></p:presentation>`,
      'ppt/_rels/presentation.xml.rels': relationships(
        ['rId7', 'slide', 'slides/slide1.xml'],
        ['rId8', 'slide', 'slides/slide2.xml'],
      ),
      'ppt/slides/slide1.xml': slide('second', 'show="0"'),
      'ppt/slides/slide2.xml': slide('first'),
      'ppt/slides/slide3.xml': slide('removed from the deck'),
      'ppt/slides/_rels/slide2.xml.rels': relationships(
        ['rId1', 'notesSlide', '../notesSlides/notesSlide1.xml'],
        ['rId2', 'comments', '../comments/comment1.xml'],
        ['rId3', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ),
      'ppt/notesSlides/notesSlide1.xml': `<p:notes ${NAMESPACES}>${text('say this')}</p:notes>`,
      'ppt/comments/comment1.xml': `<p:cmLst ${NAMESPACES}><p:cm><p:text>fix me</p:text></p:cm></p:cmLst>`,
      'ppt/slideLayouts/slideLayout1.xml': `<p:sldLayout ${NAMESPACES}>${text('on the layout')}</p:sldLayout>`,
    });

    expect(result.format).toBe('pptx');
    expect(
      result.pieces
        .filter(({ kind }) => kind === 'text')
        .map(({ source, text: value }) => [source, value]),
    ).toEqual([
      ['Slide 1', 'first'],
      ['Notes (Slide 1)', 'say this'],
      ['Comments (Slide 1)', 'fix me'],
      ['Slide 2 (hidden)', 'second'],
      ['Slide layout', 'on the layout'],
      ['ppt/slides/slide3.xml', 'removed from the deck'],
    ]);
  });

  it('reads the workbook behind a chart', async () => {
    const book = await zip(
      workbook(['<row r="1"><c r="A1" t="inlineStr"><is><t>all the data</t></is></c></row>']),
    );
    const result = await extract(word(p(r('body')), { 'word/embeddings/Book1.xlsx': book }));

    expect(result.pieces).toContainEqual({
      source: 'Embedded file Book1.xlsx: Sheet "Sheet1"',
      kind: 'text',
      part: 'word/embeddings/Book1.xlsx!/xl/worksheets/sheet1.xml',
      text: 'all the data',
    });
  });
});

describe('extractDocumentText: what it does not read', () => {
  it('lists pictures, macros and other binary parts', async () => {
    const binary = new Uint8Array([1, 0, 2, 0]);
    const { unread } = await extract(
      word('', {
        'word/media/image1.png': binary,
        'word/vbaProject.bin': binary,
        'word/embeddings/oleObject1.bin': binary,
      }),
    );

    expect(unread.map(({ part, reason }) => [part, reason])).toEqual([
      ['word/media/image1.png', 'picture'],
      ['word/vbaProject.bin', 'macros'],
      ['word/embeddings/oleObject1.bin', 'binary'],
    ]);
  });

  it('goes by content, not by name', async () => {
    const result = await extract(
      word('', { 'word/media/image1.png': '<note>not a picture</note>', 'word/font.odttf': 'hi' }),
    );

    expect(result.unread).toEqual([]);
    expect(find(result, 'word/media/image1.png')).toBe('note: not a picture');
    expect(find(result, 'word/font.odttf')).toBe('hi');
  });

  it('returns broken markup as it is, and lists it', async () => {
    const result = await extract(word('', { 'customXml/item1.xml': '<a><b>secret</b>' }));

    expect(find(result, 'customXml/item1.xml')).toBe('<a><b>secret</b>');
    expect(result.unread).toEqual([
      { source: 'customXml/item1.xml', part: 'customXml/item1.xml', reason: 'malformed' },
    ]);
  });

  it('lists a part that declares entities', async () => {
    const { unread } = await extract(
      word('', { 'customXml/item1.xml': '<!DOCTYPE a [<!ENTITY s "secret">]><a>&s;</a>' }),
    );

    expect(unread.map(({ reason }) => reason)).toEqual(['malformed']);
  });

  it('says so when two members share a path', async () => {
    const bytes = await zip(
      word('', { 'customXml/item1.xml': '<a>1</a>', 'customXml/item2.xml': '<a>2</a>' }),
    );
    const name = new TextEncoder().encode('customXml/item2.xml');
    for (let i = 0; i + name.length <= bytes.length; i++) {
      if (name.every((byte, offset) => bytes[i + offset] === byte)) bytes[i + 14] = 0x31;
    }
    const { unread } = await extractDocumentText(bytes);

    expect(unread).toContainEqual({ source: 'Archive', part: '', reason: 'malformed' });
  });
});

describe('extractDocumentText: input and limits', () => {
  it('reads UTF-16 parts, Strict namespaces, and names in another case', async () => {
    const utf16 = (value: string): Uint8Array =>
      new Uint8Array(Uint16Array.from(`\uFEFF${value}`, (char) => char.charCodeAt(0)).buffer);
    const strict = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
    const result = await extract({
      '_rels/.rels': relationships(['rId1', 'officeDocument', '/Word/Document.xml']),
      'word/document.xml': utf16(
        `<w:document xmlns:w="${strict}"><w:body>${p(r('sixteen'))}</w:body></w:document>`,
      ),
    });

    expect(find(result, 'Document')).toBe('sixteen');
  });

  it('accepts ArrayBuffer, typed array and Blob input', async () => {
    const bytes = await zip(word(p(r('same'))));
    const expected = await extractDocumentText(bytes);

    expect(find(expected, 'Document')).toBe('same');
    expect(await extractDocumentText(bytes.slice().buffer)).toEqual(expected);
    expect(await extractDocumentText(new Blob([bytes.slice()]))).toEqual(expected);
  });

  it('stops at the text limit and lists what it left out', async () => {
    const result = await extract(
      word(p(r('12345')) + p(r('67890')), { 'customXml/item1.xml': '<a>more</a>' }),
      { maxTextLength: 8 },
    );

    expect(find(result, 'Document')).toBe('12345');
    expect(result.unread.map(({ part, reason }) => [part, reason])).toEqual([
      ['word/document.xml', 'limit'],
      ['_rels/.rels', 'limit'],
      ['customXml/item1.xml', 'limit'],
    ]);
  });

  it('counts a shared string each time a cell uses it', async () => {
    const cell = '<c t="s"><v>0</v></c>';
    const result = await extract(
      workbook([`<row>${cell.repeat(5_000)}</row>`], [`<t>${'x'.repeat(100_000)}</t>`]),
      { maxTextLength: 1_000_000 },
    );

    expect(result.pieces).toEqual([
      { source: 'Workbook', kind: 'detail', part: 'xl/workbook.xml', text: 'Sheet1' },
    ]);
    expect(result.unread).toContainEqual({
      source: 'Sheet "Sheet1"',
      part: 'xl/worksheets/sheet1.xml',
      reason: 'limit',
    });
  });

  it('counts text again for each level of nested alternatives', async () => {
    const nested = (levels: number, content: string): string =>
      '<mc:AlternateContent><mc:Choice/><mc:Fallback>'.repeat(levels) +
      content +
      '</mc:Fallback></mc:AlternateContent>'.repeat(levels);
    const result = await extract(
      word(nested(3, p(r('kept'))) + nested(200, p(r('x'.repeat(100))))),
      {
        maxTextLength: 5_000,
      },
    );

    expect(find(result, 'Document')).toBe('kept');
    expect(result.unread).toContainEqual({
      source: 'Document',
      part: 'word/document.xml',
      reason: 'limit',
    });
  });

  it('stops at markup nested too deeply, and keeps what came before it', async () => {
    const result = await extract(
      word(p(r('before')) + '<w:x>'.repeat(5_000) + p(r('deep')) + '</w:x>'.repeat(5_000)),
    );

    expect(find(result, 'Document')).toBe('before');
    expect(result.unread.map(({ reason }) => reason)).toEqual(['limit']);
  });

  it('leaves out a part that is too large, and reads the others', async () => {
    const files = word(p(r('body')), {
      'word/comments.xml': `<w:comments ${NAMESPACES}>${p(r('x'.repeat(5_000)))}</w:comments>`,
      'word/media/photo.jpg': new Uint8Array(5_000),
    });
    const { pieces, unread } = await extract(files, { maxPartBytes: 2_000 });

    expect(pieces.map(({ text }) => text)).toEqual(['body']);
    expect(unread.map(({ part, reason }) => [part, reason])).toEqual([
      ['word/comments.xml', 'limit'],
      ['word/media/photo.jpg', 'picture'],
    ]);
    await expect(extract(files, { maxPartBytes: 100 })).rejects.toMatchObject({
      code: 'entry-too-large',
      path: 'word/document.xml',
    });
  });

  it('prints nothing about broken markup, and lists the part', async () => {
    const print = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { unread } = await extract(
      word(p(r('body')), {
        'customXml/item1.xml': '<a>&nope;</a>',
        'customXml/item2.xml': '<a b=c>x</a>',
        'customXml/item3.xml': '<a><b>',
      }),
    );

    expect(unread.map(({ reason }) => reason)).toEqual(['malformed', 'malformed', 'malformed']);
    expect(print).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    print.mockRestore();
    warn.mockRestore();
  });

  it('stops at files embedded too deeply', async () => {
    let inner = await zip(word(p(r('level 5'))));
    for (let level = 4; level >= 1; level--) {
      inner = await zip(word(p(r(`level ${level}`)), { 'word/embeddings/a.docx': inner }));
    }
    const { pieces, unread } = await extractDocumentText(inner);

    expect(pieces.map(({ text }) => text)).toEqual(['level 1', 'level 2', 'level 3', 'level 4']);
    expect(unread.map(({ reason }) => reason)).toEqual(['limit']);
  });

  it('gives embedded files only what is left of the byte limit', async () => {
    const files = word(p(r('body')), {
      'word/embeddings/a.docx': await zip(word(p(r('x'.repeat(4_000))))),
    });
    const { pieces, unread } = await extract(files, { maxUncompressedBytes: 4_000 });

    expect(pieces.map(({ text }) => text)).toEqual(['body']);
    expect(unread).toEqual([
      { source: 'word/embeddings/a.docx', part: 'word/embeddings/a.docx', reason: 'limit' },
    ]);
  });

  it('keeps the ZIP limits, and preserves a cancellation reason', async () => {
    const bytes = await zip(word(p(r('body'))));
    const reason = new Error('stop');

    await expect(extractDocumentText(bytes, { maxEntries: 1 })).rejects.toMatchObject({
      code: 'too-many-entries',
    });
    await expect(extractDocumentText(bytes, { signal: AbortSignal.abort(reason) })).rejects.toBe(
      reason,
    );
    await expect(extractDocumentText(bytes, { maxTextLength: -1 })).rejects.toThrow(RangeError);
  });

  it('refuses what is not a document', async () => {
    const encoder = new TextEncoder();
    const refuse = (data: Uint8Array): Promise<unknown> =>
      expect(extractDocumentText(data)).rejects.toMatchObject({ code: expect.any(String) });

    await expect(
      extractDocumentText(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1])),
    ).rejects.toMatchObject({ code: 'unsupported-input' });
    await expect(extract({ 'readme.txt': 'hello' })).rejects.toMatchObject({
      code: 'invalid-input',
    });
    await refuse(encoder.encode('not an archive'));
  });
});
