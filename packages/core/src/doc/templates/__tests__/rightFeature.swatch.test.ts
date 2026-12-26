import { describe, expect, it } from 'vitest';
import { createTemplateContext } from '../../../schemas/BlockTemplates.js';
import type { LeftFeatureInput, RightFeatureInput } from '../../../schemas/BlockTemplates.js';
import { DEFAULT_THEME, THEMES } from '../../../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../../../schemas/Viewport.js';
import { leftFeature, rightFeature } from '../featureBlock.js';
import { INTL_BODY, LONG_TITLE, SENTENCE, pct, textLayer } from './swatchTestUtils.js';

const VIEWPORT = VIEWPORT_PRESETS.landscape;
const context = (themeId = 'standard') =>
  createTemplateContext(THEMES[themeId] ?? DEFAULT_THEME, 0, 1, VIEWPORT);

const base: Omit<RightFeatureInput, 'title' | 'body'> = {
  template: 'rightFeature',
  id: 'rf',
  duration: 6,
  audioSegment: 0,
  imageSrc: '/swatch-assets/detail.svg',
  imageAlt: 'Field notes',
};

const LONG_BODY = Array.from({ length: 9 }, () => SENTENCE).join(' ');

describe('rightFeature swatch geometry', () => {
  it('mirrors leftFeature: same vertical geometry and sizes, column on the left half', () => {
    for (const themeId of Object.keys(THEMES)) {
      for (const input of [
        { title: 'Text-led comparison', body: SENTENCE },
        { title: 'Text-led comparison', body: LONG_BODY },
        { title: LONG_TITLE, body: SENTENCE },
        { title: 'Text-led comparison', body: INTL_BODY },
      ]) {
        const right = rightFeature({ ...base, ...input }, context(themeId));
        const left = leftFeature(
          {
            ...(base as unknown as Omit<LeftFeatureInput, 'title' | 'body'>),
            template: 'leftFeature',
            ...input,
          },
          context(themeId),
        );
        for (const id of ['feature-title', 'feature-body']) {
          const r = textLayer(right, id);
          const l = textLayer(left, id);
          expect(r.position.y, `${themeId} ${id} y`).toBe(l.position.y);
          expect(r.position.width, `${themeId} ${id} width`).toBe(l.position.width);
          expect(r.content.style.fontSize, `${themeId} ${id} size`).toBe(l.content.style.fontSize);
          expect(r.content.style.maxLines, `${themeId} ${id} maxLines`).toBe(
            l.content.style.maxLines,
          );
          expect(r.position.x, `${themeId} ${id} x`).toBe('6%');
          expect(r.position.anchor).toBe('top-left');
          expect(r.content.style.textAlign).toBe('left');
          // The column must stay on the text half: never past the 50% divider.
          expect(
            pct(r.position.x) + pct(r.position.width),
            `${themeId} ${id} right edge`,
          ).toBeLessThanOrEqual(48);
        }
        const image = right.find((l) => l.type === 'image');
        expect(image?.position.x).toBe('50%');
        expect(image?.position.width).toBe('50%');
      }
    }
  });

  it('never returns an empty layer list when the image is missing', () => {
    const layers = rightFeature(
      { ...base, imageSrc: '', title: 'Text-led comparison', body: SENTENCE },
      context(),
    );
    expect(layers.map((l) => l.id)).toEqual(['feature-bg', 'feature-title', 'feature-body']);
  });
});
