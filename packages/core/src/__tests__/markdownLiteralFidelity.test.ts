import { describe, expect, it } from 'vitest';
import { extractPlainText, parseMarkdown, stringifyMarkdown } from '../markdown/index.js';
import type { MarkdownDocument, MarkdownInlineNode } from '../markdown/types.js';
import { buildPreviewDoc } from '../doc/buildPreviewDoc.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import { expandDocBlocks } from '../doc/templates/index.js';

const prose = (children: MarkdownInlineNode[]): MarkdownDocument => ({
  type: 'document',
  children: [{ type: 'paragraph', children }],
});
const text = (value: string): MarkdownInlineNode => ({ type: 'text', value });

describe('literal Markdown serialization fidelity', () => {
  it('preserves dollars beside other escaped punctuation', () => {
    for (const value of ['The award $_ and $334.72.', '$[1]50,000 plus $132,607.68', '$$**$$$']) {
      const output = stringifyMarkdown(prose([text(value)]));
      expect(extractPlainText(parseMarkdown(output))).toBe(value);
    }
  });

  it('preserves directive-like text after emphasis and an OCR backslash before its boundary', () => {
    const doc = prose([
      { type: 'emphasis', children: [text('Miranda, ')] },
      text(':cferring to this.'),
      { type: 'emphasis', children: [text('County \\ ')] },
      text('next'),
    ]);
    expect(extractPlainText(parseMarkdown(stringifyMarkdown(doc)))).toBe(extractPlainText(doc));
  });

  it('does not backtrack across a long malformed OCR/template span', () => {
    const value = "department{[']s officials " + '"quoted testimony" '.repeat(1000);
    expect(extractPlainText(parseMarkdown(stringifyMarkdown(prose([text(value)]))))).toBe(value);
    const heading: MarkdownDocument = {
      type: 'document',
      children: [{ type: 'heading', depth: 1, children: [text('Title {label=' + value)] }],
    };
    expect(stringifyMarkdown(heading)).toContain('quoted testimony');
  });

  it('keeps actual math, directives, annotations and code functional', () => {
    const source =
      '# Title {[hero label="a: b, c"]}\n\n$E=mc^2$ and :note[hello] and `$literal :name\\\\{[bad]`.\n';
    const once = stringifyMarkdown(parseMarkdown(source));
    expect(stringifyMarkdown(parseMarkdown(once))).toBe(once);
    expect(once).toContain('$E=mc^2$');
    expect(once).toContain(':note[hello]');
    expect(once).toContain('{[hero label="a: b, c"]}');
  });
});

describe('uppercase HTTP URL serialization fidelity', () => {
  it.each(['HTTP', 'HTTPS', 'HtTP', 'HtTPS'])(
    'preserves %s URLs in prose and emphasis',
    (protocol) => {
      const url = `${protocol}://WWW.EXAMPLE.ORG/SYSTEM/FILES/DOCUMENT.PDF`;
      for (const mark of [null, 'emphasis', 'strong'] as const) {
        const leaf: MarkdownInlineNode = { type: 'text', value: url };
        const doc = prose([mark ? { type: mark, children: [leaf] } : leaf]);
        for (const options of [undefined, { math: false, directive: false }, { gfm: false }]) {
          const output = stringifyMarkdown(doc, options);
          expect(extractPlainText(parseMarkdown(output, options))).toBe(url);
        }
      }
    },
  );

  it('preserves explicit destinations and code without escaping their uppercase scheme', () => {
    const url = 'HTTPS://WWW.EXAMPLE.ORG/PATH/DOCUMENT.PDF';
    const doc = prose([
      { type: 'link', url, children: [{ type: 'text', value: 'Source' }] },
      { type: 'text', value: ' ' },
      { type: 'inlineCode', value: url },
    ]);
    const output = stringifyMarkdown(doc);
    expect(output).toContain(`(${url})`);
    expect(output).toContain('`' + url + '`');
    expect(extractPlainText(parseMarkdown(output))).toBe(extractPlainText(doc));
  });
});

