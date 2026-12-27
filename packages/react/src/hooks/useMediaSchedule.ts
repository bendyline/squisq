/**
 * useMediaSchedule
 *
 * Pure follower of the playback clock for the media-clip model. Given the
 * resolved {@link ScheduledClip}s and the current time, it returns the schedule
 * and which of its clips are active right now. {@link MediaClipLayer} mounts from
 * it: one element per clip, or two reused elements for the segments of a cut clip.
 * (Annotation-authored clips all render at the player level; template-produced
 * `VideoLayer`s are a separate path and are not part of the schedule.)
 *
 * It owns no clock: `currentTime` comes from the existing `useAudioSync`
 * provider via `DocPlayer`. With an empty schedule it returns
 * empty lists, so documents without the new media model are unaffected.
 */

import { useMemo } from 'react';
import type { ScheduledClip } from '@bendyline/squisq/schemas';

export interface MediaScheduleController {
  /** Every scheduled clip, as passed in. */
  renderClips: ScheduledClip[];
  /** Ids of clips whose [absoluteStart, absoluteEnd) contains currentTime. */
  activeIds: Set<string>;
}

export function useMediaSchedule(
  schedule: ScheduledClip[],
  currentTime: number,
): MediaScheduleController {
  const activeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of schedule) {
      if (currentTime >= c.absoluteStart && currentTime < c.absoluteEnd) ids.add(c.id);
    }
    return ids;
  }, [schedule, currentTime]);
  return { renderClips: schedule, activeIds };
}
