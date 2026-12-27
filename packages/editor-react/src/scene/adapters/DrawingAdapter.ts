/**
 * DrawingAdapter — edit a `{[drawing]}` block as semantic markdown.
 *
 * Read direction:  child `{[shape …]}` headings → `computeDrawingLayout` →
 *                  Scene layers + connector edges.
 * Write direction: SceneCommand → `drawingCommands` (insert/update/delete
 *                  shape & connector headings).
 *
 * This is the drawing counterpart to `DiagramAdapter` — same seam
 * (`LayoutAdapterResult`), richer shape vocabulary, resizable shapes, and
 * connector create / select / delete / re-target.
 */

import { useCallback, useEffect, useMemo, useRef, useState, createElement } from 'react';
import type { ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import type { Layer, Block } from '@bendyline/squisq/schemas';
import { computeDrawingLayout } from '@bendyline/squisq/doc';
import type { SceneCommand, SceneEdge } from '../commands/SceneCommand';
import type { SceneTool, SceneToolContext } from '../tools/SceneTool';
import { SelectTool } from '../tools/SelectTool';
import { createPathTool } from '../tools/PathTool';
import { createTextTool } from '../tools/TextTool';
import { createDrawingConnectTool } from '../tools/DrawingConnectTool';
import { createDrawShapeTool } from '../tools/createDrawShapeTool';
import {
  shapesToSceneLayers,
  shapeBoxes,
  drawingLayerFollows,
  shapeIdFromLayerId,
  isPrimaryShapeLayer,
  type ShapeBox,
} from '../layers/shapeLayers';
import { DiagramEdges } from '../layers/DiagramEdges';
import { edgeEndpoints } from '../layers/edgeGeometry';
import { placeShape } from '../paths/placeShape';
import {
  addShape,
  setShapeParams,
  setConnectorStyle,
  removeShapes,
  renameShape,
  addConnector,
  removeConnector,
  retargetConnector,
  listDrawingChildren,
} from '../commands/drawingCommands';
import type { LayoutAdapterResult } from './LayoutAdapter';
import { nodeAtOrNull } from '../nodeAtOrNull';

/** Connector styling fields the properties panel can set. */
export interface ConnectorStyleInput {
  startStyle?: string;
  endStyle?: string;
  lineStyle?: string;
  routing?: string;
}

/**
 * The drawing adapter's result extends the base scene-adapter contract with
 * handles the host (SceneBlockWidget) uses to drive the shape palette and
 * properties panel.
 */
export interface DrawingAdapterResult extends LayoutAdapterResult {
  /** Set the kind the draw tool will place next (the ShapePalette → canvas). */
  setPendingKind: (kind: string | null) => void;
  /** The currently-selected connector id, if any. */
  selectedEdgeId: string | null;
  /** The currently-selected connector, if any. */
  selectedEdge: SceneEdge | null;
  /** Deselect the connector: a drawing has one selection, shapes or a connector. */
  clearSelectedEdge: () => void;
  /** Update a connector's end/line/routing styles. */
  setConnectorStyle: (id: string, style: ConnectorStyleInput) => void;
  /** Update a shape's style param (fill/stroke/etc.); empty value clears it. */
  setShapeParam: (id: string, key: string, value: string) => void;
}

/** Hit radius (screen pixels) for grabbing a selected connector's endpoint. */
const ENDPOINT_HIT_RADIUS = 18;
/** A new text shape: big enough to type a few words in. */
const TEXT_SIZE = { width: 160, height: 34 };

export function useDrawingAdapter(editor: Editor, headingPos: number): DrawingAdapterResult {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const onUpdate = () => setVersion((v) => v + 1);
    editor.on('transaction', onUpdate);
    return () => {
      editor.off('transaction', onUpdate);
    };
  }, [editor]);

  // ── Read: child headings → shapes + connectors ────────────────
  const node = nodeAtOrNull(editor.state.doc, headingPos);
  const children = node ? listDrawingChildren(editor, headingPos) : [];
  const blocks: Block[] = children.map((c) => ({
    id: c.id,
    startTime: 0,
    duration: 0,
    audioSegment: 0,
    x: c.meta.x,
    y: c.meta.y,
    connectsTo: c.meta.connectsTo,
    ...(c.kind ? { template: c.kind } : {}),
    ...(Object.keys(c.params).length > 0 ? { templateOverrides: c.params } : {}),
    ...(c.text ? { title: c.text } : {}),
  }));
  const layout = computeDrawingLayout(blocks);
  const layers: Layer[] = shapesToSceneLayers(layout.shapes);
  const boxes: ShapeBox[] = shapeBoxes(layout.shapes);
  const edges: SceneEdge[] = layout.connectors.map((c) => ({
    id: c.id,
    source: c.from,
    target: c.to,
    ...(c.label ? { label: c.label } : {}),
    startMarker: c.startMarker,
    endMarker: c.endMarker,
    ...(c.dasharray ? { dasharray: c.dasharray } : {}),
    routing: c.routing,
  }));

  // ── Connector selection state ─────────────────────────────────
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  // The shape kind the draw tool will place next (set by the ShapePalette).
  // Defaults to rectangle so the toolbar "Shape" tool works before any pick.
  const pendingKindRef = useRef<string | null>('rectangle');
  const setPendingKind = useCallback((kind: string | null) => {
    pendingKindRef.current = kind;
  }, []);

  // Mirror the live read in a ref so the memoized connect tool + keyboard
  // handler always see current edges/boxes/selection without re-binding.
  const dataRef = useRef({ edges, boxes, selectedEdgeId, headingPos });
  dataRef.current = { edges, boxes, selectedEdgeId, headingPos };

  // Drop a stale selection when its edge disappears (e.g. a shape removed).
  useEffect(() => {
    if (selectedEdgeId && !edges.some((e) => e.id === selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [edges, selectedEdgeId]);

  const clearSelectedEdge = useCallback(() => setSelectedEdgeId(null), []);

  const removeSelectedEdge = useCallback((): boolean => {
    const { selectedEdgeId: sel, headingPos: pos } = dataRef.current;
    if (!sel || !removeConnector(editor, pos, sel)) return false;
    setSelectedEdgeId(null);
    return true;
  }, [editor]);

  // ── Connect tool: create new edges + re-target a selected edge ──
  const endpointAt = useCallback((point: { x: number; y: number }, scale: number) => {
    const { edges: liveEdges, boxes: liveBoxes, selectedEdgeId: sel } = dataRef.current;
    if (!sel) return null;
    const edge = liveEdges.find((ed) => ed.id === sel);
    if (!edge) return null;
    const ep = edgeEndpoints(liveBoxes, edge.source, edge.target);
    if (!ep) return null;
    const reach = ENDPOINT_HIT_RADIUS / scale;
    const { id: connectorId, routing } = edge;
    if (within(ep.start, point, reach))
      return { connectorId, end: 'from' as const, fixedShapeId: edge.target, routing };
    if (within(ep.end, point, reach))
      return { connectorId, end: 'to' as const, fixedShapeId: edge.source, routing };
    return null;
  }, []);

  const onRetarget = useCallback(
    (connectorId: string, end: 'from' | 'to', newTargetId: string) => {
      retargetConnector(editor, dataRef.current.headingPos, connectorId, end, newTargetId);
    },
    [editor],
  );

  const onDrawShape = useCallback(
    (kind: string, b: { x: number; y: number; width: number; height: number }) => {
      const pos = dataRef.current.headingPos;
      const id = nextShapeId(editor, pos, kind);
      addShape(editor, pos, id, kind, {
        x: String(Math.round(b.x)),
        y: String(Math.round(b.y)),
        width: String(Math.round(b.width)),
        height: String(Math.round(b.height)),
      });
    },
    [editor],
  );

  const placeText = useCallback(
    (at: { x: number; y: number }) => {
      const pos = dataRef.current.headingPos;
      const id = nextShapeId(editor, pos, 'text');
      const params = posParams({ ...at, ...TEXT_SIZE });
      addShape(editor, pos, id, 'text', params, 'Text');
      return `dshape-${id}`;
    },
    [editor],
  );

  // Tools: Select, the kind-driven draw tool (the ShapePalette switches its
  // kind; defaults to rectangle), freehand Pen, Text, and Connect. Specific
  // rect/circle/line buttons are folded into the palette + draw tool.
  // Every one of them deletes the selected connector: which tool is active
  // does not change what is selected.
  const tools: SceneTool[] = useMemo(
    () =>
      [
        SelectTool,
        createDrawShapeTool({ getKind: () => pendingKindRef.current, onDraw: onDrawShape }),
        createPathTool(),
        createTextTool({ place: placeText }),
        createDrawingConnectTool({ endpointAt, onRetarget }),
      ].map((tool) => ({
        ...tool,
        onKeyDown(e: KeyboardEvent, ctx: SceneToolContext) {
          const isDelete = e.key === 'Delete' || e.key === 'Backspace';
          if (isDelete && ctx.selection.size === 0 && removeSelectedEdge()) e.preventDefault();
          else tool.onKeyDown?.(e, ctx);
        },
      })),
    [endpointAt, onRetarget, onDrawShape, placeText, removeSelectedEdge],
  );

  const renderExtras = useCallback((ctx: SceneToolContext): ReactNode => {
    const { edges: liveEdges, boxes: liveBoxes, selectedEdgeId: sel } = dataRef.current;
    return createElement(DiagramEdges, {
      nodes: liveBoxes,
      edges: liveEdges,
      variant: 'straight',
      selectedId: sel,
      scale: ctx.transform.scale,
      onEdgeClick: (edge: SceneEdge) => {
        ctx.setSelection([]);
        setSelectedEdgeId(edge.id);
      },
    });
  }, []);

  // ── Write: SceneCommand → drawing heading commands ─────────────
  const dispatch = (cmd: SceneCommand) => {
    switch (cmd.kind) {
      case 'moveLayer':
      case 'resizeLayer': {
        if (!isPrimaryShapeLayer(cmd.id)) return; // label moves duplicate the shape move
        const id = shapeIdFromLayerId(cmd.id);
        const shape = layout.shapes.find((s) => s.id === id);
        if (id && shape) setShapeParams(editor, headingPos, id, placeShape(shape, cmd, shape.d));
        return;
      }
      case 'addLayer': {
        const shape = layerToShape(cmd.layer);
        const id = nextShapeId(editor, headingPos, shape.kind);
        addShape(editor, headingPos, id, shape.kind, shape.params, shape.label);
        return;
      }
      case 'removeLayer': {
        const id = shapeIdFromLayerId(cmd.id);
        if (id) removeShapes(editor, headingPos, [id]);
        return;
      }
      case 'renameLayer': {
        const id = shapeIdFromLayerId(cmd.id);
        if (id) renameShape(editor, headingPos, id, cmd.label);
        return;
      }
      case 'setLayerText': {
        // Drawing labels persist as heading text (markdown inline marks);
        // the rich `html` is not stored separately.
        const id = shapeIdFromLayerId(cmd.id);
        if (id) renameShape(editor, headingPos, id, cmd.text);
        return;
      }
      case 'setLayerAttr':
        // Shape styles go through `setShapeParam`.
        return;
      case 'addEdge': {
        const id = nextShapeId(editor, headingPos, 'edge');
        addConnector(editor, headingPos, id, cmd.source, cmd.target);
        return;
      }
      case 'removeEdge': {
        const id =
          cmd.id ?? edges.find((e) => e.source === cmd.source && e.target === cmd.target)?.id;
        if (id) removeConnector(editor, headingPos, id);
        return;
      }
      case 'batch': {
        const removed: string[] = [];
        for (const c of cmd.commands) {
          const id = c.kind === 'removeLayer' ? shapeIdFromLayerId(c.id) : null;
          if (id) removed.push(id);
          else dispatch(c);
        }
        removeShapes(editor, headingPos, removed);
        return;
      }
    }
    const _exhaustive: never = cmd;
    void _exhaustive;
  };

  return {
    layers,
    tools,
    dispatch,
    layerFollows: drawingLayerFollows,
    renderExtras,
    setPendingKind,
    selectedEdgeId,
    selectedEdge: edges.find((e) => e.id === selectedEdgeId) ?? null,
    clearSelectedEdge,
    setConnectorStyle: (id, style) => {
      setConnectorStyle(editor, headingPos, id, style);
    },
    setShapeParam: (id, key, value) => {
      setShapeParams(editor, headingPos, id, { [key]: value });
    },
  };
}

// ============================================
// Layer ↔ shape mapping
// ============================================

interface ShapeWrite {
  kind: string;
  params: Record<string, string>;
  label: string;
}

/** Map a tool-produced Layer to a `{[shape …]}` heading's kind + params + label. */
function layerToShape(layer: Layer): ShapeWrite {
  const params = posParams(layer.position);
  if (layer.type === 'path') {
    const c = layer.content;
    params.d = c.d;
    if (c.stroke) params.stroke = c.stroke;
    if (c.strokeWidth != null) params.strokeWidth = String(c.strokeWidth);
    if (c.fill) params.fill = c.fill;
    return { kind: 'path', params, label: '' };
  }
  if (layer.type === 'text') {
    return { kind: 'text', params, label: layer.content.text };
  }
  // Unknown layer types degrade to a rectangle outline.
  return { kind: 'rectangle', params, label: '' };
}

/** Pull numeric x/y/width/height out of a Layer position into string params. */
function posParams(pos: Layer['position']): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof pos.x === 'number') out.x = String(Math.round(pos.x));
  if (typeof pos.y === 'number') out.y = String(Math.round(pos.y));
  if (typeof pos.width === 'number') out.width = String(Math.round(pos.width));
  if (typeof pos.height === 'number') out.height = String(Math.round(pos.height));
  return out;
}

/** A fresh, unique heading id for a new shape or connector, e.g. `rect-1`, `edge-2`. */
function nextShapeId(editor: Editor, parentPos: number, kind: string): string {
  const used = new Set(listDrawingChildren(editor, parentPos).map((c) => c.id));
  const prefix =
    kind === 'rectangle' ? 'rect' : kind.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'shape';
  let i = 1;
  let id = `${prefix}-${i}`;
  while (used.has(id)) id = `${prefix}-${++i}`;
  return id;
}

function within(a: { x: number; y: number }, b: { x: number; y: number }, reach: number): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= reach;
}
