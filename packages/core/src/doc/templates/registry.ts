/** Runtime registry composition for built-in and document-scoped templates. */

import type { Layer } from '../../schemas/Doc.js';
import type {
  TemplateBlock,
  TemplateContext,
  TemplateRegistry,
} from '../../schemas/BlockTemplates.js';
import type { CustomTemplateDefinition } from '../../schemas/CustomTemplates.js';
import { makeCustomTemplateFn } from './customTemplate.js';
import { resolveTemplateName } from './templateNames.js';
import { ownEntry } from '../utils/ownEntry.js';

import { titleBlock } from './titleBlock.js';
import { sectionHeader } from './sectionHeader.js';
import { bigText } from './bigText.js';
import { contentBlock } from './contentBlock.js';
import { statHighlight } from './statHighlight.js';
import { quoteBlock } from './quoteBlock.js';
import { factCard } from './factCard.js';
import { twoColumn } from './twoColumn.js';
import { dateEvent } from './dateEvent.js';
import { imageWithCaption } from './imageWithCaption.js';
import { leftFeature, rightFeature } from './featureBlock.js';
import { bottomFeature, mediaOnly, topFeature } from './mediaFeatureBlock.js';
import { mapBlock } from './mapBlock.js';
import { fullBleedQuote } from './fullBleedQuote.js';
import { listBlock } from './listBlock.js';
import { cardsBlock, cycleBlock, layersBlock, processBlock } from './conceptBlocks.js';
import {
  funnelBlock,
  hubBlock,
  matrixBlock,
  pyramidBlock,
  statsBlock,
  vennBlock,
} from './conceptShapes.js';
import { photoGrid } from './photoGrid.js';
import { definitionCard } from './definitionCard.js';
import { comparisonBar } from './comparisonBar.js';
import { pullQuote } from './pullQuote.js';
import { videoWithCaption } from './videoWithCaption.js';
import { videoPullQuote } from './videoPullQuote.js';
import { dataTable } from './dataTable.js';
import {
  areaChart,
  barChart,
  columnChart,
  donutChart,
  lineChart,
  pieChart,
  scatterChart,
} from './chartBlock.js';
import { compareBlock, groupsBlock, pairsBlock } from './groupBlocks.js';
import { calloutBlock, insightBlock, keyPointBlock } from './proseBlocks.js';
import { diagramBlock } from './diagramBlock.js';
import { treeBlock } from './treeBlock.js';
import { timelineBlock } from './timelineBlock.js';
import { drawingBlock } from './drawingBlock.js';
import { layoutBlock } from './layoutBlock.js';
import { transcriptBlock } from './transcriptBlock.js';

/**
 * Templates whose text is bound to drawn geometry — axis ticks, legend
 * entries, timeline callouts, diagram labels, comparison-bar values, ticks
 * beside points. Their
 * layers are positioned in pixels against marks that do not scale, so the
 * slideshow's grow-text-to-fit pass (which enlarges every text layer in a
 * block until the tightest one meets its box) would detach the labels from
 * what they label. Renderers skip that pass for these templates.
 */
export const GEOMETRY_BOUND_TEMPLATES: ReadonlySet<string> = new Set([
  'barChart',
  'columnChart',
  'lineChart',
  'areaChart',
  'pieChart',
  'donutChart',
  'scatterChart',
  'comparisonBar',
  'timeline',
  'diagram',
  'drawing',
  'tree',
  'map',
  'dataTable',
  'insight',
  'compare',
]);

/** Whether a template's text must keep its authored size (see {@link GEOMETRY_BOUND_TEMPLATES}). */
export function isGeometryBoundTemplate(template: string | undefined): boolean {
  return template !== undefined && GEOMETRY_BOUND_TEMPLATES.has(resolveTemplateName(template));
}

/** Built-in templates keyed by the ids used in document annotations. */
export const templateRegistry: TemplateRegistry = {
  title: titleBlock,
  sectionHeader,
  bigText,
  transcript: transcriptBlock,
  content: contentBlock,
  insight: insightBlock,
  keyPoint: keyPointBlock,
  callout: calloutBlock,
  statHighlight,
  quote: quoteBlock,
  factCard,
  twoColumn,
  dateEvent,
  imageWithCaption,
  leftFeature,
  rightFeature,
  topFeature,
  bottomFeature,
  mediaOnly,
  map: mapBlock,
  fullBleedQuote,
  list: listBlock,
  cards: cardsBlock,
  process: processBlock,
  cycle: cycleBlock,
  layers: layersBlock,
  stats: statsBlock,
  pyramid: pyramidBlock,
  funnel: funnelBlock,
  hub: hubBlock,
  venn: vennBlock,
  matrix: matrixBlock,
  compare: compareBlock,
  groups: groupsBlock,
  pairs: pairsBlock,
  photoGrid,
  definitionCard,
  comparisonBar,
  pullQuote,
  videoWithCaption,
  videoPullQuote,
  dataTable,
  barChart,
  columnChart,
  pieChart,
  donutChart,
  lineChart,
  areaChart,
  scatterChart,
  diagram: diagramBlock,
  tree: treeBlock,
  timeline: timelineBlock,
  layout: layoutBlock,
  drawing: drawingBlock,
};

/** Broad runtime view used after a template name has selected its function. */
export type RuntimeTemplateRegistry = Record<
  string,
  (input: TemplateBlock, context: TemplateContext) => Layer[]
>;

/** Merge document-scoped templates without mutating the built-in registry. */
export function buildRegistry(
  custom?: readonly CustomTemplateDefinition[],
): RuntimeTemplateRegistry {
  const merged: RuntimeTemplateRegistry = {
    ...(templateRegistry as unknown as RuntimeTemplateRegistry),
  };
  if (custom) {
    for (const definition of custom) {
      if (ownEntry(merged, definition.name)) continue;
      merged[definition.name] = makeCustomTemplateFn(
        definition,
      ) as unknown as RuntimeTemplateRegistry[string];
    }
  }
  return merged;
}
