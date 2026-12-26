/**
 * Scene — the editing surface used by diagrams, layouts, and drawings.
 *
 * Owns the viewport (pan/zoom), the selection state, and the active
 * tool. Tools are plain `SceneTool` objects that respond to pointer/
 * keyboard events via the `SceneToolContext` the Scene constructs. Hosts
 * (DiagramCanvas, LayoutAdapter, DrawingAdapter) sit outside the Scene and
 * translate `SceneCommand`s into domain edits (markdown attrs, Tiptap
 * mutations, etc).
 *
 * The Scene is deliberately small — most of the logic lives in the hooks
 * (pan/zoom, hit-test) and the tools (interaction rules).
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Layer } from '@bendyline/squisq/schemas';
import type { SceneCommand } from './commands/SceneCommand';
import type { SceneInteractionState, SceneTool, SceneToolContext } from './tools/SceneTool';
import { useScenePanZoom } from './hooks/useScenePanZoom';
import { useZoomWheel } from './hooks/useZoomWheel';
import { useSceneHitTest, layerBounds, type HitTestable } from './hooks/useSceneHitTest';
import { SceneViewport } from './SceneViewport';
import { SceneSelection, type ResizeCorner } from './SceneSelection';
import { getActiveMoveOffset, getActiveResize, beginHandleDrag } from './tools/SelectTool';
import { RenderLayer } from './layers/renderLayer';
import { useSceneTextEditing } from './text/useSceneTextEditing';
import { SceneTextOverlay } from './text/SceneTextOverlay';
import type { SceneTextEditConfig } from './text/sceneTextConfig';
import { SceneViewControls } from './SceneViewControls';

export interface SceneProps {
  /** Viewport size in viewport units. Layers render in this coordinate space. */
  viewport: { width: number; height: number };
  /** Layers, back-to-front. Identity changes trigger re-render. */
  layers: readonly Layer[];
  /** Available tools. The first is active when `activeToolId` names none of them. */
  tools: readonly SceneTool[];
  activeToolId: string;
  /** Called when a shortcut or a tool switches to another tool. */
  onActiveToolIdChange: (id: string) => void;
  /** Called when a tool issues a command. */
  onCommand: (cmd: SceneCommand) => void;
  /** Called when the layer selection changes (lets a host drive a properties panel). */
  onSelectionChange?: (selectedIds: ReadonlySet<string>) => void;
  /**
   * Change this to clear the selection. A host does so when its own control
   * deletes the selected layers: a survivor may take over one of their ids.
   */
  selectionEpoch?: number;
  /**
   * Optional renderer for non-Layer content (e.g. diagram edges, in-flight
   * connection preview). Receives the same SceneToolContext the tools do.
   * Rendered behind the layer pass so edges sit below cards.
   */
  renderExtras?: (ctx: SceneToolContext) => ReactNode;
  /**
   * Optional follower relationship — given a layer id, return the id of
   * the layer it "follows" (or null when independent). A follower
   * receives the same live drag/resize transform as its owner, so a
   * decorative pair (e.g. a diagram node's card + label) moves together
   * even though only one is selectable. Pure visual sugar — selection
   * state itself is unaffected.
   */
  layerFollows?: (layerId: string) => string | null;
  /** When true, render the corner maximize toggle. */
  showMaximize?: boolean;
  maximized?: boolean;
  onToggleMaximize?: () => void;
  /** Show the shared diagram zoom and fit controls. */
  showViewControls?: boolean;
  /**
   * Enables the shared inline text editor. When provided, double-clicking a
   * (resolvable) layer opens a Tiptap overlay over it. The host supplies
   * read/commit per its persistence model. Omit to disable text editing.
   */
  textEditing?: SceneTextEditConfig;
  /**
   * Called when content is dropped onto the canvas via HTML5 drag-and-drop
   * (e.g. a placeholder dragged from the template designer's palette).
   * `point` is in viewport coordinates — already through the pan/zoom
   * transform — so callers can build a layer at the drop location. When
   * omitted, the canvas accepts no drops.
   */
  onDrop?: (e: React.DragEvent<SVGSVGElement>, point: { x: number; y: number }) => void;
}

