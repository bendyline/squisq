/**
 * useSceneHitTest — point→layer lookup.
 *
 * Each layer's bounding rectangle is derived from its `position` field;
 * the topmost layer (last in the array) under the point wins. A rectangle
 * thinner than the pointer's `reach`, such as a level line, is hit within it.
 *
 * Pure function for now (no state) — wrapped in a hook so consumers can
 * cache the lookup table later without changing the call site.
 */

import { useCallback } from 'react';
import type { Layer } from '@bendyline/squisq/schemas';
import { uprightBox } from '../paths/placeShape';

export interface HitTestable {
  id: string;
  /** Bounding rect in viewport units. */
  bounds: { x: number; y: number; width: number; height: number };
}

export interface UseSceneHitTestResult {
  /** Topmost layer id at the given viewport-unit point, or null. `reach` is in viewport units. */
  hit: (point: { x: number; y: number }, items: HitTestable[], reach?: number) => string | null;
}

export function useSceneHitTest(): UseSceneHitTestResult {
  const hit = useCallback(
    (point: { x: number; y: number }, items: HitTestable[], reach = 0): string | null => {
      // Walk from last (topmost) to first so the visually-on-top layer wins.
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (pointInRect(point, it.bounds, reach)) return it.id;
      }
      return null;
    },
    [],
  );
  return { hit };
}

/**
 * Compute a layer's bounding rect in viewport units. Resolves `%` strings
 * against the supplied viewport size and handles the `anchor` field on
 * the layer's position. Returns null when the layer's geometry can't be
 * resolved (e.g. a TextLayer with no explicit width — for those callers
 * should measure DOM and fall back to a click-tolerance box).
 */
export function layerBounds(
  layer: Layer,
  viewport: { width: number; height: number },
): { x: number; y: number; width: number; height: number } | null {
  const pos = layer.position;
  if (!pos) return null;
  const w = resolveLen(pos.width, viewport.width);
  const h = resolveLen(pos.height, viewport.height);
  if (w == null || h == null) return null;
  const cx = resolveLen(pos.x, viewport.width, 0) ?? 0;
  const cy = resolveLen(pos.y, viewport.height, 0) ?? 0;
  const anchor = pos.anchor ?? 'top-left';
  const { ax, ay } = anchorOffsets(anchor, w, h);
  return uprightBox({ x: cx - ax, y: cy - ay, width: w, height: h });
}

function pointInRect(
  p: { x: number; y: number },
  r: { x: number; y: number; width: number; height: number },
  reach: number,
): boolean {
  const padX = Math.max(0, reach - r.width / 2);
  const padY = Math.max(0, reach - r.height / 2);
  return (
    p.x >= r.x - padX &&
    p.x <= r.x + r.width + padX &&
    p.y >= r.y - padY &&
    p.y <= r.y + r.height + padY
  );
}

function resolveLen(
  v: number | string | undefined,
  base: number,
  fallback?: number,
): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    if (v.endsWith('%')) {
      const pct = parseFloat(v);
      if (Number.isFinite(pct)) return (pct / 100) * base;
    }
    const n = parseFloat(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function anchorOffsets(anchor: string, w: number, h: number): { ax: number; ay: number } {
  switch (anchor) {
    case 'center':
      return { ax: w / 2, ay: h / 2 };
    case 'top-right':
      return { ax: w, ay: 0 };
    case 'bottom-left':
      return { ax: 0, ay: h };
    case 'bottom-right':
      return { ax: w, ay: h };
    case 'top-left':
    default:
      return { ax: 0, ay: 0 };
  }
}
