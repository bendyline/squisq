/**
 * Audio Mapping
 *
 * Associates narration audio files with document blocks.
 * Supports two modes:
 *
 * 1. **Explicit annotation**: Blocks with `{[audio=filename.mp3]}` in their
 *    heading annotation are directly mapped to that audio file.
 *
 * 2. **Auto-matching**: When no annotations exist but the container has audio,
 *    matches files to blocks by comparing the `.timing.json` `sourceText`
 *    against block text content (word overlap). A file without that sidecar,
 *    or without a close match, is compared by filename (slugified title).
 *
 * The recordings become `audio.segments`, the clock the slides play to. A
 * section without a recording has no place on that clock except inside the
 * recording before it, so when one does not fit there, each recording is a
 * timed clip of its own section instead and the others keep their reading time.
 */

import type {
  AudioSegment,
  AudioTimingData,
  Block,
  CaptionTrack,
  Doc,
  DocDiagnostic,
} from '../schemas/Doc.js';
import { resolveMediaSchedule } from '../schemas/Media.js';
import type { ContentContainer } from '../storage/ContentContainer.js';
import { estimateNarrationDuration } from '../timing/narrationTiming.js';
import { mediaKindForUrl } from '../markdown/mediaReference.js';
import { extractPlainText } from '../markdown/utils.js';
import { applyNarrationTiming } from './applyNarrationTiming.js';
import { flattenContentBlocks, isAccessoryBlock, realChildren } from './accessoryBlocks.js';
import {
  flattenBlocks,
  flattenRenderableBlocks,
  getBlockBodyText,
  withBlockDurations,
} from './markdownToDoc.js';
import { narrationOfSections, sectionsByRecording, timeByRecordings } from './recordingClock.js';

// ── Helpers ──────────────────────────────────────────────────────────

/**
 * Parse a timing.json file from raw data.
 */
