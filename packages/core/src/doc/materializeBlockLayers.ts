import { blockBuildSteps, hasBlockBuilds } from './builds.js';
import { pruneAccessoryBlocks } from './accessoryBlocks.js';
/**
 * Canonical block-to-layer materialization contract.
 *
 * Timeline scheduling and UI components both delegate here so template
 * lookup, custom templates, ownership, render style, persistent layers,
 * failure policy, and diagnostics cannot drift by render mode.
 */

import type {
  Block,
  ImageLayer,
  ImageTreatment,
  Layer,
  MermaidLayer,
  ShapeLayer,
  SvgLayer,
  VideoEmbedLayer,
  VideoLayer,
} from '../schemas/Doc.js';
import type {
  DiagramBlockInput,
  DocBlock,
  PersistentLayerConfig,
  TemplateBlock,
  TemplateContext,
  TimelineBlockInput,
  TreeBlockInput,
} from '../schemas/BlockTemplates.js';
import type { MotionSpec } from '../schemas/Motion.js';
import type { CustomTemplateDefinition } from '../schemas/CustomTemplates.js';
import type { Theme } from '../schemas/Theme.js';
import type { ViewportConfig } from '../schemas/Viewport.js';
import type { MarkdownCodeBlock, MarkdownTable } from '../markdown/types.js';
import { createTemplateContext, isTemplateBlock } from '../schemas/BlockTemplates.js';
import { DEFAULT_THEME } from '../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS, calculateFontScale } from '../schemas/Viewport.js';
import { withAlpha } from '../schemas/colorUtils.js';
import { cloneData } from '../internal/immutable.js';
import { applyRenderStyleToLayers } from './utils/applyRenderStyle.js';
import { ownEntry } from './utils/ownEntry.js';
import { coerceTemplateParams } from './templates/inputDescriptors.js';
import { fallbackBlockLayers } from './templates/fallbackBlock.js';
import {
  expandPersistentLayers,
  wrapWithPersistentLayers,
  type PersistentLayerSlide,
} from './templates/persistentLayers.js';
import { withSlideChrome, type SlideHeaderFooter } from './headerFooter/slideChrome.js';
import { resolveTemplateName, TABLE_FED_TEMPLATES } from './templates/templateNames.js';
import { extractTableData, type ExtractedTableData } from './structuredData.js';
import { featureTableAspect, featureTableLayer } from './featureTable.js';
import {
  deriveTemplateInputs,
  extractEmbeddedVideos,
  extractHostedVideos,
  extractImages,
  type EmbeddedVideo,
} from './templateInputs.js';
import { parseVideoEmbedUrl } from '../markdown/videoEmbed.js';
import { normalizeMediaCuts, type MediaEdits } from '../mediaEdit/recipe.js';
import { createMediaTimeMap } from '../mediaEdit/timeMap.js';
import { isSvgIslandLang, parseSvgIsland } from '../markdown/svgIsland.js';
import {
  placeLayersInRect,
  resolveSupplementalMediaLayout,
  resolveFeatureSummaryLayout,
  stripFullViewportBackdrop,
  type LayerRect,
  resolvePositionValue,
} from './richMediaLayout.js';
import {
  detectAsciiDiagram,
  isEligibleAsciiFenceLang,
  isExplicitDiagramLang,
} from './asciiDiagram/detect.js';
import { asciiDiagramToTemplateData } from './asciiDiagram/mapping.js';
import {
  detectAsciiTimeline,
  isEligibleAsciiTimelineFenceLang,
  isExplicitTimelineLang,
} from './asciiTimeline/detect.js';
import { asciiTimelineToTemplateData } from './asciiTimeline/mapping.js';
import { detectTree, isEligibleTreeFenceLang, isExplicitTreeLang } from './treeview/detect.js';
import { treeToTemplateData } from './treeview/mapping.js';
import { diagramBlock } from './templates/diagramBlock.js';
import { timelineBlock } from './templates/timelineBlock.js';
import { treeBlock } from './templates/treeBlock.js';
import {
  buildRegistry,
  templateRegistry,
  type RuntimeTemplateRegistry,
} from './templates/registry.js';

/** Internal result from executing one template function. */
type TemplateLayerMaterialization =
  | { status: 'ok'; layers: Layer[] }
  | { status: 'unknown-template'; layers: [] }
  | { status: 'invalid-result'; layers: []; receivedType: string }
  | { status: 'error'; layers: []; error: unknown };

/** How a failed template render is represented in the returned layer graph. */
export type LayerMaterializationFailureMode = 'fallback' | 'empty';

/** A structured, inspectable explanation for a template render failure. */
export type LayerMaterializationDiagnostic =
  | { code: 'unsupported-build'; template: string; message: string }
  // The template ran and drew nothing, so the block is shown as `content`.
  | { code: 'template-drew-nothing'; template: string; message: string }
  | {
      code: 'unknown-template';
      template: string;
      message: string;
    }
  | {
      code: 'invalid-template-result';
      template: string;
      message: string;
      receivedType: string;
    }
  | {
      code: 'template-error';
      template: string;
      message: string;
      cause: unknown;
    };

/** Identifies which path produced a materialized layer graph. */
export type LayerMaterializationSource =
  'authored' | 'template' | 'rich-content' | 'fallback' | 'empty';

/**
 * Complete result from {@link materializeBlockLayers}. Failures are data, not
 * console side effects: callers can display, report, or ignore the diagnostic.
 */
export interface BlockLayerMaterialization {
  layers: Layer[];
  source: LayerMaterializationSource;
  diagnostic?: LayerMaterializationDiagnostic;
}

/**
 * The single public context for turning a block into renderable layers.
 *
 * Theme persistent layers are inherited by default. Pass
 * `persistentLayers: false` to opt out, or a config to replace the theme's
 * persistent layers wholesale.
 */
