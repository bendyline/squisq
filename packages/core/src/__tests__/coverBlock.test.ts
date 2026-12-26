import { describe, it, expect } from 'vitest';
import {
  coverBlock,
  expandCoverBlock,
  startBlockToCoverInput,
  fitCoverTitleSize,
  COVER_SCRIM_STOPS,
  frostedCoverLayout,
  opticalCentreShiftEm,
} from '../doc/templates/coverBlock';
import { createTemplateContext, DEFAULT_THEME, VIEWPORT_PRESETS } from '../doc/templates/index';
import { themedFontSize } from '../doc/utils/themeUtils';
import { THEMES } from '../schemas/themeLibrary';
import { contrastRatio } from '../schemas/colorUtils';
import type { StartBlockConfig } from '../schemas/Doc';
import type { CoverBlockInput } from '../doc/templates/coverBlock';
import type { ImageLayer, TextLayer, ShapeLayer } from '../schemas/Doc';

const landscapeContext = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
const portraitContext = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.portrait);
const squareContext = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.square);

function findLayer(layers: ReturnType<typeof coverBlock>, id: string) {
  return layers.find((l) => l.id === id);
}

function findImage(layers: ReturnType<typeof coverBlock>, id: string) {
  return findLayer(layers, id) as ImageLayer | undefined;
}

function findText(layers: ReturnType<typeof coverBlock>, id: string) {
  return findLayer(layers, id) as TextLayer | undefined;
}

function findShape(layers: ReturnType<typeof coverBlock>, id: string) {
  return findLayer(layers, id) as ShapeLayer | undefined;
}

describe('coverBlock with hero image', () => {
  const input: CoverBlockInput = {
    heroSrc: 'hero.jpg',
    heroAlt: 'Hero image',
    title: 'Test Title',
    subtitle: 'A subtitle',
    ambientMotion: 'zoomIn',
    heroCredit: 'Photographer',
    heroLicense: 'CC-BY-4.0',
  };

  it('produces hero image layer', () => {
    const layers = coverBlock(input, landscapeContext);
    const hero = findImage(layers, 'cover-hero');
    expect(hero).toBeDefined();
    expect(hero!.type).toBe('image');
    expect(hero!.content.src).toBe('hero.jpg');
    expect(hero!.content.alt).toBe('Hero image');
    expect(hero!.content.fit).toBe('cover');
    expect(hero!.content.credit).toBe('Photographer');
    expect(hero!.content.license).toBe('CC-BY-4.0');
  });

  it('produces gradient overlay', () => {
    const layers = coverBlock(input, landscapeContext);
    const gradient = findShape(layers, 'cover-gradient');
    expect(gradient).toBeDefined();
    expect(gradient!.type).toBe('shape');
    expect(gradient!.content.fill).toContain('linear-gradient');
  });

  it('produces title layer with shadow', () => {
    const layers = coverBlock(input, landscapeContext);
    const title = findText(layers, 'cover-title');
    expect(title).toBeDefined();
    expect(title!.type).toBe('text');
    expect(title!.content.text).toBe('Test Title');
    expect(title!.content.style.shadow).toBe(true);
    expect(title!.content.style.fontWeight).toBe('bold');
  });

  it('produces subtitle layer', () => {
    const layers = coverBlock(input, landscapeContext);
    const subtitle = findText(layers, 'cover-subtitle');
    expect(subtitle).toBeDefined();
    expect(subtitle!.type).toBe('text');
    expect(subtitle!.content.text).toBe('A subtitle');
  });

  it('does not produce theme background layers', () => {
    const layers = coverBlock(input, landscapeContext);
    expect(findLayer(layers, 'cover-bg')).toBeUndefined();
    expect(findLayer(layers, 'cover-bg-tint')).toBeUndefined();
    expect(findLayer(layers, 'cover-accent')).toBeUndefined();
  });

  it('title positioned lower (over hero)', () => {
    const layers = coverBlock(input, landscapeContext);
    const title = findLayer(layers, 'cover-title');
    // With subtitle: 70%, without: 75% — both below center
    expect(title!.position.y).toBe('70%');
  });

  it('applies Ken Burns animation to hero image', () => {
    const layers = coverBlock(input, landscapeContext);
    const hero = findLayer(layers, 'cover-hero');
    expect(hero!.animation).toBeDefined();
  });
});