function parseTimingJson(data: ArrayBuffer): AudioTimingData | null {
  try {
    const text = new TextDecoder().decode(data);
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.sourceText === 'string' && typeof parsed.duration === 'number') {
      return {
        sourceText: parsed.sourceText,
        bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
        duration: parsed.duration,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Normalize text for comparison: lowercase, strip punctuation, split into word set.
 */
function normalizeToWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
  return new Set(words);
}

/**
 * Calculate Jaccard similarity between two texts (word overlap).
 * Returns 0–1 where 1 = identical word sets.
 */
export function scoreTextSimilarity(a: string, b: string): number {
  const wordsA = normalizeToWords(a);
  const wordsB = normalizeToWords(b);
  if (wordsA.size === 0 || wordsB.size === 0) return 0;

  let intersection = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersection++;
  }

  const union = new Set([...wordsA, ...wordsB]).size;
  return union > 0 ? intersection / union : 0;
}

/**
 * Slugify a title for filename comparison.
 * "The Behring Gambit" → "the-behring-gambit"
 */
function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Extract plain text from a block's contents and title.
 */
function blockToPlainText(block: Block): string {
  const parts: string[] = [];
  if (block.title) parts.push(block.title);
  if (block.contents) {
    for (const node of block.contents) {
      parts.push(extractPlainText(node));
    }
  }
  return parts.join('\n');
}

/**
 * Flatten a block tree into a linear array of leaf blocks
 * (blocks that represent actual content sections).
 */
function flattenForAudio(blocks: Block[]): Block[] {
  const result: Block[] = [];
  for (const block of blocks) {
    // Accessory blocks are never narrated, and a section whose only children
    // are accessory blocks is still a leaf.
    if (isAccessoryBlock(block)) continue;
    const children = realChildren(block);
    if (children.length > 0) {
      result.push(...flattenForAudio(children));
    } else {
      result.push(block);
    }
  }
  return result;
}

/** A narration audio file found in the container (see `discoverNarrationAudio`). */
interface NarrationAudioInfo {
  /** Path in the container (e.g., "audio/narration-2026.webm"). */
  path: string;
  /** Filename without path (e.g., "narration-2026.webm"). */
  filename: string;
  /** Parsed timing data (if .timing.json exists). */
  timing: AudioTimingData | null;
}

function stripExtension(filename: string): string {
  return filename.replace(/\.[^.]+$/, '');
}

/** Whether an `{[audio=…]}` value names a file: by its name, its path or the end of one. */
function namesFile(audioRef: string, path: string): boolean {
  return path === audioRef || path.endsWith(`/${audioRef}`);
}

/** The blocks whose heading names a recording, with the name each gives. */
function audioAnnotations(blocks: Block[]): Array<{ block: Block; audioRef: string }> {
  return flattenContentBlocks(blocks).flatMap((block) => {
    const audioRef = block.templateOverrides?.audio;
    return audioRef ? [{ block, audioRef }] : [];
  });
}

// ── Core Functions ───────────────────────────────────────────────────

/**
 * Parse a consolidated timing.json (version 2) which contains all section
 * timing data in a single file.
 */
function parseConsolidatedTiming(data: ArrayBuffer): Record<string, AudioTimingData> | null {
  try {
    const text = new TextDecoder().decode(data);
    const parsed = JSON.parse(text);
    if (parsed && parsed.version === 2 && parsed.sections) {
      return parsed.sections as Record<string, AudioTimingData>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Discover all narration audio files in a container and load their
 * timing data. Covers what `mediaKindForUrl` calls audio (`.webm`/`.mp4`
 * only under `audio/`, the destination the browser recorder writes to) and
 * any file in `named`, the `{[audio=…]}` values of the document.
 *
 * Checks for a consolidated timing.json first, then falls back to
 * per-file `.timing.json` sidecars.
 */
async function discoverNarrationAudio(
  container: ContentContainer,
  named: readonly string[],
): Promise<NarrationAudioInfo[]> {
  const files = await container.listFiles();
  const audioFiles = files.filter(
    // A file name may hold a `#` or `?`, which would end the path of a URL.
    (f) =>
      mediaKindForUrl(f.path.replace(/[?#]/g, '_')) === 'audio' ||
      named.some((ref) => namesFile(ref, f.path)),
  );
  const results: NarrationAudioInfo[] = [];

  let consolidatedSections: Record<string, AudioTimingData> | null = null;
  const consolidatedData = await container.readFile('timing.json');
  if (consolidatedData) {
    consolidatedSections = parseConsolidatedTiming(consolidatedData);
  }

  for (const file of audioFiles) {
    const filename = file.path.split('/').pop() ?? file.path;
    let timing: AudioTimingData | null = null;

    // Try consolidated timing first: match section name from filename.
    // Several sections can suffix-match the same file — `take-re-intro`
    // ends with both `-intro` and `-re-intro` — and taking the first hit
    // would let `Object.entries` order decide which timing data (and so
    // which duration and segment start) a recording gets. The longest
    // match is the most specific one, so it wins regardless of key order.
    if (consolidatedSections) {
      const audioBase = stripExtension(filename);
      let matchedName = '';
      for (const [sectionName, sectionTiming] of Object.entries(consolidatedSections)) {
        if (audioBase.endsWith(`-${sectionName}`) && sectionName.length > matchedName.length) {
          matchedName = sectionName;
          timing = sectionTiming;
        }
      }
    }

    // Fall back to per-file .timing.json
    if (!timing) {
      const timingPath = `${file.path}.timing.json`;
      const timingData = await container.readFile(timingPath);
      if (timingData) {
        timing = parseTimingJson(timingData);
      }
    }

    results.push({ path: file.path, filename, timing });
  }

  return results;
}

/** A block and the recording that narrates it. */
interface NarrationMatch {
  block: Block;
  audio: NarrationAudioInfo;
}

/** Minimum similarity score to consider a content match. */
const MIN_CONTENT_SIMILARITY = 0.35;

/** Score of a block whose slugified title is part of the filename. */
const FILENAME_MATCH_SCORE = 0.6;

/**
 * Auto-match narration files to blocks by content similarity.
 * Uses timing.json sourceText when available, falls back to filename matching.
 */
function autoMatchBlocks(blocks: Block[], audioFiles: NarrationAudioInfo[]): NarrationMatch[] {
  const flat = flattenForAudio(blocks);
  if (flat.length === 0 || audioFiles.length === 0) return [];

  const scoredPairs: Array<{
    block: Block;
    blockIndex: number;
    audio: NarrationAudioInfo;
    audioIndex: number;
    score: number;
  }> = [];

  for (let audioIndex = 0; audioIndex < audioFiles.length; audioIndex++) {
    const audio = audioFiles[audioIndex];

    for (let bi = 0; bi < flat.length; bi++) {
      const block = flat[bi];
      const blockText = blockToPlainText(block);
      if (!blockText.trim()) continue;

      let score = 0;

      if (audio.timing?.sourceText) {
        score = scoreTextSimilarity(audio.timing.sourceText, blockText);
      }

      if (score < MIN_CONTENT_SIMILARITY && block.title) {
        const titleSlug = slugify(block.title);
        const fileSlug = slugify(stripExtension(audio.filename));
        if (fileSlug.includes(titleSlug) && titleSlug.length >= 3) {
          score = Math.max(score, FILENAME_MATCH_SCORE);
        }
      }

      if (score >= MIN_CONTENT_SIMILARITY) {
        scoredPairs.push({ block, blockIndex: bi, audio, audioIndex, score });
      }
    }
  }

  // Greedy assignment: highest score first, each audio file and block at most once.
  scoredPairs.sort((a, b) => b.score - a.score);
  const usedBlocks = new Set<number>();
  const usedAudio = new Set<number>();
  const matches: NarrationMatch[] = [];

  for (const pair of scoredPairs) {
    if (usedBlocks.has(pair.blockIndex) || usedAudio.has(pair.audioIndex)) continue;
    usedBlocks.add(pair.blockIndex);
    usedAudio.add(pair.audioIndex);
    matches.push({ block: pair.block, audio: pair.audio });
  }

  return matches;
}

/** Length given to a recording when its timing sidecar does not say, in seconds. */
const UNKNOWN_RECORDING_SECONDS = 30;

/** The length its timing sidecar gives a recording. 0 is one that was never measured. */
function measuredSeconds({ timing }: NarrationMatch['audio']): number | undefined {
  return timing && timing.duration > 0 && Number.isFinite(timing.duration)
    ? timing.duration
    : undefined;
}

/** A very fast voice, in words per second (240 a minute). */
const FASTEST_VOICE = 4;

/** A recording and the sections up to the next one. */
interface Reading {
  match: NarrationMatch;
  /** Its section, then the sub-sections it is long enough to have read. */
  own: Block[];
  /** The ones it may have read too. */
  others: Block[];
}

/** What each recording reads. `matches` are in document order. */
function readingsOf(
  blocks: Block[],
  matches: NarrationMatch[],
): { before: Block[]; readings: Reading[] } {
  const readings = matches.map((match): Reading => ({ match, own: [], others: [] }));
  const before: Block[] = [];
  let current: Reading | undefined;
  let inside = new Set<Block>();
  for (const section of flattenRenderableBlocks(blocks)) {
    const reading = readings.find(({ match }) => match.block === section);
    if (reading) {
      current = reading;
      inside = new Set([section, ...flattenBlocks(section.children ?? [])]);
    }
    if (current) (inside.has(section) ? current.own : current.others).push(section);
    else before.push(section);
  }
  for (const { match, own, others } of readings) {
    const fastest = own.reduce(
      (sum, block) => sum + estimateNarrationDuration(getBlockBodyText(block), FASTEST_VOICE),
      0,
    );
    if (fastest > (measuredSeconds(match.audio) ?? Infinity)) others.unshift(...own.splice(1));
  }
  return { before, readings };
}

const readingTime = (blocks: Block[]) => blocks.reduce((sum, { duration }) => sum + duration, 0);

/**
 * Whether the recordings can be the clock every section plays to: each section
 * without one is part of a recorded section, or follows a recording long enough
 * to have read it aloud too. A heading that holds the first recorded section is
 * announced within it. A recording of unknown length stays the clock, which
 * plays it to its end, whatever its real length.
 */
function recordingsCoverEverySection({ before, readings }: ReturnType<typeof readingsOf>): boolean {
  if (readings.some(({ match }) => measuredSeconds(match.audio) === undefined)) return true;
  const first = readings[0].match.block;
  if (!before.every((block) => flattenBlocks(block.children ?? []).includes(first))) return false;
  return readings.every(({ match, own, others }, index) => {
    const shared = index === 0 ? [...before, ...others] : others;
    if (own.length === 0 || shared.length === 0) return true;
    return readingTime([...own, ...shared]) <= measuredSeconds(match.audio)!;
  });
}

/**
 * Each recording as a timed clip of its own section, which lasts as long as it
 * does. Sub-sections it reads share that length.
 */
function playRecordingsAsClips(doc: Doc, readings: Reading[]): Doc {
  const lengths = new Map<Block, number>();
  const recordings = new Map<string, { src: string; duration: number; playsOn: boolean }>();
  for (const { match, own } of readings) {
    const duration = measuredSeconds(match.audio) ?? UNKNOWN_RECORDING_SECONDS;
    const reading = readingTime(own);
    for (const section of own) {
      const share = reading > 0 ? section.duration / reading : 1 / own.length;
      lengths.set(section, share * duration);
    }
    recordings.set(match.block.id, {
      src: match.audio.path,
      duration,
      playsOn: own.length > 1,
    });
  }
  const addClips = (blocks: Block[]): Block[] =>
    blocks.map((block) => {
      const recording = recordings.get(block.id);
      return {
        ...block,
        ...(recording
          ? {
              media: [
                ...(block.media ?? []),
                {
                  id: `${block.id}-narration`,
                  src: recording.src,
                  kind: 'audio' as const,
                  startAt: 0,
                  clipEnd: recording.duration,
                  anchor: 'block' as const,
                  ...(recording.playsOn ? { spillover: true } : {}),
                },
              ],
            }
          : {}),
        ...(block.children ? { children: addClips(block.children) } : {}),
      };
    });
  const timed = withBlockDurations(doc, lengths);
  return {
    ...timed,
    blocks: addClips(timed.blocks),
    // The section starts are the clock a transform style keeps its slides to.
    presentationNarration: narrationOfSections(timed),
  };
}

/** Captions written at reading speed, with each section's spread over its own recording. */
function captionsOnRecordings(
  captions: CaptionTrack,
  blocks: Block[],
  segments: AudioSegment[],
): CaptionTrack {
  // What each recording covers at reading speed.
  const covered = sectionsByRecording(blocks, segments).map((sections) => ({
    from: Math.min(...sections.map(({ startTime }) => startTime)),
    to: Math.max(...sections.map(({ startTime, duration }) => startTime + duration)),
  }));
  const phrases = captions.phrases.map((phrase) => {
    const audioSegment = covered.findIndex(
      ({ from, to }) => phrase.startTime >= from && phrase.startTime < to,
    );
    if (audioSegment < 0) return phrase;
    const { from, to } = covered[audioSegment];
    const segment = segments[audioSegment];
    const place = (time: number) =>
      segment.startTime + ((Math.min(time, to) - from) / (to - from)) * segment.duration;
    const move = <T extends { startTime: number; endTime: number }>(span: T): T => ({
      ...span,
      startTime: place(span.startTime),
      endTime: place(span.endTime),
    });
    const words = phrase.words ? { words: phrase.words.map(move) } : {};
    return { ...move(phrase), ...words, audioSegment };
  });
  return { ...captions, phrases };
}

/** The doc with a warning for each `{[audio=…]}` that names no file of the container. */
function reportMissingRecordings(
  doc: Doc,
  annotations: ReturnType<typeof audioAnnotations>,
  audioFiles: readonly NarrationAudioInfo[],
): Doc {
  const missing = annotations
    .filter(({ audioRef }) => !audioFiles.some((file) => namesFile(audioRef, file.path)))
    .map(({ block, audioRef }): DocDiagnostic => {
      const line = block.sourceHeading?.position?.start.line;
      return {
        severity: 'warning',
        code: 'missing-asset',
        message: `Narration "${audioRef}" of block "${block.id}" was not found; the section plays without it`,
        blockId: block.id,
        ...(line != null ? { line } : {}),
      };
    })
    .filter(({ message }) => !doc.diagnostics?.some((known) => known.message === message));
  return missing.length ? { ...doc, diagnostics: [...(doc.diagnostics ?? []), ...missing] } : doc;
}

// ── Public API ───────────────────────────────────────────────────────

/**
 * Resolve audio mapping for a Doc using a ContentContainer.
 *
 * Uses the explicit `{[audio=filename.mp3]}` annotations, or, in a document
 * that has none, auto-matching by content similarity.
 *
 * Returns a new Doc with `audio.segments` populated and blocks assigned to the
 * correct `audioSegment` indices, each lasting as long as its part of the
 * recording; when some sections have no recording and no room in the one before
 * them, the recordings are clips on their own blocks (`block.media`) instead.
 *
 * @param doc - The source Doc (not mutated).
 * @param container - ContentContainer with narration and timing files.
 * @returns New Doc with audio segments resolved, or original doc if no matches.
 */
export async function resolveAudioMapping(doc: Doc, container: ContentContainer): Promise<Doc> {
  // Step 0: a document-anchored narration take (preamble `{[audio src=…
  // anchor=document]}` + v3 timing sidecar) re-times the block timeline
  // to the recorded voice. See applyNarrationTiming for precedence.
  const narration = await applyNarrationTiming(doc, container);
  doc = narration.doc;

  // Explicit host-authored mappings are authoritative. Re-discovering the
  // same files by fuzzy text similarity can reorder or duplicate segments.
  if (doc.audio?.segments?.length > 0) return doc;

  const annotations = audioAnnotations(doc.blocks);
  const audioFiles = await discoverNarrationAudio(
    container,
    annotations.map(({ audioRef }) => audioRef),
  );
  doc = reportMissingRecordings(doc, annotations, audioFiles);

  // Files already playing through the media schedule (documentMedia /
  // block clips) must not ALSO be auto-mapped into audio.segments —
  // that would play the narration twice.
  const scheduledSrcs = new Set(resolveMediaSchedule(doc).map((clip) => clip.src));
  const available = audioFiles.filter((f) => !scheduledSrcs.has(f.path));
  if (available.length === 0) return doc;

  let matches = annotations.flatMap(({ block, audioRef }): NarrationMatch[] => {
    const audio = available.find((file) => namesFile(audioRef, file.path));
    return audio ? [{ block, audio }] : [];
  });

  // Auto-match only a document that names no recording. When narration
  // timing was applied, content auto-matching is skipped — the take owns
  // the timeline, and fuzzy matches against other files would fight it.
  if (annotations.length === 0 && !narration.applied) {
    matches = autoMatchBlocks(doc.blocks, available);
  }

  if (matches.length === 0) return doc;

  // Build audio segments in document order
  const blockOrder = new Map(flattenContentBlocks(doc.blocks).map((b, i) => [b.id, i]));
  matches.sort((a, b) => (blockOrder.get(a.block.id) ?? 0) - (blockOrder.get(b.block.id) ?? 0));

  const reading = readingsOf(doc.blocks, matches);
  if (!narration.applied && !recordingsCoverEverySection(reading)) {
    return playRecordingsAsClips(doc, reading.readings);
  }

  const segments: AudioSegment[] = [];
  const blockToSegment = new Map<string, number>();
  let startTime = 0;

  for (let i = 0; i < matches.length; i++) {
    const { block, audio } = matches[i];
    const duration = measuredSeconds(audio) ?? UNKNOWN_RECORDING_SECONDS;

    segments.push({
      src: audio.path,
      name: block.title ?? block.id,
      duration,
      startTime,
    });

    blockToSegment.set(block.id, i);
    startTime += duration;
  }

  const recorded: Doc = {
    ...doc,
    blocks: assignSegmentIndices(doc.blocks, blockToSegment),
    audio: { segments },
  };
  // A narration take owns the block timeline and its captions; explicit
  // per-block segments only ever extend it.
  if (narration.applied) return { ...recorded, duration: Math.max(doc.duration, startTime) };
  return {
    ...timeByRecordings(recorded),
    duration: startTime,
    ...(doc.captions
      ? { captions: captionsOnRecordings(doc.captions, recorded.blocks, segments) }
      : {}),
  };
}

/**
 * Recursively clone blocks and assign audioSegment indices.
 * Blocks not in the map keep their original audioSegment.
 * Children of a matched block inherit the parent's segment.
 */
function assignSegmentIndices(
  blocks: Block[],
  blockToSegment: Map<string, number>,
  inheritedSegment?: number,
): Block[] {
  return blocks.map((block) => {
    const segment = blockToSegment.get(block.id) ?? inheritedSegment ?? block.audioSegment;
    const newBlock: Block = {
      ...block,
      audioSegment: segment,
    };

    if (block.children) {
      newBlock.children = assignSegmentIndices(block.children, blockToSegment, segment);
    }

    return newBlock;
  });
}
