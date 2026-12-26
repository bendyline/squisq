/**
 * Timing Allocator
 *
 * Distributes timing (startTime, duration) across transformed blocks. A block
 * tied to a moment of the source keeps it and the others fill the gaps; with no
 * such block, all are fitted to the overall duration.
 */

import type { Block } from '../schemas/Doc.js';
import type { TemplateBlock } from '../schemas/BlockTemplates.js';
import { isTemplateBlock } from '../schemas/BlockTemplates.js';

/** Minimum block duration in seconds. */
const MIN_BLOCK_DURATION = 3;
/** Maximum block duration in seconds. */
const MAX_BLOCK_DURATION = 20;
/** Default duration when no timing info is available. */
const DEFAULT_BLOCK_DURATION = 6;

/**
 * Allocate startTime and duration across a mixed array of blocks and
 * template blocks. Template blocks get timing assigned; existing blocks
 * retain their original timing when possible.
 *
 * @param blocks - The output from templateSelector (mixed Block | TemplateBlock).
 * @param totalDuration - The Doc's total duration (from audio or estimation).
 * @returns A new array of Blocks with consistent timing. Template blocks
 *          are returned as Blocks (with startTime/duration set, layers empty).
 */
export function allocateTiming(
  blocks: Array<Block | TemplateBlock>,
  totalDuration: number,
): Block[] {
  return allocateSlideTiming(blocks, totalDuration, false);
}

/**
 * {@link allocateTiming} for a doc whose timing is known to be a recorded voice
 * (`narrated`) or an estimate, which may be rescaled when nothing was promoted.
 * With `endsOnTime` playback stops at `totalDuration`, so the last slide does
 * too, and a closing one takes the last seconds instead of following them.
 */
export function allocateSlideTiming(
  blocks: Array<Block | TemplateBlock>,
  totalDuration: number,
  narrated: boolean,
  endsOnTime = false,
): Block[] {
  if (blocks.length === 0) return [];

  // Template blocks carrying a numeric `sourceStartTime` are ANCHORED to
  // the doc timeline — when the source doc is narration-timed
  // (`applyNarrationTiming`), those anchors are where the words are
  // actually spoken, and rescaling would tear the slides away from the
  // voice. So are the document's own blocks. Anchored blocks keep their
  // positions; floating blocks (intro/outro bookends, section headers,
  // interleaved images) fill the gaps between anchors. With no anchors at
  // all, durations rescale to fit.
  const hasAnchors = blocks.some((b) =>
    narrated ? anchorOf(b) !== null : isTemplateBlock(b) && typeof b.sourceStartTime === 'number',
  );
  return hasAnchors
    ? allocateAnchored(blocks, totalDuration, narrated, endsOnTime)
    : allocateRescaled(blocks, totalDuration);
}

/**
 * Where a block sits on the source's timeline: a promoted slide by the words it
 * shows, a block of the document by its own start. Null for one the transform
 * added (a bookend, a header, a picture), which has no start yet.
 */
function anchorOf(block: Block | TemplateBlock): number | null {
  if (isTemplateBlock(block) && typeof block.sourceStartTime === 'number') {
    return block.sourceStartTime;
  }
  return 'startTime' in block && typeof block.startTime === 'number' ? block.startTime : null;
}

/** Scale every duration to fill the total, clamped to 3–20 s. */
function allocateRescaled(blocks: Array<Block | TemplateBlock>, totalDuration: number): Block[] {
  const effectiveDuration = totalDuration > 0 ? totalDuration : estimateDefaultDuration(blocks);

  // First pass: assign raw durations
  const durations = blocks.map((block) => {
    if (!isTemplateBlock(block) && block.duration > 0) {
      // Existing block with known duration — keep it
      return block.duration;
    }
    if (isTemplateBlock(block) && block.duration > 0) {
      return block.duration;
    }
    return DEFAULT_BLOCK_DURATION;
  });

  // Scale durations to fit the total
  const rawTotal = durations.reduce((sum, d) => sum + d, 0);
  if (rawTotal > 0 && effectiveDuration > 0) {
    fitDurations(durations, effectiveDuration);
  }

  // Second pass: assign startTimes and build output Blocks
  let currentTime = 0;
  const result: Block[] = [];
  for (let i = 0; i < blocks.length; i++) {
    result.push(toOutputBlock(blocks[i], currentTime, durations[i]));
    currentTime += durations[i];
  }
  return result;
}

/** Minimum duration for a floating block squeezed between anchors. */
const MIN_FLOATING_DURATION = 1;

/** A slide up for this long can be read, and gives way to a voice that has moved on. */
const READABLE_SECONDS = 5;

/**
 * Anchor-aware allocation: anchored entries (template blocks with a
 * numeric `sourceStartTime`, and untransformed source Blocks with their
 * own real timing) are PLACED at their timeline positions; runs of
 * floating blocks (bookends, headers, images) distribute across the gap
 * before the next anchor. Durations then derive from consecutive starts
 * so the timeline starts at 0 and stays CONTIGUOUS — a slide summarizing unpromoted
 * source content simply holds until the next slide begins, which is
 * what keeps every narration second covered by some block. A voice does not
 * wait: when `narrated`, a slide that starts late ends on time, so the ones
 * after it are not late as well.
 */