describe('a colon followed by a word is text', () => {
  const PROSE = 'Run npm run build:core first, then open localhost:port and see key:value pairs.';

  it('keeps the word in titles, slides, narration and the source', () => {
    const source = `# AWS re:Invent recap\n\n${PROSE}\n`;
    const parsed = parseMarkdown(source);
    expect(extractPlainText(parsed.children[0])).toBe('AWS re:Invent recap');
    expect(extractPlainText(parsed.children[1])).toBe(PROSE);

    const doc = markdownToDoc(parsed);
    expect(doc.blocks[0].title).toBe('AWS re:Invent recap');
    const slides = JSON.stringify(expandDocBlocks(buildPreviewDoc(doc).blocks));
    expect(slides).toContain('build:core');
    expect(slides).toContain('localhost:port');

    expect(stringifyMarkdown(parsed)).toBe(source);
  });

  it.each([
    'See spec:my_long_test and a::b, 10:30 and :smile: today.\n',
    'Send {"active":true} or {user:name} now.\n',
    '**Note**:see *it*:then\n',
    '![AWS re:Invent logo](x.png)\n',
    '[re:Invent](https://example.com/a:b)\n',
    ':::note[npm run build:core]\nWords.\n:::\n',
    '- [ ] fix re:Invent\n',
    '| Script       | Use |\n| ------------ | --- |\n| npm:my_build | a   |\n',
  ])('is saved unchanged: %s', (source) => {
    const parsed = parseMarkdown(source);
    expect(JSON.stringify(parsed)).not.toContain('textDirective');
    expect(stringifyMarkdown(parsed)).toBe(source);
  });

  it('is saved unchanged anywhere in a long paragraph', () => {
    for (let words = 90; words < 130; words++) {
      const source = `${'word '.repeat(words)}see re:Invention_of_the_year${' word'.repeat(200)}\n`;
      expect(stringifyMarkdown(parseMarkdown(source))).toBe(source);
    }
  });

  it('counts an empty label or attribute list as no directive', () => {
    const source = 'Takes names:string[] and opts:map{}.\n';
    const parsed = parseMarkdown(source);
    expect(extractPlainText(parsed)).toBe('Takes names:string[] and opts:map{}.');
    const saved = stringifyMarkdown(parsed);
    expect(extractPlainText(parseMarkdown(saved))).toBe('Takes names:string[] and opts:map{}.');
  });

  it('still reads and writes directives that have a label or attributes', () => {
    const source = 'A :note[hello] and :icon{name="star"}.\n';
    const parsed = parseMarkdown(source);
    expect(JSON.stringify(parsed).match(/textDirective/g)).toHaveLength(2);
    expect(stringifyMarkdown(parsed)).toBe(source);
  });

  it.each([
    [text('x {foo:bar} y')],
    [text('Route /v1/{tenant:string}/x here')],
    [text('literal :note[hello] and :icon{name=star}')],
    [
      text('see foo:bar'),
      { type: 'link', url: 'https://example.com', children: [text('docs')] } as MarkdownInlineNode,
    ],
    [text(`${'word '.repeat(300)}see:name{x=1} ${'word '.repeat(300)}`.trim())],
  ])('text a directive could be read into survives a save (%#)', (...children) => {
    const doc = prose(children);
    const again = parseMarkdown(stringifyMarkdown(doc));
    expect(JSON.stringify(again)).not.toContain('textDirective');
    expect(extractPlainText(again)).toBe(extractPlainText(doc));
  });
});

describe('a rule at the start of a document', () => {
  it('is not written as a frontmatter fence', () => {
    const source = '***\n\nText\n\n***\n\nMore\n';
    const once = stringifyMarkdown(parseMarkdown(source));
    expect(parseMarkdown(once).children.map((node) => node.type)).toEqual([
      'thematicBreak',
      'paragraph',
      'thematicBreak',
      'paragraph',
    ]);
    expect(stringifyMarkdown(parseMarkdown('***\n\nText\n'))).toBe('---\n\nText\n');
  });
});
