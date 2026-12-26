/** TextTool — click to place a text shape and type in it. */

import type { SceneTool } from './SceneTool';

export interface TextToolOptions {
  /** Add a text shape at `at` (viewport units); returns the id of its layer. */
  place: (at: { x: number; y: number }) => string;
}

export function createTextTool({ place }: TextToolOptions): SceneTool {
  let pressed = false;
  return {
    id: 'text',
    label: 'Text',
    cursor: 'text',
    shortcut: 't',

    onPointerDown(e) {
      pressed = e.button === 0;
    },

    // On release: the browser's own handling of the press would take the focus
    // back from a text field opened any earlier.
    onPointerUp(e, ctx) {
      if (!pressed) return;
      pressed = false;
      const rect = (e.currentTarget as Element).getBoundingClientRect();
      const id = place(ctx.screenToViewport(e.clientX - rect.left, e.clientY - rect.top));
      ctx.setActiveTool?.('select');
      ctx.beginTextEdit?.(id);
    },

    onPointerCancel() {
      pressed = false;
    },
  };
}
