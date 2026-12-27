import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import type { MarkdownBlockNode, MarkdownDocument } from '@bendyline/squisq/markdown';
import type { Doc, Layer, Transition } from '@bendyline/squisq/schemas';
import {
  contrastRatio,
  THEMES,
  TRANSITION_TYPES,
  VIEWPORT_PRESETS,
} from '@bendyline/squisq/schemas';
import { extractPlainText, parseMarkdown } from '@bendyline/squisq/markdown';
import {
  buildPreviewDoc,
  expandDocBlocks,
  flattenRenderableBlocks,
  markdownToDoc,
  resolvePersistentLayers,
  resolveThemeForDoc,
} from '@bendyline/squisq/doc';
import {
  createPresentationPlan,
  PRESENTATION_KEY,
  serializePresentationPlan,
} from '@bendyline/squisq/transform';
import { docToPptx, markdownDocToPptx } from '../pptx/export';
import { pptxToMarkdownDoc } from '../pptx/import';
import { openPackage, getPartRelationships, getPartXml } from '../ooxml/reader';
import { NS_DRAWINGML, NS_PML, NS_PML_2010, NS_R } from '../ooxml/namespaces';
import { SLIDE_WIDTH } from '../pptx/styles';
import { pngOfSize } from './pngFixture';
import { zipPart } from './zipFixtures';

function docWithSecondSlideTransition(transition: Transition): MarkdownDocument {
  return {
    type: 'document',
    children: [
      {
        type: 'heading',
        depth: 2,
        children: [{ type: 'text', value: 'One' }],
      },
      {
        type: 'paragraph',
        children: [{ type: 'text', value: 'Intro' }],
      },
      {
        type: 'heading',
        depth: 2,
        children: [{ type: 'text', value: 'Two' }],
        attributes: {
          params: {
            transition: transition.type,
            ...(transition.duration !== undefined
              ? { transitionDuration: String(transition.duration) }
              : {}),
            ...(transition.direction ? { transitionDirection: transition.direction } : {}),
          },
          blockMeta: { transition },
        },
      },
      {
        type: 'paragraph',
        children: [{ type: 'text', value: 'Body' }],
      },
    ],
  };
}

function docWithAllTransitions(): MarkdownDocument {
  const children: MarkdownBlockNode[] = [
    {
      type: 'heading',
      depth: 2,
      children: [{ type: 'text', value: 'Transition Gallery' }],
    },
    {
      type: 'paragraph',
      children: [{ type: 'text', value: 'Intro slide before transition checks.' }],
    },
  ];

  for (const type of TRANSITION_TYPES) {
    const transition: Transition = { type, duration: 0.8 };
    children.push(
      {
        type: 'heading',
        depth: 2,
        children: [{ type: 'text', value: type }],
        attributes: {
          params: { transition: type, transitionDuration: '0.8' },
          blockMeta: { transition },
        },
      },
      {
        type: 'paragraph',
        children: [{ type: 'text', value: `Transition token: ${type}` }],
      },
    );
  }

  return { type: 'document', children };
}

describe('markdownDocToPptx transitions', () => {
  it('writes valid transition XML for every shared transition token', async () => {
    const pkg = await openPackage(await markdownDocToPptx(docWithAllTransitions()));

    for (let i = 0; i < TRANSITION_TYPES.length; i++) {
      const type = TRANSITION_TYPES[i];
      const slide = await getPartXml(pkg, `ppt/slides/slide${i + 2}.xml`);
      expect(slide, type).not.toBeNull();

      const transitions = slide!.getElementsByTagNameNS(NS_PML, 'transition');
      if (type === 'cut') {
        expect(transitions, type).toHaveLength(0);
        continue;
      }

      expect(transitions, type).toHaveLength(1);
      expect(transitions[0].getAttribute('spd'), type).toBe('med');

      const childElements = Array.from(transitions[0].childNodes).filter(
        (node): node is Element => node.nodeType === 1,
      );
      expect(childElements, type).toHaveLength(1);
      expect([NS_PML, NS_PML_2010], type).toContain(childElements[0].namespaceURI);

      if (childElements[0].namespaceURI === NS_PML_2010) {
        expect(slide!.documentElement.getAttribute('mc:Ignorable'), type).toContain('p14');
      }
    }
  });

  it('writes standard PresentationML transition XML', async () => {
    const md = docWithSecondSlideTransition({
      type: 'checkerboard',
      duration: 1.3,
      direction: 'vertical',
    });

    const pkg = await openPackage(await markdownDocToPptx(md));
    const slide = await getPartXml(pkg, 'ppt/slides/slide2.xml');
    const transition = slide!.getElementsByTagNameNS(NS_PML, 'transition')[0];
    const checker = transition.getElementsByTagNameNS(NS_PML, 'checker')[0];

    expect(transition.getAttribute('spd')).toBe('slow');
    expect(checker.getAttribute('dir')).toBe('vert');
  });

  it('writes PowerPoint 2010 transition XML when needed', async () => {
    const md = docWithSecondSlideTransition({ type: 'flash', duration: 0.4 });

    const pkg = await openPackage(await markdownDocToPptx(md));
    const slide = await getPartXml(pkg, 'ppt/slides/slide2.xml');
    const transition = slide!.getElementsByTagNameNS(NS_PML, 'transition')[0];
    const flash = transition.getElementsByTagNameNS(NS_PML_2010, 'flash')[0];

    expect(transition.getAttribute('spd')).toBe('fast');
    expect(flash).toBeDefined();
    expect(slide!.documentElement.getAttribute('mc:Ignorable')).toBe('p14');
  });
});

describe('PPTX transition direction', () => {
  it.each([
    ['pan', 'up', 'pan', 'u'],
    ['pan', 'right', 'pan', 'r'],
    ['reveal', 'right', 'reveal', 'r'],
    // PowerPoint cannot open a file whose reveal goes up or down.
    ['reveal', 'up', 'reveal', 'l'],
    ['wind', 'up', 'pan', null],
  ])('writes %s %s as %s dir=%s', async (type, direction, tag, dir) => {
    const markdown = `## One\n\nA\n\n## Two {[content transition=${type} transitionDirection=${direction}]}\n\nB`;
    const md = parseMarkdown(markdown);
    for (const bytes of [
      await markdownDocToPptx(md),
      await docToPptx(markdownToDoc(md), { includeCoverSlide: false }),
    ]) {
      const slide = (await getPartXml(await openPackage(bytes), 'ppt/slides/slide2.xml'))!;
      const child = slide.getElementsByTagNameNS(NS_PML_2010, tag)[0];
      expect(child).toBeDefined();
      expect(child!.getAttribute('dir')).toBe(dir);
    }
  });
});

