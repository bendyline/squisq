import { describe, it, expect } from 'vitest';
import {
  applyTransform,
  resolveTransformStyle,
  getTransformStyleIds,
  createTransformStyleRegistry,
} from '../transform/index.js';
import type { TransformStyleConfig } from '../transform/index.js';
import { buildPreviewDoc, docToMarkdown, markdownToDoc } from '../doc/index.js';
import { parseMarkdown, stringifyMarkdown } from '../markdown/index.js';
import type { Doc, Block } from '../schemas/Doc.js';
import { isTemplateBlock } from '../schemas/BlockTemplates.js';

function paragraphBlock(id: string, title: string, text: string, duration = 20): Block {
  return {
    id,
    startTime: 0,
    duration,
    audioSegment: 0,
    title,
    contents: [
      {
        type: 'paragraph',
        children: [{ type: 'text', value: text }],
      },
    ],
  };
}

/** Body with a strong quote extraction. */
const QUOTED =
  'The ranger paused at the overlook. "The mountain decides who climbs it," she said quietly. ' +
  'Every year thousands of visitors make the same journey up the winding road to Paradise.';

function sampleDoc(): Doc {
  return {
    articleId: 'transform-v2-test',
    duration: 60,
    blocks: [
      paragraphBlock('b1', 'The Mountain', QUOTED),
      paragraphBlock(
        'b2',
        'Visitors',
        'In 2024 the park recorded 2.5 million visitors, a 40% increase over the prior decade. ' +
          'Rangers attribute the growth to social media and improved road access.',
      ),
    ],
    audio: { segments: [] },
  };
}

describe('sections with sub-headings', () => {
  const STYLES = ['documentary', 'magazine', 'data-driven', 'narrative'];
  const slidesOf = (markdown: string, style: string): Block[] =>
    buildPreviewDoc(applyTransform(markdownToDoc(parseMarkdown(markdown)), style).doc).blocks;

  it("keeps a section's own text when it has sub-headings", () => {
    const markdown = [
      '# Harbor report',
      '',
      'The lamps are lit at dusk by the keeper.',
      '',
      '## Upkeep',
      '',
      'Masons repair the wall every spring.',
      '',
      '### Tools',
      '',
      'The tools hang in the shed by the gate.',
      '',
    ].join('\n');
    for (const style of STYLES) {
      const { doc } = applyTransform(markdownToDoc(parseMarkdown(markdown)), style);
      const shown = JSON.stringify(buildPreviewDoc(doc).blocks);
      const written = stringifyMarkdown(docToMarkdown(doc));
      for (const words of ['lit at dusk', 'repair the wall', 'hang in the shed']) {
        expect(shown, style).toContain(words);
        // Once in the document too: the parent does not bring its sections along again.
        expect(written.split(words), style).toHaveLength(2);
      }
    }
  });

  it('shows each section once under a heading with no text of its own', () => {
    const markdown = [
      '# Trends',
      '',
      '## Alpha',
      '',
      'The company grew 45% in the last year, more than any rival did.',
      '',
      '## Beta',
      '',
      'The tools hang in the shed by the gate.',
      '',
    ].join('\n');
    for (const style of STYLES) {
      const titles = slidesOf(markdown, style).map((slide) => slide.title);
      expect(
        titles.filter((title) => title === 'Beta'),
        style,
      ).toHaveLength(1);
      expect(
        titles.filter((title) => title === '45%'),
        style,
      ).toHaveLength(1);
      expect(titles.filter((title) => title === 'Alpha').length, style).toBeLessThanOrEqual(1);
    }
  });

  it('keeps a drawing whole: its sub-headings are its shapes', () => {
    const markdown = [
      '## Flow {[diagram]}',
      '',
      'The company grew 45% in the last year, more than any rival did.',
      '',
      '### Client {#client connectsTo=server}',
      '',
      '### Server {#server}',
      '',
    ].join('\n');
    for (const style of [...STYLES, 'minimal']) {
      const slides = slidesOf(markdown, style).filter((slide) => slide.template === 'diagram');
      expect(slides, style).toHaveLength(1);
      expect(
        slides[0]!.children?.map((child) => child.id),
        style,
      ).toEqual(['client', 'server']);
    }
  });
});

