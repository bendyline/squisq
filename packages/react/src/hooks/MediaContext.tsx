/**
 * MediaContext — React context for providing a MediaProvider to layer components.
 *
 * When a MediaProvider is available in context, layer components (ImageLayer,
 * VideoLayer) will use it to resolve media URLs instead of the basePath prop.
 * This enables slot-based media storage where binary assets are served from
 * IndexedDB as blob URLs.
 *
 * Usage:
 *   const provider = createSlotMediaProvider(slotId);
 *   <MediaContext.Provider value={provider}>
 *     <DocPlayer doc={doc} basePath="/" />
 *   </MediaContext.Provider>
 */

import { createContext, useCallback, useContext, useState, useEffect, useMemo } from 'react';
import type { MediaClip, MediaProvider } from '@bendyline/squisq/schemas';
import {
  DEFAULT_INTERACTIVE_RESOURCE_POLICY,
  isResourceUrlAllowed,
  isSvgImageSource,
  type ResourcePolicy,
} from '@bendyline/squisq/markdown';
import { useSanitizedSvgImage } from '../svgIsland/svgImageUrl.js';

/**
 * React context holding the current MediaProvider (or null if none provided).
 */
export const MediaContext = createContext<MediaProvider | null>(null);

/**
 * The host's processed-audio lookup (`DocPlayer`'s `processedAudio`), for
 * renderers below the schedule — a video laid out in a slide — that have to
 * find a clip's cleaned-up sound themselves. Undefined when none is wired.
 */
export const ProcessedAudioContext = createContext<
  ((clip: MediaClip) => string | undefined) | undefined
>(undefined);

/**
 * Policy for document-controlled media URLs. Hosts rendering untrusted
 * documents can provide `LOCAL_ONLY_RESOURCE_POLICY` or an explicit host
 * allow-list without changing their MediaProvider.
 */
export const ResourcePolicyContext = createContext<ResourcePolicy>(
  DEFAULT_INTERACTIVE_RESOURCE_POLICY,
);

export function useResourcePolicy(): ResourcePolicy {
  return useContext(ResourcePolicyContext);
}

/**
 * Hook to access the current MediaProvider from context.
 * Returns null if no provider is set.
 */
export function useMediaProvider(): MediaProvider | null {
  return useContext(MediaContext);
}

export interface UseMediaUrlOptions {
  /** For an SVG image: draw a still (no SMIL/CSS animation), for capture. */
  staticSvg?: boolean;
}

export interface MediaUrlState {
  /** The resolved URL, `''` while there is none. */
  url: string;
  /** Still being read, so an empty `url` does not mean blocked or missing yet. */
  pending: boolean;
}

/**
 * Hook to resolve a media URL via the MediaProvider (if available).
 * Only provider-less paths use basePath-based resolution; a failed workspace
 * lookup stays unresolved instead of requesting the same path from the page origin.
 *
 * Returns the resolved URL. Updates when the provider or path changes.
 *
 * An SVG image (`logo.svg`, or an SVG `data:` URL) resolves to core's
 * sanitized re-serialization of it — never the file as written — exactly as
 * an SVG island is shown; see `sanitizedSvgImageUrl`.
 *
 * @param relativePath - Relative media path from the document (e.g., 'hero.jpg')
 * @param basePath - Fallback base path for URL construction
 */
export function useMediaUrlState(
  relativePath: string,
  basePath: string,
  options: UseMediaUrlOptions = {},
): MediaUrlState {
  const provider = useMediaProvider();
  const resourcePolicy = useResourcePolicy();

  // Defensive: callers (esp. preview surfaces like InlinePreviewGutter)
  // sometimes feed in template-generated layers whose `content.src` is
  // undefined while the user is still authoring the block. Treat that
  // as an empty string rather than crashing the whole React tree.
  const safePath = typeof relativePath === 'string' ? relativePath : '';
  const isSvg = isSvgImageSource(safePath);
  // An SVG `data:` URL is refused as media, but here it is only ever INPUT to
  // the sanitizer below — what renders is core's own data URL.
  const allowed = useCallback(
    (url: string): boolean =>
      isResourceUrlAllowed(url, resourcePolicy) ||
      (isSvg && /^data:image\/svg\+xml[;,]/i.test(url)),
    [resourcePolicy, isSvg],
  );

  // For absolute/http URLs, skip resolution entirely
  const isAbsolute = !safePath || /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(safePath);

  // Memoize fallback to avoid recalculating on every render
  const fallback = useMemo(() => {
    const candidate = isAbsolute ? safePath : `${basePath.replace(/\/$/, '')}/${safePath}`;
    return allowed(candidate) ? candidate : '';
  }, [isAbsolute, safePath, basePath, allowed]);

  // Fast path: no provider or absolute URL — return synchronously, skip effect entirely
  const needsProvider = !isAbsolute && !!provider;

  const [resolved, setResolved] = useState<{
    path: string;
    provider: MediaProvider | null;
    policy: ResourcePolicy;
    url: string;
  } | null>(null);

  useEffect(() => {
    if (!needsProvider) {
      return;
    }

    let cancelled = false;
    // Relative workspace paths must not hit the page origin while resolving.
    // Bind the result to its provider/path so even the render before this
    // effect runs cannot expose the previous asset or an unresolved URL.
    provider!.resolveUrl(safePath).then(
      (resolved) => {
        if (!cancelled) {
          setResolved({
            path: safePath,
            provider,
            policy: resourcePolicy,
            // Providers return the original path when the asset is absent.
            url: resolved !== safePath && allowed(resolved) ? resolved : '',
          });
        }
      },
      () => {
        // The provider owns relative workspace paths. A missing or unreadable
        // asset must not become an unrelated request against the page origin.
        if (!cancelled) setResolved({ path: safePath, provider, policy: resourcePolicy, url: '' });
      },
    );

    return () => {
      cancelled = true;
    };
  }, [needsProvider, provider, safePath, resourcePolicy, allowed]);

  // When provider is not needed, return fallback directly to avoid
  // the one-frame delay from the initial useState → useEffect cycle
  const settled =
    resolved?.path === safePath &&
    resolved.provider === provider &&
    resolved.policy === resourcePolicy;
  const url = !needsProvider ? fallback : settled ? resolved.url : '';
  const image = useSanitizedSvgImage(url, isSvg, { static: options.staticSvg === true });
  return { url: image ?? '', pending: (needsProvider && !settled) || image === undefined };
}

/** The URL alone of `useMediaUrlState`. */
export function useMediaUrl(
  relativePath: string,
  basePath: string,
  options: UseMediaUrlOptions = {},
): string {
  return useMediaUrlState(relativePath, basePath, options).url;
}
