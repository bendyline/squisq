import { describe, expect, it } from 'vitest';
import { applyTransform, getTransformStyleSummaries } from '../transform/index';
import { buildPreviewDoc } from '../doc/buildPreviewDoc';
import { expandDocBlocks } from '../doc/templates/index';
import { flattenRenderableBlocks, markdownToDoc } from '../doc/markdownToDoc';
import { resolveAudioMapping } from '../doc/audioMapping';
import { parseMarkdown } from '../markdown/index';
import { MemoryContentContainer } from '../storage/index';
import type { Block, Doc } from '../schemas/Doc';

/** The slides of a style, as opposed to the one that keeps every section as written. */
const STYLES = getTransformStyleSummaries().map(({ id }) => id);

const words = (word: string, count = 40) => `${word} `.repeat(count).trim();
const STORY = [
  '# Our year',
  'Intro words for the whole story go here now.',
  '## Start',
  words('one'),
  '## Growth',
  `${words('zero', 20)}. Revenue grew 45% in 2019. ${words('two', 60)}.`,
  '## End',
  words('three'),
].join('\n\n');

/** The story with a recording for each named file: its length, or null when nothing says. */
async function recorded(lengths: Record<string, number | null>, source = STORY): Promise<Doc> {
  const container = new MemoryContentContainer();
  for (const [path, duration] of Object.entries(lengths)) {
    await container.writeFile(path, new Uint8Array([1]), 'audio/mpeg');
    if (duration === null) continue;
    const timing = JSON.stringify({ sourceText: '', duration, bookmarks: [] });
    await container.writeFile(`${path}.timing.json`, new TextEncoder().encode(timing));
  }
  return resolveAudioMapping(markdownToDoc(parseMarkdown(source)), container);
}

/** What the player and the video show: the slides on the clock of the doc's own audio. */
const played = (slides: Doc): Block[] =>
  expandDocBlocks(slides.blocks, { audioSegments: slides.audio.segments, splitLongBlocks: false });

const starts = (doc: Doc) =>
  Object.fromEntries(flattenRenderableBlocks(doc.blocks).map((b) => [b.id, b.startTime]));

const LAYOUTS: [name: string, lengths: Record<string, number | null>][] = [
  ['one recording for the whole story', { 'growth.mp3': null }],
  ['a recording for each section', { 'start.mp3': 16, 'growth.mp3': 40, 'end.mp3': 20 }],
  ['recordings of unknown length', { 'start.mp3': null, 'growth.mp3': null, 'end.mp3': null }],
  ['a last section without one', { 'start.mp3': null, 'growth.mp3': null }],
];

describe('sections of a recorded document', () => {
  it.each(LAYOUTS)('last as long as the voice reads them: %s', async (_name, lengths) => {
    const doc = await recorded(lengths);
    const { segments } = doc.audio;
    const blocks = flattenRenderableBlocks(doc.blocks);

    // One after the other, up to the end of the last recording.
    let end = 0;
    for (const block of blocks) {
      expect(block.startTime).toBeCloseTo(end, 6);
      end = block.startTime + block.duration;
    }
    const last = segments[segments.length - 1];
    expect(end).toBeCloseTo(last.startTime + last.duration, 6);
    expect(doc.duration).toBeCloseTo(end, 6);

    // The section a recording is of starts with it (the first one also covers what is before it).
    for (const segment of segments.slice(1)) {
      const own = blocks.find((block) => `${block.id}.mp3` === segment.src)!;
      expect(own.startTime).toBeCloseTo(segment.startTime, 6);
    }
    expect(buildPreviewDoc(doc).duration).toBeCloseTo(end, 6);
  });

  it('are spread over a recording longer than their reading time', async () => {
    const source = '# A {[audio=a.mp3]}\n\nWords.\n\n# B\n\nWords.';
    const doc = await recorded({ 'a.mp3': 40 }, source);
    expect(doc.blocks.map((block) => [block.startTime, block.duration])).toEqual([
      [0, 20],
      [20, 20],
    ]);
  });

  it.each(['', ...STYLES])('still show with a recording of length 0 (%s)', async (style) => {
    const source = '# A {[audio=a.mp3]}\n\nWords.\n\n# B {[audio=b.mp3]}\n\nWords.';
    for (const lengths of [
      { 'a.mp3': 10, 'b.mp3': 0 },
      { 'a.mp3': 0, 'b.mp3': 0 },
    ]) {
      const doc = await recorded(lengths, source);
      const slides = buildPreviewDoc(style ? applyTransform(doc, style).doc : doc);
      expect(played(slides).map(({ id }) => id)).toEqual(slides.blocks.map(({ id }) => id));
    }
  });

  it('keeps no pinned start: the recordings say when each section begins', async () => {
    const source = '# A {[audio=a.mp3]}\n\nWords.\n\n# B {[audio=b.mp3 startTime=2]}\n\nWords.';
    const doc = await recorded({ 'a.mp3': 10, 'b.mp3': 10 }, source);
    expect(doc.blocks.map((block) => [block.startTime, block.duration])).toEqual([
      [0, 10],
      [10, 10],
    ]);
  });

  it('plays a timed clip with its section, not at reading speed', async () => {
    const source =
      '# A {[audio=a.mp3]}\n\nWords.\n\n' +
      '# B {[audio=b.mp3]}\n\nWords.\n\n{[audio src=bell.mp3 startAt=1 anchor=block]}';
    const doc = await recorded({ 'a.mp3': 10, 'b.mp3': 10, 'bell.mp3': 1 }, source);
    const slides = buildPreviewDoc(doc).blocks;
    const slide = slides.find((block) => block.media?.length)!;
    expect(slide.startTime + slide.media![0].startAt).toBeCloseTo(11, 6);
  });
});

