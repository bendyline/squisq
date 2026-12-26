import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { mountImageNode } from './mountImageNode';
import { pointer } from './pointerGestures';

/** A loaded, selected 1200×600 picture drawn 300px wide. */
function mountSelectedImage() {
  const { container, editor } = mountImageNode('https://example.test/cat.jpg');
  const image = container.querySelector('img')!;
  Object.defineProperties(image, {
    naturalWidth: { configurable: true, value: 1200 },
    naturalHeight: { configurable: true, value: 600 },
  });
  image.getBoundingClientRect = () => new DOMRect(0, 0, 300, 150);
  fireEvent.load(image);
  act(() => {
    editor.commands.setNodeSelection(0);
  });
  return { editor, handle: screen.getByTestId('image-resize-handle') };
}

const imageAttrs = (editor: Editor) => editor.state.doc.firstChild!.attrs;

describe('image resize handle', () => {
  it('resizes with a finger, which never sends mouse events', () => {
    const { editor, handle } = mountSelectedImage();

    const down = pointer('pointerdown', handle, 300, 0);
    // Cancelled so the page neither scrolls nor turns the touch into a click.
    expect(down.defaultPrevented).toBe(true);
    pointer('pointermove', handle, 260, 0);
    pointer('pointermove', handle, 200, 0);
    expect(screen.getByText('200px')).toBeTruthy();
    expect(imageAttrs(editor).width).toBeNull();

    pointer('pointerup', handle, 200, 0);
    expect(imageAttrs(editor).width).toBe(200);
    expect(imageAttrs(editor).height).toBe(100);
  });

  it('resizes with a mouse and still blocks the mousedown that would start a node drag', () => {
    const { editor, handle } = mountSelectedImage();

    const down = pointer('pointerdown', handle, 300, 0, { pointerType: 'mouse' });
    // The compatibility mousedown has to follow, so pointerdown stays live…
    expect(down.defaultPrevented).toBe(false);
    // …and that mousedown is what gets cancelled.
    expect(fireEvent.mouseDown(handle)).toBe(false);
    pointer('pointermove', handle, 250, 0, { pointerType: 'mouse' });
    pointer('pointerup', handle, 250, 0, { pointerType: 'mouse' });
    expect(imageAttrs(editor).width).toBe(250);
    expect(imageAttrs(editor).height).toBe(125);
  });

  it('keeps the old size when the system cancels the touch', () => {
    const { editor, handle } = mountSelectedImage();

    pointer('pointerdown', handle, 300, 0);
    pointer('pointermove', handle, 150, 0);
    expect(screen.getByText('150px')).toBeTruthy();
    pointer('pointercancel', handle, 0, 0);
    expect(imageAttrs(editor).width).toBeNull();
    expect(screen.queryByText(/px$/)).toBeNull();

    // The cancelled gesture is over: later moves no longer resize.
    pointer('pointermove', handle, 100, 0);
    expect(screen.queryByText(/px$/)).toBeNull();
  });

  it('marks the grip as running its own touch drag', () => {
    const { handle } = mountSelectedImage();
    expect(handle.hasAttribute('data-squisq-touch-drag')).toBe(true);
  });
});