export interface MaterializeBlockLayersOptions {
  /** Theme used by templates and render-style post-processing. */
  theme?: Theme;
  /** Target viewport. Defaults to the landscape preset. */
  viewport?: ViewportConfig;
  /** Theme inheritance override for persistent layers. */
  persistentLayers?: PersistentLayerConfig | false;
  /** Zero-based position in the flattened render sequence. */
  blockIndex?: number;
  /** Number of blocks in the flattened render sequence. */
  totalBlocks?: number;
  /** Document-scoped custom templates; built-ins win name collisions. */
  customTemplates?: readonly CustomTemplateDefinition[];
  /** Failed templates render a visible fallback by default. */
  failureMode?: LayerMaterializationFailureMode;
  /** Motion profile for template output; omitted → theme default, else `calm`. */
  motion?: MotionSpec | null;
  /** Intrinsic media aspect ratios, keyed by image/video URL or Mermaid source. */
  mediaAspectRatios?: Readonly<Record<string, number>>;
  /**
   * The document's header and footer, drawn as a band at the slide's top and
   * bottom edge with `{[page]}` = `blockIndex + 1` and `{[pages]}` =
   * `totalBlocks`, less its `uncountedSlides` (which carry no band). Off
   * unless passed: only consumers that show a document's
   * slides (player, video, PPTX) draw it, never dashboard cells or page embeds.
   * A block with `useHeaderFooter: false` opts out.
   */
  headerFooter?: SlideHeaderFooter | null;
}

/** Pre-expanded scheduling cache; not part of the public materialization API. */
export interface ExpandedPersistentLayerSet {
  bottomLayers: Layer[];
  topLayers: Layer[];
}

/** Internal dependencies supplied by orchestrators. */
export interface MaterializationRuntime {
  registry: RuntimeTemplateRegistry;
  templateContext?: TemplateContext;
  expandedPersistentLayers?: ExpandedPersistentLayerSet;
}

/**
 * Turn any doc block into an owned, render-ready layer graph.
 *
 * This is the only recommended public materialization entry point.
 */
export function materializeBlockLayers(
  block: DocBlock,
  options: MaterializeBlockLayersOptions = {},
): BlockLayerMaterialization {
  const registry =
    options.customTemplates && options.customTemplates.length > 0
      ? buildRegistry(options.customTemplates)
      : (templateRegistry as unknown as RuntimeTemplateRegistry);
  return materializeBlockLayersWithRuntime(block, options, { registry });
}

/** Internal entry point for schedulers that cache registry and persistent expansion. */
export function materializeBlockLayersWithRuntime(
  block: DocBlock,
  options: MaterializeBlockLayersOptions,
  runtime: MaterializationRuntime,
): BlockLayerMaterialization {
  const theme = options.theme ?? DEFAULT_THEME;
  const viewport = options.viewport ?? VIEWPORT_PRESETS.landscape;
  const blockIndex = options.blockIndex ?? 0;
  const totalBlocks = options.totalBlocks ?? 1;
  const effectivePersistentLayers =
    options.persistentLayers === false
      ? undefined
      : (options.persistentLayers ?? theme.persistentLayers);
  // Every finished path goes through here: header/footer above the slide's
  // content, persistent layers around both.
  const finish = (layers: Layer[]): Layer[] =>
    injectPersistentLayers(
      withHeaderFooter(layers, block, options, theme, viewport, blockIndex, totalBlocks),
      block,
      theme,
      effectivePersistentLayers,
      runtime.expandedPersistentLayers,
      // Without a total the block is drawn on its own and has no place in a deck.
      options.totalBlocks === undefined ? undefined : { index: blockIndex, total: totalBlocks },
    );

  const existingLayers = (block as Block).layers;
  if (existingLayers && existingLayers.length > 0 && !isTemplateBlock(block)) {
    const layers = appendRichContentLayers(
      cloneData(existingLayers),
      block as Block,
      theme,
      viewport,
      options.mediaAspectRatios,
      runtime,
    );
    return {
      layers: finish(layers),
      source: 'authored',
    };
  }

  if (!isTemplateBlock(block)) {
    const layers = appendRichContentLayers(
      [],
      block as Block,
      theme,
      viewport,
      options.mediaAspectRatios,
      runtime,
    );
    return {
      layers: finish(layers),
      source: layers.length > 0 ? 'rich-content' : 'empty',
    };
  }

  const context: TemplateContext = {
    ...(runtime.templateContext ??
      createTemplateContext(theme, blockIndex, totalBlocks, viewport, { motion: options.motion })),
    block: block as Block,
  };

  const execution = executeTemplateMaterialization(block, context, runtime.registry);
  if (
    execution.status === 'ok' &&
    (drawsNothing(execution.layers) || captionsNothing(execution.layers, block)) &&
    hasContentToShow(block)
  ) {
    // A template that cannot draw its picture (two columns with no columns, a
    // photo grid or captioned image with no picture) draws the block as
    // content, so the heading and body the author wrote are never a blank slide.
    const asContent = materializeBlockLayersWithRuntime(
      { ...(block as Block), template: 'content' } as DocBlock,
      options,
      runtime,
    );
    return {
      ...asContent,
      diagnostic: {
        code: 'template-drew-nothing',
        template: block.template,
        message: `Template "${block.template}" has nothing to draw here; the block is shown as content.`,
      },
    };
  }
  if (execution.status === 'ok') {
    const styledLayers = applyRenderStyleToLayers(execution.layers, block as Block, theme);
    const layers = appendRichContentLayers(
      styledLayers,
      block as Block,
      theme,
      viewport,
      options.mediaAspectRatios,
      runtime,
    );
    return {
      layers: finish(layers),
      source: 'template',
      ...(hasBlockBuilds(block) && blockBuildSteps({ build: block.build, layers }).length === 0
        ? {
            diagnostic: {
              code: 'unsupported-build' as const,
              template: block.template,
              message: 'This block has no supported build targets; all content remains visible.',
            },
          }
        : {}),
    };
  }

  const diagnostic = toLayerMaterializationDiagnostic(block.template, execution);
  if ((options.failureMode ?? 'fallback') === 'empty') {
    const layers = appendRichContentLayers([], block as Block, theme, viewport, undefined, runtime);
    return {
      layers: finish(layers),
      source: layers.length > 0 ? 'rich-content' : 'empty',
      diagnostic,
    };
  }

  const fallbackLayers = appendRichContentLayers(
    fallbackBlockLayers(block, context, diagnostic.message),
    block as Block,
    theme,
    viewport,
    undefined,
    runtime,
  );
  return {
    layers: finish(fallbackLayers),
    source: 'fallback',
    diagnostic,
  };
}

