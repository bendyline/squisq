/** A Word file read back with its pages and styles. */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
import { markdownDocToDocx, readDocxDocument } from '../docx';
import { layoutPaper } from '../layout';
import { buildDocx, paragraph, run, type DocxExtras } from './docxChecks';

const sample = (name: string): string =>
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'paper', `${name}.md`),
    'utf8',
  );

/** Every line of a document: its page, its place and its words. */
async function linesOf(markdown: string): Promise<string[]> {
  const { pages } = await layoutPaper(parseMarkdown(markdown));
  return pages.flatMap(({ label, lines }) =>
    lines.map(({ region, y, text }) => `${label} ${region} ${y.toFixed(2)} ${text}`),
  );
}

async function read(
  body: string,
  parts: DocxExtras = {},
): Promise<{ text: string; settings: Record<string, unknown>; losses: string[] }> {
  const { doc, losses } = await readDocxDocument(await buildDocx(body, parts), { keepPaper: true });
  return {
    text: stringifyMarkdown({ type: 'document', children: doc.children }).trim(),
    settings: doc.frontmatter ?? {},
    losses: losses.map(({ message }) => message),
  };
}

const style = (id: string, name: string, inside = '', isDefault = false): string =>
  `<w:style w:type="paragraph"${isDefault ? ' w:default="1"' : ''} w:styleId="${id}"><w:name w:val="${name}"/>${inside}</w:style>`;
const FONT = '<w:rFonts w:ascii="Times New Roman"/>';
const NORMAL = style('Normal', 'Normal', `<w:rPr>${FONT}<w:sz w:val="24"/></w:rPr>`, true);
const HEADING = style(
  'Heading1',
  'heading 1',
  '<w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr>',
);
const styles = NORMAL + HEADING;
const mark = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const field = (instruction: string, shown: string): string =>
  `${mark('begin')}<w:r><w:instrText xml:space="preserve"> ${instruction} </w:instrText></w:r>${mark('separate')}${shown}${mark('end')}`;
const long = 'The flow was measured at the same hour every day for the whole of the eleven years.';

describe('a document that went out to Word and came back', () => {
  it.each(['numbered-pages', 'agreement', 'article'])(
    '%s has every line where it was',
    async (name) => {
      const source = sample(name);
      const bytes = await markdownDocToDocx(parseMarkdown(source));
      const { doc, losses } = await readDocxDocument(bytes, { keepPaper: true });
      expect(losses).toEqual([]);
      expect(await linesOf(stringifyMarkdown(doc))).toEqual(await linesOf(source));
    },
  );
});

describe('numbers', () => {
  it('of a level that only counts stay unseen', async () => {
    const source =
      '---\nsquisq-numbering:\n  headings: { scheme: outline, from: 2 }\n---\n\n' +
      '# One\n\n## I. Two\n\n### Three\n\n## II. Four\n\n# Five\n\n## Six\n';
    const bytes = await markdownDocToDocx(parseMarkdown(source));
    const { doc, losses } = await readDocxDocument(bytes, { keepPaper: true });
    expect(losses).toEqual([]);
    const back = stringifyMarkdown(doc);
    expect(back).toContain('number-text: none');
    expect(await linesOf(back)).toEqual(await linesOf(source));
    expect((await linesOf(back)).map((line) => line.replace(/^\S+ \S+ \S+ /, ''))).toEqual([
      'One',
      'I. Two',
      'A. Three',
      'II. Four',
      'Five',
      'I. Six',
    ]);
  });
});

