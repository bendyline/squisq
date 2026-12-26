import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Block, Doc } from '../schemas/Doc.js';
import type { Theme } from '../schemas/Theme.js';
import { PAGE_SECTION_KINDS } from '../schemas/PageStyle.js';
import { THEMES, DEFAULT_THEME } from '../schemas/themeLibrary.js';
import { createTheme } from '../schemas/Theme.js';
import { templateRegistry } from '../doc/templates/registry.js';
import { TEMPLATE_ALIASES } from '../doc/templates/templateNames.js';
import {
  materializePageSection,
  materializePageSections,
  resolvePageStyle,
} from '../doc/page/materializePageSection.js';
import { parseMarkdown } from '../markdown/parse.js';
import { extractPlainText } from '../markdown/utils.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import type { PageSection } from '../doc/page/PageSection.js';
import { buildPageCss, buildPageCssVars, PAGE_BASE_CSS } from '../doc/pageCss.js';

afterEach(() => {
  vi.restoreAllMocks();
});

function templateBlock(template: string, extra: Record<string, unknown> = {}): Block {
  return {
    id: `test-${template}`,
    startTime: 0,
    duration: 1,
    audioSegment: 0,
    template,
    ...extra,
  } as unknown as Block;
}

function docOf(blocks: Block[], extra: Partial<Doc> = {}): Doc {
  return { blocks, duration: 10, ...extra } as Doc;
}

/** The one section of a document without its cover. */
function sectionOf(markdown: string): PageSection {
  const doc = markdownToDoc(parseMarkdown(markdown), { generateCoverBlock: false });
  return materializePageSection(doc.blocks[0]).section;
}

describe('what the page cover already says', () => {
  const page = (markdown: string) => {
    const doc = markdownToDoc(parseMarkdown(markdown));
    return materializePageSections(doc, { cover: doc.startBlock }).map(({ section }) => section);
  };

  it('does not repeat the title above a first section that has a list', () => {
    const sections = page('# Garden Club flowers\n\n- Tulips\n- Daffodils\n\n## Pickup\n\nNoon.\n');
    const titles = sections.map((section) => section.slots.title);
    expect(titles.filter((title) => title === 'Garden Club flowers')).toHaveLength(1);
    expect(JSON.stringify(sections)).toContain('Daffodils');
  });

  it('keeps the first section title when the cover is about something else', () => {
    const sections = page('---\ntitle: Report\n---\n\n# Summary\n\n- One\n- Two\n');
    expect(sections.map((section) => section.slots.title)).toContain('Summary');
  });
});

describe('the opening section under the cover', () => {
  const page = (markdown: string, variant: 'page' | 'document') => {
    const doc = markdownToDoc(parseMarkdown(markdown));
    return materializePageSections(doc, { cover: doc.startBlock, variant }).map(
      ({ section }) => section,
    );
  };
  const sectionsWith = (sections: PageSection[], file: string) =>
    sections.filter((section) => JSON.stringify(section.slots).includes(`"${file}"`)).length;

  it.each(['page', 'document'] as const)('keeps its video and pictures on a %s', (variant) => {
    const clip = page(
      '# My clip {[mediaOnly]}\n\n<video src="a.mp4" controls></video>\n\n## Next\n\nHi.',
      variant,
    );
    expect(sectionsWith(clip, 'a.mp4')).toBe(1);

    const pictures = page(
      '# Trip {[content]}\n\n![A](a.png)\n\n![B](b.png)\n\n## Next\n\nHi.',
      variant,
    );
    expect(sectionsWith(pictures, 'b.png')).toBe(1);

    // A lone picture is the cover's own, or stays in the body when the cover shows none.
    const alone = page('# Trip {[mediaOnly]}\n\n![A](a.png)\n\n## Next\n\nHi.', variant);
    expect(sectionsWith(alone, 'a.png')).toBe(1);
  });

  it.each([
    ['a quote', '# Journey\n\n> The only way out is through.\n', 'through'],
    ['a picture and words', '# Journey\n\n![Z](z.png)\n\nIntro.\n', 'Intro.'],
  ])('says the title once above %s', (_what, markdown, words) => {
    const sections = page(markdown, 'page');
    expect(sections.map((section) => section.slots.title)).toEqual(['Journey', undefined]);
    expect(sections[1].slots.body?.text).toContain(words);
  });

  it.each([
    ['a tagged list', '## Summary {[list]}\n\n- One\n- Two\n'],
    ['tagged prose', '## Summary {[content]}\n\nAll green.\n'],
  ])('leaves an H2 over %s where it was written in a document', (_what, opening) => {
    const sections = page(`${opening}\n## Detail\n\nMore.\n`, 'document');
    expect(sections.map((section) => section.slots.title)).toEqual(['Summary', 'Detail']);
    expect(sections[0].kind).not.toBe('hero');
  });
});

