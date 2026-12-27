import { resolveDocBuildTiming } from '@bendyline/squisq/doc';
/**
 * useDocPlayback Hook
 *
 * Manages the playback state for a visual doc, including which block
 * is currently active, transition states, and synchronization with audio.
 *
 * This hook provides:
 * - Current block determination based on time
 * - Transition tracking (entering/exiting blocks)
 * - Manual navigation (next/prev block)
 * - Time-based seeking
 * - Automatic expansion of template blocks
 */

import { useMemo, useCallback, useRef, useState } from 'react';
import { resolveMotionForDoc, type MotionSpec } from '@bendyline/squisq/schemas';
import type { Doc, Block, DocBlock } from '@bendyline/squisq/schemas';
import type { Theme } from '@bendyline/squisq/schemas';
import {
  DEFAULT_THEME,
  getBlockAtTime,
  resolveBlockTransition,
  resolveTransitionDuration,
} from '@bendyline/squisq/schemas';
import {
  expandDocBlocks,
  flattenRenderableBlocks,
  readDocHeaderFooter,
  isTemplateBlock,
  resolvePersistentLayers,
  VIEWPORT_PRESETS,
  withSlideChrome,
  type SlideHeaderFooter,
  type ViewportConfig,
} from '@bendyline/squisq/doc';
import { useFeatureMediaAspectRatios } from './useFeatureMediaAspectRatios.js';

interface PlaybackState {
  /** Currently visible block */
  currentBlock: Block | null;
  /** Index of current block */
  currentBlockIndex: number;
  /** Previous block (for transitions) */
  previousBlock: Block | null;
  /** Whether current block is entering */
  isEntering: boolean;
  /** Whether previous block is exiting */
  isExiting: boolean;
  /** Time relative to current block start */
  blockTime: number;
  /** Progress through current block (0-1) */
  blockProgress: number;
  /** Overall progress through doc (0-1) */
  docProgress: number;
  /** Expanded blocks (templates converted to full blocks with layers) */
  blocks: Block[];
}

interface PlaybackActions {
  /** Go to next block */
  nextBlock: () => void;
  /** Go to previous block */
  prevBlock: () => void;
  /** Go to specific block by index */
  goToBlock: (index: number) => void;
  /**
   * Let the identified block enter without remounting the outgoing block.
   * Used when another interaction (such as a swipe) already removed it.
   */
  suppressOutgoingForNextBlock: (blockId: string) => void;
}

export interface UseDocPlaybackOptions {
  /** Fallback media root for intrinsic feature metadata. */
  basePath?: string;
  /** Target viewport used to materialize template blocks. */
  viewport?: ViewportConfig;
  /** Active theme used for materialization and transition defaults. */
  theme?: Theme;
  /** Host seek callback used by block navigation actions. */
  onSeek?: (time: number) => void;
  /**
   * Whether real audio-segment timing should reshape the authored block
   * sequence. Synthetic preview tracks are only a playback clock; treating
   * them as narration can merge short authored slides to satisfy narration
   * pacing rules.
   */
  useAudioSegmentTiming?: boolean;
  /**
   * Derive the outgoing (exiting) block from block order instead of from the
   * block rendered last. Offline capture seeks frames out of order (resume,
   * dedupe, sampling), so the crossfade partner must be a pure function of
   * time. Live playback keeps the render-history path so swipes and manual
   * jumps crossfade from what the viewer actually saw.
   */
  deterministicTransitions?: boolean;
  /**
   * Motion profile override. Omitted → the doc's own `motion` / frontmatter
   * `squisq-motion`, then the theme's `renderStyle.motionProfile`, then `calm`.
   */
  motion?: MotionSpec | null;
  /**
   * The document's header and footer (`squisq-header` / `squisq-footer`),
   * drawn on every slide. `false` leaves them off; `now` fixes the date
   * `{[date]}` shows (default: when the player mounted, so every slide agrees).
   * `uncountedSlides` leaves leading slides unnumbered: 1 when the first
   * block is drawn as the cover.
   */
  headerFooter?: false | { now?: Date; locale?: string; uncountedSlides?: number };
}

