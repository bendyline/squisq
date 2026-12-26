import { hasBlockBuilds } from '../builds.js';
/**
 * Block Template Registry
 *
 * Central registry of all block templates. Provides functions to:
 * - Look up templates by name
 * - Expand template blocks into full Layer arrays
 * - Convert a template-based doc script into a renderable format
 *
 * Supports multiple viewport configurations for different aspect ratios.
 */

import type { Block } from '../../schemas/Doc.js';
import type {
  TemplateBlock,
  DocBlock,
  PersistentLayerConfig,
} from '../../schemas/BlockTemplates.js';
import type { Theme } from '../../schemas/Theme.js';
import type { MotionSpec } from '../../schemas/Motion.js';
import type { CustomTemplateDefinition } from '../../schemas/CustomTemplates.js';
import { isTemplateBlock } from '../../schemas/BlockTemplates.js';
import { DEFAULT_THEME as defaultTheme } from '../../schemas/themeLibrary.js';
import { expandPersistentLayers } from './persistentLayers.js';
import { resolveBlockTransition } from '../../schemas/Transitions.js';
import { resolveTemplateName } from './templateNames.js';
import { cloneData } from '../../internal/immutable.js';
import type { ViewportConfig } from '../../schemas/Viewport.js';
import type { SlideHeaderFooter } from '../headerFooter/slideChrome.js';
import { VIEWPORT_PRESETS, getViewportOrientation } from '../../schemas/Viewport.js';
import { annotationsForOrientation } from '../annotations.js';
import {
  isAnnotationTrack,
  type Annotation,
  type AnnotationTrackKey,
} from '../../schemas/Annotations.js';
import { buildRegistry, templateRegistry, type RuntimeTemplateRegistry } from './registry.js';
import {
  materializeBlockLayersWithRuntime,
  type ExpandedPersistentLayerSet,
  type LayerMaterializationDiagnostic,
  type LayerMaterializationFailureMode,
} from '../materializeBlockLayers.js';

export { TEMPLATE_METADATA } from './metadata.js';
export { TEMPLATE_AUTHORING_METADATA } from './authoringMetadata.js';
export type {
  TemplateAuthoringMetadata,
  TemplateAuthoringRole,
  TemplateBodyPolicy,
} from './authoringMetadata.js';
export type { TemplateMetadata } from './metadata.js';
export {
  AUTHORING_TRICKS,
  PRESENTATION_LAYOUT_GUIDE,
  PRESENTATION_LAYOUT_LABELS,
  TEMPLATE_GUIDES,
  authoringTricks,
  guideText,
  templateCatalog,
} from './authoringGuide.js';
export type {
  AuthoringTrick,
  AuthoringTrickOptions,
  GuideWording,
  GuidedTemplate,
  TemplateCatalogEntry,
  TemplateGuide,
} from './authoringGuide.js';
export { BLOCK_MEDIA_LAYOUT_POLICIES, getBlockMediaLayoutPolicy } from './mediaLayoutPolicy.js';
export type {
  BlockMediaLayoutPolicy,
  BuiltInTemplateName,
  NativeMediaLayout,
  NoMediaLayout,
  SupplementalMediaLayoutVariant,
  SupplementalMediaShape,
  SupplementalMediaVariantMatrix,
  TemplateMediaOwnership,
  UnconsumedMediaBehavior,
} from './mediaLayoutPolicy.js';

/**
 * Registry mapping template ids (the strings that appear in
 * `{[name]}` markdown annotations) to their implementation functions.
 *
 * Some implementation functions keep historical "Block" suffixes
 * (`titleBlock`, `quoteBlock`, `mapBlock`, `listBlock`) for source
 * readability — the registry surfaces them under the cleaner short
 * ids (`title`, `quote`, `map`, `list`). Internal aliases keep legacy
 * document names readable without expanding the public API surface.
 *
 * Note: coverBlock is not in the registry as it's used directly for
 * start blocks, not as a regular template in the block sequence.
 */
export {
  buildRegistry,
  templateRegistry,
  GEOMETRY_BOUND_TEMPLATES,
  isGeometryBoundTemplate,
} from './registry.js';
export type { RuntimeTemplateRegistry } from './registry.js';

export { materializeBlockLayers } from '../materializeBlockLayers.js';
export type {
  BlockLayerMaterialization,
  LayerMaterializationDiagnostic,
  LayerMaterializationFailureMode,
  LayerMaterializationSource,
  MaterializeBlockLayersOptions,
} from '../materializeBlockLayers.js';