describe('coverBlock without hero image', () => {
  const input: CoverBlockInput = {
    title: 'Title Only',
    subtitle: 'Subtitle text',
  };

  it('produces theme background and soft tint instead of hero', () => {
    const layers = coverBlock(input, landscapeContext);
    const bg = findShape(layers, 'cover-bg');
    const tint = findShape(layers, 'cover-bg-tint');
    expect(bg).toBeDefined();
    expect(bg!.type).toBe('shape');
    expect(bg!.content.fill).toBe(DEFAULT_THEME.colors.background);
    expect(tint).toBeDefined();
    // A light theme's wash: clear where the title sits, a pastel at the edges.
    const fill = String(tint!.content.fill);
    expect(fill.startsWith('radial-gradient(ellipse at 50% ')).toBe(true);
    expect(fill).toContain(', 0) 30%, #');
    expect(fill.endsWith(' 100%)')).toBe(true);
    expect(fill).not.toContain('rgba(37, 99, 235');
  });

  it('produces decorative accent line', () => {
    const layers = coverBlock(input, landscapeContext);
    const accent = findLayer(layers, 'cover-accent');
    expect(accent).toBeDefined();
    expect(accent!.type).toBe('shape');
  });

  it('does not produce hero image or gradient overlay', () => {
    const layers = coverBlock(input, landscapeContext);
    expect(findLayer(layers, 'cover-hero')).toBeUndefined();
    expect(findLayer(layers, 'cover-gradient')).toBeUndefined();
  });

  it('title centered (not pushed to bottom)', () => {
    const layers = coverBlock(input, landscapeContext);
    const title = findLayer(layers, 'cover-title');
    expect(title!.position.y).toBe(landscapeContext.layout.primaryY);
  });

  it('subtitle uses layout secondaryY', () => {
    const layers = coverBlock(input, landscapeContext);
    const subtitle = findLayer(layers, 'cover-subtitle');
    expect(subtitle!.position.y).toBe(landscapeContext.layout.secondaryY);
  });

  // The accent rule sat at a fixed 42%/58% slot and ran through the second
  // line of a wrapped title. It now hangs from the title's estimated bottom
  // edge, and with a subtitle stays above the subtitle's top edge.
  describe('accent rule clears a wrapped title', () => {
    const longTitle = 'Everything You Need to Know about Local Models';
    const pct = (v: string | number | undefined) => parseFloat(String(v));
    const titleBottom = (layers: ReturnType<typeof coverBlock>) => {
      const title = findText(layers, 'cover-title')!;
      const lines = Math.ceil(
        longTitle.length / Math.floor((1920 * 0.8) / (title.content.style.fontSize * 0.52)),
      );
      return (
        pct(title.position.y) + ((lines * title.content.style.fontSize * 1.4) / 2 / 1080) * 100
      );
    };

    it('sits below the title when there is no subtitle', () => {
      const layers = coverBlock({ title: longTitle }, landscapeContext);
      const accent = findShape(layers, 'cover-accent')!;
      expect(pct(accent.position.y)).toBeGreaterThan(titleBottom(layers));
    });

    it('sits between the title and the subtitle', () => {
      const layers = coverBlock({ title: longTitle, subtitle: 'A field guide' }, landscapeContext);
      const accent = findShape(layers, 'cover-accent')!;
      const subtitle = findText(layers, 'cover-subtitle')!;
      const subtitleTop =
        pct(subtitle.position.y) - ((subtitle.content.style.fontSize * 1.5) / 2 / 1080) * 100;
      expect(pct(accent.position.y)).toBeGreaterThanOrEqual(titleBottom(layers));
      expect(pct(accent.position.y)).toBeLessThan(subtitleTop);
    });

    it('a short title keeps the rule clear of its descenders', () => {
      const layers = coverBlock({ title: 'Short' }, landscapeContext);
      const accent = findShape(layers, 'cover-accent')!;
      const title = findText(layers, 'cover-title')!;
      const oneLineBottom = 50 + ((title.content.style.fontSize * 1.4) / 2 / 1080) * 100;
      expect(pct(accent.position.y)).toBeGreaterThan(oneLineBottom);
    });
  });

  it('uses high-contrast Standard Light cover text', () => {
    const layers = coverBlock(input, landscapeContext);
    const title = findText(layers, 'cover-title');
    const subtitle = findText(layers, 'cover-subtitle');
    expect(title!.content.style.shadow).toBe(false);
    expect(subtitle!.content.style.fontWeight).toBe('bold');
    expect(subtitle!.content.style.color).toBe('rgba(15, 23, 42, 0.78)');
  });

  // The dramatic primary radial put dark text on a brown (Morning Light) or
  // slate (Minimalist) hotspot. Every light theme — built-in or custom — now
  // keeps its surface and frames the title instead.
  it('gives every light theme the light cover, not the dark primary radial', () => {
    const customLight = createTemplateContext(
      { ...DEFAULT_THEME, id: 'custom-light' },
      0,
      1,
      VIEWPORT_PRESETS.landscape,
    );
    for (const ctx of [
      customLight,
      createTemplateContext(THEMES['morning-light'], 0, 1, VIEWPORT_PRESETS.landscape),
      createTemplateContext(THEMES.minimalist, 0, 1, VIEWPORT_PRESETS.landscape),
    ]) {
      const layers = coverBlock(input, ctx);
      expect(findShape(layers, 'cover-bg')!.content.fill).toBe(ctx.theme.colors.background);
      expect(findShape(layers, 'cover-bg-tint')!.content.fill).not.toContain(
        ctx.theme.colors.primary,
      );
      expect(findText(layers, 'cover-title')!.content.style.shadow).toBe(false);
    }
  });

  it('keeps dark themes on the dramatic cover background', () => {
    const dark = createTemplateContext(THEMES['standard-dark'], 0, 1, VIEWPORT_PRESETS.landscape);
    const layers = coverBlock(input, dark);
    const bg = findShape(layers, 'cover-bg');
    expect(findShape(layers, 'cover-bg-tint')).toBeUndefined();
    expect(bg!.content.fill).toContain('radial-gradient');
    expect(bg!.content.fill).toContain(`${THEMES['standard-dark'].colors.primary} 0%`);
    expect(findText(layers, 'cover-title')!.content.style.shadow).toBe(true);
  });
});

