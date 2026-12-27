/**
 * audioMix — Build the MP4's final audio track from a doc's audio timeline.
 *
 * Frame capture is silent, so the audio is rebuilt here from
 * `computeAudioTimeline`, the schedule the browser MP4 export uses too. Rules
 * about where audio goes belong there, not in this file.
 */

import type { Doc, MediaClip } from '@bendyline/squisq/schemas';
import { buildMediaRenderIndex, mediaClipRenderKey } from '@bendyline/squisq/mediaEdit';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { computeAudioTimeline } from '@bendyline/squisq-video';
import type { AudioTimelineClip } from '@bendyline/squisq-video';
import { readReferencedFile } from './containerMedia.js';
import { runFfmpeg } from './runFfmpeg.js';

/** The mixed track, plus what the author should know about it. */
export interface MixedAudioTrack {
  /** MP3 bytes, or `null` when the doc has no audio to place. */
  bytes: Uint8Array | null;
  /** Names the audio files the container does not hold, and those FFmpeg cannot read. */
  warnings: string[];
}

/** A scheduled clip and the bytes of its source file. */
interface LoadedClip {
  clip: AudioTimelineClip;
  buffer: ArrayBuffer;
}

/**
 * Build the final mixed MP3 audio track for a doc's MP4 export.
 *
 * Drives the ffmpeg filtergraph entirely from `computeAudioTimeline(doc,
 * coverPreRoll)`: each clip's `startSec` → `adelay`, `sourceInSec` → `atrim`
 * start, `durationSec` → `atrim` duration, keyed by `src`. All clips are summed
 * with `amix` (`normalize=0` so individual levels are preserved). A video clip
 * brings its own sound, when it has any.
 *
 * @param doc - The document whose audio to schedule.
 * @param container - Media container to read each clip's `src` bytes from.
 * @param ffmpegPath - Path to the ffmpeg binary.
 * @param coverPreRoll - Seconds of cover-slide pre-roll; shifts every clip's
 *   start (matching the silent leading frames).
 */
export async function buildMixedAudioTrack(
  doc: Doc,
  container: ContentContainer,
  ffmpegPath: string,
  coverPreRoll: number,
  signal?: AbortSignal,
): Promise<MixedAudioTrack> {
  const { clips, missing } = await loadAudioClips(doc, container, coverPreRoll, signal);
  const { bytes, unreadable } =
    clips.length > 0
      ? await mixTimelineClips(ffmpegPath, clips, signal)
      : { bytes: null, unreadable: [] };
  const warnings: string[] = [];
  if (missing.length > 0) {
    warnings.push(`Left out audio whose file was not found: ${missing.join(', ')}.`);
  }
  if (unreadable.length > 0) {
    warnings.push(`Left out audio that could not be decoded: ${unreadable.join(', ')}.`);
  }
  return { bytes, warnings };
}

/**
 * Every clip of the doc's audio timeline with its bytes, and the sources the
 * container does not hold.
 */
export async function loadAudioClips(
  doc: Doc,
  container: ContentContainer,
  coverPreRoll: number,
  signal?: AbortSignal,
): Promise<{ clips: LoadedClip[]; missing: string[] }> {
  signal?.throwIfAborted();
  const processedAudio = await processedAudioLookup(container);
  const timeline = computeAudioTimeline(
    doc,
    coverPreRoll,
    processedAudio ? { processedAudio } : undefined,
  );

  // A src may back several clips.
  const bytesBySrc = new Map<string, ArrayBuffer | null>();
  const clips: LoadedClip[] = [];
  for (const clip of timeline) {
    signal?.throwIfAborted();
    let buffer = bytesBySrc.get(clip.src);
    if (buffer === undefined) {
      buffer = await readReferencedFile(container, clip.src);
      signal?.throwIfAborted();
      bytesBySrc.set(clip.src, buffer);
    }
    if (buffer) clips.push({ clip, buffer });
  }
  return { clips, missing: [...bytesBySrc].flatMap(([src, data]) => (data ? [] : [src])) };
}

/**
 * A lookup of rendered `fx` audio, built from the container's `.mediaEdits/`
 * listing. Null when the container holds no renders (the common case), so
 * edited clips then mix their original audio.
 */
async function processedAudioLookup(
  container: ContentContainer,
): Promise<((clip: MediaClip) => string | undefined) | null> {
  const entries = await container.listFiles();
  const index = buildMediaRenderIndex(entries.map((e) => ({ name: e.path, size: e.size })));
  if (index.size === 0) return null;
  return (clip) => {
    const key = mediaClipRenderKey(clip);
    return key ? index.get(key)?.path : undefined;
  };
}

