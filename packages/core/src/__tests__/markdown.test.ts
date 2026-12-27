import { describe, it, expect } from 'vitest';
import {
  parseMarkdown,
  stringifyMarkdown,
  parseHtmlToNodes,
  stringifyHtmlNodes,
  getChildren,
  walkMarkdownTree,
  findNodesByType,
  extractPlainText,
  isHtmlLineBreak,
  countNodes,
  createDocument,
  parseFrontmatter,
  setFrontmatterValues,
  splitFrontmatterBlock,
  renameFrontmatterKeys,
  readFrontmatterScalar,
  formatFrontmatterYaml,
  plainTextFromInlineHtml,
  inferDocumentTitle,
} from '../markdown/index';
import { markdownToDoc } from '../doc/markdownToDoc';
import { buildNarrationScript } from '../narration/script';
import { softBreaksAsSpaces } from '../markdown/utils';
import { strip } from './accessoryBlockFixtures';
import type {
  MarkdownDocument,
  MarkdownHeading,
  MarkdownInlineCode,
  MarkdownParagraph,
  MarkdownList,
  MarkdownListItem,
  MarkdownCodeBlock,
  MarkdownTable,
  MarkdownBlockquote,
  MarkdownLink,
  MarkdownImage,
  MarkdownHtmlBlock,
  MarkdownMathBlock,
  MarkdownInlineMath,
  MarkdownStrikethrough,
  MarkdownFootnoteDefinition,
  MarkdownFootnoteReference,
  MarkdownLinkDefinition,
  MarkdownLinkReference,
  MarkdownImageReference,
  MarkdownText,
  MarkdownMention,
} from '../markdown/index';

function parse(md: string) {
  return strip(parseMarkdown(md)) as MarkdownDocument;
}

