import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { ImageLayer } from '../layers/ImageLayer';
import { paintsForeignObjectLayersUnscaled } from '../utils/foreignObjectPaint';
import type { ImageLayer as ImageLayerType } from '@bendyline/squisq/schemas';
import { tallCropTop } from '@bendyline/squisq/doc';
import { DEFAULT_INTERACTIVE_RESOURCE_POLICY } from '@bendyline/squisq/markdown';
import {
  collectCoverImageSources,
  knownImageAspect,
  measureDocImageAspects,
  rememberImageAspect,
} from '../utils/imageAspects';

const viewport = { width: 1920, height: 1080 };

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  iosAppWebView:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 QuallaApp',
  iosChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/137.0.7151.79 Mobile/15E148 Safari/604.1',
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
  desktopChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
  androidWebView:
    'Mozilla/5.0 (Linux; Android 15; SM-S947U Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/137.0.7151.89 Mobile Safari/537.36 QuallaApp',
  electron:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Qualla/1.0.0 Chrome/138.0.7204.35 Electron/37.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:139.0) Gecko/20100101 Firefox/139.0',
  jsdom: 'Mozilla/5.0 (darwin) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.1.0',
};

function kenBurnsLayer(): ImageLayerType {
  return {
    id: 'hero',
    type: 'image',
    position: { x: 0, y: 0, width: '100%', height: '100%' },
    content: { src: 'hero.jpg', alt: 'Tacoma Dome', fit: 'cover' },
    animation: { type: 'slowZoom', direction: 'in', duration: 8 },
  };
}

function renderLayer(layer: ImageLayerType) {
  const { container } = render(
    <svg viewBox="0 0 1920 1080">
      <ImageLayer layer={layer} basePath="/media" viewport={viewport} blockTime={2} />
    </svg>,
  );
  return container;
}

describe('paintsForeignObjectLayersUnscaled', () => {
  it('is true for WebKit: Safari, every iOS browser and WKWebView apps', () => {
    for (const ua of [UA.iphoneSafari, UA.iosAppWebView, UA.iosChrome, UA.macSafari]) {
      expect(paintsForeignObjectLayersUnscaled(ua), ua).toBe(true);
    }
  });

  it('is false for Chromium builds, Firefox and jsdom', () => {
    for (const ua of [UA.desktopChrome, UA.androidWebView, UA.electron, UA.firefox, UA.jsdom]) {
      expect(paintsForeignObjectLayersUnscaled(ua), ua).toBe(false);
    }
  });
});

describe('ImageLayer Ken Burns', () => {
  afterEach(() => vi.restoreAllMocks());

  it('animates an <img> inside a foreignObject by default', () => {
    const container = renderLayer(kenBurnsLayer());
    const img = container.querySelector('foreignObject img');
    expect(img?.getAttribute('class')).toBe('anim-slowZoom-in');
    expect(container.querySelector('[data-image-framing="svg-ken-burns"]')).toBeNull();
  });

  it('animates an SVG <image> on WebKit, clipped to the layer box', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(UA.iphoneSafari);
    const container = renderLayer(kenBurnsLayer());
    expect(container.querySelector('foreignObject')).toBeNull();

    const clip = container.querySelector('[data-image-framing="svg-ken-burns"] > svg')!;
    expect(clip.getAttribute('width')).toBe('1920');
    expect(clip.getAttribute('height')).toBe('1080');
    expect((clip as SVGElement).style.overflow).toBe('hidden');

    const image = clip.querySelector('image')!;
    expect(image.getAttribute('href')).toBe('/media/hero.jpg');
    expect(image.getAttribute('preserveAspectRatio')).toBe('xMidYMid slice');
    expect(image.getAttribute('class')).toBe('anim-slowZoom-in');
    expect(image.getAttribute('aria-label')).toBe('Tacoma Dome');
    // Scale about the image's own centre, as the <img> did.
    expect(image.style.transformBox).toBe('fill-box');
    expect(image.style.transformOrigin).toBe('center center');
  });

  it('keeps still cover images in the foreignObject on WebKit', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(UA.iphoneSafari);
    const container = renderLayer({ ...kenBurnsLayer(), animation: undefined });
    expect(container.querySelector('foreignObject img')).not.toBeNull();
  });
});

