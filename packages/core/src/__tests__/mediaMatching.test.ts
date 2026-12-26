import { describe, expect, it } from 'vitest';
import {
  calculateKeywordAffinity,
  extractKeywords,
  matchByKeywordAffinity,
  selectSafeZoneClips,
  selectTranscriptClips,
} from '../generate/mediaMatching.js';

describe('media matching', () => {
  it('extracts words and weighted bigrams', () => {
    const keywords = extractKeywords('A volcanic crater above the coastal city.');
    expect(keywords).toContain('volcanic_crater');
    expect(keywords).not.toContain('the');
    expect(calculateKeywordAffinity(keywords, ['volcanic_crater'])).toBe(1);
    expect(calculateKeywordAffinity(keywords, ['volcanic_crater', 'a', 'b', 'c'])).toBe(0.5);
  });

  it('greedily assigns media once while respecting target capacity', () => {
    const result = matchByKeywordAffinity(
      [['harbor'], ['mountain'], ['harbor']],
      [
        { key: 'coast', keywords: ['harbor'], capacity: 1 },
        { key: 'summit', keywords: ['mountain'], capacity: 1 },
      ],
    );
    expect(result.assignments.map((item) => item.targetKey)).toEqual(['coast', 'summit']);
    expect(result.unmatchedMedia).toEqual([2]);
  });

  it('selects deterministic clips inside a safe zone', () => {
    const clips = selectSafeZoneClips({ src: 'video.mp4', duration: 100 }, { seed: 7 });
    expect(clips).toHaveLength(3);
    expect(clips).toEqual(selectSafeZoneClips({ src: 'video.mp4', duration: 100 }, { seed: 7 }));
    expect(clips.every((clip) => clip.clipStart >= 10 && clip.clipEnd <= 90)).toBe(true);
  });

  it('centers a clip on the best transcript match', () => {
    const clips = selectTranscriptClips(
      { src: 'video.mp4', duration: 100 },
      [
        { startTime: 20, endTime: 24, text: 'city traffic' },
        { startTime: 55, endTime: 60, text: 'volcanic crater summit' },
      ],
      'The volcanic crater',
      { clipCount: 1 },
    );
    expect(clips[0].clipStart).toBeGreaterThanOrEqual(49);
    expect(clips[0].clipEnd).toBeLessThanOrEqual(66);
  });

  it.each([
    [100, 3, [{ startTime: 18, endTime: 23, text: 'volcanic crater summit' }], 3],
    [100, 3, [{ startTime: 55, endTime: 60, text: 'volcanic crater summit' }], 3],
    [
      100,
      3,
      [
        { startTime: 20, endTime: 38, text: 'volcanic crater' },
        { startTime: 30, endTime: 48, text: 'volcanic crater summit' },
      ],
      3,
    ],
    [9, 2, [{ startTime: 3, endTime: 6, text: 'volcanic crater summit' }], 1],
  ])('repeats no footage in a %i s source', (duration, clipCount, transcript, expected) => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const clips = selectTranscriptClips(
        { src: 'video.mp4', duration },
        transcript,
        'The volcanic crater',
        { clipCount, seed },
      );
      expect(clips).toHaveLength(expected);
      const inOrder = [...clips].sort((left, right) => left.clipStart - right.clipStart);
      inOrder.slice(1).forEach((clip, index) => {
        expect(clip.clipStart).toBeGreaterThanOrEqual(inOrder[index].clipEnd);
      });
    }
  });

  it('spreads the clips over the safe zone when nothing in the transcript matches', () => {
    const source = { src: 'video.mp4', duration: 100 };
    expect(selectTranscriptClips(source, [], 'The volcanic crater')).toEqual(
      selectSafeZoneClips(source),
    );
  });
});
