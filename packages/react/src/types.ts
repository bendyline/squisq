/**
 * Doc Player Control Types
 *
 * Shared type definitions for doc player controls across different
 * layout modes (overlay, sidebar, bottom). These interfaces allow
 * control components to be decoupled from the core DocPlayer.
 *
 * Related Files:
 * - DocPlayer.tsx — Core player component
 * - DocProgressBar.tsx — Extracted progress bar
 * - DocControlsOverlay.tsx — Overlay controls (default)
 * - DocControlsSidebar.tsx — Vertical sidebar controls
 * - DocControlsBottom.tsx — Horizontal bottom strip controls
 */

import type {
  Block,
  VideoPipPosition,
  VideoPipShape,
  VideoPipSize,
  VideoPresentation as CoreVideoPresentation,
} from '@bendyline/squisq/schemas';

/** Layout mode for doc player controls */
export type ControlsLayout = 'overlay' | 'sidebar' | 'bottom';

/**
 * Placement of scheduled video relative to the rendered slide.
 *
 * `'background'` preserves the legacy full-bleed treatment behind the
 * content. The other variants render above the content for presenter video.
 */
export type VideoPresentation = CoreVideoPresentation;

/** Size of a picture-in-picture presenter video. */
export type PipSize = VideoPipSize;

/** Shape of a picture-in-picture presenter video. */
export type PipShape = VideoPipShape;

/** Corner occupied by a picture-in-picture presenter video. */
export type PipPosition = VideoPipPosition;

/**
 * Display mode for DocPlayer.
 *
 * - `'video'` — Traditional video-style playback with play/pause, scrub bar,
 *   and time-based auto-advance. Default mode.
 * - `'slideshow'` — PowerPoint-style presentation with prev/next navigation.
 *   Blocks are treated as static slides that only change on user click.
 *   No auto-advance, no scrub bar.
 * - `'linear'` — Long-scrolling document view. Renders the full markdown as
 *   readable HTML with template-annotated sections shown as inline SVG cards.
 *   No audio, no timeline, no controls — just a scrollable page.
 * - `'page'` — Plain semantic HTML preview matching what the
 *   `markdownDocToPlainHtml` export produces. No SquisqPlayer, no SVG
 *   cards — just `<h1>`/`<p>`/`<ul>` etc. inside a sandboxed iframe.
 *   Use when you want a WYSIWYG view of the simple HTML export.
 * - `'narrate'` — Teleprompter/performance surface. DocPlayer does not
 *   implement this mode; it is owned by the editor package
 *   (`@bendyline/squisq-editor-react`), which renders its own
 *   voice-paced teleprompter view for it.
 * - `'dashboard'` — One static canvas that arranges every block into a
 *   layout's cells (grids, hero mosaics). No timeline, no navigation;
 *   overflow blocks beyond the layout's capacity are not rendered.
 * - `'flashcards'` — A progressively revealed study deck derived from the
 *   document's nested block hierarchy, including multiple-choice quizzes.
 */
export type DisplayMode =
  'video' | 'slideshow' | 'linear' | 'page' | 'narrate' | 'dashboard' | 'flashcards';

/**
 * Caption display style.
 *
 * - `'standard'` — Traditional broadcast-style captions: small white text
 *   on a semi-transparent black badge at the top of the player.
 * - `'social'` — Social media-style (Instagram/TikTok): large centered words
 *   showing 3-5 words at a time with the active word highlighted in the
 *   theme's primary color. Font and colors pulled from the active theme.
 */
export type CaptionStyle = 'standard' | 'social';

/**
 * Where captions sit over the frame. `'bottom'` is the classic lower band
 * (social default), `'top'` keeps them clear of content that lives in the
 * lower half (chat bubbles, summaries), `'center'` is the full-frame social
 * look. Standard captions default to `'top'`, social to `'bottom'`.
 */
export type CaptionPosition = 'top' | 'center' | 'bottom';

/**
 * Caption display mode — combines enable/disable with style selection.
 * The CC button cycles through: off → standard → social → off.
 */
export type CaptionMode = 'off' | 'standard' | 'social';

/** Slide navigation actions for slideshow display mode */
export interface SlideNavActions {
  nextStep?: () => void;
  prevStep?: () => void;
  showAllBuilds?: () => void;
  /** Navigate to the next slide */
  nextSlide: () => void;
  /** Navigate to the previous slide */
  prevSlide: () => void;
  /** Navigate to a specific slide by index (0-based) */
  goToSlide: (index: number) => void;
}