describe('ImageLayer graded cover on WebKit', () => {
  afterEach(() => vi.restoreAllMocks());

  // WebKit draws a filtered <img> in a foreignObject at full canvas size over
  // the slide, and ignores CSS filter functions on SVG elements.
  const graded = (): ImageLayerType => ({
    id: 'photo',
    type: 'image',
    position: { x: 0, y: 0, width: '35%', height: '100%' },
    content: {
      src: 'photo.jpg',
      alt: 'Harbor',
      fit: 'cover',
      treatment: { type: 'cool', strength: 0.6 },
      blur: 4,
    },
  });

  it('keeps the CSS filter and over-scan on the <img> elsewhere', () => {
    const container = renderLayer(graded());
    const img = container.querySelector<HTMLImageElement>('foreignObject img')!;
    expect(img.style.filter).toContain('saturate');
    expect(img.style.transform).toBe('scale(1.06)');
    expect(container.querySelector('filter')).toBeNull();
  });

  it('grades the <img> with an SVG filter on its group on WebKit', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(UA.iphoneSafari);
    const container = renderLayer(graded());
    const img = container.querySelector<HTMLImageElement>('foreignObject img')!;
    // No CSS filter or transform: either would composite the <img>.
    expect(img.style.filter).toBe('');
    expect(img.style.transform).toBe('');
    // object-fit still crops it, whatever its format.
    expect(img.style.objectFit).toBe('cover');
    // The blur's over-scan is a larger box, centered by negative margins.
    expect(parseFloat(img.style.width)).toBeCloseTo(672 * 1.06, 3);
    expect(parseFloat(img.style.marginTop)).toBeCloseTo((-1080 * 0.06) / 2, 3);

    const group = img.closest('foreignObject')!.parentElement!;
    const filter = container.querySelector('filter')!;
    expect(group.getAttribute('filter')).toBe(`url(#${filter.id})`);
    expect(filter.getAttribute('color-interpolation-filters')).toBe('sRGB');
    expect(filter.querySelector('feGaussianBlur')?.getAttribute('stdDeviation')).toBe('4');
    expect(filter.querySelector('feColorMatrix[type="hueRotate"]')).not.toBeNull();
  });

  it('adds no filter for an ungraded cover photo on WebKit', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(UA.iphoneSafari);
    const layer = graded();
    layer.content.treatment = undefined;
    layer.content.blur = undefined;
    const container = renderLayer(layer);
    expect(container.querySelector('foreignObject img')).not.toBeNull();
    expect(container.querySelector('filter')).toBeNull();
  });
});

/**
 * A cover crop about the centre cut the heads off standing portraits in 16:9
 * slides (Buffalo Bill's cabinet cards). A measured photo is now framed from
 * its shape: shown whole over a blurred copy when a crop would lose most of
 * it, cropped high when moderately tall, about its subject when told.
 */