describe('parseMarkdown / stringifyMarkdown', () => {
  describe('CommonMark basics', () => {
    it('parses headings', () => {
      const doc = parse('# H1\n\n## H2\n\n### H3');
      expect(doc.children).toHaveLength(3);

      const h1 = doc.children[0] as MarkdownHeading;
      expect(h1.type).toBe('heading');
      expect(h1.depth).toBe(1);
      expect(h1.children[0]).toEqual({ type: 'text', value: 'H1' });

      const h2 = doc.children[1] as MarkdownHeading;
      expect(h2.depth).toBe(2);

      const h3 = doc.children[2] as MarkdownHeading;
      expect(h3.depth).toBe(3);
    });

    it('parses paragraphs with inline formatting', () => {
      const doc = parse('Hello **bold** and *italic* text');
      const p = doc.children[0] as MarkdownParagraph;
      expect(p.type).toBe('paragraph');
      expect(p.children).toHaveLength(5);
      expect(p.children[0]).toEqual({ type: 'text', value: 'Hello ' });
      expect(p.children[1]).toEqual({
        type: 'strong',
        children: [{ type: 'text', value: 'bold' }],
      });
      expect(p.children[2]).toEqual({ type: 'text', value: ' and ' });
      expect(p.children[3]).toEqual({
        type: 'emphasis',
        children: [{ type: 'text', value: 'italic' }],
      });
      expect(p.children[4]).toEqual({ type: 'text', value: ' text' });
    });

    it('parses unordered lists', () => {
      const doc = parse('- Item 1\n- Item 2\n- Item 3');
      const list = doc.children[0] as MarkdownList;
      expect(list.type).toBe('list');
      expect(list.ordered).toBe(false);
      expect(list.children).toHaveLength(3);

      const item = list.children[0] as MarkdownListItem;
      expect(item.type).toBe('listItem');
      const itemP = item.children[0] as MarkdownParagraph;
      expect(itemP.children[0]).toEqual({ type: 'text', value: 'Item 1' });
    });

    it('parses ordered lists', () => {
      const doc = parse('1. First\n2. Second\n3. Third');
      const list = doc.children[0] as MarkdownList;
      expect(list.ordered).toBe(true);
      expect(list.start).toBe(1);
      expect(list.children).toHaveLength(3);
    });

    it('parses code blocks', () => {
      const doc = parse('```typescript\nconst x = 1;\n```');
      const code = doc.children[0] as MarkdownCodeBlock;
      expect(code.type).toBe('code');
      expect(code.lang).toBe('typescript');
      expect(code.value).toBe('const x = 1;');
    });

    it('parses blockquotes', () => {
      const doc = parse('> This is a quote\n>\n> With two paragraphs');
      const bq = doc.children[0] as MarkdownBlockquote;
      expect(bq.type).toBe('blockquote');
      expect(bq.children).toHaveLength(2);
    });

    it('parses inline code', () => {
      const doc = parse('Use `console.log()` for debugging');
      const p = doc.children[0] as MarkdownParagraph;
      expect(p.children[1]).toEqual({ type: 'inlineCode', value: 'console.log()' });
    });

    it('parses links', () => {
      const doc = parse('[Click here](https://example.com "Title")');
      const p = doc.children[0] as MarkdownParagraph;
      const link = p.children[0] as MarkdownLink;
      expect(link.type).toBe('link');
      expect(link.url).toBe('https://example.com');
      expect(link.title).toBe('Title');
      expect(link.children[0]).toEqual({ type: 'text', value: 'Click here' });
    });

    it('parses mentions from @[Name](scheme:id)', () => {
      const doc = parse('Hey @[Leo](person:leo), take a look.');
      const p = doc.children[0] as MarkdownParagraph;
      const text0 = p.children[0] as MarkdownText;
      expect(text0).toEqual({ type: 'text', value: 'Hey ' });
      const mention = p.children[1] as MarkdownMention;
      expect(mention).toEqual({
        type: 'mention',
        targetKind: 'person',
        targetId: 'leo',
        displayName: 'Leo',
      });
      const text2 = p.children[2] as MarkdownText;
      expect(text2.value).toBe(', take a look.');
    });

    it.each([
      ['Follow @[Example](https://example.com) now\n', 'https://example.com'],
      ['See @https://example.com today\n', 'https://example.com'],
      ['Contact @bob@example.social today\n', 'mailto:bob@example.social'],
      ['Call @[Desk](tel:+15550100)\n', 'tel:+15550100'],
    ])('keeps a web, mail or phone link after an @ as a link: %s', (source, url) => {
      const first = parseMarkdown(source);
      const again = parseMarkdown(stringifyMarkdown(first));
      for (const doc of [first, again]) {
        const { children } = doc.children[0] as MarkdownParagraph;
        expect(children[0]).toMatchObject({ type: 'text', value: expect.stringMatching(/@$/) });
        expect(children[1]).toMatchObject({ type: 'link', url });
      }
      expect(stringifyMarkdown(again)).toBe(stringifyMarkdown(first));
    });

    it('round-trips a mention back to markdown', () => {
      // remark-stringify escapes `:` in link URLs that follow an `@` (to
      // disambiguate from autolink syntax). The escape is idempotent —
      // re-parsing `\:` produces the unescaped url, so the round-trip
      // preserves the mention semantically even if the raw text changes
      // on the first pass.
      const input = 'Hey @[Leo](person:leo), ping @[Tess](person:tess) too.\n';
      const once = stringifyMarkdown(parseMarkdown(input));
      const twice = stringifyMarkdown(parseMarkdown(once));
      expect(twice).toBe(once);
      // Semantics are preserved: re-parsing yields mentions.
      const doc = parseMarkdown(once) as MarkdownDocument;
      const p = doc.children[0] as MarkdownParagraph;
      const m1 = p.children.find((c) => c.type === 'mention') as MarkdownMention;
      expect(m1.targetKind).toBe('person');
      expect(m1.targetId).toBe('leo');
      expect(m1.displayName).toBe('Leo');
    });

    it('does not collapse @ + link when the url has no scheme', () => {
      const doc = parse('Cost @[100]($100)');
      const p = doc.children[0] as MarkdownParagraph;
      // "$100" doesn't match scheme:id because $ isn't a scheme character
      // → stays as text("Cost @") + link
      expect((p.children[1] as MarkdownLink).type).toBe('link');
    });

    it('parses images', () => {
      const doc = parse('![Alt text](image.png "Image title")');
      const p = doc.children[0] as MarkdownParagraph;
      const img = p.children[0] as MarkdownImage;
      expect(img.type).toBe('image');
      expect(img.url).toBe('image.png');
      expect(img.alt).toBe('Alt text');
      expect(img.title).toBe('Image title');
    });

    it('parses thematic breaks', () => {
      const doc = parse('Before\n\n---\n\nAfter');
      expect(doc.children).toHaveLength(3);
      expect(doc.children[1].type).toBe('thematicBreak');
    });

    it('parses hard line breaks', () => {
      const doc = parse('Line one  \nLine two');
      const p = doc.children[0] as MarkdownParagraph;
      expect(p.children).toHaveLength(3);
      expect(p.children[1].type).toBe('break');
    });
  });

  describe('GFM extensions', () => {
    it('parses tables', () => {
      const md = '| Name | Age |\n| --- | --- |\n| Alice | 30 |\n| Bob | 25 |';
      const doc = parse(md);
      const table = doc.children[0] as MarkdownTable;
      expect(table.type).toBe('table');
      expect(table.children).toHaveLength(3); // header + 2 data rows

      const headerRow = table.children[0];
      expect(headerRow.children[0].isHeader).toBe(true);
      expect(headerRow.children[0].children[0]).toEqual({ type: 'text', value: 'Name' });

      const dataRow = table.children[1];
      expect(dataRow.children[0].isHeader).toBeUndefined();
    });

    it('parses strikethrough', () => {
      const doc = parse('This is ~~deleted~~ text');
      const p = doc.children[0] as MarkdownParagraph;
      const del = p.children[1] as MarkdownStrikethrough;
      expect(del.type).toBe('delete');
      expect(del.children[0]).toEqual({ type: 'text', value: 'deleted' });
    });

    it('parses task lists', () => {
      const doc = parse('- [x] Done\n- [ ] Todo\n- Regular');
      const list = doc.children[0] as MarkdownList;
      expect(list.children[0].checked).toBe(true);
      expect(list.children[1].checked).toBe(false);
      // Regular item has no checked property
      expect(list.children[2].checked).toBeUndefined();
    });

    it('parses footnotes', () => {
      const md = 'Text with a footnote[^1].\n\n[^1]: This is the footnote content.';
      const doc = parse(md);

      const p = doc.children[0] as MarkdownParagraph;
      const ref = p.children.find(
        (c) => c.type === 'footnoteReference',
      ) as MarkdownFootnoteReference;
      expect(ref).toBeDefined();
      expect(ref.identifier).toBe('1');

      const fnDef = doc.children.find(
        (c) => c.type === 'footnoteDefinition',
      ) as MarkdownFootnoteDefinition;
      expect(fnDef).toBeDefined();
      expect(fnDef.identifier).toBe('1');
    });
  });

  describe('Math extensions', () => {
    it('parses inline math', () => {
      const doc = parse('The equation $E = mc^2$ is famous');
      const p = doc.children[0] as MarkdownParagraph;
      const math = p.children.find((c) => c.type === 'inlineMath') as MarkdownInlineMath;
      expect(math).toBeDefined();
      expect(math.value).toBe('E = mc^2');
    });

    it('parses display math blocks', () => {
      const doc = parse('$$\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n$$');
      const math = doc.children[0] as MarkdownMathBlock;
      expect(math.type).toBe('math');
      expect(math.value).toContain('\\frac{-b');
    });

    // Pandoc's flanking rules: prices must stay prose. Without them a quote
    // exported with "$45 … $350" lost both dollar signs in every format.
    describe('dollar amounts in prose', () => {
      function inlineMath(md: string): string[] {
        return findNodesByType<MarkdownInlineMath>(parse(md), 'inlineMath').map((n) => n.value);
      }

      it('keeps several prices in one paragraph as text', () => {
        const md =
          'Weekly lawn care is $45 per visit and the cleanup is $350, so your first month is $530 total.';
        const doc = parse(md);
        expect(findNodesByType(doc, 'inlineMath')).toEqual([]);
        expect(extractPlainText(doc)).toBe(md);
      });

      it('keeps a price range as text when the closer is followed by a digit', () => {
        expect(inlineMath('Most jobs run $5-$10 per square foot.')).toEqual([]);
        expect(inlineMath('Budgets of $20,000 and $30,000 are both fine.')).toEqual([]);
      });

      it('requires a non-space character after the opening dollar', () => {
        expect(inlineMath('Spaced $ x $ is not math.')).toEqual([]);
      });

      it('requires a non-space character before the closing dollar', () => {
        expect(inlineMath('Tip $x and $y both.')).toEqual([]);
      });

      it('still parses real math next to a price', () => {
        expect(inlineMath('It costs $5 and $x$ is unknown.')).toEqual(['x']);
        expect(inlineMath('Area $x^2$ for $5 a foot.')).toEqual(['x^2']);
      });

      it('leaves double-dollar inline math alone', () => {
        expect(inlineMath('Sum $$\\sum_i a_i$$ here.')).toEqual(['\\sum_i a_i']);
      });

      it('keeps emphasis between two prices', () => {
        const doc = parse('Mowing is **$45** per visit, cleanup **$350** once.');
        expect(findNodesByType(doc, 'inlineMath')).toEqual([]);
        expect(findNodesByType(doc, 'strong').map((n) => extractPlainText(n))).toEqual([
          '$45',
          '$350',
        ]);
      });

      it('keeps prices as text across a stringify round trip', () => {
        const md = 'Lawn care is $45 per visit and cleanup is $350.';
        const reparsed = parseMarkdown(stringifyMarkdown(parseMarkdown(md)));
        expect(findNodesByType(reparsed, 'inlineMath')).toEqual([]);
        expect(extractPlainText(reparsed)).toBe(md);
      });

      it('applies the same rules when parse options build a custom processor', () => {
        const doc = parseMarkdown('Lawn care is $45 per visit and cleanup is $350.', {
          directive: false,
        });
        expect(findNodesByType(doc, 'inlineMath')).toEqual([]);
      });
    });
  });

  describe('Reference links', () => {
    it('parses link reference definitions', () => {
      const md = '[example]: https://example.com "Example"\n\nSee [example].';
      const doc = parse(md);

      const def = doc.children.find((c) => c.type === 'definition') as MarkdownLinkDefinition;
      expect(def).toBeDefined();
      expect(def.identifier).toBe('example');
      expect(def.url).toBe('https://example.com');
      expect(def.title).toBe('Example');
    });

    it('parses link references', () => {
      const md = '[Click here][ref]\n\n[ref]: https://example.com';
      const doc = parse(md);
      const p = doc.children[0] as MarkdownParagraph;
      const ref = p.children[0] as MarkdownLinkReference;
      expect(ref.type).toBe('linkReference');
      expect(ref.identifier).toBe('ref');
      expect(ref.referenceType).toBe('full');
    });

    it('parses image references', () => {
      const md = '![Alt text][img]\n\n[img]: image.png';
      const doc = parse(md);
      const p = doc.children[0] as MarkdownParagraph;
      const ref = p.children[0] as MarkdownImageReference;
      expect(ref.type).toBe('imageReference');
      expect(ref.identifier).toBe('img');
    });
  });

  describe('HTML handling', () => {
    it('parses block-level HTML', () => {
      const doc = parse('<div class="container">\n  <p>Hello</p>\n</div>');
      const html = doc.children[0] as MarkdownHtmlBlock;
      expect(html.type).toBe('htmlBlock');
      expect(html.rawHtml).toContain('<div');
      expect(html.htmlChildren.length).toBeGreaterThan(0);
    });

    it('parses inline HTML', () => {
      const doc = parse('Text with <em>emphasis</em> inline');
      const p = doc.children[0] as MarkdownParagraph;
      const htmlNodes = p.children.filter((c) => c.type === 'htmlInline');
      expect(htmlNodes).toHaveLength(2);
    });

    it('preserves rawHtml for round-tripping', () => {
      const input = '<div class="test">content</div>';
      const doc = parse(input);
      const html = doc.children[0] as MarkdownHtmlBlock;
      expect(html.rawHtml).toBe(input);
    });
  });

  describe('Nested structures', () => {
    it('handles blockquote containing list', () => {
      const md = '> - Item 1\n> - Item 2';
      const doc = parse(md);
      const bq = doc.children[0] as MarkdownBlockquote;
      expect(bq.type).toBe('blockquote');
      const list = bq.children[0] as MarkdownList;
      expect(list.type).toBe('list');
      expect(list.children).toHaveLength(2);
    });

    it('handles nested lists', () => {
      const md = '- Outer\n  - Inner 1\n  - Inner 2';
      const doc = parse(md);
      const outerList = doc.children[0] as MarkdownList;
      const firstItem = outerList.children[0];
      // First item should have a paragraph and a nested list
      expect(firstItem.children.length).toBeGreaterThanOrEqual(2);
      const nestedList = firstItem.children.find((c) => c.type === 'list') as MarkdownList;
      expect(nestedList).toBeDefined();
      expect(nestedList.children).toHaveLength(2);
    });

    it('handles emphasis inside links', () => {
      const md = '[**Bold link**](https://example.com)';
      const doc = parse(md);
      const p = doc.children[0] as MarkdownParagraph;
      const link = p.children[0] as MarkdownLink;
      expect(link.type).toBe('link');
      expect(link.children[0].type).toBe('strong');
    });
  });

  describe('Round-trip (parse → stringify → parse)', () => {
    function roundTrip(md: string): void {
      const doc1 = parseMarkdown(md);
      const output = stringifyMarkdown(doc1);
      const doc2 = parseMarkdown(output);

      // Strip positions before comparing (positions will differ between parse runs)
      expect(strip(doc2)).toEqual(strip(doc1));
    }

    it('round-trips headings', () => {
      roundTrip('# Heading 1\n\n## Heading 2\n\n### Heading 3\n');
    });

    it('round-trips paragraphs with inline formatting', () => {
      roundTrip('Hello **bold** and *italic* text\n');
    });

    it('round-trips unordered lists', () => {
      roundTrip('- Item 1\n- Item 2\n- Item 3\n');
    });

    it('round-trips ordered lists', () => {
      roundTrip('1. First\n2. Second\n3. Third\n');
    });

    it('round-trips code blocks', () => {
      roundTrip('```js\nconst x = 1;\n```\n');
    });

    it('round-trips blockquotes', () => {
      roundTrip('> A quote\n>\n> Second paragraph\n');
    });

    it('round-trips links and images', () => {
      roundTrip('[Link](https://example.com)\n');
      roundTrip('![Alt](image.png)\n');
    });

    it('round-trips thematic breaks', () => {
      roundTrip('---\n');
    });

    it('round-trips tables', () => {
      roundTrip('| A | B |\n| - | - |\n| 1 | 2 |\n');
    });

    it('round-trips task lists', () => {
      roundTrip('- [x] Done\n- [ ] Todo\n');
    });

    it('round-trips inline math', () => {
      roundTrip('The formula $E = mc^2$ is famous.\n');
    });

    it('round-trips display math', () => {
      roundTrip('$$\nx^2 + y^2 = z^2\n$$\n');
    });

    it('round-trips strikethrough', () => {
      roundTrip('This is ~~deleted~~ text.\n');
    });
  });

  describe('Edge cases', () => {
    it('handles empty document', () => {
      const doc = parse('');
      expect(doc.type).toBe('document');
      expect(doc.children).toHaveLength(0);
    });

    it('handles deeply nested blockquotes', () => {
      const doc = parse('> > > Deep');
      expect(doc.children[0].type).toBe('blockquote');
      const bq1 = doc.children[0] as MarkdownBlockquote;
      const bq2 = bq1.children[0] as MarkdownBlockquote;
      const bq3 = bq2.children[0] as MarkdownBlockquote;
      expect(bq3.type).toBe('blockquote');
    });

    it('preserves source positions when parsing', () => {
      const doc = parseMarkdown('# Hello\n\nWorld');
      expect(doc.position).toBeDefined();
      expect(doc.children[0].position).toBeDefined();
      expect(doc.children[0].position!.start.line).toBe(1);
      expect(doc.children[1].position!.start.line).toBe(3);
    });

    it('handles parseHtml: false option', () => {
      const doc = parseMarkdown('<div>content</div>', { parseHtml: false });
      const html = doc.children[0] as MarkdownHtmlBlock;
      expect(html.rawHtml).toBe('<div>content</div>');
      expect(html.htmlChildren).toEqual([]);
    });
  });
});

