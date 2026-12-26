/** A summary style that replaces a section keeps the sound and the videos the author put there. */

import { describe, expect, it } from 'vitest';
import { applyTransform } from '../transform/applyTransform.js';
import { sectionClipsOnSlide } from '../transform/sectionClips.js';
import { buildPreviewDoc } from '../doc/buildPreviewDoc.js';
import { flattenBlocks, markdownToDoc } from '../doc/markdownToDoc.js';
import { materializeBlockLayers } from '../doc/materializeBlockLayers.js';
import { materializeDashboard } from '../doc/dashboard/materializeDashboard.js';
import { materializePageSections } from '../doc/page/materializePageSection.js';
import { docToMarkdown } from '../doc/docToMarkdown.js';
import { readableDoc } from '../doc/readableDoc.js';
import { parseMarkdown, stringifyMarkdown } from '../markdown/index.js';
import { resolveMediaSchedule, type MediaScheduleOptions } from '../schemas/Media.js';
import { DEFAULT_THEME } from '../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';
import type { Block, Doc, VideoLayer } from '../schemas/Doc.js';
import type { MediaClip } from '../schemas/Media.js';

/** The styles that put highlights in a section's place. */
const REPLACING = ['documentary', 'magazine', 'data-driven', 'narrative'];

const words = (word: string, count = 40) => `${word} `.repeat(count).trim();

/** Every style replaces "Growth": it holds the document's only figure, date and quote. */
const story = (clip: string, body = `Revenue grew 45% in 2019. ${words('two', 60)}.`) =>
  markdownToDoc(
    parseMarkdown(
      [
        '# Our year',
        'Intro words for the whole story go here now.',
        '## Start',
        words('one'),
        '## Growth',
        clip,
        body,
        '## End',
        words('three'),
      ].join('\n\n'),
    ),
  );

const section = (doc: Doc, id: string): Block =>
  flattenBlocks(doc.blocks).find((b) => b.id === id)!;
const slidesOf = (doc: Doc, id: string): Block[] =>
  doc.blocks.filter((slide) => slide.sourceBlockId === id);
const played = (doc: Doc, options?: MediaScheduleOptions) =>
  resolveMediaSchedule(buildPreviewDoc(doc), options).map((clip) => ({
    src: clip.src,
    from: clip.absoluteStart,
    seconds: clip.absoluteEnd - clip.absoluteStart,
    sourceIn: clip.sourceIn,
  }));

describe.each(REPLACING)('a timed clip in the %s style', (style) => {
  it('starts with the slide in place of its section and plays as long as it did there', () => {
    const doc = story('{[audio src=growth.mp3]}');
    const growth = section(doc, 'growth');
    const out = applyTransform(doc, style).doc;
    const [first] = slidesOf(out, 'growth');
    expect(first, 'the section is replaced').toBeDefined();
    expect(out.blocks.some((slide) => slide.id === 'growth')).toBe(false);
    expect(played(out)).toEqual([
      {
        src: 'growth.mp3',
        from: expect.closeTo(first.startTime),
        seconds: expect.closeTo(growth.duration),
        sourceIn: 0,
      },
    ]);
  });

  it('keeps its delay, its in and out points and its way past the section', () => {
    const cut = played(
      applyTransform(story('{[video src=a.mp4 startAt=2 clipStart=1 clipEnd=9]}'), style).doc,
    );
    expect(cut).toMatchObject([{ src: 'a.mp4', seconds: 8, sourceIn: 1 }]);

    const out = applyTransform(story('{[audio src=b.mp3 spillover=true clipEnd=300]}'), style).doc;
    expect(played(out)).toMatchObject([
      { from: slidesOf(out, 'growth')[0].startTime, seconds: 300 },
    ]);
  });

  it('stops with its own file when that is shorter', () => {
    const out = applyTransform(story('{[audio src=growth.mp3]}'), style).doc;
    expect(played(out, { intrinsicDuration: () => 5 })).toMatchObject([{ seconds: 5 }]);
  });

  it('leaves the clips of the sections it keeps as they are', () => {
    const doc = story('');
    section(doc, 'end').media = [
      { id: 'end-clip', src: 'end.mp3', kind: 'audio', startAt: 1, anchor: 'block' },
    ];
    const out = applyTransform(doc, style).doc;
    expect(section(out, 'end').media).toEqual(section(doc, 'end').media);
    expect(played(out)).toHaveLength(1);
  });

  it('writes the clip once when the slides are saved as Markdown', () => {
    const out = applyTransform(story('{[audio src=growth.mp3]}'), style).doc;
    const markdown = stringifyMarkdown(docToMarkdown(readableDoc(out)));
    expect(markdown.match(/growth\.mp3/g)).toHaveLength(1);
    expect(markdown.indexOf('growth.mp3')).toBeGreaterThan(markdown.indexOf('## Start'));
  });
});