function allocateAnchored(
  blocks: Array<Block | TemplateBlock>,
  totalDuration: number,
  narrated: boolean,
  endsOnTime: boolean,
): Block[] {
  interface Entry {
    block: Block | TemplateBlock;
    anchorStart: number | null;
    rawDuration: number;
  }
  const entries: Entry[] = blocks.map((block) => ({
    block,
    anchorStart: anchorOf(block),
    rawDuration: block.duration > 0 ? block.duration : DEFAULT_BLOCK_DURATION,
  }));

  // Pass 1: starts. Anchors pin their positions (the cursor then jumps
  // past the anchor's authored span, so following floats land AFTER it).
  // Float runs place differently by position: LEADING floats (before any
  // anchor — intro bookends) fill the opening gap from t=0; MID floats
  // (section headers, images) end-align just before the next anchor —
  // a header belongs to the section it introduces; TRAILING floats
  // (outro) run sequentially after the last anchor's span.
  const starts = new Array<number>(entries.length);
  let cursor = 0;
  // From when the slide after the last anchored one may start.
  let free = 0;
  let seenAnchor = false;
  let i = 0;
  while (i < entries.length) {
    const entry = entries[i];
    if (entry.anchorStart !== null) {
      const start = Math.max(free, entry.anchorStart);
      starts[i] = start;
      const hint = isTemplateBlock(entry.block)
        ? (entry.block.sourceDuration ?? entry.rawDuration)
        : entry.rawDuration;
      cursor = start + Math.max(MIN_FLOATING_DURATION, hint);
      free = narrated ? Math.min(cursor, start + READABLE_SECONDS) : cursor;
      seenAnchor = true;
      i++;
      continue;
    }
    const runStart = i;
    while (i < entries.length && entries[i].anchorStart === null) i++;
    const run = entries.slice(runStart, i);
    const rawSum = run.reduce((sum, e) => sum + e.rawDuration, 0);
    const nextAnchorStart =
      i < entries.length ? Math.max(entries[i].anchorStart ?? free, free) : null;
    if (nextAnchorStart !== null) cursor = Math.min(cursor, nextAnchorStart);

    if (nextAnchorStart === null) {
      // Trailing floats: natural sizes after the last anchor's span.
      let acc = endsOnTime ? Math.min(cursor, totalDuration - rawSum) : cursor;
      for (let k = 0; k < run.length; k++) {
        starts[runStart + k] = acc;
        acc += run[k].rawDuration;
      }
      cursor = acc;
    } else if (!seenAnchor) {
      // Leading floats: fill [cursor, nextAnchorStart) proportionally.
      const gap = nextAnchorStart - cursor;
      let acc = cursor;
      for (let k = 0; k < run.length; k++) {
        starts[runStart + k] = acc;
        acc += rawSum > 0 ? (run[k].rawDuration / rawSum) * gap : gap / run.length;
      }
      cursor = free = nextAnchorStart;
    } else {
      // Mid floats: end-aligned at natural size, capped by the gap.
      const gap = Math.max(0, nextAnchorStart - cursor);
      const scale = rawSum > 0 ? Math.min(1, gap / rawSum) : 0;
      let acc = Math.max(cursor, nextAnchorStart - rawSum * scale);
      for (let k = 0; k < run.length; k++) {
        starts[runStart + k] = acc;
        acc += run[k].rawDuration * scale;
      }
      cursor = free = nextAnchorStart;
    }
  }

  // Pass 2: strictly increasing starts, then contiguous durations. The first
  // slide opens the timeline, so the slides after it stay with the voice when
  // a preview lays them end to end.
  starts[0] = 0;
  for (let k = 0; k < starts.length; k++) {
    const floor = k > 0 ? starts[k - 1] + MIN_FLOATING_DURATION : 0;
    if (starts[k] < floor) starts[k] = floor;
  }
  if (endsOnTime) {
    // Slides crowded at the end move up, so each is seen before playback stops.
    const least = Math.min(MIN_FLOATING_DURATION, totalDuration / starts.length);
    for (let k = 0; k < starts.length; k++) {
      starts[k] = Math.min(starts[k], totalDuration - (starts.length - k) * least);
    }
  }
  const result: Block[] = [];
  for (let k = 0; k < entries.length; k++) {
    const entry = entries[k];
    let duration: number;
    if (k + 1 < entries.length || endsOnTime) {
      duration = (starts[k + 1] ?? totalDuration) - starts[k];
    } else {
      const authored = isTemplateBlock(entry.block)
        ? (entry.block.sourceDuration ?? entry.rawDuration)
        : entry.rawDuration;
      // The final block covers through the end of the doc/narration when
      // the caller knows it runs longer.
      duration = Math.max(MIN_FLOATING_DURATION, authored, totalDuration - starts[k]);
    }
    result.push(toOutputBlock(entry.block, starts[k], duration));
  }
  return result;
}

