/** Tracked changes, comments, and what an import says it left out. */

import { describe, expect, it } from 'vitest';
import { stringifyMarkdown } from '@bendyline/squisq/markdown';
import {
  docxToMarkdownDoc,
  readDocxDocument,
  type DocxImportOptions,
  type DocxReading,
} from '../docx';
import { buildDocx, paragraph, run, type DocxExtras } from './docxChecks';

const by = (author: string, id = 1): string =>
  `w:id="${id}" w:author="${author}" w:date="2027-03-04T09:30:00Z"`;
const ins = (inside: string, author = 'Ana'): string => `<w:ins ${by(author)}>${inside}</w:ins>`;
const del = (text: string, author = 'Ana'): string =>
  `<w:del ${by(author)}><w:r><w:delText xml:space="preserve">${text}</w:delText></w:r></w:del>`;

async function read(
  body: string,
  { parts = {}, ...options }: DocxImportOptions & { parts?: DocxExtras } = {},
): Promise<DocxReading & { text: string }> {
  const reading = await readDocxDocument(await buildDocx(body, parts), options);
  return { ...reading, text: stringifyMarkdown(reading.doc).trim() };
}

describe('tracked changes', () => {
  const sentence = paragraph(run('The ') + del('old') + ins(run('new')) + run(' gauge.'));

  it('reads the text as it would be after accepting them', async () => {
    const { text, changes, losses } = await read(sentence);
    expect(text).toBe('The new gauge.');
    expect(changes).toEqual([
      { kind: 'deletion', author: 'Ana', date: '2027-03-04T09:30:00Z', text: 'old', block: 0 },
      { kind: 'insertion', author: 'Ana', date: '2027-03-04T09:30:00Z', text: 'new', block: 0 },
    ]);
    expect(losses).toEqual([
      { what: 'tracked-changes', count: 2, message: '2 tracked changes were accepted.' },
    ]);
  });

  it('or after rejecting them', async () => {
    const { text, losses } = await read(sentence, { trackedChanges: 'reject' });
    expect(text).toBe('The old gauge.');
    expect(losses[0]!.message).toBe('2 tracked changes were rejected.');
  });

  it('or with both, marked', async () => {
    const { text, losses } = await read(sentence, { trackedChanges: 'mark' });
    expect(text).toBe(
      'The <del title="Ana" datetime="2027-03-04T09:30:00Z">old</del>' +
        '<ins title="Ana" datetime="2027-03-04T09:30:00Z">new</ins> gauge.',
    );
    expect(losses).toEqual([]);
  });

  it('joins a change that Word cut into pieces, but not those of two people', async () => {
    const body = paragraph(
      ins(run('one ')) + ins(run('two', '<w:b/>')) + ins(run(' three'), 'Ben') + run(' end'),
    );
    const { text, changes } = await read(body, { trackedChanges: 'mark' });
    expect(changes.map(({ author, text: words }) => [author, words])).toEqual([
      ['Ana', 'one two'],
      ['Ben', ' three'],
    ]);
    expect(text.match(/<ins /g)).toHaveLength(2);
    expect(text).toContain('one **two**</ins>');
  });

  it('runs two paragraphs together when the break between them is gone', async () => {
    const body =
      paragraph(run('First half'), `<w:rPr><w:del ${by('Ana')}/></w:rPr>`) +
      paragraph(run(', second half.')) +
      paragraph(run('Next.'));
    const { text, changes } = await read(body);
    expect(text).toBe('First half, second half.\n\nNext.');
    expect(changes).toMatchObject([{ kind: 'deletion', text: '', block: 0 }]);
    expect((await read(body, { trackedChanges: 'reject' })).text).toBe(
      'First half\n\n, second half.\n\nNext.',
    );
  });

  it('takes out the rows that are gone', async () => {
    const cell = (text: string): string => `<w:tc>${paragraph(run(text))}</w:tc>`;
    const gone = (text: string): string => `<w:tc>${paragraph(del(text))}</w:tc>`;
    const body =
      `<w:tbl><w:tr>${cell('Name')}${cell('Flow')}</w:tr>` +
      `<w:tr><w:trPr><w:del ${by('Ana')}/></w:trPr>${gone('Bell')}${gone('3')}</w:tr>` +
      `<w:tr>${cell('Ash')}${cell('4')}</w:tr></w:tbl>`;
    const accepted = await read(body);
    expect(accepted.text).not.toContain('Bell');
    expect(accepted.text).toContain('Ash');
    expect(accepted.changes[0]).toMatchObject({ kind: 'deletion', text: 'Bell3', block: 0 });
    expect((await read(body, { trackedChanges: 'reject' })).text).toContain('| Bell | 3');
  });

  it('gives words back the look they had', async () => {
    const body = paragraph(
      run('plain', `<w:b/><w:rPrChange ${by('Ana')}><w:rPr><w:i/></w:rPr></w:rPrChange>`),
    );
    expect((await read(body)).text).toBe('**plain**');
    const rejected = await read(body, { trackedChanges: 'reject' });
    expect(rejected.text).toBe('*plain*');
    expect(rejected.changes).toMatchObject([{ kind: 'formatting', text: 'plain' }]);
    expect((await read(body, { trackedChanges: 'mark' })).losses[0]!.message).toBe(
      '1 tracked change was of formatting alone and got no mark.',
    );
  });

  it('lists words that moved once, where they went', async () => {
    const moved = (tag: string, text: string): string =>
      `<w:${tag} ${by('Ana')}>${run(text)}</w:${tag}>`;
    const body = paragraph(moved('moveFrom', 'Here. ') + run('Stays. ') + moved('moveTo', 'Here.'));
    const { text, changes } = await read(body);
    expect(text).toBe('Stays. Here.');
    expect(changes).toMatchObject([{ kind: 'move', text: 'Here.' }]);
  });
});

