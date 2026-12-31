/**
 * Decode a media file's audio track into the chain's input: 48 kHz planar
 * blocks laid on the MEDIA timeline, so render sample n is media time
 * n / 48000 — the same clock `<audio>` / `<video>` `currentTime` uses.
 *
 * Samples are placed by their container timestamps: a gap (a late first
 * sample, a dropped packet) becomes silence, an overlap (encoder priming with
 * negative timestamps) is trimmed. Only the audio track is demuxed (mediabunny,
 * streaming from the Blob), so a long screen recording is never loaded or
 * decoded whole. More than two channels are reduced to the first two.
 */

import {
  ADTS,
  AudioSampleSink,
  BlobSource,
  FLAC,
  Input,
  MATROSKA,
  MP3,
  MP4,
  OGG,
  QTFF,
  WAVE,
  WEBM,
} from 'mediabunny';
import {
  MEDIA_FX_SAMPLE_RATE,
  createResampler,
  type MediaFxSource,
} from '@bendyline/squisq/mediaEdit';

export interface DecodedAudioSource extends MediaFxSource {
  /** Frames at 48 kHz this source yields (exact). */
  frames: number;
  /** Whole-track duration in seconds. */
  trackDurationSec: number;
  /**
   * Length of the whole file in seconds: its longest track. A video can run
   * longer than its sound (or the other way round), and this is how long a
   * media element plays it.
   */
  mediaDuration(): Promise<number>;
  dispose(): void;
}

export interface OpenMediaAudioOptions {
  /** Window start in media seconds. Default 0. */
  startSec?: number;
  /** Window end in media seconds. Default: the track's end. */
  endSec?: number;
}

// The containers a doc's media file can be: recordings (WebM, MP4/MOV) and
// imported audio. Not `ALL_FORMATS` — its HLS and MPEG-TS demuxers are
// streaming formats no media reference points at, and would ship ~30 KB
// (gzipped) of dead code in every consumer bundle.
export const MEDIA_INPUT_FORMATS = [MP4, QTFF, WEBM, MATROSKA, WAVE, MP3, OGG, FLAC, ADTS];

/**
 * The sample rates a file may declare, as for the audio files we write. The
 * resampler's table grows with the rate, and its output with one over the rate.
 */
const MIN_SOURCE_RATE = 3_000;
const MAX_SOURCE_RATE = 768_000;

/**
 * Length of a media file in seconds, read from its packets. A recorder's WebM
 * states no duration, so a media element reports `Infinity` for it; this is
 * the way to learn how long such a file runs — with or without an audio track.
 */
export async function probeMediaDuration(blob: Blob): Promise<number> {
  const input = new Input({ source: new BlobSource(blob), formats: MEDIA_INPUT_FORMATS });
  try {
    return await input.computeDuration();
  } finally {
    input.dispose();
  }
}

/** Open a media Blob's primary audio track; null when it has none. */
export async function openMediaAudio(
  blob: Blob,
  options: OpenMediaAudioOptions = {},
): Promise<DecodedAudioSource | null> {
  const input = new Input({ source: new BlobSource(blob), formats: MEDIA_INPUT_FORMATS });
  let track: Awaited<ReturnType<Input['getPrimaryAudioTrack']>>;
  let trackDurationSec: number;
  try {
    track = await input.getPrimaryAudioTrack();
    trackDurationSec = (await track?.computeDuration()) ?? 0;
  } catch (err: unknown) {
    input.dispose();
    throw err;
  }
  if (!track) {
    input.dispose();
    return null;
  }
  const sourceRate = track.sampleRate;
  if (!(sourceRate >= MIN_SOURCE_RATE && sourceRate <= MAX_SOURCE_RATE)) {
    input.dispose();
    throw new RangeError(`Unsupported sample rate: ${sourceRate}`);
  }
  const channels = Math.min(2, Math.max(1, track.numberOfChannels));
  const startSec = Math.max(0, options.startSec ?? 0);
  const endSec = Math.max(startSec, Math.min(options.endSec ?? trackDurationSec, trackDurationSec));
  const durationSec = endSec - startSec;
  const frames = Math.round(durationSec * MEDIA_FX_SAMPLE_RATE);
  const sourceFrames = Math.round(durationSec * sourceRate);

  async function* open(): AsyncGenerator<Float32Array[]> {
    const sink = new AudioSampleSink(track as NonNullable<typeof track>);
    const resamplers = Array.from({ length: channels }, () =>
      createResampler(sourceRate, MEDIA_FX_SAMPLE_RATE),
    );
    let placed = 0; // source-rate frames emitted, relative to startSec
    let emitted = 0; // 48 kHz frames yielded

    const feed = (planes: Float32Array[]): Float32Array[] | null => {
      const out = resamplers.map((r, c) => r.process(planes[c]));
      const room = frames - emitted;
      const take = Math.min(out[0].length, room);
      if (take <= 0) return null;
      emitted += take;
      return out.map((ch) => (ch.length === take ? ch : ch.subarray(0, take)));
    };

    // The file states where a sample lies, so a tiny one can ask for hours of
    // silence: a second at a time, never as one array.
    function* silence(count: number): Generator<Float32Array[]> {
      const most = Math.ceil(sourceRate);
      for (let left = count; left > 0; left -= most) {
        const length = Math.min(left, most);
        const out = feed(Array.from({ length: channels }, () => new Float32Array(length)));
        if (out) yield out;
      }
    }

    for await (const sample of sink.samples(startSec, endSec)) {
      try {
        const at = Math.round((sample.timestamp - startSec) * sourceRate);
        let planes = Array.from({ length: channels }, (_, c) => {
          const plane = new Float32Array(sample.numberOfFrames);
          sample.copyTo(plane, {
            planeIndex: Math.min(c, sample.numberOfChannels - 1),
            format: 'f32-planar',
          });
          return plane;
        });
        if (at > placed) {
          const gap = Math.min(at - placed, sourceFrames - placed);
          if (gap > 0) {
            yield* silence(gap);
            placed += gap;
          }
        }
        const overlap = placed - at;
        if (overlap > 0) planes = planes.map((p) => p.subarray(Math.min(overlap, p.length)));
        const room = sourceFrames - placed;
        if (room <= 0) break;
        if (planes[0].length > room) planes = planes.map((p) => p.subarray(0, room));
        if (planes[0].length === 0) continue;
        placed += planes[0].length;
        const out = feed(planes);
        if (out) yield out;
      } finally {
        sample.close();
      }
    }
    // Pad a short track to the window, then drain the resamplers.
    if (placed < sourceFrames) yield* silence(sourceFrames - placed);
    const tail = resamplers.map((r) => r.flush());
    const room = frames - emitted;
    if (room > 0) {
      const padded = tail.map((ch) => {
        const full = new Float32Array(room);
        full.set(ch.subarray(0, room));
        return full;
      });
      yield padded;
    }
  }

  return {
    sampleRate: MEDIA_FX_SAMPLE_RATE,
    channels,
    frames,
    trackDurationSec,
    open,
    // The same Input has already indexed the file for the audio track.
    mediaDuration: async () => Math.max(trackDurationSec, await input.computeDuration()),
    dispose: () => input.dispose(),
  };
}