describe('the slides of a section with a clip', () => {
  /** "45%" is spoken well into the section. */
  const late = (clip: string) =>
    story(clip, `${words('zero', 30)}. Revenue grew 45% in 2019. ${words('two', 60)}.`);

  it.each([...REPLACING, 'minimal'])('start with the section in the %s style', (style) => {
    for (const clip of ['{[audio src=growth.mp3]}', '<video src="talk.mp4"></video>']) {
      const doc = late(clip);
      const growth = section(doc, 'growth');
      const out = applyTransform(doc, style).doc;
      const slides = slidesOf(out, 'growth');
      expect(slides[0].startTime).toBeCloseTo(growth.startTime);
      const last = slides[slides.length - 1];
      expect(last.startTime + last.duration).toBeCloseTo(growth.startTime + growth.duration);
      if (slides[0].template === 'sectionHeader') expect(slides[0].duration).toBeCloseTo(3);
    }
  });

  it.each(REPLACING)('start where their words are without one in the %s style', (style) => {
    const doc = late('');
    const [first] = slidesOf(applyTransform(doc, style).doc, 'growth');
    expect(first.startTime).toBeGreaterThan(section(doc, 'growth').startTime + 1);
  });

  it.each(REPLACING)('stay with a recorded voice in the %s style', (style) => {
    const narrated = (clip: string): Doc => ({
      ...late(clip),
      audio: { segments: [{ name: 'take', src: 'take.mp3', startTime: 0, duration: 60 }] },
    });
    const times = (doc: Doc) =>
      slidesOf(applyTransform(doc, style).doc, 'growth').map(({ startTime }) => startTime);
    expect(times(narrated('{[audio src=growth.mp3]}'))).toEqual(times(narrated('')));
  });
});

it.each([false, true])('plays a clip inside a drawing once (narrated: %s)', (narrated) => {
  const doc = story('');
  const start = section(doc, 'start');
  const clip: MediaClip = { id: 'c', src: 'part.mp3', kind: 'audio', startAt: 0, anchor: 'block' };
  start.template = 'layout';
  start.children = [
    { ...start, id: 'part', template: 'content', children: undefined, media: [clip] },
  ];
  if (narrated)
    doc.audio = { segments: [{ name: 'take', src: 'take.mp3', startTime: 0, duration: 60 }] };
  const out = applyTransform(doc, 'documentary').doc;
  expect(played(out).filter(({ src }) => src === 'part.mp3')).toHaveLength(1);
});

const videosOn = (slide: Block, index: number, total: number): VideoLayer[] =>
  materializeBlockLayers(slide, {
    theme: DEFAULT_THEME,
    viewport: VIEWPORT_PRESETS.landscape,
    blockIndex: index,
    totalBlocks: total,
  }).layers.filter((layer): layer is VideoLayer => layer.type === 'video');

