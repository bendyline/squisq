import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { VIEWPORT_PRESETS } from '@bendyline/squisq/schemas';
import {
  resolveTemplateContentPreviewResult,
  type TemplatePreviewSource,
} from '../templateContentPreviewResolver';

function previewSource(markdown: string): TemplatePreviewSource {
  const doc = markdownToDoc(parseMarkdown(markdown), { autoTemplates: false });
  const block = doc.blocks[0];
  if (!block) throw new Error('expected markdown to produce a block');
  return {
    block,
    theme: DEFAULT_THEME,
    viewport: VIEWPORT_PRESETS.landscape,
    basePath: '/',
  };
}

describe('template content previews', () => {
  it('previews alternative treatments of mixed prose and lists without a blanket warning', () => {
    const source = previewSource(`### What's in a model name

Take: Qwen 3.6 35B-A3B-Q4

- Family
- Series

Dense vs Mixture of Experts (MoE)

- All parameters
- A subset`);
    const content = resolveTemplateContentPreviewResult('content', source);
    const body = content.visual?.layers?.find((layer) => layer.id === 'body');

    expect(body && body.type === 'text' ? body.content.html : '').toContain(
      '</ul><p>Dense vs Mixture of Experts (MoE)</p><ul>',
    );
    for (const templateName of ['list', 'statHighlight', 'title']) {
      const result = resolveTemplateContentPreviewResult(templateName, source);
      expect(result.visual, templateName).not.toBeNull();
      expect(result.warning, templateName).toBeUndefined();
    }
    const list = resolveTemplateContentPreviewResult('list', source);
    expect(JSON.stringify(list.visual?.layers)).toContain('Family');
    expect(JSON.stringify(list.visual?.layers)).toContain('All parameters');
  });

  it('reports why stat and date previews cannot be derived', () => {
    expect(
      resolveTemplateContentPreviewResult('statHighlight', previewSource('## About Squisq')),
    ).toMatchObject({
      visual: null,
      warning: 'No stat found in this block',
    });

    expect(
      resolveTemplateContentPreviewResult('dateEvent', previewSource('## About Squisq')),
    ).toMatchObject({
      visual: null,
      warning: 'No date found in this block',
    });
  });

  it.each([
    ['statHighlight', '**42** countries joined the program.', '42'],
    ['statHighlight', 'Sales grew 3 times in a year.', '3 times'],
    ['dateEvent', 'Founded in March 2019.', 'Launch'],
    ['dateEvent', 'Built in the 19th century.', 'Launch'],
    ['dateEvent', 'Opened on 4 Sept 2021.', 'Launch'],
  ])('previews %s for "%s", as the slide draws it', (template, body, shown) => {
    const result = resolveTemplateContentPreviewResult(
      template,
      previewSource(`## Launch\n\n${body}`),
    );
    expect(result.warning).toBeUndefined();
    const texts = result.visual?.layers?.map((layer) =>
      layer.type === 'text' ? layer.content.text : '',
    );
    expect(texts).toContain(shown);
  });

  it('takes no stat from the sides of a dimension', () => {
    const source = previewSource('## Orbit\n\nThe orbit was 62 by 70 miles.');
    expect(resolveTemplateContentPreviewResult('statHighlight', source)).toEqual({
      visual: null,
      warning: 'No stat found in this block',
    });
  });

  it('previews a pull quote with its attribution once', () => {
    const source = previewSource(
      '## Words\n\n![Loom](loom.jpg)\n\n> It changed everything.\n>\n> — Ada Lovelace',
    );
    const { visual } = resolveTemplateContentPreviewResult('pullQuote', source);
    const texts = visual?.layers?.flatMap((layer) =>
      layer.type === 'text' ? [layer.content.text] : [],
    );
    expect(texts?.filter((text) => text.includes('Ada Lovelace'))).toEqual(['— Ada Lovelace']);
    expect(texts?.some((text) => text.includes('It changed everything.'))).toBe(true);
  });

  it('reports why image previews cannot be derived', () => {
    expect(
      resolveTemplateContentPreviewResult('imageWithCaption', previewSource('## About Squisq')),
    ).toMatchObject({
      visual: null,
      warning: 'No image found in this block',
    });
  });

  it('reports why video previews cannot be derived without media', () => {
    expect(
      resolveTemplateContentPreviewResult('videoWithCaption', previewSource('## About Squisq')),
    ).toMatchObject({
      visual: null,
      warning: 'No video found in this block',
    });

    expect(
      resolveTemplateContentPreviewResult('videoPullQuote', previewSource('## About Squisq')),
    ).toMatchObject({
      visual: null,
      warning: 'No video found in this block',
    });
  });

  it('renders an embedded video and does not mistake audio for video', () => {
    const source = previewSource('## Demo\n\n<video src="media/demo.mp4" controls></video>');
    for (const templateName of ['videoWithCaption', 'videoPullQuote']) {
      const preview = resolveTemplateContentPreviewResult(templateName, source);
      expect(preview.warning).toBeUndefined();
      expect(
        preview.visual?.layers?.some(
          (layer) => layer.type === 'video' && layer.content.src === 'media/demo.mp4',
        ),
      ).toBe(true);
    }

    expect(
      resolveTemplateContentPreviewResult(
        'videoPullQuote',
        previewSource('## Narration\n\n<audio src="audio/narration.webm" controls></audio>'),
      ),
    ).toMatchObject({ visual: null, warning: 'No video found in this block' });
  });

  it('keeps feature previews for images alongside prose and lists', () => {
    const source = previewSource(`## Model Notebook

Supporting context.

- Search the notes
- Ground the response

![Architecture](media/architecture.png)`);
    for (const templateName of ['leftFeature', 'rightFeature', 'imageWithCaption', 'pullQuote']) {
      const result = resolveTemplateContentPreviewResult(templateName, source);
      expect(result.warning, templateName).toBeUndefined();
      expect(
        result.visual?.layers?.some(
          (layer) => layer.type === 'image' && layer.content.src === 'media/architecture.png',
        ),
        templateName,
      ).toBe(true);
    }
  });

  it('previews Mermaid diagrams in the primary left and right feature cells', () => {
    const source = previewSource(
      '## RAG: Giving the Model a Notebook {[rightFeature]}\n\n```mermaid\nstateDiagram-v2\n[*] --> Chunk\nChunk --> Store\n```',
    );
    for (const templateName of ['rightFeature', 'leftFeature']) {
      const result = resolveTemplateContentPreviewResult(templateName, source);
      expect(result.warning, templateName).toBeUndefined();
      const diagram = result.visual?.layers?.find((layer) => layer.type === 'mermaid');
      expect(diagram?.position).toEqual({
        x: templateName === 'leftFeature' ? 0 : 960,
        y: 0,
        width: 960,
        height: 1080,
      });
    }
  });

  it('recognizes authored image params when previewing the current or another feature template', () => {
    const source = previewSource('## Architecture {[rightFeature imageSrc="media/authored.png"]}');
    const original = JSON.stringify(source.block);
    for (const templateName of ['rightFeature', 'leftFeature', 'imageWithCaption']) {
      const result = resolveTemplateContentPreviewResult(templateName, source);
      expect(result.warning, templateName).toBeUndefined();
      expect(
        result.visual?.layers?.some(
          (layer) => layer.type === 'image' && layer.content.src === 'media/authored.png',
        ),
        templateName,
      ).toBe(true);
    }
    expect(JSON.stringify(source.block)).toBe(original);
  });

  it('recognizes authored stats, dates and comparisons instead of requiring body matches', () => {
    for (const [templateName, markdown, expectedText] of [
      ['statHighlight', '## Adoption {[statHighlight stat="89%"]}', '89%'],
      ['dateEvent', '## Launch {[dateEvent date="Tomorrow"]}', 'Tomorrow'],
      [
        'comparisonBar',
        '## Comparison {[comparisonBar leftLabel="Before" leftValue="0" rightLabel="After" rightValue="12"]}',
        'After',
      ],
    ]) {
      const result = resolveTemplateContentPreviewResult(templateName, previewSource(markdown));
      expect(result.visual, templateName).not.toBeNull();
      expect(result.warning, templateName).toBeUndefined();
      expect(JSON.stringify(result.visual?.layers), templateName).toContain(expectedText);
    }
  });

  it('respects a heading already authored as a stat, date or quote', () => {
    for (const [templateName, markdown, expectedText] of [
      ['statHighlight', '## Sold Out {[statHighlight]}', 'Sold Out'],
      ['dateEvent', '## Tomorrow {[dateEvent]}', 'Tomorrow'],
      ['quote', '## Stay curious {[quote]}', 'Stay curious'],
    ]) {
      const result = resolveTemplateContentPreviewResult(templateName, previewSource(markdown));
      expect(result.warning, templateName).toBeUndefined();
      expect(JSON.stringify(result.visual?.layers), templateName).toContain(expectedText);
    }
  });

  it('does not treat decorative params as missing content being supplied', () => {
    expect(
      resolveTemplateContentPreviewResult(
        'imageWithCaption',
        previewSource('## About {[imageWithCaption colorScheme="blue"]}'),
      ),
    ).toMatchObject({ visual: null, warning: 'No image found in this block' });
    expect(
      resolveTemplateContentPreviewResult(
        'list',
        previewSource('## About {[list colorScheme="blue"]}'),
      ),
    ).toMatchObject({ visual: null, warning: 'No list found in this block' });
    expect(
      resolveTemplateContentPreviewResult('map', previewSource('## About {[map mapStyle="road"]}')),
    ).toMatchObject({ visual: null, warning: 'No map location found in this block' });
  });

  it('recognizes structured template data and raw typed inputs', () => {
    const imageSource = previewSource('## Architecture');
    imageSource.block.template = 'rightFeature';
    imageSource.block.templateData = { imageSrc: 'media/structured.png' };
    for (const templateName of ['rightFeature', 'leftFeature']) {
      const imagePreview = resolveTemplateContentPreviewResult(templateName, imageSource);
      expect(imagePreview.warning).toBeUndefined();
      expect(JSON.stringify(imagePreview.visual?.layers)).toContain('media/structured.png');
    }

    const tableSource = previewSource('## Totals');
    Object.assign(tableSource.block, { headers: ['Category', 'Total'], rows: [['Revenue', '42']] });
    const tablePreview = resolveTemplateContentPreviewResult('dataTable', tableSource);
    expect(tablePreview.warning).toBeUndefined();
    expect(JSON.stringify(tablePreview.visual?.layers)).toContain('Revenue');
  });

  it('uses authored data fences across template choices', () => {
    const source = previewSource(
      '## Adoption\n\n```json data\n{"stat":"89%","description":"Teams using Squisq"}\n```',
    );
    const result = resolveTemplateContentPreviewResult('statHighlight', source);
    expect(result.warning).toBeUndefined();
    expect(JSON.stringify(result.visual?.layers)).toContain('89%');
    expect(JSON.stringify(result.visual?.layers)).toContain('Teams using Squisq');
  });

  it('distinguishes scheduled video from the inline video a template needs', () => {
    const source = previewSource(
      '## Recording\n\n{[video src=media/recording.mp4 placement=picture-in-picture]}',
    );
    expect(source.block.media?.[0].kind).toBe('video');
    expect(resolveTemplateContentPreviewResult('videoWithCaption', source)).toMatchObject({
      visual: null,
      warning: "This template needs an inline video; this block's video plays separately",
    });
  });

  it('distinguishes a single image from no images for the photo grid', () => {
    expect(
      resolveTemplateContentPreviewResult(
        'photoGrid',
        previewSource('## Gallery\n\n![One](media/one.png)'),
      ),
    ).toMatchObject({ visual: null, warning: 'Photo Grid needs at least two images' });
  });

  it('previews diagrams authored in a body fence', () => {
    const result = resolveTemplateContentPreviewResult(
      'diagram',
      previewSource(`## Flow

\`\`\`diagram
┌────────┐       ┌────────┐
│ Input  │──────▶│ Output │
└────────┘       └────────┘
\`\`\``),
    );
    expect(result.visual).not.toBeNull();
    expect(result.warning).toBeUndefined();
    expect(JSON.stringify(result.visual?.layers)).toContain('Output');
  });
});