export { resolveTemplateName } from './templateNames.js';

/**
 * Container templates render their parent block by consuming the block's
 * child headings (via `context.children`) — `diagram` draws them as nodes,
 * `drawing` as shapes, `layout` as absolutely-positioned layers. Those
 * children are therefore NOT independently renderable slides/sections;
 * render paths use {@link isContainerTemplate} to skip descending into
 * them (see `flattenRenderableBlocks`).
 */
export { CONTAINER_TEMPLATES } from './templateNames.js';

export { isContainerTemplate } from './templateNames.js';

export { TABLE_FED_TEMPLATES } from './templateNames.js';
export { FEATURE_BLOCK_TEMPLATES, isFeatureBlockTemplate } from './templateNames.js';

/**
 * Audio segment timing info for aligning blocks with audio.
 */
export interface AudioSegmentTiming {
  /** Start time of this segment in the overall timeline */
  startTime: number;
  /** Duration of this segment */
  duration: number;
}

/**
 * Options for expanding doc blocks.
 */
export interface ExpandDocBlocksOptions {
  /** Theme for template rendering (defaults to DEFAULT_THEME) */
  theme?: Theme;
  /** Viewport configuration (defaults to 16:9 landscape) */
  viewport?: ViewportConfig;
  /** Persistent layers for visual consistency across blocks */
  persistentLayers?: PersistentLayerConfig | false;
  /**
   * Audio segment timing information.
   * When provided, blocks are timed relative to their audio segment's start time,
   * ensuring proper synchronization with audio playback.
   */
  audioSegments?: AudioSegmentTiming[];
  /**
   * Split any block whose *scheduled* duration exceeds ~20s into repeated parts
   * so a single slide never lingers too long during timed playback (video).
   * Each part re-shows the same content — correct for a continuous medium, but
   * for discrete-slide consumers it produces duplicate slides. Emitters of
   * discrete slides (e.g. the PPTX exporter) pass `false` so one authored slide
   * stays one slide, matching the slideshow. Only affects the audio-timed path;
   * defaults to `true` to preserve video/narration pacing.
   */
  splitLongBlocks?: boolean;
  /**
   * Merge blocks whose *scheduled* duration falls under the ~5s minimum
   * transition gap into their predecessor, and drop trailing blocks that would
   * start just before a segment boundary. That pacing rule keeps timed playback
   * from flashing slides, but it REMOVES authored blocks from the sequence.
   * Discrete-slide consumers (the PPTX exporter) pass `false` so every authored
   * slide survives into the deck. Only affects the audio-timed path; defaults to
   * `true` to preserve video/narration pacing.
   */
  mergeShortBlocks?: boolean;
  /**
   * User-defined custom templates to merge onto the built-in registry
   * before expanding blocks. Typically passed straight from
   * `Doc.customTemplates`. Built-in names take precedence on collision.
   */
  customTemplates?: readonly CustomTemplateDefinition[];
  /** Failed templates render a visible fallback by default. */
  failureMode?: LayerMaterializationFailureMode;
  /** Receives structured template failures without hidden console output. */
  onDiagnostic?: (
    diagnostic: LayerMaterializationDiagnostic,
    block: DocBlock,
    blockIndex: number,
  ) => void;
  /**
   * Motion profile for template output (`calm` | `documentary` | `vibrant`
   * or a spec with overrides). Omitted → the theme's `renderStyle.motionProfile`,
   * else `calm`. Callers that render a `Doc` resolve it first with
   * `resolveMotionForDoc()` so `Doc.motion` and frontmatter take part.
   */
  motion?: MotionSpec | null;
  /** Intrinsic media aspect ratios for adaptive feature summaries. */
  mediaAspectRatios?: Readonly<Record<string, number>>;
  /**
   * The document's header and footer, drawn on every slide as
   * `MaterializeBlockLayersOptions.headerFooter` describes (`{[page]}` is
   * the authored block's number; the parts a long block is split into repeat
   * it). Off unless passed.
   */
  headerFooter?: SlideHeaderFooter | null;
}

/** A template block's annotations for a slide of `viewport`'s shape, as expanded-block fields. */
function blockAnnotationFields(
  block: DocBlock,
  viewport: ViewportConfig,
): Pick<Block, 'annotations' | 'annotationAspect'> {
  const chosen = annotationsForOrientation(block, getViewportOrientation(viewport));
  if (!chosen) return {};
  return {
    annotations: cloneData(chosen.annotations),
    ...(chosen.aspect ? { annotationAspect: chosen.aspect } : {}),
  };
}

