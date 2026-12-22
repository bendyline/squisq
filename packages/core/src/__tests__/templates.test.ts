import { describe, it, expect } from 'vitest';
import {
  expandDocBlocks,
  getAvailableTemplates,
  hasTemplate,
  templateRegistry,
  createTemplateContext,
  DEFAULT_THEME,
  VIEWPORT_PRESETS,
} from '../doc/templates/index';
import type { TemplateBlock } from '../schemas/BlockTemplates';
import { resolveTheme } from '../schemas/themeLibrary';
import type { Block, Layer, TextLayer } from '../schemas/Doc';
import type { RuntimeTemplateRegistry } from '../doc/templates/index';
import { materializeBlockLayersWithRuntime } from '../doc/materializeBlockLayers';
import { CAPTION_BASELINE_SHIFT_EM } from '../doc/templates/captionUtils';
import { materializeLayers } from './materializeTestUtils';

/** A percentage position value as a number (`'74%'` → 74). */
function pctOf(value: string | number | undefined): number {
  return parseFloat(String(value));
}

/** Vertical centre of a layer's box, % of the frame: its anchor, or the middle of a top-left box. */
function boxCenterY(layer: Layer): number {
  const { y, height, anchor } = layer.position;
  return anchor === 'center' || height === undefined ? pctOf(y) : pctOf(y) + pctOf(height) / 2;
}
import { markdownToDoc } from '../doc/markdownToDoc';
import { parseMarkdown } from '../markdown/parse';

function materializeTemplateForTest(
  block: TemplateBlock,
  context: ReturnType<typeof createTemplateContext>,
  registry: RuntimeTemplateRegistry = templateRegistry as unknown as RuntimeTemplateRegistry,
): Block {
  const { layers } = materializeBlockLayersWithRuntime(
    block,
    {
      theme: context.theme,
      viewport: context.viewport,
      persistentLayers: false,
      blockIndex: context.blockIndex,
      totalBlocks: context.totalBlocks,
      failureMode: 'empty',
    },
    { registry, templateContext: context, applyRenderStyle: false },
  );
  return {
    id: block.id,
    startTime: 0,
    duration: block.duration,
    audioSegment: block.audioSegment,
    ...(layers.length > 0 ? { layers } : {}),
    transition: block.transition,
    template: block.template,
  };
}

describe('templateRegistry', () => {
  it('contains all expected templates', () => {
    const expected = [
      'title',
      'sectionHeader',
      'content',
      'statHighlight',
      'quote',
      'factCard',
      'twoColumn',
      'dateEvent',
      'imageWithCaption',
      'leftFeature',
      'rightFeature',
      'map',
      'fullBleedQuote',
      'list',
      'photoGrid',
      'definitionCard',
      'comparisonBar',
      'pullQuote',
      'videoWithCaption',
      'videoPullQuote',
      'dataTable',
      'barChart',
      'columnChart',
      'pieChart',
      'donutChart',
      'lineChart',
      'areaChart',
      'scatterChart',
    ];
    for (const name of expected) {
      expect(templateRegistry).toHaveProperty(name);
      const tpl = (templateRegistry as Record<string, unknown>)[name];
      expect(typeof tpl).toBe('function');
    }
  });
});

describe('getAvailableTemplates', () => {
  it('returns array of template names', () => {
    const templates = getAvailableTemplates();
    expect(templates).toContain('title');
    expect(templates).toContain('sectionHeader');
    expect(templates.length).toBeGreaterThanOrEqual(15);
  });
});

describe('hasTemplate', () => {
  it('returns true for existing templates', () => {
    expect(hasTemplate('title')).toBe(true);
    expect(hasTemplate('statHighlight')).toBe(true);
  });

  it('returns false for unknown templates', () => {
    expect(hasTemplate('nonexistent')).toBe(false);
  });
});

