/**
 * createDrawShapeTool — drag to draw the currently-pending shape kind.
 *
 * Draws any kind in the drawing vocabulary. The pending
 * kind is read on demand (set by the ShapePalette), and committing calls back
 * to the host with the kind + bounding box so the adapter can insert a
 * `{[kind …]}` heading. A line's box runs from the press to the release, so
 * its size is negative where the drag goes left or up. The live preview renders
 * the actual shape geometry.
 */

import { createElement, type JSX } from 'react';
import { shapePath } from '@bendyline/squisq/doc';
import type { SceneTool } from './SceneTool';

export interface DrawShapeOptions {
  /** The kind to draw, or null when none is pending (tool is inert). */
  getKind: () => string | null;
  /** Commit a drawn shape. */
  onDraw: (kind: string, box: { x: number; y: number; width: number; height: number }) => void;
}

/** Shorter than this, in viewport units, a drag is a slip of the pointer. */
const MIN_DRAG = 4;

export function createDrawShapeTool(options: DrawShapeOptions): SceneTool {
  let drag: { start: { x: number; y: number }; current: { x: number; y: number } } | null = null;

  function pointer(e: React.PointerEvent): { sx: number; sy: number } {
    const rect = (e.currentTarget as Element).getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  }

  const isLine = (): boolean => ['line', 'arrow'].includes(options.getKind() ?? '');

  function box(): { x: number; y: number; width: number; height: number } {
    const a = drag!.start;
    const b = drag!.current;
    if (isLine()) return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    };
  }

  return {
    id: 'draw',
    label: 'Shape',
    cursor: 'crosshair',

    onPointerDown(e, ctx) {
      if (e.button !== 0 || !options.getKind()) return;
      const { sx, sy } = pointer(e);
      const v = ctx.screenToViewport(sx, sy);
      drag = { start: v, current: v };
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    },

    onPointerMove(e, ctx) {
      if (!drag) return;
      const { sx, sy } = pointer(e);
      drag.current = ctx.screenToViewport(sx, sy);
    },

    onPointerUp(e, ctx) {
      if (!drag) return;
      const b = box();
      const kind = options.getKind();
      drag = null;
      (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
      const drawn = isLine()
        ? Math.hypot(b.width, b.height) >= MIN_DRAG
        : b.width >= MIN_DRAG && b.height >= MIN_DRAG;
      if (kind && drawn) options.onDraw(kind, b);
      ctx.setActiveTool?.('select');
    },

    onPointerCancel() {
      drag = null;
    },

    renderOverlay(): JSX.Element | null {
      if (!drag) return null;
      const b = box();
      const kind = options.getKind();
      const d = kind ? shapePath(kind, b.x, b.y, b.width, b.height) : null;
      return createElement('path', {
        key: 'draw-preview',
        d:
          d ??
          (isLine()
            ? `M ${b.x} ${b.y} l ${b.width} ${b.height}`
            : `M ${b.x} ${b.y} h ${b.width} v ${b.height} h ${-b.width} Z`),
        className: 'squisq-scene-connect-preview',
        fill: 'none',
      });
    },
  };
}