/**
 * Whether a template's output shows nothing: no layers at all, or only media
 * layers that name no file (a captioned image whose block has no image).
 */
function drawsNothing(layers: readonly Layer[]): boolean {
  return layers.every(isEmptyMedia);
}

function isEmptyMedia(layer: Layer): boolean {
  return (layer.type === 'image' || layer.type === 'video') && !layer.content.src;
}

/** Templates that are one picture or clip, and a caption over it. */
const CAPTIONED_MEDIA_TEMPLATES = new Set(['imageWithCaption', 'videoWithCaption']);

/** Whether a template's output is a caption over an empty frame, with no picture in the body. */
function captionsNothing(layers: readonly Layer[], block: TemplateBlock): boolean {
  return (
    CAPTIONED_MEDIA_TEMPLATES.has(resolveTemplateName(block.template)) &&
    layers.some(isEmptyMedia) &&
    extractImages((block as Block).contents).length === 0
  );
}

/** A block has a heading or a body the `content` template could show instead. */
function hasContentToShow(block: TemplateBlock): boolean {
  if (resolveTemplateName(block.template) === 'content') return false;
  const { title, contents } = block as Block;
  return !!title?.trim() || (contents?.length ?? 0) > 0;
}

/** Mermaid fences are explicit author intent and never inferred from other code. */
function mermaidSources(block: Block): string[] {
  return (block.contents ?? [])
    .filter(
      (node): node is MarkdownCodeBlock =>
        node.type === 'code' && node.lang?.trim().toLowerCase() === 'mermaid',
    )
    .map((node) => node.value)
    .filter((source) => source.trim().length > 0);
}

/**
 * ```svg fences (SVG islands). A fence that does not sanitize to an island
 * still becomes a layer, so the slide shows the renderer's "couldn't render"
 * notice instead of silently dropping what the author wrote.
 */
function svgIslandSources(block: Block): string[] {
  return (block.contents ?? [])
    .filter((node): node is MarkdownCodeBlock => node.type === 'code' && isSvgIslandLang(node.lang))
    .map((node) => node.value)
    .filter((source) => source.trim().length > 0);
}

/** An island's own aspect ratio, from its viewBox or size. */
function svgIslandAspectRatio(source: string): number {
  const result = parseSvgIsland(source);
  return result.ok ? result.island.aspectRatio : 16 / 9;
}

type RichMediaItem =
  | { kind: 'image'; src: string; alt: string; aspectRatio?: number }
  | { kind: 'video'; clip: EmbeddedVideo; aspectRatio: number }
  | { kind: 'videoEmbed'; url: string; title: string | null; aspectRatio: number }
  | { kind: 'mermaid'; source: string; aspectRatio: number }
  | { kind: 'svg'; source: string; aspectRatio: number }
  | { kind: 'table'; table: ExtractedTableData; aspectRatio: number }
  | {
      kind: 'spatial';
      template: 'diagram' | 'tree' | 'timeline';
      data: Record<string, unknown>;
      aspectRatio: number;
    }
  | { kind: 'block'; block: Block; aspectRatio: number };

/**
 * Body tables a summary slide shows as features. Only a summary carries its
 * section's tables this way; an authored slide shows them in its own body,
 * and a table-fed template (a data table, a chart) draws them itself.
 */
function featureTables(layers: readonly Layer[], block: Block): ExtractedTableData[] {
  if (!block.summaryMode || layers.some((layer) => layer.type === 'table')) return [];
  if (block.template && TABLE_FED_TEMPLATES.has(resolveTemplateName(block.template))) return [];
  return (block.contents ?? [])
    .filter((node): node is MarkdownTable => node.type === 'table')
    .map(extractTableData)
    .filter((table) => table.headers.length > 0 || table.rows.length > 0);
}

/** Detect spatial fences that an explicitly different outer template did not consume. */
function embeddedSpatialMedia(block: Block): RichMediaItem[] {
  const canonicalTemplate = block.template ? resolveTemplateName(block.template) : undefined;
  const fences = (block.contents ?? []).filter(
    (node): node is MarkdownCodeBlock => node.type === 'code',
  );
  const items: RichMediaItem[] = [];
  for (const fence of fences) {
    if (canonicalTemplate !== 'diagram' && isEligibleAsciiFenceLang(fence.lang)) {
      const detection = detectAsciiDiagram(fence.value, {
        explicit: isExplicitDiagramLang(fence.lang),
      });
      if (detection.isDiagram && detection.diagram) {
        items.push({
          kind: 'spatial',
          template: 'diagram',
          data: asciiDiagramToTemplateData(detection.diagram),
          aspectRatio: 16 / 9,
        });
        continue;
      }
    }
    if (canonicalTemplate !== 'tree' && isEligibleTreeFenceLang(fence.lang)) {
      const detection = detectTree(fence.value, { explicit: isExplicitTreeLang(fence.lang) });
      if (detection.isTree && detection.tree) {
        items.push({
          kind: 'spatial',
          template: 'tree',
          data: treeToTemplateData(detection.tree),
          aspectRatio: 3 / 4,
        });
        continue;
      }
    }
    if (canonicalTemplate !== 'timeline' && isEligibleAsciiTimelineFenceLang(fence.lang)) {
      const detection = detectAsciiTimeline(fence.value, {
        explicit: isExplicitTimelineLang(fence.lang),
      });
      if (detection.isTimeline && detection.timeline) {
        items.push({
          kind: 'spatial',
          template: 'timeline',
          data: asciiTimelineToTemplateData(detection.timeline),
          aspectRatio: 16 / 9,
        });
      }
    }
  }
  return items;
}

