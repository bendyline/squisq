import { describe, expect, it } from 'vitest';
import { createTemplateContext } from '../../../schemas/BlockTemplates.js';
import type { StatHighlightInput } from '../../../schemas/BlockTemplates.js';
import { DEFAULT_THEME, THEMES } from '../../../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../../../schemas/Viewport.js';
import { themedFontSize } from '../../utils/themeUtils.js';
import { statHighlight } from '../statHighlight.js';
import {
  BULLETS_MANY,
  LONG_TITLE,
  SENTENCE,
  bounds,
  expectInFrame,
  expectStacked,
  textLayer,
  textLayers,
} from './swatchTestUtils.js';

const PARAGRAPH = Array.from({ length: 4 }, () => SENTENCE).join(' ');
/** ~180 words in two paragraphs, like the swatch "long" variant. */
const LONG_BODY = `${PARAGRAPH}\n${PARAGRAPH}`;
/** Far more than any slide can hold at the readable floor. */
const ABSURD_BODY = Array.from({ length: 60 }, () => SENTENCE).join(' ');

function block(overrides: Partial<StatHighlightInput> = {}): StatHighlightInput {
  return {
    template: 'statHighlight',
    id: 'sh',
    duration: 8,
    audioSegment: 0,
    stat: '73%',
    description: SENTENCE,
    colorScheme: 'green',
    ...overrides,
  };
}

const landscape = () => createTemplateContext(DEFAULT_THEME, 0, 5, VIEWPORT_PRESETS.landscape);

describe('statHighlight swatch geometry', () => {
  it('keeps the left-aligned centred-column contract on every text layer', () => {
    const layers = statHighlight(
      block({ detail: 'Measured at the counting station.' }),
      landscape(),
    );
    expect(textLayers(layers).map((l) => l.id)).toEqual(['stat', 'description', 'detail']);
    for (const layer of textLayers(layers)) {
      expect(layer.content.style.textAlign, layer.id).toBe('left');
      expect(layer.position.anchor, layer.id).toBe('center');
      // The box keeps the column's left edge (7.5%) and never exceeds its width.
      const width = parseFloat(String(layer.position.width));
      const left = parseFloat(String(layer.position.x)) - width / 2;
      expect(width, layer.id + ' width').toBeGreaterThan(0);
      expect(width, layer.id + ' width').toBeLessThanOrEqual(85);
      expect(left, layer.id + ' left edge').toBeCloseTo(7.5, 1);
      expect(layer.position.height, layer.id).toBeDefined();
      expect(layer.content.style.shrinkToFit, layer.id).toBe(true);
    }
  });

  it('keeps a real stat at full size and places the description right under it', () => {
    const context = landscape();
    const layers = statHighlight(block(), context);
    const stat = textLayer(layers, 'stat');
    expect(stat.content.style.fontSize).toBe(themedFontSize(148, context, true));
    expect(stat.content.style.maxLines).toBeUndefined();
    expectStacked(layers, ['stat', 'description']);
    const gap = bounds(textLayer(layers, 'description')).top - bounds(stat).bottom;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(8);
  });

  it('steps the description size down and clamps at the floor for an absurd body', () => {
    const context = landscape();
    const layers = statHighlight(block({ description: ABSURD_BODY }), context);
    const description = textLayer(layers, 'description');
    expect(description.content.style.fontSize).toBeLessThan(themedFontSize(32, context, false));
    expect(description.content.style.fontSize).toBeGreaterThanOrEqual(18);
    expect(description.content.style.maxLines).toBeGreaterThan(1);
    expectInFrame(layers);
  });

  it('steps a sixteen-word heading in the stat slot down instead of leaving the frame', () => {
    const context = landscape();
    const base = themedFontSize(148, context, true);
    const layers = statHighlight(block({ stat: LONG_TITLE }), context);
    const stat = textLayer(layers, 'stat');
    expect(stat.content.style.fontSize).toBeLessThan(base);
    expect(stat.content.style.fontSize).toBeGreaterThanOrEqual(Math.round(base * 0.4));
    expect(stat.content.style.shrinkToFit).toBe(true);
    expectStacked(layers, ['stat', 'description']);
    expectInFrame(layers);
  });

  it('drops a description that merely echoes the stat and never returns an empty slide', () => {
    for (const description of ['', '73%', ' 73% ']) {
      const layers = statHighlight(block({ description }), landscape());
      expect(layers.length).toBeGreaterThan(1);
      expect(textLayers(layers).map((l) => l.id)).toEqual(['stat']);
      const stat = textLayer(layers, 'stat');
      expect(bounds(stat).centre).toBeGreaterThan(40);
      expect(bounds(stat).centre).toBeLessThan(54);
    }
  });

  it('keeps a short lockup composed around the optical centre', () => {
    const layers = statHighlight(block({ detail: 'Counting station' }), landscape());
    const top = bounds(textLayer(layers, 'stat')).top;
    const bottom = bounds(textLayer(layers, 'detail')).bottom;
    const centre = (top + bottom) / 2;
    expect(centre).toBeGreaterThan(44);
    expect(centre).toBeLessThan(50);
    expect(bottom).toBeLessThan(75);
  });

  it('keeps every theme in frame and non-overlapping for the heavy variants', () => {
    const variants: Array<Partial<StatHighlightInput>> = [
      { description: LONG_BODY, detail: 'Measured at the counting station.' },
      { description: BULLETS_MANY, detail: 'Measured at the counting station.' },
      { description: ABSURD_BODY, detail: 'Detail' },
      { stat: LONG_TITLE, description: SENTENCE },
      { stat: `${LONG_TITLE} ${LONG_TITLE}`, description: LONG_BODY, detail: 'Detail' },
    ];
    for (const theme of Object.values(THEMES)) {
      for (const viewport of [VIEWPORT_PRESETS.landscape, VIEWPORT_PRESETS.portrait]) {
        const context = createTemplateContext(theme, 0, 5, viewport);
        for (const variant of variants) {
          const layers = statHighlight(block(variant), context);
          expectStacked(layers, ['stat', 'description', ...(variant.detail ? ['detail'] : [])]);
          expectInFrame(layers);
        }
      }
    }
  });

  it('keeps the lockup above a bottom accent strip', () => {
    const layers = statHighlight(
      block({
        description: LONG_BODY,
        detail: 'Detail',
        accentImage: { src: 'hero.svg', alt: 'Hero', position: 'bottom-strip' },
      }),
      landscape(),
    );
    expectStacked(layers, ['stat', 'description', 'detail']);
    expectInFrame(layers, 82);
  });
});