describe.each(LAYOUTS)('slides of a transform style with %s', (_name, lengths) => {
  it.each(STYLES)('are all shown in order by %s', async (style) => {
    const doc = await recorded(lengths);
    const total = doc.duration;
    const slides = buildPreviewDoc(applyTransform(doc, style).doc);
    const shown = played(slides);

    expect(shown.map((slide) => slide.id)).toEqual(slides.blocks.map((slide) => slide.id));
    let end = 0;
    for (const slide of shown) {
      expect(slide.startTime, slide.id).toBeCloseTo(end, 5);
      expect(slide.duration, slide.id).toBeGreaterThan(0);
      end = slide.startTime + slide.duration;
    }
    // The player stops where the last recording does.
    expect(end).toBeCloseTo(total, 5);

    // A section kept as written starts with its own words; a passage taken from
    // one is shown while that section is read.
    const sections = flattenRenderableBlocks(doc.blocks);
    const first = shown[0].id;
    for (const slide of shown) {
      const own = sections.find(({ id }) => id === slide.id);
      const source = sections.find(({ id }) => id === slide.sourceBlockId);
      if (own && slide.id !== first) expect(slide.startTime).toBeCloseTo(own.startTime, 5);
      if (source && slide.template !== 'sectionHeader' && slide.id !== first) {
        expect(slide.startTime).toBeGreaterThanOrEqual(source.startTime - 1e-6);
        expect(slide.startTime).toBeLessThan(source.startTime + source.duration);
      }
    }
  });
});

describe('a passage at the end of its section', () => {
  // The highlight is up for the first seconds of the next section, to be read.
  const source = [
    '# A {[audio=a.mp3]}',
    `${words('one', 90)}. Revenue grew 45% in 2019.`,
    '# B {[audio=b.mp3]}',
    words('two', 20),
    '# C {[audio=c.mp3]}',
    words('three', 20),
    '# D {[audio=d.mp3]}',
    words('four', 20),
  ].join('\n\n');
  const lengths = { 'a.mp3': 30, 'b.mp3': 12, 'c.mp3': 12, 'd.mp3': 2 };

  it.each(['documentary', 'magazine', 'minimal'])(
    'does not hold up the sections after the next one in the %s style',
    async (style) => {
      const doc = await recorded(lengths, source);
      const shown = played(buildPreviewDoc(applyTransform(doc, style).doc));
      const at = (id: string) => shown.find((s) => (s.sourceBlockId ?? s.id) === id)!.startTime;
      expect(at('b')).toBeGreaterThanOrEqual(30);
      expect(at('b')).toBeLessThan(35.01);
      expect(at('c')).toBeCloseTo(42, 5);
      expect(at('d')).toBeCloseTo(54, 5);
      const last = shown[shown.length - 1];
      expect(last.startTime + last.duration).toBeCloseTo(56, 5);
    },
  );
});

