import { describe, it, expect } from 'vitest';
import { resolveAudioMapping } from '../doc/audioMapping';
import { buildPreviewDoc } from '../doc/buildPreviewDoc';
import { flattenBlocks, markdownToDoc } from '../doc/markdownToDoc';
import { expandDocBlocks } from '../doc/templates/index';
import { parseMarkdown } from '../markdown/index';
import { MemoryContentContainer } from '../storage/ContentContainer';
import type { Block, Doc } from '../schemas/Doc';
import { resolveMediaSchedule } from '../schemas/Media';
import { applyTransform } from '../transform/applyTransform';
import { getTransformStyleSummaries } from '../transform/registry';

/** A leaf block wired to a narration file via an `{[audio=…]}` annotation. */
function blockWithAudio(id: string, title: string, audio: string): Block {
  return {
    id,
    title,
    startTime: 0,
    duration: 5,
    audioSegment: 0,
    layers: [],
    templateOverrides: { audio },
  };
}

function docWith(blocks: Block[]): Doc {
  return {
    articleId: 'audio-mapping-test',
    duration: 0,
    blocks,
    audio: { segments: [] },
  };
}

/**
 * Container holding two recordings plus a consolidated (version 2)
 * `timing.json`. `intro` is inserted first, so an order-sensitive match
 * binds it to both files.
 */
async function containerWithConsolidatedTiming(): Promise<MemoryContentContainer> {
  const container = new MemoryContentContainer();
  const timing = {
    version: 2,
    sections: {
      intro: { sourceText: 'The opening section.', duration: 10, bookmarks: [] },
      're-intro': { sourceText: 'The re-recorded opening.', duration: 25, bookmarks: [] },
    },
  };
  await container.writeFile(
    'timing.json',
    new TextEncoder().encode(JSON.stringify(timing)),
    'application/json',
  );
  for (const name of ['take-intro.mp3', 'take-re-intro.mp3']) {
    await container.writeFile(`audio/${name}`, new Uint8Array([1, 2, 3]), 'audio/mpeg');
  }
  return container;
}

describe('resolveAudioMapping consolidated timing', () => {
  it('preserves an explicit host-authored audio mapping', async () => {
    const explicit = {
      ...docWith([blockWithAudio('explicit', 'Explicit', 'explicit.mp3')]),
      audio: {
        segments: [{ src: 'audio/explicit.mp3', name: 'Explicit', duration: 9, startTime: 0 }],
      },
    };
    const container = new MemoryContentContainer();
    await container.writeFile('audio/other.mp3', new Uint8Array([1, 2, 3]));
    const result = await resolveAudioMapping(explicit, container);
    expect(result.audio.segments).toEqual(explicit.audio.segments);
  });
  it('binds each recording to its own section when one name suffixes another', async () => {
    // `take-re-intro` ends with both `-intro` and `-re-intro`. Taking the
    // first suffix hit would hand it `intro`'s 10s timing and desync every
    // following segment start; the longest (most specific) match wins.
    const container = await containerWithConsolidatedTiming();
    const doc = docWith([
      blockWithAudio('b1', 'Opening', 'take-intro.mp3'),
      blockWithAudio('b2', 'Second Take', 'take-re-intro.mp3'),
    ]);

    const result = await resolveAudioMapping(doc, container);
    const segments = result.audio.segments;

    expect(segments).toHaveLength(2);
    expect(segments[0].src).toBe('audio/take-intro.mp3');
    expect(segments[0].duration).toBe(10);
    // The distinguishing assertion: 25 (re-intro), never 10 (intro).
    expect(segments[1].src).toBe('audio/take-re-intro.mp3');
    expect(segments[1].duration).toBe(25);
    // Segment starts and the doc duration follow from those durations.
    expect(segments[1].startTime).toBe(10);
    expect(result.duration).toBe(35);
  });

  it('is independent of the order sections appear in timing.json', async () => {
    // Same container with the section keys inserted the other way round —
    // the mapping must not change.
    const container = new MemoryContentContainer();
    const timing = {
      version: 2,
      sections: {
        're-intro': { sourceText: 'The re-recorded opening.', duration: 25, bookmarks: [] },
        intro: { sourceText: 'The opening section.', duration: 10, bookmarks: [] },
      },
    };
    await container.writeFile(
      'timing.json',
      new TextEncoder().encode(JSON.stringify(timing)),
      'application/json',
    );
    for (const name of ['take-intro.mp3', 'take-re-intro.mp3']) {
      await container.writeFile(`audio/${name}`, new Uint8Array([1, 2, 3]), 'audio/mpeg');
    }

    const doc = docWith([
      blockWithAudio('b1', 'Opening', 'take-intro.mp3'),
      blockWithAudio('b2', 'Second Take', 'take-re-intro.mp3'),
    ]);

    const result = await resolveAudioMapping(doc, container);
    expect(result.audio.segments[0].duration).toBe(10);
    expect(result.audio.segments[1].duration).toBe(25);
  });
});