describe('canonical template materialization', () => {
  it('renders the complete body with the content template', () => {
    const markdown = parseMarkdown(
      '# Operational detail {[content]}\n\nFirst complete paragraph.\n\nSecond complete paragraph.',
    );
    const doc = markdownToDoc(markdown);
    const block = doc.blocks[0] as TemplateBlock;
    const context = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    const result = materializeTemplateForTest(block, context);
    const renderedText = (result.layers ?? [])
      .filter((layer): layer is TextLayer => layer.type === 'text')
      .map((layer) => layer.content.text)
      .join('\n');

    expect(renderedText).toContain('Operational detail');
    expect(renderedText).toContain('First complete paragraph.');
    expect(renderedText).toContain('Second complete paragraph.');
  });

  it('expands titleSlide template into layers', () => {
    const block: TemplateBlock = {
      template: 'title',
      id: 'title-1',
      duration: 10,
      audioSegment: 0,
      title: 'Test Title',
      subtitle: 'Test Subtitle',
    };
    const context = createTemplateContext(DEFAULT_THEME, 0, 5, VIEWPORT_PRESETS.landscape);
    const result = materializeTemplateForTest(block, context);

    expect(result.id).toBe('title-1');
    expect(result.duration).toBe(10);
    expect(result.layers ?? []).toBeInstanceOf(Array);
    expect((result.layers ?? []).length).toBeGreaterThan(0);
  });

  it('adds breathing room before the subtitle when a title wraps', () => {
    const block: TemplateBlock = {
      template: 'title',
      id: 'wrapped-title',
      duration: 10,
      audioSegment: 0,
      title: 'DocBlocks: one Markdown file, many finished forms',
      subtitle: 'Local-first writing for pages, documents, slideshows, and video',
    };
    const viewport = VIEWPORT_PRESETS.landscape;
    const context = createTemplateContext(DEFAULT_THEME, 0, 1, viewport);
    const result = materializeTemplateForTest(block, context);
    const title = (result.layers ?? []).find(
      (layer): layer is TextLayer => layer.type === 'text' && layer.id === 'title',
    );
    const subtitle = (result.layers ?? []).find(
      (layer): layer is TextLayer => layer.type === 'text' && layer.id === 'subtitle',
    );
    expect(title).toBeDefined();
    expect(subtitle).toBeDefined();

    const yPx = (layer: TextLayer) =>
      (Number.parseFloat(String(layer.position.y)) / 100) * viewport.height;
    const titleFontSize = title!.content.style.fontSize;
    const subtitleFontSize = subtitle!.content.style.fontSize;
    const estimatedTwoLineTitleBottom = yPx(title!) + titleFontSize * 1.15;
    const estimatedSubtitleTop = yPx(subtitle!) - (subtitleFontSize * 1.5) / 2;

    expect(estimatedSubtitleTop - estimatedTwoLineTitleBottom).toBeGreaterThanOrEqual(
      56 + titleFontSize * 0.24,
    );
  });

  it('expands leftFeature template with image on the left half and left-aligned text right', () => {
    const block: TemplateBlock = {
      template: 'leftFeature',
      id: 'lf-1',
      duration: 6,
      audioSegment: 0,
      imageSrc: 'hero.jpg',
      imageAlt: 'hero',
      title: 'Product Builder',
      body: 'I love building software platforms.',
    };
    const context = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    const result = materializeTemplateForTest(block, context);
    const layers = result.layers ?? [];
    const imageLayer = layers.find((l) => l.type === 'image');
    expect(imageLayer).toBeDefined();
    expect(imageLayer!.position.x).toBe('0');
    expect(imageLayer!.position.width).toBe('50%');
    // Text column sits just past the 50% divider, top-left anchored,
    // so the title and body share a left edge with comfortable padding.
    const textLayers = layers.filter((l) => l.type === 'text');
    expect(textLayers.length).toBeGreaterThanOrEqual(1);
    for (const t of textLayers) {
      expect(t.position.x).toBe('54%');
      expect(t.position.anchor).toBe('top-left');
      expect((t.content as { style: { textAlign?: string } }).style.textAlign).toBe('left');
    }
  });

  it('respects explicit image dimensions: contained + padded inside the half', () => {
    // When the user resizes an image in the WYSIWYG editor it round-
    // trips as `<img width …>`. Feature blocks should treat that as a
    // hint to NOT stretch the image — render it centered with padding
    // around it.
    const block: TemplateBlock = {
      template: 'leftFeature',
      id: 'lf-sized',
      duration: 6,
      audioSegment: 0,
      imageSrc: 'hero.jpg',
      imageAlt: 'hero',
      imageWidth: 194,
      title: 'Sized',
    };
    const context = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    const result = materializeTemplateForTest(block, context);
    const imageLayer = (result.layers ?? []).find((l) => l.type === 'image');
    expect(imageLayer).toBeDefined();
    expect((imageLayer!.content as { fit?: string }).fit).toBe('contain');
    // Image is inset from the half's edges rather than filling them.
    expect(imageLayer!.position.x).toBe('5%');
    expect(imageLayer!.position.width).toBe('40%');
    expect(imageLayer!.position.y).toBe('5%');
    expect(imageLayer!.position.height).toBe('90%');
  });

  it('expands rightFeature template with image on the right half and left-aligned text on the left', () => {
    const block: TemplateBlock = {
      template: 'rightFeature',
      id: 'rf-1',
      duration: 6,
      audioSegment: 0,
      imageSrc: 'hero.jpg',
      imageAlt: 'hero',
      title: 'Projects',
      body: 'A list of things.',
    };
    const context = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    const result = materializeTemplateForTest(block, context);
    const layers = result.layers ?? [];
    const imageLayer = layers.find((l) => l.type === 'image');
    expect(imageLayer).toBeDefined();
    expect(imageLayer!.position.x).toBe('50%');
    expect(imageLayer!.position.width).toBe('50%');
    const textLayers = layers.filter((l) => l.type === 'text');
    for (const t of textLayers) {
      // The mirror lives in the layout only: the text column occupies the
      // left half, but the running text stays left-aligned for readability.
      expect(t.position.x).toBe('6%');
      expect(t.position.anchor).toBe('top-left');
      expect((t.content as { style: { textAlign?: string } }).style.textAlign).toBe('left');
    }
  });

  it('expands statHighlight template', () => {
    const block: TemplateBlock = {
      template: 'statHighlight',
      id: 'stat-1',
      duration: 8,
      audioSegment: 0,
      stat: '89%',
      description: 'drop in salmon',
    };
    const context = createTemplateContext(DEFAULT_THEME, 0, 5, VIEWPORT_PRESETS.landscape);
    const result = materializeTemplateForTest(block, context);

    expect((result.layers ?? []).length).toBeGreaterThan(0);
    // Should have at least a shape background + text layers
    const textLayers = (result.layers ?? []).filter((l) => l.type === 'text');
    expect(textLayers.length).toBeGreaterThan(0);
  });

  it('left-aligns prose lockups inside a centred column (only quote-style cards centre text)', () => {
    // Body text derived from markdown is running prose — several paragraphs,
    // often a list — and centred prose reads as a ragged blob. The column
    // still floats at the slide's centre, but every text layer in it is
    // left-aligned AND carries the column width: the renderer pins the text
    // to the box's left edge only when a width exists, otherwise the pivot
    // is the anchor point and left-aligned text would start mid-slide.
    const context = createTemplateContext(DEFAULT_THEME, 0, 5, VIEWPORT_PRESETS.landscape);
    const cases: Array<{ block: TemplateBlock; ids: string[] }> = [
      {
        block: {
          template: 'factCard',
          id: 'fc',
          duration: 8,
          audioSegment: 0,
          fact: 'So what should you use?',
          explanation: 'It depends.\nQwen for reasoning.\nGemma for writing.',
          source: 'Community benchmarks',
        },
        ids: ['fact', 'explanation', 'source'],
      },
      {
        block: {
          template: 'definitionCard',
          id: 'dc',
          duration: 8,
          audioSegment: 0,
          term: 'Gezellig',
          definition: 'A cosy, convivial atmosphere shared with good company.',
          origin: 'Dutch',
        },
        ids: ['term', 'definition', 'origin'],
      },
      {
        block: {
          template: 'statHighlight',
          id: 'sh',
          duration: 8,
          audioSegment: 0,
          stat: '89%',
          description: 'drop in salmon returns over the decade',
          detail: 'Measured at the counting station.',
        },
        ids: ['stat', 'description', 'detail'],
      },
      {
        block: {
          template: 'dateEvent',
          id: 'de',
          duration: 8,
          audioSegment: 0,
          date: '1987',
          description: 'The dam was decommissioned after a decade of debate.',
          footer: 'Photo: county archive',
        },
        ids: ['date', 'description', 'footer'],
      },
      {
        block: {
          template: 'twoColumn',
          id: 'tc',
          duration: 8,
          audioSegment: 0,
          header: 'Then and now',
          left: { label: 'Before', sublabel: 'Twelve barriers on the river.' },
          right: { label: 'After', sublabel: 'A free-flowing channel.' },
        },
        ids: ['left-label', 'left-sublabel', 'right-label', 'right-sublabel'],
      },
    ];

    for (const { block, ids } of cases) {
      const layers = materializeTemplateForTest(block, context).layers ?? [];
      for (const id of ids) {
        const layer = layers.find((l): l is TextLayer => l.type === 'text' && l.id === id);
        expect(layer, block.template + ' layer ' + id).toBeDefined();
        expect(layer!.content.style.textAlign, block.template + ' layer ' + id).toBe('left');
        expect(layer!.position.width, block.template + ' layer ' + id + ' width').toBeDefined();
        expect(layer!.position.anchor, block.template + ' layer ' + id + ' anchor').toBe('center');
      }
    }

    // The two-column header sits at the slide's margin, as every headline does.
    const tc = materializeTemplateForTest(cases[4].block, context).layers ?? [];
    const header = tc.find((l): l is TextLayer => l.type === 'text' && l.id === 'header');
    expect(header?.content.style.textAlign).toBe('left');
  });

  // A monospace header paints ~0.6em a character against the renderer's
  // half-em wrap estimate, so in Tech Dark a long one ran off the frame.
  it('keeps a long two-column header inside its column in a monospace theme', () => {
    const header =
      'How the Harbor Waterfront Redesign Doubled Weekend Foot Traffic Without Slowing the Bypass or Cutting Evening Ferry Service';
    const block: TemplateBlock = {
      template: 'twoColumn',
      id: 'tc-long',
      duration: 8,
      audioSegment: 0,
      header,
      left: { label: 'Manual review', sublabel: 'Slow, thoughtful' },
      right: { label: 'Visual sweep', sublabel: 'Fast, repeatable' },
    };
    const headerOf = (themeId: string) =>
      (
        materializeTemplateForTest(
          block,
          createTemplateContext(resolveTheme(themeId), 0, 5, VIEWPORT_PRESETS.landscape),
        ).layers ?? []
      ).find((l): l is TextLayer => l.type === 'text' && l.id === 'header')!;
    // Both start at the shared headline margin; only a proportional face
    // wraps across the whole column.
    const { width: W } = VIEWPORT_PRESETS.landscape;
    const margin = Math.round(W * 0.07);
    const mono = headerOf('tech-dark');
    const standard = headerOf('standard');
    const leftEdge = ({ position }: TextLayer) => Number(position.x) - Number(position.width) / 2;
    expect(leftEdge(mono)).toBeCloseTo(margin, 5);
    expect(leftEdge(standard)).toBeCloseTo(margin, 5);
    expect(standard.position.width).toBe(W - margin * 2);
    expect(Number(mono.position.width)).toBeLessThan(W - margin * 2);
  });

  it('keeps the definition card separator on the text column left edge', () => {
    const context = createTemplateContext(DEFAULT_THEME, 0, 5, VIEWPORT_PRESETS.landscape);
    const block: TemplateBlock = {
      template: 'definitionCard',
      id: 'dc-rule',
      duration: 8,
      audioSegment: 0,
      term: 'Term',
      definition: 'Definition.',
    };
    const layers = materializeTemplateForTest(block, context).layers ?? [];
    const term = layers.find((l): l is TextLayer => l.type === 'text' && l.id === 'term');
    const rule = layers.find((l) => l.id === 'separator');
    expect(term && rule).toBeTruthy();
    // Default layout: column centred at 50% with 85% width → left edge 7.5%.
    expect(term!.position.x).toBe('50%');
    expect(term!.position.width).toBe('85%');
    expect(rule!.position.x).toBe('7.5%');
    expect(rule!.position.anchor).toBe('top-left');
  });

  it('quote-style cards keep centred text', () => {
    const context = createTemplateContext(DEFAULT_THEME, 0, 5, VIEWPORT_PRESETS.landscape);
    const block: TemplateBlock = {
      template: 'quote',
      id: 'q',
      duration: 8,
      audioSegment: 0,
      quote: 'It depends.',
      attribution: 'Everyone',
    };
    const layers = materializeTemplateForTest(block, context).layers ?? [];
    const quote = layers.find((l): l is TextLayer => l.type === 'text' && l.id === 'quote');
    expect(quote).toBeDefined();
    expect(quote!.content.style.textAlign).toBe('center');
  });

  it('returns empty layers for unknown template', () => {
    const block = {
      template: 'nonexistent',
      id: 'unknown-1',
      duration: 5,
      audioSegment: 0,
    } as unknown as TemplateBlock;
    const context = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    const result = materializeTemplateForTest(block, context);
    expect(result.layers ?? []).toEqual([]);
  });

  it('each registered template returns valid layers', () => {
    const templates = getAvailableTemplates();
    const context = createTemplateContext(DEFAULT_THEME, 0, 10, VIEWPORT_PRESETS.landscape);

    for (const name of templates) {
      // `getAvailableTemplates()` returns string[]; cast when creating a TemplateBlock
      const block = {
        template: name as TemplateBlock['template'],
        id: `test-${name}`,
        duration: 10,
        audioSegment: 0,
        // Provide common props that templates might need
        title: 'Test',
        subtitle: 'Subtitle',
        stat: '42',
        description: 'Description',
        detail: 'Detail',
        quote: 'Quote text',
        attribution: 'Author',
        fact: 'A fact',
        explanation: 'Explanation',
        text: 'Some text',
        date: '1776',
        left: { label: 'Left', sublabel: 'Sub' },
        right: { label: 'Right', sublabel: 'Sub' },
        items: ['one', 'two', 'three'],
        images: [
          { src: 'test1.jpg', alt: 'Test 1' },
          { src: 'test2.jpg', alt: 'Test 2' },
        ],
        imageSrc: 'test.jpg',
        backgroundImage: { src: 'bg.jpg', alt: 'Background' },
        backgroundVideo: { src: 'test.mp4', alt: 'Video', clipStart: 0, clipEnd: 5 },
        videoSrc: 'test.mp4',
        caption: 'Caption text',
        term: 'Term',
        definition: 'Definition',
        leftLabel: 'A',
        rightLabel: 'B',
        leftValue: 50,
        rightValue: 50,
      } as unknown as TemplateBlock;
      const result = materializeTemplateForTest(block, context);
      expect(result.id).toBe(`test-${name}`);
      expect(result.layers ?? []).toBeInstanceOf(Array);
      // Each template should produce at least 1 layer
      expect((result.layers ?? []).length).toBeGreaterThanOrEqual(1);
    }
  });

  it('keeps photoGrid media captions compact without placeholder alt labels', () => {
    const block: TemplateBlock = {
      template: 'photoGrid',
      id: 'photo-grid-captions',
      duration: 10,
      audioSegment: 0,
      images: [
        { src: 'one.jpg', alt: 'A long archival caption for the first image' },
        { src: 'two.jpg', alt: 'A long archival caption for the second image' },
        { src: 'three.jpg', alt: 'A long archival caption for the third image' },
      ],
      caption:
        'A long Wikimedia description with source notes, place names, dates, and details that should remain compact.',
    };

    const context = createTemplateContext(DEFAULT_THEME, 0, 10, VIEWPORT_PRESETS.landscape);
    const result = materializeTemplateForTest(block, context);
    const layers = result.layers ?? [];
    const captionLayer = layers.find(
      (layer): layer is TextLayer => layer.type === 'text' && layer.id === 'caption',
    );
    const captionBackdrop = layers.find((layer) => layer.id === 'caption-backdrop');

    expect(layers.some((layer) => layer.id.startsWith('grid-alt-'))).toBe(false);
    expect(captionLayer).toBeDefined();
    expect(captionBackdrop).toBeDefined();
    expect(captionLayer!.content.style.maxLines).toBe(1);
    // A compact plate centred on the caption, never wider than the frame allows.
    expect(boxCenterY(captionBackdrop!)).toBeCloseTo(74, 1);
    expect(boxCenterY(captionLayer!)).toBeCloseTo(74, 1);
    expect(pctOf(captionBackdrop!.position.width)).toBeLessThanOrEqual(84);
  });

  it('clamps full-bleed media captions above playback controls', () => {
    const imageBlock: TemplateBlock = {
      template: 'imageWithCaption',
      id: 'image-caption',
      duration: 10,
      audioSegment: 0,
      imageSrc: 'image.jpg',
      imageAlt: 'Image',
      caption:
        'A long Wikimedia description with source notes, place names, dates, and details that should remain compact.',
    };
    const videoBlock: TemplateBlock = {
      template: 'videoWithCaption',
      id: 'video-caption',
      duration: 10,
      audioSegment: 0,
      videoSrc: 'video.mp4',
      videoAlt: 'Video',
      clipStart: 0,
      clipEnd: 10,
      caption: imageBlock.caption,
    };

    const context = createTemplateContext(DEFAULT_THEME, 0, 10, VIEWPORT_PRESETS.landscape);
    const imageCaption = (materializeTemplateForTest(imageBlock, context).layers ?? []).find(
      (layer): layer is TextLayer => layer.type === 'text' && layer.id === 'caption',
    );
    const videoCaption = (materializeTemplateForTest(videoBlock, context).layers ?? []).find(
      (layer): layer is TextLayer => layer.type === 'text' && layer.id === 'caption',
    );
    const imageBand = (materializeTemplateForTest(imageBlock, context).layers ?? []).find(
      (layer) => layer.id === 'caption-backdrop',
    );
    const videoBand = (materializeTemplateForTest(videoBlock, context).layers ?? []).find(
      (layer) => layer.id === 'caption-backdrop',
    );

    expect(imageCaption).toBeDefined();
    expect(videoCaption).toBeDefined();
    expect(imageBand).toBeDefined();
    expect(videoBand).toBeDefined();
    expect(imageCaption!.content.style.maxLines).toBe(2);
    expect(videoCaption!.content.style.maxLines).toBe(2);
    expect(boxCenterY(imageCaption!)).toBeCloseTo(74, 1);
    expect(boxCenterY(videoCaption!)).toBeCloseTo(74, 1);
    // Centred on its plate; the drawn text drops a hair so capitals read as centred.
    expect(imageCaption!.content.style.baselineShift).toBe(CAPTION_BASELINE_SHIFT_EM);
    expect(videoCaption!.content.style.baselineShift).toBe(CAPTION_BASELINE_SHIFT_EM);
    expect(CAPTION_BASELINE_SHIFT_EM).toBeGreaterThan(0);
    expect(CAPTION_BASELINE_SHIFT_EM).toBeLessThan(0.15);
    // Two clamped lines on the plate still end clear of playback controls.
    for (const band of [imageBand!, videoBand!]) {
      expect(boxCenterY(band)).toBeCloseTo(74, 1);
      expect(pctOf(band.position.y) + pctOf(band.position.height)).toBeLessThan(82);
    }
    expect(imageBand!.position).toEqual(videoBand!.position);
  });
});

