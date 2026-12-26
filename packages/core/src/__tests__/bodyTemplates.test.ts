import { describe, expect, it } from 'vitest';
import type { DocBlock } from '../schemas/BlockTemplates.js';
import type { Block, Layer, TextLayer } from '../schemas/Doc.js';
import { buildPreviewDoc } from '../doc/buildPreviewDoc.js';
import { materializePageSections } from '../doc/page/materializePageSection.js';
import { flattenBlocks, markdownToDoc } from '../doc/markdownToDoc.js';
import { docToMarkdown } from '../doc/docToMarkdown.js';
import { expandDocBlocks, materializeBlockLayers } from '../doc/templates/index.js';
import { parseMarkdown, stringifyMarkdown } from '../markdown/index.js';
import { classifyBody, profileBlockContents } from '../recommend/index.js';
import { recommendTemplatesForBlock } from '../recommend/templates.js';
import { THEMES } from '../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';
import { unplacedLayers } from './materializeTestUtils.js';

const PROS = '**Pros**\n\n- Costs a third less\n- Builds in half the time\n';
const CONS = '**Cons**\n\n- Two weeks of migration\n- Everyone relearns it\n';
const TABLE = '| Quarter | Revenue |\n|---|---|\n| Q1 | 1.2 |\n| Q2 | 1.6 |\n| Q3 | 2.1 |\n';

const bodyOf = (markdown: string) => parseMarkdown(markdown).children;
const sectionOf = (markdown: string): Block =>
  flattenBlocks(markdownToDoc(parseMarkdown(markdown)).blocks).find(
    (block) => block.sourceHeading,
  )!;
/** The section as the slide the player draws. */
const slideOf = (markdown: string): DocBlock => {
  const slides = buildPreviewDoc(markdownToDoc(parseMarkdown(markdown))).blocks;
  return slides[slides.length - 1] as unknown as DocBlock;
};
const textsOf = (layers: readonly Layer[]) =>
  layers.filter((layer): layer is TextLayer => layer.type === 'text');
const wordsOn = (layers: readonly Layer[]) =>
  textsOf(layers)
    .map((layer) => layer.content.text)
    .join('\n');

