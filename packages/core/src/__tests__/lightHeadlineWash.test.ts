import { describe, expect, it } from 'vitest';
import { createTemplateContext } from '../schemas/BlockTemplates.js';
import type { ShapeLayer } from '../schemas/Doc.js';
import type { Theme } from '../schemas/Theme.js';
import { THEMES } from '../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';
import { hexToOklch, oklchToHex, relativeLuminance } from '../schemas/colorUtils.js';
import { isLightSurface, lightHeadlineWash } from '../doc/utils/themeUtils.js';
import { titleBlock } from '../doc/templates/titleBlock.js';
import { bigText } from '../doc/templates/bigText.js';

const contextFor = (theme: Theme) => createTemplateContext(theme, 0, 1, VIEWPORT_PRESETS.landscape);

/** The opaque tint a wash gathers toward the edges (its last stop). */
function washTint(fill: string): string {
  const match = /, (#[0-9a-f]{6}) 100%\)$/.exec(fill);
  if (!match) throw new Error(`not a light wash: ${fill}`);
  return match[1]!;
}

const LIGHT = Object.values(THEMES).filter((theme) => isLightSurface(contextFor(theme)));
const DARK = Object.values(THEMES).filter((theme) => !isLightSurface(contextFor(theme)));

describe('isLightSurface', () => {
  it('splits the built-in themes by their surface', () => {
    expect(LIGHT.map((theme) => theme.id).sort()).toEqual([
      'minimalist',
      'morning-light',
      'standard',
    ]);
    for (const theme of DARK) expect(relativeLuminance(theme.colors.background)).toBeLessThan(0.5);
  });
});

describe('lightHeadlineWash', () => {
  // A translucent dark primary over a pale surface is a shade: Morning Light's
  // brown and Minimalist's slate painted a gray-brown smudge behind the title.
  it('is a pastel a little darker than the surface, never a shade of the primary', () => {
    for (const theme of LIGHT) {
      const fill = lightHeadlineWash(contextFor(theme));
      expect(fill).not.toContain(theme.colors.primary);
      const surface = hexToOklch(theme.colors.background)!;
      const tint = hexToOklch(washTint(fill))!;
      expect(tint.L, theme.id).toBeLessThan(surface.L);
      expect(tint.L, theme.id).toBeGreaterThan(surface.L - 0.07);
      expect(tint.C, theme.id).toBeLessThanOrEqual(0.05);
    }
  });

  it('leaves the surface clear where the words sit', () => {
    const fill = lightHeadlineWash(contextFor(THEMES.standard), { centerY: 46.25 });
    expect(fill.startsWith('radial-gradient(ellipse at 50% 46.3%, rgba(')).toBe(true);
    expect(fill).toContain(', 0) 30%, #');
  });

  it("takes the theme's own hue", () => {
    const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    for (const id of ['standard', 'morning-light'] as const) {
      const theme = THEMES[id];
      const tint = hexToOklch(washTint(lightHeadlineWash(contextFor(theme))))!;
      expect(hueGap(tint.h, hexToOklch(theme.colors.primary)!.h), id).toBeLessThan(20);
    }
  });

  // Minimalist's primary is a slate: its wash borrows the highlight's hue,
  // quietly, so it reads cool rather than blue and differs from Standard's.
  it('borrows a hue at half strength when the primary is neutral', () => {
    const { colors } = THEMES.minimalist;
    expect(hexToOklch(colors.primary)!.C).toBeLessThan(0.06);
    const tint = hexToOklch(washTint(lightHeadlineWash(contextFor(THEMES.minimalist))))!;
    expect(tint.C).toBeLessThanOrEqual(0.045 / 2 + 0.001);
    expect(tint.C).toBeGreaterThan(0.01);
    expect(Math.abs(tint.h - hexToOklch(colors.highlight)!.h)).toBeLessThan(10);
  });

  it("tints with an author's color, and goes neutral when nothing has a hue", () => {
    const red = hexToOklch(
      washTint(lightHeadlineWash(contextFor(THEMES.standard), { accent: '#c53030' })),
    )!;
    expect(Math.abs(red.h - hexToOklch('#c53030')!.h)).toBeLessThan(20);

    const gray: Theme = {
      ...THEMES.standard,
      colors: {
        ...THEMES.standard.colors,
        primary: '#444444',
        highlight: '#666666',
        secondary: '#888888',
      },
    };
    expect(hexToOklch(washTint(lightHeadlineWash(contextFor(gray))))!.C).toBeLessThan(0.005);
  });

  it('round-trips through the OKLCh constructor', () => {
    for (const hex of ['#2563eb', '#744210', '#faf8f5', '#ffffff', '#000000']) {
      const { L, C, h } = hexToOklch(hex)!;
      expect(oklchToHex(L, C, h)).toBe(hex);
    }
  });

  // Clamping RGB channels bent a pale royal blue toward sky blue.
  it('fits an out-of-gamut color by losing chroma, not hue', () => {
    const fitted = hexToOklch(oklchToHex(0.945, 0.2, 263))!;
    expect(fitted.C).toBeLessThan(0.2);
    expect(fitted.L).toBeCloseTo(0.945, 2);
    expect(Math.abs(fitted.h - 263)).toBeLessThan(3);
  });
});

describe('headline backdrops', () => {
  const tintOf = (layers: ReturnType<typeof titleBlock>, id: string) =>
    String((layers.find((layer) => layer.id === id) as ShapeLayer).content.fill);

  it('frame light themes with the wash', () => {
    for (const theme of LIGHT) {
      const ctx = contextFor(theme);
      const title = tintOf(
        titleBlock(
          {
            template: 'title',
            id: 't',
            duration: 5,
            audioSegment: 0,
            title: 'Hello',
            subtitle: 'World',
          },
          ctx,
        ),
        'bg-tint',
      );
      const big = tintOf(
        bigText(
          { template: 'bigText', id: 'b', duration: 5, audioSegment: 0, title: 'Hello' },
          ctx,
        ),
        'bigtext-tint',
      );
      for (const fill of [title, big]) {
        expect(fill, theme.id).not.toContain(theme.colors.primary);
        washTint(fill);
      }
    }
  });

  it('keep the primary glow behind the headline on dark themes', () => {
    for (const theme of DARK) {
      const ctx = contextFor(theme);
      const title = tintOf(
        titleBlock(
          { template: 'title', id: 't', duration: 5, audioSegment: 0, title: 'Hello' },
          ctx,
        ),
        'bg-tint',
      );
      const big = tintOf(
        bigText(
          { template: 'bigText', id: 'b', duration: 5, audioSegment: 0, title: 'Hello' },
          ctx,
        ),
        'bigtext-tint',
      );
      expect(title, theme.id).toMatch(/^radial-gradient\(ellipse at 50% 40%, rgba\(/);
      expect(title, theme.id).toContain(', 0.32) 0%');
      expect(big, theme.id).toContain(', 0.38) 0%');
    }
  });
});
