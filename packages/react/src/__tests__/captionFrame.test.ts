/**
 * The room DocPlayer keeps clear for its standard caption band, which
 * annotation badges in that edge's corners stand beyond.
 */

import { describe, it, expect } from 'vitest';
import { standardCaptionFontSize, standardCaptionInsets } from '../docPlayer/captionFrame';

describe('standardCaptionFontSize', () => {
  it('follows the frame height between 16 and 34px', () => {
    expect([376, 1000, 1920].map(standardCaptionFontSize)).toEqual([16, 26, 34]);
  });
});

describe('standardCaptionInsets', () => {
  it('reserves the band on the edge the captions sit on', () => {
    // Two 28px lines at 1.25, plus 22px of padding, edge gap and air.
    expect(standardCaptionInsets('top', 1080, 1080)).toEqual({ top: 92, bottom: 0 });
    expect(standardCaptionInsets('bottom', 1080, 1080)).toEqual({ top: 0, bottom: 92 });
  });

  it('is measured in slide units when the frame is drawn smaller', () => {
    // 16px type in a 540px frame: a 62px band, twice that on a 1080 slide.
    expect(standardCaptionInsets('top', 540, 1080)).toEqual({ top: 124, bottom: 0 });
  });

  it('reserves nothing for centered captions', () => {
    expect(standardCaptionInsets('center', 1080, 1080)).toBeUndefined();
  });
});
