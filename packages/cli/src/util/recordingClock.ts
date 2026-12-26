/**
 * recordingClock: the times of the slides in a document whose sections each
 * have a recording. The video folds away slides too short to read, and a
 * document that comes with its audio can still be timed at reading speed.
 */

import type { Block, Doc, DocBlock } from '@bendyline/squisq/schemas';
import { expandDocBlocks, flattenRenderableBlocks, isTemplateBlock } from '@bendyline/squisq/doc';

/** The blocks of a slideshow doc at the times the video shows them; slides it folds away are left out. */
export function blocksOnRecordingClock(doc: Doc): Block[] {
  const audioSegments = doc.audio.segments;
  const blocks = flattenRenderableBlocks(doc.blocks) as DocBlock[];
  // The player moves templates only: slides that are layers already keep their own times.
  if (audioSegments.length === 0 || !blocks.some(isTemplateBlock)) return doc.blocks;
  const shown = new Map(
    expandDocBlocks(blocks, {
      audioSegments,
      customTemplates: doc.customTemplates,
      persistentLayers: false,
    }).map((block) => [block.id, block]),
  );
  return (blocks as Block[]).flatMap((block) => {
    const timed = shown.get(block.id);
    if (!timed) return [];
    const { startTime, duration } = timed;
    return [{ ...block, startTime, duration, children: undefined }];
  });
}
