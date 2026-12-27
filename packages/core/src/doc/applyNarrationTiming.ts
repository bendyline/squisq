/**
 * Apply narration timing from a document-anchored take to a Doc's block
 * timeline.
 *
 * When a doc carries a document-spanning narration clip (a preamble
 * `{[audio src=… anchor=document]}` → `doc.documentMedia`) whose
 * `.timing.json` sidecar has per-block ranges (v3, written by the
 * teleprompter's aligner), the blocks are re-timed so playback and
 * exports advance in sync with the recorded voice. Runs as step 0 of
 * `resolveAudioMapping`, so every surface that resolves audio gets it.
 *
 * Precedence: author-pinned `duration=`/`startTime=` heading attrs win
 * over narration ranges PER FIELD — a `duration=` pin keeps the
 * narration's start and a `startTime=` pin keeps the narration's length
 * (a conflicting pin gets an `info` diagnostic); narration ranges win
 * over per-block audio-segment mapping and reading-time estimates.
 *
 * Captions: when the sidecar carries word timings (v3 bookmarks), the doc's
 * reading-time caption estimates are replaced by captions built from those
 * words, mapped through the clip's trim/cuts — so captions follow the voice
 * instead of drifting after re-timing. Without word timings they are kept.
 *
 * Contiguity: the block strip never opens a gap (or an overlap) around a
 * pin. When a pin moves a block's end away from the take's range
 * boundary, every later narration anchor ripples by the same delta —
 * the committed layout matches the timeline editor's drag preview,
 * which re-flows following blocks live. The narration AUDIO keeps its
 * own absolute schedule; the diagnostic records that drift.
 *
 * A section added after the take has no words in it. It is shown at the start
 * of the time of the next narrated section, which still ends with its own
 * words, so every later section keeps its place in the voice.
 */

import type { AudioBookmark, Block, CaptionTrack, Doc, DocDiagnostic } from '../schemas/Doc.js';
import type { MediaClip } from '../schemas/Media.js';
import type { ContentContainer } from '../storage/ContentContainer.js';
import { estimateTimeFromText } from '../timing/narrationTiming.js';
import { buildCaptionTrack } from '../timing/captions.js';
import { buildNarrationScript } from '../narration/script.js';
import { reanchorNarrationText } from '../narration/reanchor.js';
import {
  parseNarrationTimingJson,
  type NarrationTimingBlock,
  type NarrationTimingJsonV3,
} from '../narration/sidecar.js';
import { flattenRenderableBlocks, getBlockBodyText, getPinnedBlockMeta } from './markdownToDoc.js';
import { isAccessoryBlock } from './accessoryBlocks.js';
import { isContainerTemplate } from './templates/templateNames.js';
import { scoreTextSimilarity } from './audioMapping.js';
import { createMediaTimeMap, type MediaTimeMap } from '../mediaEdit/timeMap.js';

export interface NarrationResolution {
  doc: Doc;
  /** False → the blocks keep their times (no clip / no readable sidecar / no match). */
  applied: boolean;
  /** The narration media path, for callers that bundle assets. */
  clipSrc?: string;
}

/** Minimum similarity for the fuzzy block-matching rung. */
const MIN_BLOCK_SIMILARITY = 0.5;
/** Minimum whole-script similarity for the v1 proportional fallback. */
const MIN_V1_SCRIPT_SIMILARITY = 0.8;
/** Pins that disagree with the narration range by more than this get a diagnostic. */
const PIN_CONFLICT_TOLERANCE_SEC = 1;

interface BlockRangeSec {
  startSec: number;
  endSec: number;
}

/** Spoken text of a block, mirroring the narration script builder. */
function blockSpokenText(block: Block): string {
  const title = block.title ? block.title.trim() : '';
  const body = getBlockBodyText(block);
  if (title && body) return `${title}\n${body}`;
  return title || body;
}

/**
 * Match sidecar block ranges to doc blocks with a deterministic ladder:
 * exact blockId → text similarity (greedy best-first, ≥ 0.5) →
 * in-order zip when the leftover counts agree. Unmatchable sidecar
 * blocks are dropped.
 */
