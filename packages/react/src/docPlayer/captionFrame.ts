import { useEffect, useMemo, useState } from 'react';
import type { RefObject } from 'react';
import type { ViewportConfig } from '@bendyline/squisq/schemas';
import type { CaptionInsets } from '../layers/AnnotationOverlay';
import type { CaptionPosition } from '../types';

interface CaptionViewportOptions {
  renderMode: boolean;
  hasCaptions: boolean;
  /** The rendition on screen; the frame is measured again when it changes. */
  rendition: string;
}

/**
 * The viewport captions are sized from. Captions are HTML laid over the frame,
 * so they follow the frame's rendered size, not the design viewport: a
 * 1080×1920 story in a 376px-tall phone player would otherwise get type sized
 * for a 1920px frame. Layout size (offsetWidth/Height) ignores CSS transforms,
 * which scale the captions along with the frame. Render mode keeps the design
 * viewport so exported video is unchanged; until measured (and in jsdom, which
 * has no layout) the design viewport stands in.
 */
export function useCaptionViewport(
  frameRef: RefObject<HTMLElement | null>,
  viewport: ViewportConfig,
  { renderMode, hasCaptions, rendition }: CaptionViewportOptions,
): ViewportConfig {
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || renderMode || !hasCaptions) return;
    const measure = () => {
      const width = frame.offsetWidth;
      const height = frame.offsetHeight;
      if (width <= 0 || height <= 0) return;
      setFrameSize((prev) =>
        prev && prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(frame);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [frameRef, renderMode, hasCaptions, rendition]);
  return !renderMode && frameSize ? { ...viewport, ...frameSize } : viewport;
}

/**
 * Standard captions scale with the frame like the social style does — a fixed
 * 16px is a whisker on a 1080 basis (broadcast lower-thirds sit around 2.6% of
 * height).
 */
export function standardCaptionFontSize(frameHeight: number): number {
  return Math.min(34, Math.max(16, Math.round(frameHeight * 0.026)));
}

/**
 * Room the standard caption band takes, in the slide's own units, so annotation
 * badges in that edge's corners stand clear of it (AnnotationOverlay). Two lines
 * of the band's type (line height 1.25), its 3px padding above and below, its
 * 6px from the edge and a little air. Undefined for captions in the center,
 * which are clear of the corners.
 */
export function standardCaptionInsets(
  position: CaptionPosition,
  frameHeight: number,
  slideHeight: number,
): CaptionInsets | undefined {
  if (position === 'center') return undefined;
  const bandPx = 6 + 2 * standardCaptionFontSize(frameHeight) * 1.25 + 6 + 10;
  const inset = (bandPx * slideHeight) / Math.max(1, frameHeight);
  return position === 'bottom' ? { top: 0, bottom: inset } : { top: inset, bottom: 0 };
}

/**
 * {@link standardCaptionInsets} while standard captions are on, whether or not
 * a phrase is showing, so a badge does not move with each phrase. Social
 * captions sit mid-frame, clear of the corners: pass `active` false for them.
 */
export function useCaptionInsets(
  active: boolean,
  position: CaptionPosition = 'top',
  frameHeight: number,
  slideHeight: number,
): CaptionInsets | undefined {
  return useMemo(
    () => (active ? standardCaptionInsets(position, frameHeight, slideHeight) : undefined),
    [active, position, frameHeight, slideHeight],
  );
}