export function useDocPlayback(
  script: Doc | null,
  currentTime: number,
  options: UseDocPlaybackOptions = {},
): PlaybackState & PlaybackActions {
  const {
    viewport = VIEWPORT_PRESETS.landscape,
    theme,
    onSeek,
    useAudioSegmentTiming = true,
    deterministicTransitions = false,
    motion: motionOverride,
    basePath = '.',
    headerFooter: headerFooterOption,
  } = options;
  const [mountedAt] = useState(() => new Date());
  const frontmatter = script?.frontmatter;
  const headerFooterNow =
    headerFooterOption === false ? undefined : (headerFooterOption?.now ?? mountedAt);
  const headerFooterLocale = headerFooterOption ? headerFooterOption.locale : undefined;
  const uncountedSlides = headerFooterOption ? headerFooterOption.uncountedSlides : undefined;
  const slideHeaderFooter = useMemo((): SlideHeaderFooter | null => {
    if (!headerFooterNow) return null;
    const { header, footer } = readDocHeaderFooter(frontmatter);
    if (!header && !footer) return null;
    return {
      header,
      footer,
      now: headerFooterNow,
      locale: headerFooterLocale,
      ...(uncountedSlides ? { uncountedSlides } : {}),
    };
  }, [frontmatter, headerFooterNow, headerFooterLocale, uncountedSlides]);
  const mediaAspectRatios = useFeatureMediaAspectRatios(
    script?.blocks,
    basePath,
    theme ?? DEFAULT_THEME,
  );
  // Expand any template blocks into full blocks
  const blocks = useMemo(() => {
    if (!script?.blocks) {
      return [];
    }

    // Flatten nested block hierarchy (markdown-derived docs have children).
    // `flattenRenderableBlocks` skips the children of container templates
    // (`diagram`, `drawing`) — those are consumed by the parent's render as
    // nodes/shapes, so they must not also appear as their own slides.
    const flatBlocks = flattenRenderableBlocks(script.blocks);

    const hasTemplates = flatBlocks.some(isTemplateBlock);

    // Doc persistent layers win wholesale; docs without any inherit the
    // theme's (see resolvePersistentLayers). Passed as a narrow object so
    // the memo deps stay field-precise.
    const resolvedTheme = theme ?? DEFAULT_THEME;
    const persistentLayers = resolvePersistentLayers(
      { persistentLayers: script.persistentLayers },
      resolvedTheme,
    );

    if (hasTemplates) {
      const audioSegments = useAudioSegmentTiming
        ? script.audio?.segments?.map((seg) => ({
            startTime: seg.startTime,
            duration: seg.duration,
          }))
        : undefined;

      const expanded = expandDocBlocks(flatBlocks as DocBlock[], {
        audioSegments,
        viewport,
        mediaAspectRatios,
        persistentLayers,
        theme,
        motion: resolveMotionForDoc(
          { motion: script.motion, frontmatter: script.frontmatter },
          resolvedTheme,
          motionOverride,
        ),
        // Custom (user-defined) templates inlined into the doc's
        // frontmatter — see CustomTemplates.ts. Merged onto the
        // built-in registry so blocks annotated with `{[myhero]}`
        // resolve through the user's design.
        customTemplates: script.customTemplates,
        headerFooter: slideHeaderFooter,
      });
      return resolveDocBuildTiming(script, expanded);
    }

    // All raw blocks — used as-is except for the theme's default transition
    // fallback and the document's header/footer (copies, never mutations:
    // these blocks are caller-owned).
    return flatBlocks.map((block, index) => {
      const transition = resolveBlockTransition(block, resolvedTheme, index);
      const ownLayers = block.layers ?? [];
      const layers =
        slideHeaderFooter && block.useHeaderFooter !== false
          ? withSlideChrome(ownLayers, slideHeaderFooter, {
              theme: resolvedTheme,
              viewport,
              index,
              total: flatBlocks.length,
            })
          : ownLayers;
      if (transition === block.transition && layers === ownLayers) return block;
      return {
        ...block,
        transition,
        ...(layers !== ownLayers ? { layers } : {}),
      };
    });
  }, [
    script,
    motionOverride,
    mediaAspectRatios,
    viewport,
    theme,
    useAudioSegmentTiming,
    slideHeaderFooter,
  ]);

  const currentBlock = useMemo(() => getBlockAtTime(blocks, currentTime), [blocks, currentTime]);

  const currentBlockIndex = useMemo(
    () => (currentBlock ? blocks.indexOf(currentBlock) : -1),
    [blocks, currentBlock],
  );

  const blockTime = currentBlock ? Math.max(0, currentTime - currentBlock.startTime) : 0;
  const blockProgress =
    !currentBlock || currentBlock.duration === 0
      ? 0
      : Math.min(1, blockTime / currentBlock.duration);
  const docProgress =
    !script || script.duration === 0 ? 0 : Math.min(1, currentTime / script.duration);

  // `isEntering` ("within the transition's duration") is derived during render: an
  // effect lags a frame, so a new block would paint settled and then snap back to the
  // start of its entrance. The outgoing block is kept in refs written during render for
  // the same reason: the crossfade needs it on its first frame. Real-time playback and
  // frame-seeked export take the same path.
  const outgoingBlockRef = useRef<Block | null>(null);
  const activeBlockIdRef = useRef<string | null>(null);
  const lastRenderedBlockRef = useRef<Block | null>(null);
  const suppressOutgoingTargetRef = useRef<string | null>(null);
  const suppressOutgoingForNextBlock = useCallback((blockId: string) => {
    // The managed cover is outside the document timeline, so revealing block
    // one can target the block that is already active underneath it. Clear any
    // stale outgoing context immediately; the cover visibility update will
    // provide the render that observes this ref change.
    if (activeBlockIdRef.current === blockId) {
      outgoingBlockRef.current = null;
      suppressOutgoingTargetRef.current = null;
      return;
    }
    suppressOutgoingTargetRef.current = blockId;
  }, []);
  if (currentBlock && currentBlock.id !== activeBlockIdRef.current) {
    // A swipe has already carried the outgoing slide fully off-screen. Keep
    // the incoming block's own transition, but do not re-mount the old block
    // as transition context when the armed destination becomes active.
    const suppressOutgoing = suppressOutgoingTargetRef.current === currentBlock.id;
    outgoingBlockRef.current = suppressOutgoing ? null : lastRenderedBlockRef.current;
    // Consume on the first real block change even if the destination did not
    // match (for example, a host performed a different seek in between).
    suppressOutgoingTargetRef.current = null;
    activeBlockIdRef.current = currentBlock.id;
  }
  lastRenderedBlockRef.current = currentBlock;

  const transitionDuration = currentBlock?.transition
    ? resolveTransitionDuration(currentBlock.transition)
    : 0;
  const isEntering = !!currentBlock && transitionDuration > 0 && blockTime < transitionDuration;
  const outgoingBlock = deterministicTransitions
    ? currentBlockIndex > 0
      ? (blocks[currentBlockIndex - 1] ?? null)
      : null
    : outgoingBlockRef.current;
  // Only crossfade a genuinely different outgoing block (guards restarts/seeks
  // where the "previous" resolves to the same block).
  const isExiting = isEntering && outgoingBlock != null && outgoingBlock.id !== currentBlock?.id;
  const previousBlock = isExiting ? outgoingBlock : null;

  const goToBlock = useCallback(
    (index: number) => {
      if (!script || index < 0 || index >= blocks.length) return;
      const targetBlock = blocks[index];
      if (targetBlock) {
        onSeek?.(targetBlock.startTime);
      }
    },
    [script, blocks, onSeek],
  );

  const nextBlock = useCallback(() => {
    if (currentBlockIndex < blocks.length - 1) {
      return goToBlock(currentBlockIndex + 1);
    }
  }, [currentBlockIndex, blocks.length, goToBlock]);

  const prevBlock = useCallback(() => {
    if (currentBlockIndex > 0) {
      return goToBlock(currentBlockIndex - 1);
    }
  }, [currentBlockIndex, goToBlock]);

  return {
    currentBlock,
    currentBlockIndex,
    previousBlock,
    isEntering,
    isExiting,
    blockTime,
    blockProgress,
    docProgress,
    nextBlock,
    prevBlock,
    goToBlock,
    suppressOutgoingForNextBlock,
    blocks,
  };
}
