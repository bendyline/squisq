/**
 * renderLayer — render a single Layer for the editor surface.
 *
 * Reuses the SSR layer components from `@bendyline/squisq-react` so what
 * the editor shows matches what the final block render produces. The
 * Scene already runs inside an SVG group with the viewport transform
 * applied, so the SSR components — which assume they're rendered inside
 * a `<svg>` with the viewport in user units — drop in unmodified.
 *
 * Editor decorations (the selection outline, drag handles) are NOT
 * rendered here. The Scene renders the SceneSelection overlay separately
 * so a layer's bounding rect can be highlighted without modifying the
 * layer's own DOM.
 */

import {
  ImageLayer,
  TextLayer,
  ShapeLayer,
  PathLayer,
  VideoLayer,
  MapLayer,
  TableLayer,
} from '@bendyline/squisq-react';
import type { Layer } from '@bendyline/squisq/schemas';

interface RenderLayerProps {
  layer: Layer;
  viewport: { width: number; height: number };
}

/** Pinned to t=0: no Ken Burns drift, so selection outlines stay aligned. */
export function RenderLayer({ layer, viewport }: RenderLayerProps) {
  switch (layer.type) {
    case 'image':
      return <ImageLayer layer={layer} viewport={viewport} blockTime={0} basePath="" />;
    case 'text':
      return <TextLayer layer={layer} viewport={viewport} blockTime={0} />;
    case 'shape':
      return <ShapeLayer layer={layer} viewport={viewport} blockTime={0} />;
    case 'path':
      return <PathLayer layer={layer} viewport={viewport} blockTime={0} />;
    case 'video':
      return <VideoLayer layer={layer} viewport={viewport} blockTime={0} basePath="" />;
    case 'map':
      return <MapLayer layer={layer} viewport={viewport} blockTime={0} basePath="" />;
    case 'table':
      return <TableLayer layer={layer} viewport={viewport} blockTime={0} />;
    default:
      // The other layer types (hosted video, tree, Mermaid, SVG) draw nothing on the canvas.
      return null;
  }
}
