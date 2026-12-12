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
