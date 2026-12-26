/**
 * Recording clock: the times of a document's sections in the recordings that
 * play as its audio track (`doc.audio.segments`), one for the whole document or
 * one for each section. Conversion times sections at reading speed; the voice
 * takes as long as it takes, and the player and the video follow the voice.
 */

import type { AudioSegment, Block, Doc } from '../schemas/Doc.js';
import { buildNarrationScript } from '../narration/script.js';
import { flattenBlocks, flattenRenderableBlocks, withBlockDurations } from './markdownToDoc.js';

/** Sections this close to their recording, in seconds, are on its clock. */
const CLOCK_TOLERANCE = 0.5;

/** The doc's audio track, or nothing when it is only a playback timer or has no length yet. */
export function recordedSegments(doc: Doc): AudioSegment[] {
  const segments = doc.audio?.segments ?? [];
  return segments.some(({ src, duration }) => src && duration > 0) ? segments : [];
}

/** When the last recording ends. */
export function recordingsEnd(segments: AudioSegment[]): number {
  return Math.max(0, ...segments.map(({ startTime, duration }) => startTime + duration));
}

/**
 * The sections read in each recording, in document order. A section without a
 * recording of its own belongs to the one before it.
 */
export function sectionsByRecording(blocks: Block[], segments: AudioSegment[]): Block[][] {
  const sections: Block[][] = segments.map(() => []);
  let current = 0;
  for (const block of flattenRenderableBlocks(blocks)) {
    if (block.audioSegment < segments.length) current = Math.max(current, block.audioSegment);
    sections[current]?.push(block);
  }
  return sections;
}

/** What the voice reads from `from` to `to`, one entry for each recording that reads a section. */
function recordedSpans(doc: Doc): { sections: Block[]; from: number; to: number }[] {
  const segments = recordedSegments(doc);
  const read = sectionsByRecording(doc.blocks, segments).flatMap((sections, index) =>
    sections.length ? [{ sections, start: segments[index].startTime }] : [],
  );
  // A recording that reads no section plays over the last one before it.
  return read.map(({ sections, start }, index) => ({
    sections,
    from: index === 0 ? 0 : start,
    to: read[index + 1]?.start ?? recordingsEnd(segments),
  }));
}

/**
 * The doc with its sections timed by its recordings: those of one recording
 * share its length by how long each takes to read, whatever start the author
 * pinned. Captions are the caller's to move.
 */
export function timeByRecordings(doc: Doc): Doc {
  const lengths = new Map<Block, number>();
  for (const { sections, from, to } of recordedSpans(doc)) {
    const reading = sections.reduce((sum, { duration }) => sum + duration, 0);
    for (const section of sections) {
      const share = reading > 0 ? section.duration / reading : 1 / sections.length;
      lengths.set(section, share * (to - from));
    }
  }
  return { ...withBlockDurations(doc, lengths, false), captions: doc.captions };
}

/**
 * The doc on the clock of its recordings: as it is, unless a section lies
 * outside its recording, as when a host adds its audio to a doc still timed at
 * reading speed.
 */
export function onRecordingClock(doc: Doc): Doc {
  const fits = recordedSpans(doc).every(({ sections, from, to }) =>
    sections.every(
      ({ startTime, duration }) =>
        startTime >= from - CLOCK_TOLERANCE && startTime + duration <= to + CLOCK_TOLERANCE,
    ),
  );
  return fits ? doc : timeByRecordings(doc);
}

/**
 * The starts of the doc's sections as its narration, for a doc whose sections
 * are recorded one by one: the clock a presentation keeps its slides to.
 */
export function narrationOfSections(doc: Doc): NonNullable<Doc['presentationNarration']> {
  const script = buildNarrationScript(doc);
  const starts = new Map(flattenBlocks(doc.blocks).map((block) => [block.id, block.startTime]));
  return {
    sourceText: script.sourceText,
    src: '',
    startTime: 0,
    duration: doc.duration,
    bookmarks: [],
    slides: script.blocks.map((range) => ({
      charOffset: range.charStart,
      time: starts.get(range.blockId) ?? 0,
    })),
  };
}