function collectRichMediaItems(layers: readonly Layer[], block: Block): RichMediaItem[] {
  const existingImages = new Set(
    layers
      .filter((layer): layer is ImageLayer => layer.type === 'image')
      .map((layer) => layer.content.src),
  );
  const existingMermaid = new Set(
    layers
      .filter((layer): layer is MermaidLayer => layer.type === 'mermaid')
      .map((layer) => layer.content.source),
  );
  const existingSvg = new Set(
    layers
      .filter((layer): layer is SvgLayer => layer.type === 'svg')
      .map((layer) => layer.content.source),
  );
  // A template that already plays a hosted video (videoWithCaption) may name it
  // by any URL form; compare canonical page URLs.
  const existingEmbeds = new Set(
    layers
      .filter((layer): layer is VideoEmbedLayer => layer.type === 'videoEmbed')
      .map((layer) => parseVideoEmbedUrl(layer.content.url)?.watchUrl ?? layer.content.url),
  );

  const embeddedVideos = extractEmbeddedVideos(block.contents);
  // A template's clip is the first its file has in the body; another part of
  // the same file is still to be shown.
  const drawnVideos = new Set(
    layers.map(
      (layer) =>
        layer.type === 'video' && embeddedVideos.find(({ src }) => src === layer.content.src),
    ),
  );
  const videos = embeddedVideos.filter((video) => !drawnVideos.has(video));
  const videoSources = new Set(embeddedVideos.map((video) => video.src));
  const seenImages = new Set(existingImages);
  const images = extractImages(block.contents).filter((image) => {
    if (videoSources.has(image.src) || seenImages.has(image.src)) return false;
    seenImages.add(image.src);
    return true;
  });
  const sources = mermaidSources(block).filter((source) => !existingMermaid.has(source));
  const islands = svgIslandSources(block).filter((source) => !existingSvg.has(source));
  const hosted = extractHostedVideos(block.contents).filter(
    (video) => !existingEmbeds.has(video.url),
  );

  return [
    ...images.map((image): RichMediaItem => ({
      kind: 'image',
      src: image.src,
      alt: image.alt,
      ...(image.width && image.height ? { aspectRatio: image.width / image.height } : {}),
    })),
    ...videos.map((clip): RichMediaItem => ({ kind: 'video', clip, aspectRatio: 16 / 9 })),
    ...hosted.map((video): RichMediaItem => ({
      kind: 'videoEmbed',
      url: video.url,
      title: video.title,
      aspectRatio: video.aspectRatio,
    })),
    ...sources.map((source): RichMediaItem => ({ kind: 'mermaid', source, aspectRatio: 16 / 9 })),
    ...islands.map((source): RichMediaItem => ({
      kind: 'svg',
      source,
      aspectRatio: svgIslandAspectRatio(source),
    })),
    ...featureTables(layers, block).map((table): RichMediaItem => ({
      kind: 'table',
      table,
      aspectRatio: featureTableAspect(table),
    })),
    ...embeddedSpatialMedia(block),
    // Blocks this slide carries (a chart shown on the slide before it).
    ...(block.featureBlocks ?? []).map((featured): RichMediaItem => ({
      kind: 'block',
      block: featured,
      aspectRatio: 16 / 9,
    })),
  ];
}

/**
 * A block drawn as a feature of another slide: rendered by its own template
 * into a viewport the size of its cell, without its full-slide backdrop, then
 * placed in the cell. It draws as it would on a slide of its own, held still:
 * no entrance, no builds (the slide carrying it may stay up for a while, and
 * a chart growing again on each showing reads as a glitch), and its text keeps
 * the size its template chose rather than fitting the host slide's words.
 */
function embeddedBlockLayers(
  embedded: Block,
  cell: LayerRect,
  host: Block,
  theme: Theme,
  viewport: ViewportConfig,
  runtime: MaterializationRuntime | undefined,
  kindIndex: number,
): Layer[] {
  // Most templates fit their picture to whatever box they are given. A layout
  // places its parts at slide coordinates, so it is drawn at the slide's size
  // and what it draws is shrunk whole into the cell (never enlarged), keeping
  // its shape.
  const slideSized = resolveTemplateName(embedded.template ?? '') === 'layout';
  const localViewport: ViewportConfig = slideSized
    ? { ...viewport, name: `Embedded ${embedded.template ?? 'block'}` }
    : {
        width: Math.max(1, Math.round(cell.width)),
        height: Math.max(1, Math.round(cell.height)),
        name: `Embedded ${embedded.template ?? 'block'}`,
      };
  // A block drawn inside another never carries blocks of its own.
  const { featureBlocks: _nested, ...own } = embedded;
  const result = materializeBlockLayersWithRuntime(
    own as DocBlock,
    { theme, viewport: localViewport, persistentLayers: false },
    { registry: runtime?.registry ?? (templateRegistry as unknown as RuntimeTemplateRegistry) },
  );
  const still = stripFullViewportBackdrop(result.layers, localViewport)
    .map(holdStill)
    .map((layer) => (slideSized ? layer : framedAsAuthored(layer, localViewport, viewport)));
  const prefix = `${host.id}-feature-${kindIndex}`;
  if (!slideSized) return placeLayersInRect(still, localViewport, cell, prefix);
  const drawn = drawnBounds(still, localViewport);
  // Templates that fit themselves keep a margin inside their box; a layout's
  // parts can run to its edges, so it gets one here.
  const margin = Math.min(viewport.width, viewport.height) * 0.03;
  const room: LayerRect = {
    x: cell.x + margin,
    y: cell.y + margin,
    width: Math.max(1, cell.width - margin * 2),
    height: Math.max(1, cell.height - margin * 2),
  };
  const fit = Math.min(1, room.width / drawn.width, room.height / drawn.height);
  // Where the whole slide lands so that what it draws is centred in the cell.
  const slide: LayerRect = {
    x: room.x + (room.width - drawn.width * fit) / 2 - drawn.x * fit,
    y: room.y + (room.height - drawn.height * fit) / 2 - drawn.y * fit,
    width: localViewport.width * fit,
    height: localViewport.height * fit,
  };
  return placeLayersInRect(still, localViewport, slide, prefix, { scaleStyles: true });
}

