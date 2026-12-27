/**
 * The Write view's image node with an attached SVG: it shows core's
 * sanitized, sized re-serialization of the file (so a viewBox-only SVG no
 * longer collapses to nothing), offers no Edit (the raster editor cannot save
 * an SVG back), and says so when the file is not a usable SVG.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mountImageNode, resolveFrom } from './mountImageNode';

const LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60" onload="alert(1)"><script>alert(2)</script><rect width="120" height="60"/></svg>';

function dataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function decode(src: string): string {
  return Buffer.from(src.slice(src.indexOf(',') + 1), 'base64').toString('utf8');
}

it('resolves a stored picture whose name starts with http', async () => {
  const { container } = mountImageNode(
    'http-flow.png',
    resolveFrom({ 'http-flow.png': 'blob:stored' }),
  );
  await waitFor(() =>
    expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:stored'),
  );
});

describe('ImageNodeView with an attached SVG', () => {
  it('shows core’s sanitized, sized markup and offers no Edit', async () => {
    const { container } = mountImageNode(
      'media/logo.svg',
      resolveFrom({ 'media/logo.svg': dataUrl(LOGO) }),
    );
    const img = await waitFor(() => {
      const found = container.querySelector('img');
      expect(found?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;base64,/);
      return found!;
    });
    const markup = decode(img.getAttribute('src')!);
    expect(markup).not.toContain('script');
    expect(markup).not.toContain('onload');
    expect(markup).toContain('width="120" height="60"');
    fireEvent.load(img);
    fireEvent.mouseEnter(container.querySelector('figure') as HTMLElement);
    expect(screen.queryByTestId('image-edit-affordance')).toBeNull();
  });

  it('reports a file that is not a usable SVG as unavailable', async () => {
    const { container } = mountImageNode(
      'media/broken.svg',
      resolveFrom({ 'media/broken.svg': dataUrl('<div>not svg</div>') }),
    );
    await waitFor(() =>
      expect(container.querySelector('[data-image-state]')?.getAttribute('data-image-state')).toBe(
        'error',
      ),
    );
    expect(container.textContent).toContain('Image unavailable');
  });
});
