import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { DropZoneOverlay } from '../DropZoneOverlay';

afterEach(cleanup);

it('keeps a zone highlighted while the pointer is over its icon or text', () => {
  const { container } = render(
    <DropZoneOverlay
      dragContentType="mixed"
      hasMediaProvider
      zoneProps={() => ({ onDragOver: () => {}, onDrop: () => {} })}
    />,
  );
  const zone = container.querySelector<HTMLElement>('.squisq-drop-zone--insert')!;
  const label = zone.querySelector('.squisq-drop-zone-label')!;
  const isActive = () => zone.classList.contains('squisq-drop-zone--active');

  fireEvent.dragEnter(zone);
  fireEvent.dragEnter(label);
  fireEvent.dragLeave(zone);
  expect(isActive()).toBe(true);
  fireEvent.dragLeave(label);
  expect(isActive()).toBe(false);
});
