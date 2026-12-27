/**
 * DrawingConnectTool — create and re-target connectors between shapes.
 *
 * Mirrors `ConnectTool` but works on drawing shape layers (`dshape-<id>`)
 * and supports two gestures:
 *  - Press empty-on a shape, drag to another shape, release → `addEdge`.
 *  - Press on a selected connector's endpoint handle, drag to a shape,
 *    release → re-target that endpoint (via the `onRetarget` callback,
 *    since the generic SceneCommand vocabulary has no retarget command).
 *
 * Current edges / selection / shape boxes change every render, so the
 * host passes `endpointAt` (reads the live selected-edge handles) rather
 * than baking them into the memoized tool.
 */

import { createElement, type JSX } from 'react';
import type { SceneTool, SceneToolContext } from './SceneTool';
import { shapeIdFromLayerId, isPrimaryShapeLayer } from '../layers/shapeLayers';
import { connectorPath, type ConnectorPort, type ConnectorRouting } from '@bendyline/squisq/doc';
import { edgeEndpoints, snapPointToward, type EdgeNodeBox } from '../layers/edgeGeometry';

/** An end of the preview line; `port` is known where it is attached to a shape. */
type PreviewPoint = { x: number; y: number; port?: ConnectorPort };

/** A grab on the selected connector's endpoint handle. */
export interface EndpointHit {
  connectorId: string;
  /** Which end the handle controls. */
  end: 'from' | 'to';
  /** The shape id of the *other* (fixed) endpoint — anchors the drag. */
  fixedShapeId: string;
  /** The connector's route; straight without it. */
  routing?: ConnectorRouting;
}

export interface DrawingConnectOptions {
  /** Endpoint handle (of the selected connector) near `point` at this zoom, if any. */
  endpointAt?: (point: { x: number; y: number }, scale: number) => EndpointHit | null;
  /** Commit an endpoint re-target. */
  onRetarget?: (connectorId: string, end: 'from' | 'to', newTargetId: string) => void;
}

type DragState =
  | {
      mode: 'new';
      sourceId: string;
      sourceBox: EdgeNodeBox;
      start: PreviewPoint;
      end: PreviewPoint;
      hovered: string | null;
    }
  | {
      mode: 'retarget';
      connectorId: string;
      end: 'from' | 'to';
      fixedShapeId: string;
      fixedBox: EdgeNodeBox;
      routing?: ConnectorRouting;
      start: PreviewPoint;
      endPoint: PreviewPoint;
      hovered: string | null;
    };