describe('numbered lists', () => {
  const list = '1. one\n   1. two\n      1. three\n2. four';
  const back = async (source: string): Promise<{ text: string; losses: unknown[] }> => {
    const bytes = await markdownDocToDocx(parseMarkdown(source));
    const { doc, losses } = await readDocxDocument(bytes, { keepPaper: true });
    return { text: stringifyMarkdown(doc), losses };
  };

  it('keep the numbers each of them has', async () => {
    const source =
      "---\nsquisq-paper-styles:\n  points: { number: lower-alpha, number-text: '(#)' }\n---\n\n" +
      `${list}\n\nText.\n\n:::style{numbering=steps}\n${list}\n:::\n\nText.\n\n` +
      `:::style{name=points}\n1. one\n2. two\n:::\n\nText.\n\n- bullet\n`;
    const { text, losses } = await back(source);
    expect(losses).toEqual([]);
    expect(text.match(/^:::style.*$/gm)).toEqual([
      ':::style{numbering="steps"}',
      ':::style{name="list-lower-alpha"}',
    ]);
    expect(text).toMatch(/list-lower-alpha:\s*\n?\s*\{?\s*number: lower-alpha/);
    expect(await linesOf(text)).toEqual(await linesOf(source));
  });

  it('need no block where all are alike', async () => {
    const { text, losses } = await back(
      `---\nsquisq-page-setup:\n  size: letter\n---\n\n${list}\n\nText.\n\n- bullet\n`,
    );
    expect(losses).toEqual([]);
    expect(text).not.toContain(':::style');
  });
});

describe('styles', () => {
  it('takes the look most of the text has for the body, and names what differs', async () => {
    const double = '<w:spacing w:line="480" w:lineRule="exact"/><w:ind w:firstLine="720"/>';
    const { text, settings } = await read(
      paragraph(run('A Title', '<w:b/>'), '<w:jc w:val="center"/>') +
        paragraph(run(long), double) +
        paragraph(run(long), double) +
        paragraph(run('Quoted by hand.'), '<w:ind w:left="720" w:right="720"/>'),
      { styles },
    );
    expect(settings['squisq-paper-styles']).toEqual({
      body: { line: '24pt', 'first-line': '0.5in' },
      'body-center': { line: '13.8pt', align: 'center' },
      'body-indented': { line: '13.8pt', left: '0.5in', right: '0.5in' },
    });
    expect(text).toBe(
      ':::style{name="body-center"}\n**A Title**\n:::\n\n' +
        `${long}\n\n${long}\n\n` +
        ':::style{name="body-indented"}\nQuoted by hand.\n:::',
    );
  });

  it('keeps the name of a style somebody made', async () => {
    const own = style(
      'PullQuote',
      'Pull Quote',
      '<w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="32"/></w:rPr>',
    );
    const named = '<w:pStyle w:val="PullQuote"/>';
    const { text, settings } = await read(
      paragraph(run(long)) + paragraph(run('One.'), named) + paragraph(run('Two.'), named),
      { styles: styles + own },
    );
    expect(settings['squisq-paper-styles']).toMatchObject({ 'pull-quote': { size: '16pt' } });
    expect(text).toContain(':::style{name="pull-quote"}\nOne.\n\nTwo.\n:::');
  });

  it('reads italics against the style they are in', async () => {
    const slanted = style('Aside', 'Aside', '<w:basedOn w:val="Normal"/><w:rPr><w:i/></w:rPr>');
    const { text } = await read(
      paragraph(run(long)) +
        paragraph(
          run('See ', '<w:i/>') + run('Rivers', '<w:i w:val="0"/>') + run(' again.'),
          '<w:pStyle w:val="Aside"/>',
        ),
      { styles: styles + slanted },
    );
    expect(text).toContain('See *Rivers* again.');
  });

  it('says when it could not keep what was set by hand', async () => {
    const { losses } = await read(
      paragraph(run(long)) +
        paragraph(run('small ', '<w:sz w:val="16"/>') + run('large', '<w:sz w:val="40"/>')),
      { styles },
    );
    expect(losses).toEqual(['1 paragraph was formatted by hand in a way that was left out.']);
  });
});

describe('pages', () => {
  const size =
    '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720"/>';

  it('makes the last section the document, and sets the others apart', async () => {
    const { text, settings } = await read(
      paragraph(run('Front.')) +
        paragraph('', `<w:sectPr>${size}<w:pgNumType w:fmt="lowerRoman"/></w:sectPr>`) +
        paragraph(run(long)) +
        `<w:sectPr>${size}<w:pgNumType w:start="1"/></w:sectPr>`,
      { styles },
    );
    expect(settings['squisq-page-setup']).toEqual({ size: 'letter' });
    expect(text).toBe(
      `:::section{pages="lower-roman"}\nFront.\n:::\n\n:::section{start="1"}\n${long}\n:::`,
    );
  });

  it('finds numbers and rules in the margins', async () => {
    const numbers = Array.from({ length: 25 }, (_, index) =>
      paragraph(run(String(index + 1)), '<w:spacing w:line="480" w:lineRule="exact"/>'),
    ).join('');
    const box = `<w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent>${numbers}</w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>`;
    const { settings } = await read(
      paragraph(run(long)) +
        `<w:sectPr><w:headerReference w:type="default" r:id="header1"/>${size}<w:pgBorders><w:left w:val="double"/><w:right w:val="single"/></w:pgBorders></w:sectPr>`,
      { styles, header1: box + paragraph(run('River Board')) },
    );
    expect(settings['squisq-page-setup']).toEqual({
      size: 'letter',
      'line-numbers': { count: 25, pitch: '24pt' },
      rules: { left: 'double', right: 'single' },
    });
    expect(settings['squisq-header']).toBe('River Board |');
  });

  it('breaks pages where Word does', async () => {
    const { text } = await read(
      paragraph(run('One.') + '<w:r><w:br w:type="page"/></w:r>') +
        paragraph(run('Two.')) +
        paragraph(run('Three.'), '<w:pageBreakBefore/>') +
        paragraph(run('Four') + '<w:r><w:br w:type="page"/></w:r>' + run('and five.')),
      { styles },
    );
    expect(text).toBe(
      'One.\n\n::page-break\n\nTwo.\n\n::page-break\n\nThree.\n\nFour\n\n::page-break\n\nand five.',
    );
  });

  it('says when columns became one', async () => {
    const { losses } = await read(
      paragraph(run(long)) + `<w:sectPr>${size}<w:cols w:num="2"/></w:sectPr>`,
      { styles },
    );
    expect(losses).toEqual(['1 section was set in columns, which became one.']);
  });
});

describe('fields', () => {
  const heading = paragraph(
    `<w:bookmarkStart w:id="1" w:name="_Ref1"/>${run('The gauges')}<w:bookmarkEnd w:id="1"/>`,
    '<w:pStyle w:val="Heading1"/>',
  );

  it('turns contents and references into directives', async () => {
    const { text, losses } = await read(
      paragraph(field('TOC \\o "1-2" \\h', run('The gauges') + run('1'))) +
        heading +
        paragraph(
          run('See page ') +
            field('PAGEREF _Ref1 \\h', run('1')) +
            run(', or ') +
            `<w:hyperlink w:anchor="_Ref1">${run('there', '<w:u w:val="single"/>')}</w:hyperlink>` +
            run('. Word wrote ') +
            field('SEQ Figure', run('7')) +
            run('.'),
        ),
      { styles },
    );
    expect(text).toBe(
      '::toc{depth="2"}\n\n# The gauges\n\n' +
        'See page :ref[1]{to="the-gauges" show="page"}, or [there](#the-gauges). Word wrote 7.',
    );
    expect(losses).toEqual(['1 field was read as plain text, which no longer changes by itself.']);
  });

  it('puts the words of a source into its mark', async () => {
    const cite = (instruction: string): string =>
      `${mark('begin')}<w:r><w:instrText xml:space="preserve"> TA ${instruction} </w:instrText></w:r>${mark('end')}`;
    const { text, settings } = await read(
      paragraph(
        run('As ') +
          run('The Water Ledger') +
          cite('\\l "The Water Ledger" \\s "ledger" \\c 1') +
          run(' says.'),
      ) +
        paragraph(
          run('Later ') + cite('\\s "ledger"') + run('The Water Ledger') + run(' repeats it.'),
        ) +
        paragraph(run('Books'), '<w:pStyle w:val="TOAHeading"/>') +
        paragraph(field('TOA \\c "1" \\p', run('The Water Ledger') + run('1'))),
      { styles: styles + style('TOAHeading', 'toa heading', '<w:basedOn w:val="Normal"/>') },
    );
    expect(settings['squisq-citation-kinds']).toEqual({ books: 'Books' });
    expect(text).toBe(
      'As :cite[The Water Ledger]{#ledger kind="books"} says.\n\n' +
        'Later :cite[The Water Ledger]{#ledger} repeats it.\n\n' +
        '::citations{group="kind" passim="5"}',
    );
  });
});