it('shows every slide before the last recording ends, however short it is', async () => {
  const source = ['a', 'b', 'c', 'd'].map(
    (id) => `# ${id} {[audio=${id}.mp3]}\n\nIn June 1998 the road opened. Visits then grew by 42%.`,
  );
  const doc = await recorded(
    { 'a.mp3': 9, 'b.mp3': 1, 'c.mp3': 1, 'd.mp3': 1 },
    source.join('\n\n'),
  );
  const slides = buildPreviewDoc(applyTransform(doc, 'narrative').doc);
  const shown = played(slides);
  expect(shown.map(({ id }) => id)).toEqual(slides.blocks.map(({ id }) => id));
  expect(shown[shown.length - 1].id).toBe('transform-outro');
  for (const slide of shown) expect(slide.startTime + slide.duration).toBeLessThan(12.0001);
});

describe('a document recorded by its host', () => {
  /** The host adds its own audio track to a document timed at reading speed. */
  function hosted(): Doc {
    const doc = markdownToDoc(parseMarkdown(STORY));
    const segment = (src: string, startTime: number, duration: number) => ({
      src,
      name: src,
      startTime,
      duration,
    });
    const place: Record<string, number> = { start: 0, growth: 1, end: 2 };
    const assign = (blocks: Block[]): Block[] =>
      blocks.map((block) => ({
        ...block,
        audioSegment: place[block.id] ?? 0,
        ...(block.children ? { children: assign(block.children) } : {}),
      }));
    return {
      ...doc,
      blocks: assign(doc.blocks),
      duration: 90,
      audio: { segments: [segment('a', 0, 30), segment('b', 30, 30), segment('c', 60, 30)] },
    };
  }

  it.each(STYLES.filter((id) => id !== 'dynamic-slides'))(
    'has its %s slides in their recordings',
    (style) => {
      const shown = played(buildPreviewDoc(applyTransform(hosted(), style).doc));
      const at = (id: string) =>
        shown.find((slide) => (slide.sourceBlockId ?? slide.id) === id)!.startTime;
      expect(at('growth')).toBeGreaterThanOrEqual(26.9);
      expect(at('growth')).toBeLessThan(60);
      expect(at('end')).toBeCloseTo(60, 5);
    },
  );

  it('keeps times that already are those of the recordings', () => {
    const doc = hosted();
    const times: Record<string, [number, number]> = {
      'our-year': [0, 4],
      start: [4, 25],
      growth: [30, 30],
      end: [62, 28],
    };
    const retime = (blocks: Block[]): Block[] =>
      blocks.map((block) => ({
        ...block,
        startTime: times[block.id][0],
        duration: times[block.id][1],
        ...(block.children ? { children: retime(block.children) } : {}),
      }));
    const styled = applyTransform({ ...doc, blocks: retime(doc.blocks) }, 'documentary').doc;
    expect(starts(styled)).toMatchObject({ 'our-year': 0, start: 4, end: 62 });
  });
});

describe('a style in a document without its own audio track', () => {
  const take = async () => {
    const container = new MemoryContentContainer();
    await container.writeFile('take.mp3', new Uint8Array([1]), 'audio/mpeg');
    const timing = JSON.stringify({ sourceText: '', duration: 80, bookmarks: [] });
    await container.writeFile('take.mp3.timing.json', new TextEncoder().encode(timing));
    return resolveAudioMapping(
      markdownToDoc(parseMarkdown(`{[audio src=take.mp3 anchor=document]}\n\n${STORY}`)),
      container,
    );
  };
  const DOCS: [string, () => Promise<Doc>][] = [
    ['no recording', async () => markdownToDoc(parseMarkdown(STORY))],
    ['one take', take],
    ['a recording too short for the rest', () => recorded({ 'growth.mp3': 4 })],
  ];

  it.each(DOCS)('plays the same slides on the preview clock: %s', async (_name, make) => {
    const doc = await make();
    for (const style of STYLES) {
      const slides = buildPreviewDoc(applyTransform(doc, style).doc);
      expect(slides.audio.segments.every(({ src }) => !src)).toBe(true);
      // No slide may claim a time on a clock it is not on.
      const claims = slides.blocks.filter(
        (block) => 'sourceStartTime' in block && !('timelineLocked' in block),
      );
      expect(claims, style).toEqual([]);
    }
  });
});