describe('HTML sub-DOM (parseHtmlToNodes / stringifyHtmlNodes)', () => {
  it('parses a simple element', () => {
    const nodes = parseHtmlToNodes('<b>bold</b>');
    expect(nodes).toHaveLength(1);
    expect(nodes[0].type).toBe('htmlElement');
    const el = nodes[0] as import('../markdown/types').HtmlElement;
    expect(el.tagName).toBe('b');
    expect(el.children).toHaveLength(1);
    expect(el.children[0]).toEqual({ type: 'htmlText', value: 'bold' });
  });

  it('parses attributes', () => {
    const nodes = parseHtmlToNodes('<div class="foo" id="bar">content</div>');
    const el = nodes[0] as import('../markdown/types').HtmlElement;
    expect(el.attributes.class).toBe('foo');
    expect(el.attributes.id).toBe('bar');
  });

  it('handles self-closing elements', () => {
    const nodes = parseHtmlToNodes('<br>');
    const el = nodes[0] as import('../markdown/types').HtmlElement;
    expect(el.tagName).toBe('br');
    expect(el.selfClosing).toBe(true);
  });

  it('handles nested elements', () => {
    const nodes = parseHtmlToNodes('<div><span>inner</span></div>');
    const outer = nodes[0] as import('../markdown/types').HtmlElement;
    expect(outer.tagName).toBe('div');
    const inner = outer.children[0] as import('../markdown/types').HtmlElement;
    expect(inner.tagName).toBe('span');
    expect(inner.children[0]).toEqual({ type: 'htmlText', value: 'inner' });
  });

  it('handles empty input', () => {
    expect(parseHtmlToNodes('')).toEqual([]);
    expect(parseHtmlToNodes('   ')).toEqual([]);
  });

  it('stringifies nodes back to HTML', () => {
    const nodes = parseHtmlToNodes('<b>bold</b>');
    const html = stringifyHtmlNodes(nodes);
    expect(html).toBe('<b>bold</b>');
  });

  it.each([
    '<div aria-labelledby="a" aria-describedby="b" aria-haspopup="true" aria-valuenow="3">x</div>',
    '<div data-1="x" data-1x="y" data-foo-bar="z">x</div>',
    '<svg viewBox="0 0 9 9"><path stroke-width="2" stroke-linecap="round" xlink:href="#a"></path></svg>',
    '<svg><foreignObject><p tabindex="0">x</p></foreignObject></svg>',
    '<label for="a" class="b c">x</label><meta http-equiv="refresh" content="1">',
    '<area coords="0,0,9,9"><input accept="image/*,.pdf">',
  ])('writes attribute names back as they were written: %s', (html) => {
    expect(stringifyHtmlNodes(parseHtmlToNodes(html))).toBe(html);
  });

  it('names the attributes of a tag the parser reopens, which has no source of its own', () => {
    const html = '<p><b aria-labelledby="a" data-1="x">x</p><p>y</p>';
    const bold = '<b aria-labelledby="a" data-1="x">';
    expect(stringifyHtmlNodes(parseHtmlToNodes(html))).toBe(
      `<p>${bold}x</b></p><p>${bold}y</b></p>`,
    );
  });

  it('reads attribute names after characters of any width and line ending', () => {
    const [, element] = parseHtmlToNodes(
      '\u{1F600}<b\r\n  aria-labelledby="a"\r\n  STROKE-width=2>x</b>',
    );
    expect(element).toMatchObject({ attributes: { 'aria-labelledby': 'a', 'stroke-width': '2' } });
  });

  it('reads an element with an attribute called constructor', () => {
    const html = '<p constructor="1" aria-labelledby="a">x</p>';
    expect(parseHtmlToNodes(html)).toMatchObject([
      { type: 'htmlElement', tagName: 'p', attributes: { 'aria-labelledby': 'a' } },
    ]);
  });

  it('stringifies void elements', () => {
    const nodes = parseHtmlToNodes('<br>');
    const html = stringifyHtmlNodes(nodes);
    expect(html).toBe('<br>');
  });
});

describe('Tree utilities', () => {
  const doc: MarkdownDocument = {
    type: 'document',
    children: [
      {
        type: 'heading',
        depth: 1,
        children: [{ type: 'text', value: 'Title' }],
      },
      {
        type: 'paragraph',
        children: [
          { type: 'text', value: 'Hello ' },
          {
            type: 'link',
            url: 'https://example.com',
            children: [{ type: 'text', value: 'world' }],
          },
        ],
      },
    ],
  };

  it('getChildren returns children for parent nodes', () => {
    expect(getChildren(doc)).toEqual(doc.children);
  });

  it('getChildren returns empty array for leaf nodes', () => {
    expect(getChildren({ type: 'text', value: 'hi' })).toEqual([]);
  });

  it('walkMarkdownTree visits all nodes', () => {
    const types: string[] = [];
    walkMarkdownTree(doc, (node) => {
      types.push(node.type);
    });
    expect(types).toEqual(['document', 'heading', 'text', 'paragraph', 'text', 'link', 'text']);
  });

  it('walkMarkdownTree supports pruning', () => {
    const types: string[] = [];
    walkMarkdownTree(doc, (node) => {
      types.push(node.type);
      if (node.type === 'paragraph') return true; // skip children
    });
    expect(types).toEqual(['document', 'heading', 'text', 'paragraph']);
  });

  it('findNodesByType finds matching nodes', () => {
    const headings = findNodesByType<MarkdownHeading>(doc, 'heading');
    expect(headings).toHaveLength(1);
    expect(headings[0].depth).toBe(1);

    const texts = findNodesByType(doc, 'text');
    expect(texts).toHaveLength(3);
  });

  it('extractPlainText extracts all text', () => {
    expect(extractPlainText(doc)).toBe('TitleHello world');
  });

  it('extractPlainText preserves list item boundaries', () => {
    const list: MarkdownList = {
      type: 'list',
      ordered: false,
      children: [
        {
          type: 'listItem',
          children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Apple' }] }],
        },
        {
          type: 'listItem',
          children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Banana' }] }],
        },
        {
          type: 'listItem',
          children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Cherry' }] }],
        },
      ],
    };
    expect(extractPlainText(list)).toBe('Apple\nBanana\nCherry');
  });

  // A wrapped source line is one sentence: a PPTX slide split it into two
  // lines at every soft break.
  it('softBreaksAsSpaces joins a wrapped line and leaves single lines alone', () => {
    expect(softBreaksAsSpaces('where the oldest\n  known wild trees grow.')).toBe(
      'where the oldest known wild trees grow.',
    );
    expect(softBreaksAsSpaces('one line')).toBe('one line');
  });

  it('countNodes counts all nodes', () => {
    expect(countNodes(doc)).toBe(7); // document + heading + text + paragraph + text + link + text
  });

  it('createDocument creates a minimal document', () => {
    const d = createDocument({ type: 'paragraph', children: [{ type: 'text', value: 'Hello' }] });
    expect(d.type).toBe('document');
    expect(d.children).toHaveLength(1);
  });
});

describe('AST stability', () => {
  it('parse(stringify(parse(input))) === parse(input)', () => {
    const input = `# Hello World

This is a **bold** and *italic* paragraph with \`code\`.

- Item 1
- Item 2
  - Nested

> A blockquote

\`\`\`js
const x = 1;
\`\`\`

| A | B |
| - | - |
| 1 | 2 |

---

[Link](https://example.com)

![Image](image.png)
`;

    const doc1 = parseMarkdown(input);
    const output = stringifyMarkdown(doc1);
    const doc2 = parseMarkdown(output);

    expect(strip(doc2)).toEqual(strip(doc1));
  });
});

