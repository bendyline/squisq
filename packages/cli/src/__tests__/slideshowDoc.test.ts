import { describe, it } from 'mocha';
import { expect } from 'chai';
import { markdownToDoc, materializeBlockLayers } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import type { Doc } from '@bendyline/squisq/schemas';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { docChapters } from '@bendyline/squisq/timing';
import { toSlideshowDoc } from '../util/slideshowDoc.js';

const container = new MemoryContentContainer();

/** Every word a document's slides draw. */
function drawnText(doc: Doc): string {
  const layers = doc.blocks.flatMap((block, blockIndex) => [
    ...materializeBlockLayers(block, { blockIndex, totalBlocks: doc.blocks.length }).layers,
  ]);
  return JSON.stringify(layers);
}

describe('toSlideshowDoc', () => {
  it('keeps the body text of untagged sections on their slides', async () => {
    const doc = markdownToDoc(
      parseMarkdown('# Harbor\n\nIntro sentence.\n\n## Tides\n\nThe pilings are sound.'),
    );
    const slides = await toSlideshowDoc(doc, container);

    const text = drawnText(slides);
    expect(text).to.contain('Intro sentence.');
    expect(text).to.contain('The pilings are sound.');
    // The projection's placeholder clock is not a sound file.
    expect(slides.audio.segments).to.deep.equal([]);
    expect(docChapters(slides)).to.deep.equal(docChapters(doc));
    expect(await toSlideshowDoc(slides, container), 'projects once').to.equal(slides);
  });

  it('draws a document that has no headings', async () => {
    const doc = markdownToDoc(parseMarkdown('Just a paragraph.'));
    expect(drawnText(await toSlideshowDoc(doc, container))).to.contain('Just a paragraph.');
  });

  it('runs until the narration ends', async () => {
    const doc = markdownToDoc(parseMarkdown('# Harbor\n\nShort.'));
    const segments = [{ src: 'voice.mp3', name: 'Harbor', duration: 40, startTime: 0 }];
    const slides = await toSlideshowDoc({ ...doc, audio: { segments } }, container);
    expect(slides.duration).to.equal(40);
    expect(slides.audio.segments).to.deep.equal(segments);
  });

  it('leaves hand-made slides alone', async () => {
    const doc: Doc = {
      articleId: 'layers',
      duration: 2,
      blocks: [{ id: 'a', startTime: 0, duration: 2, audioSegment: 0, layers: [] }],
      audio: { segments: [] },
    };
    expect(await toSlideshowDoc(doc, container)).to.equal(doc);
  });
});