describe("ImageLayer framing from the photo's shape", () => {
  afterEach(() => vi.restoreAllMocks());

  const photo = (src: string, extra: Partial<ImageLayerType> = {}): ImageLayerType => ({
    id: 'photo',
    type: 'image',
    position: { x: 0, y: 0, width: '100%', height: '100%' },
    content: { src, alt: 'Cody', fit: 'cover' },
    ...extra,
  });

  it('crops about the centre while the shape is unknown', () => {
    const container = renderLayer(photo('unmeasured.jpg'));
    const img = container.querySelector<HTMLImageElement>('foreignObject img')!;
    expect(img.style.objectPosition).toBe('center');
    expect(container.querySelector('[data-image-framing="whole"]')).toBeNull();
  });

  it('frames a photo whose query names an SVG', () => {
    const src = 'standing-query.jpg?name=logo.svg';
    rememberImageAspect(`/media/${src}`, 1000, 1500);
    expect(renderLayer(photo(src)).querySelector('[data-image-framing="whole"]')).not.toBeNull();
    rememberImageAspect('/media/drawing.svg?v=2', 1000, 1500);
    const drawing = renderLayer(photo('drawing.svg?v=2'));
    expect(drawing.querySelector('[data-image-framing="whole"]')).toBeNull();
  });

  it('shows a standing portrait whole over a blurred, darkened copy of itself', () => {
    rememberImageAspect('/media/standing.jpg', 1000, 1500);
    const container = renderLayer(
      photo('standing.jpg', { animation: { type: 'slowZoom', direction: 'in', duration: 8 } }),
    );
    const group = container.querySelector('[data-image-framing="whole"]')!;
    expect(group).not.toBeNull();
    const [backdrop, picture] = Array.from(group.querySelectorAll('foreignObject'));
    expect(backdrop.getAttribute('width')).toBe('1920');
    const backdropImg = backdrop.querySelector<HTMLImageElement>('img')!;
    expect(backdropImg.style.filter).toMatch(/blur\(48px\).*brightness\(0\.5\)/);
    expect(backdropImg.getAttribute('aria-hidden')).toBe('true');
    // As tall as the frame, centred: 720 px wide at x 600.
    expect(Number(picture.getAttribute('x'))).toBeCloseTo(600);
    expect(Number(picture.getAttribute('width'))).toBeCloseTo(720);
    expect(picture.getAttribute('height')).toBe('1080');
    const img = picture.querySelector<HTMLImageElement>('img')!;
    expect(img.getAttribute('alt')).toBe('Cody');
    // Ken Burns moves the photo inside its own rectangle.
    expect(img.getAttribute('class')).toBe('anim-slowZoom-in');
  });

  it('draws the whole picture as SVG images on WebKit', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(UA.iphoneSafari);
    rememberImageAspect('/media/standing-webkit.jpg', 1000, 1500);
    const container = renderLayer(photo('standing-webkit.jpg'));
    const group = container.querySelector('[data-image-framing="whole"]')!;
    expect(group.querySelector('foreignObject')).toBeNull();
    const clips = group.querySelectorAll(':scope > svg');
    expect(clips).toHaveLength(2);
    expect(clips[1].getAttribute('width')).toBe('720');
    expect(container.querySelector('filter feGaussianBlur')).not.toBeNull();
  });

  it('keeps a tall photo in a grid tile cropped, toward its top', () => {
    rememberImageAspect('/media/tile.jpg', 1000, 1500);
    const container = renderLayer(
      photo('tile.jpg', { position: { x: 0, y: 0, width: '50%', height: '50%' } }),
    );
    expect(container.querySelector('[data-image-framing="whole"]')).toBeNull();
    const img = container.querySelector<HTMLImageElement>('foreignObject img')!;
    expect(img.style.objectPosition).toBe('50% 30%');
  });

  it('crops a 4:3 photo a little high, and zooms about the point it keeps', () => {
    rememberImageAspect('/media/four-three.jpg', 1600, 1200);
    const container = renderLayer(
      photo('four-three.jpg', { animation: { type: 'slowZoom', direction: 'in', duration: 8 } }),
    );
    const img = container.querySelector<HTMLImageElement>('foreignObject img')!;
    const top = Math.round(tallCropTop(0.75) * 1000) / 10;
    expect(img.style.objectPosition).toBe(`50% ${top}%`);
    expect(img.style.transformOrigin).toBe(`50% ${top}%`);
  });

  it('crops about a given focus without measuring the photo', () => {
    const container = renderLayer({
      ...photo('focused.jpg'),
      content: { src: 'focused.jpg', alt: 'Cody', fit: 'cover', focus: { x: 0.4, y: 0.2 } },
    });
    const img = container.querySelector<HTMLImageElement>('foreignObject img')!;
    expect(img.style.objectPosition).toBe('40% 20%');
  });

  it('places a cropped photo exactly on WebKit when its shape is known', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(UA.iphoneSafari);
    rememberImageAspect('/media/four-three-webkit.jpg', 1600, 1200);
    const container = renderLayer(
      photo('four-three-webkit.jpg', {
        animation: { type: 'slowZoom', direction: 'in', duration: 8 },
      }),
    );
    const image = container.querySelector('[data-image-framing="svg-ken-burns"] image')!;
    expect(image.getAttribute('preserveAspectRatio')).toBe('none');
    expect(Number(image.getAttribute('width'))).toBeCloseTo(1920);
    expect(Number(image.getAttribute('height'))).toBeCloseTo(1440);
    expect(Number(image.getAttribute('y'))).toBeCloseTo(-360 * tallCropTop(0.75));
  });

  it('leaves blurred atmosphere layers alone', () => {
    rememberImageAspect('/media/fog.jpg', 1000, 1500);
    const container = renderLayer({
      ...photo('fog.jpg'),
      content: { src: 'fog.jpg', alt: '', fit: 'cover', blur: 12 },
    });
    expect(container.querySelector('[data-image-framing="whole"]')).toBeNull();
    expect(
      container.querySelector<HTMLImageElement>('foreignObject img')!.style.objectPosition,
    ).toBe('center');
  });
});

