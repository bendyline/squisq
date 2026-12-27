/**
 * BlockRenderer Component
 *
 * Renders a single block as an SVG element with all its layers.
 * Each layer is rendered back-to-front (first layer is background).
 * Handles positioning, animations, and transitions.
 */

import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BuildCursor } from '@bendyline/squisq/schemas';
import {
  blockBuildSteps,
  buildCursorAtTime,
  resolveBuildTimeline,
  buildTargetState,
} from '@bendyline/squisq/doc';
import type { Block, Layer, Theme, Transition } from '@bendyline/squisq/schemas';
import { resolveTransitionDuration } from '@bendyline/squisq/schemas';
import { isGeometryBoundTemplate } from '@bendyline/squisq/doc';
import { ImageLayer } from './layers/ImageLayer';
import { TextLayer } from './layers/TextLayer';
import { ShapeLayer } from './layers/ShapeLayer';
import { PathLayer } from './layers/PathLayer';
import { MapLayer } from './layers/MapLayer';
import { VideoLayer, type VideoClipMode } from './layers/VideoLayer';
import { VideoEmbedLayer, type VideoEmbedMode } from './layers/VideoEmbedLayer';
import { TableLayer } from './layers/TableLayer';
import type { TableLayerContentRenderer } from './layers/TableLayer';
import { TreeLayer } from './layers/TreeLayer';
import { MermaidLayer } from './layers/MermaidLayer';
import { SvgLayer } from './layers/SvgLayer';
import { AnnotationOverlay, type CaptionInsets } from './layers/AnnotationOverlay';
import { useCountClock } from './hooks/useCountClock';
import { getTransitionClass } from './utils/animationUtils';
import { largestFittingTextScale, largestShrunkTextScale, withFinalText } from './utils/textFit';

/** Default viewport dimensions (1080p landscape). */
const DEFAULT_VIEWPORT = {
  width: 1920,
  height: 1080,
};

const FIT_TOLERANCE_PX = 1;

type TextFitTarget = HTMLElement | SVGGElement;

/** A target that holds its size (`holdSize`): it counts in every check, but is never scaled. */
function holdsSize(target: TextFitTarget): boolean {
  return target.dataset.squisqTextHold === 'true';
}

/**
 * The largest scale growing text may take before it would outsize the text
 * holding its size — a headline stays larger than the body that grows under
 * it. Unbounded when nothing holds.
 */
function holdCap(targets: readonly TextFitTarget[]): number {
  const sizes = (held: boolean) =>
    targets
      .filter((target) => holdsSize(target) === held)
      .map((target) => Number(target.dataset.squisqBaseFontSize))
      .filter((size) => Number.isFinite(size) && size > 0);
  const held = sizes(true);
  const growing = sizes(false);
  if (!held.length || !growing.length) return Infinity;
  return (HOLD_RATIO * Math.min(...held)) / Math.max(...growing);
}

/**
 * How large growing text may get beside held text, as a fraction of it. A
 * content slide's 60px headline over a short 40px body starts at 0.67; at
 * 0.9 a sentence of sans body read as large as the serif headline above it.
 */
const HOLD_RATIO = 0.75;

function applyTextScale(targets: readonly TextFitTarget[], scale: number): void {
  for (const target of targets) {
    // Held text never grows; it still shrinks with the rest to show clipped lines.
    const own = holdsSize(target) ? Math.min(1, scale) : scale;
    if (target.dataset.squisqTextFit === 'html') {
      const baseFontSize = Number(target.dataset.squisqBaseFontSize);
      if (Number.isFinite(baseFontSize)) target.style.fontSize = `${baseFontSize * own}px`;
    } else {
      target.style.transform = `scale(${own})`;
    }
  }
}