function matchSidecarBlocks(
  flat: Block[],
  timing: NarrationTimingJsonV3,
): Map<string, BlockRangeSec> {
  const ranges = new Map<string, BlockRangeSec>();
  const remainingBlocks = new Set(flat.map((b) => b.id));
  const remainingSidecar: NarrationTimingBlock[] = [];

  const byId = new Map(flat.map((b) => [b.id, b]));
  for (const entry of timing.blocks) {
    if (entry.blockId && byId.has(entry.blockId) && remainingBlocks.has(entry.blockId)) {
      ranges.set(entry.blockId, { startSec: entry.startSec, endSec: entry.endSec });
      remainingBlocks.delete(entry.blockId);
    } else {
      remainingSidecar.push(entry);
    }
  }

  // Fuzzy rung: greedy best pair first, each side used once.
  if (remainingSidecar.length > 0 && remainingBlocks.size > 0) {
    const candidates: Array<{ score: number; entry: NarrationTimingBlock; blockId: string }> = [];
    for (const entry of remainingSidecar) {
      const slice = timing.sourceText.slice(entry.charStart, entry.charEnd);
      for (const block of flat) {
        if (!remainingBlocks.has(block.id)) continue;
        const score = scoreTextSimilarity(slice, blockSpokenText(block));
        if (score >= MIN_BLOCK_SIMILARITY) candidates.push({ score, entry, blockId: block.id });
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.entry.blockIndex - b.entry.blockIndex);
    const usedEntries = new Set<NarrationTimingBlock>();
    for (const candidate of candidates) {
      if (usedEntries.has(candidate.entry) || !remainingBlocks.has(candidate.blockId)) continue;
      ranges.set(candidate.blockId, {
        startSec: candidate.entry.startSec,
        endSec: candidate.entry.endSec,
      });
      usedEntries.add(candidate.entry);
      remainingBlocks.delete(candidate.blockId);
    }
    // Order rung: leftover counts equal → zip in document/sidecar order.
    const leftoverEntries = remainingSidecar.filter((e) => !usedEntries.has(e));
    if (leftoverEntries.length > 0 && leftoverEntries.length === remainingBlocks.size) {
      const leftoverBlocks = flat.filter((b) => remainingBlocks.has(b.id));
      leftoverEntries.sort((a, b) => a.blockIndex - b.blockIndex);
      leftoverBlocks.forEach((block, i) => {
        const entry = leftoverEntries[i];
        ranges.set(block.id, { startSec: entry.startSec, endSec: entry.endSec });
      });
    }
  }

  return ranges;
}

/**
 * v1 fallback: no block ranges in the sidecar. If the take's source
 * text still narrates this doc (whole-script similarity ≥ 0.8), derive
 * per-block ranges by spoken-word proportion.
 */
function proportionalRanges(
  doc: Doc,
  timing: NarrationTimingJsonV3,
): Map<string, BlockRangeSec> | null {
  const script = buildNarrationScript(doc);
  if (script.blocks.length === 0) return null;
  if (scoreTextSimilarity(script.sourceText, timing.sourceText) < MIN_V1_SCRIPT_SIMILARITY) {
    return null;
  }
  const ranges = new Map<string, BlockRangeSec>();
  const starts = script.blocks.map((range) =>
    estimateTimeFromText(script.sourceText, range.charStart, timing.duration),
  );
  script.blocks.forEach((range, i) => {
    ranges.set(range.blockId, {
      startSec: starts[i],
      endSec: i + 1 < starts.length ? starts[i + 1] : timing.duration,
    });
  });
  return ranges;
}

interface RetimeContext {
  clipStart: number;
  ranges: Map<string, BlockRangeSec>;
  diagnostics: DocDiagnostic[];
  /** Timeline cursor (doc seconds) for unmatched blocks. */
  cursor: number;
  /** Lengths of the unmatched blocks (`addedSectionLengths`), by id. */
  added: Map<string, number>;
  /** Where the unmatched blocks since the last narrated one end, if any. */
  addedEnd: number | null;
  /**
   * Ripple (seconds) applied to later narration anchors after a pin moved a
   * block's end away from the take's range boundary. Stays 0 while every pin
   * agrees with the take, so unpinned docs keep their absolute anchors.
   */
  shift: number;
}

/**
 * The take's trim window + cuts as a time map, or null when the clip plays the
 * whole take untouched (the common case keeps the ranges exactly as authored).
 */
function narrationTimeMap(clip: MediaClip, takeDuration: number): MediaTimeMap | null {
  const trimmed = clip.clipStart != null || clip.clipEnd != null;
  if (!trimmed && !clip.edits?.cuts?.length) return null;
  return createMediaTimeMap({
    clipStart: clip.clipStart,
    clipEnd: clip.clipEnd,
    cuts: clip.edits?.cuts,
    sourceDuration: takeDuration,
  });
}

/**
 * Move sidecar ranges from take (source) time to played time: a trimmed
 * head shifts everything earlier, and each cut closes up the timeline. A
 * range endpoint inside a cut snaps to the cut, so a block whose narration
 * was cut entirely collapses to zero length where the cut happened.
 */
function mapRangesToPlayed(
  ranges: Map<string, BlockRangeSec>,
  map: MediaTimeMap,
): Map<string, BlockRangeSec> {
  const mapped = new Map<string, BlockRangeSec>();
  for (const [blockId, range] of ranges) {
    mapped.set(blockId, {
      startSec: map.snapSourceToPlayed(range.startSec),
      endSec: map.snapSourceToPlayed(range.endSec),
    });
  }
  return mapped;
}

/**
 * Captions rebuilt from the take's word bookmarks, on the doc timeline.
 *
 * `markdownToDoc` estimates captions from reading time, so once the blocks
 * follow the voice those estimates drift. A sidecar with word timings knows
 * exactly when each word is spoken: bookmarks move from take time to played
 * time (a word trimmed away, inside a cut, or past the end of the take is
 * dropped — nobody hears it) and
 * are offset by the clip's start, so captions follow the recorded voice the
 * same way the narration audio does. Null when the sidecar has no word
 * timings (v1, presenter-advance) — the caller then leaves captions alone.
 */
function narrationCaptions(
  doc: Doc,
  clip: MediaClip,
  timing: NarrationTimingJsonV3,
  timeMap: MediaTimeMap | null,
  playedDuration: number,
): CaptionTrack | null {
  if (timing.bookmarks.length === 0 || !(playedDuration > 0)) return null;
  const bookmarks: AudioBookmark[] = [];
  for (const bookmark of timing.bookmarks) {
    if (!timeMap) {
      // A word stamped past the end of the take is never heard.
      if (bookmark.time <= playedDuration) bookmarks.push(bookmark);
    } else if (timeMap.sourceToPlayed(bookmark.time) !== null) {
      bookmarks.push({ ...bookmark, time: timeMap.snapSourceToPlayed(bookmark.time) });
    }
  }
  if (bookmarks.length === 0) return null;
  // Hand-edited sidecars are not guaranteed monotonic; phrasing assumes order.
  bookmarks.sort((a, b) => a.time - b.time);
  const track = buildCaptionTrack(
    [
      {
        segment: {
          src: clip.src,
          name: 'narration',
          startTime: clip.startAt,
          duration: playedDuration,
        },
        timing: { sourceText: timing.sourceText, bookmarks, duration: playedDuration },
      },
    ],
    doc.captions?.generatedAt ? { generatedAt: doc.captions.generatedAt } : {},
  );
  return track.phrases.length > 0 ? track : null;
}

/**
 * How long each section without words in the take is shown: its own length,
 * shortened (unless the author pinned it) when the sections added before a
 * narrated one ask for more than half of that one's time. Sections after the
 * last narrated one follow the voice and need no room in it.
 */
function addedSectionLengths(
  flat: Block[],
  ranges: Map<string, BlockRangeSec>,
  clipStart: number,
): Map<string, number> {
  const lengths = new Map(
    flat.filter(({ id }) => !ranges.has(id)).map(({ id, duration }) => [id, duration]),
  );
  let from = -clipStart;
  let added: Block[] = [];
  for (const block of flat) {
    const range = ranges.get(block.id);
    if (!range) {
      added.push(block);
      continue;
    }
    const asked = added.reduce((sum, { duration }) => sum + duration, 0);
    const room = Math.max(range.startSec - from, (range.endSec - from) / 2);
    if (room > 0 && asked > room) {
      for (const { id, duration } of added.filter((b) => getPinnedBlockMeta(b).duration == null)) {
        lengths.set(id, duration * (room / asked));
      }
    }
    from = range.endSec;
    added = [];
  }
  return lengths;
}

/**
 * Recursively clone blocks, re-timing matched blocks from their narration
 * ranges. `container` is the block that draws these ones, if any: they are on
 * screen with it.
 */
function retimeBlocks(blocks: Block[], ctx: RetimeContext, container?: Block): Block[] {
  return blocks.map((block) => {
    const range = ctx.ranges.get(block.id);
    const pinned = getPinnedBlockMeta(block);
    const next: Block = { ...block };

    if (container && !isAccessoryBlock(block)) {
      next.startTime = container.startTime;
      next.duration = container.duration;
    } else if (range) {
      const anchor = ctx.clipStart + range.startSec + ctx.shift;
      const anchorEnd = ctx.clipStart + range.endSec + ctx.shift;
      const narrStart = Math.max(anchor, ctx.addedEnd ?? anchor);
      const narrDuration =
        anchorEnd > narrStart ? anchorEnd - narrStart : Math.max(0, range.endSec - range.startSec);
      ctx.addedEnd = null;
      next.startTime = pinned.startTime ?? narrStart;
      next.duration = pinned.duration ?? narrDuration;
      const end = next.startTime + next.duration;
      // Contiguity: later anchors follow this block's actual end. For an
      // unpinned block `end` lands exactly on its shifted range boundary, so
      // this is a no-op until a pin disagrees with the take — from then on
      // the strip ripples instead of opening a gap or an overlap.
      ctx.shift = end - (ctx.clipStart + range.endSec);
      const durationConflict =
        pinned.duration != null &&
        Math.abs(pinned.duration - narrDuration) > PIN_CONFLICT_TOLERANCE_SEC;
      const startConflict =
        pinned.startTime != null &&
        Math.abs(pinned.startTime - narrStart) > PIN_CONFLICT_TOLERANCE_SEC;
      if (durationConflict || startConflict) {
        ctx.diagnostics.push({
          severity: 'info',
          code: 'narration-pin-conflict',
          message:
            `Block timing is pinned (duration=/startTime=) but the recorded narration says ` +
            `~${narrDuration.toFixed(1)}s starting at ~${narrStart.toFixed(1)}s. The pin wins and ` +
            `later blocks follow it, while the recorded voice keeps its own schedule — playback ` +
            `drifts from the take past this block. Remove the pin to follow the narration.`,
          blockId: block.id,
        });
      }
      ctx.cursor = Math.max(ctx.cursor, end);
    } else {
      // No narration range (block added after the take, or unmatched):
      // place it at the running cursor so the timeline stays monotonic.
      next.startTime = ctx.cursor;
      next.duration = ctx.added.get(block.id) ?? next.duration;
      ctx.cursor += next.duration;
      if (next.duration > 0) ctx.addedEnd = ctx.cursor;
    }

    if (block.children && block.children.length > 0) {
      const drawnBy = container ?? (isContainerTemplate(block.template) ? next : undefined);
      next.children = retimeBlocks(block.children, ctx, drawnBy);
    }
    return next;
  });
}

/**
 * Find the doc's document-anchored narration clip, load its timing
 * sidecar, and re-time the blocks from its ranges. Pure with respect to
 * the input doc — returns a new Doc (or the original when nothing
 * applies).
 */
export async function applyNarrationTiming(
  doc: Doc,
  container: ContentContainer,
): Promise<NarrationResolution> {
  const clips: MediaClip[] = (doc.documentMedia ?? []).filter((c) => c.anchor === 'document');
  const unreadable: DocDiagnostic[] = [];
  for (const clip of clips) {
    if (!clip.src) continue;
    const sidecarPath = `${clip.src}.timing.json`;
    const sidecarData = await container.readFile(sidecarPath);
    if (!sidecarData) continue;
    const timing = parseNarrationTimingJson(sidecarData);
    if (!timing) {
      const message = `Narration timing "${sidecarPath}" cannot be read, so the slides keep their estimated times and may drift from the voice. Time the recording again to repair it.`;
      if (!doc.diagnostics?.some((known) => known.message === message)) {
        unreadable.push({ severity: 'warning', code: 'narration-timing-unreadable', message });
      }
      continue;
    }

    const flat = flattenRenderableBlocks(doc.blocks);
    const takeRanges =
      timing.blocks.length > 0 ? matchSidecarBlocks(flat, timing) : proportionalRanges(doc, timing);
    if (!takeRanges || takeRanges.size === 0) continue;
    const timeMap = narrationTimeMap(clip, timing.duration);
    const ranges = timeMap ? mapRangesToPlayed(takeRanges, timeMap) : takeRanges;
    const playedDuration = timeMap ? timeMap.playedDuration : timing.duration;

    const ctx: RetimeContext = {
      clipStart: clip.startAt,
      ranges,
      diagnostics: [],
      cursor: 0,
      added: addedSectionLengths(flat, ranges, clip.startAt),
      addedEnd: null,
      shift: 0,
    };
    const blocks = retimeBlocks(doc.blocks, ctx);
    const duration = Math.max(clip.startAt + playedDuration, ctx.cursor);
    const captions = narrationCaptions(doc, clip, timing, timeMap, playedDuration);
    // Text edited since the take (a title added, a typo fixed) keeps the take
    // when nearly every word still lines up: offsets move onto the current
    // script and edited words lose theirs. Otherwise the take keeps its own
    // text, and a presentation reports that the narration no longer matches.
    const currentText = buildNarrationScript(doc).sourceText;
    const reanchor = reanchorNarrationText(timing.sourceText, currentText);
    const mapOffset = reanchor ?? ((offset: number) => offset);
    const retimed: Doc = {
      ...doc,
      blocks,
      duration,
      presentationNarration: {
        sourceText: reanchor ? currentText : timing.sourceText,
        src: clip.src,
        startTime: clip.startAt,
        duration: playedDuration,
        builds: timing.builds?.flatMap((event) => {
          const time = timeMap ? timeMap.snapSourceToPlayed(event.time) : event.time;
          return time >= 0 && time <= playedDuration
            ? [{ ...event, time: clip.startAt + time }]
            : [];
        }),
        // A slide shown inside a trimmed span appears where playback resumes.
        slides: timing.slides?.flatMap((mark) => {
          const time = timeMap ? timeMap.snapSourceToPlayed(mark.time) : mark.time;
          const charOffset = mapOffset(mark.charOffset);
          return charOffset !== undefined && time >= 0 && time <= playedDuration
            ? [{ charOffset, time: clip.startAt + time }]
            : [];
        }),
        bookmarks: timing.bookmarks.flatMap((bookmark) => {
          const time = timeMap ? timeMap.sourceToPlayed(bookmark.time) : bookmark.time;
          const charOffset = mapOffset(bookmark.charOffset);
          return charOffset !== undefined && time !== null && time >= 0 && time <= playedDuration
            ? [{ ...bookmark, charOffset, time: clip.startAt + time }]
            : [];
        }),
      },
      ...(captions ? { captions } : {}),
      ...(ctx.diagnostics.length > 0
        ? { diagnostics: [...(doc.diagnostics ?? []), ...ctx.diagnostics] }
        : {}),
    };
    return { doc: retimed, applied: true, clipSrc: clip.src };
  }
  return {
    doc: unreadable.length
      ? { ...doc, diagnostics: [...(doc.diagnostics ?? []), ...unreadable] }
      : doc,
    applied: false,
  };
}
