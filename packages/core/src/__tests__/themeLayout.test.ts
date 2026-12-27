/** What a theme's `layoutOverrides` and `blockPadding` change on a slide, and that they are optional. */

import { describe, expect, it } from 'vitest';
import { materializeBlockLayers } from '../doc/materializeBlockLayers.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import { buildPreviewDoc } from '../doc/buildPreviewDoc.js';
import { parseMarkdown } from '../markdown/index.js';
import { DEFAULT_THEME } from '../schemas/themeLibrary.js';
import type { LayoutHints } from '../schemas/LayoutStrategy.js';
import type { Layer } from '../schemas/Doc.js';
import type { Theme } from '../schemas/Theme.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';

type Shape = 'landscape' | 'portrait';

const withHints = (layoutOverrides: Partial<LayoutHints>): Theme => ({
  ...DEFAULT_THEME,
  renderStyle: { ...DEFAULT_THEME.renderStyle, layoutOverrides },
});
const withPadding = (blockPadding: string): Theme => ({
  ...DEFAULT_THEME,
  style: { ...DEFAULT_THEME.style, blockPadding },
});

function draw(markdown: string, theme: Theme, shape: Shape = 'landscape'): Layer[] {
  const doc = buildPreviewDoc(markdownToDoc(parseMarkdown(markdown)));
  return materializeBlockLayers(doc.blocks[0]!, { theme, viewport: VIEWPORT_PRESETS[shape] })
    .layers;
}

function layer(layers: Layer[], id: string): Layer {
  const found = layers.find((item) => item.id === id);
  if (!found) throw new Error(`no ${id} in ${layers.map((item) => item.id).join(', ')}`);
  return found;
}

/** A layer's box, in percent of the slide. */
function box(item: Layer, shape: Shape = 'landscape') {
  const { width: W, height: H } = VIEWPORT_PRESETS[shape];
  const share = (value: number | string | undefined, whole: number) =>
    typeof value === 'number' ? (value / whole) * 100 : parseFloat(value ?? '0');
  const { x, y, width, height, anchor = 'top-left' } = item.position;
  const [w, h] = [share(width, W), share(height, H)];
  const left = share(x, W) - (anchor === 'center' ? w / 2 : 0);
  const top = share(y, H) - (anchor === 'center' ? h / 2 : 0);
  return {
    left,
    right: left + w,
    middleX: left + w / 2,
    middleY: top + h / 2,
    top,
    bottom: top + h,
  };
}

const fontSize = (item: Layer) => (item.type === 'text' ? item.content.style.fontSize : 0);

describe('layoutOverrides.captionScale', () => {
  it.each([
    ['a picture', '## Ridge {[imageWithCaption caption="The ridge"]}\n\n![Ridge](ridge.jpg)'],
    ['a clip', '## Ridge {[videoWithCaption caption="The ridge" videoSrc=ridge.mp4]}'],
    [
      'a hosted clip',
      '## Ridge {[videoWithCaption caption="Ridge" videoSrc="https://vimeo.com/76979871"]}',
    ],
    ['a photo grid', '## Ridge {[photoGrid caption="Ridges"]}\n\n![A](a.jpg)\n\n![B](b.jpg)'],
    ['a map', '## Ridge {[map center="47.6,-122.3" caption="The ridge"]}'],
  ])('sizes the caption of %s', (_name, markdown) => {
    for (const shape of ['landscape', 'portrait'] as const) {
      const usual = fontSize(layer(draw(markdown, DEFAULT_THEME, shape), 'caption'));
      const larger = draw(markdown, withHints({ captionScale: 1.5 }), shape);
      expect(fontSize(layer(larger, 'caption'))).toBe(Math.round(usual * 1.5));
    }
  });
});

describe('layoutOverrides for two columns', () => {
  const markdown = '## Choices {[twoColumn left="Before" right="After"]}';
  const panels = (theme: Theme, shape: Shape) => {
    const layers = draw(markdown, theme, shape);
    return ['left-panel', 'right-panel', 'connector'].map((id) => box(layer(layers, id), shape));
  };

  it('puts the panels side by side at the places of the theme', () => {
    const [left, right, arrow] = panels(
      withHints({ columnLeftX: '30%', columnRightX: '68%', columnTopY: '20%' }),
      'landscape',
    );
    expect(left!.middleX).toBeCloseTo(30);
    expect(right!.middleX).toBeCloseTo(68);
    expect(arrow!.left).toBeCloseTo((left!.right + right!.left) / 2);
    expect(left!.left).toBeGreaterThanOrEqual(7);
    expect(right!.right).toBeLessThanOrEqual(93);
    expect(left!.right).toBeLessThan(right!.left);
  });

  it('stacks the panels at the places of the theme', () => {
    const [top, bottom, arrow] = panels(
      withHints({ columnLeftX: '30%', columnTopY: '38%', columnBottomY: '72%' }),
      'portrait',
    );
    expect(top!.middleY).toBeCloseTo(38);
    expect(bottom!.middleY).toBeCloseTo(72);
    expect(top!.left).toBeCloseTo(bottom!.left);
    expect(arrow!.top).toBeCloseTo((top!.bottom + bottom!.top) / 2);
    expect(top!.bottom).toBeLessThan(bottom!.top);
  });

  it('stacks them on a wide slide when the theme asks for it', () => {
    const [top, bottom] = panels(withHints({ stackColumns: true }), 'landscape');
    expect(top!.left).toBeCloseTo(bottom!.left);
    expect(top!.bottom).toBeLessThan(bottom!.top);
  });

  it.each<Partial<LayoutHints>>([
    { columnLeftX: '80%', columnRightX: '20%' },
    { columnLeftX: '48%', columnRightX: '52%' },
    { columnLeftX: 'left' },
  ])('keeps the usual places where %j leaves no room for them', (hints) => {
    expect(panels(withHints(hints), 'landscape')).toEqual(panels(DEFAULT_THEME, 'landscape'));
  });
});