describe('comments', () => {
  const comment = (id: number, author: string, text: string, mark: string): string =>
    `<w:comment w:id="${id}" w:author="${author}" w:initials="${author[0]}" w:date="2027-03-05T10:00:00Z">` +
    `<w:p w14:paraId="${mark}">${run(text)}</w:p></w:comment>`;
  const about = (id: number, inside: string): string =>
    `<w:commentRangeStart w:id="${id}"/>${inside}<w:commentRangeEnd w:id="${id}"/>` +
    `<w:r><w:commentReference w:id="${id}"/></w:r>`;

  it('lists them with the words they are about, and what answers what', async () => {
    const body =
      paragraph(run('Nothing here.')) +
      paragraph(run('The ') + about(0, run('third') + about(1, run(' gauge'))) + run(' failed.'));
    const { comments, text, losses } = await read(body, {
      parts: {
        comments:
          comment(0, 'Ana', 'Which one?', '0000000A') + comment(1, 'Ben', 'Bell.', '0000000B'),
        commentsExtended:
          '<w15:commentEx w15:paraId="0000000A" w15:done="1"/>' +
          '<w15:commentEx w15:paraId="0000000B" w15:paraIdParent="0000000A" w15:done="0"/>',
      },
    });
    expect(text).toBe('Nothing here.\n\nThe third gauge failed.');
    expect(comments).toEqual([
      {
        id: '0',
        author: 'Ana',
        initials: 'A',
        date: '2027-03-05T10:00:00Z',
        text: 'Which one?',
        quote: 'third gauge',
        replyTo: null,
        resolved: true,
        block: 1,
      },
      expect.objectContaining({ id: '1', quote: 'gauge', replyTo: '0', resolved: false, block: 1 }),
    ]);
    expect(losses).toEqual([{ what: 'comments', count: 2, message: '2 comments were left out.' }]);
  });
});