describe('media-led template previews', () => {
  const templates = ['topFeature', 'bottomFeature', 'mediaOnly'];

  it.each(templates)('previews %s with the section’s clip', (templateName) => {
    const result = resolveTemplateContentPreviewResult(
      templateName,
      previewSource('## Demo\n\nThe walkthrough.\n\n<video src="video/demo.mp4" controls></video>'),
    );
    expect(result.warning).toBeUndefined();
    expect(result.visual?.layers?.some((layer) => layer.type === 'video')).toBe(true);
  });

  it.each(templates)('asks for media before previewing %s', (templateName) => {
    const result = resolveTemplateContentPreviewResult(
      templateName,
      previewSource('## Notes\n\nJust prose here.'),
    );
    expect(result.visual).toBeNull();
    expect(result.warning).toBe('No image or video found in this block');
  });

  it('previews the whole-section templates from the shape of the body', () => {
    const twoLists = previewSource(
      '## Plan\n\n**Pros**\n\n- Cheap\n- Quick\n\n**Cons**\n\n- Risky\n- New',
    );
    const cases: [string, TemplatePreviewSource, string][] = [
      ['compare', twoLists, 'side-1-label'],
      ['groups', twoLists, 'group-1-label'],
      [
        'pairs',
        previewSource('## FAQ\n\n**Is it free?**\n\nYes, for one user.\n\n**Offline?**\n\nYes.'),
        'pair-1-right',
      ],
      [
        'insight',
        previewSource('## Sales\n\nSales doubled.\n\n| Q | $ |\n| - | - |\n| 1 | 2 |\n| 2 | 4 |'),
        'takeaway',
      ],
      ['keyPoint', previewSource('## Drill\n\nPractice it. It pays off later.'), 'point'],
      ['callout', previewSource('## Care\n\n> [!WARNING]\n> Back up first.'), 'callout'],
    ];
    for (const [templateName, source, layer] of cases) {
      const { visual, warning } = resolveTemplateContentPreviewResult(templateName, source);
      expect(warning, templateName).toBeUndefined();
      expect(visual?.layers?.map(({ id }) => id).join(' '), templateName).toContain(layer);
    }
  });

  it('says in a sentence what a whole-section template needs', () => {
    const prose = previewSource('## About\n\nSome context.');
    const warningFor = (templateName: string, source = prose) =>
      resolveTemplateContentPreviewResult(templateName, source).warning;
    expect(warningFor('compare')).toBe('Needs two titled lists.');
    expect(warningFor('groups')).toBe('Needs two to five titled lists.');
    expect(warningFor('pairs')).toMatch(/^Needs pairs, .*\.$/);
    expect(warningFor('insight')).toMatch(/^Needs a short paragraph .*\.$/);
    expect(warningFor('keyPoint', previewSource('## A\n\n- One\n- Two'))).toMatch(/^Needs .*\.$/);
    expect(warningFor('matrix', previewSource('## Empty'))).toBe('No list found in this block');
  });

  it('does not take a plain list or code for the picture a feature template needs', () => {
    const list = previewSource('## Options\n\n- Speed\n- Trust\n- Reach');
    const code = previewSource(
      "## Policy\n\n```text\nimg-src 'self'\n  data:\nfont-src 'self'\n```",
    );
    const tree = previewSource('## Files\n\n```tree\nsrc/\n├── a.ts\n└── b.ts\n```');
    for (const templateName of ['leftFeature', 'topFeature', 'mediaOnly']) {
      expect(resolveTemplateContentPreviewResult(templateName, list).visual).toBeNull();
      expect(resolveTemplateContentPreviewResult(templateName, code).visual).toBeNull();
      expect(resolveTemplateContentPreviewResult(templateName, tree).visual).not.toBeNull();
    }
  });

  it('previews two columns and comparison bars only where the block would draw them', () => {
    const columns = resolveTemplateContentPreviewResult(
      'twoColumn',
      previewSource('## Where it runs\n\n- Web: in a browser\n- Desktop: in your folders'),
    );
    expect(JSON.stringify(columns.visual?.layers)).toContain('in your folders');
    expect(
      resolveTemplateContentPreviewResult(
        'twoColumn',
        previewSource('## Where it runs\n\n- Web\n- Desktop\n- Phone'),
      ),
    ).toEqual({ visual: null, warning: 'Needs a list of exactly two short or labelled items.' });
    expect(
      resolveTemplateContentPreviewResult(
        'comparisonBar',
        previewSource(
          '## Sales\n\n| Region | Share |\n| --- | --- |\n| East | 40 |\n| West | 60 |',
        ),
      ),
    ).toEqual({
      visual: null,
      warning: 'Needs two values in its block tag: leftValue and rightValue.',
    });
  });

  it('says so when a template would draw a different picture', () => {
    const three = '## Options\n\n- One: a\n- Two: b\n- Three: c';
    expect(resolveTemplateContentPreviewResult('matrix', previewSource(three))).toEqual({
      visual: null,
      warning: 'This would be drawn as cards: a matrix places exactly four items and this has 3.',
    });
    expect(resolveTemplateContentPreviewResult('cards', previewSource(three)).visual).toBeTruthy();
    // The type the block already has shows what it draws now.
    const own = resolveTemplateContentPreviewResult(
      'matrix',
      previewSource(three.replace('Options', 'Options {[matrix]}')),
    );
    expect(own.visual).toBeTruthy();
    expect(own.warning).toBeUndefined();
  });

  it('offers groups, not a comparison, for three titled lists', () => {
    const source = previewSource(
      '## Plans\n\n**Free**\n\n- One user\n\n**Team**\n\n- Ten users\n\n**Big**\n\n- Everyone',
    );
    expect(resolveTemplateContentPreviewResult('groups', source).visual).toBeTruthy();
    expect(resolveTemplateContentPreviewResult('compare', source).warning).toBe(
      'This would be drawn as groups: a comparison sets two lists and this has 3.',
    );
  });
});