export function createDrawingConnectTool(options: DrawingConnectOptions = {}): SceneTool {
  let drag: DragState | null = null;

  function pointer(e: React.PointerEvent): { sx: number; sy: number } {
    const rect = (e.currentTarget as Element).getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  }

  function shapeBox(ctx: SceneToolContext, shapeId: string): EdgeNodeBox | null {
    const it = ctx.hitItems.find((h) => h.id === `dshape-${shapeId}`);
    if (!it) return null;
    return {
      id: shapeId,
      x: it.bounds.x,
      y: it.bounds.y,
      width: it.bounds.width,
      height: it.bounds.height,
    };
  }

  function shapeAt(ctx: SceneToolContext, v: { x: number; y: number }): string | null {
    const hitId = ctx.hit(v);
    if (!hitId || !isPrimaryShapeLayer(hitId)) return null;
    return shapeIdFromLayerId(hitId);
  }

  function previewNew(
    sourceBox: EdgeNodeBox,
    current: { x: number; y: number },
    targetBox: EdgeNodeBox | null,
  ): { start: PreviewPoint; end: PreviewPoint } {
    if (targetBox) {
      return (
        edgeEndpoints([sourceBox, targetBox], sourceBox.id, targetBox.id) ?? {
          start: current,
          end: current,
        }
      );
    }
    return {
      start: snapPointToward([sourceBox], sourceBox.id, current) ?? current,
      end: current,
    };
  }

  function previewRetarget(
    fixedBox: EdgeNodeBox,
    movedEnd: 'from' | 'to',
    current: { x: number; y: number },
    targetBox: EdgeNodeBox | null,
  ): { start: PreviewPoint; end: PreviewPoint } {
    if (targetBox) {
      const source = movedEnd === 'from' ? targetBox : fixedBox;
      const target = movedEnd === 'from' ? fixedBox : targetBox;
      return (
        edgeEndpoints([source, target], source.id, target.id) ?? {
          start: current,
          end: current,
        }
      );
    }
    const fixed = snapPointToward([fixedBox], fixedBox.id, current) ?? current;
    return movedEnd === 'from' ? { start: current, end: fixed } : { start: fixed, end: current };
  }

  return {
    id: 'connect',
    label: 'Connect',
    cursor: 'crosshair',
    shortcut: 'c',

    onPointerDown(e, ctx) {
      if (e.button !== 0) return;
      const { sx, sy } = pointer(e);
      const v = ctx.screenToViewport(sx, sy);

      // Endpoint handle of the selected connector → re-target gesture.
      const ep = options.endpointAt?.(v, ctx.transform.scale);
      if (ep) {
        const fixedBox = shapeBox(ctx, ep.fixedShapeId);
        if (!fixedBox) return;
        const preview = previewRetarget(fixedBox, ep.end, v, null);
        drag = {
          mode: 'retarget',
          connectorId: ep.connectorId,
          end: ep.end,
          fixedShapeId: ep.fixedShapeId,
          fixedBox,
          routing: ep.routing,
          start: preview.start,
          endPoint: preview.end,
          hovered: null,
        };
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
        e.stopPropagation();
        return;
      }

      // Otherwise start a new connection from the shape under the pointer.
      const src = shapeAt(ctx, v);
      if (!src) return;
      const sourceBox = shapeBox(ctx, src);
      if (!sourceBox) return;
      const preview = previewNew(sourceBox, v, null);
      drag = {
        mode: 'new',
        sourceId: src,
        sourceBox,
        start: preview.start,
        end: preview.end,
        hovered: null,
      };
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      e.stopPropagation();
    },

    onPointerMove(e, ctx) {
      if (!drag) return;
      const { sx, sy } = pointer(e);
      const v = ctx.screenToViewport(sx, sy);
      const tgt = shapeAt(ctx, v);
      const exclude = drag.mode === 'new' ? drag.sourceId : drag.fixedShapeId;
      const targetId = tgt && tgt !== exclude ? tgt : null;
      const targetBox = targetId ? shapeBox(ctx, targetId) : null;
      if (drag.mode === 'new') {
        const preview = previewNew(drag.sourceBox, v, targetBox);
        drag.start = preview.start;
        drag.end = preview.end;
      } else {
        const preview = previewRetarget(drag.fixedBox, drag.end, v, targetBox);
        drag.start = preview.start;
        drag.endPoint = preview.end;
      }
      drag.hovered = targetBox?.id ?? null;
    },

    onPointerUp(e, ctx) {
      if (!drag) return;
      const finished = drag;
      drag = null;
      (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
      if (!finished.hovered) return;
      if (finished.mode === 'new') {
        ctx.dispatch({ kind: 'addEdge', source: finished.sourceId, target: finished.hovered });
      } else {
        options.onRetarget?.(finished.connectorId, finished.end, finished.hovered);
      }
    },

    onKeyDown(e) {
      if (e.key !== 'Escape' || !drag) return;
      drag = null;
      e.preventDefault();
    },

    onPointerCancel() {
      drag = null;
    },

    renderOverlay(): JSX.Element | null {
      if (!drag) return null;
      const a = drag.start;
      const b = drag.mode === 'new' ? drag.end : drag.endPoint;
      // A new connector is straight until its author picks another route.
      const routing = (drag.mode === 'retarget' && drag.routing) || 'straight';
      return createElement(
        'g',
        { key: 'drawing-connect-preview' },
        createElement('path', {
          d: connectorPath(routing, a, b),
          className: 'squisq-scene-connect-preview',
          fill: 'none',
        }),
        createElement('circle', {
          cx: b.x,
          cy: b.y,
          r: 4,
          className: 'squisq-scene-connect-preview',
        }),
      );
    },
  };
}
