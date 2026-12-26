/**
 * DiagramAdapter — turn diagram nodes and edges into Scene layers and edges.
 * Read-only: `DiagramCanvas` maps scene commands back to diagram commands.
 */

import type { Layer } from '@bendyline/squisq/schemas';
import type { SceneEdge } from '../commands/SceneCommand';
import { nodesToCardLayers, type DiagramNodeDescriptor } from '../layers/nodeCard';
import type { DiagramNode, DiagramEdge } from '../../diagram/types';

export interface DiagramSceneData {
  layers: Layer[];
  edges: SceneEdge[];
  /** Diagram node descriptors (id, label, x, y). Useful for the ConnectTool overlay. */
  nodes: DiagramNodeDescriptor[];
}

/** Convert the canvas's nodes and edges into Scene's layer/edge vocabulary. */
export function buildDiagramScene(
  nodes: readonly DiagramNode[],
  edges: readonly DiagramEdge[],
): DiagramSceneData {
  const descriptors: DiagramNodeDescriptor[] = nodes.map((n) => ({
    id: n.id,
    label: n.data.label,
    x: n.position.x,
    y: n.position.y,
    ...(n.width != null ? { width: n.width } : {}),
    ...(n.height != null ? { height: n.height } : {}),
    ...(n.kind === 'container' ? { kind: 'container' as const } : {}),
  }));
  const layers = nodesToCardLayers(descriptors);
  const sceneEdges: SceneEdge[] = edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    ...(e.label ? { label: e.label } : {}),
    ...(e.directed === false ? { endMarker: 'none' as const } : {}),
    ...(e.sourceAnchor ? { sourceAnchor: e.sourceAnchor } : {}),
    ...(e.targetAnchor ? { targetAnchor: e.targetAnchor } : {}),
    ...(e.routing ? { routing: e.routing } : {}),
  }));
  return { layers, edges: sceneEdges, nodes: descriptors };
}
