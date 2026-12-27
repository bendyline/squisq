/**
 * Annotations — words and marks over a block's picture: their validation, where a point of the
 * picture lands on a slide of any shape (the picture fills it, cover), their fades and tracks as
 * frames, the CSS keyframes a player runs them as, the choice of a video source's own annotations
 * by the slide's orientation, and their trip through `expandDocBlocks` and `videoWithCaption`.
 */

import { describe, expect, it } from 'vitest';
import {
  annotationKeyframes,
  annotationSpotOnSlide,
  annotationStateAt,
  annotationsForOrientation,
  placeAnnotations,
} from '../doc/annotations';
import { expandDocBlocks, materializeBlockLayers } from '../doc/index';
import { validateAnnotations, type Annotation } from '../schemas/Annotations';
import type { TemplateBlock } from '../schemas/BlockTemplates';
import type { VideoLayer } from '../schemas/Doc';
import { VIEWPORT_PRESETS } from '../schemas/Viewport';
import { DEFAULT_THEME } from '../schemas/themeLibrary';

const LANDSCAPE = { width: 1920, height: 1080 };
const SQUARE = { width: 1080, height: 1080 };
const PORTRAIT = { width: 1080, height: 1920 };

describe('validateAnnotations', () => {
  it('accepts each kind and names what is wrong by index', () => {
    const good: Annotation[] = [
      { type: 'badge', lead: '3D view', text: 'before the 2024 restoration' },
      { type: 'pin', at: { x: 0.5, y: 0.5 }, text: 'Here until 1999', from: 0.3, until: 3 },
      { type: 'arrow', tail: { x: 0.2, y: 0.6 }, head: { x: 0.7, y: 0.4 } },
      {
        type: 'ring',
        at: {
          track: [
            { t: 0, x: 0.4, y: 0.4 },
            { t: 4, x: 0.6, y: 0.4 },
          ],
        },
        radius: 0.08,
      },
    ];
    expect(validateAnnotations(good)).toEqual([]);
    expect(validateAnnotations(undefined)).toEqual([]);
    expect(
      validateAnnotations([
        { type: 'badge' },
        { type: 'pin', at: { x: 0.5 } },
        { type: 'arrow', tail: { x: 0, y: 0 } },
        { type: 'ring', at: { x: 0, y: 0 }, radius: 0 },
        { type: 'pin', at: { x: 0, y: 0 }, from: 3, until: 2 },
        { type: 'label' },
      ]),
    ).toEqual([
      'annotations[0]: a badge needs lead or text',
      'annotations[1].at must be { x, y } or { track: [{ t, x, y }] }',
      'annotations[2].head must be { x, y }',
      'annotations[3].radius must be a fraction > 0',
      'annotations[4].until must be seconds after from',
      'annotations[5].type must be badge, pin, arrow or ring',
    ]);
  });
});

describe('annotationSpotOnSlide', () => {
  it('measures points on the slide, or on a picture that fills it', () => {
    expect(annotationSpotOnSlide({ x: 0.25, y: 0.5 }, LANDSCAPE)).toEqual({
      x: 480,
      y: 540,
      inside: true,
    });
    // A 16:9 picture on a 16:9 slide: the same.
    expect(annotationSpotOnSlide({ x: 0.25, y: 0.5 }, LANDSCAPE, 16 / 9)).toEqual({
      x: 480,
      y: 540,
      inside: true,
    });
    // On a square slide the picture is 1920 wide, its sides cropped: its middle stays the middle,
    // and a point near its left edge is not on the slide.
    expect(annotationSpotOnSlide({ x: 0.5, y: 0.5 }, SQUARE, 16 / 9)).toEqual({
      x: 540,
      y: 540,
      inside: true,
    });
    const cropped = annotationSpotOnSlide({ x: 0.1, y: 0.5 }, SQUARE, 16 / 9);
    expect(cropped.x).toBeCloseTo(-228);
    expect(cropped.inside).toBe(false);
  });
});