describe('coverBlock title-only', () => {
  it('no subtitle layer when subtitle is omitted', () => {
    const layers = coverBlock({ title: 'Solo Title' }, landscapeContext);
    expect(findLayer(layers, 'cover-subtitle')).toBeUndefined();
  });

  it('hero title at 75% when no subtitle', () => {
    const layers = coverBlock({ heroSrc: 'img.jpg', title: 'Solo' }, landscapeContext);
    const title = findLayer(layers, 'cover-title');
    expect(title!.position.y).toBe('75%');
  });

  it('no-hero title at 50% when no subtitle', () => {
    const layers = coverBlock({ title: 'Solo' }, landscapeContext);
    const title = findLayer(layers, 'cover-title');
    expect(title!.position.y).toBe('50%');
  });

  // A pre-broken title ("example.com/\nsome-long-slug") hung its second line
  // below the 75% anchor and off the bottom of a landscape frame.
  it('centres a multi-line hero title and keeps it inside the frame', () => {
    for (const [context, height] of [
      [landscapeContext, 1080],
      [portraitContext, 1920],
    ] as const) {
      const layers = coverBlock(
        { heroSrc: 'img.jpg', title: 'example.com/\nfalkland-\nislands' },
        context,
      );
      const title = findText(layers, 'cover-title')!;
      expect(title.content.style.shrinkToFit).toBe(true);
      const y = parseFloat(String(title.position.y));
      const boxPct = parseFloat(String(title.position.height));
      const threeLinesPct = ((3 * title.content.style.fontSize * 1.4) / height) * 100;
      expect(boxPct).toBeGreaterThanOrEqual(threeLinesPct - 0.01);
      expect(y).toBeLessThanOrEqual(75);
      expect(y + boxPct / 2).toBeLessThanOrEqual(94 + 0.01);
    }
  });

  it('keeps a multi-line hero title above its subtitle', () => {
    const layers = coverBlock(
      { heroSrc: 'img.jpg', title: 'example.com/\nfalkland-islands', subtitle: 'Gateway' },
      landscapeContext,
    );
    const title = findText(layers, 'cover-title')!;
    const subtitle = findText(layers, 'cover-subtitle')!;
    const titleBottom =
      parseFloat(String(title.position.y)) + parseFloat(String(title.position.height)) / 2;
    const subtitleTop =
      parseFloat(String(subtitle.position.y)) -
      ((subtitle.content.style.fontSize * 1.5) / 2 / 1080) * 100;
    expect(titleBottom).toBeLessThanOrEqual(subtitleTop + 0.01);
  });
});

describe('coverBlock with a long subtitle', () => {
  const sentence = 'The survey team walked the whole of the northern shore in one summer. ';
  it.each([
    ['over a hero in landscape', 'hero.jpg', landscapeContext],
    ['over a hero in portrait', 'hero.jpg', portraitContext],
    ['without a hero in landscape', undefined, landscapeContext],
    ['without a hero in portrait', undefined, portraitContext],
  ])('keeps it below the title and inside the frame %s', (_name, heroSrc, context) => {
    for (const repeats of [3, 6, 20]) {
      const layers = coverBlock(
        { title: 'Northern Shore', heroSrc, subtitle: sentence.repeat(repeats).trim() },
        context,
      );
      const edges = (id: string) => {
        const { position, content } = findText(layers, id)!;
        // The renderer centres a wrapped block on its anchor only under shrinkToFit.
        expect(content.style.shrinkToFit).toBe(true);
        const [y, height] = [parseFloat(String(position.y)), parseFloat(String(position.height))];
        return { top: y - height / 2, bottom: y + height / 2 };
      };
      expect(edges('cover-subtitle').bottom).toBeLessThanOrEqual(94.1);
      expect(edges('cover-subtitle').top).toBeGreaterThanOrEqual(edges('cover-title').bottom - 0.1);
    }
  });
});

describe('coverBlock viewport scaling', () => {
  it('title font size differs between landscape and portrait', () => {
    const landLayers = coverBlock({ title: 'Test' }, landscapeContext);
    const portLayers = coverBlock({ title: 'Test' }, portraitContext);
    const landTitle = findText(landLayers, 'cover-title');
    const portTitle = findText(portLayers, 'cover-title');
    expect(landTitle!.content.style.fontSize).not.toBe(portTitle!.content.style.fontSize);
  });
});

