import { describe, expect, it } from 'vitest';
import { createTemplateContext } from '../../../schemas/BlockTemplates.js';
import type { QuoteBlockInput } from '../../../schemas/BlockTemplates.js';
import type { Layer, TextLayer } from '../../../schemas/Doc.js';
import { DEFAULT_THEME, THEMES } from '../../../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../../../schemas/Viewport.js';
import { themedFontSize } from '../../utils/themeUtils.js';
import { quoteBlock } from '../quoteBlock.js';
import {
  BULLETS_MANY,
  LONG,
  LONG_TITLE,
  PARAGRAPH,
  SENTENCE,
  pct,
  textLayer,
  textLayers,
} from './swatchTestUtils.js';

const context = () => createTemplateContext(DEFAULT_THEME, 0, 8, VIEWPORT_PRESETS.landscape);

const base = {
  template: 'quote' as const,
  id: 'q-1',
  duration: 8,
  audioSegment: 0,
  title: 'On Public Space',
  attribution: 'Harbor Authority design notes',
};

interface Box {
  top: number;
  bottom: number;
  fontSize: number;
  layer: TextLayer;
}

const boxOf = (layers: Layer[], id: string): Box => {
  const layer = textLayer(layers, id);
  const top = pct(layer.position.y);
  return {
    top,
    bottom: top + pct(layer.position.height),
    fontSize: layer.content.style.fontSize,
    layer,
  };
};

const render = (overrides: Partial<QuoteBlockInput>): Layer[] =>
  quoteBlock({ ...base, quote: SENTENCE, ...overrides } as QuoteBlockInput, context());