/**
 * A map drawn in a smaller box than its slide shows less ground at the same
 * zoom. Tiles come in whole zoom levels, so it steps out as far as it takes to
 * keep what its own slide showed in view (a sliver may be cropped rather than
 * step out twice as far).
 */
function framedAsAuthored(layer: Layer, box: ViewportConfig, slide: ViewportConfig): Layer {
  if (layer.type !== 'map') return layer;
  const shrink = Math.max(slide.width / box.width, slide.height / box.height);
  const steps = Math.max(0, Math.ceil(Math.log2(shrink) - 0.15));
  if (!steps) return layer;
  return {
    ...layer,
    content: { ...layer.content, zoom: Math.max(0, layer.content.zoom - steps) },
  };
}

/** The box around everything the layers draw (the whole viewport when they draw nothing). */
function drawnBounds(layers: readonly Layer[], viewport: ViewportConfig): LayerRect {
  const boxes = layers.map((layer) => {
    const x = resolvePositionValue(layer.position.x, viewport.width);
    const y = resolvePositionValue(layer.position.y, viewport.height);
    return {
      x,
      y,
      right: x + resolvePositionValue(layer.position.width ?? 0, viewport.width),
      bottom: y + resolvePositionValue(layer.position.height ?? 0, viewport.height),
    };
  });
  if (!boxes.length) return { x: 0, y: 0, width: viewport.width, height: viewport.height };
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(1, Math.max(...boxes.map((box) => box.right)) - x),
    height: Math.max(1, Math.max(...boxes.map((box) => box.bottom)) - y),
  };
}

/** A layer without its entrance or build step; text keeps its size. */
function holdStill(layer: Layer): Layer {
  const { animation: _animation, buildStep: _buildStep, ...rest } = layer;
  if (rest.type !== 'text') return rest as Layer;
  return {
    ...rest,
    content: { ...rest.content, style: { ...rest.content.style, keepSize: true } },
  } as Layer;
}

/**
 * Cells for `count` items in `region`. Given the items' shapes (`aspects`),
 * the grid is the one that shows them largest — two charts in a tall band
 * stack rather than squeeze side by side; otherwise it follows the region's
 * shape.
 */
function gridCells(
  region: LayerRect,
  count: number,
  viewport: ViewportConfig,
  inset: boolean,
  aspects?: readonly number[],
): LayerRect[] {
  const unit = Math.min(viewport.width, viewport.height);
  const padding = inset ? unit * 0.025 : 0;
  const gap = count > 1 ? unit * 0.018 : 0;
  const inner = {
    x: region.x + padding,
    y: region.y + padding,
    width: Math.max(0, region.width - padding * 2),
    height: Math.max(0, region.height - padding * 2),
  };
  const cellSize = (columns: number) => {
    const rows = Math.ceil(count / columns);
    return {
      width: (inner.width - gap * (columns - 1)) / columns,
      height: (inner.height - gap * (rows - 1)) / rows,
    };
  };
  const shown = (columns: number) => {
    const cell = cellSize(columns);
    return (aspects ?? []).reduce(
      (area, aspect) =>
        area +
        Math.min(cell.width, cell.height * aspect) * Math.min(cell.height, cell.width / aspect),
      0,
    );
  };
  const columns = aspects
    ? Array.from({ length: count }, (_, index) => index + 1).reduce((best, next) =>
        shown(next) > shown(best) ? next : best,
      )
    : Math.min(
        count,
        Math.max(1, Math.ceil(Math.sqrt(count * (inner.width / Math.max(1, inner.height))))),
      );
  const { width, height } = cellSize(columns);
  return Array.from({ length: count }, (_, index) => ({
    x: inner.x + (index % columns) * (width + gap),
    y: inner.y + Math.floor(index / columns) * (height + gap),
    width,
    height,
  }));
}

function effectiveImageTreatment(theme: Theme, block: Block): ImageTreatment | undefined {
  const override = (block.templateOverrides?.imageTreatment ??
    block.templateData?.imageTreatment ??
    (block as Block & { imageTreatment?: unknown }).imageTreatment) as
    ImageTreatment['type'] | undefined;
  if (override === 'none') return undefined;
  const base = override
    ? { type: override, strength: theme.style.imageTreatment?.strength }
    : theme.style.imageTreatment;
  if (!base || base.type === 'none') return undefined;
  return base.type === 'duotone' && !base.color ? { ...base, color: theme.colors.primary } : base;
}

