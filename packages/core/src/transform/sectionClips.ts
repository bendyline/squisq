import { createMediaTimeMap } from '../mediaEdit/timeMap.js';
import type { MediaClip } from '../schemas/Media.js';

/**
 * A section's timed clips as clips of one of the slides made from it. Each
 * plays as long as it did in the section: to the section's end, unless it was
 * to play past it.
 */
export function sectionClipsOnSlide(
  media: readonly MediaClip[],
  section: { start: number; end: number },
  slideStart: number,
): MediaClip[] {
  const shift = (clip: MediaClip): MediaClip =>
    section.start === slideStart
      ? clip
      : { ...clip, startAt: clip.startAt + section.start - slideStart };
  return media.flatMap((clip) => {
    // Without an out-point a clip stops with its block, also one that may play on.
    if (clip.spillover && clip.clipEnd != null) return [shift(clip)];
    const room = section.end - section.start - clip.startAt;
    if (room <= 0) return [];
    const time = createMediaTimeMap({ ...clip, cuts: clip.edits?.cuts });
    const clipEnd = room < time.playedDuration ? time.playedToSource(room) : clip.clipEnd;
    return [shift({ ...clip, spillover: true, clipEnd })];
  });
}