describe('coverBlock long-title auto-fit', () => {
  const LONG = 'Seattle: The Emerald City That Rebuilt Itself on Top of Itself';

  it('fitCoverTitleSize returns full base for short titles', () => {
    expect(fitCoverTitleSize('Kirkland')).toBe(120);
    expect(fitCoverTitleSize('Test Title')).toBe(120);
  });

  it('fitCoverTitleSize shrinks long titles below the full base', () => {
    const size = fitCoverTitleSize(LONG);
    expect(size).toBeLessThan(120);
    expect(size).toBeGreaterThanOrEqual(62); // never below the readability floor
  });

  it('fitCoverTitleSize never drops below the readability floor', () => {
    const size = fitCoverTitleSize('x'.repeat(400));
    expect(size).toBe(62);
  });

  it('fitCoverTitleSize is monotonic — longer titles are never larger', () => {
    const a = fitCoverTitleSize('A moderately long cover title here');
    const b = fitCoverTitleSize('A moderately long cover title here that keeps going and going');
    expect(b).toBeLessThanOrEqual(a);
  });

  it('renders a long title with a smaller font than a short one', () => {
    const shortTitle = findText(
      coverBlock({ heroSrc: 'h.jpg', title: 'Short' }, landscapeContext),
      'cover-title',
    );
    const longTitle = findText(
      coverBlock({ heroSrc: 'h.jpg', title: LONG }, landscapeContext),
      'cover-title',
    );
    expect(longTitle!.content.style.fontSize).toBeLessThan(shortTitle!.content.style.fontSize);
  });
});

// ── Hero scrim contrast (all built-in themes) ───────────────────────

/** Parse `#rrggbb` into a 0..1 sRGB triplet. */
function parseHex(hex: string): [number, number, number] {
  const body = hex.replace('#', '');
  expect(body).toMatch(/^[0-9a-f]{6}$/i);
  return [
    parseInt(body.slice(0, 2), 16) / 255,
    parseInt(body.slice(2, 4), 16) / 255,
    parseInt(body.slice(4, 6), 16) / 255,
  ];
}

