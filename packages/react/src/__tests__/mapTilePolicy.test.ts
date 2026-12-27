import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_INTERACTIVE_RESOURCE_POLICY,
  LOCAL_ONLY_RESOURCE_POLICY,
  ResourcePolicyError,
} from '@bendyline/squisq/markdown';
import { composeMapImage, getTilesForViewport, TILE_PROVIDERS } from '../utils/mapTileUtils';

/**
 * Composing a map necessarily contacts a third party: a tile request discloses the viewer's IP and the coordinates
 * being viewed to the provider. It was reaching the network via
 * `new Image(); img.src = url` with no policy consulted at all, so a host
 * rendering under LOCAL_ONLY — and a reader opening an exported HTML file
 * containing a map block — leaked to OpenStreetMap/Esri/Stadia regardless.
 *
 * The gate must fail LOUDLY. The per-tile fetch is wrapped in a catch that
 * swallows load errors, so a blocked provider would otherwise compose a
 * plausible-looking blank map (with attribution drawn on it) and hide the fact
 * that the policy stopped it.
 */

const BASE = {
  center: { lat: 51.5, lng: -0.12 },
  zoom: 12,
  width: 256,
  height: 256,
} as const;

/** Count every image the compose attempts, whatever the tile host. */
function spyOnImageConstruction(): { count: () => number; restore: () => void } {
  const RealImage = globalThis.Image;
  let constructed = 0;
  class CountingImage {
    crossOrigin = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      // Never resolves — a leak would hang rather than pass silently.
    }
    constructor() {
      constructed++;
    }
  }
  globalThis.Image = CountingImage as unknown as typeof globalThis.Image;
  return {
    count: () => constructed,
    restore: () => {
      globalThis.Image = RealImage;
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe('getTilesForViewport', () => {
  it.each([
    ['Tokyo', 35.6762, 139.6503, 12],
    ['Seattle', 47.61, -122.33, 9],
    ['a point on a tile corner', 0, 0, 5],
    ['Fiji, at the 180th meridian', -17.8, 178, 6],
    ['western Alaska', 63, -172, 4],
  ])('covers the whole view around %s with tiles that exist', (_place, lat, lng, zoom) => {
    for (const [width, height] of [
      [1920, 1080],
      [1280, 720],
      [1080, 1080],
      [751, 508],
      [100, 100],
    ] as const) {
      const tiles = getTilesForViewport(lat, lng, zoom, width, height);
      const left = Math.min(...tiles.map((tile) => tile.screenX));
      const top = Math.min(...tiles.map((tile) => tile.screenY));
      const right = Math.max(...tiles.map((tile) => tile.screenX)) + 256;
      const bottom = Math.max(...tiles.map((tile) => tile.screenY)) + 256;
      expect(left).toBeLessThanOrEqual(0);
      expect(top).toBeLessThanOrEqual(0);
      expect(right).toBeGreaterThanOrEqual(width);
      expect(bottom).toBeGreaterThanOrEqual(height);
      expect(tiles).toHaveLength(((right - left) / 256) * ((bottom - top) / 256));
      for (const { x, y } of tiles) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThan(2 ** zoom);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThan(2 ** zoom);
      }
    }
  });

  it('continues with the first column past the 180th meridian and stops at the poles', () => {
    const tiles = getTilesForViewport(0, 179.99, 1, 1024, 1024);
    const columns = new Map(tiles.map((tile) => [tile.screenX, tile.x]));
    expect([...columns.values()]).toEqual([1, 0, 1, 0, 1]);
    expect(new Set(tiles.map((tile) => tile.y))).toEqual(new Set([0, 1]));
  });
});

describe('composeMapImage', () => {
  /** A canvas that records what is drawn, and tiles that load when `loads` says so. */
  function stubDrawing(loads: (url: string) => boolean) {
    const text: string[] = [];
    const arcs: number[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      lineTo: vi.fn(),
      fill: vi.fn(),
      arc: (x: number) => arcs.push(x),
      fillText: (value: string) => text.push(value),
      measureText: () => ({ width: 10 }),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,map');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    class StubImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(url: string) {
        queueMicrotask(() => (loads(url) ? this.onload?.() : this.onerror?.()));
      }
    }
    vi.stubGlobal('Image', StubImage);
    return { text, arcs };
  }

  afterEach(() => vi.unstubAllGlobals());

  it('rejects when no tile loads, and draws a map with a hole when one is missing', async () => {
    const offline = stubDrawing(() => false);
    await expect(composeMapImage({ ...BASE, style: 'road' })).rejects.toThrow(/no map tile/i);
    expect(offline.text).toEqual([]);

    let first = true;
    const patchy = stubDrawing(() => !first || (first = false));
    await expect(composeMapImage({ ...BASE, style: 'road' })).resolves.toMatch(/^data:/);
    expect(patchy.text).toEqual([TILE_PROVIDERS.road.attribution]);
  });

  it('puts a marker on the side of the 180th meridian that is in view', async () => {
    const { arcs } = stubDrawing(() => true);
    await composeMapImage({
      ...BASE,
      center: { lat: -17, lng: 179 },
      zoom: 4,
      style: 'road',
      markers: [{ lat: -17, lng: -179 }],
    });
    // Two degrees of the 4096 pixels the world is wide, right of the center.
    expect(arcs[0]).toBeCloseTo(128 + (2 / 360) * 4096, 3);
  });
});

