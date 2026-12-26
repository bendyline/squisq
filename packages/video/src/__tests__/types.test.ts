import { describe, it, expect } from 'vitest';
import {
  ORIENTATION_DIMENSIONS,
  resolveDimensions,
  validateVideoExportOptions,
  bitrateForQuality,
} from '../types.js';

describe('bitrateForQuality', () => {
  const W = 1920;
  const H = 1080;

  it('gives 2, 4 and 8 bits per pixel at 1080p', () => {
    expect(bitrateForQuality('draft', W, H)).toBe(4_147_200);
    expect(bitrateForQuality('normal', W, H)).toBe(8_294_400);
    expect(bitrateForQuality('high', W, H)).toBe(16_588_800);
  });

  it('scales with resolution', () => {
    expect(bitrateForQuality('normal', 640, 480)).toBeLessThan(bitrateForQuality('normal', W, H));
  });
});

describe('ORIENTATION_DIMENSIONS', () => {
  it('landscape is wider than tall, portrait is taller than wide', () => {
    expect(ORIENTATION_DIMENSIONS.landscape.width).toBeGreaterThan(
      ORIENTATION_DIMENSIONS.landscape.height,
    );
    expect(ORIENTATION_DIMENSIONS.portrait.height).toBeGreaterThan(
      ORIENTATION_DIMENSIONS.portrait.width,
    );
  });
});

describe('resolveDimensions', () => {
  it('defaults to landscape dimensions when nothing is specified', () => {
    expect(resolveDimensions({})).toEqual(ORIENTATION_DIMENSIONS.landscape);
  });

  it('applies portrait defaults when orientation is portrait', () => {
    expect(resolveDimensions({ orientation: 'portrait' })).toEqual(ORIENTATION_DIMENSIONS.portrait);
  });

  it('explicit width/height override orientation defaults', () => {
    expect(resolveDimensions({ orientation: 'portrait', width: 640, height: 480 })).toEqual({
      width: 640,
      height: 480,
    });
  });

  it('allows overriding only one dimension', () => {
    expect(resolveDimensions({ width: 1280 })).toEqual({
      width: 1280,
      height: ORIENTATION_DIMENSIONS.landscape.height,
    });
  });
});

describe('validateVideoExportOptions', () => {
  it('rejects invalid runtime values before encoder setup', () => {
    expect(() => validateVideoExportOptions({ fps: 0 })).toThrow('Video FPS');
    expect(() => validateVideoExportOptions({ fps: 121 })).toThrow('above 0 and at most 120');
    expect(() => validateVideoExportOptions({ fps: 0.5 })).not.toThrow();
    expect(() => validateVideoExportOptions({ width: -1 })).toThrow('Video width');
    expect(() => validateVideoExportOptions({ quality: 'ultra' as never })).toThrow(
      'Unknown video quality',
    );
    expect(() => validateVideoExportOptions({ quality: 'toString' as never })).toThrow(
      'Unknown video quality',
    );
    expect(() => validateVideoExportOptions({ orientation: 'square' as never })).toThrow(
      'Unknown video orientation',
    );
  });

  /**
   * Regression: H.264/yuv420p cannot encode odd dimensions. Without this gate,
   * `--width 851` captured every frame and only then died inside libx264
   * ("width not divisible by 2"), and in-browser it made isConfigSupported
   * return false so the export fell through to ffmpeg.wasm and failed there.
   */
  describe('even-dimension policy', () => {
    it('rejects an odd width', () => {
      expect(() => validateVideoExportOptions({ width: 851 })).toThrow(
        /Video width must be an even number of pixels \(got 851\)/,
      );
    });

    it('rejects an odd height', () => {
      expect(() => validateVideoExportOptions({ height: 1081 })).toThrow(
        /Video height must be an even number of pixels \(got 1081\)/,
      );
    });

    it('names the two nearest legal values', () => {
      expect(() => validateVideoExportOptions({ width: 851 })).toThrow(/Use 850 or 852\./);
    });

    it('explains why, so the message is actionable', () => {
      expect(() => validateVideoExportOptions({ width: 851 })).toThrow(/H\.264/);
    });

    it('rejects rather than rounding — odd input never becomes a silent even output', () => {
      // resolveDimensions is the shared entry point for every H.264 path; it
      // must surface the error, not quietly hand back 850.
      expect(() => resolveDimensions({ width: 851, height: 480 })).toThrow(/even number of pixels/);
    });

    it('accepts even dimensions', () => {
      expect(() => validateVideoExportOptions({ width: 850, height: 480 })).not.toThrow();
    });

    it('accepts every built-in orientation default', () => {
      for (const dims of Object.values(ORIENTATION_DIMENSIONS)) {
        expect(() => validateVideoExportOptions(dims)).not.toThrow();
      }
    });

    it('still reports a non-integer dimension as a positive-integer problem', () => {
      // NaN (from a bad `parseInt`) must not be mislabelled as "odd".
      expect(() => validateVideoExportOptions({ width: NaN })).toThrow(
        'Video width must be a positive integer.',
      );
    });
  });
});