describe('expandDocBlocks', () => {
  it('expands array of template blocks with cumulative timing', () => {
    const blocks: TemplateBlock[] = [
      { template: 'title', id: 'slide-1', duration: 5, audioSegment: 0, title: 'Hello' },
      {
        template: 'factCard',
        id: 'slide-2',
        duration: 8,
        audioSegment: 0,
        fact: 'A fact',
        explanation: 'Why',
      },
      {
        template: 'statHighlight',
        id: 'slide-3',
        duration: 6,
        audioSegment: 0,
        stat: '99',
        description: 'percent',
      },
    ];

    const result = expandDocBlocks(blocks);
    expect(result).toHaveLength(3);
    expect(result[0].startTime).toBe(0);
    expect(result[1].startTime).toBe(5);
    expect(result[2].startTime).toBe(13);
  });

  it('expands with audio segment timing', () => {
    const blocks: TemplateBlock[] = [
      { template: 'sectionHeader', id: 'header-1', duration: 3, audioSegment: 0, title: 'Intro' },
      {
        template: 'factCard',
        id: 'fact-1',
        duration: 10,
        audioSegment: 0,
        fact: 'F',
        explanation: 'E',
      },
    ];

    const result = expandDocBlocks(blocks, {
      audioSegments: [{ startTime: 0, duration: 30 }],
    });

    expect(result.length).toBeGreaterThan(0);
    // First slide should start at 0
    expect(result[0].startTime).toBe(0);
  });

  it('paces a long block into repeated parts by default, but not when splitLongBlocks is false', () => {
    // One content block scheduled for far longer than the ~20s pacing threshold.
    const blocks: TemplateBlock[] = [
      {
        template: 'factCard',
        id: 'long',
        duration: 120,
        audioSegment: 0,
        fact: 'F',
        explanation: 'E',
      },
    ];
    const audioSegments = [{ startTime: 0, duration: 120 }];

    // Default: timed playback splits the block into repeated pacing parts.
    const paced = expandDocBlocks(blocks, { audioSegments });
    expect(paced.length).toBeGreaterThan(1);
    expect(paced.some((block) => block.id.includes('-split-'))).toBe(true);

    // Discrete-slide consumers keep one authored slide as one slide.
    const discrete = expandDocBlocks(blocks, { audioSegments, splitLongBlocks: false });
    expect(discrete).toHaveLength(1);
    expect(discrete.some((block) => block.id.includes('-split-'))).toBe(false);
  });

  it('seats split parts directly after their source block, in timeline order', () => {
    const blocks: TemplateBlock[] = [
      {
        template: 'factCard',
        id: 'long',
        duration: 45,
        audioSegment: 0,
        fact: 'F',
        explanation: 'E',
      },
      {
        template: 'factCard',
        id: 'next',
        duration: 10,
        audioSegment: 0,
        fact: 'G',
        explanation: 'E',
      },
      {
        template: 'factCard',
        id: 'later',
        duration: 10,
        audioSegment: 1,
        fact: 'H',
        explanation: 'E',
      },
    ];
    const audioSegments = [
      { startTime: 0, duration: 55 },
      { startTime: 55, duration: 10 },
    ];

    const paced = expandDocBlocks(blocks, { audioSegments });

    expect(paced.map((block) => block.id)).toEqual([
      'long',
      'long-split-1',
      'long-split-2',
      'next',
      'later',
    ]);
    for (let i = 1; i < paced.length; i++) {
      expect(paced[i].startTime).toBeGreaterThanOrEqual(paced[i - 1].startTime);
    }
  });

  it('merges sub-gap blocks by default, but keeps them all when mergeShortBlocks is false', () => {
    // Eight beats sharing a 30s narration segment: each lands under the ~5s
    // minimum transition gap, so timed playback folds them into predecessors.
    // A discrete deck must keep every authored slide instead.
    const blocks: TemplateBlock[] = Array.from({ length: 8 }, (_, index) => ({
      template: 'factCard',
      id: `beat-${index}`,
      duration: 2,
      audioSegment: 0,
      fact: `Fact ${index}`,
      explanation: 'E',
    }));
    const audioSegments = [{ startTime: 0, duration: 30 }];

    const paced = expandDocBlocks(blocks, { audioSegments, splitLongBlocks: false });
    expect(paced.length).toBeLessThan(blocks.length);

    const discrete = expandDocBlocks(blocks, {
      audioSegments,
      splitLongBlocks: false,
      mergeShortBlocks: false,
    });
    expect(discrete.map((block) => block.id)).toEqual(blocks.map((block) => block.id));
  });

  it('keeps a slide whose length is the minimum but for rounding', () => {
    // Slide times are sums and differences of narration times, so a slide
    // meant to last exactly five seconds can arrive as 4.999999. Folding it
    // into its neighbour made a planned beat vanish from the video.
    const beat = (
      id: string,
      startTime: number,
      duration: number,
    ): TemplateBlock & { startTime: number } => {
      const card: TemplateBlock = {
        template: 'factCard',
        id,
        duration,
        audioSegment: 0,
        fact: id,
        explanation: 'E',
      };
      return { ...card, startTime };
    };
    const blocks = [beat('one', 0, 10), beat('two', 10, 4.999999), beat('three', 14.999999, 10)];
    const paced = expandDocBlocks(blocks, {
      audioSegments: [{ startTime: 0, duration: 24.999999 }],
    });
    expect(paced.map((block) => block.id)).toEqual(['one', 'two', 'three']);
  });

  it('never mutates or aliases raw blocks and persistent layers', () => {
    const rawLayer: Layer = {
      type: 'shape',
      id: 'raw-shape',
      content: { shape: 'rect', fill: '#112233' },
      position: { x: 0, y: 0, width: '100%', height: '100%' },
    };
    const rawBlock: Block = {
      id: 'raw',
      startTime: 99,
      duration: 6,
      audioSegment: 0,
      layers: [rawLayer],
    };
    const persistentLayer: Layer = {
      type: 'shape',
      id: 'persistent',
      content: { shape: 'rect', fill: '#445566' },
      position: { x: 0, y: 0, width: '100%', height: '100%' },
    };
    const beforeBlock = JSON.stringify(rawBlock);
    const beforePersistent = JSON.stringify(persistentLayer);

    const [expanded] = expandDocBlocks([rawBlock], {
      persistentLayers: { bottomLayers: [persistentLayer] },
      audioSegments: [{ startTime: 10, duration: 6 }],
    });

    expect(JSON.stringify(rawBlock)).toBe(beforeBlock);
    expect(JSON.stringify(persistentLayer)).toBe(beforePersistent);
    expect(expanded).not.toBe(rawBlock);
    expect(expanded.layers?.[0]).not.toBe(persistentLayer);
    expect(expanded.layers?.[1]).not.toBe(rawLayer);

    (expanded.layers?.[0] as Layer & { content: { fill: string } }).content.fill = '#ffffff';
    expect(JSON.stringify(persistentLayer)).toBe(beforePersistent);
    expect(expandDocBlocks([rawBlock])[0].layers).toHaveLength(1);
  });

  it('protects template inputs from mutating registry implementations', () => {
    const source: TemplateBlock = {
      template: 'title',
      id: 'title-safe',
      duration: 5,
      audioSegment: 0,
      title: 'Original',
    };
    const sharedLayer: Layer = {
      type: 'shape',
      id: 'shared-layer',
      content: { shape: 'rect', fill: '#112233' },
      position: { x: 0, y: 0, width: '100%', height: '100%' },
    };
    const registry: RuntimeTemplateRegistry = {
      title: (input) => {
        (input as { title: string }).title = 'Mutated';
        return [sharedLayer];
      },
    };
    const first = materializeTemplateForTest(
      source,
      createTemplateContext(DEFAULT_THEME, 0, 1),
      registry,
    );
    const second = materializeTemplateForTest(
      source,
      createTemplateContext(DEFAULT_THEME, 0, 1),
      registry,
    );
    expect(source.title).toBe('Original');
    expect(first.layers?.[0]).not.toBe(sharedLayer);
    expect(first.layers?.[0]).not.toBe(second.layers?.[0]);
    (first.layers?.[0] as Layer & { content: { fill: string } }).content.fill = '#ffffff';
    expect((sharedLayer as Layer & { content: { fill: string } }).content.fill).toBe('#112233');
    expect((second.layers?.[0] as Layer & { content: { fill: string } }).content.fill).toBe(
      '#112233',
    );
  });

  it('supports landscape and portrait viewports', () => {
    const blocks: TemplateBlock[] = [
      { template: 'title', id: 'title-1', duration: 5, audioSegment: 0, title: 'Test' },
    ];

    const landscape = expandDocBlocks(blocks, { viewport: VIEWPORT_PRESETS.landscape });
    const portrait = expandDocBlocks(blocks, { viewport: VIEWPORT_PRESETS.portrait });

    expect(landscape).toHaveLength(1);
    expect(portrait).toHaveLength(1);
    // Both should produce valid blocks
    expect((landscape[0].layers ?? []).length).toBeGreaterThan(0);
    expect((portrait[0].layers ?? []).length).toBeGreaterThan(0);
  });

  describe('theme renderStyle wiring', () => {
    const blocks = (): TemplateBlock[] => [
      { template: 'title', id: 't-1', duration: 5, audioSegment: 0, title: 'One' },
      {
        template: 'imageWithCaption',
        id: 't-2',
        duration: 6,
        audioSegment: 0,
        imageSrc: 'photo.jpg',
        imageAlt: 'photo',
        caption: 'A caption',
      },
    ];

    it('fills the theme default transition on blocks after the first, never block 0', () => {
      const theme = {
        ...DEFAULT_THEME,
        renderStyle: {
          ...DEFAULT_THEME.renderStyle,
          defaultTransition: { type: 'dissolve' as const, duration: 1.1 },
        },
      };
      const result = expandDocBlocks(blocks(), { theme });
      expect(result[0].transition).toBeUndefined();
      expect(result[1].transition).toEqual({ type: 'dissolve', duration: 1.1 });
    });

    it('never overrides an authored block transition', () => {
      const theme = {
        ...DEFAULT_THEME,
        renderStyle: {
          ...DEFAULT_THEME.renderStyle,
          defaultTransition: { type: 'dissolve' as const },
        },
      };
      const authored = blocks();
      authored[1].transition = { type: 'cut' };
      const result = expandDocBlocks(authored, { theme });
      expect(result[1].transition).toEqual({ type: 'cut' });
    });

    it('scales template animation durations by theme animationSpeed', () => {
      const theme = {
        ...DEFAULT_THEME,
        style: { ...DEFAULT_THEME.style, animationSpeed: 2.0 },
      };
      const base = expandDocBlocks(blocks());
      const slowed = expandDocBlocks(blocks(), { theme });
      const baseTitle = base[0].layers?.find((l) => l.id === 'title');
      const slowedTitle = slowed[0].layers?.find((l) => l.id === 'title');
      expect(slowedTitle?.animation?.duration).toBe((baseTitle?.animation?.duration ?? 0) * 2);
    });

    it('gives full-bleed imagery ambient Ken Burns when the theme opts in', () => {
      const theme = {
        ...DEFAULT_THEME,
        renderStyle: { ...DEFAULT_THEME.renderStyle, ambientMotion: true },
      };
      const result = expandDocBlocks(blocks(), { theme });
      const bg = result[1].layers?.find((l) => l.id === 'bg-image');
      expect(bg?.animation?.type).toBe('slowZoom');
      // Standard theme (ambientMotion: false) leaves the image static.
      const plain = expandDocBlocks(blocks());
      const plainBg = plain[1].layers?.find((l) => l.id === 'bg-image');
      expect(plainBg?.animation).toBeUndefined();
    });

    it('themedEntrance: theme default text animation overrides entrance type, keeps timing', () => {
      const theme = {
        ...DEFAULT_THEME,
        renderStyle: { ...DEFAULT_THEME.renderStyle, defaultTextAnimation: 'zoomIn' as const },
      };
      const result = expandDocBlocks(blocks(), { theme });
      const title = result[0].layers?.find((l) => l.id === 'title');
      expect(title?.animation?.type).toBe('zoomIn');
      // Duration authored by the template is preserved (title uses 2s)
      expect(title?.animation?.duration).toBe(2);
    });

    it('templateHints: dramatic entrance switches statHighlight timing', () => {
      const statBlock: TemplateBlock[] = [
        {
          template: 'statHighlight',
          id: 's-1',
          duration: 5,
          audioSegment: 0,
          stat: '42%',
          description: 'described',
        },
      ];
      const theme = {
        ...DEFAULT_THEME,
        renderStyle: {
          ...DEFAULT_THEME.renderStyle,
          templateHints: { statHighlight: { entrance: 'dramatic' } },
        },
      };
      const hinted = expandDocBlocks(statBlock, { theme });
      const plain = expandDocBlocks(statBlock);
      const hintedStat = hinted[0].layers?.find((l) => l.id === 'stat');
      const plainStat = plain[0].layers?.find((l) => l.id === 'stat');
      expect(hintedStat?.animation?.duration).toBe(0.4);
      expect(plainStat?.animation?.duration).toBe(0.6);
    });

    it('theme persistentLayers render for docs without their own (wholesale precedence)', () => {
      const theme = {
        ...DEFAULT_THEME,
        persistentLayers: {
          bottomLayers: [
            {
              template: 'solidBackground' as const,
              config: { type: 'solidBackground' as const, color: '#112233' },
            },
          ],
        },
      };
      const inherited = expandDocBlocks(blocks(), { theme });
      expect(inherited[0].layers?.[0]?.id).toContain('solid');

      // Doc's own persistent layers win wholesale
      const docOwn = expandDocBlocks(blocks(), {
        theme,
        persistentLayers: {
          bottomLayers: [
            {
              template: 'solidBackground' as const,
              config: { type: 'solidBackground' as const, color: '#445566' },
            },
          ],
        },
      });
      const first = docOwn[0].layers?.[0];
      expect(first && 'content' in first && (first.content as { fill?: string }).fill).toBe(
        '#445566',
      );
    });
  });
});