/**
 * The per-clip filter chain: trim the source window, reset timestamps, apply
 * the recipe gain and fades, then delay to the clip's timeline start.
 */
export function clipFilterChain(clip: AudioTimelineClip): string {
  const start = Math.max(0, clip.sourceInSec);
  const duration = Math.max(0, clip.durationSec);
  const delayMs = Math.max(0, Math.round(clip.startSec * 1000));
  const parts = [`atrim=start=${start}:end=${start + duration}`, 'asetpts=PTS-STARTPTS'];
  if (clip.gainDb) parts.push(`volume=${clip.gainDb}dB`);
  let fadeIn = Math.max(0, clip.fadeInSec ?? 0);
  let fadeOut = Math.max(0, clip.fadeOutSec ?? 0);
  if (fadeIn + fadeOut > duration && duration > 0) {
    const scale = duration / (fadeIn + fadeOut);
    fadeIn *= scale;
    fadeOut *= scale;
  }
  if (fadeIn > 0) parts.push(`afade=t=in:st=0:d=${round3(fadeIn)}`);
  if (fadeOut > 0) {
    parts.push(`afade=t=out:st=${round3(duration - fadeOut)}:d=${round3(fadeOut)}`);
  }
  parts.push(`adelay=${delayMs}:all=1`);
  return parts.join(',');
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Whether a media file carries sound FFmpeg can decode; a screen recording may not. */
async function hasReadableAudio(
  ffmpegPath: string,
  path: string,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    await runFfmpeg(
      ffmpegPath,
      ['-v', 'error', '-i', path, '-map', '0:a:0', '-t', '0.1', '-f', 'null', '-'],
      { timeoutMs: 60_000, failureMessage: 'ffmpeg audio probe failed', signal },
    );
    return true;
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

/**
 * Assemble the ffmpeg `amix` filtergraph and run it, returning the mixed MP3
 * and the audio files it had to leave out. One unreadable input would fail the
 * whole graph, so every source is tried on its own first.
 */
async function mixTimelineClips(
  ffmpegPath: string,
  clips: LoadedClip[],
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array | null; unreadable: string[] }> {
  const { writeFile, readFile, mkdir, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { randomBytes } = await import('node:crypto');
  signal?.throwIfAborted();

  const workDir = join(tmpdir(), `squisq-audio-mix-${randomBytes(8).toString('hex')}`);
  await mkdir(workDir, { recursive: true });

  try {
    signal?.throwIfAborted();
    const unreadable: string[] = [];
    // One file per source, or null for one that has no sound to give.
    const fileBySrc = new Map<string, string | null>();
    const inputs: string[] = [];
    const filters: string[] = [];
    const labels: string[] = [];

    for (const { clip, buffer } of clips) {
      signal?.throwIfAborted();
      let path = fileBySrc.get(clip.src);
      if (path === undefined) {
        path = join(workDir, `source-${fileBySrc.size}`);
        await writeFile(path, new Uint8Array(buffer));
        signal?.throwIfAborted();
        if (!(await hasReadableAudio(ffmpegPath, path, signal))) {
          path = null;
          // A video may simply be silent.
          if (clip.sourceKind !== 'video') unreadable.push(clip.src);
        }
        fileBySrc.set(clip.src, path);
      }
      if (path === null) continue;
      const i = inputs.push(path) - 1;
      filters.push(`[${i}:a]${clipFilterChain(clip)}[a${i}]`);
      labels.push(`[a${i}]`);
    }
    if (labels.length === 0) return { bytes: null, unreadable };

    const graph =
      `${filters.join(';')};${labels.join('')}` +
      `amix=inputs=${labels.length}:normalize=0:dropout_transition=0[aout]`;

    const outputPath = join(workDir, 'mixed.mp3');
    const args = ['-y'];
    for (const p of inputs) args.push('-i', p);
    args.push(
      '-filter_complex',
      graph,
      '-map',
      '[aout]',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      outputPath,
    );

    await runFfmpeg(ffmpegPath, args, {
      timeoutMs: 180_000,
      failureMessage: 'ffmpeg audio mix failed',
      signal,
    });

    signal?.throwIfAborted();
    const data = await readFile(outputPath);
    signal?.throwIfAborted();
    return { bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), unreadable };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