describe('slides of a document with one recording per section', () => {
  const MARKDOWN = [
    '## Harbor {[content audio=take-harbor.mp3]}',
    'Intro sentence.',
    '![One](one.png)',
    '![Two](two.png)',
    '## Water {[content]}',
    'About the water.',
    '### Tides {[content audio=take-tides.mp3]}',
    'The pilings are sound.',
    '### Close {[content audio=take-close.mp3]}',
    'Bye.',
  ].join('\n\n');

  it('keeps every slide, timed inside its own recording', async () => {
    const container = new MemoryContentContainer();
    const sections: Record<string, unknown> = {};
    for (const name of ['harbor', 'tides', 'close']) {
      sections[name] = { sourceText: name, duration: 20, bookmarks: [] };
      await container.writeFile(`audio/take-${name}.mp3`, new Uint8Array([1]), 'audio/mpeg');
    }
    await container.writeFile(
      'timing.json',
      new TextEncoder().encode(JSON.stringify({ version: 2, sections })),
      'application/json',
    );

    const doc = await resolveAudioMapping(markdownToDoc(parseMarkdown(MARKDOWN)), container);
    expect(doc.audio.segments.map((segment) => segment.startTime)).toEqual([0, 20, 40]);

    // The spare picture gets no slide: it would push the later ones off the voice.
    // A section with no recording of its own stays in the clip before it.
    const slides = buildPreviewDoc(doc);
    expect(slides.blocks.map((block) => [block.id, block.audioSegment])).toEqual([
      ['harbor', 0],
      ['water', 0],
      ['tides', 1],
      ['close', 2],
    ]);
    const played = expandDocBlocks(slides.blocks, { audioSegments: slides.audio.segments });
    expect(played.map((block) => block.id)).toEqual(['harbor', 'water', 'tides', 'close']);
    expect(played.slice(2).map((block) => block.startTime)).toEqual([20, 40]);
  });
});

it('speaks the captions of each section during its recording', async () => {
  const container = new MemoryContentContainer();
  let markdown = '';
  for (const [title, text, duration] of [
    ['Tides', 'High water.', 14],
    ['Boats', 'Low water.', 12],
    ['Epilogue', 'The end.', 0],
  ] as const) {
    const file = `${title}.mp3`;
    markdown += `# ${title}${duration ? ` {[audio=${file}]}` : ''}\n\n${text}\n\n`;
    if (!duration) continue;
    await container.writeFile(file, new Uint8Array([1]));
    const timing = JSON.stringify({ sourceText: '', bookmarks: [], duration });
    await container.writeFile(`${file}.timing.json`, new TextEncoder().encode(timing));
  }
  const doc = await resolveAudioMapping(markdownToDoc(parseMarkdown(markdown)), container);
  const spoken = (from: Doc) =>
    from.captions!.phrases.map((p) => [p.startTime, p.endTime, p.audioSegment, p.text]);
  // The section without a recording is spoken at the end of the one before it.
  expect(spoken(doc)).toEqual([
    [0, 14, 0, 'High water.'],
    [14, 20, 1, 'Low water.'],
    [20, 26, 1, 'The end.'],
  ]);
  expect(spoken(buildPreviewDoc(doc))).toEqual(spoken(doc));
});

