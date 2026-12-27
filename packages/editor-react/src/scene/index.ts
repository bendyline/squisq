/**
 * Squisq Scene — the names the rest of this package takes from the 2D
 * editing engine. No package entry exports it.
 *
 * The Scene is an SVG surface for editing the same `Layer` schema Squisq
 * renders. Its adapters:
 *
 *   - DiagramAdapter (node + edge editing of ASCII diagram fences)
 *   - LayoutAdapter  (positioning a block's layers)
 *   - DrawingAdapter (free-form shapes, paths, text)
 */

export { Scene } from './Scene';

export type { SceneCommand } from './commands/SceneCommand';
export type { SceneTool } from './tools/SceneTool';

export { SelectTool } from './tools/SelectTool';
export { ConnectTool, createConnectTool, type ConnectionAnchors } from './tools/ConnectTool';
export { createPlaceTool } from './tools/PlaceTool';
export { createTokenTool, buildTokenLayer, type TokenKind } from './tools/TokenTool';

export {
  nodeIdFromCardLayerId,
  labelLayerIdForCard,
  diagramLayerFollows,
  NODE_WIDTH,
  NODE_HEIGHT,
} from './layers/nodeCard';
export { DiagramEdges } from './layers/DiagramEdges';

export { buildDiagramScene } from './adapters/DiagramAdapter';
