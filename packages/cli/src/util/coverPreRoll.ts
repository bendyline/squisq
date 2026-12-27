import { resolveCoverSlideSettings } from '@bendyline/squisq/doc';
import type { CoverSlidePlayback } from '@bendyline/squisq/doc';
import type { Doc } from '@bendyline/squisq/schemas';
import { frameCountFor } from '@bendyline/squisq-video';

/** How long a video shows its cover, and what the story does meanwhile. */
export interface CoverTiming {
  coverPreRoll: number;
  coverPlayback: CoverSlidePlayback;
}

/** The cover timing `squisq video` uses: the flag's pre-roll, else the document's own settings. */
export function resolveCoverTiming(doc: Doc, flagSeconds: number | undefined): CoverTiming {
  if (flagSeconds !== undefined) {
    return { coverPreRoll: flagSeconds, coverPlayback: 'preroll' };
  }
  const { duration, playback } = resolveCoverSlideSettings(doc.frontmatter);
  return { coverPreRoll: duration, coverPlayback: playback };
}

/**
 * Resolve the pre-roll that will actually be rendered.
 *
 * A requested pre-roll only has meaning when the document exposes a cover.
 * Keeping this decision explicit prevents frame counts, audio offsets, and
 * reported duration from drifting apart when a document has no cover block.
 */
export function resolveAppliedCoverPreRoll(requestedSeconds: number, hasCover: boolean): number {
  if (!Number.isFinite(requestedSeconds) || requestedSeconds < 0) {
    throw new Error('Cover pre-roll must be a finite number of seconds greater than or equal to 0');
  }
  return hasCover ? requestedSeconds : 0;
}

/** Where the cover and the story go in the output's frame sequence. */
export interface CoverFramePlan {
  /** Frames that show the cover, always the first ones. */
  coverFrames: number;
  /** Story frame the capture starts at: past the ones the cover hides in overlay playback. */
  firstStoryFrame: number;
  storyFrames: number;
  totalFrames: number;
  /** Seconds the story, and its sound, start after the video does. */
  storyOffset: number;
}

/** Plan the frames of a `docDuration` story behind a cover shown for `coverSeconds`. */
export function planCoverFrames(
  docDuration: number,
  fps: number,
  coverSeconds: number,
  playback: CoverSlidePlayback,
): CoverFramePlan {
  const storyFrames = frameCountFor(docDuration, fps);
  const coverFrames = frameCountFor(coverSeconds, fps);
  if (playback === 'overlay') {
    const hidden = Math.min(coverFrames, storyFrames);
    return {
      coverFrames: hidden,
      firstStoryFrame: hidden,
      storyFrames,
      totalFrames: storyFrames,
      storyOffset: 0,
    };
  }
  return {
    coverFrames,
    firstStoryFrame: 0,
    storyFrames,
    totalFrames: coverFrames + storyFrames,
    storyOffset: coverFrames / fps,
  };
}
