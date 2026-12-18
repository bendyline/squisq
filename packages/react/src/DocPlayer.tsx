import { useBuildNavigation } from './hooks/useBuildNavigation';
/**
 * DocPlayer Component
 *
 * Main component for playing visual stories. Combines audio playback
 * with synchronized SVG block animations. Supports both interactive
 * browser playback and headless rendering for video export.
 *
 * Features:
 * - Audio synchronization with multiple MP3 segments
 * - Block transitions (fade, dissolve, slide)
 * - Playback controls (play/pause, seek, next/prev)
 * - Progress display
 * - Instance-scoped render API for deterministic video capture
 * - Pluggable audio controller for different environments (browser, EFB)
 * - Multiple control layouts: overlay (default), sidebar, bottom
 *
 * Related Files:
 * - DocControlsOverlay.tsx -- Default overlay controls (or the host's, renderPlaybackControls)
 * - DocProgressBar.tsx -- Extracted progress bar
 * - DocControlsSidebar.tsx -- Vertical sidebar controls
 * - DocPlayerWithSidebar.tsx -- Wrapper for sidebar layout
 * - types.ts -- Shared control types
 */

import {
  Fragment,
  useId,
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  type CSSProperties,
} from 'react';
import { flushSync } from 'react-dom';
import type {
  Doc,
  Block,
  Layer,
  TextLayer,
  StartBlockConfig,
  DocBlock,
} from '@bendyline/squisq/schemas';
import {
  isTemplateBlock,
  getBlockAtTime,
  getCaptionAtTime,
  resolveMediaSchedule,
  getDocPlaybackDuration,
  resolveMotionForDoc,
} from '@bendyline/squisq/schemas';
import { MediaClipLayer } from './MediaClipLayer';
import { useMediaClipDurations } from './hooks/useMediaClipDurations';
import { applySurface, pipStyleVars } from '@bendyline/squisq/schemas';
import { ProcessedAudioContext } from './hooks/MediaContext';
import { useRenderImageAspects } from './hooks/useRenderImageAspects';
import { BlockRenderer } from './BlockRenderer';
import { CaptionOverlay } from './CaptionOverlay';
import { useAutoSurface } from './hooks/useAutoSurface';
import { useAudioSync } from './hooks/useAudioSync';
import { useScreenWakeLock } from './hooks/useScreenWakeLock';
import { useDocPlayback } from './hooks/useDocPlayback';
import { useViewportOrientation } from './hooks/useViewportOrientation';
import { useSlideSwipe } from './hooks/useSlideSwipe';
import {
  expandCoverBlock,
  createTemplateContext,
  markdownToDoc,
  VIEWPORT_PRESETS,
} from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { PlaybackControls } from './DocControlsOverlay';
import { SlideshowControls } from './DocControlsSlideshow';
import {
  slideshowBlockLabel,
  slideshowCounter,
  useCoverPlaybackDoc,
} from './docPlayer/coverPlayback';
import { useHeaderFooterBandVars } from './docPlayer/headerFooterBands';
import { DocProgressBar } from './DocProgressBar';
import { LinearDocView } from './LinearDocView';
import { DashboardView } from './DashboardView';
import { FlashcardView } from './FlashcardView';
import type {
  PlaybackState,
  PlaybackActions,
  CaptionStyle,
  CaptionMode,
  SlideNavActions,
  SquisqRenderAPI,
} from './types';

import type { DocPlayerProps } from './DocPlayerProps';
export type { DocPlayerProps, DocPlayerFlashcardOptions } from './DocPlayerProps';
import { buildSegmentTitleMap } from './docPlayer/segmentTitles';
import { resolveDocPlayerAppearance } from './docPlayer/playerAppearance';
import { blockVideoSourceTime, seekVideoToFrame } from './docPlayer/renderReadiness';

// Dev-only, browser-safe environment probe. Bundlers substitute the
// `process.env.NODE_ENV` expression; bare browsers without a bundler have
// no `process` at all and are treated as production (no warning noise).
function isDevEnvironment(): boolean {
  try {
    return typeof process !== 'undefined' && process.env.NODE_ENV !== 'production';
  } catch {
    return false;
  }
}

// One-shot flag for the missing-stylesheet warning (module-level so the
// warning fires at most once per page, not once per player instance).
let warnedMissingStyles = false;

const VISUAL_UPDATE_FALLBACK_MS = 100;
const RENDER_TIME_EPSILON_SECONDS = 0.000_001;

interface RenderCommitWaiter {
  time: number;
  resolve: () => void;
  reject: (error: Error) => void;
}

/**
 * Wait for the browser to present a React/DOM update without depending on
 * requestAnimationFrame forever. Chromium suspends animation frames when a
 * tab or Electron renderer is backgrounded; render-mode callers still need
 * their seek promise to settle so offline frame capture can continue.
 */
function waitForVisualUpdate(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let animationFrame: number | null = null;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(fallback);
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
      resolve();
    };
    const fallback = window.setTimeout(
      finish,
      document.visibilityState === 'visible' ? VISUAL_UPDATE_FALLBACK_MS : 0,
    );

    if (document.visibilityState !== 'visible') return;

    animationFrame = window.requestAnimationFrame(finish);
  });
}

/**
 * Front-door component: resolves the `doc` / `markdown` props into a Doc
 * and renders a themed empty state when neither is provided. The playback
 * machinery lives in `DocPlayerContent` so its hook order never changes
 * when a doc appears or disappears.
 */
export function DocPlayer(props: DocPlayerProps) {
  const { doc, markdown } = props;

  // Parse markdown into a Doc only when no explicit doc is supplied.
  const markdownDoc = useMemo(
    () => (!doc && markdown !== undefined ? markdownToDoc(parseMarkdown(markdown)) : undefined),
    [doc, markdown],
  );

  const resolvedDoc = doc ?? markdownDoc;

  if (!resolvedDoc) {
    return <div className="doc-player doc-player--empty" />;
  }

  // Flashcards is a peer rendition over the ORIGINAL nested block tree. Keep
  // it outside the timeline player: slideshow playback flattens descendants,
  // while card materialization needs those parent/child boundaries intact.
  if (props.displayMode === 'flashcards') {
    return (
      <div className="doc-player doc-player--flashcards">
        <FlashcardView
          {...props.flashcards}
          doc={resolvedDoc}
          basePath={props.basePath}
          theme={props.theme}
          globalKeyboardShortcuts={props.globalKeyboardShortcuts}
          showCodeCopyButton={props.showCodeCopyButton}
          onCopyCode={props.onCopyCode}
          fenceRenderers={props.fenceRenderers}
          viewport={props.forceViewport}
        />
      </div>
    );
  }

  return <DocPlayerContent {...props} doc={resolvedDoc} />;
}

interface DocPlayerContentProps extends DocPlayerProps {
  doc: Doc;
}

