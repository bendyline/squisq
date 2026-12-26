/**
 * DiagramCanvas — thin wrapper around the Squisq Scene engine.
 *
 * Translates between the diagram's command vocabulary (which the host,
 * `AsciiDiagramWidget`, writes into the ASCII fence) and the Scene's
 * generic SceneCommand vocabulary. The Scene itself owns viewport
 * pan/zoom, selection, hit-testing, and tool dispatch.
 *
 * Diagram nodes are rendered as synthetic card+label Layer pairs
 * (`nodeCard.tsx`) so what you see in the editor is the same Layer
 * schema the SSR `diagramBlock.ts` template emits. Edges are drawn by
 * `<DiagramEdges>` as a separate background layer.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Scene,
  buildDiagramScene,
  nodeIdFromCardLayerId,
  labelLayerIdForCard,
  diagramLayerFollows,
  DiagramEdges,
  SelectTool,
  createConnectTool,
  type ConnectionAnchors,
  type SceneCommand,
} from '../scene';
import type { SceneTextEditConfig } from '../scene/text/sceneTextConfig';
import type { SceneTextChannel } from '../scene/text/sceneTextChannel';
import { markdownToTiptap } from '../tiptapBridge';
import type { DiagramNode, DiagramEdge } from './types';
import { DIAGRAM_VIEWPORT } from './diagramConstants';

export type DiagramCommand =
  | { kind: 'moveNode'; nodeId: string; x: number; y: number }
  | {
      kind: 'resizeNode';
      nodeId: string;
      width: number;
      height: number;
      x?: number;
      y?: number;
    }
  | { kind: 'addConnection'; source: string; target: string; type?: string }
  | { kind: 'removeConnection'; source: string; target: string; type?: string }
  | { kind: 'renameNode'; nodeId: string; newLabel: string }
  | { kind: 'addNode'; x: number; y: number }
  | { kind: 'removeNode'; nodeId: string }
  /** Re-place every node so connections flow one way (`down` unless told otherwise). */
  | { kind: 'autoArrange'; direction?: 'down' | 'right' }
  /** One edit over several nodes. Every id belongs to the diagram before the edit. */
  | { kind: 'batch'; commands: readonly DiagramCommand[] };

interface DiagramCanvasProps {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  onCommand: (cmd: DiagramCommand) => void;
  /** When true, render the maximize button. Click toggles `onToggleMaximize`. */
  showMaximize?: boolean;
  /** Whether the canvas is currently maximized (affects button icon). */
  maximized?: boolean;
  /** Callback when the maximize button is clicked. */
  onToggleMaximize?: () => void;
  /**
   * Active tool id, controlled by the host (AsciiDiagramWidget) so the tool
   * buttons can live in the shared toolbar above the canvas. Falls back
   * to internal state when omitted.
   */
  activeToolId?: string;
  onActiveToolIdChange?: (id: string) => void;
  /** Forwarded to the Scene so the host can drive a Delete action. */
  onSelectionChange?: (ids: ReadonlySet<string>) => void;
  /** Change this to clear the selection, e.g. after deleting the selected nodes. */
  selectionEpoch?: number;
  /** Per-editor toolbar bridge for detached scene roots. */
  textChannel?: SceneTextChannel;
  /**
   * Where a new connection between two nodes will be attached, so that the line
   * shown while drawing it is the one the edit leaves. The nearest ports without it.
   */
  connectionAnchors?: (source: string, target: string) => ConnectionAnchors | undefined;
}

/** The diagram edit a scene command asks for, or null when it asks for none. */
function toDiagramCommand(cmd: SceneCommand): DiagramCommand | null {
  switch (cmd.kind) {
    case 'moveLayer': {
      // Only the node-card layer carries the position; ignore drag
      // commits on the label layer (it'd duplicate the write).
      if (!cmd.id.startsWith('node-card-')) return null;
      const nodeId = nodeIdFromCardLayerId(cmd.id);
      return nodeId ? { kind: 'moveNode', nodeId, x: cmd.x, y: cmd.y } : null;
    }
    case 'addEdge':
      return { kind: 'addConnection', source: cmd.source, target: cmd.target };
    case 'removeEdge':
      return { kind: 'removeConnection', source: cmd.source, target: cmd.target };
    case 'removeLayer': {
      const nodeId = nodeIdFromCardLayerId(cmd.id);
      return nodeId ? { kind: 'removeNode', nodeId } : null;
    }
    case 'renameLayer': {
      const nodeId = nodeIdFromCardLayerId(cmd.id);
      return nodeId ? { kind: 'renameNode', nodeId, newLabel: cmd.label } : null;
    }
    case 'setLayerText': {
      // A node's label is text in the fence, so the rich `html` is dropped.
      const nodeId = nodeIdFromCardLayerId(cmd.id);
      return nodeId ? { kind: 'renameNode', nodeId, newLabel: cmd.text } : null;
    }
    case 'addLayer': {
      // On a diagram, adding a layer means adding a node at its position.
      const pos = cmd.layer.position;
      const x = typeof pos.x === 'number' ? pos.x : 0;
      const y = typeof pos.y === 'number' ? pos.y : 0;
      return { kind: 'addNode', x, y };
    }
    case 'resizeLayer': {
      if (!cmd.id.startsWith('node-card-')) return null;
      const nodeId = nodeIdFromCardLayerId(cmd.id);
      if (!nodeId) return null;
      return {
        kind: 'resizeNode',
        nodeId,
        width: cmd.width,
        height: cmd.height,
        ...(cmd.x !== undefined ? { x: cmd.x } : {}),
        ...(cmd.y !== undefined ? { y: cmd.y } : {}),
      };
    }
    case 'setLayerAttr':
      // Diagram nodes don't expose generic attr writes; renames go
      // through `renameLayer` and positions through move/resize.
      return null;
    case 'batch': {
      const commands = cmd.commands
        .map(toDiagramCommand)
        .filter((c): c is DiagramCommand => c !== null);
      return commands.length > 0 ? { kind: 'batch', commands } : null;
    }
  }
  const _exhaustive: never = cmd;
  void _exhaustive;
  return null;
}