/** Playback state exposed to external control components */
export interface PlaybackState {
  buildStep?: number;
  buildCount?: number;
  /** True while the newest build step is entering. */
  isBuilding?: boolean;
  isPlaying: boolean;
  /** Playback was requested but audio has not started yet (see AudioState.isBuffering). */
  isBuffering?: boolean;
  currentTime: number;
  totalDuration: number;
  /** Whether the managed cover is the visual currently shown. */
  isCoverVisible?: boolean;
  currentBlockIndex: number;
  totalBlocks: number;
  docProgress: number;
  hasCaptions: boolean;
  captionsEnabled: boolean;
  /** Current caption display mode (off, standard, social). */
  captionMode: CaptionMode;
  isFullscreen?: boolean;
  /** Current audio segment index (0-based) */
  currentSegmentIndex: number;
  /** Current audio segment name (e.g., 'intro', 'history') */
  currentSegmentName: string | null;
  /** Current block data (for extracting image info, etc.) */
  currentBlock: Block | null;
  /**
   * Optional display label for a slide shown by name rather than number: the
   * cover, whether it is a slide of its own or drawn as the first block's
   * (`isCoverVisible` tells the two apart).
   */
  currentSlideLabel?: string;
  /** Optional human-facing slide number, separate from internal nav index. */
  currentSlideNumber?: number;
  /** Optional human-facing slide total, separate from internal nav total. */
  totalSlideNumber?: number;
}

/** Playback actions exposed to external control components */
export interface PlaybackActions {
  nextBuild?: () => void;
  previousBuild?: () => void;
  showAllBuilds?: () => void;
  toggle: () => void;
  restart: () => void;
  seekTo: (time: number) => void;
  setCaptionsEnabled: (enabled: boolean) => void;
  /** Cycle caption mode: off → standard → social → off */
  cycleCaptionMode: () => void;
  toggleFullscreen?: () => void;
}

/** Block marker data for the progress bar */
export interface BlockMarker {
  block: Block;
  index: number;
  position: number;
  title: string;
  /** True if this block is the first in a new audio segment (section boundary) */
  isSectionStart: boolean;
}

// ============================================
// Render-mode API (instance-scoped, for frame capture and debugging)
// ============================================

/** Block metadata returned by SquisqRenderAPI.getBlocks() */
export interface RenderBlockInfo {
  id: string;
  template: string;
  startTime: number;
  duration: number;
}

/** Audio segment info returned by SquisqRenderAPI.getAudioSegments() */
export interface RenderAudioSegmentInfo {
  src: string;
  name: string;
  duration: number;
  startTime: number;
}

/** Caption phrase info returned by SquisqRenderAPI.getCaptions() */
export interface RenderCaptionInfo {
  text: string;
  startTime: number;
  endTime: number;
}

/** Chapter marker returned by SquisqRenderAPI.getChapters() */
export interface RenderChapterInfo {
  title: string;
  startTime: number;
  duration: number;
}

/**
 * Instance-scoped API created in render mode and debug mode.
 * React hosts receive it via `DocPlayer.onRenderAPIReady`; standalone hosts
 * receive it from their mount handle.
 *
 * @example
 * ```ts
 * const handle = SquisqPlayer.getHandle(rootElement);
 * const api = await handle?.renderAPI;
 * await api?.seekTo(5.0);
 * ```
 */
export interface SquisqRenderAPI {
  /** Seek and resolve only after the requested visual state is capture-ready. */
  seekTo: (time: number) => Promise<void>;
  /** Timeline time most recently committed to the player DOM. */
  getRenderedTime: () => number;
  getDuration: () => number;
  /** Viewport (CSS px) the blocks were composed for; capture hosts verify it matches their export size. */
  getViewport: () => { width: number; height: number };
  getBlocks: () => RenderBlockInfo[];
  getAudioSegments: () => RenderAudioSegmentInfo[];
  getCaptions: () => RenderCaptionInfo[];
  getChapters: () => RenderChapterInfo[];
  showCover: () => Promise<void>;
  hideCover: () => Promise<void>;
  hasCoverBlock: () => boolean;
}

/**
 * Render-mode hook that supplies a `<video>` element's pixels for a media
 * time without moving the element itself.
 *
 * Resolve `true` once the frame at `targetTime` is ready to draw, or `false`
 * to let the player seek the element (the default behavior). A capture host
 * that decodes sources directly uses this to advance faster than realtime:
 * an element can only reach its next frame by seeking or playing.
 */
export type RenderVideoFrameSelector = (
  video: HTMLVideoElement,
  targetTime: number,
) => Promise<boolean>;

/** Format time in seconds to M:SS string */
export function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
