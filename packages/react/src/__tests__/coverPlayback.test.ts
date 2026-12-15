/**
 * The slideshow counter names the cover "Cover" and numbers the slides after
 * it from 1, whether the cover is a slide of its own or the first block drawn
 * as it — the same numbers the document's header/footer prints.
 */

import { describe, it, expect } from 'vitest';
import { slideshowBlockLabel, slideshowCounter } from '../docPlayer/coverPlayback';

const base = { separateCover: false, coverShown: false, coverIsFirstSlide: false };

describe('slideshowCounter', () => {
  it('leaves a deck without a cover to its own index', () => {
    expect(slideshowCounter({ ...base, index: 0, blocks: 3 })).toEqual({});
  });

  it('names a separate cover and numbers the blocks after it from 1', () => {
    const cover = { ...base, separateCover: true };
    expect(slideshowCounter({ ...cover, coverShown: true, index: 0, blocks: 3 })).toEqual({
      currentSlideLabel: 'Cover',
      totalSlideNumber: 3,
    });
    expect(slideshowCounter({ ...cover, index: 0, blocks: 3 })).toEqual({
      currentSlideNumber: 1,
      totalSlideNumber: 3,
    });
  });

  it('counts a first block drawn as the cover as the cover', () => {
    const merged = { ...base, coverIsFirstSlide: true };
    expect(slideshowCounter({ ...merged, index: 0, blocks: 3 })).toEqual({
      currentSlideLabel: 'Cover',
      totalSlideNumber: 2,
    });
    expect(slideshowCounter({ ...merged, index: 1, blocks: 3 })).toEqual({
      currentSlideNumber: 1,
      totalSlideNumber: 2,
    });
  });
});

describe('slideshowBlockLabel', () => {
  it('labels the picker the way the counter reads', () => {
    expect([0, 1, 2].map((index) => slideshowBlockLabel(index, false))).toEqual(['1', '2', '3']);
    expect([0, 1, 2].map((index) => slideshowBlockLabel(index, true))).toEqual(['Cover', '1', '2']);
  });
});