describe('markdownDocToPptx slides', () => {
  const slideXml = async (markdown: string, options?: Parameters<typeof markdownDocToPptx>[1]) =>
    zipPart(await markdownDocToPptx(parseMarkdown(markdown), options), 'ppt/slides/slide1.xml');

  /** The boxes of the slide's text shapes and pictures, by name. */
  const boxes = (xml: string) =>
    [
      ...xml.matchAll(
        /<p:cNvPr id="\d+" name="([^"]+)".*?<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"/g,
      ),
    ].map(([, name, ...numbers]) => {
      const [x, y, width, height] = numbers.map(Number) as [number, number, number, number];
      return { name, x, y, width, height };
    });

  it('uses the whole width of the slide', async () => {
    const [title, body] = boxes(await slideXml('# Title\n\n- point'));
    for (const box of [title!, body!]) expect(box.x * 2 + box.width).toBe(SLIDE_WIDTH);
    expect(body!.width).toBeGreaterThan(SLIDE_WIDTH * 0.85);
  });

  it('prints no block tag', async () => {
    const xml = await slideXml(
      '## Results\n\nSales grew 40% {[statHighlight]}\n\n### Said\n\n{[quote]}\n\n> Good.',
    );
    expect(xml).toContain('Sales grew 40%');
    expect(xml).not.toContain('{[');
  });

  it('keeps the shape of a picture', async () => {
    const images = new Map([['p.png', pngOfSize(800, 1600).buffer]]);
    const [, picture] = boxes(await slideXml('# A\n\n![portrait](p.png)', { images }));
    expect(picture!.height / picture!.width).toBeCloseTo(2, 3);
  });

  it('sets several pictures beside each other, clear of the text', async () => {
    const images = new Map(
      ['a.png', 'b.png', 'c.png'].map((name) => [name, pngOfSize(1600, 900).buffer]),
    );
    const markdown = '# A\n\nSome text\n\n![a](a.png)\n\n![b](b.png)\n\n![c](c.png)';
    const all = boxes(await slideXml(markdown, { images }));
    expect(all.map((box) => box.name)).toEqual(['Title', 'Content', 'a', 'b', 'c']);
    all.forEach((one, index) => {
      expect(one.x + one.width).toBeLessThanOrEqual(SLIDE_WIDTH);
      for (const other of all.slice(index + 1)) {
        const apart =
          one.x + one.width <= other.x ||
          other.x + other.width <= one.x ||
          one.y + one.height <= other.y ||
          other.y + other.height <= one.y;
        expect(apart, `${one.name} overlaps ${other.name}`).toBe(true);
      }
    });
  });

  it('gives long text more room above a picture, and shrinks what still does not fit', async () => {
    const images = new Map([['p.png', pngOfSize(1600, 900).buffer]]);
    const deck = (body: string) => slideXml(`# A\n\n${body}\n\n![p](p.png)`, { images });
    const sentence = 'Every quarter the team writes down what it learned and what comes next. ';
    const scaleOf = (xml: string) => Number(/fontScale="(\d+)"/.exec(xml)?.[1] ?? 100000);

    const short = await deck(sentence);
    const long = await deck(sentence.repeat(10));
    const longer = await deck(sentence.repeat(30));
    const heights = [short, long, longer].map((xml) => boxes(xml)[1]!.height);
    expect(heights[1]).toBeGreaterThan(heights[0]!);
    expect(heights[2]).toBeGreaterThanOrEqual(heights[1]!);
    expect(scaleOf(short)).toBe(100000);
    expect(scaleOf(long)).toBe(100000);
    expect(scaleOf(longer)).toBeLessThan(80000);
    for (const xml of [short, long, longer]) {
      const [, text, picture] = boxes(xml);
      expect(text!.y + text!.height).toBeLessThan(picture!.y);
      expect(picture!.height).toBeGreaterThan(SLIDE_WIDTH / 12);
    }
  });

  it('raises and lowers letters in a title as in the body', async () => {
    expect(await slideXml('# H<sub>2</sub>O and m<sup>2</sup>')).toMatch(
      /baseline="-25000".*baseline="30000"/,
    );
  });

  it('draws a sub-heading in the title colour of the theme', async () => {
    const xml = await slideXml('## Slide\n\n### Part\n\nText', { themeId: 'documentary' });
    const colorOf = (text: string) =>
      new RegExp(
        `srgbClr val="(\\w+)"/></a:solidFill>(?:<a:latin[^>]*/>)?</a:rPr><a:t>${text}<`,
      ).exec(xml)?.[1];
    expect(colorOf('Part')).toBe(colorOf('Slide'));
    expect(colorOf('Part')).not.toBe(colorOf('Text'));
  });

  it('gives a second paragraph of a list item no number of its own', async () => {
    const markdown =
      '# A\n\n3. First\n\n   More about first\n\n4. Second\n\n   - Nested\n\n     More\n\n5. Third';
    const bytes = await markdownDocToPptx(parseMarkdown(markdown));
    expect(
      (await slideParagraphs(bytes)).map(({ text, bullet, level, startAt }) => [
        text,
        bullet,
        level,
        startAt,
      ]),
    ).toEqual([
      ['A', null, null, null],
      ['First', 'number', 0, '3'],
      ['More about first', null, 0, null],
      ['Second', 'number', 0, '4'],
      ['Nested', 'char', 1, null],
      ['More', null, 1, null],
      ['Third', 'number', 0, '5'],
    ]);
  });

  it('sets the body in the font and size the caller asks for', async () => {
    const options = { defaultFont: 'Garamond', defaultFontSize: 28 };
    for (const themeId of [undefined, 'documentary']) {
      const xml = await slideXml('# A\n\nText\n\n- one\n  - two', { themeId, ...options });
      const levels = [...xml.matchAll(/<a:lvl(\d)pPr.*?<a:defRPr sz="2800">.*?typeface="(\w+)"/g)];
      expect(levels.slice(0, 2).map((match) => [match[1], match[2]])).toEqual([
        ['1', 'Garamond'],
        ['2', 'Garamond'],
      ]);
    }
  });
});

describe('docToPptx font options', () => {
  it('sets body text in the font the caller asks for, and says that it sizes text itself', async () => {
    const warnings: string[] = [];
    const doc = markdownToDoc(parseMarkdown('## A\n\nSome body text.'));
    const xml = await zipPart(
      await docToPptx(doc, {
        includeCoverSlide: false,
        defaultFont: 'Garamond',
        defaultFontSize: 28,
        onWarning: (message) => warnings.push(message),
      }),
      'ppt/slides/slide1.xml',
    );
    expect(xml).toMatch(/typeface="Garamond"\/>(?:(?!<a:t>).)*<a:t>Some body text\./);
    expect(warnings).toEqual([expect.stringContaining('defaultFontSize')]);
  });
});

describe('markdownDocToPptx thematic breaks', () => {
  it('drops thematic breaks used redundantly before slide headings and reports them', async () => {
    const warnings: string[] = [];
    const source: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'heading',
          depth: 1,
          children: [{ type: 'text', value: 'One' }],
        },
        {
          type: 'paragraph',
          children: [{ type: 'text', value: 'First body' }],
        },
        { type: 'thematicBreak' },
        {
          type: 'heading',
          depth: 1,
          children: [{ type: 'text', value: 'Two' }],
        },
        {
          type: 'paragraph',
          children: [{ type: 'text', value: 'Second body' }],
        },
      ],
    };

    const pkg = await openPackage(
      await markdownDocToPptx(source, {
        slideBreak: 'h1',
        onWarning: (message) => warnings.push(message),
      }),
    );
    const firstSlide = await getPartXml(pkg, 'ppt/slides/slide1.xml');
    const secondSlide = await getPartXml(pkg, 'ppt/slides/slide2.xml');

    expect(firstSlide?.documentElement.textContent).not.toContain('─');
    expect(secondSlide).not.toBeNull();
    expect(warnings).toEqual([
      'PPTX export removed 1 redundant thematic break(s) immediately before slide headings. ' +
        'A heading already starts the next slide; omit --- unless a visible horizontal rule is intended.',
    ]);
  });

  it('renders an intentional mid-slide thematic break as an unbulleted visual rule', async () => {
    const source: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'heading',
          depth: 1,
          children: [{ type: 'text', value: 'One' }],
        },
        {
          type: 'paragraph',
          children: [{ type: 'text', value: 'Before' }],
        },
        { type: 'thematicBreak' },
        {
          type: 'paragraph',
          children: [{ type: 'text', value: 'After' }],
        },
      ],
    };

    const pkg = await openPackage(await markdownDocToPptx(source, { slideBreak: 'h1' }));
    const slide = await getPartXml(pkg, 'ppt/slides/slide1.xml');
    const rule = Array.from(slide!.getElementsByTagNameNS(NS_DRAWINGML, 'p')).find((paragraph) =>
      paragraph.textContent?.includes('─'),
    );

    expect(rule).toBeDefined();
    expect(rule!.getElementsByTagNameNS(NS_DRAWINGML, 'buNone')).toHaveLength(1);
    expect(rule!.getElementsByTagNameNS(NS_DRAWINGML, 'buChar')).toHaveLength(0);
  });
});

// ============================================
// Relationship ID Allocation (regression)
// ============================================

const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** A deck of `count` H2-delimited slides. */
function deckOf(count: number): MarkdownDocument {
  const children: MarkdownBlockNode[] = [];
  for (let i = 0; i < count; i++) {
    children.push({
      type: 'heading',
      depth: 2,
      children: [{ type: 'text', value: `Slide ${i + 1}` }],
    });
    children.push({ type: 'paragraph', children: [{ type: 'text', value: `Body ${i + 1}` }] });
  }
  return { type: 'document', children };
}

async function relsOf(bytes: ArrayBuffer, path: string): Promise<Element[]> {
  const pkg = await openPackage(bytes);
  const xml = await getPartXml(pkg, path);
  expect(xml, `expected ${path} to exist`).toBeTruthy();
  return Array.from(xml!.getElementsByTagNameNS(REL_NS, 'Relationship'));
}