describe('DEFAULT_THEME', () => {
  it('has required color properties', () => {
    expect(DEFAULT_THEME.colors).toHaveProperty('primary');
    expect(DEFAULT_THEME.colors).toHaveProperty('background');
    expect(DEFAULT_THEME.colors).toHaveProperty('text');
  });
});

describe('inline-param coercion → materializeBlockLayers', () => {
  function firstBlock(md: string) {
    return markdownToDoc(parseMarkdown(md), { generateCoverBlock: false }).blocks[0];
  }

  it('renders a map from pure-inline {[map center=… zoom=…]} annotation', () => {
    const block = firstBlock('# Downtown {[map center="47.6,-122.3" zoom=9 mapStyle="road"]}\n');
    // Raw overrides stay strings for lossless round-trip.
    expect(block.templateOverrides).toEqual({
      center: '47.6,-122.3',
      zoom: '9',
      mapStyle: 'road',
    });

    const layers = materializeLayers(block, {});
    const mapLayer = layers.find((l) => l.type === 'map');
    expect(mapLayer).toBeDefined();
    // Coerced center/zoom flow into the map layer's content — not empty strings.
    const content = mapLayer!.content as { center: { lat: number; lng: number }; zoom: number };
    expect(content.center).toEqual({ lat: 47.6, lng: -122.3 });
    expect(content.zoom).toBe(9);
  });

  it('renders a twoColumn from pure-inline labeled-pair annotation', () => {
    const block = firstBlock('# Coffee {[twoColumn left="Espresso|Bold" right="Filter|Smooth"]}\n');
    const layers = materializeLayers(block, {});
    // Guard requires both labels — a non-empty layer set proves coercion worked.
    expect(layers.length).toBeGreaterThan(0);
    const texts = layers
      .filter((l) => l.type === 'text')
      .map((l) => (l.content as { text: string }).text);
    expect(texts).toContain('Espresso');
    expect(texts).toContain('Filter');
    // The sublabels from the "|" split render too.
    expect(texts).toContain('Bold');
    expect(texts).toContain('Smooth');
  });

  it('colors two columns by what their labels say, unless the author does', () => {
    const rules = (tag: string) =>
      ['left-rule', 'right-rule'].map((id) => {
        const layer = materializeLayers(firstBlock(`# Coffee {[twoColumn ${tag}]}\n`), {}).find(
          (candidate) => candidate.id === id,
        );
        return layer?.type === 'shape' ? layer.content.fill : undefined;
      });
    // Neither of two equals is the better one.
    const [left, right] = rules('left="Espresso|Bold" right="Filter|Smooth"');
    expect(left).toBeDefined();
    expect(left).toBe(right);
    // The state something changes from steps back; the other keeps the accent.
    const [before, after] = rules('left="Before|By hand" right="After|By itself"');
    expect(before).not.toBe(after);
    expect(after).toBe(right);
    const chosen = rules('left="Espresso" right="Filter" leftColor=orange rightColor=teal');
    expect(chosen[0]).not.toBe(left);
    expect(chosen[1]).not.toBe(right);
  });
});

