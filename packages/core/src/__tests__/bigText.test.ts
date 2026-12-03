import { describe, it, expect } from 'vitest';
import {
  BIG_TEXT_PLACEMENTS,
  bigText,
  fitBigTextSize,
  frostedBigTextLayout,
} from '../doc/templates/bigText';
import { expandCoverBlock } from '../doc/templates/coverBlock';
import { createTemplateContext, DEFAULT_THEME, VIEWPORT_PRESETS } from '../doc/templates/index';
import { THEMES } from '../schemas/themeLibrary';
import { resolveCoverSlideSettings } from '../doc/coverSlideSettings';
import type { StartBlockConfig } from '../schemas/Doc';
import type { BigTextInput } from '../schemas/BlockTemplates';
import type { ImageLayer, TextLayer, ShapeLayer, VideoLayer } from '../schemas/Doc';

const context = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
const landscape = VIEWPORT_PRESETS.landscape;

const base = { id: 'b', duration: 5, audioSegment: 0 };

function layersOf(input: Partial<BigTextInput>) {
  return bigText({ ...base, template: 'bigText', title: 'Launch Day', ...input }, context);
}

describe('bigText template', () => {
  it('renders the title in gigantic uppercase type', () => {
    const layers = layersOf({});
    const title = layers.find((l) => l.id === 'bigtext-title') as TextLayer;
    expect(title).toBeDefined();
    expect(title.content.text).toBe('LAUNCH DAY');
    expect(title.content.style.fontWeight).toBe('bold');
    // Frame-filling: far beyond the 84–120px bases used by the
    // sectionHeader and cover titles.
    expect(title.content.style.fontSize).toBeGreaterThan(300);
  });

  it('opts the title into the renderer fit guard with a padded box', () => {
    const layers = layersOf({});
    const title = layers.find((l) => l.id === 'bigtext-title') as TextLayer;
    // The template size is an estimate; the renderer measures real glyphs
    // and scales down within this box so wide faces never spill the frame.
    expect(title.content.style.shrinkToFit).toBe(true);
    expect(title.position.width).toBe('92%');
    expect(title.position.height).toBe('86%');
    expect(title.position.anchor).toBe('center');
  });

  it('renders nothing but the title over its background layers', () => {
    const layers = layersOf({});
    const ids = layers.map((l) => l.id);
    expect(ids).toEqual(['bigtext-bg', 'bigtext-tint', 'bigtext-title']);
  });

  it('without an image renders a theme surface with a primary bloom', () => {
    const layers = layersOf({});
    const bg = layers.find((l) => l.id === 'bigtext-bg') as ShapeLayer;
    const tint = layers.find((l) => l.id === 'bigtext-tint') as ShapeLayer;
    expect(bg.content.fill).toBe(DEFAULT_THEME.colors.background);
    expect(tint.content.fill).toContain('radial-gradient');
    expect(layers.find((l) => l.id === 'bigtext-image')).toBeUndefined();
    const title = layers.find((l) => l.id === 'bigtext-title') as TextLayer;
    expect(title.content.style.shadow).toBe(false);
  });

  it('with an image renders a full-bleed photo with a contrast bloom behind the text', () => {
    const layers = layersOf({ imageSrc: 'hero.jpg', imageAlt: 'Hero' });
    const image = layers.find((l) => l.id === 'bigtext-image') as ImageLayer;
    expect(image.content.src).toBe('hero.jpg');
    expect(image.content.fit).toBe('cover');
    const bloom = layers.find((l) => l.id === 'bigtext-bloom') as ShapeLayer;
    // The bloom is tinted from the theme background so theme text stays
    // readable by construction over an arbitrary photo.
    expect(bloom.content.fill).toContain('radial-gradient');
    const title = layers.find((l) => l.id === 'bigtext-title') as TextLayer;
    expect(title.content.style.shadow).toBe(true);
  });
});