describe('heading template annotation', () => {
  it('parses {[templateName]} from heading text', () => {
    const doc = parseMarkdown('### Report Data {[chart]}');
    const heading = doc.children[0] as MarkdownHeading;

    expect(heading.type).toBe('heading');
    expect(heading.depth).toBe(3);
    expect(heading.templateAnnotation).toEqual({ template: 'chart' });
    // The annotation text should be stripped from children
    expect(heading.children).toHaveLength(1);
    expect(heading.children[0].type).toBe('text');
    expect((heading.children[0] as MarkdownText).value).toBe('Report Data');
  });

  it('parses template name with key=value params', () => {
    const doc = parseMarkdown('## Data {[statHighlight colorScheme=blue size=large]}');
    const heading = doc.children[0] as MarkdownHeading;

    expect(heading.templateAnnotation).toEqual({
      template: 'statHighlight',
      params: { colorScheme: 'blue', size: 'large' },
    });
    expect((heading.children[0] as MarkdownText).value).toBe('Data');
  });

  it('returns no annotation for plain headings', () => {
    const doc = parseMarkdown('# Just a title');
    const heading = doc.children[0] as MarkdownHeading;

    expect(heading.templateAnnotation).toBeUndefined();
    expect((heading.children[0] as MarkdownText).value).toBe('Just a title');
  });

  it('does not match incomplete bracket syntax', () => {
    const doc = parseMarkdown('## Title {chart}');
    const heading = doc.children[0] as MarkdownHeading;

    // Regular curly braces should not trigger annotation parsing
    expect(heading.templateAnnotation).toBeUndefined();
  });

  it('does not match {[...]} in the middle of heading text', () => {
    // The annotation must be trailing
    const doc = parseMarkdown('## The {[chart]} section');
    const heading = doc.children[0] as MarkdownHeading;

    // remark may split this into multiple text nodes or keep as one;
    // either way, no trailing annotation should be extracted
    expect(heading.templateAnnotation).toBeUndefined();
  });

  it('round-trips annotation through parse → stringify → parse', () => {
    const input = '### My Section {[factCard colorScheme=warm]}';
    const doc1 = parseMarkdown(input);
    const output = stringifyMarkdown(doc1);
    const doc2 = parseMarkdown(output);

    const h1 = doc1.children[0] as MarkdownHeading;
    const h2 = doc2.children[0] as MarkdownHeading;

    expect(h2.templateAnnotation).toEqual(h1.templateAnnotation);
    expect(strip(h2.children)).toEqual(strip(h1.children));
  });

  it('handles heading with only annotation (no display text)', () => {
    const doc = parseMarkdown('## {[chart]}');
    const heading = doc.children[0] as MarkdownHeading;

    expect(heading.templateAnnotation).toEqual({ template: 'chart' });
    // Children should be empty after stripping the annotation
    expect(heading.children).toHaveLength(0);
  });

  it('handles heading with bold text before annotation', () => {
    const doc = parseMarkdown('## **Bold Title** {[quoteBlock]}');
    const heading = doc.children[0] as MarkdownHeading;

    expect(heading.templateAnnotation).toEqual({ template: 'quoteBlock' });
    // The bold node should remain, trailing text stripped
    expect(heading.children.map((c) => c.type)).toEqual(['strong']);
  });
});

describe('parseFrontmatter', () => {
  it('parses simple key-value pairs', () => {
    const result = parseFrontmatter('title: My Doc\nauthor: Jane');
    expect(result).toEqual({ title: 'My Doc', author: 'Jane' });
  });

  it('parses booleans and numbers', () => {
    const result = parseFrontmatter('draft: true\ncount: 42\nratio: 3.14');
    expect(result).toEqual({ draft: true, count: 42, ratio: 3.14 });
  });

  it('strips surrounding quotes', () => {
    const result = parseFrontmatter('title: "Hello World"\nname: \'Jane\'');
    expect(result).toEqual({ title: 'Hello World', name: 'Jane' });
  });

  it('keeps quoted booleans and numbers as strings and decodes escapes', () => {
    const result = parseFrontmatter(String.raw`boolean: "true"
number: "1e3"
path: "C:\\temp\\\"quoted\""
single: 'it''s'`);
    expect(result).toEqual({
      boolean: 'true',
      number: '1e3',
      path: 'C:\\temp\\"quoted"',
      single: "it's",
    });
  });

  it('skips comment lines and blank lines', () => {
    const result = parseFrontmatter('# comment\n\ntitle: Test');
    expect(result).toEqual({ title: 'Test' });
  });

  it('returns null for empty input', () => {
    expect(parseFrontmatter('')).toBeNull();
    expect(parseFrontmatter('  \n  ')).toBeNull();
  });

  it('parses a `|-` literal block scalar, dedenting the body', () => {
    const result = parseFrontmatter('data: |-\n  line one\n  line two\ntitle: After');
    expect(result).toEqual({ data: 'line one\nline two', title: 'After' });
  });

  it('parses a `|` literal block scalar (same joined value here)', () => {
    const result = parseFrontmatter('data: |\n  a\n  b');
    expect(result).toEqual({ data: 'a\nb' });
  });

  it('ends the block scalar at a line indented to the key or less', () => {
    const result = parseFrontmatter('config: |-\n  {\n    "k": 1\n  }\nnext: x');
    expect(result).toEqual({ config: '{\n  "k": 1\n}', next: 'x' });
  });

  it('parses multi-line pretty JSON as a block scalar back to a JSON string', () => {
    const json = JSON.stringify({ hero: { lb: 'Hero' } }, null, 2);
    const body = json
      .split('\n')
      .map((l) => `  ${l}`)
      .join('\n');
    const result = parseFrontmatter(`squisq-custom-templates: |-\n${body}`);
    expect(typeof result!['squisq-custom-templates']).toBe('string');
    expect(JSON.parse(result!['squisq-custom-templates'] as string)).toEqual({
      hero: { lb: 'Hero' },
    });
  });
});

describe('multi-line frontmatter round-trips', () => {
  it('round-trips a multi-line string value through stringify → parse', () => {
    const value = JSON.stringify({ a: 1, b: [2, 3] }, null, 2);
    const doc = createDocument();
    doc.frontmatter = { payload: value, title: 'Doc' };
    const md = stringifyMarkdown(doc);
    expect(md).toContain('payload: |-');
    const reparsed = parseMarkdown(md);
    expect(reparsed.frontmatter!.payload).toBe(value);
    expect(reparsed.frontmatter!.title).toBe('Doc');
  });

  it('setFrontmatterValues emits a block scalar for a multi-line value', () => {
    const value = 'one\ntwo\nthree';
    const out = setFrontmatterValues('# Body\n', { notes: value });
    expect(out).toContain('notes: |-');
    expect(out).toContain('  one');
    const doc = parseMarkdown(out);
    expect(doc.frontmatter!.notes).toBe(value);
  });

  it('keeps single-line frontmatter output unchanged', () => {
    const doc = createDocument();
    doc.frontmatter = { 'document-render-as': 'portrait' };
    const md = stringifyMarkdown(doc);
    expect(md).toContain('document-render-as: portrait');
    expect(md).not.toContain('|-');
  });

  it('losslessly round-trips ambiguous and escaped single-line strings', () => {
    const doc = createDocument();
    doc.frontmatter = {
      booleanLike: 'true',
      numericLike: '1e3',
      padded: '  keep me  ',
      quoted: '"literal quotes"',
      path: 'C:\\temp\\"quoted"',
    };
    const md = stringifyMarkdown(doc);
    expect(md).toContain('booleanLike: "true"');
    expect(md).toContain('numericLike: "1e3"');
    expect(parseMarkdown(md).frontmatter).toEqual(doc.frontmatter);
  });

  it('uses the same escaping rules when updating source frontmatter', () => {
    const out = setFrontmatterValues('# Body\n', {
      booleanLike: 'false',
      padded: ' value ',
      path: 'C:\\temp\\"quoted"',
    });
    expect(parseMarkdown(out).frontmatter).toEqual({
      booleanLike: 'false',
      padded: ' value ',
      path: 'C:\\temp\\"quoted"',
    });
  });

  it('writes boolean values as unquoted YAML booleans', () => {
    const out = setFrontmatterValues('# Body\n', { enabled: true, disabled: false });
    expect(out).toContain('enabled: true');
    expect(out).toContain('disabled: false');
    expect(out).not.toContain('enabled: "true"');
    expect(out).not.toContain('disabled: "false"');
    expect(parseMarkdown(out).frontmatter).toEqual({ enabled: true, disabled: false });
  });
});

// ============================================
// Regression: nested frontmatter was flattened (silent corruption)
// ============================================