describe('checklists on the page', () => {
  it('say which items are done', () => {
    const sections = materializePageSections(
      markdownToDoc(parseMarkdown('# Trip\n\nPack.\n\n## List\n\n- [ ] Tent\n- [x] Map\n- Rope\n')),
    );
    const items = sections.flatMap(({ section }) => section.slots.items ?? []);
    expect(items.map((item) => item.checked)).toEqual([false, true, undefined]);
  });
});

describe('section extractor coverage', () => {
  it('maps every registry template (and alias) to a valid section kind', () => {
    const names = [...Object.keys(templateRegistry), ...Object.keys(TEMPLATE_ALIASES)];
    for (const name of names) {
      const { section, source } = materializePageSection(templateBlock(name));
      expect(source, name).toBe('template');
      expect(PAGE_SECTION_KINDS, `${name} → ${section.kind}`).toContain(section.kind);
    }
  });

  it('extracts typed slots for representative templates', () => {
    const stat = materializePageSection(
      templateBlock('statHighlight', { stat: '42%', description: 'more speed', detail: 'ctx' }),
    ).section;
    expect(stat.kind).toBe('stat-band');
    expect(stat.slots.items?.[0]).toMatchObject({ value: '42%', title: 'more speed' });

    const quote = materializePageSection(
      templateBlock('quote', { quote: 'Words matter.', attribution: 'Someone' }),
    ).section;
    expect(quote.kind).toBe('quote-band');
    expect(quote.slots.body?.text).toBe('Words matter.');
    expect(quote.slots.attribution).toBe('Someone');

    const feature = materializePageSection(
      templateBlock('rightFeature', { imageSrc: 'a.png', title: 'T', body: 'B' }),
    ).section;
    expect(feature.kind).toBe('feature-split');
    expect(feature.variant).toBe('media-right');
    expect(feature.slots.media).toMatchObject({ type: 'image', src: 'a.png' });

    const table = materializePageSection(
      templateBlock('dataTable', { headers: ['A'], rows: [['1']] }),
    ).section;
    expect(table.kind).toBe('table-section');
    expect(table.slots.table).toMatchObject({ headers: ['A'], rows: [['1']] });

    const diagram = materializePageSection(templateBlock('diagram', { nodes: [] })).section;
    expect(diagram.kind).toBe('canvas-embed');
    expect(diagram.slots.media).toMatchObject({ type: 'canvas', spatial: 'diagram' });

    const video = materializePageSection(
      templateBlock('videoWithCaption', {
        videoSrc: 'v.mp4',
        videoAlt: 'clip',
        clipStart: 0,
        clipEnd: 3,
      }),
    ).section;
    expect(video.kind).toBe('media-figure');
    expect(video.slots.media).toMatchObject({ type: 'video', src: 'v.mp4' });
  });

  it('chart blocks embed a chart canvas when chartable, else fall back to prose', () => {
    const chart = materializePageSection(
      templateBlock('columnChart', {
        headers: ['Region', 'Q1'],
        rows: [
          ['West', '100'],
          ['East', '80'],
        ],
      }),
    ).section;
    expect(chart.kind).toBe('canvas-embed');
    expect(chart.slots.media).toMatchObject({ type: 'canvas', spatial: 'chart' });

    // A real prose-only chart block, resolved through the markdown pipeline:
    // no chartable table → native prose section, never invented sample data.
    const doc = markdownToDoc(parseMarkdown('## Notes {[barChart]}\n\nJust prose here.\n'), {
      generateCoverBlock: false,
    });
    const prose = materializePageSection(doc.blocks[0]).section;
    expect(prose.kind).toBe('prose');
    expect(JSON.stringify(prose)).not.toContain('Quarter'); // placeholder table stays out

    // A table whose cells are all text is not chartable either.
    const textDoc = markdownToDoc(
      parseMarkdown('## Roster {[pieChart]}\n\n| Name | Role |\n| --- | --- |\n| A | Dev |\n'),
      { generateCoverBlock: false },
    );
    expect(materializePageSection(textDoc.blocks[0]).section.kind).toBe('prose');

    // A bare annotated heading (no body at all) may show sample data.
    const emptyDoc = markdownToDoc(parseMarkdown('## Chart {[columnChart]}\n'), {
      generateCoverBlock: false,
    });
    expect(materializePageSection(emptyDoc.blocks[0]).section.kind).toBe('canvas-embed');
  });

  it("keeps a chart's caption below it, but not its data or a data file's link", () => {
    const doc = markdownToDoc(
      parseMarkdown(
        [
          '## Q3 {#q3}',
          '',
          '| Region | Revenue |',
          '| --- | --: |',
          '| North | 4 |',
          '| South | 2 |',
          '',
          '## North leads {[barChart data=#q3]}',
          '',
          'North brought in twice what South did.',
          '',
          '## From a file {[barChart src=r_files/data/a.csv]}',
          '',
          '| Region | Revenue |',
          '| --- | --: |',
          '| A | 1 |',
          '| B | 2 |',
          '',
          '[a.csv](r_files/data/a.csv)',
        ].join('\n'),
      ),
      { generateCoverBlock: false },
    );
    const referenced = materializePageSection(doc.blocks[1]!).section;
    expect(referenced.kind).toBe('canvas-embed');
    expect(referenced.slots.richContent?.text).toBe('North brought in twice what South did.');

    const fromFile = materializePageSection(doc.blocks[2]!).section;
    expect(fromFile.kind).toBe('canvas-embed');
    expect(fromFile.slots.richContent).toBeUndefined();
  });

  it('shows a template with nothing to draw as prose, never an empty frame or sample data', () => {
    const body = 'Markdown is portable, while visual editors are immediate.';
    for (const template of [
      'twoColumn',
      'imageWithCaption',
      'videoWithCaption',
      'list',
      'comparisonBar',
    ]) {
      const doc = markdownToDoc(parseMarkdown(`## Side by side {[${template}]}\n\n${body}\n`), {
        generateCoverBlock: false,
      });
      const { section } = materializePageSection(doc.blocks[0]);
      expect(section.kind, template).toBe('prose');
      expect(section.slots.title, template).toBe('Side by side');
      expect(section.slots.body?.text, template).toBe(body);
      expect(JSON.stringify(section.slots), template).not.toMatch(/Item 1|"value":60/);
    }

    // A concept block over a body that holds no ideas reads as that body,
    // never beside sample ideas.
    for (const template of ['cards', 'process', 'hub']) {
      const doc = markdownToDoc(
        parseMarkdown(`## Landings {[${template}]}\n\n> The harbor wakes before the town does.\n`),
        { generateCoverBlock: false },
      );
      const { section } = materializePageSection(doc.blocks[0]);
      expect(section.kind, template).toBe('prose');
      expect(JSON.stringify(section.slots), template).not.toMatch(/First idea|Begin: the first/);
    }

    // With its inputs, each still draws its own section.
    const columns = markdownToDoc(
      parseMarkdown('## Coffee {[twoColumn]}\n\n- Espresso: bold\n- Filter: smooth\n'),
      { generateCoverBlock: false },
    );
    const grid = materializePageSection(columns.blocks[0]).section;
    expect(grid.kind).toBe('card-grid');
    expect(grid.slots.items).toMatchObject([
      { title: 'Espresso', body: 'bold' },
      { title: 'Filter', body: 'smooth' },
    ]);
  });

  it('shows a body of nothing but media once, where it was written', () => {
    for (const template of ['mediaOnly', 'topFeature', 'bottomFeature', 'content']) {
      for (const media of ['![A pier](a.png)', '<video src="a.mp4" controls></video>']) {
        const { slots, kind } = sectionOf(`## Photo {[${template}]}\n\n${media}\n`);
        expect(kind, template).toBe('prose');
        expect(slots.body?.markdown, template).toHaveLength(1);
        expect(slots.richContent, template).toBeUndefined();
      }
    }
  });

  it('shows a photo grid with one picture as its body, formatting and picture included', () => {
    const { kind, slots } = sectionOf(
      '## Pics {[photoGrid caption="The pier"]}\n\nSome **words**.\n\n- a\n- b\n\n![One](a.png)\n',
    );
    expect(kind).toBe('prose');
    expect(slots.title).toBe('Pics');
    expect(slots.body?.markdown?.map((node) => node.type)).toEqual([
      'paragraph',
      'list',
      'paragraph',
      'paragraph',
    ]);
    expect(slots.body?.text).toContain('The pier');
  });

  it.each([
    [
      'keyPoint, both given',
      '{[keyPoint point="Water first" support="Always"]}',
      '',
      ['Water first', 'Always'],
    ],
    [
      'keyPoint over a body',
      '{[keyPoint point="Never dive alone."]}',
      'Buddies matter.',
      ['Never dive alone.', 'Buddies matter.'],
    ],
    [
      'insight over a body',
      '{[insight takeaway="It doubled."]}',
      'Growth was fast.\n\n> Wow',
      ['It doubled.', 'Growth was fast.', 'Wow'],
    ],
    // Nothing given: the body as written, each sentence once.
    ['keyPoint from its body', '{[keyPoint]}', 'One. Two.', ['One. Two.']],
    ['insight from its body', '{[insight]}', 'Growth.\n\n> Wow', ['Growth.', 'Wow']],
  ])('says what a %s says', (_what, tag, body, words) => {
    const { slots } = sectionOf(`## Safety ${tag}\n\n${body}\n`);
    expect(slots.title).toBe('Safety');
    expect(slots.body?.markdown?.map((node) => extractPlainText(node))).toEqual(words);
  });

  it.each([
    [{ evidence: 'quote', quote: 'Wow', attribution: 'Ann' }, 'blockquote', 'Wow'],
    [{ evidence: 'list', items: ['First', 'Second'] }, 'list', 'Second'],
    [{ evidence: 'code', code: 'let x = 1;', language: 'js' }, 'code', 'let x = 1;'],
    [{ evidence: 'table', headers: ['Year', 'Sales'], rows: [['2024', '40']] }, 'table', '2024'],
  ])('shows the evidence of an insight given as inputs: %j', (evidence, type, words) => {
    const { slots } = materializePageSection(
      templateBlock('insight', { title: 'T', takeaway: 'It doubled.', ...evidence }),
    ).section;
    expect(slots.body?.markdown?.map((node) => node.type)).toEqual(['paragraph', type]);
    expect(slots.body?.text).toContain('It doubled.');
    expect(JSON.stringify(slots.body?.markdown)).toContain(words);
  });

  it('reads the older template names as the templates they became', () => {
    const quote = sectionOf('## T {[quoteBlock]}\n\n> Words matter.\n');
    expect(quote).toMatchObject({
      kind: 'quote-band',
      slots: { title: 'T', body: { text: 'Words matter.' } },
    });
    expect(sectionOf('## T {[listBlock]}\n\n- One\n- Two\n').kind).toBe('item-list');
  });

  it('pullQuote with a background image becomes a media-backed quote band', () => {
    const { section } = materializePageSection(
      templateBlock('pullQuote', {
        text: 'Big words',
        backgroundImage: { src: 'bg.jpg', alt: 'bg' },
      }),
    );
    expect(section.kind).toBe('quote-band');
    expect(section.background).toBe('media');
    expect(section.slots.media).toMatchObject({ type: 'image', src: 'bg.jpg' });
  });
});