describe('fitBigTextSize', () => {
  it('gives a single short word close to the full frame width', () => {
    const size = fitBigTextSize('WELCOME', landscape);
    // 7 chars at ~0.62em each across ~92% of 1920px.
    expect(size).toBeGreaterThan(350);
    // Still bounded by the padded frame.
    expect(size * 0.62 * 7).toBeLessThanOrEqual(landscape.width * 0.92 + 1);
  });

  it('keeps the wrapped block within the padded frame height', () => {
    const title = 'WELCOME TO MIKEAMM-BUILDS';
    const size = fitBigTextSize(title, landscape);
    // The longest word (14 chars) must fit the padded width on one line.
    expect(size * 0.62 * 14).toBeLessThanOrEqual(landscape.width * 0.92 + 1);
    expect(size).toBeGreaterThan(150);
  });

  it('scales with the viewport rather than a fixed base', () => {
    const wide = fitBigTextSize('HELLO', landscape);
    const tall = fitBigTextSize('HELLO', VIEWPORT_PRESETS.portrait);
    expect(wide).not.toBe(tall);
  });

  it('floors absurdly long titles at the readability minimum', () => {
    const size = fitBigTextSize(
      'AN IMPOSSIBLY LONG TITLE THAT KEEPS GOING AND GOING AND GOING AND GOING AND GOING AND GOING',
      landscape,
    );
    expect(size).toBeGreaterThanOrEqual(48);
  });
});

describe('bigText cover appearances', () => {
  const config: StartBlockConfig = {
    title: 'Launch Day',
    subtitle: 'Episode 12',
    heroSrc: 'hero.jpg',
    heroAlt: 'Hero',
    ambientMotion: 'zoomIn',
  };

  it("expands the 'bigText' appearance without the hero image or subtitle", () => {
    const layers = expandCoverBlock(config, context, 'bigText');
    expect(layers.find((l) => l.id === 'bigtext-image')).toBeUndefined();
    // The document subtitle deliberately does not appear on this layout.
    expect(layers.filter((l) => l.type === 'text')).toHaveLength(1);
    const title = layers.find((l) => l.id === 'bigtext-title') as TextLayer;
    expect(title.content.text).toBe('LAUNCH DAY');
  });

  it("expands the 'bigTextImage' appearance with the hero image", () => {
    const layers = expandCoverBlock(config, context, 'bigTextImage');
    const image = layers.find((l) => l.id === 'bigtext-image') as ImageLayer;
    expect(image.content.src).toBe('hero.jpg');
    expect(layers.find((l) => l.id === 'bigtext-bloom')).toBeDefined();
    expect(layers.filter((l) => l.type === 'text')).toHaveLength(1);
  });

  it("degrades 'bigTextImage' to the text-only card when no hero exists", () => {
    const layers = expandCoverBlock({ title: 'Launch Day' }, context, 'bigTextImage');
    expect(layers.find((l) => l.id === 'bigtext-image')).toBeUndefined();
    expect(layers.find((l) => l.id === 'bigtext-title')).toBeDefined();
  });

  it('resolves big-text frontmatter spellings to the new appearances', () => {
    expect(resolveCoverSlideSettings({ 'squisq-cover-template': 'big-text' }).template).toBe(
      'bigText',
    );
    expect(resolveCoverSlideSettings({ 'squisq-cover-template': 'LARGE TEXT' }).template).toBe(
      'bigText',
    );
    expect(resolveCoverSlideSettings({ 'squisq-cover-template': 'big-text-image' }).template).toBe(
      'bigTextImage',
    );
    expect(resolveCoverSlideSettings({ 'squisq-cover-template': 'largeTextImage' }).template).toBe(
      'bigTextImage',
    );
  });
});

// A vertical video burns captions into its lower band; a centred two-line
// title ran into a three-row caption.
describe('bigText placement', () => {
  const portrait = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.portrait);

  it('fits the title into the upper half, with the bloom behind it', () => {
    const layers = bigText(
      {
        ...base,
        template: 'bigText',
        title: 'Falkland Islands',
        imageSrc: 'p.jpg',
        placement: 'upper',
      },
      portrait,
    );
    const title = layers.find((l) => l.id === 'bigtext-title') as TextLayer;
    expect(title.position.y).toBe('30%');
    expect(title.position.height).toBe('44%');
    const bottom = 30 + 44 / 2;
    expect(bottom).toBeLessThanOrEqual(52);
    const bloom = layers.find((l) => l.id === 'bigtext-bloom') as ShapeLayer;
    expect(String(bloom.content.fill)).toContain('ellipse at 50% 30%');
  });

  it('keeps the default centred, and sizes the title to its band', () => {
    const centred = bigText(
      { ...base, template: 'bigText', title: 'Falkland Islands' },
      portrait,
    ).find((l) => l.id === 'bigtext-title') as TextLayer;
    expect(centred.position.y).toBe('50%');
    const upper = bigText(
      { ...base, template: 'bigText', title: 'Falkland Islands', placement: 'upper' },
      portrait,
    ).find((l) => l.id === 'bigtext-title') as TextLayer;
    expect(upper.content.style.fontSize).toBeLessThanOrEqual(centred.content.style.fontSize);
    expect(fitBigTextSize('FALKLAND ISLANDS', VIEWPORT_PRESETS.portrait, 0.44)).toBeLessThanOrEqual(
      fitBigTextSize('FALKLAND ISLANDS', VIEWPORT_PRESETS.portrait),
    );
  });
});