describe('which template draws a whole body', () => {
  const picked: [string, string, string | undefined][] = [
    ['two titled lists', `## Should we move?\n\n${PROS}\n${CONS}`, 'compare'],
    ['a line, then two titled lists', `## Move?\n\nWe weighed it.\n\n${PROS}\n${CONS}`, 'compare'],
    [
      'a list whose two items hold lists',
      '## Pros and cons\n\n- Pros\n  - Cheaper\n  - Faster\n- Cons\n  - Migration\n  - Retraining',
      'compare',
    ],
    [
      'three titled lists',
      '## Plans\n\n**Free**\n\n- One user\n- 1 GB\n\n**Team**\n\n- Ten users\n- 100 GB\n\n**Company**\n\n- Everyone\n- Single sign-on',
      'groups',
    ],
    [
      'alternating labels',
      '## Sleep\n\n- Myth: you can catch up\n- Fact: it takes days\n- Myth: snoring is harmless\n- Fact: it can be a sign of apnea',
      'pairs',
    ],
    [
      'questions and answers',
      '## Questions\n\n**Is it free?**\n\nYes, for one user.\n\n**Can I export?**\n\nTo Word and PDF.',
      'pairs',
    ],
    ['a sentence and a table', `## Revenue\n\nIt rose every quarter.\n\n${TABLE}`, 'insight'],
    [
      'a sentence and a code sample',
      '## Install\n\nOne command does it all.\n\n```bash\nnpm install squisq\n```',
      'insight',
    ],
    [
      'a sentence and a quotation',
      '## Pilot\n\nIt ran for six weeks.\n\n> It changed how we work.\n>\n> — Dana, ops lead',
      'insight',
    ],
    ['one alert', '## Before you start\n\n> [!WARNING]\n> Back up first.', 'callout'],
    ['one directive', '## Before you start\n\n:::tip\nUse the cache.\n:::', 'callout'],
  ];
  it.each(picked)('draws %s', (_name, markdown, template) => {
    const block = sectionOf(markdown);
    expect(block.template).toBe(template);
    expect(block.autoTemplate).toBe(true);
    // Automatic picks are never written into the author's document.
    const doc = markdownToDoc(parseMarkdown(markdown));
    expect(stringifyMarkdown(docToMarkdown(doc))).not.toContain('{[');
  });

  const left: [string, string][] = [
    ['prose', '## Harbor\n\nThe waterfront was redesigned last year. It is **busier** now.'],
    ['an alert among prose', '## Setup\n\nInstall it.\n\n> [!NOTE]\n> Needs 24.\n\nThen run it.'],
    ['a list with a stray table', `## Mixed\n\n${PROS}\n${TABLE}\n${CONS}`],
    [
      'a list and a picture language',
      '## Flow\n\nHow it goes.\n\n```mermaid\ngraph LR; A-->B\n```',
    ],
  ];
  it.each(left)('leaves %s as content', (_name, markdown) => {
    expect(sectionOf(markdown).autoTemplate).toBeUndefined();
  });

  it('leaves a fence a host may draw as a widget alone, and never shows it twice', () => {
    const fence = '```gezel-action\nkind: create-task\n```';
    expect(sectionOf(`## Report\n\nSome findings.\n\n${fence}`).autoTemplate).toBeUndefined();
    const doc = markdownToDoc(parseMarkdown(`## Report {[insight]}\n\nSome findings.\n\n${fence}`));
    const [{ section }] = materializePageSections(doc, { widgetFenceLangs: ['gezel-action'] });
    // Once in the body's nodes and once in its plain-text projection.
    expect(JSON.stringify(section.slots).match(/create-task/gu)).toHaveLength(2);
    expect(section.slots.richContent).toBeUndefined();
  });

  it('puts "vs" only between two sides the author set against each other', () => {
    const markOf = (heading: string, a: string, b: string) =>
      classifyBody(bodyOf(`**${a}**\n\n- One\n- Two\n\n**${b}**\n\n- Three\n- Four`), { heading })
        ?.inputs?.mark;
    expect(markOf('Remote or office?', 'Remote', 'Office')).toBeUndefined();
    expect(markOf('Housing', 'Buying a house', 'Renting a house')).toBeUndefined();
    expect(markOf('Our week', 'Shipped', 'Hiring news')).toBe('none');
  });

  it('offers a key point without applying it', () => {
    const contents = bodyOf('**Nobody rehearses the plan.** Teams that did were back in an hour.');
    expect(classifyBody(contents)).toMatchObject({ template: 'keyPoint', confidence: 'weak' });
    const { recommended } = recommendTemplatesForBlock(profileBlockContents(contents), [
      'keyPoint',
      'content',
    ]);
    expect(recommended).toContain('keyPoint');
  });

  it('gives a short line and its list the list’s own drawing, with the line above it', () => {
    const block = sectionOf(
      '## Why it works\n\nThree things carry it.\n\n- Speed: it loads in a second\n- Trust: nothing is hidden\n- Reach: it works offline',
    );
    expect(block.template).toBe('cards');
    expect(block.templateData?.lead).toBe('Three things carry it.');
    const { layers } = materializeBlockLayers(block as unknown as DocBlock);
    expect(wordsOn(layers)).toContain('Three things carry it.');
  });
});

/** Bodies for each template, and every phrase the slide must show. */
const SLIDES: Record<string, { markdown: string; words: string[] }> = {
  compare: {
    markdown: `## Should we move?\n\nWe weighed it last week.\n\n${PROS}\n${CONS}\nWe decide on Friday.`,
    words: [
      'Should we move?',
      'We weighed it last week.',
      'Pros',
      'Costs a third less',
      'Builds in half the time',
      'Cons',
      'Everyone relearns it',
      'We decide on Friday.',
    ],
  },
  groups: {
    markdown:
      '## Plans\n\n**Free**\n\n- One user\n- 1 GB\n\n**Team**\n\n- Ten users\n- 100 GB\n\n**Company**\n\n1. Everyone\n2. Single sign-on',
    words: ['Free', 'One user', 'Team', '100 GB', 'Company', '2.', 'Single sign-on'],
  },
  pairs: {
    markdown:
      '## Sleep\n\n- Myth: you can catch up\n- Fact: it takes days\n- Myth: snoring is harmless\n- Fact: it can be a sign of apnea',
    words: ['Myth', 'Fact', 'you can catch up', 'it can be a sign of apnea'],
  },
  insight: {
    markdown: `## Revenue\n\nIt rose every quarter.\n\n${TABLE}\nThe team plan did it.`,
    words: ['It rose every quarter.', 'Q1', 'Q3', '1.6', '2.1', 'The team plan did it.'],
  },
  keyPoint: {
    markdown:
      '## The point {[keyPoint]}\n\n**Nobody rehearses the plan.** Teams that did were back in an hour.',
    words: ['The point', 'Nobody rehearses the plan.', 'Teams that did were back in an hour.'],
  },
  callout: {
    markdown: '## Before you start\n\n> [!WARNING] Read this\n> Back up first.\n>\n> - Export it',
    words: ['Before you start', 'Read this', 'Back up first.', 'Export it'],
  },
};

