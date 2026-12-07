import { describe, it, expect } from 'vitest';
import { createTemplateContext, VIEWPORT_PRESETS } from '../doc/templates/index';
import {
  CAPTION_CENTER_Y_PCT,
  captionLayers,
  rendererCaptionLines,
  type CaptionLayerOptions,
} from '../doc/templates/captionBackdrop';
import { resolveCaptionStyle } from '../schemas/captionStyle';
import { contrastRatio } from '../schemas/colorUtils';
import { createTheme, type CaptionStyle, type Theme } from '../schemas/Theme';
import { THEMES } from '../schemas/themeLibrary';
import { validateTheme } from '../schemas/themeValidator';
import type { Layer, ShapeLayer, TextLayer } from '../schemas/Doc';

const pctOf = (value: string | number | undefined): number => parseFloat(String(value));

function withCaption(base: Theme, caption: CaptionStyle | undefined): Theme {
  const theme = createTheme(base, {});
  theme.style = { ...theme.style, caption };
  return theme;
}

function layersFor(theme: Theme, overrides: Partial<CaptionLayerOptions> = {}): Layer[] {
  const context = createTemplateContext(theme, 0, 10, VIEWPORT_PRESETS.landscape);
  return captionLayers(context, {
    text: 'A full-bleed image should still leave room for a readable caption',
    position: 'bottom',
    centerYPct: CAPTION_CENTER_Y_PCT.bottom,
    fontSize: 34,
    maxLines: 2,
    animation: { type: 'fadeIn', duration: 1.5, delay: 0.5 },
    ...overrides,
  });
}

const backdropOf = (layers: Layer[]) =>
  layers.find((l): l is ShapeLayer => l.id === 'caption-backdrop' && l.type === 'shape')!;
const captionOf = (layers: Layer[]) =>
  layers.find((l): l is TextLayer => l.id === 'caption' && l.type === 'text')!;

