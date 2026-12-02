/**
 * @vitest-environment jsdom
 *
 * A drawing or layout still exactly as Insert left it is no slide in the Use
 * views: the slideshow spent a whole slide on the word "Drawing" or "Layout",
 * as an exported deck already did not. The Write view's rail keeps it, a
 * preview of what the author just inserted.
 */
import { describe, expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { usePreviewProjection } from '../usePreviewProjection';

const doc = markdownToDoc(
  parseMarkdown(
    [
      '# Offsite plan',
      '',
      'Two days by the water.',
      '',
      '## Room sketch',
      '',
      'How the room is laid out.',
      '',
      '### Drawing {[drawing]}',
      '',
      '### Layout {[layout]}',
      '',
      '####  {#text-1} {[text x=360 y=380 width=1200 height=320 fontSize=64 fontWeight=bold align=center valign=middle]}',
      '',
      'Layout',
      '',
      '## Wrap-up',
      '',
      'See you there.',
    ].join('\n'),
  ),
);

async function slideIds(omit?: boolean): Promise<string[]> {
  const { result } = renderHook(() =>
    usePreviewProjection(doc, '', null, undefined, undefined, omit),
  );
  await waitFor(() => expect(result.current).not.toBeNull());
  return result.current!.playerDoc.blocks.map((block) => block.sourceBlockId ?? block.id);
}

describe('usePreviewProjection — untouched scene placeholders', () => {
  it('leaves them out when asked, as the slideshow asks', async () => {
    const ids = await slideIds(true);
    expect(ids).not.toContain('drawing');
    expect(ids).not.toContain('layout');
    expect(ids).toEqual(expect.arrayContaining(['room-sketch', 'wrap-up']));
  });

  it('keeps them by default, for the Write view’s rail', async () => {
    expect(await slideIds()).toEqual(expect.arrayContaining(['drawing', 'layout']));
  });
});
