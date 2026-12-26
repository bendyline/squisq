import { describe, it } from 'mocha';
import { expect } from 'chai';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Block, Doc } from '@bendyline/squisq/schemas';
import { docChapters } from '@bendyline/squisq/timing';
import { readInput } from '../util/readInput.js';
import { blocksOnRecordingClock } from '../util/recordingClock.js';
import { toSlideshowDoc } from '../util/slideshowDoc.js';
import { useTempDir } from './helpers.js';

describe('a document with a recording for each section', () => {
  let dir = '';
  useTempDir('squisq-recordings-', (path) => (dir = path));

  /** Chapter and caption times of the video made from `sections`, each with its recording's length. */
  async function times(sections: [title: string, text: string, recorded?: number][]) {
    let markdown = '';
    for (const [title, text, recorded] of sections) {
      const file = `${title.toLowerCase()}.mp3`;
      markdown += `# ${title}${recorded ? ` {[audio=${file}]}` : ''}\n\n${text}\n\n`;
      if (!recorded) continue;
      await writeFile(join(dir, file), Buffer.from([1]));
      const timing = { duration: recorded, bookmarks: [], sourceText: '' };
      await writeFile(join(dir, `${file}.timing.json`), JSON.stringify(timing));
    }
    await writeFile(join(dir, 'story.md'), markdown);
    const input = await readInput(join(dir, 'story.md'));
    const slides = await toSlideshowDoc(input.doc, input.container);
    return {
      duration: slides.duration,
      chapters: docChapters(blocksOnRecordingClock(slides)).map((c) => [c.startTime, c.title]),
      captions: slides.captions?.phrases.map((p) => [p.startTime, p.endTime, p.text]),
    };
  }

  it('starts chapters and captions with the recordings, not at reading speed', async () => {
    const story = await times([
      ['Tides', 'High water.', 14],
      ['Boats', 'Low water.', 12],
      ['Epilogue', 'The end.'],
    ]);
    expect(story).to.deep.equal({
      duration: 26,
      chapters: [
        [0, 'Tides'],
        [14, 'Boats'],
      ],
      captions: [
        [0, 14, 'High water.'],
        [14, 20, 'Low water.'],
        [20, 26, 'The end.'],
      ],
    });
  });

  it('gives a section between two recordings its reading time', async () => {
    const story = await times([
      ['Tides', 'High water.', 3.5],
      ['Birds', 'Some words here.'],
      ['Boats', 'Low water.', 12],
    ]);
    expect(story.duration).to.equal(18.5);
    expect(story.captions).to.deep.equal([
      [0, 3.5, 'High water.'],
      [3.5, 6.5, 'Some words here.'],
      [6.5, 18.5, 'Low water.'],
    ]);
  });
});

describe('blocksOnRecordingClock', () => {
  it('leaves slides that are layers already at their own times, as the player does', () => {
    const slide = (id: string, startTime: number, duration: number): Block => ({
      id,
      title: id,
      startTime,
      duration,
      audioSegment: 0,
      layers: [],
    });
    const doc: Doc = {
      articleId: 'finished',
      duration: 46,
      blocks: [slide('tides', 0, 14), slide('boats', 14, 28), slide('end', 42, 4)],
      audio: { segments: [{ name: 'one', src: 'one.mp3', startTime: 0, duration: 46 }] },
    };
    expect(docChapters(blocksOnRecordingClock(doc)).map((c) => c.startTime)).to.deep.equal([
      0, 14, 42,
    ]);
  });
});
