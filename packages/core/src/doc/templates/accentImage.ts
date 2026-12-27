/**
 * Accent Image Utility
 *
 * Creates image layers and layout adjustments for accent images on text-based slides.
 * Accent images are tasteful additions that complement text without overwhelming it.
 *
 * Layout patterns:
 * - left-strip: 35% width vertical strip on left, text area shifted to right 65%
 * - right-strip: 35% width vertical strip on right, text area shifted to left 65%
 * - bottom-strip: 35% height horizontal strip at bottom, text area in upper 65%
 * - corner-inset: Small image in the bottom right corner, 28% wide and 38% high
 *
 * Positions are authored once per block, but the block renders at whatever
 * viewport the player has. Templates pass the accent through
 * `accentForViewport` first: on a portrait frame the side strips and the
 * corner inset become the bottom strip (see that function for why).
 */

import type { Layer, ImageLayer, ImageTreatment, Animation } from '../../schemas/Doc.js';
import type { AccentImage, AccentPosition, TemplateContext } from '../../schemas/BlockTemplates.js';
import { themeTextMarginPct } from '../../schemas/LayoutStrategy.js';
import { getViewportOrientation, type ViewportConfig } from '../../schemas/Viewport.js';

const PERCENTAGE_RE = /^(\d+(?:\.\d+)?)\s*%?$/;

/**
 * Layout adjustments when an accent image is present.
 * Templates use these values to reposition their text content.
 */
export interface AccentLayout {
  /** X offset for text center (e.g., '64%' for left-strip) */
  textCenterX: string;
  /** Width available for text content */
  textWidth: string;
  /** Y offset adjustment for vertical positioning */
  textYAdjust: number;
  /** Whether to adjust Y positions (for bottom-strip) */
  adjustY: boolean;
}

/**
 * Default layout when no accent image is present.
 */
export const DEFAULT_LAYOUT: AccentLayout = {
  textCenterX: '50%',
  textWidth: '85%',
  textYAdjust: 0,
  adjustY: false,
};

/**
 * Map ambientMotion values to proper Ken Burns animations.
 * Uses slowZoom variants which provide smooth pan/zoom without opacity changes.
 * Supports both standard values ('zoomIn', 'panLeft', etc.) and legacy
 * aliases ('in', 'out', 'left', 'right') for backward compatibility.
 *
 * @param motion - The ambient motion value (e.g., 'zoomIn', 'panLeft')
 * @param duration - Optional animation duration in seconds
 */
export function mapAmbientMotion(
  motion: string | undefined,
  duration?: number,
): Animation | undefined {
  if (!motion) return undefined;
  const base = duration !== undefined ? { duration } : {};
  switch (motion) {
    case 'zoomIn':
    case 'in':
      return { type: 'slowZoom', direction: 'in', ...base };
    case 'zoomOut':
    case 'out':
      return { type: 'slowZoom', direction: 'out', ...base };
    case 'panLeft':
    case 'left':
      return { type: 'slowZoom', panDirection: 'left', ...base };
    case 'panRight':
    case 'right':
      return { type: 'slowZoom', panDirection: 'right', ...base };
    default:
      return undefined;
  }
}

/**
 * Accent strip width/height as percentage.
 * 35% gives the image enough presence to complement the text without overwhelming it.
 */
export const ACCENT_STRIP_SIZE = 35;
const STRIP_SIZE_PCT = `${ACCENT_STRIP_SIZE}%`;

/**
 * The accent as it should render on `viewport`.
 *
 * A side strip is 35% of the frame's width at full height: a usable panel on
 * a 16:9 frame (672×1080), a sliver on a 9:16 one (378×1920) that crops a
 * landscape photo to a fifth of its width and upscales it ~3×. The corner
 * inset turns just as tall and thin. On a portrait frame those positions
 * become the full-width bottom strip (1080×672 at 9:16), which has the
 * proportions of the photos accents carry. Landscape and square frames keep
 * the authored position.
 */
export function accentForViewport(
  accent: AccentImage | undefined,
  viewport: ViewportConfig,
): AccentImage | undefined {
  if (!accent || accent.position === 'bottom-strip') return accent;
  if (getViewportOrientation(viewport) !== 'portrait') return accent;
  return { ...accent, position: 'bottom-strip' };
}

/**
 * The text column of a slide with this accent, or with none. A theme's side
 * margin moves the edges that face the slide's sides, not the one that faces
 * the picture.
 */
export function textColumn(
  accent: AccentImage | undefined,
  context: TemplateContext,
): AccentLayout {
  const layout = accent ? getAccentLayout(accent.position) : DEFAULT_LAYOUT;
  const margin = themeTextMarginPct(context.theme);
  if (margin === undefined) return layout;
  const center = parseFloat(layout.textCenterX);
  const half = parseFloat(layout.textWidth) / 2;
  const left = accent?.position === 'left-strip' ? center - half : margin;
  const right =
    accent?.position === 'right-strip' || accent?.position === 'corner-inset'
      ? center + half
      : 100 - margin;
  return { ...layout, textCenterX: `${(left + right) / 2}%`, textWidth: `${right - left}%` };
}