function cssPixels(value: string): number {
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Rich text renders in a hidden-overflow box sized from an estimate of its
 * wrapped lines. A wider real face (or bold runs) can wrap to more lines than
 * the estimate reserved, and the box then cuts off the last of them.
 */
function htmlTextClipped(target: TextFitTarget): boolean {
  if (target.dataset.squisqTextFit !== 'html') return false;
  const content = target.querySelector<HTMLElement>('[data-squisq-text-content="true"]');
  if (!content || content.scrollWidth <= 0 || content.scrollHeight <= 0) return false;
  return !htmlTargetFits(target as HTMLElement, false);
}

function htmlTargetFits(target: HTMLElement, includeScrollRegions = true): boolean {
  const content = target.querySelector<HTMLElement>('[data-squisq-text-content="true"]');
  if (!content || content.scrollWidth <= 0 || content.scrollHeight <= 0) return false;

  const view = target.ownerDocument.defaultView;
  const computed = view?.getComputedStyle(target);
  const horizontalInset = computed
    ? cssPixels(computed.paddingLeft) +
      cssPixels(computed.paddingRight) +
      cssPixels(computed.borderLeftWidth) +
      cssPixels(computed.borderRightWidth)
    : 0;
  const verticalInset = computed
    ? cssPixels(computed.paddingTop) +
      cssPixels(computed.paddingBottom) +
      cssPixels(computed.borderTopWidth) +
      cssPixels(computed.borderBottomWidth)
    : 0;
  const availableWidth = Math.max(0, target.clientWidth - horizontalInset);
  const availableHeight = Math.max(0, target.clientHeight - verticalInset);
  if (
    content.scrollWidth > availableWidth + FIT_TOLERANCE_PX ||
    content.scrollHeight > availableHeight + FIT_TOLERANCE_PX
  ) {
    return false;
  }
  if (!includeScrollRegions) return true;

  // A bounded table scrollbar means some authored cells are no longer all
  // visible together, so it also limits the shared slide scale.
  for (const scrollRegion of content.querySelectorAll<HTMLElement>('[data-squisq-table-scroll]')) {
    if (
      (scrollRegion.clientWidth > 0 &&
        scrollRegion.scrollWidth > scrollRegion.clientWidth + FIT_TOLERANCE_PX) ||
      (scrollRegion.clientHeight > 0 &&
        scrollRegion.scrollHeight > scrollRegion.clientHeight + FIT_TOLERANCE_PX)
    ) {
      return false;
    }
  }
  return true;
}

function svgTargetFits(target: SVGGElement, scale: number): boolean {
  const content = target.querySelector<SVGGraphicsElement>('[data-squisq-text-content="true"]');
  if (!content || typeof content.getBBox !== 'function') return false;
  try {
    const box = content.getBBox();
    const availableWidth = Number(target.dataset.squisqFitWidth);
    const availableHeight = Number(target.dataset.squisqFitHeight);
    return (
      box.width > 0 &&
      box.height > 0 &&
      box.width * scale <= availableWidth + FIT_TOLERANCE_PX &&
      box.height * scale <= availableHeight + FIT_TOLERANCE_PX
    );
  } catch {
    return false;
  }
}

function renderedTextRects(targets: readonly TextFitTarget[]): DOMRect[] {
  return targets
    .map((target) =>
      target.querySelector<Element>('[data-squisq-text-content="true"]')?.getBoundingClientRect(),
    )
    .filter((rect): rect is DOMRect => !!rect && rect.width > 0 && rect.height > 0);
}

function overlapPairs(rects: readonly DOMRect[]): Set<string> {
  const pairs = new Set<string>();
  for (let left = 0; left < rects.length; left += 1) {
    for (let right = left + 1; right < rects.length; right += 1) {
      const a = rects[left]!;
      const b = rects[right]!;
      if (
        a.left < b.right - FIT_TOLERANCE_PX &&
        a.right > b.left + FIT_TOLERANCE_PX &&
        a.top < b.bottom - FIT_TOLERANCE_PX &&
        a.bottom > b.top + FIT_TOLERANCE_PX
      ) {
        pairs.add(`${left}:${right}`);
      }
    }
  }
  return pairs;
}

/**
 * The earliest authored entrance delay among each build step's layers. A
 * building block times a step's entrances from the step's reveal: the step's
 * own choreography (a badge pops, then its words rise) is kept, while the
 * stagger the template gave it for unbuilt playback gives way to the build.
 */
function stepEntranceDelays(layers: readonly Layer[] | undefined): Map<number, number> {
  const delays = new Map<number, number>();
  for (const layer of layers ?? []) {
    if (layer.buildStep === undefined || !layer.animation || layer.animation.type === 'none')
      continue;
    const delay = layer.animation.delay ?? 0;
    const current = delays.get(layer.buildStep);
    if (current === undefined || delay < current) delays.set(layer.buildStep, delay);
  }
  return delays;
}

interface ViewportDimensions {
  width: number;
  height: number;
}

interface BlockRendererProps {
  /** Static consumers default to all content. Players opt into a timed or manual cursor. */
  buildPlayback?: 'all' | 'timed' | BuildCursor;
  /** Export hosts use false so system preferences cannot change captured frames. */
  respectReducedMotion?: boolean;
  block: Block;
  /** Current time relative to block start (seconds) */
  blockTime: number;
  /** Base path for resolving media URLs */
  basePath: string;
  /** Whether this block is entering (for transition) */
  isEntering?: boolean;
  /** Whether this block is exiting (for transition) */
  isExiting?: boolean;
  /** Transition to apply. Defaults to block.transition. */
  transition?: Transition;
  /** Viewport dimensions (defaults to 1920x1080 landscape) */
  viewport?: ViewportDimensions;
  /** Whether the doc is currently playing (controls video playback) */
  isPlaying?: boolean;
  /** Silence audio carried by video layers. */
  muted?: boolean;
  /**
   * Whether to render block transitions and layer animations (default: true).
   * Disabling this only removes authored/render-style motion; timed video
   * layers continue to advance normally.
   */
  animationsEnabled?: boolean;
  /** Resolved theme inherited by rich-media renderers such as Mermaid. */
  theme?: Theme;
  /** Optional host renderer for interactive table content. */
  tableContentRenderer?: TableLayerContentRenderer;
  /**
   * Grow all slide text by one shared factor while it still fits without
   * overflow or new overlap. For a slideshow's frame, which has room to fill.
   */
  growTextToFit?: boolean;
  /**
   * When rich text would be clipped by its box — the real face wrapped to
   * more lines than the template reserved — shrink all slide text by one
   * shared factor just enough to show every line, no smaller than
   * `MIN_SHRUNK_TEXT_SCALE` (default true). Every surface that draws a slide
   * needs it: a video export clips the same way a slideshow does.
   */
  shrinkTextToFit?: boolean;
  /**
   * How hosted-video layers (YouTube, Vimeo, …) draw: a live `player`, a
   * `poster` (default — thumbnails and previews never load a player), or a
   * `placeholder` poster with no remote thumbnail, for frame capture.
   */
  videoEmbeds?: VideoEmbedMode;
  /**
   * How video-file clips play: `timed` (default) on the doc clock, or as a
   * `player` the viewer drives with native controls — for a slide stepped by
   * hand, whose clock never runs.
   */
  videoClips?: VideoClipMode;
  /**
   * What a number that counts up shows: its value at `blockTime` (`timed`,
   * default); a count that runs by itself from the moment the block, or the
   * build step holding the number, comes up (`live`, for a slide stepped by
   * hand, whose `blockTime` stands still); or the `final` number, for a still
   * such as a preview or a dashboard. Reduced motion and
   * `animationsEnabled={false}` turn `live` into `final`.
   */
  countUps?: 'timed' | 'live' | 'final';
  /**
   * Draw media that animates on its own wall clock — SVG islands' SMIL and
   * CSS animation — as a still. Set for frame capture, where such motion
   * would make frames nondeterministic. Reduced motion and
   * `animationsEnabled={false}` imply it.
   */
  staticMedia?: boolean;
  /**
   * Room the player's caption band takes at the slide's top and bottom edges, in viewport
   * units: annotation badges in those corners stand clear of it (`AnnotationOverlay`).
   */
  captionInsets?: CaptionInsets;
}

export function BlockRenderer({
  block,
  buildPlayback = 'all',
  respectReducedMotion = true,
  blockTime,
  basePath,
  isEntering = false,
  isExiting = false,
  transition,
  viewport = DEFAULT_VIEWPORT,
  isPlaying,
  muted = false,
  animationsEnabled = true,
  theme,
  tableContentRenderer,
  growTextToFit = false,
  shrinkTextToFit = true,
  videoEmbeds = 'poster',
  videoClips = 'timed',
  countUps = 'timed',
  staticMedia = false,
  captionInsets,
}: BlockRendererProps) {
  let transitionClass = '';
  const transitionStyle: Record<string, string> = {};
  const activeTransition = animationsEnabled ? (transition ?? block.transition) : undefined;
  if (activeTransition && isEntering) {
    transitionClass = getTransitionClass(activeTransition.type, true, activeTransition.direction);
    transitionStyle['--transition-duration'] = `${resolveTransitionDuration(activeTransition)}s`;
  } else if (activeTransition && isExiting) {
    transitionClass = getTransitionClass(activeTransition.type, false, activeTransition.direction);
    transitionStyle['--transition-duration'] = `${resolveTransitionDuration(activeTransition)}s`;
  }

  // React's instance id keeps SVG fragment references local even when the
  // same block is rendered in a thumbnail, preview, and player at once.
  const instanceId = useId().replace(/:/g, '');
  const clipId = `vb-clip-${instanceId}`;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [textScale, setTextScale] = useState(1);
  const steps = useMemo(() => blockBuildSteps(block), [block]);
  const timeline = useMemo(
    () =>
      block.build
        ? resolveBuildTimeline(steps, block.build, block.duration, block.buildTiming)
        : undefined,
    [steps, block.build, block.duration, block.buildTiming],
  );
  const entranceDelays = useMemo(() => stepEntranceDelays(block.layers), [block.layers]);
  /** Steps shown when the cursor last moved, so a step revealed by hand can replay its entrances. */
  const shownSteps = useRef<{ block: Block; revealed: number } | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  // Before the first paint, so that nothing which should stand still moves.
  useLayoutEffect(() => {
    if (!respectReducedMotion) {
      setReducedMotion(false);
      return;
    }
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, [respectReducedMotion]);
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const cursor =
      buildPlayback === 'all' || !timeline
        ? { revealed: steps.length, progress: 1 }
        : buildPlayback === 'timed'
          ? buildCursorAtTime(timeline, blockTime)
          : buildPlayback;
    svg.dataset.buildRevealed = String(cursor.revealed);
    svg.dataset.buildCount = String(steps.length);
    const motion = animationsEnabled && !reducedMotion;
    const shown = shownSteps.current?.block === block ? shownSteps.current.revealed : undefined;
    shownSteps.current = { block, revealed: cursor.revealed };
    for (const target of svg.querySelectorAll<HTMLElement>('[data-squisq-build-step]')) {
      const index = Number(target.dataset.squisqBuildStep);
      if (!Number.isInteger(index) || index < 0 || index >= steps.length || !block.build) {
        target.style.visibility = 'visible';
        target.style.opacity = '1';
        target.style.transform = '';
        target.style.pointerEvents = '';
        target.style.removeProperty('--squisq-step-offset');
        target.removeAttribute('aria-hidden');
        target.removeAttribute('inert');
        continue;
      }
      // A step whose layers bring their own entrances appears at once and lets
      // them play, timed from its reveal rather than from the block's start.
      const delay = entranceDelays.get(index);
      const spec =
        buildPlayback === 'all' ? { ...block.build, previous: 'keep' as const } : block.build;
      const state = buildTargetState(
        index,
        steps,
        cursor,
        delay === undefined ? spec : { ...spec, effect: 'appear' },
        motion,
      );
      target.style.visibility = state.hidden ? 'hidden' : 'visible';
      target.style.opacity = String(state.opacity);
      target.style.transform = `translate(${state.x}px, ${state.y}px)`;
      target.style.pointerEvents = state.hidden ? 'none' : '';
      target.setAttribute('aria-hidden', String(state.hidden));
      target.toggleAttribute('inert', state.hidden);
      if (delay === undefined) continue;
      if (buildPlayback === 'timed' && timeline)
        target.style.setProperty(
          '--squisq-step-offset',
          `${Number((timeline.starts[index]! - delay).toFixed(3))}s`,
        );
      else target.style.removeProperty('--squisq-step-offset');
      // Stepped by hand, the entrances run from the click that reveals the step.
      if (
        motion &&
        typeof buildPlayback === 'object' &&
        shown !== undefined &&
        index >= shown &&
        index < cursor.revealed
      ) {
        for (const animation of target.getAnimations?.({ subtree: true }) ?? []) {
          animation.currentTime = delay * 1000;
          animation.play();
        }
      }
    }
  }, [
    block,
    steps,
    timeline,
    entranceDelays,
    blockTime,
    buildPlayback,
    animationsEnabled,
    reducedMotion,
  ]);
  /**
   * How long after its authored delay a step's count-up starts. A figure
   * counts from the block clock, not from a CSS animation the step's reveal
   * can shift, so in a timed build its clock is moved to the step's reveal:
   * the number starts counting as its step arrives, neither before it shows
   * nor after it has sat on its final value.
   */
  const countUpOffset = (layer: Layer): number => {
    if (layer.buildStep === undefined || buildPlayback !== 'timed' || !timeline || !block.build)
      return 0;
    const start = timeline.starts[layer.buildStep];
    const delay = entranceDelays.get(layer.buildStep);
    return start === undefined || delay === undefined ? 0 : start - delay;
  };
  const liveTime = useCountClock({
    running: countUps === 'live' && animationsEnabled && !reducedMotion,
    block,
    blockTime,
    revealed: typeof buildPlayback === 'object' ? buildPlayback.revealed : steps.length,
    stepDelays: entranceDelays,
  });
  const layerTime = (layer: Layer): number => {
    if (layer.animation?.type !== 'countUp') return blockTime;
    return countUps === 'timed' ? blockTime - countUpOffset(layer) : liveTime(layer);
  };
  // Charts, timelines and diagrams position their labels against drawn
  // geometry; rescaling that text would detach it from the marks it labels.
  const fitsText = !isGeometryBoundTemplate(block.template);
  const growText = growTextToFit && fitsText;
  const shrinkText = shrinkTextToFit && fitsText;

  useLayoutEffect(() => {
    const svg = svgRef.current;
    let cancelled = false;
    if (!svg) return;

    const measure = (): void => {
      if (!cancelled) withFinalText(svg, fitText);
    };
    const fitText = (): void => {
      const targets = Array.from(svg.querySelectorAll<TextFitTarget>('[data-squisq-text-fit]'));
      applyTextScale(targets, 1);
      if ((!growText && !shrinkText) || targets.length === 0) {
        setTextScale(1);
        return;
      }

      // Rich text that wraps past its box loses its last lines. Shrink every
      // text layer together, just far enough to show them — one shared scale
      // keeps the slide's hierarchy — or keep the authored size when even the
      // smallest readable scale cannot.
      if (shrinkText && targets.some(htmlTextClipped)) {
        const shrunk = largestShrunkTextScale((scale) => {
          applyTextScale(targets, scale);
          return !targets.some(htmlTextClipped);
        });
        applyTextScale(targets, shrunk);
        setTextScale((current) => (current === shrunk ? current : shrunk));
        return;
      }

      if (!growText) {
        setTextScale(1);
        return;
      }

      // Existing overlaps are part of the authored layout. A larger candidate
      // is rejected only when it introduces an additional collision.
      const baselineOverlaps = overlapPairs(renderedTextRects(targets));
      const cap = holdCap(targets);
      const fits = (scale: number): boolean => {
        if (scale > cap) return false;
        applyTextScale(targets, scale);
        if (
          targets.some((target) =>
            target.dataset.squisqTextFit === 'html'
              ? !htmlTargetFits(target as HTMLElement)
              : !svgTargetFits(target as SVGGElement, holdsSize(target) ? 1 : scale),
          )
        ) {
          return false;
        }

        const candidateOverlaps = overlapPairs(renderedTextRects(targets));
        for (const pair of candidateOverlaps) {
          if (!baselineOverlaps.has(pair)) return false;
        }
        return true;
      };

      const nextScale = largestFittingTextScale(fits);
      applyTextScale(targets, nextScale);
      setTextScale((current) => (current === nextScale ? current : nextScale));
    };

    measure();
    // Re-evaluate once webfonts have their final glyph metrics; otherwise a
    // fallback face can approve a scale that the designed face cannot hold.
    // WebKit can report the font set `loaded` before it has requested a face
    // this slide uses, so the one-shot `ready` check misses that late load —
    // every completed load batch re-measures too.
    const fonts = svg.ownerDocument?.fonts;
    if (fonts && fonts.status !== 'loaded') void fonts.ready.then(measure);
    fonts?.addEventListener?.('loadingdone', measure);

    return () => {
      cancelled = true;
      fonts?.removeEventListener?.('loadingdone', measure);
    };
  }, [block.layers, growText, shrinkText, viewport.height, viewport.width]);

  return (
    <svg
      ref={svgRef}
      className={`block-svg ${transitionClass}`}
      style={transitionStyle}
      viewBox={`0 0 ${viewport.width} ${viewport.height}`}
      preserveAspectRatio="xMidYMid meet"
      overflow="hidden"
      data-block-id={block.id}
      data-squisq-text-scale={growText || textScale !== 1 ? textScale : undefined}
    >
      {/* Clip path matching the viewBox -- prevents Ken Burns animations from
          bleeding outside the block area (foreignObject + transform: scale
          can escape SVG overflow="hidden" in some browsers) */}
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width={viewport.width} height={viewport.height} />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        {(block.layers ?? []).map((layer) => {
          const rendered = (
            <LayerRenderer
              key={layer.id}
              block={block}
              layer={layer}
              basePath={basePath}
              viewport={viewport}
              blockTime={layerTime(layer)}
              isPlaying={isPlaying}
              muted={muted}
              animationsEnabled={animationsEnabled}
              theme={theme}
              tableContentRenderer={tableContentRenderer}
              textScale={textScale}
              videoEmbeds={videoEmbeds}
              videoClips={videoClips}
              staticMedia={staticMedia || reducedMotion || !animationsEnabled}
              capture={staticMedia}
            />
          );
          // A layer that belongs to a build step reveals with it (see `blockBuildSteps`).
          return layer.buildStep === undefined ? (
            rendered
          ) : (
            <g key={layer.id} data-squisq-build-step={layer.buildStep}>
              {rendered}
            </g>
          );
        })}
        {/* Words and marks over the picture, above every layer, on the block's clock. */}
        {block.annotations && block.annotations.length > 0 && (
          <AnnotationOverlay
            annotations={block.annotations}
            aspect={block.annotationAspect}
            viewport={viewport}
            blockTime={blockTime}
            animate={!!isPlaying && animationsEnabled && !staticMedia && !reducedMotion}
            theme={theme}
            captionInsets={captionInsets}
          />
        )}
      </g>
    </svg>
  );
}