describe('shared template materialization', () => {
  it('keeps on-demand and timed expansion layer output in lockstep', () => {
    const block: TemplateBlock = {
      template: 'title',
      id: 'shared-title',
      duration: 7,
      audioSegment: 0,
      title: 'One materializer',
      subtitle: 'Two orchestration modes',
    };

    const onDemand = materializeLayers(block, { theme: DEFAULT_THEME });
    const [expanded] = expandDocBlocks([block], { theme: DEFAULT_THEME });

    expect(expanded.layers).toEqual(onDemand);
  });
});

describe('template input defects (regressions)', () => {
  const context = () => createTemplateContext(DEFAULT_THEME, 0, 10, VIEWPORT_PRESETS.landscape);

  const layersOf = (block: TemplateBlock): Layer[] =>
    materializeTemplateForTest(block, context()).layers ?? [];

  // `captionPosition` is documented, coerced and lint-checked, but the
  // template destructured it to `_captionPosition` and never read it — so
  // `{[imageWithCaption captionPosition=top]}` linted clean and did nothing.
  describe('imageWithCaption captionPosition', () => {
    const imageBlock = (captionPosition?: 'bottom' | 'top' | 'center'): TemplateBlock => ({
      template: 'imageWithCaption',
      id: 'img',
      duration: 10,
      audioSegment: 0,
      imageSrc: 'image.jpg',
      imageAlt: 'Image',
      caption: 'A caption',
      ...(captionPosition ? { captionPosition } : {}),
    });

    const caption = (block: TemplateBlock): Layer =>
      layersOf(block).find((l) => l.type === 'text' && l.id === 'caption')!;
    const backdrop = (block: TemplateBlock): Layer =>
      layersOf(block).find((l) => l.id === 'caption-backdrop')!;
    const captionY = (block: TemplateBlock): number => boxCenterY(caption(block));
    const bandY = (block: TemplateBlock): string | number | undefined => backdrop(block).position.y;

    it('honours top / center / bottom', () => {
      expect(captionY(imageBlock('top'))).toBeCloseTo(13, 1);
      expect(captionY(imageBlock('center'))).toBeCloseTo(48, 1);
      expect(captionY(imageBlock('bottom'))).toBeCloseTo(74, 1);
    });

    it('moves the caption backdrop with the caption', () => {
      const tops = (['top', 'center', 'bottom'] as const).map((pos) =>
        pctOf(bandY(imageBlock(pos))),
      );
      expect(tops[0]).toBeLessThan(tops[1]);
      expect(tops[1]).toBeLessThan(tops[2]);
    });

    it('centers the caption backdrop on the caption text', () => {
      for (const pos of ['top', 'center', 'bottom'] as const) {
        expect(boxCenterY(backdrop(imageBlock(pos)))).toBeCloseTo(captionY(imageBlock(pos)), 1);
      }
    });

    it('defaults to bottom', () => {
      expect(captionY(imageBlock())).toBe(captionY(imageBlock('bottom')));
    });

    it('places captions identically to videoWithCaption for the same param', () => {
      // Same authored param, same placement, whether the media is a still or
      // a clip — videoWithCaption already honoured this.
      for (const pos of ['top', 'center', 'bottom'] as const) {
        const video: TemplateBlock = {
          template: 'videoWithCaption',
          id: 'vid',
          duration: 10,
          audioSegment: 0,
          videoSrc: 'video.mp4',
          videoAlt: 'Video',
          clipStart: 0,
          clipEnd: 10,
          caption: 'A caption',
          captionPosition: pos,
        };
        expect(captionY(imageBlock(pos))).toBe(captionY(video));
        expect(bandY(imageBlock(pos))).toBe(bandY(video));
      }
    });
  });

  // Negative values were unguarded (only NaN → 0), producing `width: '-32%'`
  // — an invalid SVG rect renderers silently drop — and a value label at a
  // negative x, off the left edge of the block.
  describe('comparisonBar negative values', () => {
    const bars = (leftValue: number, rightValue: number): Layer[] =>
      layersOf({
        template: 'comparisonBar',
        id: 'cmp',
        duration: 10,
        audioSegment: 0,
        leftLabel: 'Left',
        rightLabel: 'Right',
        leftValue,
        rightValue,
      });

    const pct = (value: string | number | undefined): number => parseFloat(String(value));

    it('never emits a negative bar width or an off-canvas label', () => {
      for (const [l, r] of [
        [-5, 10],
        [10, -5],
        [-5, -10],
        [-1e6, 3],
      ]) {
        for (const layer of bars(l, r)) {
          if (layer.id.endsWith('-bar')) {
            expect(pct(layer.position.width)).toBeGreaterThanOrEqual(0);
          }
          expect(pct(layer.position.x)).toBeGreaterThanOrEqual(0);
        }
      }
    });

    it('draws no bar for a negative value but still reports it', () => {
      const layers = bars(-5, 10);
      expect(pct(layers.find((l) => l.id === 'left-bar')!.position.width)).toBe(0);
      expect(pct(layers.find((l) => l.id === 'right-bar')!.position.width)).toBeGreaterThan(0);
      const label = layers.find((l): l is TextLayer => l.type === 'text' && l.id === 'left-value');
      expect(label!.content.text).toContain('-5');
    });

    it('still scales a normal pair proportionally', () => {
      const layers = bars(50, 100);
      const left = pct(layers.find((l) => l.id === 'left-bar')!.position.width);
      const right = pct(layers.find((l) => l.id === 'right-bar')!.position.width);
      expect(left).toBeCloseTo(right / 2, 5);
    });
  });

  // `count === 1` fell through to the 2x2 default, rendering the lone image
  // in the top-left quadrant with three empty ones beside it.
  describe('photoGrid single image', () => {
    it('renders one image full-bleed', () => {
      const layers = layersOf({
        template: 'photoGrid',
        id: 'grid',
        duration: 10,
        audioSegment: 0,
        images: [{ src: 'one.jpg', alt: 'One' }],
      });

      const image = layers.find((l) => l.id === 'grid-img-0')!;
      expect(image.position.width).toBe('100%');
      expect(image.position.height).toBe('100%');
      expect(image.position.x).toBe('0%');
      expect(image.position.y).toBe('0%');
      expect(layers.some((l) => l.id === 'grid-img-1')).toBe(false);
    });

    it('leaves the multi-image layouts alone', () => {
      const two = layersOf({
        template: 'photoGrid',
        id: 'grid2',
        duration: 10,
        audioSegment: 0,
        images: [
          { src: 'one.jpg', alt: 'One' },
          { src: 'two.jpg', alt: 'Two' },
        ],
      });
      expect(two.find((l) => l.id === 'grid-img-0')!.position.width).not.toBe('100%');
    });
  });

  // sectionHeader / pullQuote passed the authored `ambientMotion` token
  // straight through as an animation type; every other image template routes
  // it through mapAmbientMotion, so the same input animated differently.
  describe('ambientMotion routing', () => {
    it('sectionHeader maps ambientMotion like imageWithCaption', () => {
      const image = layersOf({
        template: 'sectionHeader',
        id: 'sh',
        duration: 10,
        audioSegment: 0,
        title: 'Section',
        imageSrc: 'bg.jpg',
        ambientMotion: 'panLeft',
      }).find((l) => l.id === 'bg-image')!;

      expect(image.animation).toEqual({ type: 'slowZoom', panDirection: 'left', duration: 8 });
    });

    it('sectionHeader keeps its default Ken Burns without ambientMotion', () => {
      const image = layersOf({
        template: 'sectionHeader',
        id: 'sh2',
        duration: 10,
        audioSegment: 0,
        title: 'Section',
        imageSrc: 'bg.jpg',
      }).find((l) => l.id === 'bg-image')!;

      expect(image.animation).toEqual({ type: 'slowZoom', duration: 8, direction: 'in' });
    });

    it('pullQuote maps ambientMotion instead of passing the token through', () => {
      const image = layersOf({
        template: 'pullQuote',
        id: 'pq',
        duration: 10,
        audioSegment: 0,
        text: 'A quote',
        backgroundImage: { src: 'bg.jpg', alt: 'bg' },
        ambientMotion: 'zoomIn',
      }).find((l) => l.id === 'bg-image')!;

      expect(image.animation).toEqual({ type: 'slowZoom', direction: 'in', duration: 15 });
    });

    it('every image template agrees on the same authored token', () => {
      const sectionImage = layersOf({
        template: 'sectionHeader',
        id: 'sh3',
        duration: 10,
        audioSegment: 0,
        title: 'S',
        imageSrc: 'bg.jpg',
        ambientMotion: 'zoomOut',
      }).find((l) => l.id === 'bg-image')!;
      const captionImage = layersOf({
        template: 'imageWithCaption',
        id: 'iwc',
        duration: 10,
        audioSegment: 0,
        imageSrc: 'bg.jpg',
        imageAlt: 'Background',
        ambientMotion: 'zoomOut',
      }).find((l) => l.id === 'bg-image')!;

      expect(sectionImage.animation!.type).toBe(captionImage.animation!.type);
      expect(sectionImage.animation!.direction).toBe(captionImage.animation!.direction);
    });
  });

  // Alpha was applied by string concat (`${colors.text}33`). The theme
  // validator accepts 3-digit `#rgb`, and `#abc33` is not valid CSS — the
  // decoration silently lost its color.
  describe('alpha colors are valid CSS', () => {
    const VALID_COLOR = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{6})|rgba?\(|hsla?\()/i;

    it('sectionHeader decorative lines survive a 3-digit theme color', () => {
      const shortHexTheme = {
        ...DEFAULT_THEME,
        colorSchemes: {
          ...DEFAULT_THEME.colorSchemes,
          blue: { ...DEFAULT_THEME.colorSchemes.blue, text: '#abc', bg: '#123' },
        },
      };
      const ctx = createTemplateContext(shortHexTheme, 0, 10, VIEWPORT_PRESETS.landscape);
      const layers =
        materializeTemplateForTest(
          {
            template: 'sectionHeader',
            id: 'sh-alpha',
            duration: 10,
            audioSegment: 0,
            title: 'Section',
            colorScheme: 'blue',
          },
          ctx,
        ).layers ?? [];

      for (const id of ['line-top', 'line-bottom']) {
        const fill = layers.find((l) => l.id === id)!.content as { fill: string };
        expect(fill.fill).toMatch(VALID_COLOR);
        expect(fill.fill).not.toBe('#abc33');
      }
    });

    // The rule pair sat at fixed 40%/60% slots, so a section name that
    // wrapped to two lines at 84px had the bottom rule drawn through it.
    it('sectionHeader lines bracket a wrapped title instead of crossing it', () => {
      const y = (layers: Layer[], id: string) =>
        parseFloat(String(layers.find((l) => l.id === id)!.position.y));

      const short = layersOf({
        template: 'sectionHeader',
        id: 'sh-short',
        duration: 10,
        audioSegment: 0,
        title: 'Section',
      });
      expect(y(short, 'line-top')).toBe(40);
      expect(y(short, 'line-bottom')).toBe(60);

      const long = layersOf({
        template: 'sectionHeader',
        id: 'sh-long',
        duration: 10,
        audioSegment: 0,
        title: 'Everything You Need to Know about Local Models',
      });
      const title = long.find((l): l is TextLayer => l.type === 'text' && l.id === 'title')!;
      const fontSize = title.content.style.fontSize;
      const lines = Math.ceil(
        title.content.text.length / Math.floor((1920 * 0.8) / (fontSize * 0.52)),
      );
      expect(lines).toBeGreaterThan(1);
      const halfTitlePct = ((lines * fontSize * 1.4) / 2 / 1080) * 100;
      expect(y(long, 'line-top')).toBeLessThan(50 - halfTitlePct);
      expect(y(long, 'line-bottom')).toBeGreaterThan(50 + halfTitlePct);
      expect(y(long, 'line-top') + y(long, 'line-bottom')).toBeCloseTo(100, 6);
    });

    it('sectionHeader lines are translucent, not opaque', () => {
      const layers = layersOf({
        template: 'sectionHeader',
        id: 'sh-alpha2',
        duration: 10,
        audioSegment: 0,
        title: 'Section',
      });
      const fill = (layers.find((l) => l.id === 'line-top')!.content as { fill: string }).fill;
      expect(fill).toMatch(/^rgba\(/);
      expect(fill).toContain('0.2');
    });
  });
});

describe('VIEWPORT_PRESETS', () => {
  it('has landscape and portrait presets', () => {
    expect(VIEWPORT_PRESETS).toHaveProperty('landscape');
    expect(VIEWPORT_PRESETS).toHaveProperty('portrait');
    expect(VIEWPORT_PRESETS.landscape.width).toBe(1920);
    expect(VIEWPORT_PRESETS.landscape.height).toBe(1080);
    expect(VIEWPORT_PRESETS.portrait.width).toBe(1080);
    expect(VIEWPORT_PRESETS.portrait.height).toBe(1920);
  });
});