/** Composite an `rgba(r, g, b, a)` tint over an opaque hex color, as hex. */
function over(rgba: string, hex: string): string {
  const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number);
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number, base: number) => Math.round(c * a + base * (1 - a));
  const out = [mix(r, n >> 16), mix(g, (n >> 8) & 255), mix(b, n & 255)];
  return `#${out.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

describe('resolveCaptionStyle', () => {
  it('defaults to frosted glass for a theme that declares no caption style', () => {
    const style = resolveCaptionStyle(withCaption(THEMES['standard-dark'], undefined));
    expect(style.backdrop).toBe('glass');
    expect(style.align).toBe('center');
    expect(style.lightText).toBe(true);
    // Smoked glass under light text is neutral — never the theme background.
    expect(style.fill).toBe('rgba(14, 14, 16, 0.55)');
  });

  it('frosts the theme background under dark text', () => {
    const style = resolveCaptionStyle(THEMES['morning-light']);
    expect(style.backdrop).toBe('glass');
    expect(style.lightText).toBe(false);
    expect(style.fill).toBe('rgba(250, 248, 245, 0.76)');
  });

  it('resolves label colors from palette roles, so a customized palette follows', () => {
    const gezellig = resolveCaptionStyle(THEMES.gezellig);
    expect(gezellig.backdrop).toBe('label');
    expect(gezellig.fill).toBe(THEMES.gezellig.colors.text);
    expect(gezellig.color).toBe(THEMES.gezellig.colors.background);

    const recolored = createTheme(THEMES.gezellig, { colors: { text: '#fff3d6' } });
    expect(resolveCaptionStyle(recolored).fill).toBe('#fff3d6');
  });

  it('picks the label ink that stands out more against its face', () => {
    const light = resolveCaptionStyle(
      withCaption(THEMES['standard-dark'], { backdrop: 'label', fill: '#f5f5f5' }),
    );
    expect(light.color).toBe(THEMES['standard-dark'].colors.background);
    const dark = resolveCaptionStyle(
      withCaption(THEMES['standard-dark'], { backdrop: 'label', fill: '#202020' }),
    );
    expect(dark.color).toBe(THEMES['standard-dark'].colors.text);
  });

  it('takes the theme border radius unless the caption style names one', () => {
    expect(resolveCaptionStyle(THEMES.gezellig).cornerRadius).toBe(6);
    expect(resolveCaptionStyle(THEMES.documentary).cornerRadius).toBe(0);
  });

  it('gives every built-in theme its own declared caption style', () => {
    for (const theme of Object.values(THEMES)) {
      expect(theme.style.caption, theme.id).toBeDefined();
    }
    const kinds = new Set(Object.values(THEMES).map((t) => resolveCaptionStyle(t).backdrop));
    expect(kinds).toEqual(new Set(['glass', 'label', 'fade']));
  });

  it('keeps every built-in caption readable', () => {
    for (const theme of Object.values(THEMES)) {
      const style = resolveCaptionStyle(theme);
      if (style.backdrop === 'label') {
        expect(contrastRatio(style.color, style.fill), theme.id).toBeGreaterThanOrEqual(4.5);
      } else if (style.backdrop === 'glass') {
        // Where nothing blurs (PowerPoint, browser video export) the tint alone
        // must hold the caption up over the worst-case backdrop.
        const worst = style.lightText ? '#ffffff' : '#000000';
        expect(
          contrastRatio(style.color, over(style.fill, worst)),
          theme.id,
        ).toBeGreaterThanOrEqual(4);
      }
    }
  });
});

describe('theme validation of style.caption', () => {
  it('accepts every built-in theme', () => {
    for (const theme of Object.values(THEMES))
      expect(validateTheme(theme).valid, theme.id).toBe(true);
  });

  it('rejects unknown backdrops, colors that are neither roles nor hex, and bad radii', () => {
    const bad = withCaption(THEMES.standard, {
      backdrop: 'band' as CaptionStyle['backdrop'],
      fill: 'rebeccapurple',
      align: 'right' as CaptionStyle['align'],
      cornerRadius: -2,
    });
    const paths = validateTheme(bad).errors.map((e) => e.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'style.caption.backdrop',
        'style.caption.fill',
        'style.caption.align',
        'style.caption.cornerRadius',
      ]),
    );
  });
});

describe('rendererCaptionLines', () => {
  it('breaks like the renderer and clamps with an ellipsis', () => {
    const { lines, kept } = rendererCaptionLines('one two three four five six', 20, 100, 2);
    // 100px at 10px a character holds 10 characters a line.
    expect(kept).toEqual(['one two', 'three four']);
    expect(lines).toEqual(['one two', 'three four...']);
  });

  it('breaks a word longer than a line', () => {
    expect(rendererCaptionLines('abcdefghijklmnop', 20, 100, 3).lines).toEqual([
      'abcdefghij',
      'klmnop',
    ]);
  });
});

describe('captionLayers', () => {
  it('lays a glass plate around the caption, still, with the caption kept at size', () => {
    const layers = layersFor(THEMES.standard);
    const plate = backdropOf(layers);
    const caption = captionOf(layers);
    expect(plate.content.backdropBlur).toBeGreaterThan(0);
    expect(plate.animation).toBeUndefined();
    expect(caption.animation?.type).toBe('fadeIn');
    expect(caption.content.style.keepSize).toBe(true);
    expect(caption.content.style.shrinkToFit).toBe(true);
    // Centred plate, centred caption box.
    const plateCenter = pctOf(plate.position.x) + pctOf(plate.position.width) / 2;
    const captionCenter = pctOf(caption.position.x) + pctOf(caption.position.width) / 2;
    expect(plateCenter).toBeCloseTo(50, 1);
    expect(captionCenter).toBeCloseTo(50, 1);
    expect(caption.position.y).toBe(plate.position.y);
    expect(caption.position.height).toBe(plate.position.height);
  });

  it('hugs the caption: a short one gets a narrow plate', () => {
    const long = backdropOf(layersFor(THEMES.standard));
    const short = backdropOf(layersFor(THEMES.standard, { text: 'Harbor at dawn' }));
    expect(pctOf(short.position.width)).toBeLessThan(pctOf(long.position.width) / 2);
    expect(pctOf(long.position.width)).toBeLessThanOrEqual(84);
  });

  it('grows the plate for a second line', () => {
    const one = backdropOf(layersFor(THEMES.standard, { text: 'Harbor at dawn' }));
    const two = backdropOf(
      layersFor(THEMES.standard, {
        text: 'A long archival description with source notes, place names, dates and many more details that wrap',
      }),
    );
    expect(pctOf(two.position.height)).toBeGreaterThan(pctOf(one.position.height) * 1.4);
  });

  it('dresses a label in its theme colors and fades it in with its caption', () => {
    const layers = layersFor(THEMES.gezellig);
    const plate = backdropOf(layers);
    expect(plate.content.fill).toBe(THEMES.gezellig.colors.text);
    expect(plate.content.backdropBlur).toBeUndefined();
    expect(plate.content.borderRadius).toBe(6);
    expect(plate.animation?.type).toBe('fadeIn');
    expect(captionOf(layers).content.style.color).toBe(THEMES.gezellig.colors.background);
  });

  it('sets a lower third at the content margin with its rule flush on a square plate', () => {
    const layers = layersFor(THEMES.documentary);
    const plate = backdropOf(layers);
    const accent = layers.find((l) => l.id === 'caption-accent')!;
    const caption = captionOf(layers);
    const context = createTemplateContext(THEMES.documentary, 0, 10, VIEWPORT_PRESETS.landscape);
    expect(pctOf(plate.position.x)).toBeCloseTo(pctOf(context.layout.horizontalPadding), 1);
    expect(accent.position.x).toBe(plate.position.x);
    expect(accent.position.height).toBe(plate.position.height);
    expect(caption.content.style.textAlign).toBe('left');
    expect(pctOf(caption.position.x)).toBeGreaterThan(pctOf(accent.position.x));
  });

  it('insets the rule on a rounded plate so its corner never cuts it', () => {
    const theme = withCaption(THEMES['standard-dark'], {
      backdrop: 'label',
      accent: 'primary',
      cornerRadius: 24,
    });
    const layers = layersFor(theme);
    const plate = backdropOf(layers);
    const accent = layers.find((l) => l.id === 'caption-accent')!;
    expect(pctOf(accent.position.x)).toBeGreaterThan(pctOf(plate.position.x));
    expect(pctOf(accent.position.height)).toBeLessThan(pctOf(plate.position.height));
  });

  it('draws a pill when the radius reaches half the plate height', () => {
    const plate = backdropOf(layersFor(THEMES['warm-earth']));
    const context = createTemplateContext(THEMES['warm-earth'], 0, 10, VIEWPORT_PRESETS.landscape);
    const heightPx = (pctOf(plate.position.height) / 100) * context.viewport.height;
    expect(plate.content.borderRadius).toBeCloseTo(heightPx / 2, 0);
  });

  it('frames a terminal caption with a hairline and sets bold type when asked', () => {
    const tech = backdropOf(layersFor(THEMES['tech-dark']));
    expect(tech.content.stroke).toBe(THEMES['tech-dark'].colors.primary);
    expect(tech.content.strokeWidth).toBeGreaterThan(0);
    expect(captionOf(layersFor(THEMES.bold)).content.style.fontWeight).toBe('bold');
  });

  it('fades the frame toward the caption edge instead of drawing a plate', () => {
    const bottom = layersFor(THEMES.cinematic);
    const fade = backdropOf(bottom);
    expect(String(fade.content.fill)).toMatch(/^linear-gradient\(0deg, /);
    expect(pctOf(fade.position.y) + pctOf(fade.position.height)).toBeCloseTo(100, 1);
    const caption = captionOf(bottom);
    expect(caption.content.style.keepSize).toBeUndefined();
    expect(caption.content.style.shadow).toBe(true);
    expect(caption.position.y).toBe('74%');

    const top = backdropOf(
      layersFor(THEMES.cinematic, { position: 'top', centerYPct: CAPTION_CENTER_Y_PCT.top }),
    );
    expect(String(top.content.fill)).toMatch(/^linear-gradient\(180deg, /);
    expect(pctOf(top.position.y)).toBe(0);

    const centre = backdropOf(
      layersFor(THEMES.cinematic, { position: 'center', centerYPct: CAPTION_CENTER_Y_PCT.center }),
    );
    expect(String(centre.content.fill)).toMatch(/^radial-gradient\(ellipse at 50% 50%, /);
  });
});