interface LayerRendererProps {
  block: Block;
  layer: Layer;
  basePath: string;
  viewport: { width: number; height: number };
  blockTime: number;
  isPlaying?: boolean;
  muted: boolean;
  animationsEnabled: boolean;
  theme?: Theme;
  tableContentRenderer?: TableLayerContentRenderer;
  textScale: number;
  videoEmbeds: VideoEmbedMode;
  videoClips: VideoClipMode;
  staticMedia: boolean;
  /** Frame capture (the caller's `staticMedia`, without reduced motion). */
  capture: boolean;
}

function LayerRenderer({
  block,
  layer,
  basePath,
  viewport,
  blockTime,
  isPlaying,
  muted,
  animationsEnabled,
  theme,
  tableContentRenderer,
  textScale,
  videoEmbeds,
  videoClips,
  staticMedia,
  capture,
}: LayerRendererProps) {
  // Render policy must not mutate caller-owned Docs. A shallow copy is enough:
  // every layer renderer reads animation only from the base layer field.
  const renderedLayer: Layer =
    animationsEnabled || !layer.animation ? layer : { ...layer, animation: undefined };

  switch (renderedLayer.type) {
    case 'image':
      return (
        <ImageLayer
          layer={renderedLayer}
          basePath={basePath}
          viewport={viewport}
          blockTime={blockTime}
          animationsEnabled={animationsEnabled}
          isStatic={staticMedia}
        />
      );
    case 'text':
      return (
        <TextLayer
          layer={renderedLayer}
          viewport={viewport}
          blockTime={blockTime}
          textScale={textScale}
        />
      );
    case 'shape':
      return <ShapeLayer layer={renderedLayer} viewport={viewport} blockTime={blockTime} />;
    case 'path':
      return <PathLayer layer={renderedLayer} viewport={viewport} blockTime={blockTime} />;
    case 'map':
      return (
        <MapLayer
          layer={renderedLayer}
          basePath={basePath}
          viewport={viewport}
          blockTime={blockTime}
        />
      );
    case 'video':
      return (
        <VideoLayer
          layer={renderedLayer}
          basePath={basePath}
          viewport={viewport}
          blockTime={blockTime}
          isPlaying={isPlaying}
          muted={muted}
          mode={videoClips}
          capture={capture}
        />
      );
    case 'videoEmbed':
      return <VideoEmbedLayer layer={renderedLayer} viewport={viewport} mode={videoEmbeds} />;
    case 'table':
      return (
        <TableLayer
          block={block}
          layer={renderedLayer}
          viewport={viewport}
          blockTime={blockTime}
          contentRenderer={tableContentRenderer}
        />
      );
    case 'tree':
      return <TreeLayer layer={renderedLayer} viewport={viewport} blockTime={blockTime} />;
    case 'mermaid':
      return (
        <MermaidLayer
          layer={renderedLayer}
          viewport={viewport}
          blockTime={blockTime}
          theme={theme}
        />
      );
    case 'svg':
      return (
        <SvgLayer
          layer={renderedLayer}
          viewport={viewport}
          blockTime={blockTime}
          isStatic={staticMedia}
        />
      );
    default:
      console.warn(`Unknown layer type: ${(renderedLayer as Layer).type}`);
      return null;
  }
}