export function DiagramCanvas({
  nodes: incomingNodes,
  edges: incomingEdges,
  onCommand,
  showMaximize = true,
  maximized = false,
  onToggleMaximize,
  activeToolId: controlledToolId,
  onActiveToolIdChange,
  onSelectionChange,
  selectionEpoch,
  textChannel,
  connectionAnchors,
}: DiagramCanvasProps) {
  const scene = useMemo(
    () => buildDiagramScene(incomingNodes, incomingEdges),
    [incomingNodes, incomingEdges],
  );
  // Track the active tool so we can keep selection when the user toggles
  // back to Select after using Connect. Controlled by the host when it
  // owns the shared toolbar; falls back to internal state otherwise.
  const [internalToolId, setInternalToolId] = useState<string>('select');
  const activeToolId = controlledToolId ?? internalToolId;
  const setActiveToolId = onActiveToolIdChange ?? setInternalToolId;

  const connectionAnchorsRef = useRef(connectionAnchors);
  connectionAnchorsRef.current = connectionAnchors;
  const tools = useMemo(
    () => [
      SelectTool,
      createConnectTool({ anchorsFor: (...ends) => connectionAnchorsRef.current?.(...ends) }),
    ],
    [],
  );

  // Translate generic SceneCommand → diagram-specific DiagramCommand,
  // then hand off to the host, which writes it into the fence.
  const handleSceneCommand = useCallback(
    (cmd: SceneCommand) => {
      const translated = toDiagramCommand(cmd);
      if (translated) onCommand(translated);
    },
    [onCommand],
  );

  // Edges render in the renderExtras callback so they sit behind the
  // node cards (which the Scene renders itself).
  const nodesForExtras = scene.nodes;
  const edgesForExtras = scene.edges;
  const renderExtras = useCallback(
    () => <DiagramEdges nodes={nodesForExtras} edges={edgesForExtras} />,
    [nodesForExtras, edgesForExtras],
  );

  // Inline label editing: double-click a node card to edit its label.
  // A label is text in the fence, so the editor is `inline` level. Refs
  // keep the config stable.
  const incomingNodesRef = useRef(incomingNodes);
  incomingNodesRef.current = incomingNodes;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const textConfig = useMemo<SceneTextEditConfig>(
    () => ({
      channel: textChannel,
      resolveEditableId: (id) => (nodeIdFromCardLayerId(id) ? id : null),
      // The card is what's edited; its label is what the text looks like.
      // A container's title sits at the top of the card, a node's label in
      // the middle.
      textStyle: (id) => {
        const { layers, nodes } = sceneRef.current;
        const label = layers.find((l) => l.id === labelLayerIdForCard(id));
        if (label?.type !== 'text') return undefined;
        const { fontSize, fontFamily, fontWeight, lineHeight, textAlign } = label.content.style;
        const nodeId = nodeIdFromCardLayerId(id);
        const container = nodes.find((n) => n.id === nodeId)?.kind === 'container';
        return {
          fontSize,
          fontFamily,
          fontWeight,
          lineHeight,
          textAlign,
          verticalAlign: container ? 'top' : 'middle',
        };
      },
      getHtml: (id) => {
        const nodeId = nodeIdFromCardLayerId(id);
        const node = incomingNodesRef.current.find((n) => n.id === nodeId);
        return markdownToTiptap(node?.data.label ?? '');
      },
      commit: (id, { text }) => {
        handleSceneCommand({ kind: 'renameLayer', id, label: text });
      },
      level: 'inline',
    }),
    [handleSceneCommand, textChannel],
  );

  return (
    <div className="squisq-diagram-canvas">
      <Scene
        viewport={DIAGRAM_VIEWPORT}
        layers={scene.layers}
        tools={tools}
        activeToolId={activeToolId}
        onActiveToolIdChange={setActiveToolId}
        onSelectionChange={onSelectionChange}
        selectionEpoch={selectionEpoch}
        onCommand={handleSceneCommand}
        renderExtras={renderExtras}
        layerFollows={diagramLayerFollows}
        showMaximize={showMaximize}
        maximized={maximized}
        onToggleMaximize={onToggleMaximize}
        showViewControls
        textEditing={textConfig}
      />
      {scene.nodes.length === 0 && (
        <DiagramEmptyState
          onAdd={() => {
            // Place the first node at the center of the viewport's
            // logical surface; the Scene's fit-on-mount keeps it visible.
            onCommand({
              kind: 'addNode',
              x: DIAGRAM_VIEWPORT.width / 2 - 90,
              y: DIAGRAM_VIEWPORT.height / 2 - 32,
            });
          }}
        />
      )}
    </div>
  );
}

function DiagramEmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="squisq-diagram-empty">
      <div className="squisq-diagram-empty-title">No diagram nodes yet</div>
      <div className="squisq-diagram-empty-hint">Click "+ Add first node" below.</div>
      <button type="button" className="squisq-diagram-empty-btn" onClick={onAdd}>
        + Add first node
      </button>
    </div>
  );
}
