import type { Doc, MediaScheduleOptions, SurfaceScheme, Theme } from '@bendyline/squisq/schemas';
import type { MotionSpec } from '@bendyline/squisq/schemas';
import type { DashboardStyleId, ViewportConfig } from '@bendyline/squisq/doc';
import type { CoverSlidePlayback, CoverSlideTemplate } from '@bendyline/squisq/doc';
import type { FenceRendererMap } from '@bendyline/squisq/fence';
import type { FlashcardViewProps } from './FlashcardView';

/** `DocPlayer`'s flashcards-mode options (see `FlashcardView`). */
export type DocPlayerFlashcardOptions = Pick<
  FlashcardViewProps,
  'source' | 'kinds' | 'shuffle' | 'onAnswer' | 'onRate' | 'onComplete'
>;
import type { AudioController } from './hooks/AudioController';
import type { CodeBlockCopyHandler } from './MarkdownRenderer';
import type { TableLayerContentRenderer } from './layers/TableLayer';
import type { ReactNode } from 'react';
import type { SlideshowControlsProps } from './DocControlsSlideshow';
import type { PlaybackControlsProps } from './DocControlsOverlay';
import type {
  BlockMarker,
  CaptionPosition,
  CaptionStyle,
  DisplayMode,
  PipPosition,
  PipShape,
  PipSize,
  PlaybackActions,
  PlaybackState,
  RenderVideoFrameSelector,
  SquisqRenderAPI,
  VideoPresentation,
} from './types';