describe('layoutOverrides.tertiaryY', () => {
  const fact = (body: string) => `## A fact {[factCard source="A survey"]}\n\n${body}`;

  it('gives the source of a fact card its place, under the explanation', () => {
    for (const body of ['Short.', 'A longer explanation of the fact. '.repeat(40)]) {
      const layers = draw(fact(body), withHints({ tertiaryY: '86%' }));
      expect(box(layer(layers, 'source')).middleY).toBeCloseTo(86, 1);
      expect(box(layer(layers, 'explanation')).bottom).toBeLessThan(
        box(layer(layers, 'source')).top,
      );
    }
  });

  it('leaves the fact and its explanation half of the slide', () => {
    const layers = draw(fact('Short.'), withHints({ tertiaryY: '5%' }));
    expect(box(layer(layers, 'source')).top).toBeGreaterThan(50);
    expect(box(layer(layers, 'explanation')).bottom).toBeLessThan(box(layer(layers, 'source')).top);
  });
});

describe('blockPadding', () => {
  const picture = '\n\n![Ridge](ridge.jpg)';
  const slides: [string, string, string][] = [
    ['content', 'body', '## Ridge\n\nA trail along the ridge.'],
    ['title', 'title', '## Ridge {[title]}'],
    ['sectionHeader', 'title', '## Ridge {[sectionHeader]}'],
    ['compare', 'title', '## Ridge {[compare]}\n\n### Up\n\n- Steep\n\n### Down\n\n- Fast'],
    ['factCard', 'fact', '## Ridge {[factCard]}\n\nA trail.'],
    ['quote', 'quote', '## Ridge {[quote]}\n\n> A trail.'],
    ['pullQuote', 'quote-text', '## Ridge {[pullQuote]}\n\n> A trail.'],
    ['fullBleedQuote', 'impact-text', '## Ridge {[fullBleedQuote]}'],
    ['bigText', 'bigtext-title', '## Ridge {[bigText]}'],
    ['statHighlight', 'stat', '## Ridge {[statHighlight stat="42"]}\n\nHours.'],
    ['definitionCard', 'term', '## Ridge {[definitionCard]}\n\nA line of hills.'],
    ['dateEvent', 'date', '## Ridge {[dateEvent date="1887"]}\n\nThe first map.'],
  ];

  it.each(slides)('sets the side margins of the text of %s', (_template, id, markdown) => {
    for (const shape of ['landscape', 'portrait'] as const) {
      const text = box(layer(draw(markdown, withPadding('15%'), shape), id), shape);
      expect(text.left).toBeCloseTo(15, 1);
      expect(text.right).toBeLessThanOrEqual(85.01);
    }
  });

  it('moves only the edges that face the side of the slide', () => {
    const column = (position: string, theme: Theme) => {
      const accent = `## Ridge {[factCard accentPosition=${position}]}${picture}\n\nA trail.`;
      const { left, right } = box(layer(draw(accent, theme), 'fact'));
      return [left, right].map((edge) => Math.round(edge * 10) / 10);
    };
    const [usual] = [column('left-strip', DEFAULT_THEME)];
    const padded = column('left-strip', withPadding('12%'));
    expect(padded).toEqual([usual![0], 88]);
  });

  it('keeps feature text clear of its picture', () => {
    for (const side of ['leftFeature', 'rightFeature']) {
      const markdown = `## Ridge {[${side}]}${picture}\n\nA trail along the ridge.`;
      const text = box(layer(draw(markdown, withPadding('10%')), 'feature-body'));
      const usual = box(layer(draw(markdown, DEFAULT_THEME), 'feature-body'));
      const left = side === 'leftFeature';
      expect(text.left).toBeCloseTo(left ? usual.left : 10);
      expect(text.right).toBeCloseTo(left ? 90 : usual.right);
    }
  });

  it('takes at most a fifth of the width, and nothing but a percentage', () => {
    const left = (padding: string) =>
      box(layer(draw('## Ridge\n\nA trail.', withPadding(padding)), 'body')).left;
    expect(left('45%')).toBeCloseTo(20);
    for (const text of ['12px', '-5%', 'wide', '']) expect(left(text)).toBeCloseTo(7);
  });
});