function toHex(rgb: [number, number, number]): string {
  return (
    '#' +
    rgb
      .map((c) =>
        Math.max(0, Math.min(255, Math.round(c * 255)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/** Scrim opacity at `y` percent down from the top, on the ramp the CSS gradient renders. */
function coverScrimAlphaAtY(yPctFromTop: number): number {
  const pos = 100 - yPctFromTop;
  const stops = COVER_SCRIM_STOPS;
  if (pos <= stops[0].pos) return stops[0].alpha;
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const next = stops[i];
    if (pos <= next.pos) {
      const t = (pos - prev.pos) / (next.pos - prev.pos);
      return prev.alpha + (next.alpha - prev.alpha) * t;
    }
  }
  return stops[stops.length - 1].alpha;
}

/**
 * Composite the theme-tinted scrim at opacity `alpha` over an underlying
 * photo pixel — i.e. what the text actually sits on. `photo` is the extreme
 * case (pure black / pure white hero), which is what the scrim has to survive.
 */
function scrimOver(background: string, photo: string, alpha: number): string {
  const bg = parseHex(background);
  const px = parseHex(photo);
  return toHex([
    alpha * bg[0] + (1 - alpha) * px[0],
    alpha * bg[1] + (1 - alpha) * px[1],
    alpha * bg[2] + (1 - alpha) * px[2],
  ]);
}

const PHOTO_EXTREMES = [
  ['black hero', '#000000'],
  ['white hero', '#ffffff'],
] as const;

describe('coverBlock hero scrim contrast', () => {
  const allThemes = Object.values(THEMES);

  it('covers all 11 built-in themes', () => {
    expect(allThemes.length).toBe(11);
  });

  it('scrim is tinted from the theme background, never hard-coded black', () => {
    for (const theme of allThemes) {
      const context = createTemplateContext(theme, 0, 1, VIEWPORT_PRESETS.landscape);
      const gradient = findShape(
        coverBlock({ heroSrc: 'h.jpg', title: 'T', subtitle: 'S' }, context),
        'cover-gradient',
      );
      const fill = gradient!.content.fill as string;
      expect(fill).toContain('linear-gradient(0deg');

      // Every stop carries the theme background's own channels.
      const [r, g, b] = parseHex(theme.colors.background).map((c) => Math.round(c * 255));
      expect(fill).toContain(`rgba(${r}, ${g}, ${b},`);
      // The old hard-coded black scrim is gone (unless the theme IS black).
      if (theme.colors.background.toLowerCase() !== '#000000') {
        expect(fill).not.toContain('rgba(0,0,0');
        expect(fill).not.toContain('rgba(0, 0, 0,');
      }
    }
  });

  // The real bug: a black scrim + `theme.colors.text` rendered near-black
  // title text on a near-black band for every light theme (standard,
  // minimalist, morning-light). Assert actual WCAG contrast at the position
  // the text is placed, against the worst hero photo the scrim must survive.
  it('title text clears WCAG AA against the scrim it sits on, on every theme', () => {
    for (const theme of allThemes) {
      const context = createTemplateContext(theme, 0, 1, VIEWPORT_PRESETS.landscape);

      for (const subtitle of [undefined, 'A subtitle']) {
        const layers = coverBlock({ heroSrc: 'h.jpg', title: 'Title', subtitle }, context);
        const title = findText(layers, 'cover-title')!;
        const y = parseFloat(String(title.position.y));
        const alpha = coverScrimAlphaAtY(y);

        for (const [label, photo] of PHOTO_EXTREMES) {
          const band = scrimOver(theme.colors.background, photo, alpha);
          const ratio = contrastRatio(title.content.style.color as string, band);
          expect(
            ratio,
            `${theme.id} title over ${label} at y=${y}% (scrim alpha ${alpha.toFixed(2)}) — got ${ratio.toFixed(2)}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('subtitle text clears WCAG AA-large against the scrim it sits on, on every theme', () => {
    for (const theme of allThemes) {
      const context = createTemplateContext(theme, 0, 1, VIEWPORT_PRESETS.landscape);
      const layers = coverBlock({ heroSrc: 'h.jpg', title: 'Title', subtitle: 'Sub' }, context);
      const subtitle = findText(layers, 'cover-subtitle')!;
      const y = parseFloat(String(subtitle.position.y));
      const alpha = coverScrimAlphaAtY(y);

      for (const [label, photo] of PHOTO_EXTREMES) {
        const band = scrimOver(theme.colors.background, photo, alpha);
        const ratio = contrastRatio(subtitle.content.style.color as string, band);
        // The subtitle is large (40px base) muted text; its ceiling is the
        // theme's own textMuted-on-background ratio (3.79 on morning-light).
        expect(
          ratio,
          `${theme.id} subtitle over ${label} at y=${y}% (scrim alpha ${alpha.toFixed(2)}) — got ${ratio.toFixed(2)}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('holds the whole wrapped-title band, not just the anchor line', () => {
    // A 120px title anchored at 70% can wrap to ~59%–81% of the frame.
    for (const theme of allThemes) {
      for (let y = 59; y <= 82; y++) {
        const alpha = coverScrimAlphaAtY(y);
        for (const [, photo] of PHOTO_EXTREMES) {
          const band = scrimOver(theme.colors.background, photo, alpha);
          const ratio = contrastRatio(theme.colors.text, band);
          expect(
            ratio,
            `${theme.id} title band at y=${y}% — got ${ratio.toFixed(2)}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('leaves the top of the hero readable as a photograph', () => {
    // The scrim must not flatten the image it exists to caption.
    expect(coverScrimAlphaAtY(0)).toBe(0);
    expect(coverScrimAlphaAtY(20)).toBeLessThan(0.15);
    expect(coverScrimAlphaAtY(40)).toBeLessThan(0.5);
  });

  it('scrim ramp thickens monotonically toward the bottom of the frame', () => {
    for (let y = 1; y <= 100; y++) {
      expect(coverScrimAlphaAtY(y)).toBeGreaterThanOrEqual(coverScrimAlphaAtY(y - 1));
    }
    // y=100 is the frame's bottom edge — the first stop (pos 0 from bottom).
    expect(coverScrimAlphaAtY(100)).toBeCloseTo(COVER_SCRIM_STOPS[0].alpha);
  });
});

describe('coverBlock frosted style', () => {
  const frosted = (title: string, extra: Partial<CoverBlockInput> = {}) =>
    ({ heroSrc: 'hero.jpg', title, coverStyle: 'frosted', ...extra }) as CoverBlockInput;
  const { height: H } = VIEWPORT_PRESETS.landscape;

  it('keeps the photo clear: a frosted plate, no scrim', () => {
    const layers = coverBlock(frosted('Conguillío National Park'), landscapeContext);
    expect(findShape(layers, 'cover-gradient')).toBeUndefined();
    const plate = findShape(layers, 'cover-plate')!;
    expect(plate.content.backdropBlur).toBeGreaterThan(0);
    // The default theme's dark title gets a light plate; nothing to dim.
    expect(plate.content.backdropContrast).toBeUndefined();
    expect(plate.content.borderRadius).toBeGreaterThan(0);
    // A neutral tint, never the theme background (warm themes turned covers brown).
    expect(plate.content.fill).not.toContain(DEFAULT_THEME.colors.background);
    expect(layers.map((l) => l.id)).toEqual(['cover-hero', 'cover-plate', 'cover-title']);
  });

  it('tames a bright backdrop under a light title without darkening mid-tones', () => {
    const warm = createTemplateContext(THEMES['warm-earth'], 0, 1, VIEWPORT_PRESETS.landscape);
    const plate = findShape(coverBlock(frosted('Antarctic Peninsula'), warm), 'cover-plate')!;
    const c = plate.content.backdropContrast!;
    expect(c).toBeLessThan(1);
    const alpha = Number(/^rgba\(12, 12, 14, ([\d.]+)\)$/.exec(plate.content.fill!)![1]);
    const glass = (v: number) =>
      Math.round(((v / 255 - 0.5) * c + 0.5) * 255 * (1 - alpha) + 12 * alpha);
    const hex = (v: number) => `#${glass(v).toString(16).padStart(2, '0').repeat(3)}`;
    // Snow behind the glass: better than the tint alone (about 2:1), the shadow does the rest.
    expect(contrastRatio(THEMES['warm-earth'].colors.text, hex(255))).toBeGreaterThan(2.4);
    // A mid-tone shows through within a few levels of the light tint alone.
    expect(Math.abs(glass(120) - Math.round(120 * (1 - alpha) + 12 * alpha))).toBeLessThan(5);
  });

  it('rests the plate a fixed margin above the bottom and grows it upward', () => {
    const short = frostedCoverLayout('Tonga', undefined, landscapeContext);
    const long = frostedCoverLayout(
      'Humberstone and Santa Laura Saltpeter Works',
      undefined,
      landscapeContext,
    );
    for (const { plate } of [short, long]) expect(plate.y + plate.height).toBeCloseTo(H * 0.93, 5);
    expect(long.plate.height).toBeGreaterThan(short.plate.height);
    expect(long.plate.y).toBeLessThan(short.plate.y);
    expect(long.plate.y).toBeGreaterThan(H * 0.4);

    const tall = frostedCoverLayout('Tonga', undefined, portraitContext);
    expect(tall.plate.y + tall.plate.height).toBeCloseTo(
      VIEWPORT_PRESETS.portrait.height * 0.83,
      5,
    );
  });

  it('centres the title in the plate, with even padding', () => {
    for (const title of ['Tonga', 'Antarctic Peninsula', 'Ruins of São Miguel das Missões']) {
      const { plate, title: box } = frostedCoverLayout(title, undefined, landscapeContext);
      expect(box.cx).toBeCloseTo(plate.x + plate.width / 2, 5);
      expect(box.cy).toBeCloseTo(plate.y + plate.height / 2, 5);
      expect(box.width).toBeLessThan(plate.width);
      expect(box.height).toBeLessThanOrEqual(plate.height + 1e-6);
      // Room for the font's whole ascent and descent, so shrink-to-fit leaves the size alone.
      expect(box.height).toBeGreaterThan(
        1.3 * frostedCoverLayout(title, undefined, landscapeContext).fontSize,
      );
    }
  });

  it('keeps every title inside the centre square a square crop shows', () => {
    const titles = [
      'Tonga',
      'Conguillío National Park',
      'Humberstone and Santa Laura Saltpeter Works',
      'qualla.com/\nconguillio-national-\npark',
    ];
    for (const title of titles) {
      for (const ctx of [landscapeContext, squareContext, portraitContext]) {
        const { width, height } = ctx.viewport;
        const side = Math.min(width, height);
        const { plate, lines } = frostedCoverLayout(title, undefined, ctx);
        expect(plate.x).toBeGreaterThanOrEqual((width - side) / 2);
        expect(plate.x + plate.width).toBeLessThanOrEqual((width + side) / 2);
        expect(lines.length).toBeLessThanOrEqual(3);
      }
    }
  });

  it('balances a long title across its lines and keeps explicit breaks', () => {
    const { lines } = frostedCoverLayout(
      'Humberstone and Santa Laura Saltpeter Works',
      undefined,
      landscapeContext,
    );
    expect(lines.join(' ')).toBe('Humberstone and Santa Laura Saltpeter Works');
    expect(lines.length).toBeGreaterThan(1);
    expect(Math.min(...lines.map((l) => l.length))).toBeGreaterThan(5);

    const link = frostedCoverLayout(
      'qualla.com/\nconguillio-national-\npark',
      undefined,
      portraitContext,
    );
    expect(link.lines).toEqual(['qualla.com/', 'conguillio-national-', 'park']);
  });

  it('shrinks a title that will not fit three lines, down to the cover minimum', () => {
    const roomy = frostedCoverLayout('Colonia', undefined, landscapeContext);
    const title = 'Reserva Provincial La Payunia and the Volcanic Fields of Southern Mendoza';
    const crowded = frostedCoverLayout(title, undefined, landscapeContext);
    const overfull = frostedCoverLayout(`${title} ${title}`, undefined, landscapeContext);
    expect(crowded.fontSize).toBeLessThan(roomy.fontSize);
    expect(crowded.lines).toHaveLength(3);
    expect(overfull.fontSize).toBe(themedFontSize(62, landscapeContext, true));
  });

  it('draws the title box the renderer will not re-wrap', () => {
    const layout = frostedCoverLayout('Little Lilli Isle', undefined, landscapeContext);
    for (const line of layout.lines) {
      // TextLayer wraps at half an em per character.
      expect(Math.floor(layout.title.width / (layout.fontSize * 0.5))).toBeGreaterThanOrEqual(
        line.length,
      );
    }
  });

  it('centres the title optically, not on its x-height', () => {
    expect(opticalCentreShiftEm(['Antarctic Peninsula'])).toBeCloseTo(0.13, 3);
    // Capitals stand lower than ascenders, and a "g" hangs further than a comma.
    expect(opticalCentreShiftEm(['Bora Bora'])).toBeCloseTo(0.11, 3);
    expect(opticalCentreShiftEm(['BORA', 'BORA'])).toBeCloseTo(0.11, 3);
    expect(opticalCentreShiftEm(['Paraguay'])).toBeCloseTo(0.01, 3);
    expect(opticalCentreShiftEm(['Salvador, Bahia'])).toBeCloseTo(0.052, 3);
    expect(opticalCentreShiftEm(['Óbidos'])).toBeCloseTo(0.175, 3);
    expect(opticalCentreShiftEm(['Órgãos'])).toBeCloseTo(0.075, 3);
    expect(opticalCentreShiftEm(['Saltpeter Works', 'and Santa Laura'])).toBeCloseTo(0.13, 3);
    expect(opticalCentreShiftEm(['once more'])).toBeCloseTo(0, 3);
    const layers = coverBlock(frosted('Antarctic Peninsula'), landscapeContext);
    const title = findText(layers, 'cover-title')!;
    expect(title.content.style.verticalAlign).toBe('middle');
    expect(title.content.style.baselineShift).toBeCloseTo(0.13, 3);
  });

  it('puts a subtitle inside the plate under the title', () => {
    const { plate, title, subtitle } = frostedCoverLayout(
      'Tonga',
      'The Friendly Islands',
      landscapeContext,
    );
    expect(subtitle).toBeDefined();
    expect(subtitle!.cy).toBeGreaterThan(title.cy + title.height / 2);
    expect(subtitle!.cy + subtitle!.height / 2).toBeLessThan(plate.y + plate.height);
  });

  describe('split layout', () => {
    const hook = "Over 800 volcanoes and Earth's longest recent lava flow";
    const { width: PW, height: PH } = VIEWPORT_PRESETS.portrait;

    it('puts the title up top and the subtitle on its own plate where the stacked plate rests', () => {
      const split = frostedCoverLayout('La Payunia', hook, portraitContext, 'split');
      const stacked = frostedCoverLayout('La Payunia', undefined, portraitContext);
      // The bottom margin mirrored: as much room over the title as under the deck.
      expect(split.plate.y).toBeCloseTo(PH * 0.17, 5);
      expect(split.subtitlePlate!.y + split.subtitlePlate!.height).toBeCloseTo(
        stacked.plate.y + stacked.plate.height,
        5,
      );
      // Alone up top, the title outgrows its stacked size; the deck is display type at about two-thirds of it.
      expect(split.fontSize).toBeGreaterThan(stacked.fontSize * 1.4);
      expect(split.subtitle!.fontSize).toBeLessThan(split.fontSize * 0.7);
      expect(split.subtitle!.fontSize).toBeGreaterThan(split.fontSize * 0.55);
      expect(split.subtitle!.lines.join(' ')).toBe(hook);
      expect(split.subtitle!.lines).toHaveLength(3);
    });

    it('fits a 45-character hook in three lines at full size', () => {
      // Qualla's limit for a Short's hook. Text that needs a fourth line steps the deck down.
      const full = frostedCoverLayout(
        'Humberstone',
        'Ghost town of the industry that fed the world',
        portraitContext,
        'split',
      );
      const long = frostedCoverLayout('Tonga', `${hook} ${hook}`, portraitContext, 'split');
      expect(full.subtitle!.lines.length).toBeLessThanOrEqual(3);
      expect(long.subtitle!.lines.length).toBeGreaterThan(3);
      expect(long.subtitle!.fontSize).toBeLessThan(full.subtitle!.fontSize);
    });

    it('keeps both plates inside the middle 3:4 a feed crops a 9:16 cover to', () => {
      const cropTop = (PH - (PW * 4) / 3) / 2;
      for (const [title, sub] of [
        ['Palacio de Aguas Corrientes', 'A giant tank in a ballgown'],
        ['Marcahuamachuco', 'The citadel six centuries older than Machu Picchu'],
        ['Tonga', 'The Pacific kingdom no empire ever took'],
      ]) {
        const { plate, subtitlePlate } = frostedCoverLayout(title, sub, portraitContext, 'split');
        expect(plate.y).toBeGreaterThan(cropTop);
        expect(subtitlePlate!.y + subtitlePlate!.height).toBeLessThan(PH - cropTop);
        for (const p of [plate, subtitlePlate!]) {
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x + p.width).toBeLessThanOrEqual(PW);
        }
      }
    });

    it('centres each text on its own plate', () => {
      const { plate, title, subtitle, subtitlePlate } = frostedCoverLayout(
        'Antarctic Peninsula',
        'Where the Andes rise again from the sea',
        portraitContext,
        'split',
      );
      expect(title.cy).toBeCloseTo(plate.y + plate.height / 2, 5);
      expect(subtitle!.cy).toBeCloseTo(subtitlePlate!.y + subtitlePlate!.height / 2, 5);
      expect(subtitle!.cx).toBeCloseTo(subtitlePlate!.x + subtitlePlate!.width / 2, 5);
      expect(subtitle!.baselineShift).toBeCloseTo(opticalCentreShiftEm(subtitle!.lines), 5);
    });

    it('draws two plates and a display deck', () => {
      const layers = coverBlock(
        frosted('La Payunia', { subtitle: hook, coverLayout: 'split' }),
        portraitContext,
      );
      expect(layers.map((l) => l.id)).toEqual([
        'cover-hero',
        'cover-plate',
        'cover-title',
        'cover-subtitle-plate',
        'cover-subtitle',
      ]);
      const deck = findText(layers, 'cover-subtitle')!;
      expect(deck.content.style.fontWeight).toBe('bold');
      expect(deck.content.style.verticalAlign).toBe('middle');
      expect(findShape(layers, 'cover-subtitle-plate')!.content.backdropBlur).toBeGreaterThan(0);
    });

    it('stacks when the two plates would crowd the frame', () => {
      const crowded = frostedCoverLayout(
        'Humberstone and Santa Laura Saltpeter Works',
        // A paragraph, not a hook: at the deck's minimum size it still fills the frame.
        Array(4)
          .fill(
            'The ghost town of the nitrate industry that fed half the world, ' +
              'built in the driest desert on Earth and kept standing by its dry air.',
          )
          .join(' '),
        landscapeContext,
        'split',
      );
      expect(crowded.subtitlePlate).toBeUndefined();
      expect(crowded.subtitle!.cy).toBeLessThan(crowded.plate.y + crowded.plate.height);
    });

    it('changes nothing without a subtitle, and flows from StartBlockConfig', () => {
      expect(frostedCoverLayout('Tonga', undefined, portraitContext, 'split')).toEqual(
        frostedCoverLayout('Tonga', undefined, portraitContext),
      );
      const config: StartBlockConfig = {
        heroSrc: 'h.jpg',
        title: 'Tonga',
        subtitle: 'The Pacific kingdom no empire ever took',
        coverStyle: 'frosted',
        coverLayout: 'split',
      };
      expect(startBlockToCoverInput(config).coverLayout).toBe('split');
      expect(
        expandCoverBlock(config, portraitContext).some((l) => l.id === 'cover-subtitle-plate'),
      ).toBe(true);
      expect(startBlockToCoverInput({ title: 'Plain' })).not.toHaveProperty('coverLayout');
    });
  });

  it('falls back to the theme background cover without a hero', () => {
    const layers = coverBlock({ title: 'No Hero', coverStyle: 'frosted' }, landscapeContext);
    expect(findShape(layers, 'cover-plate')).toBeUndefined();
    expect(findShape(layers, 'cover-bg')).toBeDefined();
  });

  it('flows from StartBlockConfig through expandCoverBlock', () => {
    const config: StartBlockConfig = { heroSrc: 'h.jpg', title: 'Tonga', coverStyle: 'frosted' };
    expect(startBlockToCoverInput(config).coverStyle).toBe('frosted');
    expect(expandCoverBlock(config, landscapeContext).some((l) => l.id === 'cover-plate')).toBe(
      true,
    );
    expect(startBlockToCoverInput({ title: 'Plain' })).not.toHaveProperty('coverStyle');
  });
});

describe('startBlockToCoverInput', () => {
  it('maps all StartBlockConfig fields to CoverBlockInput', () => {
    const config: StartBlockConfig = {
      heroSrc: 'hero.jpg',
      heroAlt: 'Alt',
      title: 'Title',
      subtitle: 'Sub',
      ambientMotion: 'panLeft',
      heroCredit: 'Credit',
      heroLicense: 'MIT',
    };
    const result = startBlockToCoverInput(config);
    expect(result.heroSrc).toBe('hero.jpg');
    expect(result.heroAlt).toBe('Alt');
    expect(result.title).toBe('Title');
    expect(result.subtitle).toBe('Sub');
    expect(result.ambientMotion).toBe('panLeft');
    expect(result.heroCredit).toBe('Credit');
    expect(result.heroLicense).toBe('MIT');
  });
});

describe('expandCoverBlock', () => {
  it('returns layers from StartBlockConfig', () => {
    const config: StartBlockConfig = {
      heroSrc: 'cover.jpg',
      title: 'Cover Title',
    };
    const layers = expandCoverBlock(config, landscapeContext);
    expect(layers.length).toBeGreaterThanOrEqual(3);
    expect(layers.some((l) => l.id === 'cover-hero')).toBe(true);
    expect(layers.some((l) => l.id === 'cover-title')).toBe(true);
  });

  it('returns theme background layers when no heroSrc', () => {
    const config: StartBlockConfig = { title: 'No Hero' };
    const layers = expandCoverBlock(config, landscapeContext);
    expect(layers.some((l) => l.id === 'cover-bg')).toBe(true);
    expect(layers.some((l) => l.id === 'cover-bg-tint')).toBe(true);
    expect(layers.some((l) => l.id === 'cover-title')).toBe(true);
    expect(layers.some((l) => l.id === 'cover-hero')).toBe(false);
  });

  it('renders the title block appearance', () => {
    const layers = expandCoverBlock(
      { title: 'Title Card', subtitle: 'Supporting line', heroSrc: 'ignored.jpg' },
      landscapeContext,
      'title',
    );
    expect(layers.some((layer) => layer.id === 'title')).toBe(true);
    expect(layers.some((layer) => layer.id === 'subtitle')).toBe(true);
    expect(layers.some((layer) => layer.id === 'cover-hero')).toBe(false);
  });

  it('renders the section-header appearance with the hero image', () => {
    const layers = expandCoverBlock(
      { title: 'Chapter One', heroSrc: 'chapter.jpg', heroAlt: 'Chapter art' },
      landscapeContext,
      'sectionHeader',
    );
    expect(layers.some((layer) => layer.id === 'bg-image')).toBe(true);
    expect(layers.some((layer) => layer.id === 'title')).toBe(true);
  });

  it('renders the image-title appearance and falls back safely without a hero', () => {
    const imageLayers = expandCoverBlock(
      { title: 'Image title', subtitle: 'Subtitle', heroSrc: 'hero.jpg' },
      landscapeContext,
      'imageWithCaption',
    );
    expect(imageLayers.some((layer) => layer.id === 'bg-image')).toBe(true);
    expect(imageLayers.some((layer) => layer.id === 'title')).toBe(true);

    const fallbackLayers = expandCoverBlock(
      { title: 'No image', subtitle: 'Still useful' },
      landscapeContext,
      'imageWithCaption',
    );
    expect(fallbackLayers.some((layer) => layer.id === 'bg')).toBe(true);
    expect(fallbackLayers.some((layer) => layer.id === 'title')).toBe(true);
  });
});