/**
 * Convert an entry to an output Block shell. Template blocks preserve all
 * template-specific fields (stat, quote, description, …) so they survive
 * through to the player's template expansion step.
 */
function toOutputBlock(block: Block | TemplateBlock, startTime: number, duration: number): Block {
  if (isTemplateBlock(block)) {
    return {
      ...block,
      startTime,
      duration,
      title: getTemplateTitle(block),
    } as unknown as Block;
  }
  return { ...block, startTime, duration };
}

/** Clamp a duration to the min/max range. */
function clampDuration(d: number): number {
  return Math.max(MIN_BLOCK_DURATION, Math.min(MAX_BLOCK_DURATION, d));
}

/** Bisection passes used to solve for the scale factor. */
const SCALE_SEARCH_ITERATIONS = 60;

/** The timeline length produced by scaling every raw duration by `scale`. */
function totalAtScale(durations: readonly number[], scale: number): number {
  let sum = 0;
  for (const d of durations) sum += clampDuration(d * scale);
  return sum;
}

/**
 * Scale `durations` in place so the timeline sums to `target` while every
 * block stays within the 3–20 s clamp.
 *
 * Scaling once and clamping afterwards silently discards the budget of
 * every block the clamp moved, so the timeline drifts away from the audio
 * even when a valid allocation exists — durations [1, 1, 100] into 60 s
 * lands on 26 s although [20, 20, 20] fits exactly. Because `clampDuration`
 * is monotone non-decreasing in `scale`, so is the summed timeline, which
 * makes the correct scale findable by bisection.
 *
 * The reachable range is [n × MIN, n × MAX]. A target outside it is
 * over-constrained — 40 blocks can never fill only 60 s with a 3 s floor —
 * and the search then saturates every block at the nearest bound, the
 * closest the clamp permits.
 */
function fitDurations(durations: number[], target: number): void {
  const rawTotal = durations.reduce((sum, d) => sum + d, 0);
  if (rawTotal <= 0) return;

  // Fast path: a plain proportional scale that clamps nothing already hits
  // the target exactly, so no search is needed.
  const plain = target / rawTotal;
  const clampsNothing = durations.every((d) => {
    const scaled = d * plain;
    return scaled >= MIN_BLOCK_DURATION && scaled <= MAX_BLOCK_DURATION;
  });
  if (clampsNothing) {
    for (let i = 0; i < durations.length; i++) durations[i] *= plain;
    return;
  }

  // Bracket the solution, doubling until the timeline reaches the target
  // (or the clamp saturates and it never can).
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < SCALE_SEARCH_ITERATIONS && totalAtScale(durations, hi) < target; i++) {
    hi *= 2;
  }
  for (let i = 0; i < SCALE_SEARCH_ITERATIONS; i++) {
    const mid = (lo + hi) / 2;
    if (totalAtScale(durations, mid) < target) lo = mid;
    else hi = mid;
  }
  const scale = (lo + hi) / 2;

  // With the clamped set pinned down, the blocks still free to move solve
  // exactly — this turns the bisection's approximation into the precise
  // scale. When every block is clamped (an over-constrained target) there
  // is nothing left to solve for, so the saturated scale stands.
  let clampedTotal = 0;
  let freeRaw = 0;
  for (const d of durations) {
    const scaled = d * scale;
    if (scaled < MIN_BLOCK_DURATION) clampedTotal += MIN_BLOCK_DURATION;
    else if (scaled > MAX_BLOCK_DURATION) clampedTotal += MAX_BLOCK_DURATION;
    else freeRaw += d;
  }
  const exact = freeRaw > 0 ? (target - clampedTotal) / freeRaw : scale;
  const finalScale = Number.isFinite(exact) && exact > 0 ? exact : scale;

  for (let i = 0; i < durations.length; i++) {
    durations[i] = clampDuration(durations[i] * finalScale);
  }
}

/** A total for a doc without one: known durations, plus the default for every other block. */
function estimateDefaultDuration(blocks: Array<Block | TemplateBlock>): number {
  let totalSeconds = 0;
  for (const block of blocks) {
    if (!isTemplateBlock(block) && block.duration > 0) {
      totalSeconds += block.duration;
    } else {
      totalSeconds += DEFAULT_BLOCK_DURATION;
    }
  }
  return Math.max(totalSeconds, blocks.length * MIN_BLOCK_DURATION);
}

/** Extract a display title from a template block if available. */
function getTemplateTitle(block: TemplateBlock): string | undefined {
  if ('title' in block && typeof block.title === 'string') {
    return block.title;
  }
  if ('stat' in block && typeof block.stat === 'string') {
    return block.stat;
  }
  if ('fact' in block && typeof block.fact === 'string') {
    return block.fact;
  }
  if ('quote' in block && typeof block.quote === 'string') {
    return block.quote.slice(0, 60);
  }
  return undefined;
}