function richMediaLayers(
  item: Exclude<RichMediaItem, { kind: 'block' }>,
  position: LayerRect,
  block: Block,
  theme: Theme,
  viewport: ViewportConfig,
  kindIndex: number,
): Layer[] {
  if (item.kind === 'image') {
    const treatment = effectiveImageTreatment(theme, block);
    return [
      {
        id: `${block.id}-embedded-image-${kindIndex}`,
        type: 'image',
        position,
        content: {
          src: item.src,
          alt: item.alt || block.title || 'Embedded image',
          fit: 'contain',
          ...(treatment ? { treatment } : {}),
        },
      },
    ];
  }
  if (item.kind === 'video') {
    const { clip } = item;
    const clipStart = Math.max(0, clip.clipStart ?? 0);
    const layer: VideoLayer = {
      id: `${block.id}-embedded-video-${kindIndex}`,
      type: 'video',
      position,
      content: {
        src: clip.src,
        ...(clip.posterSrc ? { posterSrc: clip.posterSrc } : {}),
        alt: clip.alt || block.title || 'Embedded video',
        fit: 'contain',
        clipStart,
        clipEnd: Math.max(clipStart, clip.clipEnd ?? clipStart + Math.max(0, block.duration)),
        ...(clip.startAt != null ? { startAt: Math.max(0, clip.startAt) } : {}),
      },
    };
    return [withClipEdits(layer, clip)];
  }
  if (item.kind === 'videoEmbed') {
    const title = item.title || block.title;
    return [
      {
        id: `${block.id}-video-embed-${kindIndex}`,
        type: 'videoEmbed',
        position,
        content: { url: item.url, ...(title ? { title } : {}) },
      },
    ];
  }
  if (item.kind === 'mermaid') {
    return [
      {
        id: `${block.id}-mermaid-${kindIndex}`,
        type: 'mermaid',
        position,
        content: {
          source: item.source,
          background: theme.colors.backgroundLight,
          foreground: theme.colors.text,
          padding: Math.max(12, Math.round(Math.min(position.width, position.height) * 0.025)),
        },
      },
    ];
  }
  if (item.kind === 'svg') {
    return [
      {
        id: `${block.id}-svg-${kindIndex}`,
        type: 'svg',
        position,
        content: { source: item.source, color: theme.colors.text },
      },
    ];
  }
  if (item.kind === 'table') {
    return [
      featureTableLayer(
        `${block.id}-table-${kindIndex}`,
        item.table,
        position,
        createTemplateContext(theme, 0, 1, viewport),
      ),
    ];
  }

  const localViewport: ViewportConfig = {
    width: position.width,
    height: position.height,
    name: `Embedded ${item.template}`,
  };
  const context = createTemplateContext(theme, 0, 1, localViewport);
  context.block = cloneData(block);
  // A template sizes its type from its own box, so a tree or timeline drawn
  // in a half-slide panel set its words at the panel's scale: 12px rows in a
  // panel that could hold them at slide size. They read at the slide's text
  // scale instead (each fits what would overflow its box); a diagram already
  // scales its picture to the panel.
  if (item.template === 'tree' || item.template === 'timeline') {
    context.fontScale = Math.max(
      context.fontScale,
      calculateFontScale(viewport) * EMBEDDED_FIGURE_TEXT_SCALE,
    );
  }
  const base = {
    id: `${block.id}-embedded-${item.template}-${kindIndex}`,
    duration: block.duration,
    audioSegment: block.audioSegment,
    ...item.data,
  };
  const localLayers =
    item.template === 'timeline'
      ? timelineBlock({ ...base, template: 'timeline' } as TimelineBlockInput, context)
      : item.template === 'tree'
        ? treeBlock({ ...base, template: 'tree' } as TreeBlockInput, context)
        : // Drawn over the host slide's own background.
          diagramBlock(
            { ...base, template: 'diagram', background: 'none' } as DiagramBlockInput,
            context,
          );
  // The figure's labels sit against its drawn marks and are sized for its box:
  // growing them with the slide's words detached them — and, by colliding,
  // held a slide with a timeline at its base size while one with a tree grew.
  return placeLayersInRect(
    localLayers,
    localViewport,
    position,
    `${block.id}-embedded-${item.template}-${kindIndex}`,
  ).map(keepTextSize);
}

/** How large an embedded tree's or timeline's words read, relative to the slide's text. */
const EMBEDDED_FIGURE_TEXT_SCALE = 0.85;

/** Text that keeps its size: never grown or shrunk with the slide's words. */
function keepTextSize(layer: Layer): Layer {
  if (layer.type !== 'text' || layer.content.style.keepSize) return layer;
  return {
    ...layer,
    content: { ...layer.content, style: { ...layer.content.style, keepSize: true } },
  };
}

/** Apply a body clip's timing attributes and edit recipe to the template layer that plays it. */
function applyEmbeddedVideos(layers: Layer[], block: Block): Layer[] {
  const videos = extractEmbeddedVideos(block.contents);
  if (videos.length === 0) return layers;

  return layers.map((layer) => {
    if (layer.type !== 'video') return layer;
    const video = videos.find(({ src }) => src === layer.content.src);
    if (!video) return layer;
    if (video.startAt == null && video.clipStart == null && video.clipEnd == null) {
      return withClipEdits(layer, video);
    }
    const clipStart = Math.max(0, video.clipStart ?? layer.content.clipStart);
    const content = {
      ...layer.content,
      clipStart,
      clipEnd: Math.max(
        clipStart,
        video.clipEnd ??
          (video.clipStart != null
            ? clipStart + Math.max(0, block.duration)
            : layer.content.clipEnd),
      ),
      ...(video.startAt != null ? { startAt: Math.max(0, video.startAt) } : {}),
    };
    return withClipEdits({ ...layer, content }, video);
  });
}