/** Annotations as a slide that picks the block up `offset` seconds in shows them. */
function annotationsFrom(annotations: readonly Annotation[], offset: number): Annotation[] {
  return annotations.flatMap((annotation): Annotation[] => {
    const { from, until, ...shown } = cloneData(annotation);
    if (until !== undefined && until <= offset) return [];
    if ('at' in shown && isAnnotationTrack(shown.at))
      shown.at = { track: trackFrom(shown.at.track, offset) };
    return [
      {
        ...shown,
        ...(from !== undefined && from > offset ? { from: from - offset } : {}),
        ...(until !== undefined ? { until: until - offset } : {}),
      },
    ];
  });
}

/** A track's keys from `offset` on, opening where the point stands at that second. */
function trackFrom(track: readonly AnnotationTrackKey[], offset: number): AnnotationTrackKey[] {
  const keys = [...track].sort((a, b) => a.t - b.t).map((key) => ({ ...key, t: key.t - offset }));
  const later = keys.filter((key) => key.t > 0);
  const before = keys.filter((key) => key.t <= 0).pop();
  if (!before) return later;
  const next = later[0];
  const share = next ? -before.t / (next.t - before.t) : 0;
  const between = (a: number, b: number) => a + (b - a) * share;
  const start = next
    ? { ...before, x: between(before.x, next.x), y: between(before.y, next.y) }
    : before;
  return [{ ...start, t: 0 }, ...later];
}

/**
 * Materialize one block through the canonical layer contract, then add its
 * timeline envelope and resolved transition.
 */
function materializeScheduledBlock(
  sourceBlock: DocBlock,
  blockIndex: number,
  totalBlocks: number,
  theme: Theme,
  viewport: ViewportConfig,
  persistentLayers: PersistentLayerConfig | undefined,
  registry: RuntimeTemplateRegistry,
  failureMode: LayerMaterializationFailureMode,
  onDiagnostic?: ExpandDocBlocksOptions['onDiagnostic'],
  motion?: MotionSpec | null,
  mediaAspectRatios?: ExpandDocBlocksOptions['mediaAspectRatios'],
  headerFooter?: SlideHeaderFooter | null,
): Block {
  const slide = { index: blockIndex, total: totalBlocks };
  const expandedPersistentLayers: ExpandedPersistentLayerSet | undefined = persistentLayers && {
    bottomLayers: expandPersistentLayers(persistentLayers.bottomLayers, theme, slide),
    topLayers: expandPersistentLayers(persistentLayers.topLayers, theme, slide),
  };
  const materialized = materializeBlockLayersWithRuntime(
    sourceBlock,
    {
      theme,
      viewport,
      persistentLayers: persistentLayers ?? false,
      blockIndex,
      totalBlocks,
      failureMode,
      motion,
      mediaAspectRatios,
      headerFooter,
    },
    { registry, expandedPersistentLayers },
  );
  if (materialized.diagnostic) {
    onDiagnostic?.(materialized.diagnostic, sourceBlock, blockIndex);
  }

  const expandedBlock: Block = isTemplateBlock(sourceBlock)
    ? {
        id: sourceBlock.id,
        startTime: 0,
        duration: sourceBlock.duration,
        audioSegment: sourceBlock.audioSegment,
        ...(materialized.layers.length > 0 ? { layers: materialized.layers } : {}),
        transition: sourceBlock.transition,
        // A block its template could not draw was drawn as content. Name what
        // drew it, so renderers size its text as a content slide's: they skip
        // grow-to-fit by template name, and "comparisonBar" would keep a
        // paragraph at chart-label size.
        template:
          materialized.diagnostic?.code === 'template-drew-nothing'
            ? 'content'
            : sourceBlock.template,
        build: sourceBlock.build,
        buildTiming: sourceBlock.buildTiming,
        buildSource: sourceBlock.buildSource,
        sourceBlockId: sourceBlock.sourceBlockId,
        sourceCharOffset: sourceBlock.sourceCharOffset,
        // Words and marks over the picture (doc/annotations.ts): the renderer draws them on the
        // block's clock. A video source made for this slide's shape may bring its own.
        ...blockAnnotationFields(sourceBlock, viewport),
      }
    : {
        ...cloneData(sourceBlock as Block),
        ...(materialized.layers.length > 0 ? { layers: materialized.layers } : {}),
      };

  const transition = resolveBlockTransition(expandedBlock, theme, blockIndex);
  if (transition !== expandedBlock.transition) {
    expandedBlock.transition = transition;
  }
  return expandedBlock;
}