describe('placeAnnotations', () => {
  it('fades a pin in at from and out by until, at the middle of a cover-cropped picture', () => {
    const [pin] = placeAnnotations(
      [{ type: 'pin', at: { x: 0.5, y: 0.5 }, text: 'Here until 1999', from: 0.3, until: 3 }],
      {
        viewport: SQUARE,
        aspect: 16 / 9,
        theme: DEFAULT_THEME,
      },
    );
    expect(pin.type).toBe('pin');
    expect(pin.frames).toEqual([
      { t: 0.3, x: 540, y: 540, opacity: 0 },
      { t: 0.6, x: 540, y: 540, opacity: 1 },
      { t: 2.5, x: 540, y: 540, opacity: 1 },
      { t: 3, x: 540, y: 540, opacity: 0 },
    ]);
    expect(annotationStateAt(pin.frames, 0).opacity).toBe(0);
    expect(annotationStateAt(pin.frames, 0.45).opacity).toBeCloseTo(0.5);
    expect(annotationStateAt(pin.frames, 2).opacity).toBe(1);
    expect(annotationStateAt(pin.frames, 9).opacity).toBe(0);
  });

  it('shows an annotation that is gone before its fade would take', () => {
    const [badge] = placeAnnotations([{ type: 'badge', text: 'Then', until: 0.4 }], {
      viewport: LANDSCAPE,
    });
    expect(annotationStateAt(badge.frames, 0).opacity).toBeCloseTo(0.8);
    expect(annotationStateAt(badge.frames, 0.2).opacity).toBeCloseTo(0.4);
    expect(annotationStateAt(badge.frames, 0.4).opacity).toBe(0);
  });

  it('follows a track, hidden where it says so and where the crop cuts it off', () => {
    const [pin] = placeAnnotations(
      [
        {
          type: 'pin',
          at: {
            track: [
              { t: 0, x: 0.5, y: 0.5 },
              { t: 2, x: 0.7, y: 0.5 },
              { t: 3, x: 0.7, y: 0.5, visible: false },
              { t: 4, x: 0.95, y: 0.5 },
            ],
          },
        },
      ],
      { viewport: SQUARE, aspect: 16 / 9 },
    );
    expect(pin.frames.map((f) => [f.t, f.x, f.opacity])).toEqual([
      [0, 540, 1],
      [2, 924, 1],
      [3, 924, 0],
      // 0.95 of a 1920-wide picture centred on a 1080 slide: off its right edge.
      [4, 1404, 0],
    ]);
    expect(annotationStateAt(pin.frames, 1).x).toBeCloseTo(732);
  });

  it('puts badges in their corner, clear of a Short’s top bar on a tall slide, in the theme’s accent unless given one', () => {
    const [wide] = placeAnnotations([{ type: 'badge', lead: '3D view' }], {
      viewport: LANDSCAPE,
      theme: DEFAULT_THEME,
    });
    expect(wide).toMatchObject({
      corner: 'top-left',
      inset: { x: 72, y: 54 },
      accent: DEFAULT_THEME.colors.highlight,
      scale: 1,
    });
    const [tall] = placeAnnotations(
      [{ type: 'badge', lead: '3D view', corner: 'bottom-right', accent: '#e2b04a' }],
      { viewport: PORTRAIT },
    );
    expect(tall).toMatchObject({
      corner: 'bottom-right',
      inset: { x: 64, y: 144 },
      accent: '#e2b04a',
    });
  });

  it('leaves out what it cannot draw and keeps the rest’s indices', () => {
    const placed = placeAnnotations(
      [
        { type: 'pin', at: { x: 'left' } } as unknown as Annotation,
        { type: 'ring', at: { x: 0.5, y: 0.5 }, radius: 0.1 },
      ],
      { viewport: LANDSCAPE },
    );
    expect(placed.map((a) => [a.type, a.index])).toEqual([['ring', 1]]);
    expect(placed[0]).toMatchObject({ radius: 108 });
  });
});