describe('measureDocImageAspects', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('measures every cover photo the blocks show, resolved through the provider', async () => {
    class LoadingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 0;
      naturalHeight = 0;
      set src(url: string) {
        this.naturalWidth = url.includes('tall') ? 600 : 1600;
        this.naturalHeight = 900;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', LoadingImage);
    const blocks = [
      {
        id: 'a',
        startTime: 0,
        duration: 5,
        audioSegment: 0,
        layers: [
          photo('tall-cabinet-card.jpg'),
          {
            ...photo('wide-plains.jpg'),
            content: { src: 'wide-plains.jpg', alt: '', fit: 'contain' },
          },
        ],
      },
    ];
    expect(collectCoverImageSources(blocks as never)).toEqual(['tall-cabinet-card.jpg']);
    const provider = {
      resolveUrl: async (src: string) => `data:image/jpeg;base64,${src}`,
    } as never;
    await measureDocImageAspects(
      blocks as never,
      provider,
      '/',
      DEFAULT_INTERACTIVE_RESOURCE_POLICY,
    );
    expect(knownImageAspect('data:image/jpeg;base64,tall-cabinet-card.jpg')).toBeCloseTo(600 / 900);
  });

  it('measures a photo whose query names an SVG, and no SVG', async () => {
    class LoadingImage {
      onload: (() => void) | null = null;
      naturalWidth = 600;
      naturalHeight = 900;
      set src(_url: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', LoadingImage);
    const provider = { resolveUrl: async (path: string) => `data:image/jpeg;base64,${path}` };
    const layers = [photo('crest.jpg?name=logo.svg'), photo('crest.svg?v=3')];
    await measureDocImageAspects(
      [{ id: 'a', startTime: 0, duration: 5, audioSegment: 0, layers }] as never,
      provider as never,
      '/',
      DEFAULT_INTERACTIVE_RESOURCE_POLICY,
    );
    expect(knownImageAspect('data:image/jpeg;base64,crest.jpg?name=logo.svg')).toBeCloseTo(2 / 3);
    expect(knownImageAspect('data:image/jpeg;base64,crest.svg?v=3')).toBeUndefined();
  });

  function photo(src: string): ImageLayerType {
    return {
      id: src,
      type: 'image',
      position: { x: 0, y: 0, width: '100%', height: '100%' },
      content: { src, alt: '', fit: 'cover' },
    };
  }
});