/**
 * Expand all template blocks in a doc, calculating start times.
 * Injects persistent layers (bottom/top) based on per-block flags.
 *
 * When audioSegments is provided, blocks are timed relative to their audio segment's
 * start time, ensuring blocks appear when their audio is playing. Blocks within each
 * segment are distributed proportionally across the segment duration.
 *
 * @param blocks - Array of template or raw blocks
 * @param options - Expansion options including theme, viewport, and persistent layers
 */
export function expandDocBlocks(blocks: DocBlock[], options: ExpandDocBlocksOptions = {}): Block[] {
  const opts: ExpandDocBlocksOptions = options;

  const theme = opts.theme ?? defaultTheme;
  const viewport = opts.viewport ?? VIEWPORT_PRESETS.landscape;
  const {
    persistentLayers,
    audioSegments,
    customTemplates,
    failureMode = 'fallback',
    onDiagnostic,
    splitLongBlocks: requestedSplit = true,
    mergeShortBlocks: requestedMerge = true,
    motion,
  } = opts;
  const totalBlocks = blocks.length;
  // Merge user-defined templates once, then share the immutable runtime view.
  const registry: RuntimeTemplateRegistry =
    customTemplates && customTemplates.length > 0
      ? buildRegistry(customTemplates)
      : (templateRegistry as unknown as RuntimeTemplateRegistry);

  // Callers that pass no config inherit the theme's atmosphere.
  const effectivePersistentLayers =
    persistentLayers === false ? undefined : (persistentLayers ?? theme.persistentLayers);

  // If no audio segments provided, use simple cumulative timing
  if (!audioSegments || audioSegments.length === 0) {
    let currentTime = 0;
    return blocks.map((block, index) => {
      const expandedBlock = materializeScheduledBlock(
        block,
        index,
        totalBlocks,
        theme,
        viewport,
        effectivePersistentLayers,
        registry,
        failureMode,
        onDiagnostic,
        motion,
        opts.mediaAspectRatios,
        opts.headerFooter,
      );
      expandedBlock.startTime = currentTime;
      currentTime += expandedBlock.duration;
      return expandedBlock;
    });
  }

  // A build carries pacing inside a slide. Splitting/merging its segment
  // would replay or erase authored steps, so a segment that holds one keeps
  // its resolved slide sequence; other segments keep their pacing.
  const buildSegments = new Set(
    blocks.filter(hasBlockBuilds).map((block) => (block as TemplateBlock).audioSegment ?? 0),
  );

  const blocksBySegment = new Map<number, { block: DocBlock; originalIndex: number }[]>();
  blocks.forEach((block, index) => {
    const segmentIndex = (block as TemplateBlock).audioSegment ?? 0;
    if (!blocksBySegment.has(segmentIndex)) {
      blocksBySegment.set(segmentIndex, []);
    }
    blocksBySegment.get(segmentIndex)!.push({ block, originalIndex: index });
  });

  // Expand blocks, timing them relative to their audio segment
  const expandedBlocks: Block[] = new Array(blocks.length);
  // Pacing parts of over-long blocks, keyed by the block they continue.
  const splitParts = new Map<Block, Block[]>();

  for (const [segmentIndex, segmentBlocks] of blocksBySegment) {
    const audioSegment = audioSegments[segmentIndex];
    const splitLongBlocks = requestedSplit && !buildSegments.has(segmentIndex);
    const mergeShortBlocks = requestedMerge && !buildSegments.has(segmentIndex);
    if (segmentBlocks.every(({ block }) => (block as TemplateBlock).timelineLocked === true)) {
      for (const { block, originalIndex } of segmentBlocks) {
        const expanded = materializeScheduledBlock(
          block,
          originalIndex,
          totalBlocks,
          theme,
          viewport,
          effectivePersistentLayers,
          registry,
          failureMode,
          onDiagnostic,
          motion,
          opts.mediaAspectRatios,
          opts.headerFooter,
        );
        expanded.startTime =
          (block as Partial<Block>).startTime ?? (block as TemplateBlock).sourceStartTime ?? 0;
        expanded.duration = block.duration;
        expandedBlocks[originalIndex] = expanded;
      }
      continue;
    }
    if (!audioSegment) {
      // No audio segment info - use simple sequential timing within the segment
      let offsetTime = 0;
      for (const { block, originalIndex } of segmentBlocks) {
        const expandedBlock = materializeScheduledBlock(
          block,
          originalIndex,
          totalBlocks,
          theme,
          viewport,
          effectivePersistentLayers,
          registry,
          failureMode,
          onDiagnostic,
          motion,
          opts.mediaAspectRatios,
          opts.headerFooter,
        );

        expandedBlock.startTime = offsetTime;
        offsetTime += expandedBlock.duration;
        expandedBlocks[originalIndex] = expandedBlock;
      }
      continue;
    }

    // Section headers (sectionHeader template) get their original duration since
    // the title is spoken at the start of the segment. Other blocks are scaled
    // to fill the remaining time.
    const sectionHeaderBlocks: typeof segmentBlocks = [];
    const contentBlocks: typeof segmentBlocks = [];

    for (const item of segmentBlocks) {
      const templateBlock = item.block as TemplateBlock;
      if (templateBlock.template === 'sectionHeader') {
        sectionHeaderBlocks.push(item);
      } else {
        contentBlocks.push(item);
      }
    }

    // Calculate fixed duration (section headers) and scalable duration (content)
    const fixedDuration = sectionHeaderBlocks.reduce((sum, { block }) => {
      return sum + ((block as TemplateBlock).duration ?? 0);
    }, 0);

    const contentBlockDuration = contentBlocks.reduce((sum, { block }) => {
      return sum + ((block as TemplateBlock).duration ?? 0);
    }, 0);

    const remainingDuration = audioSegment.duration - fixedDuration;

    // Scale factor only applies to content blocks
    const scaleFactor =
      contentBlockDuration > 0 && remainingDuration > 0
        ? remainingDuration / contentBlockDuration
        : 1;

    // First pass: expand all blocks and track which have source timing
    interface ExpandedSlideInfo {
      block: Block;
      originalIndex: number;
      templateBlock: TemplateBlock;
      hasSourceTiming: boolean;
    }
    const expandedInfos: ExpandedSlideInfo[] = [];

    for (const { block, originalIndex } of segmentBlocks) {
      const expandedBlock = materializeScheduledBlock(
        block,
        originalIndex,
        totalBlocks,
        theme,
        viewport,
        effectivePersistentLayers,
        registry,
        failureMode,
        onDiagnostic,
        motion,
        opts.mediaAspectRatios,
        opts.headerFooter,
      );

      const templateBlock = block as TemplateBlock;
      expandedInfos.push({
        block: expandedBlock,
        originalIndex,
        templateBlock,
        hasSourceTiming: typeof templateBlock.sourceStartTime === 'number',
      });
    }

    // Sort blocks within this segment.
    // When ANY block has source timing (from audio analysis), section headers
    // are placed first since they are intro cards for the segment. When there
    // is no source timing (e.g., preview/synthetic mode), keep original
    // document order so the slideshow matches what the author wrote.
    const hasAnySourceTiming = expandedInfos.some((info) => info.hasSourceTiming);

    expandedInfos.sort((a, b) => {
      if (hasAnySourceTiming) {
        const aIsHeader = a.templateBlock.template === 'sectionHeader';
        const bIsHeader = b.templateBlock.template === 'sectionHeader';

        // Section headers come first when we have audio-based timing
        if (aIsHeader && !bIsHeader) return -1;
        if (!aIsHeader && bIsHeader) return 1;

        // Both have source timing - sort by time
        if (a.hasSourceTiming && b.hasSourceTiming) {
          return a.templateBlock.sourceStartTime! - b.templateBlock.sourceStartTime!;
        }

        // One has timing, one doesn't - timing comes first
        if (a.hasSourceTiming && !b.hasSourceTiming) return -1;
        if (!a.hasSourceTiming && b.hasSourceTiming) return 1;
      }

      // Keep original document order
      return a.originalIndex - b.originalIndex;
    });

    // Second pass: assign start times
    // Slides with sourceStartTime use that; others fill gaps
    let offsetWithinSegment = 0;
    for (let i = 0; i < expandedInfos.length; i++) {
      const info = expandedInfos[i];
      const { block: expandedBlock, templateBlock } = info;

      // Use source timing if available, otherwise use sequential offset
      if (info.hasSourceTiming) {
        // Use the source timing - this is when the content is spoken
        const sourceStart = templateBlock.sourceStartTime!;
        expandedBlock.startTime = audioSegment.startTime + sourceStart;
        // Use source duration if available, otherwise use block duration
        if (typeof templateBlock.sourceDuration === 'number') {
          expandedBlock.duration = Math.max(5, templateBlock.sourceDuration);
        }
        offsetWithinSegment = sourceStart + expandedBlock.duration;
      } else if (templateBlock.template === 'sectionHeader') {
        // Section headers start at the beginning of the segment
        expandedBlock.startTime = audioSegment.startTime + offsetWithinSegment;
        offsetWithinSegment += expandedBlock.duration;
      } else {
        // No source timing - place after previous block
        expandedBlock.startTime = audioSegment.startTime + offsetWithinSegment;
        // Scale content block duration to fit
        const scaledDuration = expandedBlock.duration * scaleFactor;
        expandedBlock.duration = scaledDuration;
        offsetWithinSegment += scaledDuration;
      }

      expandedBlocks[info.originalIndex] = expandedBlock;
    }

    // Third pass: fix overlaps and gaps by adjusting durations
    // Sort by startTime for overlap detection
    const segmentExpandedBlocks = expandedInfos
      .map((info) => expandedBlocks[info.originalIndex])
      .sort((a, b) => a.startTime - b.startTime);

    for (let i = 0; i < segmentExpandedBlocks.length - 1; i++) {
      const current = segmentExpandedBlocks[i];
      const next = segmentExpandedBlocks[i + 1];
      const currentEnd = current.startTime + current.duration;

      if (currentEnd > next.startTime) {
        // Overlap - shorten current block to end when next begins
        current.duration = next.startTime - current.startTime;
      } else if (currentEnd < next.startTime - 0.5) {
        // Gap > 0.5s - extend current block to fill (visual continuity)
        // Same formula as overlap: snap to next block start
        current.duration = Math.max(0.1, next.startTime - current.startTime);
      }
    }

    // Minimum gap between any two transitions (including section boundaries).
    // No block should be visible for less than this before a transition occurs.
    const MIN_TRANSITION_GAP = 5;
    // Durations are sums and differences of narration times, so a slide
    // meant to last exactly the minimum can arrive as 4.999999 s. That is
    // rounding, not a slide too short to read, and must not be merged away.
    const GAP_TOLERANCE = 1e-3;
    const segmentEnd = audioSegment.startTime + audioSegment.duration;

    // Fourth pass: enforce minimum transition gap at section boundary.
    // Eliminate blocks from the end that would start within MIN_TRANSITION_GAP
    // of the section end (creating a jarring transition right before the next
    // section header). Loop to handle cascading eliminations.
    while (segmentExpandedBlocks.length > 1) {
      const lastBlock = segmentExpandedBlocks[segmentExpandedBlocks.length - 1];
      const timeFromLastToEnd = segmentEnd - lastBlock.startTime;

      if (
        mergeShortBlocks &&
        timeFromLastToEnd < MIN_TRANSITION_GAP - GAP_TOLERANCE &&
        lastBlock.template !== 'sectionHeader'
      ) {
        const prevBlock = segmentExpandedBlocks[segmentExpandedBlocks.length - 2];
        prevBlock.duration = segmentEnd - prevBlock.startTime;
        lastBlock.duration = 0;
        lastBlock.startTime = segmentEnd;
        segmentExpandedBlocks.pop();
      } else {
        // Extend last block to fill to segment end
        if (lastBlock.startTime + lastBlock.duration < segmentEnd) {
          lastBlock.duration = segmentEnd - lastBlock.startTime;
        }
        break;
      }
    }

    // Handle single-block segment
    if (segmentExpandedBlocks.length === 1) {
      const onlyBlock = segmentExpandedBlocks[0];
      if (onlyBlock.startTime + onlyBlock.duration < segmentEnd) {
        onlyBlock.duration = segmentEnd - onlyBlock.startTime;
      }
    }

    // Fifth pass: eliminate any remaining blocks shorter than MIN_TRANSITION_GAP.
    // Walk backwards and merge short blocks into their predecessor.
    // Skip index 0 (first block, typically section header) to preserve segment start.
    let changed = mergeShortBlocks;
    while (changed) {
      changed = false;
      for (let i = segmentExpandedBlocks.length - 1; i >= 1; i--) {
        const block = segmentExpandedBlocks[i];
        if (block.duration > 0 && block.duration < MIN_TRANSITION_GAP - GAP_TOLERANCE) {
          const prev = segmentExpandedBlocks[i - 1];
          const blockEnd = block.startTime + block.duration;
          prev.duration = blockEnd - prev.startTime;
          block.duration = 0;
          block.startTime = segmentEnd;
          segmentExpandedBlocks.splice(i, 1);
          changed = true;
          break; // Restart loop after modification
        }
      }
    }

    // Sixth pass: split blocks that are too long (>20s) so no single slide
    // lingers too long during timed playback. Each part re-shows the same
    // content, so this is pacing for a continuous medium (video) — not new
    // slides. Discrete-slide consumers (PPTX export) pass splitLongBlocks:false
    // so one authored slide stays one slide instead of N identical copies.
    const MAX_BLOCK_DURATION = 20;

    if (splitLongBlocks) {
      for (let i = 0; i < segmentExpandedBlocks.length; i++) {
        const block = segmentExpandedBlocks[i];

        if (block.duration > MAX_BLOCK_DURATION) {
          const numParts = Math.ceil(block.duration / MAX_BLOCK_DURATION);
          const partDuration = block.duration / numParts;

          // Only split if each part would meet minimum transition gap
          if (partDuration >= MIN_TRANSITION_GAP - GAP_TOLERANCE) {
            block.duration = partDuration;

            const parts: Block[] = [];
            for (let p = 1; p < numParts; p++) {
              const splitBlock: Block = {
                id: `${block.id}-split-${p}`,
                startTime: block.startTime + p * partDuration,
                duration: partDuration,
                audioSegment: block.audioSegment,
                layers: (block.layers ?? []).map((layer) => ({
                  ...cloneData(layer),
                  id: `${layer.id}-split-${p}`,
                })),
                transition: { type: 'dissolve', duration: 1.0 },
                template: block.template,
                ...(block.sourceBlockId ? { sourceBlockId: block.sourceBlockId } : {}),
                ...(block.annotations
                  ? {
                      annotations: annotationsFrom(block.annotations, p * partDuration),
                      annotationAspect: block.annotationAspect,
                    }
                  : {}),
              };
              parts.push(splitBlock);
            }
            splitParts.set(block, parts);
          }
        }
      }
    }
  }

  // Seat split parts directly after their source block. Appending them to the
  // end put them out of timeline order, so players indexing blocks by
  // position showed a jumping slide counter and next/prev skipped around.
  if (splitParts.size > 0) {
    const sequenced: Block[] = [];
    for (const block of expandedBlocks) {
      sequenced.push(block);
      const parts = block ? splitParts.get(block) : undefined;
      if (parts) sequenced.push(...parts);
    }
    expandedBlocks.splice(0, expandedBlocks.length, ...sequenced);
  }

  // Filter out zero-duration blocks (eliminated in earlier passes). With
  // `mergeShortBlocks: false` nothing was eliminated, so a zero-duration block
  // is an authored slide the discrete-deck caller still expects to receive;
  // the same holds in a segment that keeps its slides for a build.
  return requestedMerge
    ? expandedBlocks.filter(
        (block) => block && (block.duration > 0 || buildSegments.has(block.audioSegment ?? 0)),
      )
    : expandedBlocks.filter(Boolean);
}

