import { describe, expect, it } from 'vitest';
import { createTemplateContext } from '../../../schemas/BlockTemplates.js';
import type { Layer } from '../../../schemas/Doc.js';
import { DEFAULT_THEME } from '../../../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../../../schemas/Viewport.js';
import { themedFontSize } from '../../utils/themeUtils.js';
import { fullBleedQuote } from '../fullBleedQuote.js';
import { LONG, PARAGRAPH, SENTENCE, pct, textLayer } from './swatchTestUtils.js';

const context = () => createTemplateContext(DEFAULT_THEME, 0, 8, VIEWPORT_PRESETS.landscape);

const PUNCHY = 'Make the oddities visible';

const render = (text: string): Layer[] =>
  fullBleedQuote(
    { template: 'fullBleedQuote', id: 'fbq', duration: 6, audioSegment: 0, text },
    context(),
  );

const impact = (layers: Layer[]) => textLayer(layers, 'impact-text');

describe('fullBleedQuote swatch geometry', () => {
  const impactSize = themedFontSize(120, context(), true);

  it('renders a punchy line at the full impact size, boxed and centred', () => {
    const layer = impact(render(PUNCHY));
    expect(layer.content.style.fontSize).toBe(impactSize);
    expect(layer.position.anchor).toBe('top-left');
    expect(layer.position.x).toBe('7.5%');
    expect(layer.position.width).toBe('85%');
    expect(layer.content.style.textAlign).toBe('center');
    expect(layer.content.style.shrinkToFit).toBe(true);
    expect(layer.content.style.maxLines).toBeUndefined();
    const top = pct(layer.position.y);
    const height = pct(layer.position.height);
    expect(height).toBeGreaterThan(0);
    expect(Math.abs(top + height / 2 - 50)).toBeLessThan(1);
  });

  it('eases the size down as the text gets longer', () => {
    const punchy = impact(render(PUNCHY)).content.style.fontSize;
    const sentence = impact(render(SENTENCE)).content.style.fontSize;
    const paragraph = impact(render(PARAGRAPH)).content.style.fontSize;
    const long = impact(render(LONG)).content.style.fontSize;
    expect(sentence).toBeLessThan(punchy);
    expect(paragraph).toBeLessThan(sentence);
    expect(long).toBeLessThanOrEqual(paragraph);
  });

  it('fits a whole paragraph and a 180-word body inside the band without clamping', () => {
    for (const text of [SENTENCE, PARAGRAPH, LONG]) {
      const layer = impact(render(text));
      const top = pct(layer.position.y);
      const bottom = top + pct(layer.position.height);
      expect(top, text.slice(0, 20)).toBeGreaterThanOrEqual(10);
      expect(bottom, text.slice(0, 20)).toBeLessThanOrEqual(90);
      expect(layer.content.style.fontSize, text.slice(0, 20)).toBeGreaterThanOrEqual(28);
      expect(layer.content.style.maxLines, text.slice(0, 20)).toBeUndefined();
    }
  });

  it('clamps with maxLines at the floor for a pathological body, still inside the frame', () => {
    const absurd = Array.from({ length: 40 }, () => SENTENCE).join(' ');
    const layer = impact(render(absurd));
    expect(layer.content.style.maxLines).toBeGreaterThan(0);
    const bottom = pct(layer.position.y) + pct(layer.position.height);
    expect(bottom).toBeLessThanOrEqual(90);
  });

  it('still renders text for an empty-ish input rather than a blank slide', () => {
    const layers = render('');
    expect(layers.some((l) => l.type === 'text')).toBe(true);
    expect(layers[0]?.type).toBe('shape');
  });
});
