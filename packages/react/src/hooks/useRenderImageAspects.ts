/**
 * useRenderImageAspects
 *
 * Offline render mode's wait for photo shapes. ImageLayer frames each cover
 * photo from its shape (core's `resolveImageFraming`: a standing portrait in a
 * 16:9 slide shown whole over a blurred copy of itself), and measures a photo
 * it has not seen. A capture host seeks and screenshots at once, so a slide's
 * first frame could catch its photo cropped about the centre, still being
 * measured. DocPlayer therefore publishes its render API only once every
 * cover photo the blocks (and the managed cover) show has been measured.
 *
 * Returns true when the render API may be published: outside render mode, for
 * a document with no cover photos (synchronously, as before), once the photos
 * are measured, and from then on while a changed document is measured again
 * (a capture host holds the API for the player's lifetime).
 *
 * Related files:
 * - react/src/utils/imageAspects.ts — `measureDocImageAspects`, the cache
 * - react/src/layers/ImageLayer.tsx — the framing
 * - react/src/DocPlayer.tsx — the only caller
 */

import { useEffect, useMemo, useState } from 'react';
import type { Block } from '@bendyline/squisq/schemas';
import { useMediaProvider, useResourcePolicy } from './MediaContext';
import { collectCoverImageSources, measureDocImageAspects } from '../utils/imageAspects';

export function useRenderImageAspects(
  renderMode: boolean,
  blocks: readonly Block[],
  coverBlock: Block | null,
  basePath: string,
): boolean {
  const provider = useMediaProvider();
  const policy = useResourcePolicy();
  const allBlocks = useMemo(
    () => (coverBlock ? [...blocks, coverBlock] : blocks),
    [blocks, coverBlock],
  );
  const hasPhotos = useMemo(
    () => renderMode && collectCoverImageSources(allBlocks).length > 0,
    [renderMode, allBlocks],
  );
  const [measuredFor, setMeasuredFor] = useState<readonly Block[] | null>(null);
  useEffect(() => {
    if (!hasPhotos) return;
    let current = true;
    void measureDocImageAspects(allBlocks, provider, basePath, policy).then(() => {
      if (current) setMeasuredFor(allBlocks);
    });
    return () => {
      current = false;
    };
  }, [hasPhotos, allBlocks, provider, basePath, policy]);
  return !hasPhotos || measuredFor !== null;
}