// The frosted cover's glass on a title card: the photo stays clear, the title
// sits on a plate that hugs it.
describe('bigText frosted backdrop', () => {
  const portrait = createTemplateContext(THEMES['warm-earth'], 0, 1, VIEWPORT_PRESETS.portrait);
  const card = (title: string, input: Partial<BigTextInput> = {}) =>
    bigText(
      {
        ...base,
        template: 'bigText',
        title,
        imageSrc: 'p.jpg',
        placement: 'upper',
        backdrop: 'frosted',
        ...input,
      },
      portrait,
    );

  it('swaps the bloom for a frosted plate under the title', () => {
    const layers = card('Licancabur');
    expect(layers.map((l) => l.id)).toEqual(['bigtext-image', 'bigtext-plate', 'bigtext-title']);
    const plate = layers.find((l) => l.id === 'bigtext-plate') as ShapeLayer;
    expect(plate.content.backdropBlur).toBeGreaterThan(0);
    expect(String(plate.content.fill)).not.toContain('gradient');
    // A fading ancestor isolates backdrop-filter: the glass would show unblurred.
    expect(plate.animation).toBeUndefined();
    const title = layers.find((l) => l.id === 'bigtext-title') as TextLayer;
    expect(title.content.text).toBe('LICANCABUR');
    expect(title.content.style.verticalAlign).toBe('middle');
    expect(title.content.style.baselineShift).toBeGreaterThan(0);
    expect(title.content.style.shadow).toBe(true);
  });

  it('wears the same glass as the frosted cover', () => {
    const plate = card('Licancabur').find((l) => l.id === 'bigtext-plate') as ShapeLayer;
    const cover = expandCoverBlock(
      { title: 'Licancabur', heroSrc: 'p.jpg', coverStyle: 'frosted' },
      portrait,
    ).find((l) => l.id === 'cover-plate') as ShapeLayer;
    expect(plate.content.fill).toBe(cover.content.fill);
    expect(plate.content.backdropBlur).toBe(cover.content.backdropBlur);
    expect(plate.content.backdropContrast).toBe(cover.content.backdropContrast);
  });

  it('centres the plate on its band, inside the frame', () => {
    const { width, height } = VIEWPORT_PRESETS.portrait;
    for (const name of ['TONGA', 'EASTER ISLAND', 'HUMBERSTONE AND SANTA LAURA SALTPETER WORKS']) {
      const layout = frostedBigTextLayout(name, VIEWPORT_PRESETS.portrait, {
        y: 0.3,
        height: 0.44,
      });
      const { plate } = layout;
      expect(plate.y + plate.height / 2).toBeCloseTo(height * 0.3, 0);
      expect(plate.x + plate.width / 2).toBeCloseTo(width / 2, 0);
      expect(plate.width).toBeLessThanOrEqual(width * 0.9 + 1);
      expect(plate.height).toBeLessThanOrEqual(width * 0.45 + 1);
      expect(layout.title.cy).toBeCloseTo(plate.y + plate.height / 2, 0);
    }
  });

  it('prefers one line to a stack when a short name fits', () => {
    const layout = frostedBigTextLayout('LA PAZ', VIEWPORT_PRESETS.portrait, {
      y: 0.3,
      height: 0.44,
    });
    expect(layout.lines).toEqual(['LA PAZ']);
    expect(layout.fontSize).toBeGreaterThan(150);
  });

  it('keeps the bloom without an image', () => {
    const layers = card('Licancabur', { imageSrc: undefined });
    expect(layers.find((l) => l.id === 'bigtext-plate')).toBeUndefined();
    expect(layers.map((l) => l.id)).toEqual(['bigtext-bg', 'bigtext-tint', 'bigtext-title']);
  });
});