describe.each(Object.entries(SLIDES))('the %s slide', (template, { markdown, words }) => {
  it('shows every word of the section', () => {
    const slide = slideOf(markdown);
    expect((slide as { template?: string }).template).toBe(template);
    const { layers, diagnostic } = materializeBlockLayers(slide);
    expect(diagnostic).toBeUndefined();
    for (const phrase of words) expect(wordsOn(layers), phrase).toContain(phrase);
  });

  it.each(['landscape', 'portrait', 'square'] as const)('stays inside a %s frame', (preset) => {
    const viewport = VIEWPORT_PRESETS[preset];
    for (const theme of Object.values(THEMES)) {
      const { layers } = materializeBlockLayers(slideOf(markdown), { theme, viewport });
      expect(new Set(layers.map((layer) => layer.id)).size, 'layer ids').toBe(layers.length);
      for (const { id, position } of layers) {
        const { x, y, width, height, anchor } = position;
        if (![x, y, width, height].every((value) => typeof value === 'number')) continue;
        const [w, h] = [Number(width), Number(height)];
        const left = Number(x) - (anchor === 'center' ? w / 2 : 0);
        const top = Number(y) - (anchor === 'center' ? h / 2 : 0);
        const where = `${theme.id} ${id}`;
        expect(left, where).toBeGreaterThanOrEqual(-1);
        expect(top, where).toBeGreaterThanOrEqual(-1);
        expect(left + w, where).toBeLessThanOrEqual(viewport.width + 1);
        expect(top + h, where).toBeLessThanOrEqual(viewport.height + 1);
      }
    }
  });

  it('draws the same from its inputs alone, without a body', () => {
    const slide = slideOf(markdown) as unknown as Record<string, unknown>;
    const { contents: _contents, ...authored } = slide;
    const { layers } = materializeBlockLayers(authored as unknown as DocBlock);
    for (const phrase of words) expect(wordsOn(layers), phrase).toContain(phrase);
  });
});