describe('what is left out', () => {
  it('is said once for each kind of thing', async () => {
    const warnings: string[] = [];
    const body =
      paragraph(
        run('Some ') + run('words', '<w:u w:val="single"/>') + '<w:r><w:br w:type="page"/></w:r>',
      ) +
      paragraph(
        `<m:oMath><m:f><m:num><m:r><m:t>a+b</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath>`,
      ) +
      paragraph('<w:r><w:endnoteReference w:id="2"/></w:r>' + run('End.'));
    const doc = await docxToMarkdownDoc(
      await buildDocx(body, {
        endnotes: `<w:endnote w:id="2">${paragraph(run('A note.'))}</w:endnote>`,
      }),
      { onWarning: (message) => warnings.push(message) },
    );
    expect(stringifyMarkdown(doc)).toContain('(a+b)/2');
    expect(warnings).toEqual([
      '1 equation was read as plain text.',
      'Underlining was left out in 1 place.',
      '1 page break was left out.',
      '1 endnote became a footnote.',
    ]);
  });

  it('is nothing for a file with only plain text', async () => {
    const { losses, changes, comments } = await read(paragraph(run('Plain.')));
    expect({ losses, changes, comments }).toEqual({ losses: [], changes: [], comments: [] });
  });

  it('reads a link that is written as a field', async () => {
    const mark = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
    const { text } = await read(
      paragraph(
        run('See ') +
          mark('begin') +
          '<w:r><w:instrText> HYPERLINK "https://example.com/a" </w:instrText></w:r>' +
          mark('separate') +
          run('the page', '<w:b/>') +
          mark('end') +
          run('.'),
      ),
    );
    expect(text).toBe('See [**the page**](https://example.com/a).');
  });

  it('does not take numbers down the margin for a header', async () => {
    const numbers = Array.from({ length: 28 }, (_, index) =>
      paragraph(run(String(index + 1)), '<w:framePr w:w="720"/>'),
    ).join('');
    const { doc } = await read(
      paragraph(run('Text.')) +
        '<w:sectPr><w:headerReference w:type="default" r:id="header1"/></w:sectPr>',
      { parts: { header1: numbers + paragraph(run('River Board')) } },
    );
    expect(doc.frontmatter).toEqual({ 'squisq-header': 'River Board |' });
  });
});

describe('equations', () => {
  const text = (value: string): string => `<m:r><m:t>${value}</m:t></m:r>`;
  const part = (name: string, inside: string): string => `<m:${name}>${inside}</m:${name}>`;

  it.each([
    ['powers', part('sSup', part('e', text('x')) + part('sup', text('2'))), 'x^2'],
    ['indexes', part('sSub', part('e', text('x')) + part('sub', text('i+1'))), 'x_(i+1)'],
    ['roots', part('rad', part('deg', '') + part('e', text('x+1'))), '√(x+1)'],
    [
      'sums',
      part(
        'nary',
        '<m:naryPr><m:chr m:val="∑"/></m:naryPr>' +
          part('sub', text('i=1')) +
          part('sup', text('n')) +
          part('e', text('i')),
      ),
      '∑_(i=1)^n i',
    ],
    ['brackets', part('d', part('e', text('a')) + part('e', text('b'))), '(a|b)'],
    [
      'tables of numbers',
      part(
        'm',
        part('mr', part('e', text('1')) + part('e', text('0'))) +
          part('mr', part('e', text('0')) + part('e', text('1'))),
      ),
      '[1, 0; 0, 1]',
    ],
  ])('read %s as a line of text', async (_name, equation, expected) => {
    const reading = await readDocxDocument(
      await buildDocx(paragraph(run('So ') + part('oMath', equation) + run('.'))),
    );
    expect(JSON.stringify(reading.doc.children)).toContain(JSON.stringify(expected).slice(1, -1));
    expect(reading.losses.map(({ message }) => message)).toEqual([
      '1 equation was read as plain text.',
    ]);
  });
});