/**
 * Give each video layer its clip's edit recipe.
 *
 * A video laid out in a slide is not a scheduled clip, so nothing else hands
 * the renderer its recipe: gain, fades, crop and the signal chain ride on the
 * layer as `edits`, the cuts as `cuts`.
 *
 * Whatever made the layer — a template, the rich-media layout — set a LINEAR
 * source window: the in-point, and the in-point plus the block's length. A
 * block's length already counts a cut clip's played time (see videoTiming),
 * so the layer has to skip the same ranges, and its out-point has to reach
 * far enough into the source to fill that length once they are skipped.
 * Without this a cut clip played its uncut opening for the cut clip's length.
 */
function withClipEdits(layer: VideoLayer, video: EmbeddedVideo): VideoLayer {
  if (!video.edits) return layer;
  // Everything but the cuts (carried apart, clamped to the layer's window)
  // and the group (an editor concern).
  const { fx, gain, fadeIn, fadeOut, crop } = video.edits;
  const edits: MediaEdits = {
    ...(fx ? { fx } : {}),
    ...(gain ? { gain } : {}),
    ...(fadeIn ? { fadeIn } : {}),
    ...(fadeOut ? { fadeOut } : {}),
    ...(crop ? { crop } : {}),
  };
  // The layer with `content` (which may already carry cuts) plus the recipe.
  const hasEdits = Object.keys(edits).length > 0;
  const withEdits = (content: typeof layer.content) =>
    hasEdits
      ? { ...layer, content: { ...content, edits } }
      : content === layer.content
        ? layer
        : { ...layer, content };
  if (!video.cuts?.length) return withEdits(layer.content);
  const { clipStart } = layer.content;
  // An authored out-point is a source time and stands. A derived one is the
  // in-point plus a played length, which the cuts stretch across the source.
  const clipEnd =
    video.clipEnd != null
      ? layer.content.clipEnd
      : createMediaTimeMap({ clipStart, cuts: video.cuts }).playedToSource(
          Math.max(0, layer.content.clipEnd - clipStart),
        );
  const cuts = normalizeMediaCuts(video.cuts, clipStart, clipEnd);
  if (cuts.length === 0) return withEdits(layer.content);
  return withEdits({ ...layer.content, clipEnd, cuts });
}

/**
 * Promote unconsumed images, videos (clips and hosted players), rich diagram
 * fences and SVG islands through one layout path.
 */
function appendRichContentLayers(
  layers: Layer[],
  block: Block,
  theme: Theme,
  viewport: ViewportConfig,
  mediaAspectRatios?: Readonly<Record<string, number>>,
  runtime?: MaterializationRuntime,
): Layer[] {
  const timedLayers = applyEmbeddedVideos(layers, block);
  const items = collectRichMediaItems(timedLayers, block);
  if (items.length === 0) return timedLayers;

  // Real shapes only: a measured ratio, or one the item carries itself. A
  // clip's 16:9 is a guess until its metadata has been measured.
  const knownAspects = items.map((item) => {
    const key =
      item.kind === 'image'
        ? item.src
        : item.kind === 'video'
          ? item.clip.src
          : item.kind === 'mermaid'
            ? item.source
            : undefined;
    const intrinsic = key ? mediaAspectRatios?.[key] : undefined;
    if (intrinsic && Number.isFinite(intrinsic) && intrinsic > 0) return intrinsic;
    // A table, or a block drawn for the box it is given, has no shape of its own.
    return item.kind === 'video' || item.kind === 'table' || item.kind === 'block'
      ? undefined
      : item.aspectRatio;
  });
  const aspects = items.map((item, index) => knownAspects[index] ?? item.aspectRatio);
  const layout =
    block.summaryLayout === 'feature'
      ? resolveFeatureSummaryLayout(timedLayers, viewport, aspects)
      : resolveSupplementalMediaLayout(
          timedLayers,
          block.template ? resolveTemplateName(block.template) : undefined,
          viewport,
          items.length,
          aspects,
          {
            summaryFeature:
              block.summaryMode === 'headings-and-features' &&
              !timedLayers.some((layer) => layer.id === 'feature-body'),
            stackColumns: createTemplateContext(theme, 0, 1, viewport).layout.stackColumns,
            knownAspectRatios: knownAspects,
            // A block (a chart, a diagram) needs the room a table gets: the
            // slide's full width, beneath its words.
            table: items.some((item) => item.kind === 'table' || item.kind === 'block'),
          },
        );
  const cells = gridCells(
    layout.mediaRect,
    items.length,
    viewport,
    layout.framed,
    items.some((item) => item.kind === 'block')
      ? aspects.map((aspect) => aspect ?? 16 / 9)
      : undefined,
  );
  const counters: Record<RichMediaItem['kind'], number> = {
    image: 0,
    video: 0,
    videoEmbed: 0,
    mermaid: 0,
    svg: 0,
    table: 0,
    spatial: 0,
    block: 0,
  };
  const mediaLayers = items.flatMap((item, index) => {
    counters[item.kind] += 1;
    if (item.kind === 'block')
      return embeddedBlockLayers(
        item.block,
        cells[index],
        block,
        theme,
        viewport,
        runtime,
        counters.block,
      );
    return richMediaLayers(item, cells[index], block, theme, viewport, counters[item.kind]);
  });
  const frame: ShapeLayer | undefined = layout.framed
    ? {
        id: `${block.id}-rich-media-frame`,
        type: 'shape',
        position: layout.mediaRect,
        content: {
          shape: 'rect',
          fill: theme.colors.backgroundLight,
          stroke: withAlpha(theme.colors.text, 0.14),
          strokeWidth: 2,
          borderRadius: Math.max(12, Math.round(Math.min(viewport.width, viewport.height) * 0.018)),
        },
      }
    : undefined;
  return [...layout.layers, ...(frame ? [frame] : []), ...mediaLayers];
}

