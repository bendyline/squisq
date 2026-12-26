/**
 * SceneCommand — the union of edits a Scene tool can request.
 *
 * Tools never mutate state directly. They produce a SceneCommand and the
 * host (DiagramCanvas / LayoutAdapter / DrawingAdapter) decides how to apply
 * it — diagrams rewrite their ASCII fence; layouts and drawings write the
 * block's child headings.
 *
 * Keeping the command shape adapter-agnostic is what lets the same Scene
 * component drive three different editing surfaces.
 */

import type { DiagramEdgeAnchor, Layer } from '@bendyline/squisq/schemas';

export type SceneCommand =
  /** Commit a layer's new top-left position (in viewport units). */
  | { kind: 'moveLayer'; id: string; x: number; y: number }
  /**
   * Commit a layer's new size (in viewport units). `x`/`y` carry the final
   * top-left for west/north handle drags so hosts can persist the whole
   * resize atomically instead of reparsing between a move and a size write.
   */
  | {
      kind: 'resizeLayer';
      id: string;
      width: number;
      height: number;
      x?: number;
      y?: number;
    }
  /** Append a new layer to the scene. */
  | { kind: 'addLayer'; layer: Layer }
  /** Remove a layer by id. */
  | { kind: 'removeLayer'; id: string }
  /**
   * Set a single attribute on a layer. `path` is a dotted path into the
   * layer object (e.g. `content.text`, `content.style.fontSize`). The
   * adapter is responsible for translating this to a domain-appropriate
   * write (markdown attr, JSON-encoded override, etc.).
   */
  | { kind: 'setLayerAttr'; id: string; path: string; value: unknown }
  /** Create an edge between two diagram nodes (diagram mode only). */
  | { kind: 'addEdge'; source: string; target: string }
  /**
   * Remove an edge by source/target. `id` tells apart several edges between
   * the same two layers, in a scene whose edges have ids.
   */
  | { kind: 'removeEdge'; source: string; target: string; id?: string }
  /**
   * Rename a labeled layer (e.g. a diagram node card or a TextLayer). The
   * adapter decides whether this writes to TextLayer.content.text, a
   * heading's text content, or something else.
   */
  | { kind: 'renameLayer'; id: string; label: string }
  /**
   * Set a text layer's content from the inline editor. `text` is the plain
   * projection (always written); `html` is the optional rich representation
   * (stored by adapters that can persist it — layout). Adapters that only
   * keep plain text (diagram/drawing headings) ignore `html`.
   */
  | { kind: 'setLayerText'; id: string; text: string; html?: string }
  /**
   * One gesture over several layers. The ids belong to the scene the gesture
   * started from, and a write can renumber derived ids, so an adapter resolves
   * them all before it writes and makes one edit.
   */
  | { kind: 'batch'; commands: readonly SceneCommand[] };

/**
 * An edge of a diagram, or a connector of a drawing. Lives outside the Layer
 * schema: `<DiagramEdges>` draws it, and it is never written as a layer.
 */
export interface SceneEdge {
  /** Stable edge id: `source->target`, or a drawing connector's heading id. */
  id: string;
  source: string;
  target: string;
  /** Optional label, rendered at the midpoint. */
  label?: string;
  /** End-of-line markers. Drawing connectors set these; diagrams default end→arrow. */
  startMarker?: import('@bendyline/squisq/schemas').MarkerStyle;
  endMarker?: import('@bendyline/squisq/schemas').MarkerStyle;
  /** SVG stroke-dasharray for dashed/dotted lines. */
  dasharray?: string;
  /** Per-edge routing override (else the renderer's variant default). */
  routing?: import('@bendyline/squisq/doc').ConnectorRouting;
  /** Optional authored node-side attachments (used by ASCII-derived diagrams). */
  sourceAnchor?: DiagramEdgeAnchor;
  targetAnchor?: DiagramEdgeAnchor;
}