/** How far beside a thin line a press still lands on it. */
const HIT_REACH_PX = 6;

export function Scene(props: SceneProps) {
  const {
    viewport,
    layers,
    tools,
    activeToolId: activeId,
    onActiveToolIdChange: setActiveTool,
    onCommand,
    onSelectionChange,
    selectionEpoch,
    renderExtras,
    layerFollows,
    showMaximize,
    maximized,
    onToggleMaximize,
    showViewControls = false,
    textEditing,
    onDrop,
  } = props;

  // Inline text editing (double-click a layer → Tiptap overlay).
  const textEdit = useSceneTextEditing(textEditing);

  const activeTool = useMemo(
    () => tools.find((t) => t.id === activeId) ?? tools[0],
    [tools, activeId],
  );

  // ── Pan/zoom + selection ────────────────────────────────────
  const panZoom = useScenePanZoom();
  const { fitBox, zoomAt } = panZoom;
  const [viewMode, setViewMode] = useState<'fit' | 'manual'>('fit');
  const [selection, setSceneSelection] = useState<ReadonlySet<string>>(() => new Set());
  const { hit } = useSceneHitTest();
  const interaction = useRef<SceneInteractionState>({}).current;

  // Surface selection in the originating interaction rather than a passive
  // effect. Detached editor roots can then update their toolbar without
  // forcing a flush from inside another component's lifecycle.
  const setSelection = useCallback(
    (ids: Iterable<string>) => {
      const next = new Set(ids);
      setSceneSelection(next);
      onSelectionChange?.(next);
    },
    [onSelectionChange],
  );

  const seenEpoch = useRef(selectionEpoch);
  useLayoutEffect(() => {
    if (seenEpoch.current === selectionEpoch) return;
    seenEpoch.current = selectionEpoch;
    setSelection([]);
  }, [selectionEpoch, setSelection]);

  // ── Hit-test cache ──────────────────────────────────────────
  const hitItems: HitTestable[] = useMemo(() => {
    const out: HitTestable[] = [];
    for (const layer of layers) {
      const bounds = layerBounds(layer, viewport);
      if (!bounds) continue;
      out.push({ id: layer.id, bounds });
    }
    return out;
  }, [layers, viewport]);

  // ── Tool context ────────────────────────────────────────────
  const ctx: SceneToolContext = useMemo(
    () => ({
      interaction,
      transform: panZoom.transform,
      selection,
      hitItems,
      screenToViewport: panZoom.screenToViewport,
      viewportToScreen: panZoom.viewportToScreen,
      hit: (p) => hit(p, hitItems, HIT_REACH_PX / panZoom.transform.scale),
      setSelection,
      dispatch: onCommand,
      setActiveTool,
      beginTextEdit: textEdit.begin,
    }),
    [
      panZoom.transform,
      panZoom.screenToViewport,
      panZoom.viewportToScreen,
      selection,
      setSelection,
      hitItems,
      hit,
      onCommand,
      setActiveTool,
      textEdit.begin,
      interaction,
    ],
  );
  // Mirror ctx in a ref so root keyboard handlers read the latest selection
  // without re-binding on every selection change.
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  // ── Pointer dispatch ────────────────────────────────────────
  const containerRef = useRef<SVGSVGElement>(null);
  const isPanning = useRef(false);
  const panLast = useRef<{ x: number; y: number } | null>(null);

  useZoomWheel(containerRef, (e) => {
    const rect = (e.currentTarget as Element).getBoundingClientRect();
    // Negative deltaY = wheel up = zoom in.
    const factor = Math.exp(-e.deltaY * 0.0015);
    setViewMode('manual');
    zoomAt(factor, e.clientX - rect.left, e.clientY - rect.top);
  });

  // Gesture state belongs to this Scene instance and lives outside React's
  // render cycle. Bump `dragTick` while a pointer gesture is active so its
  // live drag/resize preview is visible.
  const [, setDragTick] = useState(0);
  const pointerActive = useRef(false);
  const bumpTick = useCallback(() => setDragTick((t) => t + 1), []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      // Focus the SVG so it can receive keyboard events (Delete, Escape,
      // tool shortcuts).
      (e.currentTarget as SVGSVGElement).focus({ preventScroll: true });
      // Middle-button or Alt-modified drag → pan, regardless of tool.
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        setViewMode('manual');
        isPanning.current = true;
        panLast.current = { x: e.clientX, y: e.clientY };
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
        e.preventDefault();
        return;
      }
      pointerActive.current = true;
      activeTool?.onPointerDown?.(e, ctxRef.current);
      bumpTick();
    },
    [activeTool, bumpTick],
  );

  const handlePointerCancel = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      pointerActive.current = false;
      isPanning.current = false;
      panLast.current = null;
      interaction.selectDrag = undefined;
      interaction.connect = undefined;
      activeTool?.onPointerCancel?.();
      (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
      bumpTick();
    },
    [interaction, activeTool, bumpTick],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (isPanning.current && panLast.current) {
        const dx = e.clientX - panLast.current.x;
        const dy = e.clientY - panLast.current.y;
        panLast.current = { x: e.clientX, y: e.clientY };
        panZoom.panBy(dx, dy);
        return;
      }
      // A press that is not captured can be released outside, unseen.
      if (pointerActive.current && e.buttons === 0) handlePointerCancel(e);
      activeTool?.onPointerMove?.(e, ctxRef.current);
      if (pointerActive.current) bumpTick();
    },
    [activeTool, panZoom, bumpTick, handlePointerCancel],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      pointerActive.current = false;
      if (isPanning.current) {
        isPanning.current = false;
        panLast.current = null;
        (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
        return;
      }
      activeTool?.onPointerUp?.(e, ctxRef.current);
      // A cancelled/no-op drop has no host update to clear its preview.
      bumpTick();
    },
    [activeTool, bumpTick],
  );

  useEffect(
    () => () => {
      interaction.selectDrag = undefined;
      interaction.connect = undefined;
    },
    [interaction],
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      activeTool?.onDoubleClick?.(e, ctxRef.current);
    },
    [activeTool],
  );

  // ── Drag-and-drop (palette → canvas) ────────────────────────
  // HTML5 DnD is independent of the pointer-event tool pipeline; the
  // browser suppresses pointer events during a drag, so there's no
  // conflict with the active tool. We only enable it when a host wires
  // `onDrop`, and we translate the drop point into viewport coordinates
  // (through the live pan/zoom transform) before handing it back.
  const handleDragOver = useCallback(
    (e: React.DragEvent<SVGSVGElement>) => {
      if (!onDrop) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    [onDrop],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<SVGSVGElement>) => {
      if (!onDrop) return;
      e.preventDefault();
      const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      onDrop(e, panZoom.screenToViewport(sx, sy));
    },
    [onDrop, panZoom],
  );

  // ── Keyboard handling ──────────────────────────────────────
  // We make the SVG focusable (tabIndex=-1, set in SceneViewport) and
  // focus it on pointer-down. Keydown listeners on the SVG only fire
  // when it has focus — that keeps us from hijacking Delete in
  // surrounding form fields or the parent ProseMirror editor.
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const onKey = (e: KeyboardEvent) => {
      // While a text overlay is open it owns the keyboard — don't let tool
      // shortcuts / Delete fire against the canvas.
      if (textEdit.activeRef.current) return;
      // Tool shortcuts (single-letter, no modifier).
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
        const shortcut = e.key.toLowerCase();
        const match = tools.find((t) => t.shortcut === shortcut);
        if (match) {
          setActiveTool(match.id);
          e.preventDefault();
          return;
        }
      }
      // Tool keydown (Delete, Escape, etc.).
      activeTool?.onKeyDown?.(e, ctxRef.current);
      if (e.defaultPrevented) bumpTick();
    };
    root.addEventListener('keydown', onKey);
    return () => root.removeEventListener('keydown', onKey);
  }, [tools, activeTool, setActiveTool, textEdit.activeRef, bumpTick]);

  // ── Responsive fit ──────────────────────────────────────────
  const [containerSize, setContainerSize] = useState<{ width: number; height: number } | null>(
    null,
  );

  useLayoutEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize({ width: rect.width, height: rect.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const contentBox = useMemo(() => {
    if (hitItems.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const it of hitItems) {
      if (it.bounds.x < minX) minX = it.bounds.x;
      if (it.bounds.y < minY) minY = it.bounds.y;
      if (it.bounds.x + it.bounds.width > maxX) maxX = it.bounds.x + it.bounds.width;
      if (it.bounds.y + it.bounds.height > maxY) maxY = it.bounds.y + it.bounds.height;
    }
    if (!Number.isFinite(minX)) return null;
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }, [hitItems]);

  const fitContent = useCallback(() => {
    if (!containerSize || !contentBox) return;
    fitBox(contentBox, containerSize, 40, 1);
  }, [containerSize, contentBox, fitBox]);

  useEffect(() => {
    if (viewMode === 'fit') fitContent();
  }, [fitContent, viewMode]);

  const adjustZoom = useCallback(
    (factor: number) => {
      setViewMode('manual');
      if (!containerSize) return;
      zoomAt(factor, containerSize.width / 2, containerSize.height / 2);
    },
    [containerSize, zoomAt],
  );

  const activateFit = useCallback(() => {
    setViewMode('fit');
    fitContent();
  }, [fitContent]);

  // ── Render ──────────────────────────────────────────────────
  const liveOffset = activeId === 'select' ? getActiveMoveOffset(interaction) : null;
  const liveResize = activeId === 'select' ? getActiveResize(interaction) : null;
  const showSelectionHandles = activeTool?.hideSelectionHandles !== true;

  // Per-layer transform applied during an in-flight drag or resize so
  // the user sees the layer move/stretch in real time, not just on commit.
  // A layer is "active" for transform purposes if it's directly selected,
  // OR if it follows a directly-selected layer via `layerFollows`.
  const wrapperFor = (layer: Layer): { transform?: string } => {
    const followsId = layerFollows?.(layer.id) ?? null;
    const ownerId = selection.has(layer.id)
      ? layer.id
      : followsId && selection.has(followsId)
        ? followsId
        : null;
    if (!ownerId) return {};
    if (liveResize && liveResize.layerId === ownerId) {
      const bounds = hitItems.find((it) => it.id === ownerId)?.bounds;
      if (!bounds) return {};
      const sx = bounds.width > 0 ? liveResize.bounds.width / bounds.width : 1;
      const sy = bounds.height > 0 ? liveResize.bounds.height / bounds.height : 1;
      const tx = liveResize.bounds.x - bounds.x * sx;
      const ty = liveResize.bounds.y - bounds.y * sy;
      return { transform: `matrix(${sx} 0 0 ${sy} ${tx} ${ty})` };
    }
    if (liveOffset) return { transform: `translate(${liveOffset.dx} ${liveOffset.dy})` };
    return {};
  };

  // A text box's font size is independent of its box size — a wide box exists
  // precisely so a small caption can left/center/right-align within it. So
  // when a text box is directly resized we reshape the box and re-align its
  // text at the *unchanged* font, rather than scaling the glyphs with the box
  // (the generic matrix path in `wrapperFor`, which would stretch the text and
  // then snap it back to its real size on commit). Returns a clone positioned
  // at the live-resize box, or null when `layer` isn't a text box being
  // directly resized. Follower labels (drawing/diagram, whose font is derived
  // from box height) are resized via their shape, not directly, so they never
  // match here and keep the scale-with-box preview.
  const liveResizedTextBox = (layer: Layer): Layer | null => {
    if (!liveResize || liveResize.layerId !== layer.id || layer.type !== 'text') return null;
    const b = liveResize.bounds;
    return {
      ...layer,
      position: {
        ...layer.position,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        anchor: 'top-left',
      },
    };
  };

  const handleHandlePointerDown = (
    e: React.PointerEvent<SVGElement>,
    corner: ResizeCorner,
    id: string,
  ) => {
    const bounds = hitItems.find((it) => it.id === id)?.bounds;
    if (!bounds) return;
    const root = containerRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const startV = panZoom.screenToViewport(sx, sy);
    beginHandleDrag({ layerId: id, corner, startV, startBounds: bounds }, interaction);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    // Mark a gesture as active so the Scene's pointer-move handler
    // triggers re-renders for the live resize preview.
    pointerActive.current = true;
    bumpTick();
    e.stopPropagation();
  };

  return (
    <div className="squisq-scene-root">
      <SceneViewport
        ref={containerRef}
        width={containerSize?.width ?? viewport.width}
        height={containerSize?.height ?? viewport.height}
        transform={panZoom.transform}
        cursor={activeTool?.cursor}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onDoubleClick={handleDoubleClick}
        onDragOver={onDrop ? handleDragOver : undefined}
        onDrop={onDrop ? handleDrop : undefined}
      >
        {/* Extras (e.g. diagram edges) render behind the layers so the
            cards visually clip edge endpoints. */}
        {renderExtras && <g className="squisq-scene-extras">{renderExtras(ctx)}</g>}
        {/* Layers — the Scene wraps each in a transformable <g> so a
            selected layer can show a live drag/resize preview without
            requiring the host to know about drag state. */}
        {layers.map((layer) => {
          const layerClassName = `squisq-scene-layer squisq-scene-layer--${layer.type}`;
          // Text boxes reshape (font-fixed) rather than scale during resize;
          // everything else stretches via the group transform.
          const resizedText = liveResizedTextBox(layer);
          if (resizedText) {
            return (
              <g key={layer.id} className={layerClassName} data-layer-id={layer.id}>
                <RenderLayer layer={resizedText} viewport={viewport} />
              </g>
            );
          }
          return (
            <g
              key={layer.id}
              className={layerClassName}
              data-layer-id={layer.id}
              {...wrapperFor(layer)}
            >
              <RenderLayer layer={layer} viewport={viewport} />
            </g>
          );
        })}
        <SceneSelection
          selection={selection}
          hitItems={hitItems}
          scale={panZoom.transform.scale}
          liveOffset={liveOffset}
          liveResize={liveResize}
          onHandlePointerDown={showSelectionHandles ? handleHandlePointerDown : undefined}
        />
        {activeTool?.renderOverlay?.(ctx)}
      </SceneViewport>
      {showViewControls && (
        <SceneViewControls
          scale={panZoom.transform.scale}
          fit={viewMode === 'fit'}
          onZoomOut={() => adjustZoom(1 / 1.2)}
          onZoomIn={() => adjustZoom(1.2)}
          onFit={activateFit}
        />
      )}
      {showMaximize && onToggleMaximize && (
        <button
          type="button"
          className="squisq-scene-maximize-btn"
          onClick={onToggleMaximize}
          title={maximized ? 'Exit fullscreen (Esc)' : 'Maximize'}
        >
          {maximized ? '✕' : '⛶'}
        </button>
      )}
      {/* Inline text editor overlay (HTML over the SVG). Renders only once
          the edited layer exists in `layers` (tolerates new-text timing). */}
      {textEditing &&
        textEdit.editingId &&
        (() => {
          const layer = layers.find((l) => l.id === textEdit.editingId);
          if (!layer) return null;
          return (
            <SceneTextOverlay
              config={textEditing}
              layer={layer}
              editableId={textEdit.editingId}
              viewport={viewport}
              transform={panZoom.transform}
              viewportToScreen={panZoom.viewportToScreen}
              container={containerSize}
              onClose={textEdit.close}
            />
          );
        })()}
    </div>
  );
}