/**
 * Get layout adjustments based on accent position.
 */
export function getAccentLayout(position: AccentPosition): AccentLayout {
  switch (position) {
    case 'left-strip':
      return {
        textCenterX: `${50 + ACCENT_STRIP_SIZE / 2}%`, // Shift center right
        textWidth: `${100 - ACCENT_STRIP_SIZE - 8}%`, // Leave margin
        textYAdjust: 0,
        adjustY: false,
      };
    case 'right-strip':
      return {
        textCenterX: `${50 - ACCENT_STRIP_SIZE / 2}%`, // Shift center left
        textWidth: `${100 - ACCENT_STRIP_SIZE - 8}%`,
        textYAdjust: 0,
        adjustY: false,
      };
    case 'bottom-strip':
      return {
        textCenterX: '50%',
        textWidth: '85%',
        textYAdjust: -10, // Shift content up by 10%
        adjustY: true,
      };
    case 'corner-inset':
      return {
        textCenterX: '45%', // Slight shift to avoid corner
        textWidth: '70%',
        textYAdjust: 0,
        adjustY: false,
      };
    default:
      return DEFAULT_LAYOUT;
  }
}

/**
 * Create the image layer for an accent image.
 */
export function createAccentLayers(
  accent: AccentImage,
  slideId: string,
  treatment?: ImageTreatment,
): Layer[] {
  const layers: Layer[] = [];
  const { src, alt, position, ambientMotion, credit, license } = accent;

  switch (position) {
    case 'left-strip':
      layers.push(
        createStripImage(src, alt, 'left', slideId, ambientMotion, credit, license, treatment),
      );
      break;

    case 'right-strip':
      layers.push(
        createStripImage(src, alt, 'right', slideId, ambientMotion, credit, license, treatment),
      );
      break;

    case 'bottom-strip':
      layers.push(
        createBottomStripImage(src, alt, slideId, ambientMotion, credit, license, treatment),
      );
      break;

    case 'corner-inset':
      layers.push(
        createCornerInsetImage(src, alt, slideId, ambientMotion, credit, license, treatment),
      );
      break;
  }

  return layers;
}

/**
 * Create a vertical strip image layer.
 */
function createStripImage(
  src: string,
  alt: string,
  side: 'left' | 'right',
  slideId: string,
  ambientMotion?: AccentImage['ambientMotion'],
  credit?: string,
  license?: string,
  treatment?: ImageTreatment,
): ImageLayer {
  return {
    type: 'image',
    id: `${slideId}-accent-img`,
    content: {
      src,
      alt,
      fit: 'cover',
      credit,
      license,
      ...(treatment ? { treatment } : {}),
    },
    position: {
      x: side === 'left' ? 0 : `${100 - ACCENT_STRIP_SIZE}%`,
      y: 0,
      width: STRIP_SIZE_PCT,
      height: '100%',
    },
    animation: mapAmbientMotion(ambientMotion, 15),
  };
}

/**
 * Create a horizontal bottom strip image layer.
 */
function createBottomStripImage(
  src: string,
  alt: string,
  slideId: string,
  ambientMotion?: AccentImage['ambientMotion'],
  credit?: string,
  license?: string,
  treatment?: ImageTreatment,
): ImageLayer {
  return {
    type: 'image',
    id: `${slideId}-accent-img`,
    content: {
      src,
      alt,
      fit: 'cover',
      credit,
      license,
      ...(treatment ? { treatment } : {}),
    },
    position: {
      x: 0,
      y: `${100 - ACCENT_STRIP_SIZE}%`,
      width: '100%',
      height: STRIP_SIZE_PCT,
    },
    animation: mapAmbientMotion(ambientMotion, 15),
  };
}

/**
 * Create a corner inset image layer.
 */
function createCornerInsetImage(
  src: string,
  alt: string,
  slideId: string,
  ambientMotion?: AccentImage['ambientMotion'],
  credit?: string,
  license?: string,
  treatment?: ImageTreatment,
): ImageLayer {
  return {
    type: 'image',
    id: `${slideId}-accent-img`,
    content: {
      src,
      alt,
      fit: 'cover',
      credit,
      license,
      ...(treatment ? { treatment } : {}),
    },
    position: {
      x: '70%',
      y: '60%',
      width: '28%',
      height: '38%',
      anchor: 'top-left',
    },
    animation: mapAmbientMotion(ambientMotion, 15) ?? { type: 'fadeIn', duration: 2, delay: 0.5 },
  };
}

/**
 * Adjust a Y position value based on accent layout.
 * Used by templates to shift content when bottom-strip is present.
 */
export function adjustY(originalY: string | number, layout: AccentLayout): string {
  if (!layout.adjustY || layout.textYAdjust === 0) {
    return typeof originalY === 'number' ? `${originalY}%` : originalY;
  }

  // Parse percentage value
  const yStr = typeof originalY === 'number' ? `${originalY}` : originalY;
  const match = yStr.match(PERCENTAGE_RE);

  if (match) {
    const yValue = parseFloat(match[1]);
    const adjusted = Math.max(5, yValue + layout.textYAdjust);
    return `${adjusted}%`;
  }

  return yStr;
}