describe('recordings of some sections', () => {
  /** A container holding each recording, with its length when one is known. */
  async function recordings(lengths: Record<string, number | null>) {
    const container = new MemoryContentContainer();
    for (const [path, duration] of Object.entries(lengths)) {
      await container.writeFile(path, new Uint8Array([1]), 'audio/mpeg');
      if (duration === null) continue;
      await container.writeFile(
        `${path}.timing.json`,
        new TextEncoder().encode(JSON.stringify({ sourceText: '', duration, bookmarks: [] })),
        'application/json',
      );
    }
    return container;
  }

  const section = (n: number, tag = '') => `# Section ${n}${tag}\n\nWords of section ${n}.`;

  it.each([3, 1])('keeps silent sections out of a recording of section %i', async (spoken) => {
    const source = [1, 2, 3]
      .map((n) => section(n, n === spoken ? ' {[audio=take.mp3]}' : ''))
      .join('\n\n');
    const doc = await resolveAudioMapping(
      markdownToDoc(parseMarkdown(source)),
      await recordings({ 'audio/take.mp3': 8 }),
    );

    // Each silent section reads for its own 3 s; the voice plays over its section.
    const lengths = [3, 3, 3];
    lengths[spoken - 1] = 8;
    const starts = [0, lengths[0], lengths[0] + lengths[1]];
    expect(doc.blocks.map((block) => [block.startTime, block.duration])).toEqual(
      starts.map((start, i) => [start, lengths[i]]),
    );
    expect(doc.duration).toBe(14);
    expect(doc.captions!.phrases.map((phrase) => phrase.startTime)).toEqual(starts);

    const slides = buildPreviewDoc(doc);
    expect(expandDocBlocks(slides.blocks).map((slide) => slide.id)).toEqual([
      'section-1',
      'section-2',
      'section-3',
    ]);
    expect(resolveMediaSchedule(slides)).toMatchObject([
      {
        src: 'audio/take.mp3',
        kind: 'audio',
        absoluteStart: starts[spoken - 1],
        absoluteEnd: starts[spoken - 1] + 8,
      },
    ]);
    // Resolving again changes nothing: the file is already scheduled.
    expect(await resolveAudioMapping(doc, await recordings({ 'audio/take.mp3': 8 }))).toBe(doc);
  });

  it.each([
    ...getTransformStyleSummaries().map(({ id }) => [id, '']),
    ['dynamic-slides', ' duration=50'],
  ])('plays every recording whole in the %s style%s', async (style, pin) => {
    const words = (word: string) => `${word} `.repeat(40).trim();
    const source = [
      '# Title',
      '## A {[audio=a.mp3]}',
      words('one'),
      `## B {[audio=b.mp3${pin}]}`,
      `Revenue grew 45% last year. ${words('two')}.`,
      '## C {[audio=c.mp3]}',
      words('three'),
    ].join('\n\n');
    const doc = await resolveAudioMapping(
      markdownToDoc(parseMarkdown(source)),
      await recordings({ 'audio/a.mp3': 9, 'audio/b.mp3': 40, 'audio/c.mp3': 45 }),
    );
    const starts = Object.fromEntries(
      flattenBlocks(doc.blocks).map((block) => [block.id, block.startTime]),
    );

    const slides = buildPreviewDoc(applyTransform(doc, style).doc);
    const played = resolveMediaSchedule(slides)
      .map((clip) => [clip.src, clip.absoluteStart, clip.absoluteEnd])
      .sort((a, b) => Number(a[1]) - Number(b[1]));
    expect(played).toEqual([
      ['audio/a.mp3', expect.closeTo(starts.a), expect.closeTo(starts.a + 9)],
      ['audio/b.mp3', expect.closeTo(starts.b), expect.closeTo(starts.b + 40)],
      ['audio/c.mp3', expect.closeTo(starts.c), expect.closeTo(starts.c + 45)],
    ]);
  });

  it('keeps the recording as the clock when its length is unknown', async () => {
    const source = `${section(1)}\n\n${section(2, ' {[audio=take.mp3]}')}`;
    const doc = await resolveAudioMapping(
      markdownToDoc(parseMarkdown(source)),
      await recordings({ 'audio/take.mp3': null }),
    );
    expect(doc.audio.segments).toMatchObject([{ src: 'audio/take.mp3', duration: 30 }]);
  });

  it('maps a recording named on a heading that has sub-headings', async () => {
    const source =
      '# Chapter {[audio=ch1.mp3]}\n\nIntro words here.\n\n## Part A\n\nSome words.\n\n' +
      '# Next {[audio=ch2.mp3]}\n\nWords.';
    const doc = await resolveAudioMapping(
      markdownToDoc(parseMarkdown(source)),
      await recordings({ 'audio/ch2.mp3': 20, 'audio/ch1.mp3': 40 }),
    );

    expect(doc.audio.segments.map((segment) => [segment.src, segment.startTime])).toEqual([
      ['audio/ch1.mp3', 0],
      ['audio/ch2.mp3', 40],
    ]);
    expect(flattenBlocks(doc.blocks).map((block) => [block.id, block.audioSegment])).toEqual([
      ['chapter', 0],
      ['part-a', 0],
      ['next', 1],
    ]);
  });

  describe('a recording on a heading with sub-headings, read a little faster than estimated', () => {
    const words = (word: string) => `${word} `.repeat(40).trim();
    const chapter = `# Chapter {[audio=ch.mp3]}\n\n## A\n\n${words('one')}.\n\n## B\n\n${words('two')}.`;
    const resolve = async (source: string, seconds: number) =>
      resolveAudioMapping(
        markdownToDoc(parseMarkdown(source)),
        await recordings({ 'audio/ch.mp3': seconds }),
      );
    const times = (doc: Doc) =>
      flattenBlocks(doc.blocks).map((block) => [block.id, block.startTime, block.duration]);

    it('plays over all of them', async () => {
      const reading = markdownToDoc(parseMarkdown(chapter)).duration;
      const doc = await resolve(chapter, reading * 0.85);
      expect(doc.audio.segments).toMatchObject([{ src: 'audio/ch.mp3' }]);
      expect(doc.duration).toBeCloseTo(reading * 0.85);
    });

    it.each(['', ...getTransformStyleSummaries().map(({ id }) => id)])(
      'plays over all of them in a document with a silent section too %s',
      async (style) => {
        const reading = markdownToDoc(parseMarkdown(chapter)).duration;
        const doc = await resolve(`${chapter}\n\n# After\n\n${words('three')}.`, reading * 0.85);
        const [, a, b, after] = times(doc);
        expect(after).toMatchObject(['after', expect.closeTo(reading * 0.85), expect.any(Number)]);
        expect(b[1]).toBeCloseTo(Number(a[1]) + Number(a[2]));
        const phrase = doc.captions!.phrases.find(({ text }) => text.startsWith('two'))!;
        expect(phrase.startTime).toBeCloseTo(Number(b[1]));

        const slides = buildPreviewDoc(style ? applyTransform(doc, style).doc : doc);
        expect(resolveMediaSchedule(slides)).toMatchObject([
          { absoluteStart: 0, absoluteEnd: expect.closeTo(reading * 0.85) },
        ]);
      },
    );

    it('plays over the heading alone when it is far too short for the rest', async () => {
      const doc = await resolve(chapter, 4);
      expect(times(doc)[0]).toEqual(['chapter', 0, 4]);
      expect(resolveMediaSchedule(doc)).toMatchObject([{ absoluteStart: 0, absoluteEnd: 4 }]);
    });
  });

  it.each(['aac', 'flac', 'oga', 'opus'])('maps a .%s recording', async (extension) => {
    const doc = await resolveAudioMapping(
      markdownToDoc(parseMarkdown('# Narration\n\nWords.')),
      await recordings({ [`narration.${extension}`]: null }),
    );
    expect(doc.audio.segments.map((segment) => segment.src)).toEqual([`narration.${extension}`]);
  });

  it('finds a recording with a # in its file name', async () => {
    const doc = await resolveAudioMapping(
      markdownToDoc(parseMarkdown('# Arrival\n\nWords.')),
      await recordings({ 'audio/take #1 arrival.mp3': 8 }),
    );
    expect(doc.audio.segments).toMatchObject([{ src: 'audio/take #1 arrival.mp3', duration: 8 }]);
  });

  it('reports a recording that is not there instead of playing another one', async () => {
    const doc = await resolveAudioMapping(
      markdownToDoc(parseMarkdown('# Other {[audio=missing.mp3]}\n\nWords.')),
      await recordings({ 'audio/other.mp3': 8 }),
    );
    expect(doc.audio.segments).toEqual([]);
    expect(doc.diagnostics).toMatchObject([
      { severity: 'warning', code: 'missing-asset', blockId: 'other' },
    ]);
    expect(doc.diagnostics![0].message).toContain('missing.mp3');
  });
});