describe('quoteBlock swatch geometry', () => {
  const baseQuoteSize = themedFontSize(48, context(), true);

  it('stacks title, quote and attribution top-left anchored inside the column', () => {
    const layers = render({});
    for (const id of ['quote-title', 'quote', 'attribution']) {
      const { layer } = boxOf(layers, id);
      expect(layer.position.anchor, id).toBe('top-left');
      expect(layer.position.x, id).toBe('7.5%');
      expect(layer.position.width, id).toBe('85%');
      expect(layer.position.height, id).toBeDefined();
      expect(layer.content.style.textAlign, id).toBe('center');
      expect(layer.content.style.shrinkToFit, id).toBe(true);
    }
  });

  it('keeps a short quote composed around the optical centre below the title', () => {
    const layers = render({});
    const title = boxOf(layers, 'quote-title');
    const quote = boxOf(layers, 'quote');
    const attr = boxOf(layers, 'attribution');
    expect(quote.fontSize).toBe(baseQuoteSize);
    expect(quote.top).toBeGreaterThan(title.bottom);
    expect(attr.top).toBeGreaterThan(quote.bottom);
    const lockupCentre = (quote.top + attr.bottom) / 2;
    expect(lockupCentre).toBeGreaterThan(42);
    expect(lockupCentre).toBeLessThan(58);
  });

  it('never lets the attribution overprint a multi-line quote', () => {
    for (const quote of [PARAGRAPH, LONG, BULLETS_MANY]) {
      const layers = render({ quote });
      const q = boxOf(layers, 'quote');
      const attr = boxOf(layers, 'attribution');
      expect(attr.top, quote.slice(0, 20)).toBeGreaterThan(q.bottom);
      expect(attr.bottom, quote.slice(0, 20)).toBeLessThanOrEqual(88.5);
    }
  });

  it('steps the quote size down for a long body instead of leaving the frame', () => {
    const layers = render({ quote: LONG });
    const quote = boxOf(layers, 'quote');
    expect(quote.fontSize).toBeLessThan(baseQuoteSize);
    expect(quote.fontSize).toBeGreaterThanOrEqual(22);
    expect(quote.layer.content.style.maxLines).toBeUndefined();
    expect(quote.bottom).toBeLessThan(88);
  });

  it('reserves a line for every forced break in list-derived bodies', () => {
    const layers = render({ quote: BULLETS_MANY });
    const quote = boxOf(layers, 'quote');
    const lineHeight = quote.layer.content.style.lineHeight ?? 1.4;
    const minHeightPct = ((10 * quote.fontSize * lineHeight) / 1080) * 100;
    expect(quote.bottom - quote.top).toBeGreaterThanOrEqual(minHeightPct - 0.01);
  });

  it('clamps with maxLines at the readable floor for a pathological body', () => {
    const absurd = Array.from({ length: 40 }, () => SENTENCE).join(' ');
    const layers = render({ quote: absurd });
    const quote = boxOf(layers, 'quote');
    expect(quote.layer.content.style.maxLines).toBeGreaterThan(0);
    expect(quote.fontSize).toBeGreaterThanOrEqual(22);
    const attr = boxOf(layers, 'attribution');
    expect(attr.top).toBeGreaterThan(quote.bottom);
    expect(attr.bottom).toBeLessThanOrEqual(88.5);
  });

  it('steps a long heading down and keeps it clear of the quote', () => {
    const layers = render({ title: `${LONG_TITLE} ${LONG_TITLE} ${LONG_TITLE}` });
    const title = boxOf(layers, 'quote-title');
    const quote = boxOf(layers, 'quote');
    expect(title.fontSize).toBeLessThan(themedFontSize(34, context(), true));
    expect(title.bottom).toBeLessThan(quote.top);
  });

  it('keeps the decorative mark out of the text and drops it when there is no room', () => {
    const roomy = render({});
    const deco = roomy.find((l): l is TextLayer => l.type === 'text' && l.id === 'deco-quote');
    expect(deco).toBeDefined();
    const decoBottom = pct(deco!.position.y) + ((deco!.content.style.fontSize * 0.6) / 1080) * 100;
    expect(decoBottom).toBeLessThanOrEqual(boxOf(roomy, 'quote').top);
    const decoTop = pct(deco!.position.y) - ((deco!.content.style.fontSize * 0.6) / 1080) * 100;
    expect(decoTop).toBeGreaterThanOrEqual(boxOf(roomy, 'quote-title').bottom);

    const crowded = render({ quote: LONG });
    expect(crowded.find((l) => l.id === 'deco-quote')).toBeUndefined();
  });

  it('positions nothing past the frame for any content shape', () => {
    const inputs: Array<Partial<QuoteBlockInput>> = [
      {},
      { quote: PARAGRAPH },
      { quote: LONG },
      { quote: BULLETS_MANY },
      { quote: LONG, title: LONG_TITLE },
      { quote: SENTENCE, title: undefined },
      { quote: SENTENCE, attribution: undefined },
      { quote: LONG, title: undefined, attribution: undefined },
      { quote: 'On Public Space', title: undefined },
      {
        quote: LONG,
        accentImage: { src: 'a.svg', alt: 'a', position: 'bottom-strip' },
      },
      {
        quote: LONG,
        accentImage: { src: 'a.svg', alt: 'a', position: 'right-strip' },
      },
    ];
    for (const input of inputs) {
      const layers = render(input);
      for (const layer of textLayers(layers)) {
        if (layer.id === 'deco-quote') continue;
        const top = pct(layer.position.y);
        const bottom = top + pct(layer.position.height);
        expect(top, layer.id).toBeGreaterThanOrEqual(0);
        expect(bottom, layer.id).toBeLessThanOrEqual(100);
        const left = pct(layer.position.x);
        expect(left + pct(layer.position.width), layer.id).toBeLessThanOrEqual(100.01);
      }
      // No two content text layers overlap vertically (they share a column).
      const boxes = textLayers(layers)
        .filter((l) => l.id !== 'deco-quote')
        .map((l) => ({
          id: l.id,
          top: pct(l.position.y),
          bottom: pct(l.position.y) + pct(l.position.height),
        }))
        .sort((a, b) => a.top - b.top);
      for (let i = 1; i < boxes.length; i += 1) {
        expect(boxes[i].top, `${boxes[i - 1].id} → ${boxes[i].id}`).toBeGreaterThanOrEqual(
          boxes[i - 1].bottom,
        );
      }
    }
  });

  it('lifts the band when a bottom strip takes the lower part of the frame', () => {
    const layers = render({
      quote: LONG,
      accentImage: { src: 'a.svg', alt: 'a', position: 'bottom-strip' },
    });
    expect(boxOf(layers, 'attribution').bottom).toBeLessThanOrEqual(78.5);
  });

  it('never returns an empty slide for a heading-only block', () => {
    const layers = quoteBlock(
      { template: 'quote', id: 'q', duration: 5, audioSegment: 0, quote: 'On Public Space' },
      context(),
    );
    expect(textLayers(layers).some((l) => l.id === 'quote' && l.content.text)).toBe(true);
  });

  // The ornament's box is the face's ascent + descent (up to ~1.5em for
  // Oswald); sized for 1.2em it climbed into the title in Bold, Tech Dark,
  // Documentary, Magazine, Cinematic and Warm Earth.
  for (const [themeId, theme] of Object.entries(THEMES)) {
    it(`keeps the whole ornament box between title and quote (${themeId})`, () => {
      const layers = quoteBlock(
        { ...base, quote: SENTENCE } as QuoteBlockInput,
        createTemplateContext(theme, 0, 8, VIEWPORT_PRESETS.landscape),
      );
      const deco = textLayer(layers, 'deco-quote');
      const halfPct = ((deco.content.style.fontSize * 1.55) / 2 / 1080) * 100;
      expect(pct(deco.position.y) - halfPct).toBeGreaterThanOrEqual(
        boxOf(layers, 'quote-title').bottom,
      );
      expect(pct(deco.position.y) + halfPct).toBeLessThanOrEqual(boxOf(layers, 'quote').top);
    });
  }
});
