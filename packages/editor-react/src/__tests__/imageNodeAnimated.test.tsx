/**
 * The Write view's image node: an animated GIF gets play/pause controls and
 * loses the Edit affordance (the raster editor would save one still frame
 * back over the animation); a still image keeps Edit and gets no controls.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { mountImageNode, resolveFrom } from './mountImageNode';

function gifDataUrl(frames: number): string {
  const bytes: number[] = [...'GIF89a'].map((c) => c.charCodeAt(0));
  bytes.push(1, 0, 1, 0, 0, 0, 0);
  bytes.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  for (let i = 0; i < frames; i++) {
    bytes.push(0x21, 0xf9, 4, 0, 10, 0, 0, 0);
    bytes.push(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0);
  }
  bytes.push(0x3b);
  return `data:image/gif;base64,${Buffer.from(bytes).toString('base64')}`;
}

describe('ImageNodeView with animated images', () => {
  it('shows playback controls and hides Edit for an animated GIF', async () => {
    const { container } = mountImageNode(
      'media/party.gif',
      resolveFrom({ 'media/party.gif': gifDataUrl(3) }),
    );
    await waitFor(() => expect(container.querySelector('img')?.src).toMatch(/^data:/));
    fireEvent.load(container.querySelector('img')!);
    await screen.findByRole('button', { name: 'Pause animation' });
    const figure = container.querySelector('figure') as HTMLElement;
    fireEvent.mouseEnter(figure);
    expect(screen.queryByTestId('image-edit-affordance')).toBeNull();
  });

  it('keeps Edit and adds no controls for a single-frame GIF', async () => {
    const { container } = mountImageNode(
      'media/logo.gif',
      resolveFrom({ 'media/logo.gif': gifDataUrl(1) }),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    fireEvent.load(container.querySelector('img')!);
    fireEvent.mouseEnter(container.querySelector('figure') as HTMLElement);
    expect(screen.getByTestId('image-edit-affordance')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /animation/ })).toBeNull();
  });
});
