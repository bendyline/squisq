import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransitionFields } from '../headingTransition';
import { TransitionPicker } from '../TransitionPicker';

afterEach(cleanup);

function openPicker(value: TransitionFields) {
  const onChange = vi.fn<(next: TransitionFields) => void>();
  render(<TransitionPicker value={value} onChange={onChange} />);
  fireEvent.click(screen.getAllByRole('button')[0]!);
  return onChange;
}

const pick = (label: string) => fireEvent.click(screen.getByRole('menuitemradio', { name: label }));

it('closes on a press in a block that keeps its presses to itself', () => {
  openPicker({ type: 'push', direction: 'left', duration: '' });
  const block = document.body.appendChild(document.createElement('div'));
  for (const type of ['pointerdown', 'mousedown']) {
    block.addEventListener(type, (event) => event.stopPropagation());
  }
  fireEvent.pointerDown(block);
  fireEvent.mouseDown(block);
  block.remove();
  expect(screen.queryByRole('menuitemradio', { name: 'Push' })).toBeNull();
});

describe('<TransitionPicker> directions', () => {
  it('offers the direction of Blinds and keeps the one it has', () => {
    const onChange = openPicker({ type: 'blinds', direction: 'vertical', duration: '' });
    expect(screen.getByRole('button', { name: 'Horizontal' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Vertical' })).toBeTruthy();
    pick('Blinds');
    expect(onChange).toHaveBeenLastCalledWith({
      type: 'blinds',
      direction: 'vertical',
      duration: '',
    });
  });

  it('drops a direction the new transition does not take', () => {
    const onChange = openPicker({ type: 'push', direction: 'left', duration: '2' });
    pick('Blinds');
    expect(onChange).toHaveBeenLastCalledWith({ type: 'blinds', direction: '', duration: '2' });
  });
});

describe('<TransitionPicker> spellings', () => {
  it('recognises the spellings core accepts', () => {
    const onChange = openPicker({ type: 'Push', direction: 'L', duration: '1500ms' });
    expect(screen.getByRole('menuitemradio', { name: 'Push', checked: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Left' }).className).toContain('--selected');
    expect(screen.getByRole<HTMLInputElement>('spinbutton').value).toBe('1.5');
    pick('Cover');
    expect(onChange).toHaveBeenLastCalledWith({
      type: 'cover',
      direction: 'left',
      duration: '1500ms',
    });
  });
});
