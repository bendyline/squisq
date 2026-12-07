/**
 * imageAspects
 *
 * The shapes (width / height) of the photos image layers show, measured once
 * per URL and kept for the page's lifetime, so `ImageLayer` can frame a photo
 * from its own shape (core's `resolveImageFraming`): a tall portrait shown
 * whole instead of cropped through the chest.
 *
 * Two ways in:
 * - `useImageAspect(url)`: what a layer calls. Returns the cached shape at
 *   once, or `undefined` while it measures (the layer crops about the centre
 *   meanwhile, as before, then re-frames).
 * - `measureDocImageAspects(blocks, …)`: what the player awaits in offline
 *   render mode before it publishes its render API. Every image layer's photo
 *   is resolved the way `useMediaUrl` resolves it and measured (the wait
 *   covers in-memory photos, all an offline render has), so the first frame
 *   captured of each slide is framed like the rest of it.
 *
 * Related files:
 * - core/src/doc/utils/imageFraming.ts — the framing rule
 * - react/src/layers/ImageLayer.tsx — the consumer
 * - react/src/hooks/MediaContext.tsx — `useMediaUrl`, whose resolution
 *   `resolveImageUrl` mirrors
 * - react/src/DocPlayer.tsx — awaits `measureDocImageAspects` in render mode
 *
 * Gotchas: keys are resolved URLs (a `data:` URL in the standalone render
 * HTML is the provider's own string, so the lookup is by identity in
 * practice). The cache keeps at most `MAX_ENTRIES` shapes. A photo that
 * cannot be measured is remembered as unknown and keeps the centre crop.
 */

import { useEffect, useState } from 'react';
import type { Block, MediaProvider } from '@bendyline/squisq/schemas';
import { isResourceUrlAllowed, type ResourcePolicy } from '@bendyline/squisq/markdown';

/** Most shapes kept; the oldest is forgotten first. */
const MAX_ENTRIES = 1000;
/** A photo that has not loaded by then is treated as unknown. */
const MEASURE_TIMEOUT_MS = 8000;

/** URL → width / height; NaN when the photo could not be measured. */
const aspects = new Map<string, number>();
const pending = new Map<string, Promise<number | undefined>>();

function remember(url: string, aspect: number): void {
  if (aspects.size >= MAX_ENTRIES) {
    const oldest = aspects.keys().next().value;
    if (oldest !== undefined) aspects.delete(oldest);
  }
  aspects.set(url, aspect);
}

/** The shape measured for `url`, or undefined when unknown or not measured yet. */
export function knownImageAspect(url: string | undefined): number | undefined {
  if (!url) return undefined;
  const aspect = aspects.get(url);
  return aspect !== undefined && Number.isFinite(aspect) ? aspect : undefined;
}

/** Whether `url` has been measured (successfully or not). */
function measured(url: string): boolean {
  return aspects.has(url);
}

/** Record a shape read elsewhere (an `<img>`'s natural size once it loaded). */
export function rememberImageAspect(url: string, width: number, height: number): void {
  if (!url || !(width > 0) || !(height > 0)) return;
  if (knownImageAspect(url) !== undefined) return;
  remember(url, width / height);
}

/**
 * Measure a photo's shape. Resolves undefined outside a DOM, for an SVG or
 * for a photo that fails or takes longer than `MEASURE_TIMEOUT_MS`. Never rejects.
 */
export function measureImageAspect(url: string): Promise<number | undefined> {
  if (!url || typeof Image === 'undefined') return Promise.resolve(undefined);
  if (measured(url)) return Promise.resolve(knownImageAspect(url));
  const inFlight = pending.get(url);
  if (inFlight) return inFlight;
  const promise = new Promise<number | undefined>((resolve) => {
    const image = new Image();
    let done = false;
    const finish = (aspect: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      remember(url, aspect);
      pending.delete(url);
      resolve(Number.isFinite(aspect) ? aspect : undefined);
    };
    const timer = setTimeout(() => finish(Number.NaN), MEASURE_TIMEOUT_MS);
    image.onload = () =>
      finish(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? image.naturalWidth / image.naturalHeight
          : Number.NaN,
      );
    image.onerror = () => finish(Number.NaN);
    image.src = url;
  });
  pending.set(url, promise);
  return promise;
}

