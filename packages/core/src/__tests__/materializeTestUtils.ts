import type { Layer, TextLayer } from '../schemas/Doc.js';
import type { DocBlock } from '../schemas/BlockTemplates.js';
import { buildPreviewDoc } from '../doc/buildPreviewDoc.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import {
  materializeBlockLayers,
  type MaterializeBlockLayersOptions,
} from '../doc/materializeBlockLayers.js';
import { parseMarkdown } from '../markdown/index.js';

/** Materialize isolated test fixtures without inheriting theme atmosphere. */
export function materializeLayers(
  block: DocBlock,
  options: MaterializeBlockLayersOptions = {},
): Layer[] {
  return materializeBlockLayers(block, {
    persistentLayers: false,
    ...options,
  }).layers;
}

/** The layers of a document's first slide. */
export function slideLayers(markdown: string, options?: MaterializeBlockLayersOptions): Layer[] {
  const doc = markdownToDoc(parseMarkdown(markdown), { generateCoverBlock: false });
  return materializeLayers(buildPreviewDoc(doc).blocks[0] as DocBlock, options);
}

/** What the text layers say, as text and as HTML. */
export function layerText(layers: Layer[]): string {
  return layers
    .filter((layer): layer is TextLayer => layer.type === 'text')
    .map((layer) => `${layer.content.text}\n${layer.content.html ?? ''}`)
    .join('\n');
}

/** The ids of the layers that have a coordinate no renderer can place. */
export function unplacedLayers(layers: readonly Layer[]): string[] {
  return layers
    .filter(
      (layer) =>
        Object.values(layer.position).some((v) => typeof v === 'number' && !Number.isFinite(v)) ||
        (layer.type === 'path' && /Infinity|NaN|undefined/u.test(layer.content.d ?? '')),
    )
    .map((layer) => layer.id);
}
