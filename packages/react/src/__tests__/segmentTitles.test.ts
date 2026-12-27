import { describe, expect, it } from 'vitest';
import type { Doc } from '@bendyline/squisq/schemas';
import { buildSegmentTitleMap } from '../docPlayer/segmentTitles';

function titlesOf(names: string[]): string[] {
  const doc: Doc = {
    articleId: 'segments',
    duration: names.length,
    blocks: [],
    audio: {
      segments: names.map((name, index) => ({
        src: `${index}.mp3`,
        name,
        duration: 1,
        startTime: index,
      })),
    },
  };
  return [...buildSegmentTitleMap(doc).values()];
}

describe('buildSegmentTitleMap', () => {
  it('calls the segment named intro the introduction, and no other', () => {
    expect(titlesOf(['intro', 'chapter-1-intro', '01_intro'])).toEqual([
      'Introduction',
      'Introduction',
      'Introduction',
    ]);
    expect(titlesOf(['reintroducing-wolves', 'introspection', 'introducing-the-team'])).toEqual([
      'Reintroducing Wolves',
      'Introspection',
      'Introducing the Team',
    ]);
  });

  it('leaves a written title as it is', () => {
    expect(titlesOf(['Reintroducing Wolves', 'A state-of-the-art intro'])).toEqual([
      'Reintroducing Wolves',
      'A state-of-the-art intro',
    ]);
  });
});
