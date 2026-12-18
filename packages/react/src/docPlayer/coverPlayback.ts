import { useMemo } from 'react';
import { coverRepeatsLeadingBlock } from '@bendyline/squisq/doc';
import type { Doc, Layer } from '@bendyline/squisq/schemas';

/**
 * A plain document's first section is only its title and opening sentence,
 * the cover's own words. Draw that slide as the cover, rather than the cover
 * and then the same words again, small, as slide one. A cover carries no
 * header or footer, so that slide opts out of them too.
 */
export function useCoverPlaybackDoc(
  doc: Doc,
  coverLayers: Layer[] | null,
): { coverIsFirstSlide: boolean; playbackDoc: Doc } {
  const coverIsFirstSlide = !!coverLayers && coverRepeatsLeadingBlock(doc);
  const playbackDoc = useMemo((): Doc => {
    if (!coverIsFirstSlide || !coverLayers) return doc;
    const [first, ...rest] = doc.blocks;
    return {
      ...doc,
      blocks: [
        {
          ...first,
          template: undefined,
          autoTemplate: undefined,
          templateData: undefined,
          layers: coverLayers,
          useHeaderFooter: false,
        },
        ...rest,
      ],
    };
  }, [doc, coverIsFirstSlide, coverLayers]);
  return { coverIsFirstSlide, playbackDoc };
}

/** Where the slideshow stands, for {@link slideshowCounter}. */
export interface SlideshowCounterInput {
  /** The managed cover is a slide of its own in this slideshow. */
  separateCover: boolean;
  /** That cover is the slide on screen. */
  coverShown: boolean;
  /** The first block is drawn as the cover (`useCoverPlaybackDoc`). */
  coverIsFirstSlide: boolean;
  /** The block on screen. */
  index: number;
  /** How many blocks the slideshow has. */
  blocks: number;
}

/**
 * The slideshow counter's name or number for the slide on screen. The cover
 * is named "Cover" and the slides after it are numbered from 1, whether it is
 * a slide of its own or the first block drawn as it — as the document's
 * header/footer numbers them. Without a cover, the counter's own index serves.
 */
export function slideshowCounter({
  separateCover,
  coverShown,
  coverIsFirstSlide,
  index,
  blocks,
}: SlideshowCounterInput): {
  currentSlideLabel?: string;
  currentSlideNumber?: number;
  totalSlideNumber?: number;
} {
  if (separateCover) {
    return coverShown
      ? { currentSlideLabel: 'Cover', totalSlideNumber: blocks }
      : { currentSlideNumber: index + 1, totalSlideNumber: blocks };
  }
  if (!coverIsFirstSlide) return {};
  const totalSlideNumber = Math.max(0, blocks - 1);
  return index === 0
    ? { currentSlideLabel: 'Cover', totalSlideNumber }
    : { currentSlideNumber: index, totalSlideNumber };
}

/** The slide picker's label for block `index` (see {@link slideshowCounter}). */
export function slideshowBlockLabel(index: number, coverIsFirstSlide: boolean): string {
  if (!coverIsFirstSlide) return String(index + 1);
  return index === 0 ? 'Cover' : String(index);
}
