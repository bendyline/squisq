import type { Block } from '../schemas/Doc.js';
import { extractEmbeddedVideos } from './templateInputs.js';

/**
 * A summary's slides with each section's videos on the first of them only. The
 * slides that replace a section all carry its videos, each playing on from the
 * slide before; read as a page, a dashboard or text, a video belongs there once.
 */
export function withoutRepeatedVideos(slides: Block[]): Block[] {
  const shown = new Map<string, Set<string>>();
  return slides.map((slide) => {
    const { sourceBlockId, contents } = slide;
    if (!sourceBlockId || !contents) return slide;
    const before = shown.get(sourceBlockId) ?? new Set<string>();
    const kept = contents.filter((node) => {
      const videos = extractEmbeddedVideos([node]);
      return videos.length === 0 || videos.some(({ src }) => !before.has(src));
    });
    shown.set(
      sourceBlockId,
      new Set([...before, ...extractEmbeddedVideos(contents).map(({ src }) => src)]),
    );
    return kept.length === contents.length ? slide : { ...slide, contents: kept };
  });
}