describe('parseFrontmatter — nested structures', () => {
  it('parses a nested map instead of flattening it to empty strings', () => {
    // The exact verified failure: `author` and `tags` became '' and `name`
    // was hoisted to the top level.
    const result = parseFrontmatter('author:\n  name: Bob\ntags:\n  - a\n  - b');
    expect(result).toEqual({ author: { name: 'Bob' }, tags: ['a', 'b'] });
  });

  it('parses deeply nested maps', () => {
    const result = parseFrontmatter('a:\n  b:\n    c: deep\n  d: 2\ne: top');
    expect(result).toEqual({ a: { b: { c: 'deep' }, d: 2 }, e: 'top' });
  });

  it('parses a sequence at the key indent (canonical hand-authored form)', () => {
    expect(parseFrontmatter('tags:\n- a\n- b\nnext: x')).toEqual({
      tags: ['a', 'b'],
      next: 'x',
    });
  });

  it('parses a sequence of maps', () => {
    const result = parseFrontmatter('items:\n  - name: a\n    id: 1\n  - name: b\n    id: 2');
    expect(result).toEqual({
      items: [
        { name: 'a', id: 1 },
        { name: 'b', id: 2 },
      ],
    });
  });

  it('parses a sequence of maps nested under a map', () => {
    const result = parseFrontmatter('cfg:\n  items:\n    - k: v\n  on: true');
    expect(result).toEqual({ cfg: { items: [{ k: 'v' }], on: true } });
  });

  it('reads null forms and empty values as null', () => {
    expect(parseFrontmatter('a: null\nb: ~\nc:\nd: NULL')).toEqual({
      a: null,
      b: null,
      c: null,
      d: null,
    });
  });

  it('reads capitalized boolean casings', () => {
    expect(parseFrontmatter('a: True\nb: FALSE')).toEqual({ a: true, b: false });
  });

  it('keeps a key named __proto__ as an own property at every depth', () => {
    const result = parseFrontmatter('__proto__:\n  polluted: yes');
    expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('parseFrontmatter — number coercion keeps authored form', () => {
  it('does not destroy trailing zeros, exponents, hex, or zero padding', () => {
    // Verified failures: 1.10 -> 1.1, 1e5 -> 100000, 0x10 -> 16, 007 -> 7.
    expect(parseFrontmatter('version: 1.10\nid: 1e5\nmask: 0x10\ncode: 007')).toEqual({
      version: '1.10',
      id: '1e5',
      mask: '0x10',
      code: '007',
    });
  });

  it('still coerces canonical decimals', () => {
    expect(parseFrontmatter('a: 42\nb: 3.14\nc: -5\nd: 0')).toEqual({
      a: 42,
      b: 3.14,
      c: -5,
      d: 0,
    });
  });

  it('keeps values that Number() would accept but YAML 1.2 would not', () => {
    expect(parseFrontmatter('a: Infinity\nb: +5\nc: 1_000\nd: 0.0')).toEqual({
      a: 'Infinity',
      b: '+5',
      c: '1_000',
      d: '0.0',
    });
  });

  it('keeps integers beyond float precision as strings rather than rounding', () => {
    expect(parseFrontmatter('big: 12345678901234567890')).toEqual({
      big: '12345678901234567890',
    });
  });
});

describe('parseFrontmatter — opaque flow payloads stay verbatim strings', () => {
  it('keeps a single-line JSON object payload as its exact string', () => {
    // The custom-templates / custom-themes codecs depend on this: the value
    // is written unquoted and must come back as the same JSON string.
    const payload = '{"hero":{"lb":"Hero","ly":[{"ty":"text"}]}}';
    const result = parseFrontmatter(`squisq-custom-templates: ${payload}\ntitle: T`);
    expect(result).toEqual({ 'squisq-custom-templates': payload, title: 'T' });
  });

  it('reads only the empty flow forms as real collections', () => {
    expect(parseFrontmatter('a: []\nb: {}')).toEqual({ a: [], b: {} });
  });
});

describe('parseFrontmatter — block scalars', () => {
  it('round-trips a folded `>` scalar, joining lines with spaces', () => {
    expect(parseFrontmatter('note: >\n  one\n  two\n\n  three')).toEqual({
      note: 'one two\nthree',
    });
  });

  it('supports `>-` and keeps a following key', () => {
    expect(parseFrontmatter('note: >-\n  a\n  b\nafter: x')).toEqual({ note: 'a b', after: 'x' });
  });

  it('does not treat an indented `key: value` body line as a top-level key', () => {
    const result = parseFrontmatter('data: |-\n  name: inner\n  other: 2\ntitle: After');
    expect(result).toEqual({ data: 'name: inner\nother: 2', title: 'After' });
  });
});

describe('formatFrontmatterYaml — structured values round-trip with stable types', () => {
  it('emits nested maps and sequences as block YAML, not JSON', () => {
    const frontmatter = { author: { name: 'Bob' }, tags: ['a', 'b'] };
    expect(formatFrontmatterYaml(frontmatter)).toBe('author:\n  name: Bob\ntags:\n  - a\n  - b');
    expect(parseFrontmatter(formatFrontmatterYaml(frontmatter))).toEqual(frontmatter);
  });

  it('round-trips a sequence of maps', () => {
    const frontmatter = { items: [{ name: 'a', id: 1 }, { name: 'b' }] };
    const yaml = formatFrontmatterYaml(frontmatter);
    expect(yaml).toBe('items:\n  - name: a\n    id: 1\n  - name: b');
    expect(parseFrontmatter(yaml)).toEqual(frontmatter);
  });

  it('round-trips empty collections without confusing them with the strings "[]" / "{}"', () => {
    const frontmatter = { emptyList: [], emptyMap: {}, literal: '[]' };
    const yaml = formatFrontmatterYaml(frontmatter);
    expect(yaml).toBe('emptyList: []\nemptyMap: {}\nliteral: "[]"');
    expect(parseFrontmatter(yaml)).toEqual(frontmatter);
  });

  it('round-trips null and skips undefined', () => {
    const yaml = formatFrontmatterYaml({ a: null, b: undefined, c: 1 });
    expect(yaml).toBe('a: null\nc: 1');
    expect(parseFrontmatter(yaml)).toEqual({ a: null, c: 1 });
  });

  it('round-trips numbers whose String() form is exponential', () => {
    // `String` switches to exponent notation outside 1e-7…1e21, so the
    // writer emits `1e+21` / `1e-7`. Rejecting the exponent form on read
    // turned those into STRINGS — a silent type change on a pure
    // parse→stringify pass.
    const frontmatter = { big: 1e21, small: 1e-7, plain: 42, float: 3.14 };
    const yaml = formatFrontmatterYaml(frontmatter);
    expect(yaml).toBe('big: 1e+21\nsmall: 1e-7\nplain: 42\nfloat: 3.14');
    expect(parseFrontmatter(yaml)).toEqual(frontmatter);
  });

  it('quotes a key with leading/trailing spaces instead of silently renaming it', () => {
    // The parser trims around the `:`, so a BARE `key : v` reads back as
    // `key` — a different key than the one written.
    const frontmatter = { 'key ': 'v', ' lead': 'w', 'mid space': 'x' };
    const yaml = formatFrontmatterYaml(frontmatter);
    expect(parseFrontmatter(yaml)).toEqual(frontmatter);
    // Interior spaces are still safe to write bare.
    expect(yaml).toContain('mid space: x');
  });

  it('indents a multi-line string nested inside a map as a block scalar', () => {
    const frontmatter = { outer: { payload: 'one\ntwo' } };
    const yaml = formatFrontmatterYaml(frontmatter);
    expect(yaml).toBe('outer:\n  payload: |-\n    one\n    two');
    expect(parseFrontmatter(yaml)).toEqual(frontmatter);
  });

  it('quotes a key that would otherwise re-read as something else', () => {
    const frontmatter = { 'a: b': 'v' };
    expect(parseFrontmatter(formatFrontmatterYaml(frontmatter))).toEqual(frontmatter);
  });
});

describe('structured frontmatter survives a pure parse → stringify pass', () => {
  it('does not flatten nested maps or lists (the verified corruption)', () => {
    const md = '---\nauthor:\n  name: Bob\ntags:\n  - a\n  - b\n---\n\n# Hi\n';
    const doc = parseMarkdown(md);
    expect(doc.frontmatter).toEqual({ author: { name: 'Bob' }, tags: ['a', 'b'] });
    // And the emitted YAML must parse back to the same structure.
    expect(parseMarkdown(stringifyMarkdown(doc)).frontmatter).toEqual(doc.frontmatter);
  });

  it('keeps object-valued frontmatter an object across repeated passes', () => {
    const doc = createDocument();
    doc.frontmatter = { nested: { a: 1, b: ['x'] } };
    const once = stringifyMarkdown(doc);
    const twice = stringifyMarkdown(parseMarkdown(once));
    expect(twice).toBe(once);
    expect(parseMarkdown(twice).frontmatter).toEqual(doc.frontmatter);
  });

  it('keeps version-like and id-like values in their authored form', () => {
    const md = '---\nversion: 1.10\nid: 1e5\n---\n\n# Hi\n';
    const doc = parseMarkdown(md);
    expect(doc.frontmatter).toEqual({ version: '1.10', id: '1e5' });
    expect(stringifyMarkdown(doc)).toContain('version: "1.10"');
    expect(parseMarkdown(stringifyMarkdown(doc)).frontmatter).toEqual(doc.frontmatter);
  });

  it('keeps a compact JSON payload byte-identical through a pass', () => {
    const payload = '{"hero":{"lb":"Hero","ly":[{"ty":"text"}]}}';
    const md = `---\nsquisq-custom-templates: ${payload}\n---\n\n# Hi\n`;
    const out = stringifyMarkdown(parseMarkdown(md));
    expect(out).toContain(`squisq-custom-templates: ${payload}`);
    expect(parseMarkdown(out).frontmatter).toEqual({ 'squisq-custom-templates': payload });
  });
});

describe('setFrontmatterValues — block-scalar and nested awareness', () => {
  it('removes a block-scalar key together with its indented body', () => {
    const source = '---\ndata: |-\n  line one\n  line two\ntitle: Keep\n---\n\n# Body\n';
    const out = setFrontmatterValues(source, { data: null });
    expect(out).toBe('---\ntitle: Keep\n---\n\n# Body\n');
    expect(parseMarkdown(out).frontmatter).toEqual({ title: 'Keep' });
  });

  it('replaces a block-scalar key without orphaning its body lines', () => {
    const source = '---\ndata: |-\n  line one\n  line two\ntitle: Keep\n---\n\n# Body\n';
    const out = setFrontmatterValues(source, { data: 'now scalar' });
    expect(out).toBe('---\ndata: now scalar\ntitle: Keep\n---\n\n# Body\n');
    expect(parseMarkdown(out).frontmatter).toEqual({ data: 'now scalar', title: 'Keep' });
  });

  it('never rewrites an indented body line that looks like a top-level key', () => {
    // `name: X` lives inside `data`'s block scalar — updating `name` must
    // append a new top-level key, not corrupt the scalar body.
    const source = '---\ndata: |-\n  name: inner\ntitle: T\n---\n\n# Body\n';
    const out = setFrontmatterValues(source, { name: 'outer' });
    expect(out).toContain('  name: inner');
    expect(parseMarkdown(out).frontmatter).toEqual({
      data: 'name: inner',
      title: 'T',
      name: 'outer',
    });
  });

  it('removes a nested-map key together with its whole subtree', () => {
    const source = '---\nauthor:\n  name: Bob\n  email: b@x.com\ntitle: Keep\n---\n\n# Body\n';
    const out = setFrontmatterValues(source, { author: null });
    expect(out).toBe('---\ntitle: Keep\n---\n\n# Body\n');
    expect(parseMarkdown(out).frontmatter).toEqual({ title: 'Keep' });
  });

  it('leaves an untouched nested key and its subtree intact', () => {
    const source = '---\nauthor:\n  name: Bob\ntitle: Old\n---\n\n# Body\n';
    const out = setFrontmatterValues(source, { title: 'New' });
    expect(out).toBe('---\nauthor:\n  name: Bob\ntitle: New\n---\n\n# Body\n');
    expect(parseMarkdown(out).frontmatter).toEqual({ author: { name: 'Bob' }, title: 'New' });
  });

  it('replaces a compact JSON payload key in place', () => {
    const source = '---\nsquisq-custom-themes: {"a":1}\ntitle: T\n---\n\n# Body\n';
    const out = setFrontmatterValues(source, { 'squisq-custom-themes': '{"b":2}' });
    expect(out).toBe('---\nsquisq-custom-themes: {"b":2}\ntitle: T\n---\n\n# Body\n');
  });

  it('keeps comments and unparseable lines where they were', () => {
    const source = '---\n# people\nauthor: A\nnot a key\ntitle: T\n# end\n---\n\n# Body\n';
    const out = setFrontmatterValues(source, { author: 'B', title: null });
    expect(out).toBe('---\n# people\nauthor: B\nnot a key\n# end\n---\n\n# Body\n');
  });
});

describe('setFrontmatterValues — list values', () => {
  it('writes a list as a block sequence that reads back as the same list', () => {
    const out = setFrontmatterValues('# Body\n', { tags: ['travel', 'harbor', 2026, true] });
    expect(out).toBe('---\ntags:\n  - travel\n  - harbor\n  - 2026\n  - true\n---\n# Body\n');
    expect(parseMarkdown(out).frontmatter).toEqual({ tags: ['travel', 'harbor', 2026, true] });
  });

  it('quotes list items that would otherwise read back as another type', () => {
    const out = setFrontmatterValues('# Body\n', { tags: ['2026', 'true', 'a: b'] });
    expect(parseMarkdown(out).frontmatter).toEqual({ tags: ['2026', 'true', 'a: b'] });
  });

  it('replaces a list in place, and turns a list into a scalar and back', () => {
    const source = '---\ntags:\n  - a\n  - b\ntitle: T\n---\n\n# Body\n';
    const replaced = setFrontmatterValues(source, { tags: ['c'] });
    expect(replaced).toBe('---\ntags:\n  - c\ntitle: T\n---\n\n# Body\n');
    const scalar = setFrontmatterValues(replaced, { tags: 'plain' });
    expect(scalar).toBe('---\ntags: plain\ntitle: T\n---\n\n# Body\n');
    const list = setFrontmatterValues(scalar, { tags: ['x', 'y'] });
    expect(list).toBe('---\ntags:\n  - x\n  - y\ntitle: T\n---\n\n# Body\n');
  });

  it('writes an empty list as []', () => {
    const out = setFrontmatterValues('---\ntags:\n  - a\n---\n\n# Body\n', { tags: [] });
    expect(out).toBe('---\ntags: []\n---\n\n# Body\n');
    expect(parseMarkdown(out).frontmatter).toEqual({ tags: [] });
  });
});

describe('setFrontmatterValues — text that only looks like a flow collection', () => {
  // Only a real JSON object/array goes out bare; anything else that starts
  // with a bracket or a sequence dash is quoted so other YAML parsers read it.
  it.each([
    ['{[page]} of {[pages]}', '"{[page]} of {[pages]}"'],
    ['[Draft] Plan', '"[Draft] Plan"'],
    ['- {[page]} -', '"- {[page]} -"'],
    ['{not json', '"{not json"'],
  ])('quotes %j and reads it back unchanged', (value, written) => {
    const out = setFrontmatterValues('# Body\n', { 'squisq-footer': value });
    expect(out).toBe(`---\nsquisq-footer: ${written}\n---\n# Body\n`);
    expect(parseMarkdown(out).frontmatter).toEqual({ 'squisq-footer': value });
  });

  it('still writes a compact JSON payload bare', () => {
    const out = setFrontmatterValues('# Body\n', { payload: '[{"a":1}]' });
    expect(out).toBe('---\npayload: [{"a":1}]\n---\n# Body\n');
  });

  it('leaves a dash inside a word unquoted', () => {
    expect(setFrontmatterValues('# Body\n', { k: '-5x' })).toBe('---\nk: -5x\n---\n# Body\n');
  });
});

describe('frontmatter blocks are found where parseMarkdown finds them', () => {
  const EMPTY = '---\n---\n\n# Title\n\nIntro\n\ntitle: x\n---\n\nMore\n';

  it('treats an empty block as the whole frontmatter', () => {
    const body = EMPTY.slice('---\n---\n'.length);
    expect(splitFrontmatterBlock(EMPTY)).toEqual({ frontmatter: '---\n---\n', body });
    expect(setFrontmatterValues(EMPTY, { 'squisq-theme': 'bold' })).toBe(
      `---\nsquisq-theme: bold\n---\n${body}`,
    );
    expect(setFrontmatterValues(EMPTY, { title: null })).toBe(EMPTY);
    expect(renameFrontmatterKeys(EMPTY, { title: 'name' })).toBe(EMPTY);
    expect(setFrontmatterValues('---\n---\n# A\n', { title: 'x' })).toBe(
      '---\ntitle: x\n---\n# A\n',
    );
  });

  it.each([
    ['spaces after the opening fence', '--- \ntitle: a\nx: 1\n---\nBody\n'],
    ['spaces after the closing fence', '---\ntitle: a\nx: 1\n--- \t\nBody\n'],
    ['a byte order mark', '\ufeff---\ntitle: a\nx: 1\n---\nBody\n'],
  ])('updates a block with %s', (_name, source) => {
    expect(parseMarkdown(source).frontmatter).toEqual({ title: 'a', x: 1 });
    expect(splitFrontmatterBlock(source).body).toBe('Body\n');
    expect(setFrontmatterValues(source, { title: 'z' })).toBe(
      source.replace('title: a', 'title: z'),
    );
    expect(renameFrontmatterKeys(source, { title: 'name' })).toBe(
      source.replace('title: a', 'name: a'),
    );
  });

  it('does not close a block on a line that only starts with dashes', () => {
    const source = '---\n\nText\n\n----------\n\nMore\n';
    expect(splitFrontmatterBlock(source).frontmatter).toBeNull();
    expect(setFrontmatterValues(source, { a: 1 })).toBe(`---\na: 1\n---\n${source}`);
  });

  // A `***` rule is never a fence, so the same text after one shows what it says.
  it.each([
    ['a list', '- a\n- b\n\n  more\n'],
    ['a numbered list', 'Text\n\n1. a\n2. b\n'],
    ['a quote', '> q\n> r\n'],
    ['a footnote', 'Text[^1]\n\n[^1]: note\n'],
    ['a line that only starts with dashes', '- a\n\n--- x\n\n----\n\n> q\n'],
  ])('reads %s after an opening rule that no fence closes', (_name, text) => {
    const read = (source: string) => parseMarkdown(source).children;
    expect(read(`---\n\n${text}`)).toEqual(read(`***\n\n${text}`));
    expect(read(`\ufeff--- \n${text}`)).toEqual(read(`\ufeff*** \n${text}`));
    expect(parseMarkdown(`---\n\n${text}`, { gfm: false }).children).toEqual(
      parseMarkdown(`***\n\n${text}`, { gfm: false }).children,
    );
  });

  it.each(['\n', '\r\n', '\r'])('reads a block whose lines end with %j', (end) => {
    const doc = parseMarkdown(['---', 'title: a', 'x: 1', '---', '- item', ''].join(end));
    expect(doc.frontmatter).toEqual({ title: 'a', x: 1 });
    expect(doc.children.map((child) => child.type)).toEqual(['list']);
  });

  it('puts a new block after a byte order mark', () => {
    const out = setFrontmatterValues('\ufeff# Hi\n', { a: 1 });
    expect(out).toBe('\ufeff---\na: 1\n---\n# Hi\n');
    expect(parseMarkdown(out).frontmatter).toEqual({ a: 1 });
  });

  it('keeps an empty block when the body would open with a frontmatter fence', () => {
    const out = setFrontmatterValues('---\na: 1\n---\n---\n\nText\n\n---\n', { a: null });
    expect(out).toBe('---\n---\n---\n\nText\n\n---\n');
    expect(parseMarkdown(out).children).toHaveLength(3);
  });
});

describe('setFrontmatterValues — line endings', () => {
  it('keeps the line endings of the block and of the document', () => {
    expect(
      setFrontmatterValues('---\r\ntitle: a\r\nx: 1\r\n---\r\nbody\r\n', { title: 'z', y: 2 }),
    ).toBe('---\r\ntitle: z\r\nx: 1\r\ny: 2\r\n---\r\nbody\r\n');
    expect(setFrontmatterValues('# Hi\r\n', { a: 1 })).toBe('---\r\na: 1\r\n---\r\n# Hi\r\n');
  });

  it.each([
    '---\r\ntitle: X\r\n---\r\n# Hi\r\n',
    '---\ntitle: X\n---\n# Hi\n',
    '---\ntitle: X\n---',
  ])('returns the source itself when nothing changes: %j', (source) => {
    expect(setFrontmatterValues(source, { missing: null })).toBe(source);
    expect(setFrontmatterValues(source, { title: 'X' })).toBe(source);
  });
});

describe('frontmatter strings read back exactly as they were written', () => {
  it.each([
    ['a tab beside a backslash', 'dir\tC:\\temp'],
    ['a tab beside a quote', 'say:\t"hi"'],
    ['other control characters', 'a: \u0001 \u001b \\ b'],
    ['a final line break', 'a\nb\n'],
    ['only a line break', 'x\n'],
    ['indented lines', '  a\n  b'],
    ['tab-indented lines', '\ta\n\tb'],
    ['a line of spaces', 'a\n   \nb'],
    ['a leading blank line', '\na\n  b'],
  ])('%s', (_name, value) => {
    const record = { k: value, nested: { list: [value] }, after: 1 };
    const yaml = formatFrontmatterYaml(record);
    expect(parseFrontmatter(yaml)).toEqual(record);
    expect(formatFrontmatterYaml(parseFrontmatter(yaml) ?? {})).toBe(yaml);
  });
});

describe('renameFrontmatterKeys', () => {
  it('renames a key in place, keeping its value and position', () => {
    const source = '---\ntitle: T\nauthor: Ines\ndate: 2026-01-02\n---\n\n# Body\n';
    const out = renameFrontmatterKeys(source, { author: 'writer' });
    expect(out).toBe('---\ntitle: T\nwriter: Ines\ndate: 2026-01-02\n---\n\n# Body\n');
  });

  it('keeps everything after the colon byte-for-byte, nested bodies included', () => {
    const source =
      '---\n# who\nauthor:   "Ines"   \ntags:\n  - a\n\n  - b\nnotes: |-\n  one\n  two\n---\n\n# Body\n';
    const out = renameFrontmatterKeys(source, { author: 'by', tags: 'labels', notes: 'memo' });
    expect(out).toBe(
      '---\n# who\nby:   "Ines"   \nlabels:\n  - a\n\n  - b\nmemo: |-\n  one\n  two\n---\n\n# Body\n',
    );
    expect(parseMarkdown(out).frontmatter).toEqual({
      by: 'Ines',
      labels: ['a', 'b'],
      memo: 'one\ntwo',
    });
  });

  it('renames a quoted key and quotes a new key that needs it', () => {
    const source = '---\n"my key": 1\nplain: 2\n---\n';
    const out = renameFrontmatterKeys(source, { 'my key': 'renamed', plain: ' padded ' });
    expect(out).toBe('---\nrenamed: 1\n" padded ": 2\n---\n');
    expect(parseFrontmatter('renamed: 1\n" padded ": 2')).toEqual({ renamed: 1, ' padded ': 2 });
  });

  it('keeps CRLF line endings', () => {
    const source = '---\r\nauthor: A\r\ntitle: T\r\n---\r\n\r\n# Body\r\n';
    expect(renameFrontmatterKeys(source, { author: 'by' })).toBe(
      '---\r\nby: A\r\ntitle: T\r\n---\r\n\r\n# Body\r\n',
    );
  });

  it('skips a rename whose key is missing or whose target is taken', () => {
    const source = '---\na: 1\nb: 2\n---\n';
    expect(renameFrontmatterKeys(source, { missing: 'x' })).toBe(source);
    expect(renameFrontmatterKeys(source, { a: 'b' })).toBe(source);
    expect(renameFrontmatterKeys(source, { a: 'c', b: 'c' })).toBe(source);
    expect(renameFrontmatterKeys('# No frontmatter\n', { a: 'b' })).toBe('# No frontmatter\n');
  });

  it('lets two keys trade names in one call', () => {
    const source = '---\na: 1\nb: 2\n---\n';
    expect(renameFrontmatterKeys(source, { a: 'b', b: 'a' })).toBe('---\nb: 1\na: 2\n---\n');
  });

  it('drops a rename whose target a rejected rename keeps occupied', () => {
    // b → c is rejected (c stays), so b stays too and a → b must not land.
    const source = '---\na: 1\nb: 2\nc: 3\n---\n';
    expect(renameFrontmatterKeys(source, { a: 'b', b: 'c' })).toBe(source);
  });

  it('never renames an indented line inside another key’s body', () => {
    const source = '---\ndata: |-\n  name: inner\nname: outer\n---\n';
    expect(renameFrontmatterKeys(source, { name: 'label' })).toBe(
      '---\ndata: |-\n  name: inner\nlabel: outer\n---\n',
    );
  });
});

describe('readFrontmatterScalar', () => {
  it('types plain text the way the parser types a value', () => {
    expect(readFrontmatterScalar('true')).toBe(true);
    expect(readFrontmatterScalar(' False ')).toBe(false);
    expect(readFrontmatterScalar('42')).toBe(42);
    expect(readFrontmatterScalar('-3.5')).toBe(-3.5);
    expect(readFrontmatterScalar('1.10')).toBe('1.10');
    expect(readFrontmatterScalar('007')).toBe('007');
    expect(readFrontmatterScalar('~')).toBeNull();
    expect(readFrontmatterScalar('')).toBeNull();
    expect(readFrontmatterScalar('Ines Duarte')).toBe('Ines Duarte');
  });
});

// ============================================
// Regression: unescape passes corrupted code content
// ============================================

describe('code content survives the annotation unescape passes', () => {
  it('keeps authored backslashes inside a fenced code block', () => {
    // Verified failure: the fence body came back as "{[x]}" / "{foo: bar}".
    const md = '```js\nconst a = "{\\[x]}"; const b = "{foo\\: bar}";\n```\n';
    const doc = parseMarkdown(md);
    expect(stringifyMarkdown(doc)).toBe(md);
  });

  it('keeps a `# heading`-looking line inside a fence untouched', () => {
    const md = '```sh\n# not a heading {\\[x]}\n```\n';
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it('keeps authored backslashes inside an inline code span', () => {
    const md = 'Use `{foo\\: bar}` and `{\\[x]}` inline.\n';
    const doc = parseMarkdown(md);
    const codes = findNodesByType<MarkdownInlineCode>(doc, 'inlineCode');
    expect(codes.map((c) => c.value)).toEqual(['{foo\\: bar}', '{\\[x]}']);
    expect(stringifyMarkdown(doc)).toBe(md);
  });

  it('protects a fence nested inside a list item', () => {
    const md = '- item\n\n  ```js\n  const a = "{foo\\: bar}";\n  ```\n';
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it('protects a tilde fence', () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [{ type: 'code', lang: 'js', value: 'const b = "{foo\\: bar}";' }],
    };
    const out = stringifyMarkdown(doc, { fence: '~' });
    expect(out).toContain('const b = "{foo\\: bar}";');
    expect(out.startsWith('~~~js')).toBe(true);
  });

  it('protects a fence that contains a nested fence', () => {
    const md = '````md\n```js\nconst a = "{foo\\: bar}";\n```\n````\n';
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it('still unescapes annotations in prose that sits between code blocks', () => {
    const md = '```js\nconst a = "{foo\\: bar}";\n```\n\n# Title {[hero]}\n';
    const out = stringifyMarkdown(parseMarkdown(md));
    expect(out).toContain('const a = "{foo\\: bar}";'); // code untouched
    expect(out).toContain('# Title {[hero]}'); // prose annotation still unescaped
  });

  it('still unescapes annotations when the doc carries a literal NUL', () => {
    // An imported doc can hold a control character. A tag left as `{\[hero]}`
    // still parses, but the editor's scanners of the raw source miss it.
    const NUL = String.fromCharCode(0);
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        { type: 'heading', depth: 1, children: [{ type: 'text', value: 'Title {[hero]}' }] },
        { type: 'code', lang: 'js', value: 'const a = "{foo\\: bar}";' },
        { type: 'paragraph', children: [{ type: 'text', value: `has a ${NUL} nul` }] },
      ],
    };
    const out = stringifyMarkdown(doc);
    expect(out).toContain('# Title {[hero]}'); // annotation unescaped
    expect(out).toContain('const a = "{foo\\: bar}";'); // code still protected
    expect(out).toContain(NUL); // the author's NUL survives
  });

  it.each([
    ['a bullet item', '- ```js\n  const a = "{foo\\: bar}";\n  ```\n\n# Title {[hero]}\n'],
    ['a numbered item', '1. ```js\n   const a = "{foo\\: bar}";\n   ```\n\n# Title {[hero]}\n'],
  ])('protects a fence that opens %s, and the headings after it', (_name, md) => {
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it.each([
    ['<pre>', '<pre>\n```\n</pre>\n\n```\nx = "{a\\: b}"\n```\n'],
    ['a comment', '<!--\n```\n-->\n\n# Title {[hero]}\n'],
    ['math', '$$\n```\n$$\n\n# Title {[hero]}\n'],
  ])('does not take a fence line inside %s for a code block', (_name, md) => {
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it.each([
    ['inline math', '$\\frac{a\\:b}{c}$ and $\\{x\\:|\\: x>0\\}$\n'],
    ['display math', '$$\n\\int{f(x)\\:dx}\n$$\n'],
    ['a style block', '<style>\n@media x {\n.md\\:flex {display:flex}\n}\n</style>\n'],
    ['an HTML block', '<div>{\\[x]}</div>\n'],
    ['inline HTML', 'a <b title="{\\[x]}">b</b> c\n'],
  ])('keeps authored backslashes inside %s', (_name, md) => {
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it('keeps private-use characters, which stand in for code while writing', () => {
    const md = 'Icon \ue000 and `{\\[x]} \ue001`\n\n# Title {[hero]}\n';
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });
});

describe('annotation unescaping still works in ordinary prose', () => {
  it('unescapes a template span on a heading', () => {
    const md = '# Title {[hero]}\n';
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it('unescapes a template span with quoted values containing punctuation', () => {
    // The quoted run holds `:` and `,`, both of which remark escapes in a
    // text node; the span regex must see through the quotes to the real `]}`.
    const md = '# Title {[hero label="a: b, c"]}\n';
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it('unescapes `\\:` inside a Pandoc-style brace span', () => {
    const md = '# Node {#n1 connectsTo=foo:flow}\n';
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it('unescapes a trailing Pandoc span followed by a template span', () => {
    const md = '# Node {#n1 connectsTo=foo:flow} {[diagram]}\n';
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it('unescapes an inline icon annotation inside a nested list item', () => {
    const md = '- a\n  - b {[icon fa-star]} c\n';
    expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  });

  it('keeps a brace span with a colon in a paragraph as written', () => {
    const md = 'Text {key=a:b} more.\n';
    const doc = parseMarkdown(md);
    expect(extractPlainText(doc)).toBe('Text {key=a:b} more.');
    expect(stringifyMarkdown(doc)).toBe(md);
  });
});

describe('stringifyMarkdown code emission', () => {
  it('always fences code nodes, so indented code blocks never appear in output', () => {
    expect(
      stringifyMarkdown({
        type: 'document',
        children: [{ type: 'code', value: 'plain code\nline two' }],
      }),
    ).toBe('```\nplain code\nline two\n```\n');
    expect(stringifyMarkdown(parseMarkdown('    indented code\n    more\n'))).toBe(
      '```\nindented code\nmore\n```\n',
    );
  });
});

describe('frontmatter in parseMarkdown', () => {
  it('extracts frontmatter from markdown with YAML header', () => {
    const md = '---\ndocument-render-as: landscape\ntitle: Test\n---\n\n# Hello';
    const doc = parseMarkdown(md);
    expect(doc.frontmatter).toEqual({ 'document-render-as': 'landscape', title: 'Test' });
    expect(doc.children.length).toBeGreaterThanOrEqual(1);
    expect(doc.children[0].type).toBe('heading');
  });

  it('has no frontmatter when YAML header is absent', () => {
    const doc = parseMarkdown('# Just a heading');
    expect(doc.frontmatter).toBeUndefined();
  });

  it('round-trips frontmatter through stringify', () => {
    const md = '---\ndocument-render-as: portrait\n---\n\n# Test';
    const doc = parseMarkdown(md);
    const output = stringifyMarkdown(doc);
    expect(output).toContain('---');
    expect(output).toContain('document-render-as: portrait');
    expect(output).toContain('# Test');
  });

  it('can disable frontmatter parsing', () => {
    const md = '---\ntitle: Disabled\n---\n\n# Hello';
    const doc = parseMarkdown(md, { frontmatter: false });
    expect(doc.frontmatter).toBeUndefined();
  });
});

describe('plainTextFromInlineHtml', () => {
  it('strips inline tags, keeping text', () => {
    expect(plainTextFromInlineHtml('<strong>bold</strong> and <em>italic</em>')).toBe(
      'bold and italic',
    );
  });

  it('decodes entities', () => {
    expect(plainTextFromInlineHtml('a &amp; b &lt;c&gt;')).toBe('a & b <c>');
  });

  it('turns <br> and block tags into line breaks', () => {
    expect(plainTextFromInlineHtml('one<br>two')).toBe('one\ntwo');
    expect(plainTextFromInlineHtml('<p>one</p><p>two</p>')).toBe('one\ntwo');
    expect(plainTextFromInlineHtml('<h2>Title</h2><p>body</p>')).toBe('Title\nbody');
  });

  it('returns empty string for empty input', () => {
    expect(plainTextFromInlineHtml('')).toBe('');
  });
});

describe('definitionList stringify', () => {
  /**
   * Definition lists have no mdast equivalent, so stringify emits an HTML
   * `<dl>` block. Descriptions used to serialize as the literal placeholder
   * `...` — silently DESTROYING the content of every definition list — and
   * terms were interpolated with no entity escaping.
   */
  function docWithDefinitionList(term: string, description: string): MarkdownDocument {
    return {
      type: 'document',
      children: [
        {
          type: 'definitionList',
          children: [
            { type: 'definitionTerm', children: [{ type: 'text', value: term }] },
            {
              type: 'definitionDescription',
              children: [{ type: 'paragraph', children: [{ type: 'text', value: description }] }],
            },
          ],
        },
      ],
    };
  }

  it('preserves description content instead of emitting a placeholder', () => {
    const out = stringifyMarkdown(docWithDefinitionList('Squisq', 'A rendering library.'));
    expect(out).toContain('<dt>Squisq</dt>');
    expect(out).toContain('<dd>A rendering library.</dd>');
    expect(out).not.toContain('<dd>...</dd>');
  });

  it('keeps the text of nested inline formatting in a term', () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'definitionList',
          children: [
            {
              type: 'definitionTerm',
              children: [
                { type: 'text', value: 'a ' },
                { type: 'strong', children: [{ type: 'text', value: 'bold' }] },
                { type: 'text', value: ' term' },
              ],
            },
            {
              type: 'definitionDescription',
              children: [{ type: 'paragraph', children: [{ type: 'text', value: 'desc' }] }],
            },
          ],
        },
      ],
    };
    expect(stringifyMarkdown(doc)).toContain('<dt>a bold term</dt>');
  });

  it('preserves each paragraph of a multi-block description', () => {
    const doc: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'definitionList',
          children: [
            { type: 'definitionTerm', children: [{ type: 'text', value: 'Term' }] },
            {
              type: 'definitionDescription',
              children: [
                { type: 'paragraph', children: [{ type: 'text', value: 'First.' }] },
                { type: 'paragraph', children: [{ type: 'text', value: 'Second.' }] },
              ],
            },
          ],
        },
      ],
    };
    const out = stringifyMarkdown(doc);
    expect(out).toContain('First.');
    expect(out).toContain('Second.');
  });

  it('escapes HTML entities in terms and descriptions', () => {
    const out = stringifyMarkdown(docWithDefinitionList('<script>alert(1)</script>', 'a & b < c'));
    // The markup must arrive as escaped TEXT, never as a live tag.
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out).not.toContain('<script>');
    expect(out).toContain('a &amp; b &lt; c');
  });
});

describe('extractPlainText table projection', () => {
  it('keeps cells and rows apart instead of fusing every cell into one word', () => {
    const table = parseMarkdown(
      '| Segment | Before | After |\n| --- | --- | --- |\n| West | 1,200 | 2,900 |\n| East | 980 | 2,100 |',
    ).children[0] as MarkdownTable;
    expect(extractPlainText(table)).toBe('Segment Before After\nWest 1,200 2,900\nEast 980 2,100');
  });
});

describe('extractPlainText hard breaks', () => {
  it('keeps a line apart at a hard break instead of fusing the words either side', () => {
    expect(extractPlainText(parseMarkdown('Line one  \nafter a break'))).toBe(
      'Line one\nafter a break',
    );
    expect(extractPlainText(parseMarkdown('Line one\\\nafter a break'))).toBe(
      'Line one\nafter a break',
    );
    // A soft break is already a newline in the text node itself.
    expect(extractPlainText(parseMarkdown('Line one\nafter a wrap'))).toBe(
      'Line one\nafter a wrap',
    );
  });
});

describe('extractPlainText and directive containers', () => {
  it('starts with the label', () => {
    expect(extractPlainText(parseMarkdown(':::details[More to read]\nInside.\n:::'))).toBe(
      'More to read\nInside.',
    );
  });
});

describe('extractPlainText and mentions', () => {
  it('reads a mention as the name every renderer shows', () => {
    expect(
      extractPlainText(parseMarkdown('Thanks @[Ann Lee](user:42), **@[Bo](person:bo)**!')),
    ).toBe('Thanks @Ann Lee, @Bo!');
  });

  it('keeps the name in titles, heading ids and the narration script', () => {
    const doc = markdownToDoc(
      parseMarkdown('# Notes for @[Ann Lee](user:42)\n\nAsk @[Bo](person:bo) first.\n'),
    );
    expect(doc.blocks[0].title).toBe('Notes for @Ann Lee');
    expect(doc.blocks[0].id).toBe('notes-for-ann-lee');
    expect(buildNarrationScript(doc).sourceText).toContain('Ask @Bo first.');
    expect(inferDocumentTitle(parseMarkdown('# @[Ann Lee](user:42)\n'))).toBe('@Ann Lee');
  });

  it('counts a paragraph that is only a mention as text', () => {
    expect(extractPlainText(parseMarkdown('- @[Ann Lee](user:42)\n- @[Bo](person:bo)\n'))).toBe(
      '@Ann Lee\n@Bo',
    );
  });
});

describe('extractPlainText and <br>', () => {
  it('reads a <br> in a table cell as a line break, as it reads a hard break', () => {
    const doc = parseMarkdown('| Notes |\n| --- |\n| second row<br>continued |\n');
    expect(extractPlainText(doc)).toContain('second row\ncontinued');
  });

  it('reads <br/> and <br /> the same way', () => {
    expect(isHtmlLineBreak('<br/>')).toBe(true);
    expect(isHtmlLineBreak('<BR />')).toBe(true);
    expect(isHtmlLineBreak('<b>')).toBe(false);
    expect(isHtmlLineBreak('<br data-x="1">')).toBe(false);
  });
});