/**
 * The shape of the photo at `url`: at once when known, else after measuring
 * (undefined meanwhile, and for a photo that cannot be measured).
 */
export function useImageAspect(url: string | undefined): number | undefined {
  const known = knownImageAspect(url);
  const [result, setResult] = useState<{ url: string; aspect: number | undefined } | null>(null);
  useEffect(() => {
    if (!url || measured(url)) return;
    let current = true;
    void measureImageAspect(url).then((aspect) => {
      if (current) setResult({ url, aspect });
    });
    return () => {
      current = false;
    };
  }, [url]);
  if (known !== undefined) return known;
  return result && result.url === url ? result.aspect : undefined;
}

/**
 * Resolve an image layer's `src` as `useMediaUrl` would (SVG images aside,
 * which are drawn sanitized and need no shape): '' when it cannot be shown.
 */
export async function resolveImageUrl(
  src: string,
  provider: MediaProvider | null,
  basePath: string,
  policy: ResourcePolicy,
): Promise<string> {
  if (!src) return '';
  const isAbsolute = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(src);
  if (isAbsolute || !provider) {
    const candidate = isAbsolute ? src : `${basePath.replace(/\/$/, '')}/${src}`;
    return isResourceUrlAllowed(candidate, policy) ? candidate : '';
  }
  try {
    const resolved = await provider.resolveUrl(src);
    return resolved !== src && isResourceUrlAllowed(resolved, policy) ? resolved : '';
  } catch {
    return '';
  }
}

/** Every cover image layer's `src` in `blocks` (nested layers included). */
export function collectCoverImageSources(blocks: readonly Block[]): string[] {
  const sources = new Set<string>();
  const visit = (value: unknown, depth: number): void => {
    if (!value || typeof value !== 'object' || depth > 8) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const layer = value as {
      type?: unknown;
      content?: unknown;
      layers?: unknown;
      children?: unknown;
    };
    if (layer.type === 'image' && layer.content && typeof layer.content === 'object') {
      const content = layer.content as { src?: unknown; fit?: unknown };
      if (typeof content.src === 'string' && content.src && content.fit === 'cover') {
        sources.add(content.src);
      }
    }
    if (layer.layers) visit(layer.layers, depth + 1);
    if (layer.children) visit(layer.children, depth + 1);
  };
  for (const block of blocks) visit((block as { layers?: unknown }).layers, 0);
  return [...sources];
}

/**
 * Measure every cover photo the blocks show, resolved as their layers will
 * resolve them. Resolves once every in-memory photo (`data:` or `blob:`) is
 * measured or has failed (each bounded by `MEASURE_TIMEOUT_MS`); a photo on
 * the network is measured too but not waited for. Offline renders hold every
 * photo in memory (the CLI's render HTML embeds them as data and refuses
 * network URLs; the browser exporter serves blobs), and those load at once in
 * a browser. Never rejects.
 */
export async function measureDocImageAspects(
  blocks: readonly Block[],
  provider: MediaProvider | null,
  basePath: string,
  policy: ResourcePolicy,
): Promise<void> {
  if (typeof Image === 'undefined') return;
  const sources = collectCoverImageSources(blocks).filter(
    (src) => !/\.svg(?:[?#]|$)/i.test(src) && !/^data:image\/svg\+xml[;,]/i.test(src),
  );
  await Promise.all(
    sources.map(async (src) => {
      const url = await resolveImageUrl(src, provider, basePath, policy);
      if (!url) return;
      if (/^(?:data|blob):/i.test(url)) await measureImageAspect(url);
      else void measureImageAspect(url);
    }),
  );
}