function executeTemplateMaterialization(
  templateBlock: TemplateBlock,
  context: TemplateContext,
  registry: RuntimeTemplateRegistry,
): TemplateLayerMaterialization {
  const safeTemplateBlock = cloneData(templateBlock);
  const safeContext = cloneData(context);
  // A container draws its real children; accessory blocks under it are not parts.
  const ownChildren = (safeTemplateBlock as Block).children;
  const maybeChildren = ownChildren && pruneAccessoryBlocks(ownChildren);
  if ((!safeContext.children || safeContext.children.length === 0) && maybeChildren?.length) {
    safeContext.children = maybeChildren;
  }

  const templateFn = ownEntry(registry, resolveTemplateName(safeTemplateBlock.template));
  if (!templateFn) return { status: 'unknown-template', layers: [] };

  const { templateData, templateOverrides } = safeTemplateBlock as Block;
  const sourceBlock = safeTemplateBlock as Block;
  const derivedInputs = sourceBlock.sourceHeading
    ? deriveTemplateInputs(
        safeTemplateBlock.template,
        sourceBlock.title ?? '',
        sourceBlock.contents,
      )
    : null;
  const coercedOverrides = coerceTemplateParams(
    safeTemplateBlock.template,
    templateOverrides ?? {},
  ).input;
  const input =
    derivedInputs || templateData || templateOverrides
      ? ({
          ...derivedInputs,
          ...safeTemplateBlock,
          ...templateData,
          ...coercedOverrides,
        } as TemplateBlock)
      : safeTemplateBlock;

  const explicitQuote = Object.prototype.hasOwnProperty.call(coercedOverrides, 'quote')
    ? coercedOverrides.quote
    : Object.prototype.hasOwnProperty.call(templateData ?? {}, 'quote')
      ? templateData?.quote
      : Object.prototype.hasOwnProperty.call(safeTemplateBlock, 'quote')
        ? (safeTemplateBlock as unknown as Record<string, unknown>).quote
        : undefined;
  if (
    resolveTemplateName(safeTemplateBlock.template) === 'quote' &&
    derivedInputs &&
    !Object.prototype.hasOwnProperty.call(derivedInputs, 'title') &&
    !(typeof explicitQuote === 'string' && explicitQuote.trim())
  ) {
    const quoteInput = input as unknown as Record<string, unknown>;
    quoteInput.quote = derivedInputs.quote;
    if (
      !Object.prototype.hasOwnProperty.call(templateData ?? {}, 'title') &&
      !Object.prototype.hasOwnProperty.call(coercedOverrides, 'title')
    ) {
      // `safeTemplateBlock.title` is the structural markdown heading. When
      // derivation promoted it into `quote`, remove that structural copy unless
      // the author explicitly supplied a distinct template title.
      delete quoteInput.title;
    }
  }

  // A slide's title is its heading, which is also the quote when there is no body.
  const quoted = input as unknown as { title?: unknown; quote?: unknown };
  if (
    resolveTemplateName(safeTemplateBlock.template) === 'quote' &&
    quoted.title === quoted.quote
  ) {
    delete quoted.title;
  }

  try {
    const renderedLayers = templateFn(input, safeContext);
    if (!Array.isArray(renderedLayers)) {
      return {
        status: 'invalid-result',
        layers: [],
        receivedType: typeof renderedLayers,
      };
    }
    return { status: 'ok', layers: cloneData(renderedLayers) };
  } catch (error: unknown) {
    return { status: 'error', layers: [], error };
  }
}

function toLayerMaterializationDiagnostic(
  template: string,
  execution: Exclude<TemplateLayerMaterialization, { status: 'ok' }>,
): LayerMaterializationDiagnostic {
  if (execution.status === 'unknown-template') {
    return {
      code: 'unknown-template',
      template,
      message: `Unknown template "${template}"`,
    };
  }
  if (execution.status === 'invalid-result') {
    return {
      code: 'invalid-template-result',
      template,
      receivedType: execution.receivedType,
      message: `Template "${template}" returned ${execution.receivedType}, not a layer array`,
    };
  }
  return {
    code: 'template-error',
    template,
    cause: execution.error,
    message: `Template "${template}" failed`,
  };
}

/**
 * The slide's layers with the document's header and footer above them. The
 * band goes under the theme's top persistent layers (vignette, grain): PPTX
 * export lifts only a trailing run of full-bleed paint off the slide, and a
 * text box after it would pin a vignette onto every slide as a shape.
 */
function withHeaderFooter(
  layers: Layer[],
  block: DocBlock,
  options: MaterializeBlockLayersOptions,
  theme: Theme,
  viewport: ViewportConfig,
  blockIndex: number,
  totalBlocks: number,
): Layer[] {
  const headerFooter = options.headerFooter;
  if (!headerFooter) return layers;
  if ((block as { useHeaderFooter?: boolean }).useHeaderFooter === false) return layers;
  return withSlideChrome(layers, headerFooter, {
    theme,
    viewport,
    index: blockIndex,
    total: totalBlocks,
  });
}

function injectPersistentLayers(
  layers: Layer[],
  block: DocBlock,
  theme: Theme,
  persistentLayers?: PersistentLayerConfig,
  expanded?: ExpandedPersistentLayerSet,
  slide?: PersistentLayerSlide,
): Layer[] {
  if (!persistentLayers) return layers;
  const bottomLayers =
    expanded?.bottomLayers ?? expandPersistentLayers(persistentLayers.bottomLayers, theme, slide);
  const topLayers =
    expanded?.topLayers ?? expandPersistentLayers(persistentLayers.topLayers, theme, slide);
  return wrapWithPersistentLayers(layers, block as TemplateBlock, bottomLayers, topLayers);
}
