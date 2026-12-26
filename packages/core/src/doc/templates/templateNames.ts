import { isAccessoryBlockType } from '../accessoryBlockTypes.js';
import { ownEntry } from '../utils/ownEntry.js';

/** Accepted aliases of the canonical template ids. Kept dependency-free. */
export const TEMPLATE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  titleBlock: 'title',
  quoteBlock: 'quote',
  mapBlock: 'map',
  listBlock: 'list',
  diagramBlock: 'diagram',
  diagramNode: 'diagram',
});

/** Resolve a template id or alias to its canonical registry key. */
export function resolveTemplateName(name: string): string {
  return ownEntry(TEMPLATE_ALIASES, name) ?? name;
}

/**
 * Templates whose data is the first GFM table in the block body: the parse
 * pipeline promotes that table into `templateData.headers`/`rows` unless the
 * author already supplied them (data fence / `{[…]}` params).
 */
export const TABLE_FED_TEMPLATES: ReadonlySet<string> = new Set([
  'dataTable',
  'barChart',
  'columnChart',
  'pieChart',
  'donutChart',
  'lineChart',
  'areaChart',
  'scatterChart',
]);

/**
 * Templates whose block draws a self-contained picture, so a Custom summary
 * can show the block on the slide of the section before it
 * (`slideLayout=feature`) instead of giving it a slide of its own. Grows as
 * each kind is checked at that size; a block not listed is shown as authored.
 */
export const FEATURE_BLOCK_TEMPLATES: ReadonlySet<string> = new Set([
  ...TABLE_FED_TEMPLATES,
  'diagram',
  'drawing',
  'layout',
  'map',
  'tree',
  'timeline',
]);

/** True when a block of this template (or alias) can be shown on another section's slide. */
export function isFeatureBlockTemplate(name: string | undefined): boolean {
  return !!name && FEATURE_BLOCK_TEMPLATES.has(resolveTemplateName(name));
}

/** Templates that consume their child headings rather than rendering them. */
export const CONTAINER_TEMPLATES: ReadonlySet<string> = new Set(['diagram', 'drawing', 'layout']);

/** True when `name` (or its alias) consumes child blocks. */
export function isContainerTemplate(name: string | undefined): boolean {
  return !!name && CONTAINER_TEMPLATES.has(resolveTemplateName(name));
}

/**
 * Canonical ids of every built-in block template. Kept in registry order so it
 * diffs cleanly against `templateRegistry` (`registry.ts`). Hard-coded here —
 * rather than derived from the registry — because this module is a dependency-
 * free leaf that the markdown parser imports; pulling in `registry.ts` (which
 * imports every template function) would risk an import cycle. A unit test
 * (`templateTokenNames.test.ts`) asserts this set stays 1:1 with the registry.
 */
export const TEMPLATE_TOKEN_NAMES: ReadonlySet<string> = new Set([
  'title',
  'sectionHeader',
  'bigText',
  'transcript',
  'content',
  'insight',
  'keyPoint',
  'callout',
  'statHighlight',
  'quote',
  'factCard',
  'twoColumn',
  'dateEvent',
  'imageWithCaption',
  'leftFeature',
  'rightFeature',
  'topFeature',
  'bottomFeature',
  'mediaOnly',
  'map',
  'fullBleedQuote',
  'list',
  'cards',
  'process',
  'cycle',
  'layers',
  'stats',
  'pyramid',
  'funnel',
  'hub',
  'venn',
  'matrix',
  'compare',
  'groups',
  'pairs',
  'photoGrid',
  'definitionCard',
  'comparisonBar',
  'pullQuote',
  'videoWithCaption',
  'videoPullQuote',
  'dataTable',
  'barChart',
  'columnChart',
  'pieChart',
  'donutChart',
  'lineChart',
  'areaChart',
  'scatterChart',
  'diagram',
  'tree',
  'timeline',
  'layout',
  'drawing',
]);

/**
 * True when a bare `{[token]}` names a block template (directly or via a legacy
 * alias) or an accessory block type, and must therefore NOT be treated as an
 * inline FontAwesome icon — block tags win over icon tokens. Qualified icon
 * tokens (`fa-solid:list`) contain a `:` and never resolve to a template id,
 * so they still render as icons.
 */
export function isReservedAnnotationToken(token: string): boolean {
  return TEMPLATE_TOKEN_NAMES.has(resolveTemplateName(token)) || isAccessoryBlockType(token);
}