describe('annotationKeyframes', () => {
  it('runs frames as translate offsets and opacity, held from 0 to the first frame', () => {
    const frames = [
      { t: 1, x: 100, y: 100, opacity: 0 },
      { t: 2, x: 150, y: 120, opacity: 1 },
      { t: 4, x: 200, y: 100, opacity: 1 },
    ];
    const keyframes = annotationKeyframes(frames)!;
    expect(keyframes.duration).toBe(4);
    expect(keyframes.css).toBe(
      `@keyframes ${keyframes.name}{0%{transform:translate(0px,0px);opacity:0}25%{transform:translate(0px,0px);opacity:0}` +
        '50%{transform:translate(50px,20px);opacity:1}100%{transform:translate(100px,0px);opacity:1}}',
    );
    expect(annotationKeyframes(frames)!.name).toBe(keyframes.name);
  });

  it('is nothing for an annotation that never moves or fades', () => {
    expect(annotationKeyframes([{ t: 0, x: 0, y: 0, opacity: 1 }])).toBeNull();
    expect(
      annotationKeyframes([
        { t: 0, x: 5, y: 5, opacity: 1 },
        { t: 3, x: 5, y: 5, opacity: 1 },
      ]),
    ).toBeNull();
  });
});

describe('annotations on blocks', () => {
  const pin: Annotation = {
    type: 'pin',
    at: { x: 0.5, y: 0.5 },
    text: 'Here until 1999',
    until: 3,
  };
  const tallPin: Annotation = {
    type: 'pin',
    at: { x: 0.5, y: 0.6 },
    text: 'Here until 1999',
    until: 3,
  };
  const video = {
    id: 'route',
    template: 'videoWithCaption',
    duration: 12,
    audioSegment: 0,
    videoSrc: 'route-wide.mp4',
    videoAlt: 'Where it stood, and where it stands',
    videoDuration: 13,
    annotations: [pin],
    annotationAspect: 16 / 9,
    sources: {
      portrait: {
        videoSrc: 'route-tall.mp4',
        posterSrc: 'route-tall.jpg',
        videoDuration: 13,
        aspect: 9 / 16,
        annotations: [tallPin],
      },
    },
  } as unknown as TemplateBlock;

  it('takes a source’s own annotations for its orientation, else the block’s', () => {
    expect(annotationsForOrientation(video, 'portrait')).toEqual({
      annotations: [tallPin],
      aspect: 9 / 16,
    });
    expect(annotationsForOrientation(video, 'landscape')).toEqual({
      annotations: [pin],
      aspect: 16 / 9,
    });
    expect(annotationsForOrientation({ id: 'x' }, 'landscape')).toBeUndefined();
  });

  it('carries them onto the expanded block, chosen for the slide', () => {
    const [wide] = expandDocBlocks([video], { viewport: VIEWPORT_PRESETS.landscape });
    expect(wide.annotations).toEqual([pin]);
    expect(wide.annotationAspect).toBeCloseTo(16 / 9);
    const [tall] = expandDocBlocks([video], { viewport: VIEWPORT_PRESETS.portrait });
    expect(tall.annotations).toEqual([tallPin]);
    expect(tall.annotationAspect).toBeCloseTo(9 / 16);
  });

  it('plays the clip made for the slide’s shape, knowing its length', () => {
    const clip = (viewport: (typeof VIEWPORT_PRESETS)[keyof typeof VIEWPORT_PRESETS]) =>
      materializeBlockLayers(video, { viewport, persistentLayers: false }).layers.find(
        (l): l is VideoLayer => l.type === 'video',
      )!.content;
    expect(clip(VIEWPORT_PRESETS.landscape)).toMatchObject({
      src: 'route-wide.mp4',
      sourceDuration: 13,
    });
    expect(clip(VIEWPORT_PRESETS.portrait)).toMatchObject({
      src: 'route-tall.mp4',
      posterSrc: 'route-tall.jpg',
      sourceDuration: 13,
    });
  });
});
