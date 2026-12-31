import { describe, it, expect } from 'vitest';
import {
  buildNarrationTimingJson,
  parseNarrationTimingJson,
  resolveNarrationTimingGenerator,
} from '../narration/sidecar';
import { alignNarration } from '../narration/align';
import { scriptFromMarkdown, takeFromScript } from './narrationTestSignals';

const script = scriptFromMarkdown('# One\n\nAlpha beta gamma.\n\n# Two\n\nDelta epsilon zeta.');

describe('narration sidecar v3', () => {
  const take = takeFromScript(script, 150, 48000, 31);
  const alignment = alignNarration({ pcm: take.pcm, sampleRate: 48000, script });
  const sidecar = buildNarrationTimingJson(script, alignment, take.durationSec, { baseWpm: 150 });

  it('build → parse round-trips', () => {
    const parsed = parseNarrationTimingJson(JSON.stringify(sidecar));
    expect(parsed).not.toBeNull();
    expect(parsed!.version).toBe(3);
    expect(parsed!.sourceText).toBe(script.sourceText);
    expect(parsed!.bookmarks.length).toBe(script.tokens.length);
    expect(parsed!.blocks.length).toBe(script.blocks.length);
    expect(parsed!.generator?.method).toBe('dsp-align');
  });

  it('keeps the first of repeated slide marks and build steps, in order', () => {
    const build = (blockId: string, step: number, time: number) => ({
      blockId,
      sourceText: 'a b',
      step,
      time,
    });
    const parsed = parseNarrationTimingJson(
      JSON.stringify({
        sourceText: 'a b c',
        duration: 10,
        slides: [
          { charOffset: 2, time: 4 },
          { charOffset: 0, time: 1 },
          { charOffset: 2, time: 2 },
        ],
        builds: [
          build('one', 0, 3),
          build('one', 1, 2), // before the step it follows: moved up to it
          build('one', 0, 5),
          build('two', 0, 6),
          build('two', -1, 7),
          build('one', 1, 8),
        ],
      }),
    );
    expect(parsed!.slides).toEqual([
      { charOffset: 0, time: 1 },
      { charOffset: 2, time: 4 },
    ]);
    expect(parsed!.builds).toEqual([build('one', 0, 3), build('one', 1, 3), build('two', 0, 6)]);
  });

  it('reads very many slide marks and build steps in reasonable time', () => {
    const count = 100_000;
    const json = JSON.stringify({
      sourceText: 'a'.repeat(count),
      duration: count,
      slides: Array.from({ length: count }, (_, i) => ({ charOffset: i, time: i })),
      builds: Array.from({ length: count }, (_, i) => ({
        blockId: 'one',
        sourceText: 'a',
        step: i,
        time: i,
      })),
    });
    const started = performance.now();
    const parsed = parseNarrationTimingJson(json);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(parsed!.slides).toHaveLength(count);
    expect(parsed!.builds).toHaveLength(count);
  });

  it('defaults the generator to the teleprompter aligner', () => {
    expect(sidecar.generator).toEqual({
      name: 'squisq-teleprompter',
      method: 'dsp-align',
      baseWpm: 150,
    });
  });

  describe('generator override', () => {
    it('lets a TTS host name itself without post-editing the payload', () => {
      const tts = buildNarrationTimingJson(script, alignment, take.durationSec, {
        generator: { name: 'docblocks-kokoro', method: 'tts' },
      });
      expect(tts.generator).toEqual({ name: 'docblocks-kokoro', method: 'tts' });
      // Everything else is still built from the script + alignment.
      expect(tts.blocks).toEqual(sidecar.blocks);
      expect(tts.bookmarks).toEqual(sidecar.bookmarks);
    });

    it('round-trips method "tts" through the parser', () => {
      const tts = buildNarrationTimingJson(script, alignment, take.durationSec, {
        generator: { name: 'docblocks-kokoro', method: 'tts', baseWpm: 170 },
      });
      const parsed = parseNarrationTimingJson(JSON.stringify(tts));
      expect(parsed?.generator).toEqual({
        name: 'docblocks-kokoro',
        method: 'tts',
        baseWpm: 170,
      });
    });

    it('records and round-trips the voice that spoke a synthesized take', () => {
      const tts = buildNarrationTimingJson(script, alignment, take.durationSec, {
        generator: { name: 'docblocks-kokoro', method: 'tts', voice: 'af_heart' },
      });
      expect(tts.generator).toEqual({ name: 'docblocks-kokoro', method: 'tts', voice: 'af_heart' });
      expect(parseNarrationTimingJson(JSON.stringify(tts))?.generator?.voice).toBe('af_heart');
    });

    it("prefers the override's baseWpm and falls back to the option's", () => {
      expect(
        resolveNarrationTimingGenerator({
          baseWpm: 150,
          generator: { name: 'host', method: 'tts', baseWpm: 180 },
        }),
      ).toEqual({ name: 'host', method: 'tts', baseWpm: 180 });
      expect(
        resolveNarrationTimingGenerator({
          baseWpm: 150,
          generator: { name: 'host', method: 'tts' },
        }),
      ).toEqual({ name: 'host', method: 'tts', baseWpm: 150 });
      expect(resolveNarrationTimingGenerator()).toEqual({
        name: 'squisq-teleprompter',
        method: 'dsp-align',
      });
    });
  });

  it('fills bookmarks with real char offsets and monotonic times', () => {
    for (let i = 0; i < sidecar.bookmarks.length; i++) {
      const bookmark = sidecar.bookmarks[i];
      expect(bookmark.charOffset).toBe(script.tokens[i].charOffset);
      expect(bookmark.textFragment).toBe(script.tokens[i].text);
      if (i > 0) expect(bookmark.time).toBeGreaterThanOrEqual(sidecar.bookmarks[i - 1].time);
    }
  });

  it('parses v1 payloads with empty blocks', () => {
    const v1 = { sourceText: 'hello world', duration: 12.5, bookmarks: [] };
    const parsed = parseNarrationTimingJson(JSON.stringify(v1));
    expect(parsed).not.toBeNull();
    expect(parsed!.version).toBe(3);
    expect(parsed!.blocks).toEqual([]);
    expect(parsed!.duration).toBe(12.5);
  });

  it('rejects malformed payloads', () => {
    expect(parseNarrationTimingJson('not json')).toBeNull();
    expect(parseNarrationTimingJson('{"duration": 3}')).toBeNull();
    expect(parseNarrationTimingJson('{"sourceText": "x", "duration": "3"}')).toBeNull();
    expect(parseNarrationTimingJson('null')).toBeNull();
  });

  it('sorts and clamps hand-edited block ranges defensively', () => {
    const messy = {
      sourceText: 'a b c',
      duration: 10,
      blocks: [
        { blockIndex: 1, charStart: 2, charEnd: 4, startSec: 6, endSec: 5 },
        { blockIndex: 0, charStart: 0, charEnd: 2, startSec: 2, endSec: 4 },
        { blockIndex: 2, charStart: 4, charEnd: 5, startSec: 'bad', endSec: 9 },
      ],
    };
    const parsed = parseNarrationTimingJson(JSON.stringify(messy));
    expect(parsed).not.toBeNull();
    expect(parsed!.blocks.length).toBe(2); // the malformed one is dropped
    expect(parsed!.blocks[0].startSec).toBe(2);
    expect(parsed!.blocks[1].startSec).toBe(6);
    expect(parsed!.blocks[1].endSec).toBe(6); // endSec clamped to startSec
  });

  it('drops non-finite bookmark entries instead of failing the file', () => {
    const payload = {
      sourceText: 'a b',
      duration: 5,
      bookmarks: [
        { id: 'w0', time: 0.5, charOffset: 0 },
        { id: 'bad', time: Number.NaN, charOffset: 2 },
      ],
    };
    const parsed = parseNarrationTimingJson(JSON.stringify(payload));
    expect(parsed!.bookmarks.length).toBe(1);
  });

  // A start skew, not a duration: negative when the camera starts before the
  // mic. A non-negative check would drop those offsets on reload.
  describe('cameraOffsetSec round-trips as a signed skew', () => {
    const build = (offset: number): string =>
      JSON.stringify(
        buildNarrationTimingJson(script, alignment, take.durationSec, {
          cameraOffsetSec: offset,
        }),
      );

    it.each([
      ['camera started after the mic', 0.42],
      ['camera started before the mic', -0.42],
      ['no skew', 0],
    ])('%s', (_name, offset) => {
      const parsed = parseNarrationTimingJson(build(offset));
      expect(parsed?.cameraOffsetSec).toBe(offset);
    });

    it('omits a non-finite offset rather than emitting a field that parses away', () => {
      // JSON has no NaN — it would serialize to `null` and be dropped on read.
      const json = buildNarrationTimingJson(script, alignment, take.durationSec, {
        cameraOffsetSec: Number.NaN,
      });
      expect(json.cameraOffsetSec).toBeUndefined();
      expect(JSON.stringify(json)).not.toContain('cameraOffsetSec');
    });

    it('ignores a non-numeric offset in a hand-edited file', () => {
      const parsed = parseNarrationTimingJson(
        JSON.stringify({ sourceText: 'a b', duration: 5, cameraOffsetSec: 'soon' }),
      );
      expect(parsed).not.toBeNull();
      expect(parsed!.cameraOffsetSec).toBeUndefined();
    });
  });
});