describe('what the body templates promise', () => {
  const layersOf = (markdown: string) => materializeBlockLayers(slideOf(markdown)).layers;

  it('places every side when a point holds a word wider than its column', () => {
    const address = `https://example.com/${'a-very-long-path/'.repeat(8)}end`;
    const groups = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].map((title, index) => ({
      title,
      items: [index ? 'short' : address],
    }));
    for (const viewport of [VIEWPORT_PRESETS.landscape, VIEWPORT_PRESETS.portrait])
      for (const input of [
        { template: 'compare', groups: groups.slice(0, 2) },
        { template: 'groups', groups },
      ]) {
        const authored = { id: 'b', duration: 5, audioSegment: 0, title: 'T', ...input };
        const layers = materializeBlockLayers(authored as unknown as DocBlock, { viewport }).layers;
        expect(wordsOn(layers)).toContain(address);
        expect(unplacedLayers(layers), input.template).toEqual([]);
      }
  });

  it('lists the items an insight was given over the ones in its body', () => {
    const slide = slideOf(
      '## Plan {[insight]}\n\nTwo things matter.\n\n- *First* point\n- Second point',
    );
    const drawn = (items?: string[]) => {
      const layers = materializeBlockLayers({ ...slide, ...(items ? { items } : {}) } as DocBlock);
      return textsOf(layers.layers).filter((layer) => /^evidence-item-\d+$/u.test(layer.id));
    };
    // The body's own markup is kept while the items are the body's.
    expect(drawn()[0]!.content.html).toContain('<em>');
    expect(wordsOn(drawn(['Alpha', 'Beta']))).toBe('Alpha\nBeta');
  });

  it('ticks what is for and crosses what is against, whichever comes first', () => {
    const marks = (markdown: string) => layersOf(markdown).filter((layer) => layer.type === 'path');
    const [tick] = marks(`## Move?\n\n${PROS}\n${CONS}`);
    const [cross] = marks(`## Move?\n\n${CONS}\n${PROS}`);
    expect(tick?.id).toBe('side-0-item-0-mark');
    expect(cross?.id).toBe('side-0-item-0-mark');
    expect(tick?.type === 'path' && tick.content.stroke).not.toBe(
      cross?.type === 'path' && cross.content.stroke,
    );
    // Sides for and against need nothing between them.
    expect(layersOf(`## Move?\n\n${PROS}\n${CONS}`).some(({ id }) => id === 'compare-mark')).toBe(
      false,
    );
  });

  it('sets an arrow between two states in order', () => {
    const layers = layersOf(
      '## What changed\n\n**Before**\n\n- By hand\n- Every Monday\n\n**After**\n\n- By itself\n- Every night',
    );
    expect(textsOf(layers).find(({ id }) => id === 'compare-mark-text')?.content.text).toBe('→');
  });

  it('keeps links and emphasis inside the points', () => {
    const layers = layersOf(
      '## Move?\n\n**Pros**\n\n- See the [plan](https://example.com)\n- `fast`\n\n**Cons**\n\n- Slow to learn\n- Big',
    );
    const [linked, code] = textsOf(layers).filter(({ id }) => /^side-0-item-\d$/u.test(id));
    expect(linked?.content.html).toContain('href="https://example.com"');
    expect(code?.content.html).toContain('<code>fast</code>');
  });

  it('draws comparable numbers as a chart and anything else as the table', () => {
    const ids = (markdown: string) => layersOf(markdown).map(({ id }) => id);
    expect(ids(SLIDES.insight!.markdown).some((id) => id.startsWith('evidence-mark'))).toBe(true);
    const wordsTable =
      '## Plans\n\nOnly the top plan has it all.\n\n| | Team | Company |\n|---|---|---|\n| SSO | No | Yes |\n| Log | No | Yes |';
    expect(layersOf(wordsTable).some((layer) => layer.type === 'table')).toBe(true);
    expect(ids(wordsTable).some((id) => id.startsWith('evidence-mark'))).toBe(false);
  });

  it('shows a body too long for the drawing as content, losing nothing', () => {
    const long = Array.from({ length: 7 }, (_, i) => `- Point ${i} ${'and more words '.repeat(9)}`);
    const markdown = `## Long {[compare]}\n\n**Left**\n\n${long.join('\n')}\n\n**Right**\n\n${long.join('\n')}`;
    const { layers, diagnostic } = materializeBlockLayers(slideOf(markdown));
    expect(diagnostic).toMatchObject({ code: 'template-drew-nothing' });
    const words = wordsOn(layers);
    // Once on each side.
    for (let i = 0; i < 7; i += 1) expect(words.split(`Point ${i} `)).toHaveLength(3);
  });

  it.each([
    ['an alert', '> [!NOTE]\n> Mind the gap.'],
    ['a table', '| Kind | Note |\n|---|---|\n| Gap | Mind the gap. |'],
    ['a quotation', '> Mind the gap.'],
  ])('keeps %s that a concept template has no place for', (_name, extra) => {
    for (const template of ['cards', 'process', 'hub']) {
      const { layers } = materializeBlockLayers(
        slideOf(`## Boarding {[${template}]}\n\nStep on when the doors open.\n\n${extra}`),
        { viewport: VIEWPORT_PRESETS.landscape },
      );
      expect(JSON.stringify(layers), template).toContain('Mind the gap.');
      expect(wordsOn(layers), template).toContain('Step on when the doors open.');
    }
  });

  it('leaves a template without its shape as content rather than an empty frame', () => {
    for (const template of ['compare', 'groups', 'pairs', 'insight', 'callout']) {
      const { layers } = materializeBlockLayers(
        slideOf(`## Alone {[${template}]}\n\nOnly one plain sentence here.`),
      );
      expect(wordsOn(layers), template).toContain('Only one plain sentence here.');
    }
  });

  it('reveals a comparison one side at a time', () => {
    const [block] = expandDocBlocks([
      { ...(slideOf(SLIDES.compare!.markdown) as unknown as Block), build: { mode: 'items' } },
    ]);
    const steps = new Set(
      block!.layers!.map((layer) => layer.buildStep).filter((s) => s !== undefined),
    );
    expect(steps.size).toBe(2);
  });
});