describe('non-template paths', () => {
  it('unknown template falls back to a visible diagnostic callout without console.warn', () => {
    const warnSpy = vi.spyOn(console, 'warn');
    const { section, source, diagnostic } = materializePageSection(templateBlock('zzz-nope'));
    expect(source).toBe('fallback');
    expect(section.kind).toBe('callout');
    expect(section.variant).toBe('diagnostic');
    expect(section.slots.meta).toContain('Unknown template');
    expect(diagnostic).toMatchObject({ code: 'unknown-template', template: 'zzz-nope' });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('custom templates become custom canvas embeds at their authored aspect', () => {
    const { section, source } = materializePageSection(templateBlock('my-custom'), {
      customTemplates: [
        {
          name: 'my-custom',
          label: 'My Custom',
          viewport: { width: 1080, height: 1080 },
          layers: [],
        } as never,
      ],
    });
    expect(source).toBe('custom-template');
    expect(section.kind).toBe('canvas-embed');
    expect(section.slots.media).toMatchObject({
      type: 'canvas',
      spatial: 'custom',
      aspect: { width: 1080, height: 1080 },
    });
  });

  it('authored layer blocks become authored canvas embeds', () => {
    const block = {
      id: 'raw',
      startTime: 0,
      duration: 1,
      audioSegment: 0,
      layers: [{ id: 'l1', type: 'text', content: { text: 'hi' } }],
    } as unknown as Block;
    const { section, source } = materializePageSection(block);
    expect(source).toBe('authored');
    expect(section.kind).toBe('canvas-embed');
    expect(section.slots.media).toMatchObject({ type: 'canvas', spatial: 'authored' });
  });

  it('plain heading blocks become prose sections with markdown body', () => {
    const doc = markdownToDoc(parseMarkdown('# Hello\n\nSome *rich* text.'));
    const sections = materializePageSections(doc);
    const prose = sections.find((entry) => entry.section.kind === 'prose');
    expect(prose).toBeDefined();
    expect(prose!.section.slots.title).toBe('Hello');
    expect(prose!.section.slots.headingLevel).toBe(1);
    expect(prose!.section.slots.body?.markdown?.length).toBeGreaterThan(0);
    expect(prose!.section.slots.body?.text).toContain('Some');
  });

  it('auto-templated blocks map to their typed section', () => {
    const doc = markdownToDoc(parseMarkdown('# Journey\n\n> The only way out is through.'));
    const sections = materializePageSections(doc);
    const auto = sections.find((entry) => entry.section.template === 'quote');
    expect(auto).toBeDefined();
    expect(auto!.section.kind).toBe('quote-band');
    expect(auto!.section.slots.body?.text).toContain('only way out');
  });

  it('uses a heading-only quote as the quote body without a duplicate title', () => {
    const doc = markdownToDoc(parseMarkdown('# Words worth quoting {[quote]}'));
    const quote = materializePageSections(doc).find((entry) => entry.section.template === 'quote');

    expect(quote?.section.slots.body?.text).toBe('Words worth quoting');
    expect(quote?.section.slots.title).toBeUndefined();
  });

  it('preserves Mermaid and unconsumed media alongside typed page templates', () => {
    const doc = markdownToDoc(
      parseMarkdown(
        '# Rich {[factCard]}\n\nNarrative copy.\n\n```mermaid\nflowchart LR\n  a --> b\n```',
      ),
    );
    const [entry] = materializePageSections(doc);
    expect(entry.section.kind).toBe('callout');
    expect(entry.section.slots.body?.text).not.toContain('flowchart LR');
    expect(entry.section.slots.richContent?.markdown).toEqual([
      expect.objectContaining({ type: 'code', lang: 'mermaid' }),
    ]);

    const imageBlock = templateBlock('quote', {
      quote: 'Keep the picture too.',
      contents: parseMarkdown('![Architecture](architecture.png)').children,
    });
    const imageSection = materializePageSection(imageBlock).section;
    expect(imageSection.slots.richContent?.markdown).toEqual([
      expect.objectContaining({ type: 'paragraph' }),
    ]);
  });

  it.each([
    ['{[leftFeature]}', '![A](a.png)\n\nWords.\n\n![B](b.png)', ['b.png']],
    ['{[imageWithCaption]}', '![A](a.png)\n![B](b.png)', ['b.png']],
    ['{[leftFeature imageSrc=x.png]}', '![B](b.png)', ['b.png']],
    ['{[leftFeature]}', '![A](a.png)\n\n<video src="clip.mp4"></video>', ['clip.mp4']],
    [
      '{[photoGrid]}',
      [1, 2, 3, 4, 5, 6].map((n) => `![${n}](${n}.png)`).join('\n'),
      ['5.png', '6.png'],
    ],
    // Its items hold their pictures.
    ['{[list]}', '- One ![A](a.png)\n- Two', []],
    // The chart's own picture draws them.
    ['{[barChart]}', '| A | B |\n| - | - |\n| x | 1 |\n\n![A](a.png)', []],
  ])('keeps the media %s does not use, and only that', (tag, body, files) => {
    const kept = sectionOf(`## Trip ${tag}\n\n${body}\n`).slots.richContent?.markdown ?? [];
    expect(JSON.stringify(kept).match(/\b\w+\.(?:png|mp4)(?=")/g) ?? []).toEqual(files);
  });

  it('preserves host-claimed widget fences alongside typed templates via widgetFenceLangs', () => {
    const markdown =
      '# Rich {[factCard]}\n\nNarrative copy.\n\n```gezel-action\nkind: fire-craftbook\n```';
    const doc = markdownToDoc(parseMarkdown(markdown));

    // Without the claim, the fence is consumed like any other prose.
    const [without] = materializePageSections(doc);
    expect(without.section.slots.richContent).toBeUndefined();

    // With the claim, the fence survives into richContent — case-insensitive.
    const [entry] = materializePageSections(doc, { widgetFenceLangs: ['gezel-action'] });
    expect(entry.section.slots.richContent?.markdown).toEqual([
      expect.objectContaining({ type: 'code', lang: 'gezel-action' }),
    ]);

    // Per-block entry point honors the option too.
    const block = templateBlock('quote', {
      quote: 'Keep the widget.',
      contents: parseMarkdown('```gezel-action\nkind: create-task\n```').children,
    });
    const section = materializePageSection(block, {
      widgetFenceLangs: ['gezel-action'],
    }).section;
    expect(section.slots.richContent?.markdown).toEqual([
      expect.objectContaining({ type: 'code', lang: 'gezel-action' }),
    ]);
  });
});

describe('doc-level art direction', () => {
  it('synthesizes a cover hero when requested', () => {
    const doc = docOf([templateBlock('quote', { quote: 'q' })], {
      startBlock: { title: 'Cover Title', subtitle: 'Sub', heroSrc: 'hero.jpg' },
    });
    const sections = materializePageSections(doc, { cover: doc.startBlock });
    expect(sections[0].section.kind).toBe('hero');
    expect(sections[0].section.source).toBe('cover');
    expect(sections[0].section.slots.title).toBe('Cover Title');
    expect(sections[0].section.background).toBe('media');
    expect(sections[0].section.emphasis).toBe('lead');

    const withoutCover = materializePageSections(doc);
    expect(withoutCover[0].section.kind).not.toBe('hero');
  });

  it('dedupes the cover against an authored title block (authored hero wins)', () => {
    const doc = docOf([templateBlock('title', { title: 'Same Title', subtitle: 'Authored sub' })], {
      startBlock: { title: 'Same Title', heroSrc: 'hero.jpg', heroAlt: 'hero' },
    });
    const sections = materializePageSections(doc, { cover: doc.startBlock });
    const heroes = sections.filter((entry) => entry.section.kind === 'hero');
    expect(heroes).toHaveLength(1);
    expect(heroes[0].section.source).toBe('template');
    // The cover's hero image grafts onto the authored hero when it has none.
    expect(heroes[0].section.slots.media).toMatchObject({ type: 'image', src: 'hero.jpg' });
    expect(heroes[0].section.background).toBe('media');
  });

  it('dedupes the cover against a mirrored leading prose H1', () => {
    const doc = markdownToDoc(parseMarkdown('# My Doc\n\nIntro paragraph.\n\nSecond paragraph.'));
    expect(doc.startBlock?.title).toBe('My Doc');
    const sections = materializePageSections(doc, { cover: doc.startBlock });
    expect(sections[0].section.kind).toBe('hero');
    expect(sections[0].section.slots.subtitle).toBe('Intro paragraph.');
    // The H1's own section keeps only the non-mirrored body.
    const prose = sections.find((entry) => entry.section.kind === 'prose')!;
    expect(prose.section.slots.title).toBeUndefined();
    expect(prose.section.slots.body?.text).toBe('Second paragraph.');
  });

  it('applies the alternate background rhythm across non-prose sections', () => {
    const theme = THEMES.standard; // backgroundRhythm: alternate
    const doc = docOf([
      templateBlock('quote', { quote: 'a' }),
      templateBlock('quote', { quote: 'b' }),
      templateBlock('quote', { quote: 'c' }),
    ]);
    const sections = materializePageSections(doc, { theme });
    expect(sections.map((entry) => entry.section.background)).toEqual([
      'base',
      'alternate',
      'base',
    ]);
  });

  it('rotates accent schemes with cycle strategy and lets block colorScheme win', () => {
    const theme = THEMES.standard; // accentRotation: cycle
    const schemeNames = Object.keys(theme.colorSchemes);
    const doc = docOf([
      templateBlock('sectionHeader', { title: 'one' }),
      templateBlock('sectionHeader', { title: 'two' }),
      templateBlock('sectionHeader', { title: 'pinned', colorScheme: 'teal' }),
    ]);
    const sections = materializePageSections(doc, { theme });
    expect(sections[0].section.accent).toMatchObject({
      schemeName: schemeNames[0],
      role: 'rotation',
    });
    expect(sections[1].section.accent).toMatchObject({
      schemeName: schemeNames[1],
      role: 'rotation',
    });
    expect(sections[2].section.accent).toMatchObject({ schemeName: 'teal', role: 'block' });
  });

  it('primary-only strategy skips rotation', () => {
    const theme = THEMES.documentary;
    const doc = docOf([templateBlock('sectionHeader', { title: 'one' })]);
    const sections = materializePageSections(doc, { theme });
    expect(sections[0].section.accent.role).toBe('primary');
    expect(sections[0].section.accent.schemeName).toBeUndefined();
  });

  it('applies theme section overrides (documentary quote-band → editorial variant)', () => {
    const sections = materializePageSections(docOf([templateBlock('quote', { quote: 'q' })]), {
      theme: THEMES.documentary,
    });
    expect(sections[0].section.variant).toBe('editorial');
  });

  it('applies per-template hints (tech-dark diagram → terminal frame)', () => {
    const sections = materializePageSections(docOf([templateBlock('diagram', {})]), {
      theme: THEMES['tech-dark'],
    });
    expect(sections[0].section.hints).toMatchObject({ frame: 'terminal' });
  });

  it('numbers hero/banner eyebrows under numbered and mono-tag treatments', () => {
    const doc = docOf([
      templateBlock('sectionHeader', { title: 'one' }),
      templateBlock('quote', { quote: 'interlude' }),
      templateBlock('sectionHeader', { title: 'two' }),
    ]);
    const sections = materializePageSections(doc, { theme: THEMES.documentary });
    expect(sections[0].section.slots.eyebrow).toBe('01');
    expect(sections[1].section.slots.eyebrow).toBeUndefined();
    expect(sections[2].section.slots.eyebrow).toBe('02');

    const clean = materializePageSections(doc, { theme: THEMES.standard });
    expect(clean[0].section.slots.eyebrow).toBeUndefined();
  });

  it('container template children are consumed; other children recurse with depth', () => {
    const container = templateBlock('diagram', {
      children: [
        {
          id: 'child-consumed',
          startTime: 0,
          duration: 1,
          audioSegment: 0,
          template: 'sectionHeader',
        },
      ],
    });
    const parent = {
      ...templateBlock('sectionHeader', { title: 'parent' }),
      children: [
        {
          id: 'child-kept',
          startTime: 0,
          duration: 1,
          audioSegment: 0,
          sourceHeading: {
            type: 'heading',
            depth: 2,
            children: [{ type: 'text', value: 'Child' }],
          },
        } as unknown as Block,
      ],
    } as Block;
    const sections = materializePageSections(docOf([container, parent]));
    const ids = sections.map((entry) => entry.section.blockId);
    expect(ids).not.toContain('child-consumed');
    expect(ids).toContain('child-kept');
    const child = sections.find((entry) => entry.section.blockId === 'child-kept')!;
    expect(child.section.depth).toBe(1);
  });

  it('transform page hints overlay spacing and front-load emphasis', () => {
    const style = resolvePageStyle(THEMES.standard, { spacing: 'compact' });
    expect(style.tokens.sectionSpacing).toBe('compact');
    expect(THEMES.standard.pageStyle!.tokens.sectionSpacing).toBe('comfortable');

    const doc = docOf([
      templateBlock('quote', { quote: 'a' }),
      templateBlock('quote', { quote: 'b' }),
      templateBlock('quote', { quote: 'c' }),
    ]);
    const sections = materializePageSections(doc, {
      transformPage: { emphasisCurve: 'front-loaded' },
    });
    expect(sections[0].section.emphasis).toBe('strong');
    expect(sections[1].section.emphasis).toBe('strong');
    expect(sections[2].section.emphasis).toBe('standard');
  });

  it('indexes sections pre-order with totals', () => {
    const doc = docOf([
      templateBlock('quote', { quote: 'a' }),
      templateBlock('quote', { quote: 'b' }),
    ]);
    const sections = materializePageSections(doc);
    expect(sections.map((entry) => entry.section.index)).toEqual([0, 1]);
    expect(sections.every((entry) => entry.section.totalSections === 2)).toBe(true);
  });
});

describe('document variant', () => {
  it('renders auto-picked templates as the prose they came from', () => {
    const doc = markdownToDoc(parseMarkdown('# Report\n\n## Steps\n\n- one\n- two\n'));
    const steps = doc.blocks[0].children![0];
    expect(steps.autoTemplate).toBe(true);

    const page = materializePageSections(doc).find((entry) => entry.block === steps)!;
    expect(page.section.kind).not.toBe('prose');

    const document = materializePageSections(doc, { variant: 'document' }).find(
      (entry) => entry.block === steps,
    )!;
    expect(document.section.kind).toBe('prose');
    expect(document.section.slots.title).toBe('Steps');
    expect(document.section.slots.headingLevel).toBe(2);
    expect(document.section.slots.body?.markdown).toEqual([
      expect.objectContaining({ type: 'list' }),
    ]);
  });

  it('keeps authored template annotations as typed sections', () => {
    const doc = markdownToDoc(parseMarkdown('# Report\n\n## Words {[quote]}\n\n> Keep it.\n'));
    const quote = materializePageSections(doc, { variant: 'document' }).find(
      (entry) => entry.section.template === 'quote',
    );
    expect(quote?.section.kind).toBe('quote-band');
  });

  it('makes the cover a title-only masthead and leaves the lead paragraph in the body', () => {
    const doc = markdownToDoc(
      parseMarkdown('# My Doc\n\n![Chart](chart.png)\n\nIntro with `code`.\n\nMore.'),
    );
    expect(doc.startBlock?.heroSrc).toBe('chart.png');
    const sections = materializePageSections(doc, { cover: doc.startBlock, variant: 'document' });
    const [masthead, body] = sections;
    expect(masthead.section.kind).toBe('hero');
    expect(masthead.section.slots.title).toBe('My Doc');
    expect(masthead.section.slots.media).toBeUndefined();
    expect(masthead.section.background).toBe('base');
    expect(body.section.slots.title).toBeUndefined();
    expect(body.section.slots.body?.markdown?.length).toBe(3);
  });

  it('drops the mirrored subtitle and keeps a frontmatter one', () => {
    const mirrored = markdownToDoc(parseMarkdown('# Title\n\nIntro with\n`code`.\n\nMore.'));
    const [masthead, body] = materializePageSections(mirrored, {
      cover: mirrored.startBlock,
      variant: 'document',
    });
    expect(masthead.section.slots.subtitle).toBeUndefined();
    expect(body.section.slots.body?.text).toContain('Intro with');

    const authored = markdownToDoc(
      parseMarkdown('---\nsubtitle: Quarterly\n---\n# Title\n\nIntro paragraph.'),
    );
    const [authoredMasthead] = materializePageSections(authored, {
      cover: authored.startBlock,
      variant: 'document',
    });
    expect(authoredMasthead.section.slots.subtitle).toBe('Quarterly');
  });

  it('leaves a title lifted from an H2 where it was written', () => {
    const doc = markdownToDoc(parseMarkdown('## Summary\n\nAll green.\n\n## Detail\n\nMore.'));
    expect(doc.startBlock?.title).toBe('Summary');
    const sections = materializePageSections(doc, { cover: doc.startBlock, variant: 'document' });
    expect(sections.some((entry) => entry.section.kind === 'hero')).toBe(false);
    expect(sections[0].section.slots.title).toBe('Summary');
    expect(sections[0].section.slots.headingLevel).toBe(2);
  });

  it('flattens backgrounds, accents, and ornament while keeping the theme identity', () => {
    const style = resolvePageStyle(THEMES.gezellig, undefined, 'document');
    expect(style.family).toBe(THEMES.gezellig.pageStyle!.family);
    expect(style.tokens).toMatchObject({
      backgroundRhythm: 'flat',
      divider: 'none',
      shadow: 'none',
      pattern: 'none',
      headingTreatment: { eyebrow: 'kicker', scale: 'regular', case: 'none' },
    });
    expect(style.tokens.cornerRadius).toBeLessThanOrEqual(6);
    expect(style.accentRotation.strategy).toBe('primary-only');
    expect(style.sections?.['quote-band']?.background).toBeUndefined();

    const doc = docOf([
      templateBlock('quote', { quote: 'a' }),
      templateBlock('factCard', { title: 'b' }),
      templateBlock('quote', { quote: 'c' }),
    ]);
    const sections = materializePageSections(doc, { theme: THEMES.gezellig, variant: 'document' });
    expect(sections.map((entry) => entry.section.background)).toEqual(['base', 'base', 'base']);
    expect(sections.every((entry) => entry.section.accent.role === 'primary')).toBe(true);
  });

  it('ships its rules in the shared page stylesheet', () => {
    expect(PAGE_BASE_CSS).toContain('.squisq-page--document .squisq-page-section-title');
    expect(PAGE_BASE_CSS).toContain("[data-heading-level='3'] .squisq-page-section-title");
    expect(PAGE_BASE_CSS).toContain('.squisq-page.squisq-page--document .squisq-page-hero-body');
    // Under thin margins the host supplies the outer inset.
    expect(PAGE_BASE_CSS).toContain(
      '.squisq-page--document.squisq-page--thin > .squisq-page-section:first-of-type { padding-top: 0; }',
    );
  });
});

describe('page CSS', () => {
  it('builds theme vars covering colors, fonts, and token dimensions', () => {
    const vars = buildPageCssVars(THEMES.magazine);
    expect(vars['--squisq-page-bg']).toBe(THEMES.magazine.colors.background);
    expect(vars['--squisq-page-wide-max']).toBe('1240px');
    expect(vars['--squisq-page-title-font']).toContain('DM Serif');
  });

  it('buildPageCss embeds the vars and the structural sheet', () => {
    const css = buildPageCss(DEFAULT_THEME);
    expect(css).toContain('.squisq-page {');
    expect(css).toContain('--squisq-page-bg:');
    expect(css).toContain(PAGE_BASE_CSS.slice(0, 60).trim());
  });

  it('applies inline-code decoration only outside preformatted blocks', () => {
    const sharedCodeRule = PAGE_BASE_CSS.match(/\.squisq-page-prose code \{([^}]*)\}/)?.[1];

    expect(sharedCodeRule).toContain('font-family: var(--squisq-page-mono-font)');
    expect(sharedCodeRule).not.toContain('background:');
    expect(sharedCodeRule).not.toContain('padding:');
    expect(PAGE_BASE_CSS).toContain('.squisq-page-prose :not(pre) > code {');
    expect(PAGE_BASE_CSS).toContain(
      '.squisq-page-prose pre code { background: none; border-radius: 0; padding: 0; }',
    );
  });

  it('uses the page theme color for links in every section kind', () => {
    const linkRule = PAGE_BASE_CSS.match(/\.squisq-page a \{([^}]*)\}/)?.[1];

    expect(linkRule).toContain('color: var(--squisq-page-primary)');
    expect(linkRule).toContain(
      'text-decoration-color: color-mix(in srgb, var(--squisq-page-primary) 40%, transparent)',
    );
  });

  it('keeps stacked stats and item bodies to their content height', () => {
    // A column-direction flex item takes its flex-basis as its height, so the
    // row's basis must not carry into the narrow stacked layout.
    expect(PAGE_BASE_CSS).toContain(
      '.squisq-page-stats > .squisq-page-stat { flex: 0 0 auto; max-width: none; }',
    );
    // MarkdownRenderer wraps item bodies in .squisq-md; its paragraphs are
    // grandchildren of the body and still must not carry UA margins.
    expect(PAGE_BASE_CSS).toContain('.squisq-page-item-body > .squisq-md > * { margin: 0; }');
  });

  it('resolvePageStyle derives a style for themes without pageStyle', () => {
    const theme = createTheme(DEFAULT_THEME, { id: 'legacy' });
    delete (theme as unknown as Record<string, unknown>).pageStyle;
    const style = resolvePageStyle(theme as Theme);
    expect(style.family).toBe('clean');
    expect(style.tokens.contentMaxWidth).toBeGreaterThan(0);
  });
});