describe('composeMapImage resource policy', () => {
  it.each(Object.keys(TILE_PROVIDERS) as Array<keyof typeof TILE_PROVIDERS>)(
    'blocks the "%s" provider under LOCAL_ONLY',
    async (style) => {
      // Every provider is a remote host; none may slip through.
      const images = spyOnImageConstruction();
      try {
        await expect(
          composeMapImage({ ...BASE, style, policy: LOCAL_ONLY_RESOURCE_POLICY }),
        ).rejects.toBeInstanceOf(ResourcePolicyError);
        expect(images.count()).toBe(0);
      } finally {
        images.restore();
      }
    },
  );

  it('blocks a provider absent from an allowedHosts list', async () => {
    const images = spyOnImageConstruction();
    try {
      await expect(
        composeMapImage({
          ...BASE,
          style: 'road',
          policy: { allowRemote: true, allowedHosts: ['tiles.internal.example'] },
        }),
      ).rejects.toBeInstanceOf(ResourcePolicyError);
      expect(images.count()).toBe(0);
    } finally {
      images.restore();
    }
  });

  it('names the style and points at staticSrc so the block is actionable', async () => {
    await expect(
      composeMapImage({ ...BASE, style: 'satellite', policy: LOCAL_ONLY_RESOURCE_POLICY }),
    ).rejects.toThrow(/satellite[\s\S]*staticSrc/);
  });

  /**
   * Negative controls: the gate must be a POLICY check, not a blanket refusal.
   *
   * jsdom ships no canvas backend, so a compose that gets past the gate dies
   * at `getContext`. Stub it to return null so that failure is our own
   * controlled error rather than jsdom's "Not implemented" console spew — the
   * assertion is the same (it did NOT throw ResourcePolicyError, i.e. it
   * reached the drawing stage), but the suite output stays clean.
   */
  function stubMissingCanvas(): () => void {
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null as unknown as CanvasRenderingContext2D);
    return () => spy.mockRestore();
  }

  it('does NOT block when the policy permits the provider', async () => {
    const restore = stubMissingCanvas();
    try {
      await expect(
        composeMapImage({ ...BASE, style: 'road', policy: DEFAULT_INTERACTIVE_RESOURCE_POLICY }),
      ).rejects.not.toBeInstanceOf(ResourcePolicyError);
    } finally {
      restore();
    }
  });

  it('does NOT block when the provider host is explicitly allowed', async () => {
    const restore = stubMissingCanvas();
    try {
      const host = new URL(TILE_PROVIDERS.road.url).hostname;
      await expect(
        composeMapImage({
          ...BASE,
          style: 'road',
          policy: { allowRemote: true, allowedHosts: [host] },
        }),
      ).rejects.not.toBeInstanceOf(ResourcePolicyError);
    } finally {
      restore();
    }
  });
});