function DocPlayerContent({
  doc,
  basePath = '.',
  renderMode = false,
  animationsEnabled = true,
  buildsEnabled = true,
  autoPlay = false,
  loop = false,
  onEnded,
  onTimeUpdate,
  audioController: externalAudioController,
  audioMode = 'media',
  showControls = true,
  showScrubber = false,
  muted = false,
  captionsEnabled: captionsEnabledProp,
  onCaptionsToggle,
  onPlaybackStateChange,
  onControlsReady,
  onRenderAPIReady,
  renderVideoFrameSelector,
  processedAudio,
  isFullscreen = false,
  onFullscreenToggle,
  onBlockMarkers,
  forceViewport,
  displayMode = 'video',
  dashboardLayout,
  dashboardShowTitle,
  dashboardStyle,
  dashboardDocumentTitle,
  showCoverSlide,
  coverSlideTemplate,
  coverSlideDuration,
  coverSlidePlayback,
  coverVisible,
  theme,
  motion: motionProp,
  surface,
  captionStyle = 'standard',
  captionPosition,
  videoPresentation,
  pipSize,
  pipShape,
  pipPosition,
  enableSwipe = true,
  globalKeyboardShortcuts = false,
  showCodeCopyButton = false,
  onCopyCode,
  fenceRenderers,
  tableContentRenderer,
  renderSlideshowControls,
  renderPlaybackControls,
}: DocPlayerContentProps) {
  const isSlideshowMode = displayMode === 'slideshow';
  const isLinearMode = displayMode === 'linear';
  const isDashboardMode = displayMode === 'dashboard';
  const audioRef = useRef<HTMLAudioElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const playerId = `squisq-player-${useId().replace(/:/g, '')}`;

  // Tap-to-toggle play/pause feedback animation
  const [tapFeedback, setTapFeedback] = useState<'play' | 'pause' | null>(null);
  const tapFeedbackTimer = useRef<ReturnType<typeof setTimeout>>();

  // Detect viewport orientation for responsive docs
  // forceViewport takes precedence (used by render mode with explicit viewport and constrained panels)
  // In render mode without forceViewport, default to landscape for backward compatibility
  const { viewport } = useViewportOrientation();
  const activeViewport = forceViewport || (renderMode ? VIEWPORT_PRESETS.landscape : viewport);
  const activeOrientation = activeViewport.height > activeViewport.width ? 'portrait' : 'landscape';

  // Check for debug mode via URL parameter
  const isDebugMode = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('debug') === 'true';
  }, []);

  // Use internal HTML5 audio sync if no external controller is given.
  // A synthetic clock has no media to take its length from, so the document's
  // own timeline is the length. Intrinsic clip durations aren't resolved this
  // early in the render; scheduled media that outruns the block timeline
  // extends `mediaSchedule`, not the clock — the same bound render mode uses.
  const syntheticDuration = useMemo(
    () => (audioMode === 'synthetic' ? getDocPlaybackDuration(doc) : 0),
    [audioMode, doc],
  );
  const internalAudio = useAudioSync(
    audioRef,
    doc.audio,
    basePath,
    !externalAudioController,
    audioMode,
    syntheticDuration,
  );

  // Use external controller if provided, otherwise fall back to internal
  const audio = externalAudioController || internalAudio;

  // Dev-only sentinel: warn once when the package stylesheet isn't loaded.
  // The stylesheet sets `--squisq-styles-loaded: 1` on `.doc-player`; if the
  // mounted container computes an empty value, the CSS never made it in.
  useEffect(() => {
    if (warnedMissingStyles || !isDevEnvironment()) return;
    const el = containerRef.current;
    if (!el || typeof getComputedStyle !== 'function') return;
    const value = getComputedStyle(el).getPropertyValue('--squisq-styles-loaded');
    if (!value.trim()) {
      warnedMissingStyles = true;
      console.warn(
        '[squisq] @bendyline/squisq-react/styles is not loaded — import "@bendyline/squisq-react/styles"',
      );
    }
  }, []);

  // Destructure for convenience
  const {
    currentTime: audioCurrentTime,
    isPlaying,
    currentSegment,
    totalDuration,
    isEnded,
    isReady: isAudioReady,
    isBuffering = false,
    isAvailable,
    unavailableMessage,
    play,
    pause,
    toggle,
    seekTo,
    skipToSegment: _skipToSegment,
    restart,
  } = audio;

  // Offline rendering owns a deterministic visual clock. It must not wait for
  // an audio controller to load or publish a new state snapshot before React
  // can render the requested frame. Interactive/debug playback keeps using the
  // controller clock exactly as before.
  const [renderClock, setRenderClock] = useState<{ doc: Doc; time: number } | null>(null);
  const renderTimeOverride = renderClock?.doc === doc ? renderClock.time : null;

  // Keep the screen on while someone watches. Offline rendering has no viewer;
  // video export holds its own lock.
  useScreenWakeLock(isPlaying && !renderMode);
  const currentTime = renderMode ? (renderTimeOverride ?? audioCurrentTime) : audioCurrentTime;

  // Timed media clips (block.media + doc.documentMedia) resolved to absolute
  // doc-timeline coordinates. Empty for documents without the media model, so
  // <MediaClipLayer> renders nothing and the legacy audio path is unaffected.
  // An unlocked video with no authored out-point is capped to its own probed
  // length so it ends (and goes inactive/hidden) instead of freezing on its
  // last frame until the document ends — the probe map refines the schedule as
  // durations arrive; without it the historical fill-to-end schedule is used.
  const rawSchedule = useMemo(() => resolveMediaSchedule(doc), [doc]);
  const clipDurations = useMediaClipDurations(rawSchedule, basePath);
  // Edited clips play their processed render when one exists (see processedAudio).
  const mediaSchedule = useMemo(
    () =>
      resolveMediaSchedule(doc, {
        intrinsicDuration: (clip) => clipDurations.get(clip.src),
        ...(processedAudio ? { processedAudio } : {}),
      }),
    [doc, clipDurations, processedAudio],
  );

  /**
   * Start audible timeline media while the browser still associates the call
   * with the user's Play gesture. Waiting for the `isPlaying` render and then
   * calling `play()` from VideoLayer/MediaClipLayer effects loses Chromium's
   * transient user activation. The resulting NotAllowedError used to leave a
   * recorded camera clip on its first frame and its scheduled narration mute.
   *
   * The normal follower effects still own seeking, drift correction, and
   * pause/end behavior; this is only the gesture-time playback unlock.
   */
  const startActiveTimelineMedia = useCallback(() => {
    if (renderMode) return;
    const root = containerRef.current;
    if (!root) return;

    const activeMedia = root.querySelectorAll<HTMLMediaElement>(
      '.doc-player__block--active video[data-clip-start], [data-clip-id][data-active="true"]',
    );
    activeMedia.forEach((element) => {
      const playPromise = element.play();
      if (playPromise) playPromise.catch(() => {});
    });
  }, [renderMode]);

  const playWithTimelineMedia = useCallback(() => {
    startActiveTimelineMedia();
    return play();
  }, [play, startActiveTimelineMedia]);

  const toggleWithTimelineMedia = useCallback(() => {
    if (!isPlaying) startActiveTimelineMedia();
    return toggle();
  }, [isPlaying, startActiveTimelineMedia, toggle]);

  // Refs for frequently-changing values used in the keyboard handler,
  // so the handler callback doesn't need to be recreated every frame.
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const committedRenderTimeRef = useRef(currentTime);
  const renderCommitWaitersRef = useRef<RenderCommitWaiter[]>([]);
  const renderVideoFrameSelectorRef = useRef(renderVideoFrameSelector);
  renderVideoFrameSelectorRef.current = renderVideoFrameSelector;
  /** Block elements (and their role classes) as of the last render seek. */
  const presentedBlocksRef = useRef<Array<{ element: Element; className: string }> | null>(null);
  const totalDurationRef = useRef(totalDuration);
  totalDurationRef.current = totalDuration;
  const expandedBlocksLenRef = useRef(0);

  // DOM mutations for this render are complete before a layout effect runs.
  // Resolve seek callers here instead of guessing how many display refreshes
  // React needs. This works in throttled/background renderers because it does
  // not depend on requestAnimationFrame.
  useLayoutEffect(() => {
    committedRenderTimeRef.current = currentTime;
    const pending = renderCommitWaitersRef.current;
    renderCommitWaitersRef.current = pending.filter((waiter) => {
      if (Math.abs(waiter.time - currentTime) > RENDER_TIME_EPSILON_SECONDS) return true;
      waiter.resolve();
      return false;
    });
  }, [currentTime]);

  useEffect(
    () => () => {
      const error = new Error('DocPlayer unmounted before the requested frame committed.');
      renderCommitWaitersRef.current.splice(0).forEach((waiter) => waiter.reject(error));
    },
    [],
  );

  const waitForRenderCommit = useCallback((time: number): Promise<void> => {
    if (Math.abs(committedRenderTimeRef.current - time) <= RENDER_TIME_EPSILON_SECONDS) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      renderCommitWaitersRef.current.push({ time, resolve, reject });
    });
  }, []);

  // Tap the player surface to toggle play/pause (disabled in slideshow and linear mode)
  const handleContainerClick = useCallback(
    (e: React.MouseEvent) => {
      if (renderMode || isLinearMode) return;
      const target = e.target as HTMLElement;
      if (isSlideshowMode) {
        // The keyboard shortcuts are intentionally scoped to the focused player.
        // A presentation surface is not naturally focusable on click, so focus it
        // explicitly while preserving native focus for its controls.
        if (!target.closest('button, a, input, textarea, select, [contenteditable="true"]')) {
          containerRef.current?.focus({ preventScroll: true });
        }
        return;
      }
      // Don't toggle if user clicked a control element
      if (
        target.closest(
          'button, a, input, textarea, select, [contenteditable="true"], .doc-player__controls, .doc-player__scrubber, .doc-controls-sidebar, .doc-controls-slideshow',
        )
      )
        return;
      containerRef.current?.focus({ preventScroll: true });
      toggleWithTimelineMedia();
      // Show visual feedback (show the state we're transitioning TO)
      const nextState = isPlaying ? 'pause' : 'play';
      setTapFeedback(nextState);
      clearTimeout(tapFeedbackTimer.current);
      tapFeedbackTimer.current = setTimeout(() => setTapFeedback(null), 600);
    },
    [renderMode, toggleWithTimelineMedia, isPlaying, isSlideshowMode, isLinearMode],
  );

  // Resolve surface (light/dark paper) and apply it to the theme before
  // handing off to downstream renderers. Orthogonal to the editorial theme.
  const autoSurface = useAutoSurface(surface === 'auto');
  const resolvedSurface = surface === 'auto' ? autoSurface : surface;
  const appearance = useMemo(
    () =>
      resolveDocPlayerAppearance(doc, {
        theme,
        videoPresentation,
        pipSize,
        pipShape,
        pipPosition,
        showCoverSlide,
        coverSlideTemplate,
        coverSlideDuration,
        coverSlidePlayback,
      }),
    [
      doc,
      theme,
      videoPresentation,
      pipSize,
      pipShape,
      pipPosition,
      showCoverSlide,
      coverSlideTemplate,
      coverSlideDuration,
      coverSlidePlayback,
    ],
  );
  const effectiveTheme = useMemo(() => {
    const base = appearance.theme;
    return resolvedSurface ? applySurface(base, resolvedSurface) : base;
  }, [appearance.theme, resolvedSurface]);

  // Theme-driven picture-in-picture frame (border / shadow / corner radius),
  // exposed as CSS custom properties on the player root for the PiP stylesheet.
  const resolvedPipStyle = useMemo(() => pipStyleVars(effectiveTheme), [effectiveTheme]);
  // Header/footer band extents, so captions and slideshow controls clear them.
  const bandVars = useHeaderFooterBandVars(doc, activeViewport);
  const pipVars = { ...resolvedPipStyle, ...bandVars } as CSSProperties;
  const pipFrameStyle = useMemo(
    () => ({
      border: resolvedPipStyle['--squisq-pip-border'],
      borderRadius: resolvedPipStyle['--squisq-pip-radius'],
      boxShadow: resolvedPipStyle['--squisq-pip-shadow'],
    }),
    [resolvedPipStyle],
  );

  // The cover's layers, when the document shows a cover.
  const coverLayers = useMemo((): Layer[] | null => {
    const startBlockConfig = doc.startBlock as StartBlockConfig | undefined;
    if (!appearance.showCoverSlide || !startBlockConfig) return null;
    const context = createTemplateContext(effectiveTheme, 0, 1, activeViewport, {
      motion: resolveMotionForDoc(doc, effectiveTheme, motionProp),
    });
    return expandCoverBlock(startBlockConfig, context, appearance.coverSlideTemplate);
  }, [
    doc,
    motionProp,
    activeViewport,
    effectiveTheme,
    appearance.showCoverSlide,
    appearance.coverSlideTemplate,
  ]);

  // A first slide that only repeats the cover's words is drawn as the cover.
  const { coverIsFirstSlide, playbackDoc } = useCoverPlaybackDoc(doc, coverLayers);

  // Doc playback hook - pass viewport for responsive template expansion
  // Narrated docs carry blocks anchored to their audio segments; an unnarrated
  // preview's template slides do not, and must keep their loss-averse stacking.
  const hasAnchoredBlocks = useMemo(
    () =>
      doc.blocks.some(
        (block) => typeof (block as { sourceStartTime?: unknown }).sourceStartTime === 'number',
      ),
    [doc.blocks],
  );

  const {
    currentBlock,
    currentBlockIndex,
    previousBlock,
    isEntering,
    isExiting,
    blockTime,
    blockProgress: _blockProgress,
    docProgress,
    nextBlock: _nextBlock,
    prevBlock: _prevBlock,
    blocks: expandedBlocks,
    suppressOutgoingForNextBlock,
  } = useDocPlayback(playbackDoc, currentTime, {
    basePath,
    viewport: activeViewport,
    theme: effectiveTheme,
    motion: motionProp,
    onSeek: seekTo,
    // Offline capture may visit frames out of order; derive the crossfade
    // partner from block order rather than from what was rendered last.
    deterministicTransitions: renderMode,
    // A synthetic track is only the timer used by an unnarrated preview.
    // Narration pacing may compact short visual beats, but it must never
    // remove authored slides from the default loss-averse projection.
    // Offline capture also runs on the synthetic clock, yet a narrated doc
    // (blocks anchored to its segments by `sourceStartTime`) still takes its
    // timeline from those segments there — the exporter muxes the audio
    // afterwards. Without them, block durations would simply stack and every
    // gap between anchored blocks would pull the rest earlier, so the render
    // would no longer match live playback.
    useAudioSegmentTiming: audioMode !== 'synthetic' || (renderMode && hasAnchoredBlocks),
    // A cover drawn as the first slide is not numbered, as a separate one is not.
    headerFooter: coverIsFirstSlide ? { uncountedSlides: 1 } : undefined,
  });

  // The managed cover (startBlock), shown before the first slide -- unless it
  // is the first slide.
  const coverBlock = useMemo(
    (): Block | null =>
      coverLayers && !coverIsFirstSlide
        ? {
            id: 'cover-block',
            startTime: -1, // Not part of timeline
            duration: 0, // Static
            audioSegment: -1,
            layers: coverLayers,
          }
        : null,
    [coverLayers, coverIsFirstSlide],
  );

  // Slideshow mode treats the managed cover as a static slide before block 1.
  // It has no timeline startTime, so keep its visibility separate from audio.
  const hasManagedCover = !!coverBlock;
  const [slideshowCoverVisible, setSlideshowCoverVisible] = useState(false);
  const [isSlideshowPickerOpen, setIsSlideshowPickerOpen] = useState(false);
  const slideshowCoverInitKeyRef = useRef('');
  useEffect(() => {
    // Projection enrichment (audio/data resolution) replaces `doc` with an
    // equivalent object. Key cover initialization to the document identity so
    // that background refresh cannot reopen a cover the user already left.
    // A genuinely different article still starts at its own cover.
    const initKey = `${doc.articleId}:${isSlideshowMode}:${hasManagedCover}:${renderMode}`;
    if (slideshowCoverInitKeyRef.current === initKey) return;
    slideshowCoverInitKeyRef.current = initKey;
    if (isSlideshowMode && hasManagedCover && !renderMode) {
      setSlideshowCoverVisible(true);
      pause();
    } else {
      setSlideshowCoverVisible(false);
    }
  }, [doc.articleId, isSlideshowMode, hasManagedCover, renderMode, pause]);

  // Render-mode cover block control: allows Playwright to force-show the cover block
  const [coverForced, setCoverForced] = useState(false);

  // Grace period: keep the cover block visible for the configured duration.
  const [coverGraceActive, setCoverGraceActive] = useState(false);
  const coverGraceTimer = useRef<ReturnType<typeof setTimeout>>();
  const coverWasShowing = useRef(false);
  // Track whether playback has ever been initiated — prevents the cover block
  // from re-appearing when paused at currentTime === 0 (e.g., no audio source).
  const hasPlayedOnce = useRef(false);

  useEffect(() => {
    hasPlayedOnce.current = false;
    coverWasShowing.current = false;
    clearTimeout(coverGraceTimer.current);
    setCoverGraceActive(false);
    setCoverForced(false);
  }, [doc]);

  // Track when cover is showing at rest (before play)
  const atRest = !!(
    coverBlock &&
    !isSlideshowMode &&
    !isPlaying &&
    currentTime === 0 &&
    !hasPlayedOnce.current &&
    !renderMode &&
    !autoPlay
  );
  if (atRest) coverWasShowing.current = true;

  useEffect(() => {
    if (isPlaying && coverWasShowing.current && coverBlock && !renderMode && !isSlideshowMode) {
      coverWasShowing.current = false;
      hasPlayedOnce.current = true;
      setCoverGraceActive(true);
      // Intentionally no cleanup: if coverBlock's memoized reference changes
      // mid-grace (e.g., due to a preview re-render), clearing the timer would
      // leave coverGraceActive stuck at true because the effect body won't
      // re-run (coverWasShowing.current is now false).
      coverGraceTimer.current = setTimeout(
        () => setCoverGraceActive(false),
        appearance.coverSlideDuration * 1000,
      );
    }
  }, [isPlaying, coverBlock, renderMode, isSlideshowMode, appearance.coverSlideDuration]);

  // Always clear the grace timer on unmount
  useEffect(() => () => clearTimeout(coverGraceTimer.current), []);

  // Same for the tap-feedback timer: a pending 600ms callback that outlives the
  // player would call setTapFeedback on an unmounted component.
  useEffect(() => () => clearTimeout(tapFeedbackTimer.current), []);

  // Determine if we should show the cover block
  // Show cover when: has cover block, not playing, at time 0, not in render mode
  // OR during the grace period after first play, OR when coverForced (render mode)
  // A forced cover (render API `showCover`, used for the video pre-roll and the
  // poster frame) wins in every player-backed mode; the slideshow-mode check
  // below only governs the live, at-rest cover.
  const showVideoCoverBlock =
    !isLinearMode &&
    !!coverBlock &&
    (coverForced ||
      (!isSlideshowMode &&
        (coverGraceActive ||
          (!isPlaying &&
            currentTime === 0 &&
            !hasPlayedOnce.current &&
            !renderMode &&
            !autoPlay))));
  const effectiveSlideshowCoverVisible = coverVisible ?? slideshowCoverVisible;
  const showSlideshowCover = !!(
    isSlideshowMode &&
    !isLinearMode &&
    !renderMode &&
    coverBlock &&
    effectiveSlideshowCoverVisible
  );
  const showCoverBlock =
    coverVisible === undefined
      ? showVideoCoverBlock || showSlideshowCover
      : !!coverBlock && coverVisible;

  const slideshowHasCover = !!(isSlideshowMode && !renderMode && coverBlock);
  // Counted as a cover of its own is (see slideshowCounter).
  const slideshowCoverIsFirstSlide = !!(isSlideshowMode && !renderMode && coverIsFirstSlide);
  const slideshowSlideIndex = slideshowHasCover
    ? effectiveSlideshowCoverVisible
      ? 0
      : currentBlockIndex + 1
    : currentBlockIndex;
  const slideshowTotalSlides = slideshowHasCover
    ? expandedBlocks.length + 1
    : expandedBlocks.length;

  // Auto-play if enabled (wait for audio to be ready)
  // Use a ref to track if we've already auto-played to avoid repeating on every render
  const hasAutoPlayed = useRef(false);
  useEffect(() => {
    hasAutoPlayed.current = false;
  }, [doc]);
  useEffect(() => {
    if (isAudioReady && autoPlay && !hasAutoPlayed.current) {
      hasAutoPlayed.current = true;
      playWithTimelineMedia();
    }
  }, [isAudioReady, autoPlay, playWithTimelineMedia]);

  // Callback for time updates
  useEffect(() => {
    onTimeUpdate?.(currentTime);
  }, [currentTime, onTimeUpdate]);

  // Callback for ended
  useEffect(() => {
    if (isEnded) {
      onEnded?.();
      if (loop && !isSlideshowMode && !isLinearMode && !isDashboardMode) {
        void restart();
      }
    }
  }, [isEnded, isDashboardMode, isLinearMode, isSlideshowMode, loop, onEnded, restart]);

  // Consumers keep this API object for the lifetime of the mounted player
  // (the standalone handle promise and Playwright both do). The implementation
  // behind it may change as audio segments, documents, or viewports change, so
  // every method dispatches through the latest implementation ref.
  const liveRenderAPIRef = useRef<SquisqRenderAPI | null>(null);
  const stableRenderAPIRef = useRef<SquisqRenderAPI | null>(null);
  if (!stableRenderAPIRef.current) {
    const current = (): SquisqRenderAPI => {
      const api = liveRenderAPIRef.current;
      if (!api) throw new Error('Squisq render API is not currently available.');
      return api;
    };
    stableRenderAPIRef.current = {
      seekTo: (time) => current().seekTo(time),
      getRenderedTime: () => current().getRenderedTime(),
      getDuration: () => current().getDuration(),
      getViewport: () => current().getViewport(),
      getBlocks: () => current().getBlocks(),
      getAudioSegments: () => current().getAudioSegments(),
      getCaptions: () => current().getCaptions(),
      getChapters: () => current().getChapters(),
      showCover: () => current().showCover(),
      hideCover: () => current().hideCover(),
      hasCoverBlock: () => current().hasCoverBlock(),
    };
  }
  const stableRenderAPI = stableRenderAPIRef.current;

  // Refresh the implementation behind the stable instance API.
  useEffect(() => {
    if (isDashboardMode || (!renderMode && !isDebugMode)) {
      // Dashboard mode: DashboardView owns the render API.
      liveRenderAPIRef.current = null;
      return;
    }
    const root = containerRef.current;
    if (!root) {
      liveRenderAPIRef.current = null;
      return;
    }
    const renderSeekTo = async (time: number): Promise<void> => {
      if (renderMode) {
        const committed = waitForRenderCommit(time);
        flushSync(() => setRenderClock({ doc, time }));
        // Keep the audio controller informed for hosts that observe it, but do
        // not make visual capture wait for audio loading. Render mode uses the
        // deterministic clock above and audio is muxed separately by exporters.
        if (externalAudioController) void seekTo(time).catch(() => undefined);
        await committed;
      } else {
        await seekTo(time);
      }

      // React has committed the requested block/captions. Advance CSS
      // animations (Ken Burns, transitions) to the same timeline position.
      // Without this, animations restart from zero on each seek.
      // The active block (and the one before it, the only one that can be
      // exiting) is the one React rendered: getBlockAtTime, clock clamped at zero
      // like `blockTime`. A strict `time >= startTime` disagreed in the
      // millisecond before a start, which getBlockAtTime counts as the new block:
      // its entrance was seeked on the outgoing block's clock, long finished, so
      // a frame landing there flashed the incoming slide at full opacity.
      const activeBlock = getBlockAtTime(expandedBlocks, time);
      const activeIndex = activeBlock ? expandedBlocks.indexOf(activeBlock) : -1;
      const blockStartTime = activeIndex >= 0 ? expandedBlocks[activeIndex].startTime : 0;
      const previousStartTime =
        activeIndex > 0 ? expandedBlocks[activeIndex - 1].startTime : blockStartTime;
      const elapsedMs = Math.max(0, time - blockStartTime) * 1000;
      const previousElapsedMs = (time - previousStartTime) * 1000;
      // A capture host may supply decoded frames for some videos; anything it
      // declines is seeked on the element itself.
      const selectVideoFrame = async (video: HTMLVideoElement, targetTime: number) => {
        const selector = renderMode ? renderVideoFrameSelectorRef.current : undefined;
        if (selector && (await selector(video, targetTime))) return;
        await seekVideoToFrame(video, targetTime);
      };

      // Set every CSS animation to its timeline position. `subtree: true` is
      // load-bearing: Element.getAnimations() alone lists only animations that
      // target the root element itself, so layer animations (Ken Burns,
      // entrances, staggered reveals) were never repositioned and ran on the
      // wall clock between captures. Render mode also pauses each animation so
      // it cannot advance between the seek and the screenshot.
      let seekedActiveAnimations = 0;
      (root.getAnimations?.({ subtree: true }) ?? []).forEach((anim) => {
        const target = (anim.effect as KeyframeEffect | null)?.target as Element | null;
        if (!target) return;
        let position: number;
        if (target.closest('.doc-player__block--previous')) {
          // The outgoing block's exit transition lives on its block svg and
          // runs on the incoming block's clock; everything inside keeps the
          // clock it started with, so Ken Burns and entrances do not restart
          // during the crossfade.
          position = target.classList.contains('block-svg') ? elapsedMs : previousElapsedMs;
        } else if (target.closest('.doc-player__block--active')) {
          position = elapsedMs;
        } else if (target.closest('.doc-player__block--cover')) {
          position = 0;
        } else {
          // Player-level layers (scheduled media, overlays) run on doc time.
          position = time * 1000;
        }
        if (renderMode && typeof anim.pause === 'function' && anim.playState !== 'paused') {
          anim.pause();
        }
        anim.currentTime = Math.max(0, position);
        // An animation still inside its active interval changes what the
        // compositor draws; the capture below must wait for that commit.
        const end = anim.effect?.getComputedTiming?.().endTime;
        if (typeof end !== 'number' || position < end) seekedActiveAnimations += 1;
      });

      // Seek <video> elements in the active block to the correct clip position,
      // read from the data-clip-*/data-start-at/data-cuts attributes VideoLayer sets.
      const blockElapsed = Math.max(0, time - blockStartTime);
      const videoSeekPromises: Promise<void>[] = [];
      const activeBlockEl = root.querySelector('.doc-player__block--active');
      if (activeBlockEl) {
        const videos = activeBlockEl.querySelectorAll('video[data-clip-start]');
        videos.forEach((el) => {
          const video = el as HTMLVideoElement;
          videoSeekPromises.push(
            selectVideoFrame(video, blockVideoSourceTime(video, blockElapsed)),
          );
        });
      }

      // Seek player-level scheduled videos (document-spanning clips
      // rendered by MediaClipLayer, outside any single block). Each
      // carries data-abs-start/data-abs-end/data-source-in.
      root.querySelectorAll('video[data-clip-id]').forEach((el) => {
        const video = el as HTMLVideoElement;
        const absStart = parseFloat(video.dataset.absStart || '0');
        const absEnd = parseFloat(video.dataset.absEnd || '0');
        const sourceIn = parseFloat(video.dataset.sourceIn || '0');
        video.pause();
        if (time < absStart || time >= absEnd) return;
        const targetTime = sourceIn + (time - absStart);
        videoSeekPromises.push(selectVideoFrame(video, targetTime));
      });

      // Media readiness is explicit. A seek that mounts blocks or changes
      // their roles keeps one presentation opportunity for work that lands
      // after the commit (computed animation styles, follow-up renders); its
      // task fallback remains load-bearing when Chromium suspends animation
      // frames. A render seek within an unchanged block set only moves
      // synchronous state — animation clocks, layer props, video frames — so
      // it skips the display wait unless it re-timed an animation that is
      // still running: transform/opacity keyframes run on the compositor
      // thread, and a capture taken before the next commit would show the
      // previous position (frames differed run to run under load).
      await Promise.all(videoSeekPromises);
      const presentedBlocks = Array.from(
        root.querySelectorAll('.doc-player__block'),
        (element) => ({ element, className: element.className }),
      );
      const previousBlocks = presentedBlocksRef.current;
      presentedBlocksRef.current = presentedBlocks;
      const blocksUnchanged =
        previousBlocks !== null &&
        previousBlocks.length === presentedBlocks.length &&
        presentedBlocks.every(
          (block, index) =>
            block.element === previousBlocks[index].element &&
            block.className === previousBlocks[index].className,
        );
      if (!renderMode || !blocksUnchanged || seekedActiveAnimations > 0) {
        await waitForVisualUpdate();
      }
    };
    const getDuration = () => {
      // The larger of the audio/block timeline and any media that spills
      // past the last block (block-clip spillover or document-spanning
      // media), so frame capture covers the full tail.
      const mediaDuration = getDocPlaybackDuration(doc);
      if (totalDuration > 0) return Math.max(totalDuration, mediaDuration);
      return mediaDuration;
    };
    // Expose block metadata for testing -- allows tests to find specific templates
    const getBlocks = () =>
      expandedBlocks.map((s: Block) => ({
        id: s.id,
        template: (s as DocBlock).template ?? 'raw',
        startTime: s.startTime,
        duration: s.duration,
      }));
    // Audio segment info for video production -- returns the actual files in composition order
    const getAudioSegments = () =>
      doc.audio.segments.map((seg) => ({
        src: seg.src,
        name: seg.name,
        duration: seg.duration,
        startTime: seg.startTime,
      }));
    // Caption phrases for SRT/subtitle export
    const getCaptions = () =>
      doc.captions?.phrases?.map((p) => ({
        text: p.text,
        startTime: p.startTime,
        endTime: p.endTime,
      })) || [];
    // Chapter markers for YouTube timestamps -- uses segment titles from sectionHeader blocks
    const getChapters = () => {
      const titleMap = buildSegmentTitleMap(doc);
      return doc.audio.segments.map((seg, i) => ({
        title: titleMap.get(i) || seg.name,
        startTime: seg.startTime,
        duration: seg.duration,
      }));
    };
    // Cover block control for video pre-roll -- force-show or hide the cover block
    const showCover = () => {
      setCoverForced(true);
      return waitForVisualUpdate();
    };
    const hideCover = () => {
      setCoverForced(false);
      return waitForVisualUpdate();
    };
    const hasCoverBlock = () => !!coverBlock;
    // The viewport the blocks were composed for. Capture hosts compare it with
    // their export size so a mismatch fails fast instead of letterboxing.
    const getViewport = () => ({ width: activeViewport.width, height: activeViewport.height });

    const api: SquisqRenderAPI = {
      seekTo: renderSeekTo,
      getRenderedTime: () => committedRenderTimeRef.current,
      getDuration,
      getViewport,
      getBlocks,
      getAudioSegments,
      getCaptions,
      getChapters,
      showCover,
      hideCover,
      hasCoverBlock,
    };
    liveRenderAPIRef.current = api;

    return () => {
      if (liveRenderAPIRef.current === api) liveRenderAPIRef.current = null;
    };
  }, [
    renderMode,
    isDebugMode,
    seekTo,
    totalDuration,
    expandedBlocks,
    coverBlock,
    doc,
    externalAudioController,
    waitForRenderCommit,
    isDashboardMode,
    activeViewport,
  ]);

  const imagesReady = useRenderImageAspects(renderMode, expandedBlocks, coverBlock, basePath);
  // Publish/clean up only when the host callback or API availability changes
  // (render mode: once its cover photos are measured); ordinary playback state
  // changes update the implementation ref above without replacing the object.
  useEffect(() => {
    // Dashboard mode: DashboardView publishes (and cleans up) its own API;
    // touching the callback here would clobber the child's publication.
    if (isDashboardMode) return;
    if ((!renderMode && !isDebugMode) || !containerRef.current || !imagesReady) {
      onRenderAPIReady?.(null);
      return;
    }
    onRenderAPIReady?.(stableRenderAPI);
    return () => onRenderAPIReady?.(null);
  }, [renderMode, isDebugMode, isDashboardMode, onRenderAPIReady, stableRenderAPI, imagesReady]);

  // Caption mode state: cycles through off → standard → social → off
  // The captionStyle prop sets the default active style; captionsEnabledProp
  // can override the initial on/off state.
  const defaultMode: CaptionMode =
    captionsEnabledProp === false ? 'off' : captionStyle || 'standard';
  const [captionMode, setCaptionMode] = useState<CaptionMode>(defaultMode);

  // Keep the internal caption mode in sync when the controlling props change
  // — e.g. the editor's preview toolbar drives caption style / on-off. Keyed
  // on the derived `defaultMode` string, so it only fires on a real prop
  // change and never disturbs the in-player CC toggle for consumers (the
  // standalone player, video export) that set these props once at mount.
  useEffect(() => {
    setCaptionMode(defaultMode);
  }, [defaultMode]);

  // Derive captionsEnabled and active style from the mode
  const captionsEnabled = captionMode !== 'off';
  // Captions follow a running clock: playback, a paused video mid-way, or
  // frame capture. A slideshow is stepped by hand -- its clock sits at each
  // slide's start -- so a timed caption there froze on the slide's first
  // phrase, often half a sentence ending in a comma, and repeated text the
  // slide already shows.
  const captionClockRunning = renderMode || isPlaying || (!isSlideshowMode && currentTime > 0);
  const activeCaptionStyle: CaptionStyle = captionMode === 'social' ? 'social' : 'standard';

  const setCaptionsEnabled = useCallback(
    (enabled: boolean) => {
      // When re-enabling, restore the prop-specified style rather than
      // always defaulting to 'standard'
      setCaptionMode(enabled ? captionStyle || 'standard' : 'off');
      onCaptionsToggle?.(enabled);
    },
    [onCaptionsToggle, captionStyle],
  );

  const cycleCaptionMode = useCallback(() => {
    setCaptionMode((prev) => {
      const next: CaptionMode =
        prev === 'off' ? 'standard' : prev === 'standard' ? 'social' : 'off';
      onCaptionsToggle?.(next !== 'off');
      return next;
    });
  }, [onCaptionsToggle]);

  const hasCaptions = doc.captions && doc.captions.phrases.length > 0;

  // Captions are HTML laid over the frame, so they are sized from the frame's
  // rendered size, not the design viewport: a 1080×1920 story in a 376px-tall
  // phone player would otherwise get type sized for a 1920px frame. Layout
  // size (offsetWidth/Height) ignores CSS transforms, which scale the captions
  // along with the frame. Render mode keeps the design viewport so exported
  // video is unchanged; until measured (and in jsdom, which has no layout)
  // the design viewport stands in.
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const frame = containerRef.current;
    if (!frame || renderMode || !hasCaptions) return;
    const measure = () => {
      const width = frame.offsetWidth;
      const height = frame.offsetHeight;
      if (width <= 0 || height <= 0) return;
      setFrameSize((prev) =>
        prev && prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(frame);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [renderMode, hasCaptions, isLinearMode, isDashboardMode]);
  const captionViewport =
    !renderMode && frameSize ? { ...activeViewport, ...frameSize } : activeViewport;

  // Room the standard caption band takes, in the slide's own units, so annotation badges in
  // that edge's corners stand clear of it (AnnotationOverlay). Two lines of the band's type
  // (its size below, line height 1.25), its 3px padding above and below, its 6px from the
  // edge and a little air; reserved while captions are on, so a badge does not move with
  // each phrase. Social captions sit mid-frame, clear of the corners.
  const captionInsets = useMemo(() => {
    if (!hasCaptions || !captionsEnabled || activeCaptionStyle !== 'standard') return undefined;
    const edge = captionPosition ?? 'top';
    if (edge === 'center') return undefined;
    const fontSize = Math.min(34, Math.max(16, Math.round(captionViewport.height * 0.026)));
    const bandPx = 6 + 2 * fontSize * 1.25 + 6 + 10;
    const inset = (bandPx * activeViewport.height) / Math.max(1, captionViewport.height);
    return edge === 'bottom' ? { top: 0, bottom: inset } : { top: inset, bottom: 0 };
  }, [hasCaptions, captionsEnabled, activeCaptionStyle, captionPosition, captionViewport.height, activeViewport.height]);

  // Map segment indices to human-readable titles (from sectionHeader blocks)
  const segmentTitleMap = useMemo(() => buildSegmentTitleMap(doc), [doc]);

  const buildNav = useBuildNavigation(
    currentBlock,
    buildsEnabled && isSlideshowMode && !renderMode && !showCoverBlock,
    animationsEnabled,
  );

  const {
    enter: enterBuild,
    next: nextBuild,
    previous: previousBuild,
    showAll: showAllBuilds,
  } = buildNav;
  const isBuilding = buildNav.cursor.progress < 1;

  // Build shared playback state for extracted controls
  const playbackState: PlaybackState = useMemo(
    () => ({
      buildStep: buildNav.cursor.revealed,
      buildCount: buildNav.count,
      isBuilding,
      isPlaying,
      isBuffering,
      currentTime,
      totalDuration,
      isCoverVisible: showCoverBlock,
      currentBlockIndex: slideshowSlideIndex,
      totalBlocks: slideshowTotalSlides,
      docProgress,
      hasCaptions: !!hasCaptions,
      captionsEnabled,
      captionMode,
      isFullscreen,
      currentSegmentIndex: currentSegment,
      currentSegmentName:
        segmentTitleMap.get(currentSegment) ?? doc.audio.segments[currentSegment]?.name ?? null,
      currentBlock: showSlideshowCover ? coverBlock : (currentBlock ?? null),
      ...slideshowCounter({
        separateCover: slideshowHasCover,
        coverShown: showSlideshowCover,
        coverIsFirstSlide: slideshowCoverIsFirstSlide,
        index: currentBlockIndex,
        blocks: expandedBlocks.length,
      }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- doc.audio.segments is stable within a given doc
    [
      buildNav.cursor.revealed,
      buildNav.count,
      isBuilding,
      isPlaying,
      isBuffering,
      currentTime,
      totalDuration,
      showCoverBlock,
      slideshowSlideIndex,
      slideshowTotalSlides,
      docProgress,
      hasCaptions,
      captionsEnabled,
      captionMode,
      isFullscreen,
      currentSegment,
      segmentTitleMap,
      currentBlock,
      currentBlockIndex,
      showSlideshowCover,
      coverBlock,
      slideshowHasCover,
      slideshowCoverIsFirstSlide,
      expandedBlocks.length,
    ],
  );

  // Build shared playback actions for extracted controls
  const playbackActions: PlaybackActions = useMemo(
    () => ({
      toggle: toggleWithTimelineMedia,
      restart,
      seekTo,
      setCaptionsEnabled,
      cycleCaptionMode,
      toggleFullscreen: onFullscreenToggle,
    }),
    [
      toggleWithTimelineMedia,
      restart,
      seekTo,
      setCaptionsEnabled,
      cycleCaptionMode,
      onFullscreenToggle,
    ],
  );

  // Slide navigation actions for slideshow mode
  // These seek to the target block's startTime and keep the player paused.
  const slideNavActions: SlideNavActions = useMemo(
    () => ({
      nextSlide: () => {
        if (slideshowHasCover && slideshowCoverVisible) {
          const target = expandedBlocks[0];
          if (target) {
            enterBuild(target);
            setSlideshowCoverVisible(false);
            seekTo(target.startTime);
            pause();
          }
          return;
        }
        if (currentBlockIndex < expandedBlocks.length - 1) {
          const target = expandedBlocks[currentBlockIndex + 1];
          if (target) {
            enterBuild(target);
            setSlideshowCoverVisible(false);
            seekTo(target.startTime);
            pause();
          }
        }
      },
      prevSlide: () => {
        if (slideshowHasCover && !slideshowCoverVisible && currentBlockIndex <= 0) {
          setSlideshowCoverVisible(true);
          seekTo(0);
          pause();
          return;
        }
        if (currentBlockIndex > 0) {
          const target = expandedBlocks[currentBlockIndex - 1];
          if (target) {
            enterBuild(target, true);
            setSlideshowCoverVisible(false);
            seekTo(target.startTime);
            pause();
          }
        }
      },
      goToSlide: (index: number) => {
        if (slideshowHasCover) {
          if (index === 0) {
            setSlideshowCoverVisible(true);
            seekTo(0);
            pause();
            return;
          }
          const target = expandedBlocks[index - 1];
          if (target) {
            enterBuild(target);
            setSlideshowCoverVisible(false);
            seekTo(target.startTime);
            pause();
          }
          return;
        }
        if (index >= 0 && index < expandedBlocks.length) {
          const target = expandedBlocks[index];
          if (target) {
            enterBuild(target);
            seekTo(target.startTime);
            pause();
          }
        }
      },
    }),
    [
      currentBlockIndex,
      expandedBlocks,
      seekTo,
      pause,
      slideshowHasCover,
      slideshowCoverVisible,
      enterBuild,
    ],
  );

  const stepNavActions = useMemo(
    () => ({
      ...slideNavActions,
      nextStep: () => {
        if (!nextBuild()) slideNavActions.nextSlide();
      },
      prevStep: () => {
        if (!previousBuild()) slideNavActions.prevSlide();
      },
      showAllBuilds: showAllBuilds,
    }),
    [slideNavActions, nextBuild, previousBuild, showAllBuilds],
  );

  // Drag-to-swipe navigation for slideshow mode. Inert unless in slideshow mode,
  // interactive (not headless), and not overridden off via `enableSwipe`.
  const swipeEnabled = isSlideshowMode && !isLinearMode && !renderMode && enableSwipe;
  const armContextFreeSwipeEntry = useCallback(
    (destinationSlideIndex: number) => {
      const destinationBlockIndex = destinationSlideIndex - (slideshowHasCover ? 1 : 0);
      const destinationBlock = expandedBlocks[destinationBlockIndex];
      if (destinationBlock) suppressOutgoingForNextBlock(destinationBlock.id);
    },
    [expandedBlocks, slideshowHasCover, suppressOutgoingForNextBlock],
  );
  const handleSwipeNext = useCallback(() => {
    if (nextBuild()) return;
    armContextFreeSwipeEntry(slideshowSlideIndex + 1);
    slideNavActions.nextSlide();
  }, [armContextFreeSwipeEntry, slideshowSlideIndex, slideNavActions, nextBuild]);
  const handleSwipePrev = useCallback(() => {
    if (previousBuild()) return;
    armContextFreeSwipeEntry(slideshowSlideIndex - 1);
    slideNavActions.prevSlide();
  }, [armContextFreeSwipeEntry, slideshowSlideIndex, slideNavActions, previousBuild]);
  const swipe = useSlideSwipe({
    enabled: swipeEnabled,
    containerRef,
    canGoNext:
      slideshowSlideIndex < slideshowTotalSlides - 1 ||
      buildNav.cursor.revealed < buildNav.count ||
      buildNav.cursor.progress < 1,
    canGoPrev: slideshowSlideIndex > 0 || buildNav.cursor.revealed > 0,
    onNext: handleSwipeNext,
    onPrev: handleSwipePrev,
  });

  // Callback for playback state changes (for external controls)
  useEffect(() => {
    onPlaybackStateChange?.(playbackState);
  }, [playbackState, onPlaybackStateChange]);

  // Callback when controls are ready (for external controls)
  // Fires every time playbackActions change so the external sidebar always holds
  // fresh function references (toggle closes over isPlaying, so it changes often).
  useEffect(() => {
    onControlsReady?.({
      play: playWithTimelineMedia,
      pause,
      ...playbackActions,
      nextBuild: stepNavActions.nextStep,
      previousBuild: stepNavActions.prevStep,
      showAllBuilds: showAllBuilds,
    });
  }, [
    playWithTimelineMedia,
    pause,
    playbackActions,
    onControlsReady,
    stepNavActions,
    showAllBuilds,
  ]);

  // Extract display title from a block (handles both template and expanded blocks)
  const getBlockTitle = useCallback((block: Block): string => {
    // For template blocks, extract title from template-specific properties first
    const docBlock = block as DocBlock;
    if (isTemplateBlock(docBlock)) {
      const props = docBlock as unknown as Record<string, unknown>;
      if (typeof props.title === 'string') return props.title;
      if (typeof props.stat === 'string') return props.stat;
      if (typeof props.quote === 'string') {
        const firstLine = props.quote.split('\n')[0];
        if (firstLine.length <= 30) return firstLine;
        return firstLine.slice(0, 27) + '...';
      }
      if (typeof props.date === 'string') return props.date;
      if (typeof props.fact === 'string') return props.fact;
    }

    // For expanded blocks with layers, try to find text content
    if (block.layers && Array.isArray(block.layers)) {
      const textLayer = block.layers.find((l): l is TextLayer => l.type === 'text');
      if (textLayer?.content?.text) {
        // Get first line of text, truncate if too long
        const firstLine = textLayer.content.text.split('\n')[0];
        if (firstLine.length <= 30) return firstLine;
        return firstLine.slice(0, 27) + '...';
      }
    }

    // Fallback to formatted id
    return block.id.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }, []);

  const slideshowPickerItems = useMemo(() => {
    const blockItems = expandedBlocks.map((block, index) => ({
      id: block.id,
      label: slideshowBlockLabel(index, slideshowCoverIsFirstSlide),
      summary: getBlockTitle(block),
    }));

    if (!slideshowHasCover || !coverBlock) return blockItems;
    return [
      {
        id: '__cover__',
        label: 'Cover',
        summary: getBlockTitle(coverBlock),
      },
      ...blockItems,
    ];
  }, [coverBlock, expandedBlocks, getBlockTitle, slideshowHasCover, slideshowCoverIsFirstSlide]);

  // Compute block markers for progress bar (using expanded blocks)
  const blockMarkers = useMemo(() => {
    if (!totalDuration || !expandedBlocks.length) return [];
    let prevSegment = -1;
    return expandedBlocks.map((block, index) => {
      const isSectionStart = block.audioSegment !== prevSegment;
      prevSegment = block.audioSegment;
      return {
        block,
        index,
        position: (block.startTime / totalDuration) * 100,
        title: getBlockTitle(block),
        isSectionStart,
      };
    });
  }, [expandedBlocks, totalDuration, getBlockTitle]);

  // Notify parent when block markers are computed
  useEffect(() => {
    if (blockMarkers.length > 0) {
      onBlockMarkers?.(blockMarkers);
    }
  }, [blockMarkers, onBlockMarkers]);

  // Keep expandedBlocks length in a ref so keyboard handler stays stable
  expandedBlocksLenRef.current = isSlideshowMode ? slideshowTotalSlides : expandedBlocks.length;

  // Handle keyboard controls — uses refs for frequently-changing values
  // (currentTime, totalDuration, expandedBlocks.length) to avoid
  // re-registering the event listener on every animation frame.
  const handleKeyboardShortcut = useCallback(
    (e: KeyboardEvent | React.KeyboardEvent<HTMLDivElement>, global: boolean) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;

      const target = e.target instanceof Element ? e.target : null;
      const isEditableTarget = !!target?.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="listbox"], [role="slider"], [role="spinbutton"], .monaco-editor',
      );
      const isOpenInteractionTarget = !!target?.closest(
        '[role="menu"], [role="dialog"], [aria-modal="true"]',
      );
      const isSlideshowToolbarTarget =
        isSlideshowMode &&
        !!target?.closest('.doc-controls-slideshow') &&
        !target.closest('[role="menu"]');
      if (
        isEditableTarget ||
        (global && isOpenInteractionTarget) ||
        (!global &&
          !!target?.closest(
            'input, textarea, select, button, a, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
          ) &&
          !isSlideshowToolbarTarget)
      ) {
        return;
      }

      // Linear mode: no keyboard shortcuts (native scrolling handles it).
      // Dashboard mode: a static canvas with nothing to navigate.
      if (isLinearMode || isDashboardMode) return;

      // Fullscreen is mode-independent and host-owned: the control variants
      // advertise "(F)" only when `toggleFullscreen` is wired, so the shortcut
      // is live under exactly the same condition. Without a handler `f` is left
      // alone (no preventDefault) so it stays available to the host page.
      // Caps lock yields 'F' without shiftKey, which the guard above requires.
      if (e.key === 'f' || e.key === 'F') {
        if (!onFullscreenToggle) return;
        e.preventDefault();
        onFullscreenToggle();
        return;
      }

      if (isSlideshowMode) {
        // Slideshow mode: arrow keys navigate slides
        switch (e.key) {
          case 'ArrowRight':
          case 'ArrowDown':
          case ' ':
            e.preventDefault();
            stepNavActions.nextStep();
            break;
          case 'ArrowLeft':
            e.preventDefault();
            stepNavActions.prevStep();
            break;
          case 'ArrowUp':
            e.preventDefault();
            setIsSlideshowPickerOpen(true);
            break;
          case 'Home':
            e.preventDefault();
            slideNavActions.goToSlide(0);
            break;
          case 'End':
            e.preventDefault();
            slideNavActions.goToSlide(expandedBlocksLenRef.current - 1);
            break;
        }
      } else {
        // Video mode: standard playback controls
        switch (e.key) {
          case ' ':
            e.preventDefault();
            toggleWithTimelineMedia();
            break;
          case 'ArrowRight':
            e.preventDefault();
            seekTo(Math.min(currentTimeRef.current + 10, totalDurationRef.current));
            break;
          case 'ArrowLeft':
            e.preventDefault();
            seekTo(Math.max(currentTimeRef.current - 10, 0));
            break;
        }
      }
    },
    [
      isSlideshowMode,
      isLinearMode,
      isDashboardMode,
      toggleWithTimelineMedia,
      seekTo,
      slideNavActions,
      stepNavActions,
      onFullscreenToggle,
    ],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => handleKeyboardShortcut(e, false),
    [handleKeyboardShortcut],
  );

  useEffect(() => {
    if (!globalKeyboardShortcuts || renderMode || isLinearMode || isDashboardMode) return;
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      handleKeyboardShortcut(event, true);
    };
    document.addEventListener('keydown', handleDocumentKeyDown);
    return () => document.removeEventListener('keydown', handleDocumentKeyDown);
  }, [globalKeyboardShortcuts, handleKeyboardShortcut, isDashboardMode, isLinearMode, renderMode]);

  // ── Linear mode: render as scrollable document ──────────────────
  if (isLinearMode) {
    return (
      <div
        ref={containerRef}
        data-player-id={playerId}
        className="doc-player doc-player--linear"
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          overflow: 'hidden',
        }}
      >
        <LinearDocView
          doc={doc}
          basePath={basePath}
          viewport={activeViewport}
          theme={theme}
          surface={surface}
          animationsEnabled={animationsEnabled}
          showCodeCopyButton={showCodeCopyButton}
          onCopyCode={onCopyCode}
          fenceRenderers={fenceRenderers}
        />
      </div>
    );
  }

  // ── Dashboard mode: one static canvas of arranged blocks ────────
  if (isDashboardMode) {
    return (
      <div
        ref={containerRef}
        data-player-id={playerId}
        className="doc-player doc-player--dashboard"
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio: `${activeViewport.width} / ${activeViewport.height}`,
          margin: '0 auto',
          overflow: 'hidden',
        }}
      >
        <DashboardView
          doc={doc}
          theme={theme}
          viewport={activeViewport}
          layout={dashboardLayout}
          showTitle={dashboardShowTitle}
          style={dashboardStyle}
          documentTitle={dashboardDocumentTitle}
          basePath={basePath}
          animationsEnabled={animationsEnabled}
          muted={renderMode || muted}
          renderMode={renderMode || isDebugMode}
          onRenderAPIReady={onRenderAPIReady}
        />
      </div>
    );
  }

  return (
    <ProcessedAudioContext.Provider value={processedAudio}>
      <div
        ref={containerRef}
        data-player-id={playerId}
        data-orientation={activeOrientation}
        data-playback-state={isPlaying ? 'playing' : 'paused'}
        data-swipe-phase={swipe.phase}
        tabIndex={renderMode ? -1 : 0}
        role="region"
        aria-label="Document player"
        onKeyDown={renderMode ? undefined : handleKeyDown}
        className={`doc-player${renderMode ? ' doc-player--render-mode' : ''}${
          swipeEnabled ? ' doc-player--swipe' : ''
        }${swipe.phase === 'dragging' ? ' doc-player--grabbing' : ''}`}
        onClick={handleContainerClick}
        onPointerDown={swipe.onPointerDown}
        style={{
          ...pipVars,
          position: 'relative',
          width: '100%',
          aspectRatio: `${activeViewport.width} / ${activeViewport.height}`,
          margin: '0 auto',
          overflow: 'hidden',
          // Swipe uses the grab/grabbing cursor via CSS classes; let vertical page
          // scroll through on touch while we own horizontal drags.
          cursor: renderMode || swipeEnabled ? undefined : 'pointer',
          touchAction: swipeEnabled ? 'pan-y' : undefined,
        }}
      >
        {/* Hidden audio element */}
        <audio ref={audioRef} preload="auto" muted={muted} />

        {/* Timed media clips (per-block + document-spanning audio/video). */}
        <MediaClipLayer
          schedule={mediaSchedule}
          currentTime={currentTime}
          isPlaying={isPlaying}
          basePath={basePath}
          renderMode={renderMode}
          muted={muted}
          presentation={appearance.videoPresentation}
          pipSize={appearance.pipSize}
          pipShape={appearance.pipShape}
          pipPosition={appearance.pipPosition}
          pipOrientation={activeOrientation}
          pipFrameStyle={pipFrameStyle}
        />

        {/* Block viewport */}
        <div className="doc-player__viewport">
          {/* Cover block (shown at rest before playback) */}
          {showCoverBlock && coverBlock && (
            <div className="doc-player__block doc-player__block--cover">
              <BlockRenderer
                block={coverBlock}
                blockTime={0}
                basePath={basePath}
                isEntering={false}
                viewport={activeViewport}
                muted={renderMode || muted}
                // Export covers are held still: preroll capture seeks to time 0.
                // An entrance paused there would hide the title for the entire
                // cover (and in a single-frame cover-image export).
                animationsEnabled={animationsEnabled && !renderMode}
                theme={effectiveTheme}
                tableContentRenderer={tableContentRenderer}
                growTextToFit={isSlideshowMode}
                videoEmbeds={renderMode ? 'placeholder' : 'poster'}
                staticMedia={renderMode}
              />
            </div>
          )}

          {/* Previous block (during transition) */}
          {animationsEnabled && !showCoverBlock && previousBlock && isExiting && (
            // Keyed by block id so each block is its own DOM subtree: React never
            // reconciles one block's layers onto another's (templates reuse layer
            // ids like `title`/`background`), which would otherwise reuse stale
            // DOM / skip entrance animations mid-transition.
            <div key={previousBlock.id} className="doc-player__block doc-player__block--previous">
              <BlockRenderer
                respectReducedMotion={!renderMode}
                buildPlayback={buildsEnabled ? 'timed' : 'all'}
                block={previousBlock}
                // The exiting block keeps its own clock: its count-ups and
                // keyframes must hold their final state through the crossfade
                // instead of restarting on the incoming block's time.
                blockTime={Math.max(0, currentTime - previousBlock.startTime)}
                basePath={basePath}
                isExiting={true}
                transition={currentBlock?.transition}
                viewport={activeViewport}
                muted={renderMode || muted}
                animationsEnabled={animationsEnabled}
                theme={effectiveTheme}
                tableContentRenderer={tableContentRenderer}
                growTextToFit={isSlideshowMode}
                // A slide on its way out shows a still; its player unmounted
                // (and stopped) with the slide.
                videoEmbeds={renderMode ? 'placeholder' : 'poster'}
                staticMedia={renderMode}
                captionInsets={captionInsets}
              />
            </div>
          )}

          {/* Current block

            Keep it mounted underneath the managed cover. Embedded videos need
            to exist when the user presses Play so Chromium can authorize their
            audible playback in that gesture. Previously the whole block was
            mounted only after the three-second cover grace period, leaving
            layout/supplemental videos stuck on their first frame. */}
          {currentBlock && (
            <div
              key={currentBlock.id}
              className={`doc-player__block doc-player__block--active${
                swipe.phase !== 'idle' ? ` doc-player__block--${swipe.phase}` : ''
              }`}
              aria-hidden={showCoverBlock || undefined}
              style={
                showCoverBlock || swipe.phase !== 'idle'
                  ? {
                      ...(swipe.phase !== 'idle'
                        ? { transform: `translateX(${swipe.offsetPx}px)` }
                        : {}),
                      ...(showCoverBlock ? { opacity: 0, pointerEvents: 'none' } : {}),
                    }
                  : undefined
              }
            >
              <BlockRenderer
                block={currentBlock}
                respectReducedMotion={!renderMode}
                buildPlayback={
                  !buildsEnabled
                    ? 'all'
                    : isSlideshowMode && !renderMode
                      ? buildNav.cursor
                      : 'timed'
                }
                blockTime={blockTime}
                basePath={basePath}
                isEntering={animationsEnabled && isEntering}
                viewport={activeViewport}
                isPlaying={isPlaying}
                muted={renderMode || muted}
                animationsEnabled={animationsEnabled}
                theme={effectiveTheme}
                tableContentRenderer={tableContentRenderer}
                growTextToFit={isSlideshowMode}
                // Only the current slide plays a hosted video; frame capture
                // draws a still (a cross-origin player cannot be captured).
                videoEmbeds={renderMode ? 'placeholder' : 'player'}
                // A slideshow's clock is stepped by hand and never runs, so a
                // clip on the current slide is the presenter's to play.
                videoClips={isSlideshowMode && !renderMode ? 'player' : 'timed'}
                staticMedia={renderMode}
                captionInsets={captionInsets}
              />
            </div>
          )}

          {/* Caption overlay -- shown during playback and in render mode when captions are enabled */}
          {hasCaptions && (renderMode ? captionsEnabled : true) && (
            <CaptionOverlay
              captions={doc.captions}
              currentTime={currentTime}
              enabled={captionsEnabled && captionClockRunning}
              // Standard captions scale with the frame like the social style
              // does — a fixed 16px is a whisker on a 1080 basis (broadcast
              // lower-thirds sit around 2.6% of height).
              fontSize={Math.min(34, Math.max(16, Math.round(captionViewport.height * 0.026)))}
              captionStyle={activeCaptionStyle}
              captionPosition={captionPosition}
              theme={effectiveTheme}
              viewport={captionViewport}
            />
          )}

          {/* Debug overlay (when ?debug=true) */}
          {isDebugMode && (
            <div
              className="doc-player__debug"
              style={{
                position: 'absolute',
                top: '8px',
                right: '8px',
                padding: '8px 12px',
                background: 'rgba(0, 0, 0, 0.85)',
                borderRadius: '6px',
                color: '#00ff00',
                fontFamily: 'monospace',
                fontSize: '11px',
                lineHeight: '1.5',
                zIndex: 200,
                maxWidth: '280px',
                pointerEvents: 'none',
                textAlign: 'left',
              }}
            >
              <div style={{ color: '#ffcc00', fontWeight: 'bold', marginBottom: '4px' }}>
                DEBUG MODE
              </div>
              <div>
                <span style={{ color: '#888' }}>template:</span>{' '}
                <span style={{ color: '#ff6b6b' }}>
                  {(currentBlock as DocBlock | null)?.template ?? 'raw'}
                </span>
              </div>
              <div>
                <span style={{ color: '#888' }}>block:</span> {currentBlockIndex + 1}/
                {expandedBlocks.length}{' '}
                <span style={{ color: '#666' }}>({currentBlock?.id || 'none'})</span>
              </div>
              <div>
                <span style={{ color: '#888' }}>time:</span> {currentTime.toFixed(2)}s /{' '}
                {totalDuration.toFixed(1)}s{' '}
                <span style={{ color: '#666' }}>
                  (progress: {(docProgress * 100).toFixed(1)}%, scriptDur: {doc.duration.toFixed(1)}
                  )
                </span>
              </div>
              <div>
                <span style={{ color: '#888' }}>blockTime:</span> {blockTime.toFixed(2)}s /{' '}
                {(currentBlock?.duration || 0).toFixed(1)}s
              </div>
              <div>
                <span style={{ color: '#888' }}>segment:</span> {currentSegment}/
                {doc.audio.segments.length - 1}{' '}
                <span style={{ color: '#666' }}>
                  ({doc.audio.segments[currentSegment]?.name || 'none'})
                </span>
              </div>
              <div>
                <span style={{ color: '#888' }}>viewport:</span>{' '}
                {activeViewport.name || `${activeViewport.width}x${activeViewport.height}`}{' '}
                <span style={{ color: '#666' }}>({activeOrientation})</span>
              </div>
              <div>
                <span style={{ color: '#888' }}>playing:</span>{' '}
                <span style={{ color: isPlaying ? '#4ade80' : '#f87171' }}>
                  {isPlaying ? 'yes' : 'no'}
                </span>
                {showCoverBlock && <span style={{ color: '#60a5fa' }}> (cover)</span>}
              </div>
              {hasCaptions &&
                (() => {
                  const debugPhrase = getCaptionAtTime(doc.captions!, currentTime);
                  const debugEnabled = captionsEnabled && captionClockRunning;
                  return (
                    <Fragment>
                      <div>
                        <span style={{ color: '#888' }}>captions:</span>{' '}
                        {doc.captions?.phrases.length || 0} phrases{' '}
                        <span style={{ color: captionsEnabled ? '#4ade80' : '#666' }}>
                          ({captionsEnabled ? 'on' : 'off'})
                        </span>
                      </div>
                      <div>
                        <span style={{ color: '#888' }}>cc.enabled:</span>{' '}
                        <span style={{ color: debugEnabled ? '#4ade80' : '#f87171' }}>
                          {String(debugEnabled)}
                        </span>{' '}
                        <span style={{ color: '#666' }}>
                          (playing={String(isPlaying)} t&gt;0={String(currentTime > 0)})
                        </span>
                      </div>
                      <div>
                        <span style={{ color: '#888' }}>cc.phrase:</span>{' '}
                        <span style={{ color: debugPhrase ? '#4ade80' : '#f87171' }}>
                          {debugPhrase ? `"${debugPhrase.text.slice(0, 30)}..."` : 'null'}
                        </span>
                      </div>
                      {debugPhrase && (
                        <div>
                          <span style={{ color: '#888' }}>cc.range:</span>{' '}
                          <span style={{ color: '#60a5fa' }}>
                            {debugPhrase.startTime.toFixed(2)}-{debugPhrase.endTime.toFixed(2)}
                          </span>
                        </div>
                      )}
                    </Fragment>
                  );
                })()}
            </div>
          )}
        </div>

        {/* Audio unavailable overlay */}
        {!renderMode && !isAvailable && unavailableMessage && (
          <div
            className="doc-player__unavailable"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'column',
              gap: '16px',
              background: 'rgba(0, 0, 0, 0.7)',
              color: 'rgba(255, 255, 255, 0.9)',
              fontSize: '14px',
              zIndex: 50,
            }}
          >
            <span style={{ fontSize: '32px' }}>&#x1F50A;</span>
            <span>{unavailableMessage}</span>
          </div>
        )}

        {/* Full overlay controls (default video layout) */}
        {!renderMode && !isSlideshowMode && showControls && (
          <PlaybackControls
            render={renderPlaybackControls}
            state={playbackState}
            actions={playbackActions}
            blockMarkers={blockMarkers}
            expandedBlocks={expandedBlocks}
            getBlockTitle={getBlockTitle}
          />
        )}

        {/* Scrubber-only mode (for sidebar/bottom layouts where other controls are external) */}
        {!renderMode && !isSlideshowMode && !showControls && showScrubber && (
          <div
            className="doc-player__scrubber"
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              padding: '12px 16px 8px',
              background: 'linear-gradient(transparent, rgba(0,0,0,0.6))',
              display: 'flex',
              alignItems: 'center',
              zIndex: 100,
            }}
          >
            <DocProgressBar
              state={playbackState}
              actions={playbackActions}
              blockMarkers={blockMarkers}
              expandedBlocks={expandedBlocks}
              getBlockTitle={getBlockTitle}
            />
          </div>
        )}

        {/* Slideshow controls (prev / counter / next): the overlay pill, or the host's own */}
        {!renderMode && isSlideshowMode && showControls && (
          <SlideshowControls
            controls={{
              state: playbackState,
              slideNav: stepNavActions,
              slides: slideshowPickerItems,
              pickerOpen: isSlideshowPickerOpen,
              onPickerOpenChange: setIsSlideshowPickerOpen,
            }}
            render={renderSlideshowControls}
          />
        )}

        {/* Tap feedback animation -- shows play/pause icon briefly on tap (video mode only) */}
        {!isSlideshowMode && tapFeedback && (
          <div className="doc-player__tap-feedback" key={tapFeedback}>
            <svg viewBox="0 0 24 24" fill="white" width="48" height="48">
              {tapFeedback === 'pause' ? (
                <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
              ) : (
                <path d="M8 5v14l11-7z" />
              )}
            </svg>
          </div>
        )}
      </div>
    </ProcessedAudioContext.Provider>
  );
}

export default DocPlayer;