/**
 * Get list of available template names.
 */
export function getAvailableTemplates(): string[] {
  return Object.keys(templateRegistry);
}

/**
 * Check if a template exists. Accepts both the canonical short id
 * (`title`, `quote`, `map`, `list`) and legacy aliases
 * (`titleBlock`, `quoteBlock`, `mapBlock`, `listBlock`).
 */
export function hasTemplate(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(templateRegistry, resolveTemplateName(name));
}

// Re-export types and utilities from schemas
export {
  isTemplateBlock,
  createTemplateContext,
  scaledFontSize,
} from '../../schemas/BlockTemplates.js';
export type {
  TemplateBlock,
  DocBlock,
  TemplateContext,
  PersistentLayerConfig,
} from '../../schemas/BlockTemplates.js';
export {
  DEFAULT_THEME,
  resolveTheme,
  getAvailableThemes,
  getThemeSummaries,
} from '../../schemas/themeLibrary.js';
export type {
  Theme,
  ThemeColorPalette,
  ThemeColorScheme,
  ThemeTypography,
  ThemeStyle,
  RenderStyle,
} from '../../schemas/Theme.js';
export { VIEWPORT_PRESETS, getViewport, getViewportOrientation } from '../../schemas/Viewport.js';
export type {
  ViewportConfig,
  ViewportPreset,
  ViewportOrientation,
} from '../../schemas/Viewport.js';
export { getLayoutHints, getTwoColumnPositions } from '../../schemas/LayoutStrategy.js';
export type { LayoutHints } from '../../schemas/LayoutStrategy.js';
export {
  expandPersistentLayers,
  getPersistentLayersFromTheme,
  resolvePersistentLayers,
  wrapWithPersistentLayers,
} from './persistentLayers.js';