describe('how the body templates fit their words', () => {
  const drawnOn = (markdown: string, preset: 'landscape' | 'portrait' = 'landscape') =>
    materializeBlockLayers(slideOf(markdown), { viewport: VIEWPORT_PRESETS[preset] }).layers;
  const byId = (layers: readonly Layer[], id: string) => layers.find((layer) => layer.id === id)!;
  const seasons = ['Spring', 'Early summer', 'High summer', 'Autumn', 'Winter']
    .map((season) => `**${season}**\n\n- Quay repairs\n- Ferry trials\n`)
    .join('\n');

  it('breaks a list title before it would paint past its column', () => {
    // The renderer wraps at half an em a letter, so it takes "High summer" for
    // one line and would shrink it alone, beside titles at full size.
    const titles = textsOf(drawnOn(`## Season\n\n${seasons}`, 'portrait')).filter((layer) =>
      /^group-\d-label$/u.test(layer.id),
    );
    expect(titles.map((layer) => layer.content.text)).toEqual([
      'Spring',
      'Early\nsummer',
      'High\nsummer',
      'Autumn',
      'Winter',
    ]);
    expect(new Set(titles.map((layer) => layer.content.style.fontSize)).size).toBe(1);
  });

  it('gives stacked sides the height of their own words', () => {
    const long = PROS + '- Three people know it already\n- The licence is paid for\n';
    const layers = drawnOn(`## Move?\n\n${long}\n${CONS}`, 'portrait');
    const [first, second] = ['side-0', 'side-1'].map((id) => byId(layers, id).position);
    expect(first!.height).toBeGreaterThan(second!.height as number);
    expect((first!.y as number) + (first!.height as number)).toBeLessThan(second!.y as number);
  });

  it('keeps every word of a long headline in portrait', () => {
    const title =
      'Choosing between the two very different ways of running the spring harbor festival this year';
    const layer = byId(drawnOn(`## ${title}\n\n${PROS}\n${CONS}`, 'portrait'), 'title');
    expect((layer as TextLayer).content.text).toBe(title);
    expect((layer as TextLayer).content.style.maxLines).toBeUndefined();
  });

  it('shows the table where a chart would print its values over each other', () => {
    const rows = [2022, 2023, 2024, 2025, 2026]
      .map((year, at) => `| ${year} | ${310 + at * 20} | ${210 - at} | ${120 + at * 9} |`)
      .join('\n');
    const markdown = `## Prices\n\nTonnage rose by a fifth.\n\n| Year | Herring | Cod | Mackerel |\n|---|---|---|---|\n${rows}\n`;
    const hasTable = (layers: readonly Layer[]) => layers.some((layer) => layer.type === 'table');
    expect(hasTable(drawnOn(markdown))).toBe(false);
    expect(hasTable(drawnOn(markdown, 'portrait'))).toBe(true);
    // An author who asked for the chart gets it.
    const asked = markdown.replace('## Prices', '## Prices {[insight chart=column]}');
    expect(hasTable(drawnOn(asked, 'portrait'))).toBe(false);
  });

  it('reserves the lines the browser will draw, not the rough count of the plain renderer', () => {
    // Forty letters at half an em are two lines here; the words need only one.
    const layers = drawnOn(
      '## Sleep\n\n- Myth: snoring is harmless\n- Fact: loud snoring can be a sign of sleep apnea\n- Myth: older people need less sleep\n- Fact: they need the same',
    );
    const [loud, short] = ['pair-0', 'pair-1'].map((id) => byId(layers, id).position.height);
    expect(loud).toBe(short);
  });

  it('does not call a ticked point a list item, which would get a bullet as well', () => {
    const points = textsOf(drawnOn(`## Move?\n\n${PROS}\n${CONS}`)).filter((layer) =>
      /^side-\d-item-\d$/u.test(layer.id),
    );
    expect(points).toHaveLength(4);
    expect(points.every((layer) => !layer.content.paragraphs)).toBe(true);
  });
});

describe('the body templates on a page', () => {
  /** Every string a page section holds, whatever slot it is in. */
  const strings = (value: unknown): string[] =>
    typeof value === 'string'
      ? [value]
      : value && typeof value === 'object'
        ? Object.values(value).flatMap(strings)
        : [];
  const sectionsOf = (markdown: string) =>
    materializePageSections(markdownToDoc(parseMarkdown(markdown))).map(({ section }) => section);

  const kinds: Record<string, string> = {
    compare: 'card-grid',
    groups: 'card-grid',
    pairs: 'table-section',
    insight: 'prose',
    keyPoint: 'prose',
    callout: 'prose',
  };
  it.each(Object.entries(SLIDES))('reads %s as text, with every word', (name, slide) => {
    const sections = sectionsOf(slide.markdown);
    expect(sections.map((section) => section.kind)).toContain(kinds[name]);
    const shown = strings(sections).join('\n');
    // A numbered point is an ordered list on a page, not a typed "2.".
    for (const phrase of slide.words.filter((word) => word !== '2.'))
      expect(shown, phrase).toContain(phrase);
  });

  it('keeps an alert an alert', () => {
    const [section] = sectionsOf('## Before you start\n\n> [!WARNING]\n> Back up first.');
    expect(JSON.stringify(section)).toContain('"alert":"warning"');
  });
});
