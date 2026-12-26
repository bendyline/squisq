/**
 * Photo Grid Template
 *
 * Displays 2-4 images in a tiled layout for visual variety.
 * Layout adapts based on image count and viewport orientation:
 *
 * Landscape:
 * - 2 images: side-by-side 50/50
 * - 3 images: one large left (60%) + two stacked right
 * - 4 images: 2x2 grid
 *
 * Portrait (9:16): 2 or 3 images stack vertically at full width instead of
 * side-by-side; 4 keep the 2x2 grid.
 */

import type { Layer } from '../../schemas/Doc.js';
import type { PhotoGridInput, TemplateContext } from '../../schemas/BlockTemplates.js';
import {
  captionFontSize,
  themedImageTreatment,
  getMotionProfile,
  motionEntrance,
} from '../utils/themeUtils.js';
import { cleanCaption } from './captionUtils.js';
import { captionLayers } from './captionBackdrop.js';

/** Gap between images as percentage */
const GAP = 1.2;

export function photoGrid(input: PhotoGridInput, context: TemplateContext): Layer[] {
  const { images, caption: rawCaption, ambientMotion } = input;

  if (!images || images.length === 0) return [];

  const caption = rawCaption ? cleanCaption(rawCaption) : rawCaption;
  const { theme, layout } = context;

  const treatment = themedImageTreatment(context, input.imageTreatment);

  // Motion profile: tiles wipe in one after another from their outer edge;
  // `calm` (stagger 0) keeps the plain staggered fade.
  const stagger = getMotionProfile(context).photoGridStagger;

  const layers: Layer[] = [
    // Theme surface background (visible in gaps between images)
    {
      type: 'shape',
      id: 'bg',
      content: { shape: 'rect', fill: theme.colors.background },
      position: { x: 0, y: 0, width: '100%', height: '100%' },
    },
  ];

  const positions = getGridPositions(images.length, layout.stackColumns);

  for (let i = 0; i < Math.min(images.length, 4); i++) {
    const img = images[i];
    const pos = positions[i];

    layers.push({
      type: 'image',
      id: `grid-img-${i}`,
      content: {
        src: img.src,
        alt: img.alt,
        fit: 'cover',
        credit: img.credit,
        license: img.license,
        ...(treatment ? { treatment } : {}),
      },
      position: {
        x: `${pos.x}%`,
        y: `${pos.y}%`,
        width: `${pos.w}%`,
        height: `${pos.h}%`,
      },
      // Apply ambient motion to the first (largest) image only
      animation:
        i === 0 && ambientMotion
          ? { type: ambientMotion, duration: 15 }
          : stagger > 0
            ? {
                type: 'reveal',
                origin: pos.x < 50 ? 'left' : 'right',
                duration: 0.7,
                delay: Number((0.15 + stagger * i).toFixed(3)),
              }
            : { type: 'fadeIn', duration: 1, delay: 0.2 * i },
    });
  }

  // The caption on the theme's caption backdrop (frosted glass, a label or a
  // fade; see captionBackdrop.ts), above player controls. Long archival /
  // Wikimedia descriptions are intentionally clamped.
  if (caption) {
    layers.push(
      ...captionLayers(context, {
        text: caption,
        position: 'bottom',
        centerYPct: layout.stackColumns ? 78 : 74,
        // Kept at this size on a plate, so a step up from the old band's base.
        fontSize: captionFontSize(layout.stackColumns ? 30 : 32, context),
        maxLines: layout.stackColumns ? 2 : 1,
        animation: motionEntrance(context, { type: 'fadeIn', duration: 1, delay: 0.5 }),
      }),
    );
  }

  return layers;
}

interface GridPos {
  x: number;
  y: number;
  w: number;
  h: number;
}

function getGridPositions(count: number, stacked: boolean): GridPos[] {
  const half = 50 - GAP / 2;

  switch (count) {
    case 1:
      // A lone image fills the frame. Without this it fell through to the 2x2
      // default and rendered in the top-left quadrant beside three empty ones.
      return [{ x: 0, y: 0, w: 100, h: 100 }];
    case 2:
      if (stacked) {
        // Portrait: stack top/bottom
        return [
          { x: 0, y: 0, w: 100, h: half },
          { x: 0, y: 50 + GAP / 2, w: 100, h: half },
        ];
      }
      return [
        { x: 0, y: 0, w: half, h: 100 },
        { x: 50 + GAP / 2, y: 0, w: half, h: 100 },
      ];
    case 3: {
      if (stacked) {
        // Portrait: stack all three vertically
        const thirdH = 100 / 3 - (GAP * 2) / 3;
        return [
          { x: 0, y: 0, w: 100, h: thirdH },
          { x: 0, y: 100 / 3 + GAP / 3, w: 100, h: thirdH },
          { x: 0, y: 200 / 3 + (GAP * 2) / 3, w: 100, h: thirdH },
        ];
      }
      const leftW = 60 - GAP / 2;
      const rightW = 40 - GAP / 2;
      return [
        { x: 0, y: 0, w: leftW, h: 100 },
        { x: 60 + GAP / 2, y: 0, w: rightW, h: half },
        { x: 60 + GAP / 2, y: 50 + GAP / 2, w: rightW, h: half },
      ];
    }
    case 4:
    default:
      // 2x2 grid works well in both orientations
      return [
        { x: 0, y: 0, w: half, h: half },
        { x: 50 + GAP / 2, y: 0, w: half, h: half },
        { x: 0, y: 50 + GAP / 2, w: half, h: half },
        { x: 50 + GAP / 2, y: 50 + GAP / 2, w: half, h: half },
      ];
  }
}