// A feed video's first frame: the name as a label near the top edge, clear of
// the picture's subject and of the strip short-form players draw over.
describe('bigText top label', () => {
  const portrait = createTemplateContext(THEMES['warm-earth'], 0, 1, VIEWPORT_PRESETS.portrait);
  const { width, height } = VIEWPORT_PRESETS.portrait;
  const label = (title: string, input: Partial<BigTextInput> = {}) =>
    bigText(
      {
        ...base,
        template: 'bigText',
        title,
        imageSrc: 'p.jpg',
        placement: 'top',
        backdrop: 'frosted',
        ...input,
      },
      portrait,
    );

  it('is a placement hosts can ask about', () => {
    expect(BIG_TEXT_PLACEMENTS).toEqual(['center', 'upper', 'lower', 'top']);
  });

  it('keeps the plate inside the band between the player strip and the subject', () => {
    for (const name of [
      'Tonga',
      'Mount St. Helens',
      'Humberstone and Santa Laura Saltpeter Works',
    ]) {
      const plate = label(name).find((l) => l.id === 'bigtext-plate') as ShapeLayer;
      const top = (parseFloat(String(plate.position.y)) / 100) * height;
      const bottom = top + (parseFloat(String(plate.position.height)) / 100) * height;
      expect(top).toBeGreaterThanOrEqual(height * 0.09 - 1);
      expect(bottom).toBeLessThanOrEqual(height * 0.21 + 1);
      expect((parseFloat(String(plate.position.width)) / 100) * width).toBeLessThanOrEqual(
        width * 0.9 + 1,
      );
    }
  });

  it('is far smaller than the upper-half card', () => {
    const size = (placement: BigTextInput['placement']) =>
      (label('Pearl Harbor', { placement }).find((l) => l.id === 'bigtext-title') as TextLayer)
        .content.style.fontSize;
    expect(size('top')).toBeLessThan(size('upper') * 0.75);
    expect(size('top')).toBeGreaterThanOrEqual(48);
  });
});

// A moving picture behind the title, for a feed video's first second.
describe('bigText video backdrop', () => {
  const portrait = createTemplateContext(THEMES['warm-earth'], 0, 1, VIEWPORT_PRESETS.portrait);
  const card = (input: Partial<BigTextInput> = {}) =>
    bigText(
      {
        ...base,
        template: 'bigText',
        title: 'Niagara Falls',
        imageSrc: 'poster.jpg',
        videoSrc: 'falls.mp4',
        clipStart: 12,
        placement: 'top',
        backdrop: 'frosted',
        ...input,
      },
      portrait,
    );

  it('plays the clip where the image would be, under the frosted plate', () => {
    const layers = card();
    expect(layers.map((l) => l.id)).toEqual(['bigtext-video', 'bigtext-plate', 'bigtext-title']);
    const video = layers[0] as VideoLayer;
    expect(video.content.src).toBe('falls.mp4');
    expect(video.content.fit).toBe('cover');
    expect(video.content.clipStart).toBe(12);
    // The block runs 5 s, so the clip does.
    expect(video.content.clipEnd).toBe(17);
    expect(video.content.posterSrc).toBe('poster.jpg');
  });

  it('carries the credit of the clip and an explicit end', () => {
    const video = card({
      clipEnd: 15,
      videoCredit: 'USGS',
      videoLicense: 'Public domain',
    })[0] as VideoLayer;
    expect(video.content.clipEnd).toBe(15);
    expect(video.content.credit).toBe('USGS');
    expect(video.content.license).toBe('Public domain');
  });

  it('shades the clip with the bloom when no frosted plate is asked for', () => {
    expect(card({ backdrop: undefined }).map((l) => l.id)).toEqual([
      'bigtext-video',
      'bigtext-bloom',
      'bigtext-title',
    ]);
  });

  it('falls back to the image for a hosted-video page', () => {
    const layers = card({ videoSrc: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    expect(layers.map((l) => l.id)).toEqual(['bigtext-image', 'bigtext-plate', 'bigtext-title']);
  });
});