describe('transform style contract v2', () => {
  it('suggestedThemeId applies only when the doc declares no theme', () => {
    const { doc } = applyTransform(sampleDoc(), 'magazine');
    expect(doc.themeId).toBe('magazine');

    const themed = { ...sampleDoc(), themeId: 'gezellig' };
    expect(applyTransform(themed, 'magazine').doc.themeId).toBe('gezellig');

    const viaOption = applyTransform(sampleDoc(), 'magazine', { themeId: 'bold' });
    expect(viaOption.doc.themeId).toBe('bold');
  });

  it('embeds the requested theme when there is nothing to transform', () => {
    const themed = (doc: Doc, style: string) =>
      applyTransform(doc, style, { themeId: 'cinematic' }).doc.themeId;
    const short = markdownToDoc(parseMarkdown('# Hi\n\nTwo words\n'));
    expect(themed(short, 'documentary')).toBe('cinematic');
    expect(themed({ ...short, themeId: 'bold' }, 'documentary')).toBe('cinematic');
    expect(themed(sampleDoc(), 'dynamic-slides')).toBe('cinematic');
    const planned = { ...sampleDoc(), frontmatter: { 'squisq-presentation': '{}' } };
    expect(themed(planned, 'documentary')).toBe('cinematic');
  });

  it.each(['constructor', 'toString', '__proto__', 'nope'])(
    'falls back to the default style for the unknown id %s',
    (id) => {
      expect(resolveTransformStyle(id).id).toBe('documentary');
    },
  );

  it('gives consecutive slides of one kind different colors in a two-color style', () => {
    const body = (i: number) => `The harbor served ${40 + i}% more ships that year than before.`;
    const markdown = Array.from({ length: 30 }, (_, i) => `# Year ${i}\n\n${body(i)}`).join('\n\n');
    const colors = applyTransform(markdownToDoc(parseMarkdown(markdown)), 'minimal')
      .doc.blocks.filter((block) => block.template === 'statHighlight')
      .map((block) => (block as unknown as { colorScheme: string }).colorScheme);
    expect(colors.length).toBeGreaterThan(3);
    colors.forEach((color, i) => expect(color).toBe(i % 2 ? 'green' : 'blue'));
  });

  it('templateMap remaps quote extractions (magazine → pullQuote with accent image as background)', () => {
    const images = [{ src: 'photo.jpg', alt: 'a photo' }];
    const { doc } = applyTransform(sampleDoc(), 'magazine', { images });
    const templates = doc.blocks.filter(isTemplateBlock).map((b) => b.template);
    // The quote extraction maps to pullQuote (magazine's templateMap)
    // because an image was available to serve as the background.
    expect(templates).toContain('pullQuote');
    expect(templates).not.toContain('quote');
  });

  it('templateMap remap falls back to the default when the target needs an unavailable image', () => {
    const { doc } = applyTransform(sampleDoc(), 'magazine', { images: [] });
    const templates = doc.blocks.filter(isTemplateBlock).map((b) => b.template);
    expect(templates).toContain('quote');
    expect(templates).not.toContain('pullQuote');
  });

  it('pacing adds intro/outro bookends (narrative)', () => {
    const { doc } = applyTransform(sampleDoc(), 'narrative');
    const first = doc.blocks[0];
    const last = doc.blocks[doc.blocks.length - 1];
    expect(first.template).toBe('title');
    expect(first.title).toBe('The Mountain');
    expect(last.template).toBe('sectionHeader');
  });

  it('resolves custom styles only through their caller-owned registry', () => {
    const custom: TransformStyleConfig = {
      ...resolveTransformStyle('minimal'),
      id: 'custom-test',
      name: 'Custom Test',
      description: 'test style',
    };
    const registry = createTransformStyleRegistry([custom]);
    expect(getTransformStyleIds(registry)).toContain('custom-test');
    expect(resolveTransformStyle('custom-test', registry).name).toBe('Custom Test');
    expect(resolveTransformStyle('custom-test').id).toBe('documentary');
    expect(
      applyTransform(sampleDoc(), 'custom-test', { registry }).doc.blocks.length,
    ).toBeGreaterThan(0);
  });

  it('normalizes the stored legacy dataDriven id without advertising it', () => {
    expect(resolveTransformStyle('data-driven').id).toBe('data-driven');
    expect(resolveTransformStyle('dataDriven').id).toBe('data-driven');
    expect(getTransformStyleIds()).not.toContain('dataDriven');
  });

  it('validates and stores immutable style snapshots in isolated registries', () => {
    const base = resolveTransformStyle('minimal');
    const source: TransformStyleConfig = {
      ...base,
      id: 'tenant-style',
      name: 'Tenant Style',
      preferredTypes: [...base.preferredTypes],
      colorSchemes: [...base.colorSchemes],
      blocksPerSection: { ...base.blocksPerSection },
    };
    const tenantA = createTransformStyleRegistry([source]);
    const tenantB = createTransformStyleRegistry();
    source.name = 'Changed later';
    source.colorSchemes[0] = 'red';

    const stored = tenantA.get('tenant-style')!;
    expect(stored.name).toBe('Tenant Style');
    expect(stored.colorSchemes[0]).toBe(base.colorSchemes[0]);
    expect(Object.isFrozen(stored)).toBe(true);
    expect(Object.isFrozen(stored.colorSchemes)).toBe(true);
    expect(tenantB.get('tenant-style')).toBeUndefined();

    expect(() => tenantA.register({ ...source, id: 'bad-style', transformRatio: 2 })).toThrow(
      /transformRatio/,
    );
  });

  it('budget.slidesPerMinute caps promotions on long docs', () => {
    const manyBlocks: Doc = {
      articleId: 'budget-test',
      duration: 60,
      blocks: Array.from({ length: 12 }, (_, i) =>
        paragraphBlock(
          `b${i}`,
          `Section ${i}`,
          `In 2024 the park recorded ${(i + 2) * 7}% growth across all visitor categories nationwide.`,
          5,
        ),
      ),
      audio: { segments: [] },
    };
    const unbudgeted = resolveTransformStyle('data-driven');
    const budgeted: TransformStyleConfig = {
      ...unbudgeted,
      id: 'custom-test',
      budget: { slidesPerMinute: 2 },
    };
    const loose = applyTransform(manyBlocks, 'data-driven');
    const tight = applyTransform(manyBlocks, budgeted);
    expect(tight.stats.transformedBlocks).toBeLessThan(loose.stats.transformedBlocks);
    // 12 blocks x 5s = 60s → 2/minute → at most 2 promotions
    expect(tight.stats.transformedBlocks).toBeLessThanOrEqual(2);
  });
});
