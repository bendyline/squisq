import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ImageViewer } from '../ImageViewer';
import { pointer } from './pointerGestures';

afterEach(cleanup);

/** A 4000 × 3000 picture in an 800 × 600 frame. */
function openViewer() {
  const { container } = render(<ImageViewer src="blob:photo" />);
  const stage = container.querySelector<HTMLElement>('.squisq-image-viewer-stage')!;
  Object.defineProperties(stage, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  const img = container.querySelector('img')!;
  Object.defineProperties(img, { naturalWidth: { value: 4000 }, naturalHeight: { value: 3000 } });
  fireEvent.load(img);
  return { stage, img };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('ImageViewer', () => {
  it('shows a zoomed picture past the frame, in its own shape', () => {
    const { img } = openViewer();
    expect(img.style.width).toBe('800px');
    click('100%');
    const { width, height, maxWidth, maxHeight } = img.style;
    expect([width, height, maxWidth, maxHeight]).toEqual(['4000px', '3000px', 'none', 'none']);
  });

  it.each(['touch', 'mouse'])('moves a zoomed picture with a %s', (pointerType) => {
    const { stage, img } = openViewer();
    click('100%');
    expect(stage.style.cursor).toBe('grab');
    pointer('pointerdown', stage, 400, 300, { pointerType });
    expect(stage.style.cursor).toBe('grabbing');
    pointer('pointermove', stage, 320, 310, { pointerType });
    pointer('pointerup', stage, 320, 310, { pointerType });
    expect(stage.style.cursor).toBe('grab');
    pointer('pointermove', stage, 0, 0, { pointerType });
    expect(img.style.transform).toBe('translate(-80px, 10px)');
  });

  it('centers the picture again once it fits', () => {
    const { stage, img } = openViewer();
    click('Zoom in');
    pointer('pointerdown', stage, 400, 300);
    pointer('pointermove', stage, 800, 500);
    pointer('pointerup', stage, 800, 500);
    click('Zoom out');
    click('Zoom out');
    expect(img.style.transform).toBe('translate(0px, 0px)');
  });

  it('stops saying that it loads when the picture cannot be loaded', () => {
    const { container } = render(<ImageViewer src="missing.png" />);
    expect(container.textContent).toContain('Loading…');
    fireEvent.error(container.querySelector('img')!);
    expect(container.textContent).toContain('Failed to load image');
    expect(container.textContent).not.toContain('Loading…');
  });
});