describe('markdownDocToPptx lists and links', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it('marks task items with their boxes and starts a numbered list at its number', async () => {
    const pkg = await openPackage(
      await markdownDocToPptx(parseMarkdown('- [x] done\n- [ ] open\n- plain\n\n4. four\n5. five')),
    );
    const slide = (await getPartXml(pkg, 'ppt/slides/slide1.xml'))!;
    const bullets = [...slide.getElementsByTagNameNS(NS_DRAWINGML, 'buChar')];
    expect(bullets.map((bullet) => bullet.getAttribute('char'))).toEqual(['☑', '☐', '•']);
    const numbers = [...slide.getElementsByTagNameNS(NS_DRAWINGML, 'buAutoNum')];
    expect(numbers.map((number) => number.getAttribute('startAt'))).toEqual(['4', '4']);
  });

  it('keeps the link of formatted text, a title and a picture', async () => {
    const pkg = await openPackage(
      await markdownDocToPptx(
        parseMarkdown(
          '# See [the *report*](https://example.com/title)\n\n' +
            'Read [**bold** `code` ~~old~~ plain](https://example.com/body) and more.\n\n' +
            '[![Logo](logo.png)](https://example.com/picture)',
        ),
        { images: new Map([['logo.png', PNG.buffer]]) },
      ),
    );
    const slide = (await getPartXml(pkg, 'ppt/slides/slide1.xml'))!;
    const targets = new Map(
      (await getPartRelationships(pkg, 'ppt/slides/slide1.xml')).map((rel) => [rel.id, rel.target]),
    );
    const linkOf = (element: Element): string | undefined => {
      const click = element.getElementsByTagNameNS(NS_DRAWINGML, 'hlinkClick')[0];
      return click && targets.get(click.getAttributeNS(NS_R, 'id')!);
    };
    const runs = [...slide.getElementsByTagNameNS(NS_DRAWINGML, 'r')].map((run) => [
      run.getElementsByTagNameNS(NS_DRAWINGML, 't')[0]!.textContent,
      linkOf(run),
    ]);
    const title = 'https://example.com/title';
    const body = 'https://example.com/body';
    expect(runs).toEqual([
      ['See ', undefined],
      ['the ', title],
      ['report', title],
      ['Read ', undefined],
      ['bold', body],
      [' ', body],
      ['code', body],
      [' ', body],
      ['old', body],
      [' plain', body],
      [' and more.', undefined],
    ]);
    const picture = slide.getElementsByTagNameNS(NS_PML, 'pic')[0]!;
    expect(linkOf(picture)).toBe('https://example.com/picture');
  });

  it.each([undefined, ...Object.keys(THEMES)])(
    'gives links a legible color (theme %s)',
    async (themeId) => {
      const pkg = await openPackage(
        await markdownDocToPptx(
          parseMarkdown('# A [title](https://a.test)\n\nA [link](https://b.test)'),
          {
            themeId,
          },
        ),
      );
      const slide = (await getPartXml(pkg, 'ppt/slides/slide1.xml'))!;
      const colorIn = (element: Element | undefined) =>
        element?.getElementsByTagNameNS(NS_DRAWINGML, 'srgbClr')[0]?.getAttribute('val');
      const background = colorIn(slide.getElementsByTagNameNS(NS_PML, 'bg')[0]) ?? 'FFFFFF';
      const clicks = [...slide.getElementsByTagNameNS(NS_DRAWINGML, 'hlinkClick')];
      expect(clicks).toHaveLength(2);
      // PowerPoint would paint every link in the theme's own link color without this.
      for (const click of clicks) {
        expect(click.getElementsByTagNameNS('*', 'hlinkClr')[0]?.getAttribute('val')).toBe('tx');
      }
      const theme = (await getPartXml(pkg, 'ppt/theme/theme1.xml'))!;
      const linkColors = [
        colorIn(clicks[1]!.parentNode as Element),
        colorIn(theme.getElementsByTagNameNS(NS_DRAWINGML, 'hlink')[0]),
      ];
      for (const color of linkColors) {
        expect(contrastRatio(`#${color}`, `#${background}`)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it('gives a reference-style link its target', async () => {
    const markdown = 'See [the guide][g].\n\n[g]: https://example.com/guide';
    const pkg = await openPackage(await markdownDocToPptx(parseMarkdown(markdown)));
    const targets = (await getPartRelationships(pkg, 'ppt/slides/slide1.xml')).map(
      (rel) => rel.target,
    );
    expect(targets).toContain('https://example.com/guide');
  });
});

describe('markdownDocToPptx bullets', () => {
  const MARKDOWN =
    '# Slide\n\nPlain words.\n\n### Part\n\n> A quote.\n\n```\ncode\n```\n\n' +
    '| a | b |\n| --- | --- |\n| c | d |\n\n- item\n\n  ```\n  its code\n  ```\n\n' +
    '  - inner\n\n    > its quote\n\n1. first';

  it('has them on list items only', async () => {
    const back = await pptxToMarkdownDoc(await markdownDocToPptx(parseMarkdown(MARKDOWN)));
    const items = back.children.flatMap((node) => (node.type === 'list' ? node.children : []));
    expect(items.map((item) => extractPlainText(item))).toEqual(['item', 'inner', 'first']);
    const plain = back.children.filter((node) => node.type === 'paragraph');
    expect(plain.map((node) => extractPlainText(node))).toEqual([
      'Plain words.',
      'Part',
      'A quote.',
      'code',
      'a  |  b',
      'c  |  d',
      'its code',
      'its quote',
    ]);
  });

  it('sets the blocks of a list item in to where its text starts', async () => {
    const bytes = await markdownDocToPptx(parseMarkdown(MARKDOWN));
    const slide = await getPartXml(await openPackage(bytes), 'ppt/slides/slide1.xml');
    const margins = Object.fromEntries(
      Array.from(slide!.getElementsByTagNameNS(NS_DRAWINGML, 'p'), (paragraph) => [
        paragraph.textContent,
        paragraph.getElementsByTagNameNS(NS_DRAWINGML, 'pPr')[0]?.getAttribute('marL') ?? null,
      ]),
    );
    expect(margins).toMatchObject({ code: null, 'A quote.': '457200' });
    expect(margins['its code']).toBe(margins['item']);
    expect(Number(margins['its quote'])).toBe(Number(margins['inner']) + 457200);
  });
});

describe('markdownDocToPptx directive containers', () => {
  it('keeps the content of a container, with its label as a bold line', async () => {
    const markdown =
      'Before.\n\n:::details[Ending]\nThe **end**.\n\n- one\n:::\n\n' +
      '- item\n\n  :::note-to-self\n  Nested.\n  :::\n\n' +
      ':::docx-header\nRunning header.\n:::';
    const bytes = await markdownDocToPptx(parseMarkdown(markdown));
    expect((await slideParagraphs(bytes)).map(({ text, bullet }) => [text, bullet])).toEqual([
      ['Before.', null],
      ['Ending', null],
      ['The end.', null],
      ['one', 'char'],
      ['item', 'char'],
      ['Nested.', null],
    ]);
    const slide = (await getPartXml(await openPackage(bytes), 'ppt/slides/slide1.xml'))!;
    const bold = [...slide.getElementsByTagNameNS(NS_DRAWINGML, 'r')]
      .filter((run) => run.getElementsByTagNameNS(NS_DRAWINGML, 'rPr')[0]?.getAttribute('b'))
      .map((run) => run.textContent);
    expect(bold).toEqual(['Ending', 'end']);
  });
});

describe('docToPptx with a saved presentation', () => {
  const SOURCE =
    '# Start with an idea\n\nWrite a few bullet points. Build a clear story.[^note]\n\n' +
    '## Keep your voice\n\nNarration runs locally. Turn the text into a video.\n\n' +
    '[^note]: From the handbook.';

  /** The deck's slide count and warnings, for `text` with the plan made from {@link SOURCE}. */
  async function exported(text: string, plan?: string) {
    const parsed = parseMarkdown(text);
    parsed.frontmatter = {
      ...parsed.frontmatter,
      [PRESENTATION_KEY]:
        plan ??
        serializePresentationPlan(createPresentationPlan(markdownToDoc(parseMarkdown(SOURCE)))),
    };
    const warnings: string[] = [];
    await docToPptx(markdownToDoc(parsed), { onWarning: (message) => warnings.push(message) });
    return warnings;
  }

  it('says so when the presentation no longer fits the text, or cannot be read', async () => {
    expect(await exported(SOURCE)).toEqual([]);
    expect(await exported(SOURCE.replace('clear story', 'short story'))).toEqual([
      expect.stringMatching(/sections as written.*text has changed/),
    ]);
    expect(await exported(SOURCE, 'not a plan')).toEqual([
      expect.stringMatching(/sections as written.*presentation is invalid/),
    ]);
  });
});

describe('PPTX relationship ID allocation', () => {
  const SLIDES = 120;

  it('emits unique relationship Ids in presentation.xml.rels for a 120-slide deck', async () => {
    const bytes = await markdownDocToPptx(deckOf(SLIDES));
    const rels = await relsOf(bytes, 'ppt/_rels/presentation.xml.rels');

    const ids = rels.map((r) => r.getAttribute('Id')!);
    // The real bug: slides used rId1..N while slideMaster/theme were hardcoded
    // to rId100/rId101, so a 100-slide deck emitted a duplicate rId100 and
    // PowerPoint rejected the file outright.
    const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(duplicates).toEqual([]);

    expect(rels.filter((r) => r.getAttribute('Type') === `${OFFICE_REL}/slide`)).toHaveLength(
      SLIDES,
    );
  });

  it('resolves the slideMaster and theme rels alongside 120 slide rels', async () => {
    const bytes = await markdownDocToPptx(deckOf(SLIDES));
    const rels = await relsOf(bytes, 'ppt/_rels/presentation.xml.rels');
    const byType = (t: string) =>
      rels.filter((r) => r.getAttribute('Type') === `${OFFICE_REL}/${t}`);

    const master = byType('slideMaster');
    expect(master).toHaveLength(1);
    expect(master[0]!.getAttribute('Target')).toBe('slideMasters/slideMaster1.xml');

    const theme = byType('theme');
    expect(theme).toHaveLength(1);
    expect(theme[0]!.getAttribute('Target')).toBe('theme/theme1.xml');
  });

  it('points presentation.xml sldMasterId/sldId at declared relationships', async () => {
    const bytes = await markdownDocToPptx(deckOf(SLIDES));
    const pkg = await openPackage(bytes);
    const presentation = await getPartXml(pkg, 'ppt/presentation.xml');
    const declared = new Set(
      (await relsOf(bytes, 'ppt/_rels/presentation.xml.rels')).map((r) => r.getAttribute('Id')!),
    );

    const masterId = presentation!
      .getElementsByTagNameNS(NS_PML, 'sldMasterId')[0]!
      .getAttributeNS(OFFICE_REL, 'id');
    expect(masterId).toBeTruthy();
    expect(declared.has(masterId!)).toBe(true);

    const sldIds = Array.from(presentation!.getElementsByTagNameNS(NS_PML, 'sldId'));
    expect(sldIds).toHaveLength(SLIDES);
    const dangling = sldIds
      .map((el) => el.getAttributeNS(OFFICE_REL, 'id')!)
      .filter((id) => !declared.has(id));
    expect(dangling).toEqual([]);
  });

  it('keeps each slide part rels unique, layout included', async () => {
    const bytes = await markdownDocToPptx(deckOf(3));
    for (let i = 1; i <= 3; i++) {
      const rels = await relsOf(bytes, `ppt/slides/_rels/slide${i}.xml.rels`);
      const ids = rels.map((r) => r.getAttribute('Id')!);
      expect(new Set(ids).size).toBe(ids.length);
      expect(
        rels.filter((r) => r.getAttribute('Type') === `${OFFICE_REL}/slideLayout`),
      ).toHaveLength(1);
    }
  });
});

// ============================================
// Slideshow parity (Doc -> PPTX)
// ============================================

const SLIDESHOW_CORPUS: Doc[] = [
  {
    articleId: 'narrative-list',
    duration: 65,
    audio: {
      segments: [{ src: '', name: 'preview', duration: 65, startTime: 0 }],
    },
    startBlock: { title: 'Narrative List', subtitle: 'A managed cover' },
    blocks: [
      {
        id: 'opening',
        template: 'sectionHeader',
        title: 'Opening',
        startTime: 0,
        duration: 5,
        audioSegment: 0,
      },
      {
        id: 'long-list',
        template: 'list',
        title: 'Seven considerations',
        items: [
          'Scope and ownership',
          'Compatibility and upgrades',
          'Security boundaries',
          'Performance budgets',
          'Testing and observability',
          'Documentation freshness',
          'Release readiness',
        ],
        startTime: 5,
        duration: 60,
        audioSegment: 0,
      },
    ],
  } as unknown as Doc,
  {
    articleId: 'data-table',
    duration: 35,
    audio: {
      segments: [{ src: '', name: 'preview', duration: 35, startTime: 0 }],
    },
    blocks: [
      {
        id: 'table',
        template: 'dataTable',
        title: 'Risk register',
        headers: ['Risk', 'Likelihood', 'Mitigation'],
        rows: [
          ['Version drift', 'High', 'Pin and verify'],
          ['Flaky capture', 'Medium', 'Deterministic fixtures'],
          ['Scope growth', 'High', 'Vertical slices'],
        ],
        startTime: 0,
        duration: 35,
        audioSegment: 0,
      },
    ],
  } as unknown as Doc,
  {
    articleId: 'mixed-cards',
    duration: 30,
    audio: {
      segments: [{ src: '', name: 'preview', duration: 30, startTime: 0 }],
    },
    blocks: [
      {
        id: 'stat',
        template: 'statHighlight',
        stat: '42%',
        description: 'Representative metric',
        startTime: 0,
        duration: 15,
        audioSegment: 0,
      },
      {
        id: 'quote',
        template: 'quote',
        quote: 'A representative quotation.',
        attribution: 'Sample corpus',
        startTime: 15,
        duration: 15,
        audioSegment: 0,
      },
    ],
  } as unknown as Doc,
];

async function pptxSlideCount(bytes: ArrayBuffer): Promise<number> {
  const pkg = await openPackage(bytes);
  const presentation = await getPartXml(pkg, 'ppt/presentation.xml');
  expect(presentation).not.toBeNull();
  return presentation!.getElementsByTagNameNS(NS_PML, 'sldId').length;
}

function namedShape(slide: Document, name: string): Element {
  const shape = Array.from(slide.getElementsByTagNameNS(NS_PML, 'sp')).find((candidate) =>
    Array.from(candidate.getElementsByTagNameNS(NS_PML, 'cNvPr')).some(
      (properties) => properties.getAttribute('name') === name,
    ),
  );
  expect(shape, `expected shape ${name}`).toBeDefined();
  return shape!;
}

describe('PPTX template text geometry', () => {
  it('reserves room beyond the CSS line box for title and subtitle text boxes', async () => {
    const doc = {
      articleId: 'display-type-metrics',
      duration: 5,
      audio: {
        segments: [{ src: '', name: 'preview', duration: 5, startTime: 0 }],
      },
      blocks: [
        {
          id: 'display-title',
          template: 'title',
          title: 'DocBlocks: one Markdown file, many finished forms',
          subtitle: 'Local-first writing for pages, documents, slideshows, and video',
          startTime: 0,
          duration: 5,
          audioSegment: 0,
        },
      ],
    } as unknown as Doc;

    const pkg = await openPackage(
      await docToPptx(doc, { themeId: 'warm-earth', includeCoverSlide: false }),
    );
    const slide = await getPartXml(pkg, 'ppt/slides/slide1.xml');
    expect(slide).not.toBeNull();

    for (const name of ['title', 'subtitle']) {
      const shape = namedShape(slide!, name);
      const extent = shape.getElementsByTagNameNS(NS_DRAWINGML, 'ext')[0];
      const runProperties = shape.getElementsByTagNameNS(NS_DRAWINGML, 'rPr')[0];
      const lineSpacing = shape.getElementsByTagNameNS(NS_DRAWINGML, 'spcPct')[0];
      expect(extent, `${name} extent`).toBeDefined();
      expect(runProperties, `${name} run properties`).toBeDefined();
      expect(lineSpacing, `${name} line spacing`).toBeDefined();

      // One canvas px is half a point, and `lnSpc` is a fraction of Office's
      // ~1.2em single spacing; Office's first ascent and last descent need
      // room past the CSS line box or a no-autofit box clips display type.
      const heightPx =
        (Number(extent!.getAttribute('cy')) / 6_858_000) * VIEWPORT_PRESETS.landscape.height;
      const fontSizePx = Number(runProperties!.getAttribute('sz')) / 50;
      const cssLineHeight = (Number(lineSpacing!.getAttribute('val')) / 100_000) * 1.2;
      expect(heightPx, `${name} height`).toBeGreaterThanOrEqual(
        fontSizePx * (cssLineHeight + 0.3) - 1,
      );
    }
  });
});

describe('docToPptx slideshow parity', () => {
  it('writes one slide per authored block, and the cover, in every built-in theme', async () => {
    const expected = [3, 1, 2];
    for (const [index, source] of SLIDESHOW_CORPUS.entries()) {
      for (const themeId of Object.keys(THEMES)) {
        const actual = await pptxSlideCount(await docToPptx({ ...source, themeId }, { themeId }));
        expect(actual, `${source.articleId} / ${themeId}`).toBe(expected[index]);
      }
    }
  });

  it('keeps a long single block as one slide instead of repeated pacing copies', async () => {
    // Regression: a single content block whose scheduled duration exceeds the
    // ~20s pacing threshold used to be cloned into ceil(duration / 20) identical
    // slides (a long prose doc exported as ~18 duplicates). That split is timed-
    // video pacing; a .pptx must keep one authored slide as one slide.
    const longSingleBlock = {
      articleId: 'long-single-block',
      duration: 120,
      audio: { segments: [{ src: '', name: 'preview', duration: 120, startTime: 0 }] },
      blocks: [
        {
          id: 'essay',
          template: 'quote',
          quote: 'A single long passage that pacing would have spread across many slides.',
          attribution: 'Regression',
          startTime: 0,
          duration: 120,
          audioSegment: 0,
        },
      ],
    } as unknown as Doc;

    const count = await pptxSlideCount(
      await docToPptx(longSingleBlock, { themeId: 'documentary' }),
    );
    expect(count).toBe(1);
  });

  it('honors the managed-cover setting without changing expanded block parity', async () => {
    const doc = SLIDESHOW_CORPUS[0]!;
    const withCover = await pptxSlideCount(await docToPptx(doc, { themeId: 'documentary' }));
    const withoutCover = await pptxSlideCount(
      await docToPptx(doc, { themeId: 'documentary', includeCoverSlide: false }),
    );
    expect(withCover).toBe(withoutCover + 1);
    // The document's setting takes every word the player takes.
    for (const setting of ['hide', 'hidden', 'off', false]) {
      const hidden = { ...doc, frontmatter: { 'squisq-cover-slide': setting } };
      expect(await pptxSlideCount(await docToPptx(hidden)), String(setting)).toBe(withoutCover);
    }
  });

  it('uses the same 16:9 canvas as the landscape slideshow viewport', async () => {
    const bytes = await docToPptx(SLIDESHOW_CORPUS[2]!, { themeId: 'documentary' });
    const pkg = await openPackage(bytes);
    const presentation = await getPartXml(pkg, 'ppt/presentation.xml');
    const size = presentation!.getElementsByTagNameNS(NS_PML, 'sldSz')[0]!;
    expect(size.getAttribute('cx')).toBe('12192000');
    expect(size.getAttribute('cy')).toBe('6858000');
    expect(size.getAttribute('type')).toBe('screen16x9');
  });

  it('exports the initial ten-row view of a scrollable data table', async () => {
    const rows = Array.from({ length: 12 }, (_, index) => [
      index === 9 ? 'VISIBLE_TENTH_ROW' : index === 10 ? 'HIDDEN_ELEVENTH_ROW' : `Row ${index + 1}`,
      String(index + 1),
    ]);
    const doc = {
      articleId: 'large-table-window',
      duration: 5,
      audio: { segments: [{ src: '', name: 'preview', duration: 5, startTime: 0 }] },
      blocks: [
        {
          id: 'table',
          template: 'dataTable',
          title: 'Large table',
          headers: ['Name', 'Value'],
          rows,
          startTime: 0,
          duration: 5,
          audioSegment: 0,
        },
      ],
    } as unknown as Doc;

    const [slideText] = await pptxSlideTexts(await docToPptx(doc, { includeCoverSlide: false }));
    expect(slideText).toContain('VISIBLE_TENTH_ROW');
    expect(slideText).not.toContain('HIDDEN_ELEVENTH_ROW');
  });
});

// ============================================
// Markdown-authored parity
// ============================================

/** Concatenated `<a:t>` text of every slide, in slide order. */
async function pptxSlideTexts(bytes: ArrayBuffer): Promise<string[]> {
  const pkg = await openPackage(bytes);
  const presentation = await getPartXml(pkg, 'ppt/presentation.xml');
  const count = presentation!.getElementsByTagNameNS(NS_PML, 'sldId').length;
  const texts: string[] = [];
  for (let index = 1; index <= count; index++) {
    const slide = await getPartXml(pkg, `ppt/slides/slide${index}.xml`);
    const runs = slide!.getElementsByTagNameNS(NS_DRAWINGML, 't');
    texts.push(Array.from(runs, (run) => run.textContent ?? '').join(' '));
  }
  return texts;
}

/** The slide sequence the player renders for the same markdown. */
function slideshowBlocks(doc: Doc) {
  const theme = resolveThemeForDoc(doc, doc.themeId);
  const projected = buildPreviewDoc(doc);
  return expandDocBlocks(flattenRenderableBlocks(projected.blocks), {
    viewport: VIEWPORT_PRESETS.landscape,
    persistentLayers: resolvePersistentLayers({ persistentLayers: doc.persistentLayers }, theme),
    theme,
    customTemplates: doc.customTemplates,
  });
}

describe('docToPptx markdown-authored parity', () => {
  it('uses the same image slides as the player before and after adding a document take', async () => {
    const markdown =
      '## Field notes {[diagram]}\n\n### East\n\n![East](east.png)\n\n### West\n\n## Summary {[content]}\n\nClosing notes.';
    const ordinary = markdownToDoc(parseMarkdown(markdown));
    const narrated = markdownToDoc(
      parseMarkdown(`{[audio src=take.webm anchor=document]}\n\n${markdown}`),
    );
    const authoredIds = ['field-notes', 'summary'];
    const slideIds = (doc: Doc) => buildPreviewDoc(doc).blocks.map((block) => block.id);
    const exportSlides = async (doc: Doc) =>
      pptxSlideTexts(await docToPptx(doc, { includeCoverSlide: false }));

    expect(slideIds(ordinary)).toEqual([...authoredIds, 'img-interleave-0']);
    expect(await exportSlides(ordinary)).toHaveLength(3);
    expect(slideIds(narrated)).toEqual(authoredIds);
    expect(await exportSlides(narrated)).toEqual([
      expect.stringContaining('Field notes'),
      expect.stringContaining('Summary'),
    ]);
  });

  it('emits one slide per authored block when slides are deeper than H2', async () => {
    // Regression: the export ran the semantic Markdown path, which starts a new
    // slide only at H1/H2. A deck whose sampler slides are `###` headings lost
    // every one of them into the parent section — the About sample exported 17
    // slides where the slideshow showed 23 plus a cover.
    const markdown = [
      '# Deck {[title]}',
      '',
      'Opening prose.',
      '',
      '## Sampler {[sectionHeader]}',
      '',
      'Intro to the sampler.',
      '',
      '### Stat {[statHighlight stat="42%"]}',
      '',
      'A measured thing.',
      '',
      '### Quote {[quote]}',
      '',
      '> Something quotable.',
      '',
      '### Definition {[definitionCard]}',
      '',
      'A defined thing.',
      '',
      '## Close {[sectionHeader]}',
      '',
      'Wrapping up.',
    ].join('\n');

    const doc = markdownToDoc(parseMarkdown(markdown), { articleId: 'deep-headings' });
    const authored = flattenRenderableBlocks(doc.blocks).length;
    expect(authored).toBe(6);

    const count = await pptxSlideCount(await docToPptx(doc, { includeCoverSlide: false }));
    expect(count).toBe(authored);
    expect(count).toBe(slideshowBlocks(doc).length);
  });

  it('keeps the managed cover as slide 1, matching the slideshow cover', async () => {
    const doc = markdownToDoc(
      parseMarkdown('# Deck {[title]}\n\nOpening prose.\n\n## Next\n\nMore.'),
      {
        articleId: 'cover-parity',
      },
    );
    expect(doc.startBlock).toBeDefined();
    const count = await pptxSlideCount(await docToPptx(doc));
    expect(count).toBe(slideshowBlocks(doc).length + 1);
  });

  it('draws the cover as slide 1 when that slide would only repeat it', async () => {
    const doc = markdownToDoc(
      parseMarkdown('# Video review\n\nA clear opening sentence.\n\n## Next\n\nMore.'),
      { articleId: 'cover-repeat' },
    );
    const texts = await pptxSlideTexts(await docToPptx(doc));

    expect(texts).toHaveLength(slideshowBlocks(doc).length);
    expect(texts[0]).toContain('Video review');
    expect(texts[0]).toContain('A clear opening sentence.');
    expect(texts.slice(1).join(' ')).not.toContain('Video review');
  });

  it('does the same for the slideshow projection hosts export', async () => {
    // DocBlocks hands the exporter `buildPreviewDoc(doc)`, whose slides no
    // longer carry their headings; the deck opened with the same slide twice.
    const doc = markdownToDoc(
      parseMarkdown('# Video review\n\nA clear opening sentence.\n\n## Next\n\nMore.'),
      { articleId: 'cover-repeat-projected' },
    );
    const texts = await pptxSlideTexts(await docToPptx(buildPreviewDoc(doc)));

    expect(texts).toHaveLength(slideshowBlocks(doc).length);
    expect(texts[0]).toContain('Video review');
    expect(texts.slice(1).join(' ')).not.toContain('Video review');
  });

  it('keeps the body prose of headings that carry no template annotation', async () => {
    // The visual path renders an unannotated heading through `sectionHeader`,
    // which draws the heading alone. Running the doc through the slideshow
    // projection first promotes those blocks to `content` so the deck keeps the
    // prose the semantic exporter always preserved.
    const doc = markdownToDoc(
      parseMarkdown(
        '# Title\n\nOpening prose.\n\n## Section A\n\nBody of section A.\n\n- one\n- two',
      ),
      { articleId: 'unannotated', generateCoverBlock: false },
    );
    const texts = await pptxSlideTexts(await docToPptx(doc));
    expect(texts.join('\n')).toContain('Body of section A.');
    expect(texts.join('\n')).toContain('Opening prose.');
  });

  it('renders full-bleed quote text rather than an empty slide', async () => {
    // `fullBleedQuote` takes `text`, not `quote`. The projection used to emit
    // the wrong key, so the template's only text layer came out empty.
    const doc = markdownToDoc(
      parseMarkdown('## One Line {[fullBleedQuote]}\n\nSometimes a single line is enough.'),
      { articleId: 'full-bleed', generateCoverBlock: false },
    );
    const texts = await pptxSlideTexts(await docToPptx(doc));
    expect(texts.join('\n')).toContain('Sometimes a single line is enough.');
  });

  it('keeps every authored slide when the doc carries narration audio', async () => {
    // Narration pacing merges sub-5s blocks into their predecessor so timed
    // playback does not flash slides. A .pptx advances by click, so that merge
    // is pure content loss — `mergeShortBlocks: false` keeps the deck complete.
    const narrated = {
      articleId: 'narrated',
      duration: 30,
      audio: { segments: [{ src: 'audio/take.webm', name: 'take', duration: 30, startTime: 0 }] },
      blocks: Array.from({ length: 8 }, (_, index) => ({
        id: `beat-${index}`,
        template: 'quote',
        quote: `Beat ${index}`,
        startTime: index * 2,
        duration: 2,
        audioSegment: 0,
      })),
    } as unknown as Doc;

    const count = await pptxSlideCount(await docToPptx(narrated, { includeCoverSlide: false }));
    expect(count).toBe(8);
  });
});

// ============================================
// Native lists
// ============================================

interface ExportedParagraph {
  shape: string;
  text: string;
  bullet: 'char' | 'number' | null;
  level: number | null;
  startAt: string | null;
  size: string | null;
  /** `spcBef` in hundredths of a point, when the paragraph has it. */
  spaceBefore: number | null;
}

/** Every paragraph of one exported slide, with its shape name and bullet facts. */
async function slideParagraphs(bytes: ArrayBuffer, index = 1): Promise<ExportedParagraph[]> {
  const slide = await getPartXml(await openPackage(bytes), `ppt/slides/slide${index}.xml`);
  return Array.from(slide!.getElementsByTagNameNS(NS_PML, 'sp')).flatMap((shape) => {
    const name = shape.getElementsByTagNameNS(NS_PML, 'cNvPr')[0]?.getAttribute('name') ?? '';
    return Array.from(shape.getElementsByTagNameNS(NS_DRAWINGML, 'p'), (paragraph) => {
      const pPr = paragraph.getElementsByTagNameNS(NS_DRAWINGML, 'pPr')[0];
      const autoNum = paragraph.getElementsByTagNameNS(NS_DRAWINGML, 'buAutoNum')[0];
      const char = paragraph.getElementsByTagNameNS(NS_DRAWINGML, 'buChar')[0];
      return {
        shape: name,
        text: Array.from(
          paragraph.getElementsByTagNameNS(NS_DRAWINGML, 't'),
          (run) => run.textContent ?? '',
        ).join(''),
        bullet: autoNum ? ('number' as const) : char ? ('char' as const) : null,
        level: pPr?.hasAttribute('lvl') ? Number(pPr.getAttribute('lvl')) : null,
        startAt: autoNum?.getAttribute('startAt') ?? null,
        size: paragraph.getElementsByTagNameNS(NS_DRAWINGML, 'rPr')[0]?.getAttribute('sz') ?? null,
        spaceBefore: (() => {
          const points = paragraph
            .getElementsByTagNameNS(NS_DRAWINGML, 'spcBef')[0]
            ?.getElementsByTagNameNS(NS_DRAWINGML, 'spcPts')[0];
          return points ? Number(points.getAttribute('val')) : null;
        })(),
      };
    });
  });
}

describe('docToPptx native lists', () => {
  it('writes no start number that the file format does not allow', async () => {
    const markdown = '## Codes\n\nThe codes.\n\n- First\n- Second\n\n99999. far\n100000. farther';
    const doc = markdownToDoc(parseMarkdown(markdown), {
      articleId: 'high-numbers',
      generateCoverBlock: false,
    });
    for (const bytes of [
      await docToPptx(doc, { includeCoverSlide: false }),
      await markdownDocToPptx(parseMarkdown(markdown)),
    ]) {
      const items = (await slideParagraphs(bytes)).filter(({ text }) => text.startsWith('far'));
      expect(items.map(({ bullet, startAt }) => [bullet, startAt])).toEqual([
        ['number', null],
        ['number', null],
      ]);
    }
  });

  it('writes content-body list items as PowerPoint bullets, not bullet characters', async () => {
    // Regression: the content template's body reached PowerPoint as lines
    // beginning with a typed `• `, so they were not a list (no hanging
    // indent, no list formatting) once opened in an Office app.
    const doc = markdownToDoc(
      parseMarkdown(
        '## Local AI driven\n\nAn opening paragraph.\n\n- First\n  - Nested\n- Second\n\n3. Third\n4. Fourth',
      ),
      { articleId: 'content-bullets', generateCoverBlock: false },
    );
    const body = (await slideParagraphs(await docToPptx(doc, { includeCoverSlide: false }))).filter(
      (paragraph) => paragraph.shape === 'body',
    );

    expect(body.map(({ text, bullet, level, startAt }) => [text, bullet, level, startAt])).toEqual([
      ['An opening paragraph.', null, null, null],
      ['First', 'char', 0, null],
      ['Nested', 'char', 1, null],
      ['Second', 'char', 0, null],
      // Every item of a run that does not start at 1 repeats `startAt`:
      // PowerPoint starts a new run at any change in numbering attributes.
      ['Third', 'number', 0, '3'],
      ['Fourth', 'number', 0, '3'],
    ]);
    expect(body.some((paragraph) => /^\s*(•|\d+\.)\s/.test(paragraph.text))).toBe(false);

    // The blank line between blocks is the player's block margin, not an
    // empty paragraph: 0.4em after a paragraph, 0.7em after a list.
    const size = Number(body[0]!.size);
    const gaps = Object.fromEntries(body.map(({ text, spaceBefore }) => [text, spaceBefore]));
    expect(gaps.First).toBeCloseTo(size * 0.4, -1);
    expect(gaps.Third).toBeCloseTo(size * 0.7, -1);
    expect(gaps.Nested).toBeNull();
    expect(gaps.Fourth).toBeNull();
  });

  it('exports a list-template slide as one text box with uniform bullets', async () => {
    // Regression: the list template draws each item as a marker layer beside
    // a body layer (a hanging indent in SVG). Exported layer by layer that was
    // a separate shape per marker and per item, and each item shape shrank
    // its font on its own, so the items came out in different sizes.
    const doc = markdownToDoc(
      parseMarkdown(
        [
          '## Products {[list]}',
          '',
          '- Gezel - multi-agent platform and harness focused on making it easy to use local AI to its fullest. Gezel is a machine-level service that orchestrates agentic workloads, with app, CLI, and API',
          '- DocBlocks - content editor application that integrates local AI for content editing tasks.',
          '- Qualla - an attempt to tell more historical stories from all around the world.',
        ].join('\n'),
      ),
      { articleId: 'list-bullets', generateCoverBlock: false },
    );
    const paragraphs = await slideParagraphs(await docToPptx(doc, { includeCoverSlide: false }));

    expect(paragraphs.some((paragraph) => /^item-\d+/.test(paragraph.shape))).toBe(false);
    const items = paragraphs.filter((paragraph) => paragraph.shape === 'list-items');
    expect(items.map((item) => item.text.split(' - ')[0])).toEqual([
      'Gezel',
      'DocBlocks',
      'Qualla',
    ]);
    expect(items.every((item) => item.bullet === 'char' && item.level === 0)).toBe(true);
    expect(new Set(items.map((item) => item.size)).size).toBe(1);
  });

  it('numbers an ordered list-template slide with one auto-numbered run', async () => {
    const doc = markdownToDoc(parseMarkdown('## Steps {[list]}\n\n1. First\n2. Second\n3. Third'), {
      articleId: 'list-numbers',
      generateCoverBlock: false,
    });
    const items = (
      await slideParagraphs(await docToPptx(doc, { includeCoverSlide: false }))
    ).filter((paragraph) => paragraph.shape === 'list-items');
    expect(items.map(({ text, bullet, startAt }) => [text, bullet, startAt])).toEqual([
      ['First', 'number', null],
      ['Second', 'number', null],
      ['Third', 'number', null],
    ]);
  });
});

// ============================================
// Text size
// ============================================

function nominalFontSize(doc: Doc, layerId: string): number {
  const layer = slideshowBlocks(doc)[0]!.layers?.find((candidate) => candidate.id === layerId);
  if (layer?.type !== 'text') throw new Error(`no text layer ${layerId}`);
  return layer.content.style.fontSize;
}

describe('docToPptx text size', () => {
  it('exports text at the size the slideshow grows it to, under a headline that holds', async () => {
    // The slideshow grows a slide's text to fill its boxes, so a short body
    // reads larger than its template's base size; exporting the base size
    // made such slides smaller than the slideshow. The headline holds its
    // size, so headings match from slide to slide, and the body grows only
    // to three quarters of it.
    const doc = markdownToDoc(
      parseMarkdown('## Why local first\n\nA short body leaves the slide room to grow.'),
      { articleId: 'grown-text', generateCoverBlock: false },
    );
    const paragraphs = await slideParagraphs(await docToPptx(doc, { includeCoverSlide: false }));
    const exportedPx = (shape: string) =>
      Number(paragraphs.find((paragraph) => paragraph.shape === shape)!.size) / 50;

    const bodyScale = exportedPx('body') / nominalFontSize(doc, 'body');
    const titleScale = exportedPx('title') / nominalFontSize(doc, 'title');
    expect(bodyScale).toBeGreaterThan(1.05);
    expect(titleScale).toBeCloseTo(1, 2);
    expect(exportedPx('body')).toBeLessThanOrEqual(exportedPx('title') * 0.75 + 0.5);
  });

  it('keeps geometry-bound slides at their authored size', async () => {
    // Charts, tables and diagrams label drawn geometry; the slideshow never
    // grows them, so neither does the export. One canvas px is half a point.
    const doc = markdownToDoc(
      parseMarkdown('## Numbers {[dataTable]}\n\n| A | B |\n| --- | --- |\n| 1 | 2 |'),
      { articleId: 'table-size', generateCoverBlock: false },
    );
    const block = slideshowBlocks(doc)[0]!;
    const title = block.layers?.find((layer) => layer.type === 'text');
    if (title?.type !== 'text') throw new Error('no title layer');
    const paragraphs = await slideParagraphs(await docToPptx(doc, { includeCoverSlide: false }));
    expect(Number(paragraphs.find((paragraph) => paragraph.shape === title.id)!.size)).toBe(
      Math.round(title.content.style.fontSize * 50),
    );
  });

  it('writes stroke and border widths in canvas px', async () => {
    // A canvas px is 6350 EMU (12192000 EMU across 1920px); 9525 is a CSS px
    // at 96dpi, which drew every line half again too thick.
    const doc = markdownToDoc(
      parseMarkdown('## Numbers {[dataTable]}\n\n| A | B |\n| --- | --- |\n| 1 | 2 |'),
      { articleId: 'stroke-width', generateCoverBlock: false },
    );
    const slide = await getPartXml(
      await openPackage(await docToPptx(doc, { includeCoverSlide: false })),
      'ppt/slides/slide1.xml',
    );
    const cell = slide!.getElementsByTagNameNS(NS_DRAWINGML, 'tc')[0];
    const line = cell?.getElementsByTagNameNS(NS_DRAWINGML, 'lnL')[0];
    expect(line?.getAttribute('w')).toBe('6350');
  });
});

// ============================================
// Native tables
// ============================================

/** The rows of every native table on a slide, as cell text. */
function nativeTables(slide: Document): string[][][] {
  return Array.from(slide.getElementsByTagNameNS(NS_DRAWINGML, 'tbl')).map((table) =>
    Array.from(table.getElementsByTagNameNS(NS_DRAWINGML, 'tr')).map((row) =>
      Array.from(row.getElementsByTagNameNS(NS_DRAWINGML, 'tc')).map((cell) =>
        Array.from(cell.getElementsByTagNameNS(NS_DRAWINGML, 't'))
          .map((text) => text.textContent ?? '')
          .join(''),
      ),
    ),
  );
}

describe('docToPptx — native tables', () => {
  it('writes a table in a slide body as a native table, the words around it as text', async () => {
    // An ordinary section with a sentence and a table was written as lines of
    // spaced words ("Item Cost Notes").
    const doc = markdownToDoc(
      parseMarkdown(
        '## Budget {[content]}\n\nWhat we expect to spend.\n\n| Item | Cost | Notes |\n| --- | --: | --- |\n' +
          '| Venue | 1200 | Deposit paid |\n| Catering | 800 | |\n\nPrices include tax.\n',
      ),
      { articleId: 'body-table', generateCoverBlock: false },
    );
    const slide = await getPartXml(
      await openPackage(await docToPptx(doc, { includeCoverSlide: false })),
      'ppt/slides/slide1.xml',
    );
    expect(nativeTables(slide!)).toEqual([
      [
        ['Item', 'Cost', 'Notes'],
        ['Venue', '1200', 'Deposit paid'],
        ['Catering', '800', ''],
      ],
    ]);
    const shapeTexts = Array.from(slide!.getElementsByTagNameNS(NS_PML, 'sp')).map((shape) =>
      Array.from(shape.getElementsByTagNameNS(NS_DRAWINGML, 't'))
        .map((text) => text.textContent ?? '')
        .join(' '),
    );
    expect(shapeTexts.some((text) => text.includes('What we expect to spend.'))).toBe(true);
    expect(shapeTexts.some((text) => text.includes('Prices include tax.'))).toBe(true);
    expect(shapeTexts.join(' ')).not.toContain('Item Cost Notes');
    // The authored right alignment survives on the Cost column.
    const costCell = slide!.getElementsByTagNameNS(NS_DRAWINGML, 'tc')[1];
    expect(costCell?.getElementsByTagNameNS(NS_DRAWINGML, 'pPr')[0]?.getAttribute('algn')).toBe(
      'r',
    );
    // Stacked in reading order: the sentence, the table, then the note.
    const top = (element: Element | undefined) =>
      Number(element?.getElementsByTagNameNS(NS_DRAWINGML, 'off')[0]?.getAttribute('y'));
    const shapes = Array.from(slide!.getElementsByTagNameNS(NS_PML, 'sp'));
    const above = shapes.find((shape) => shape.textContent?.includes('What we expect'));
    const below = shapes.find((shape) => shape.textContent?.includes('Prices include'));
    const frame = slide!.getElementsByTagNameNS(NS_PML, 'graphicFrame')[0];
    expect(top(above)).toBeLessThan(top(frame));
    expect(top(frame)).toBeLessThan(top(below));
  });

  it('writes a dataTable slide as one native table', async () => {
    const doc = markdownToDoc(
      parseMarkdown('## Numbers {[dataTable]}\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |'),
      { articleId: 'data-table-native', generateCoverBlock: false },
    );
    const slide = await getPartXml(
      await openPackage(await docToPptx(doc, { includeCoverSlide: false })),
      'ppt/slides/slide1.xml',
    );
    expect(nativeTables(slide!)).toEqual([
      [
        ['A', 'B'],
        ['1', '2'],
        ['3', '4'],
      ],
    ]);
  });

  it('reads back as a table', async () => {
    const doc = markdownToDoc(
      parseMarkdown(
        '## Budget\n\nWhat we expect.\n\n| Item | Cost |\n| --- | --- |\n| Venue | 1200 |\n',
      ),
      { articleId: 'table-round-trip', generateCoverBlock: false },
    );
    const back = await pptxToMarkdownDoc(await docToPptx(doc, { includeCoverSlide: false }));
    const table = back.children.find((node) => node.type === 'table');
    expect(
      table?.children.map((row) => row.children.map((cell) => extractPlainText(cell))),
    ).toEqual([
      ['Item', 'Cost'],
      ['Venue', '1200'],
    ]);
  });
});

// ============================================
// Backgrounds, layouts and the master
// ============================================

/** Every linked run on a slide: its words and where a click goes. */
async function slideLinks(bytes: ArrayBuffer, index: number): Promise<[string, string][]> {
  const pkg = await openPackage(bytes);
  const path = `ppt/slides/slide${index}.xml`;
  const slide = (await getPartXml(pkg, path))!;
  const targets = new Map(
    (await getPartRelationships(pkg, path)).map((rel) => [
      rel.id,
      rel.targetMode === 'External' ? rel.target : `internal ${rel.target}`,
    ]),
  );
  return Array.from(slide.getElementsByTagNameNS(NS_DRAWINGML, 'hlinkClick')).map((link) => {
    const run = link.parentNode!.parentNode as Element;
    const words = run.getElementsByTagNameNS(NS_DRAWINGML, 't')[0]!.textContent ?? '';
    const jumps = link.getAttribute('action') === 'ppaction://hlinksldjump';
    const target = targets.get(link.getAttributeNS(NS_R, 'id')!)!;
    expect(jumps).toBe(target.startsWith('internal'));
    return [words, target];
  });
}

describe('docToPptx links', () => {
  const deck = (markdown: string) =>
    docToPptx(markdownToDoc(parseMarkdown(markdown)), { includeCoverSlide: false });

  it('keeps the links of prose, lists, tables and headings', async () => {
    const bytes = await deck(
      [
        '# The [home page](https://home.example)',
        '',
        'Read [the **guide**](https://guide.example/a?b=1&c=2), or [the spec][spec].\\',
        'Then [here](https://one.example) and [here](https://two.example).',
        '',
        '1. Ask [support](mailto:help@example.com)',
        '',
        '| Site | Docs |',
        '| --- | --- |',
        '| A | see [docs](https://a.example) |',
        '',
        '[spec]: https://spec.example',
        '',
        '# Points {[listBlock]}',
        '',
        '- One [thing](https://thing.example)',
        '- Two',
        '',
        '# Sites {[dataTable]}',
        '',
        '| Site | Docs |',
        '| --- | --- |',
        '| A | [docs](https://a.example) |',
        '| B | [docs](https://b.example) |',
      ].join('\n'),
    );
    expect(await slideLinks(bytes, 1)).toEqual([
      ['home page', 'https://home.example'],
      ['the guide', 'https://guide.example/a?b=1&c=2'],
      ['the spec', 'https://spec.example'],
      ['here', 'https://one.example'],
      ['here', 'https://two.example'],
      ['support', 'mailto:help@example.com'],
      ['docs', 'https://a.example'],
    ]);
    expect(await slideLinks(bytes, 2)).toEqual([['thing', 'https://thing.example']]);
    expect(await slideLinks(bytes, 3)).toEqual([
      ['docs', 'https://a.example'],
      ['docs', 'https://b.example'],
    ]);
  });

  it('turns a link to a heading into a jump to its slide, and leaves unsafe links as words', async () => {
    const bytes = await deck(
      '# One\n\nSee [prices](#two), [nothing](#three), [file](file:///C:/x.txt) and [rel](a.html).\n\n# Two\n\nText.',
    );
    expect(await slideLinks(bytes, 1)).toEqual([['prices', 'internal slide2.xml']]);
    expect(await pptxSlideTexts(bytes)).toEqual(
      expect.arrayContaining([expect.stringContaining('nothing')]),
    );
  });
});

/** Every shape or picture on a slide that covers the whole slide. */
function fullSlideShapes(slide: Document): string[] {
  return ['sp', 'pic'].flatMap((tag) =>
    Array.from(slide.getElementsByTagNameNS(NS_PML, tag))
      .filter((shape) => {
        const off = shape.getElementsByTagNameNS(NS_DRAWINGML, 'off')[0];
        const ext = shape.getElementsByTagNameNS(NS_DRAWINGML, 'ext')[0];
        return (
          off?.getAttribute('x') === '0' &&
          off?.getAttribute('y') === '0' &&
          ext?.getAttribute('cx') === '12192000' &&
          ext?.getAttribute('cy') === '6858000'
        );
      })
      .map((shape) => shape.getElementsByTagNameNS(NS_PML, 'cNvPr')[0]?.getAttribute('name') ?? ''),
  );
}

describe('docToPptx backgrounds', () => {
  it('puts background paint on the master and layouts, never as a shape on a slide', async () => {
    // Regression: every template's full-bleed `bg` rect (and a title's tint)
    // exported as a slide-sized rectangle on each slide, so selecting
    // anything on a slide picked up the background instead.
    const doc = markdownToDoc(
      parseMarkdown(
        [
          '## Bendyline {[title]}',
          '',
          '### About',
          '',
          'A paragraph of body text.',
          '',
          '### Products {[list]}',
          '',
          '- Gezel',
          '- DocBlocks',
          '',
          '### More',
          '',
          'Another paragraph.',
        ].join('\n'),
      ),
      { articleId: 'masters', generateCoverBlock: false },
    );
    const pkg = await openPackage(
      await docToPptx(doc, { themeId: 'gezellig', includeCoverSlide: false }),
    );
    const presentation = await getPartXml(pkg, 'ppt/presentation.xml');
    const slideCount = presentation!.getElementsByTagNameNS(NS_PML, 'sldId').length;
    expect(slideCount).toBe(4);

    const layoutNames: string[] = [];
    for (let index = 1; ; index++) {
      const layout = await getPartXml(pkg, `ppt/slideLayouts/slideLayout${index}.xml`);
      if (!layout) break;
      layoutNames.push(
        layout.getElementsByTagNameNS(NS_PML, 'cSld')[0]?.getAttribute('name') ?? '',
      );
      expect(fullSlideShapes(layout), `layout ${index} shapes`).toEqual([]);
    }
    expect(layoutNames).toEqual(['Title', 'Content', 'List']);

    const slideLayouts: string[] = [];
    for (let index = 1; index <= slideCount; index++) {
      const slide = await getPartXml(pkg, `ppt/slides/slide${index}.xml`);
      expect(fullSlideShapes(slide!), `slide ${index}`).toEqual([]);
      const rels = await getPartRelationships(pkg, `ppt/slides/slide${index}.xml`);
      const layout = rels.find((rel) => rel.type.endsWith('/slideLayout'));
      slideLayouts.push(layout!.target.replace(/^.*slideLayout(\d+)\.xml$/, '$1'));
    }
    expect(slideLayouts).toEqual(['1', '2', '3', '2']);

    // The deck's base background lives on the master; the title's tint is
    // composited into its layout's own radial background.
    const master = await getPartXml(pkg, 'ppt/slideMasters/slideMaster1.xml');
    const masterBackground = master!.getElementsByTagNameNS(NS_PML, 'bg')[0];
    expect(
      masterBackground?.getElementsByTagNameNS(NS_DRAWINGML, 'srgbClr')[0]?.getAttribute('val'),
    ).toBe('1F1A17');
    const titleLayout = await getPartXml(pkg, 'ppt/slideLayouts/slideLayout1.xml');
    const titleBackground = titleLayout!.getElementsByTagNameNS(NS_PML, 'bg')[0];
    expect(
      titleBackground?.getElementsByTagNameNS(NS_DRAWINGML, 'path')[0]?.getAttribute('path'),
    ).toBe('circle');
  });

  it("writes the deck's theme into the theme part and a dark colour map onto the master", async () => {
    const doc = markdownToDoc(parseMarkdown('## One\n\nBody.'), {
      articleId: 'theme-part',
      generateCoverBlock: false,
    });
    const pkg = await openPackage(
      await docToPptx(doc, { themeId: 'gezellig', includeCoverSlide: false }),
    );
    const theme = await getPartXml(pkg, 'ppt/theme/theme1.xml');
    const slot = (name: string) =>
      theme!
        .getElementsByTagNameNS(NS_DRAWINGML, name)[0]
        ?.getElementsByTagNameNS(NS_DRAWINGML, 'srgbClr')[0]
        ?.getAttribute('val');
    expect(slot('dk1')).toBe('1F1A17');
    expect(slot('lt1')).toBe('F3EDE0');
    expect(slot('accent1')).toBe('B0724C');
    const master = await getPartXml(pkg, 'ppt/slideMasters/slideMaster1.xml');
    expect(master!.getElementsByTagNameNS(NS_PML, 'clrMap')[0]?.getAttribute('bg1')).toBe('dk1');
  });

  it('reads every CSS colour of a custom theme and skips an accent that is none', async () => {
    const accents = async (secondary: string) => {
      const doc = markdownToDoc(parseMarkdown('## One\n\nBody.'));
      const base = THEMES.standard;
      const colors = { ...base.colors, primary: '#112233', secondary };
      const customThemes = [{ ...base, id: 'mine', colors }];
      const bytes = await docToPptx({ ...doc, themeId: 'mine', customThemes });
      const theme = await getPartXml(await openPackage(bytes), 'ppt/theme/theme1.xml');
      return ['accent1', 'accent2'].map((name) =>
        theme!
          .getElementsByTagNameNS(NS_DRAWINGML, name)[0]!
          .getElementsByTagNameNS(NS_DRAWINGML, 'srgbClr')[0]!
          .getAttribute('val'),
      );
    };
    expect(await accents('teal')).toEqual(['112233', '008080']);
    const [first, second] = await accents('no colour');
    expect(first).toBe('112233');
    expect(second).not.toBe('000000');
  });

  it('makes a full-bleed photo the slide background, cropped to the slide', async () => {
    const doc = {
      articleId: 'photo-bg',
      duration: 5,
      blocks: [
        {
          id: 'lake',
          template: 'imageWithCaption',
          imageSrc: 'photo.png',
          imageAlt: 'A lake',
          caption: 'Morning light.',
          startTime: 0,
          duration: 5,
          audioSegment: 0,
        },
      ],
    } as unknown as Doc;
    const pkg = await openPackage(
      await docToPptx(doc, {
        includeCoverSlide: false,
        images: new Map([['photo.png', pngOfSize(800, 600).buffer]]),
      }),
    );
    const slide = await getPartXml(pkg, 'ppt/slides/slide1.xml');
    expect(fullSlideShapes(slide!)).toEqual([]);
    const background = slide!.getElementsByTagNameNS(NS_PML, 'bg')[0];
    const blip = background?.getElementsByTagNameNS(NS_DRAWINGML, 'blip')[0];
    const embed = blip?.getAttributeNS(NS_R, 'embed');
    const rels = await getPartRelationships(pkg, 'ppt/slides/slide1.xml');
    expect(rels.find((rel) => rel.id === embed)?.type).toMatch(/\/image$/);
    // Cropped toward its upper part, as the player crops a photo of this shape.
    const crop = background!.getElementsByTagNameNS(NS_DRAWINGML, 'srcRect')[0]!;
    expect([crop.getAttribute('t'), crop.getAttribute('b')]).toEqual(['10500', '14500']);
  });

  it('shows a portrait whole over a dimmed copy, under the slide’s own scrim', async () => {
    const markdown = '## A person {[sectionHeader imageSrc=photo.png]}';
    const bytes = await docToPptx(markdownToDoc(parseMarkdown(markdown)), {
      includeCoverSlide: false,
      images: new Map([['photo.png', pngOfSize(1000, 1500).buffer]]),
    });
    const xml = await zipPart(bytes, 'ppt/slides/slide1.xml');
    const [background, shapes] = xml.split('<p:spTree>') as [string, string];
    expect(background).toMatch(/<a:blip r:embed="\w+"><a:lum [^>]*\/><\/a:blip>/);
    // 720 of the canvas's 1920 px wide, in the middle, and as tall as the slide.
    expect(shapes).toMatch(
      /^.*?<p:pic>.*?<a:off x="3810000" y="0"\/><a:ext cx="4572000" cy="6858000"\/>/,
    );
    expect(shapes).not.toContain('<a:srcRect');
    const order = [...shapes.matchAll(/<p:(pic|sp)>|<a:t>/g)].map((match) => match[1] ?? 'text');
    expect(order[0]).toBe('pic');
    // One file for the two pictures.
    expect(xml.match(/r:embed="(\w+)"/g)!.length).toBe(2);
    expect((await JSZip.loadAsync(bytes)).file(/^ppt\/media\//)).toHaveLength(1);
  });

  /** The XML of a slide holding exactly `layers`. */
  async function layerSlideXml(layers: Layer[], images: Map<string, ArrayBuffer>) {
    const timing = { startTime: 0, duration: 5, audioSegment: 0 };
    const doc: Doc = {
      articleId: 'layers',
      duration: 10,
      audio: { segments: [] },
      blocks: [
        { id: 'heading', template: 'sectionHeader', title: 'A', ...timing },
        { id: 'layers', layers, ...timing, startTime: 5 },
      ],
    };
    const bytes = await docToPptx(doc, { includeCoverSlide: false, images });
    return zipPart(bytes, 'ppt/slides/slide2.xml');
  }

  it('keeps the point the author names in view', async () => {
    const photo: Layer = {
      id: 'photo',
      type: 'image',
      position: { x: 0, y: 0, width: 480, height: 270 },
      content: { src: 'p.png', alt: '', fit: 'cover', focus: { x: 0.5, y: 0.1 } },
    };
    const xml = await layerSlideXml([photo], new Map([['p.png', pngOfSize(1000, 1500).buffer]]));
    expect(xml).toContain('<a:srcRect t="6250" b="56250"/>');
  });

  it('crops a map and a video poster as the player does', async () => {
    const position = { x: 0, y: 0, width: 1600, height: 900 };
    const xml = await layerSlideXml(
      [
        {
          id: 'map',
          type: 'map',
          position,
          content: {
            center: { lat: 1, lng: 2 },
            zoom: 3,
            style: 'terrain',
            staticSrc: 'square.png',
          },
        },
        {
          id: 'video',
          type: 'video',
          position,
          content: { src: 'v.mp4', posterSrc: 'square.png', alt: 'Clip', clipStart: 0, clipEnd: 5 },
        },
        {
          id: 'embed',
          type: 'videoEmbed',
          position,
          content: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        },
      ],
      new Map([
        ['square.png', pngOfSize(1000, 1000).buffer],
        ['https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', pngOfSize(480, 360).buffer],
      ]),
    );
    expect(xml.match(/<a:srcRect[^>]*>/g)).toEqual([
      '<a:srcRect t="21875" b="21875"/>',
      '<a:srcRect t="21875" b="21875"/>',
      '<a:srcRect t="12500" b="12500"/>',
    ]);
  });

  it('names an image part after its bytes when its URL has no file extension', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;
    const markdown =
      '# A\n\n![a](https://picsum.photos/200/300)\n\n![b](photo.png?v=1.2)\n\n![c](notes/C#.gif)';
    const bytes = await markdownDocToPptx(parseMarkdown(markdown), {
      images: new Map([
        ['https://picsum.photos/200/300', jpeg],
        ['photo.png?v=1.2', pngOfSize(10, 10).buffer],
        ['notes/C#.gif', pngOfSize(11, 10).buffer],
      ]),
    });
    const files = (await JSZip.loadAsync(bytes)).file(/^ppt\/media\//).map((file) => file.name);
    expect(files).toEqual([
      'ppt/media/image_s0_1.jpg',
      'ppt/media/image_s0_2.png',
      'ppt/media/image_s0_3.png',
    ]);
    const types = await zipPart(bytes, '[Content_Types].xml');
    expect(types).toContain('Extension="jpg" ContentType="image/jpeg"');
    expect(types).toContain('Extension="png" ContentType="image/png"');
  });
});