describe.each([...REPLACING, 'minimal'])('a video in the text in the %s style', (style) => {
  it.each([
    ['![A talk](talk.mp4)'],
    ['<video src="talk.mp4" controls></video>'],
    ['<video controls><source src="talk.mp4" type="video/mp4"></video>'],
  ])('plays through on the slides in place of its section: %s', (video) => {
    const out = buildPreviewDoc(applyTransform(story(video), style).doc);
    const slides = out.blocks.filter((slide) => slide.sourceBlockId === 'growth');
    expect(slides.length).toBeGreaterThan(0);
    const { startTime } = slides[0];
    for (const slide of slides) {
      const videos = videosOn(slide, out.blocks.indexOf(slide), out.blocks.length);
      expect(videos.map(({ content }) => content.src)).toEqual(['talk.mp4']);
      expect(videos[0].content.clipStart ?? 0).toBeCloseTo(slide.startTime - startTime, 2);
    }
  });

  it('is on a page, on a dashboard and in saved Markdown once', () => {
    const out = applyTransform(story('<video src="talk.mp4" controls></video>'), style).doc;
    const page = materializePageSections(out).map(({ section }) => section);
    expect(JSON.stringify(page).match(/"src":"talk\.mp4"/g)).toHaveLength(1);
    const dashboard = JSON.stringify(materializeDashboard(out).cells.map(({ layers }) => layers));
    expect(dashboard.match(/"src":"talk\.mp4"/g)).toHaveLength(1);
    const markdown = stringifyMarkdown(docToMarkdown(readableDoc(out)));
    expect(markdown.match(/talk\.mp4/g)).toHaveLength(1);
    expect(markdown).toMatch(/45%/);
  });

  it('comes along from the template of the section', () => {
    const doc = story('');
    const growth = section(doc, 'growth');
    growth.template = 'videoWithCaption';
    growth.templateOverrides = { videoSrc: 'talk.mp4', clipStart: '2', clipEnd: '9' };
    const out = buildPreviewDoc(applyTransform(doc, style).doc);
    const [first] = out.blocks.filter((slide) => slide.sourceBlockId === 'growth');
    const [video] = videosOn(first, out.blocks.indexOf(first), out.blocks.length);
    expect(video?.content).toMatchObject({ src: 'talk.mp4', clipStart: 2, clipEnd: 9 });
  });

  it('shows an online video once', () => {
    const out = buildPreviewDoc(
      applyTransform(story('[A talk](https://www.youtube.com/watch?v=dQw4w9WgXcQ)'), style).doc,
    );
    const embeds = out.blocks.flatMap((slide, blockIndex) =>
      materializeBlockLayers(slide, {
        theme: DEFAULT_THEME,
        viewport: VIEWPORT_PRESETS.landscape,
        blockIndex,
        totalBlocks: out.blocks.length,
      }).layers.filter((layer) => layer.type === 'videoEmbed'),
    );
    expect(embeds).toHaveLength(1);
  });
});

it.each(['documentary', 'magazine'])(
  'needs no other picture on its slides in the %s style',
  (style) => {
    const doc = story('![A talk](talk.mp4)', `Revenue grew 45% in 2019. ${words('two', 60)}.`);
    const images = [{ src: 'a.jpg' }, { src: 'b.jpg' }];
    const out = applyTransform(doc, style, { images }).doc;
    for (const slide of slidesOf(out, 'growth')) {
      expect(slide.template).not.toBe('imageWithCaption');
      expect(slide).not.toHaveProperty('accentImage.src');
    }
  },
);

describe('a clip taken along to another slide', () => {
  const clip: MediaClip = { id: 'c', src: 'c.mp3', kind: 'audio', startAt: 0, anchor: 'block' };
  const onSlide = (more: Partial<MediaClip>) =>
    sectionClipsOnSlide([{ ...clip, ...more }], { start: 10, end: 20 }, 10)[0];

  it('plays to the end of its section when its length is unknown', () => {
    expect(onSlide({ spillover: true }).clipEnd).toBe(10);
    expect(onSlide({}).clipEnd).toBe(10);
  });

  it('plays for the length of its section also when parts of it are cut out', () => {
    expect(onSlide({ edits: { cuts: [{ start: 2, end: 5 }] } }).clipEnd).toBe(13);
  });
});