// Re-export individual templates for direct access
export { titleBlock } from './titleBlock.js';
export { sectionHeader } from './sectionHeader.js';
export { bigText, fitBigTextSize, frostedBigTextLayout, BIG_TEXT_PLACEMENTS } from './bigText.js';
export type { BigTextPlacement, FrostedBigTextLayout } from './bigText.js';
export { contentBlock } from './contentBlock.js';
export { statHighlight } from './statHighlight.js';
export { quoteBlock } from './quoteBlock.js';
export { factCard } from './factCard.js';
export { twoColumn } from './twoColumn.js';
export { dateEvent } from './dateEvent.js';
export { imageWithCaption } from './imageWithCaption.js';
export { leftFeature, rightFeature } from './featureBlock.js';
export { bottomFeature, mediaOnly, topFeature } from './mediaFeatureBlock.js';
export { mapBlock } from './mapBlock.js';
export { coverBlock, expandCoverBlock } from './coverBlock.js';
export type { CoverBlockInput } from './coverBlock.js';
export { fullBleedQuote } from './fullBleedQuote.js';
export { listBlock } from './listBlock.js';
export {
  cardsBlock,
  conceptBuildStepTexts,
  cycleBlock,
  layersBlock,
  processBlock,
  splitConceptItem,
} from './conceptBlocks.js';
export type { ConceptItem, ConceptTemplateName } from './conceptBlocks.js';
export {
  funnelBlock,
  hubBlock,
  matrixBlock,
  pyramidBlock,
  statsBlock,
  vennBlock,
} from './conceptShapes.js';
export { isFigureText, readMatrixItems, splitStatItem, vennOverlapIndex } from './conceptItems.js';
export type { MatrixReading, StatItem } from './conceptItems.js';
// What each concept template takes, as data: counts, item form, fallbacks.
export {
  CONCEPT_MAX_DRAWN,
  CONCEPT_SPECS,
  conceptDowngrade,
  conceptDrawsAs,
  conceptItemCount,
  conceptItemsProblem,
} from './conceptSpecs.js';
export type {
  ConceptDowngrade,
  ConceptItemsOptions,
  ConceptSpec,
  ConceptSpecInput,
} from './conceptSpecs.js';
// How a Markdown author gets each drawing: the guide and a worked example per template.
export {
  MARKDOWN_SHAPE_EXAMPLES,
  markdownShapeExample,
  markdownShapeGuide,
  markdownShapeSummary,
} from './markdownShapeGuide.js';
export type { MarkdownShapeExample } from './markdownShapeGuide.js';
export { compareBlock, groupsBlock, pairsBlock } from './groupBlocks.js';
export { calloutBlock, insightBlock, keyPointBlock, readTableChart } from './proseBlocks.js';
export type { ChartReading } from './proseBlocks.js';
export { photoGrid } from './photoGrid.js';
export { definitionCard } from './definitionCard.js';
export { comparisonBar } from './comparisonBar.js';
export { pullQuote } from './pullQuote.js';
export { videoWithCaption } from './videoWithCaption.js';
export { videoPullQuote } from './videoPullQuote.js';
export { dataTable } from './dataTable.js';
export { diagramBlock } from './diagramBlock.js';
export { treeBlock } from './treeBlock.js';
export { timelineBlock } from './timelineBlock.js';
export { computeDiagramLayout } from './diagramLayout.js';
export type {
  DiagramLayout,
  DiagramNodePosition,
  DiagramEdge,
  DiagramLayoutOptions,
} from './diagramLayout.js';
export { drawingBlock } from './drawingBlock.js';
export {
  computeDrawingLayout,
  normalizeShapeKind,
  isShapeName,
  SHAPE_NAMES,
} from './drawingLayout.js';
export type {
  DrawingLayout,
  DrawingShape,
  DrawingShapeKind,
  DrawingConnector,
  DrawingLayoutOptions,
} from './drawingLayout.js';
export { layoutBlock } from './layoutBlock.js';
export { computeLayoutLayers } from './layoutLayout.js';
export type { LayoutLayersResult, LayoutLayerDefaults } from './layoutLayout.js';

// Re-export accent image utilities
export {
  accentForViewport,
  getAccentLayout,
  createAccentLayers,
  adjustY,
  DEFAULT_LAYOUT,
} from './accentImage.js';
export type { AccentLayout } from './accentImage.js';

// Re-export the caption-over-a-picture layout (the theme's style.caption backdrop)
export { captionLayers, CAPTION_CENTER_Y_PCT } from './captionBackdrop.js';
export type { CaptionLayerOptions, CaptionPosition } from './captionBackdrop.js';