export interface DocPlayerProps {
  /** The Doc to play. Wins over `markdown` when both are provided. */
  doc?: Doc;
  /** Markdown source to convert when `doc` is absent. */
  markdown?: string;
  /** Base path for resolving media URLs (default: `'.'`). */
  basePath?: string;
  /** Render mode for deterministic video capture. */
  renderMode?: boolean;
  /** Render slide transitions and per-layer animations (default: true). */
  animationsEnabled?: boolean;
  /** False shows every build step. Disabling motion alone preserves reveal order. */
  buildsEnabled?: boolean;
  /** Receives the instance-scoped render API, and `null` on cleanup. */
  onRenderAPIReady?: (api: SquisqRenderAPI | null) => void;
  /**
   * Render mode only: supplies video frames for `seekTo` instead of seeking
   * the `<video>` elements. Videos it declines are seeked as usual.
   */
  renderVideoFrameSelector?: RenderVideoFrameSelector;
  /**
   * Processed-audio lookup for media-edit recipes (`fx`): returns the render
   * path an edited clip should play instead of its own audio, or undefined
   * while none exists (the clip then plays its original audio). Forwarded to
   * `resolveMediaSchedule`; see docs/media-edits.md.
   */
  processedAudio?: MediaScheduleOptions['processedAudio'];
  autoPlay?: boolean;
  /** Restart Video-mode playback automatically when the timeline ends. */
  loop?: boolean;
  onEnded?: () => void;
  onTimeUpdate?: (time: number) => void;
  /** Optional host-owned audio controller. */
  audioController?: AudioController;
  /** Explicit synthetic clock for timed documents that intentionally have no audio asset. */
  audioMode?: 'media' | 'synthetic';
  showControls?: boolean;
  showScrubber?: boolean;
  muted?: boolean;
  captionsEnabled?: boolean;
  onCaptionsToggle?: (enabled: boolean) => void;
  onPlaybackStateChange?: (state: PlaybackState) => void;
  onControlsReady?: (controls: PlaybackActions & { play: () => void; pause: () => void }) => void;
  isFullscreen?: boolean;
  onFullscreenToggle?: () => void;
  onBlockMarkers?: (markers: BlockMarker[]) => void;
  forceViewport?: ViewportConfig;
  theme?: Theme;
  /**
   * Motion profile override (`calm` | `documentary` | `vibrant`, or a spec
   * with overrides). Omitted → the doc's `motion` / frontmatter
   * `squisq-motion`, then the theme's `renderStyle.motionProfile`, then `calm`.
   */
  motion?: MotionSpec | null;
  surface?: SurfaceScheme | 'auto';
  /** Video, slideshow, page, dashboard, or flashcards rendition. */
  displayMode?: DisplayMode;
  /**
   * Flashcards mode: where the cards come from, which kinds, shuffled or not,
   * and what to tell the host as each card is studied.
   */
  flashcards?: DocPlayerFlashcardOptions;
  /** Dashboard mode: layout id or `'auto'`. Overrides doc frontmatter. */
  dashboardLayout?: string;
  /** Dashboard mode: title-band override. Overrides doc frontmatter. */
  dashboardShowTitle?: boolean;
  /** Dashboard mode: cell style variant. Overrides doc frontmatter. */
  dashboardStyle?: DashboardStyleId;
  /** Dashboard mode: host-supplied title fallback (typically the file name). */
  dashboardDocumentTitle?: string;
  showCoverSlide?: boolean;
  /** Visual template used to materialize the managed cover. */
  coverSlideTemplate?: CoverSlideTemplate;
  /** Seconds the cover remains visible after Video playback starts. */
  coverSlideDuration?: number;
  /** Whether video export advances or delays the story while the cover is visible. */
  coverSlidePlayback?: CoverSlidePlayback;
  coverVisible?: boolean;
  captionStyle?: CaptionStyle;
  /**
   * Where captions sit over the frame. Omitted → the style's classic spot
   * (standard: top edge; social: lower band). Use `'top'` when the lower
   * half of the frame carries content the band would cover.
   */
  captionPosition?: CaptionPosition;
  /**
   * Placement of scheduled video relative to the slide content.
   * Defaults to `'background'` for backward compatibility.
   */
  videoPresentation?: VideoPresentation;
  /** Size of presenter video in picture-in-picture mode (default `'small'`). */
  pipSize?: PipSize;
  /** Shape of presenter video in picture-in-picture mode (default `'square'`). */
  pipShape?: PipShape;
  /** Corner used by presenter video in picture-in-picture mode. */
  pipPosition?: PipPosition;
  enableSwipe?: boolean;
  globalKeyboardShortcuts?: boolean;
  /** Show a Copy button on fenced code blocks in linear and flashcards modes (default: false). */
  showCodeCopyButton?: boolean;
  /** Optional host clipboard adapter; otherwise the browser Clipboard API is used. */
  onCopyCode?: CodeBlockCopyHandler;
  /**
   * Host fence-renderer registry (`@bendyline/squisq/fence`), applied to the
   * markdown of linear and flashcards modes. Video/slideshow modes render blocks
   * as SVG layers and do not consult it.
   */
  fenceRenderers?: FenceRendererMap;
  /** Optional host renderer for interactive table-layer content. */
  tableContentRenderer?: TableLayerContentRenderer;
  /**
   * Slideshow mode: draws the slide navigation (previous / counter / next,
   * the slide picker, build steps) in place of the player's own overlay
   * pill — typically portaled into the host's chrome, as the editor's status
   * bar does. Called on every playback change with the same state and
   * actions the pill gets; return null to show no controls. Ignored outside
   * slideshow mode, in render mode, and when `showControls` is false.
   */
  renderSlideshowControls?: (controls: SlideshowControlsProps) => ReactNode;
  /**
   * Video mode: draws the playback controls (play/pause, restart, time, the
   * timeline, captions) in place of the overlay over the video — typically
   * DocControlsCompact portaled into the host's chrome, as the editor's status
   * bar does. Called on every playback change with the state and actions the
   * overlay gets; return null to show no controls. Ignored in slideshow mode,
   * in render mode, and when `showControls` is false.
   */
  renderPlaybackControls?: (controls: PlaybackControlsProps) => ReactNode;
}
