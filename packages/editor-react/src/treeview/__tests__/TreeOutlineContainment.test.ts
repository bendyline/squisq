/**
 * BUG A regression: the tree outline mounts a real rename `<input>` inside a
 * ProseMirror widget decoration. Without containment on the widget host, the
 * browser/IME `beforeinput` / `paste` / `composition*` stream that originates
 * in that field reaches ProseMirror's handlers on `view.dom` and is ALSO
 * interpreted as text insertion at the document selection — the user renames
 * a tree node and the characters land in the document.
 *
 * jsdom never turns these events into an edit, so the document would stay the
 * same even with the bug. The test asserts that they never reach the editor's
 * DOM, which is what the browser bug needs.
 */

import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { markdownToTiptap } from '../../tiptapBridge';
import { TreeViewExtension } from '../TreeViewExtension';

/**
 * Hardcoded ON PURPOSE — see the note in fenceWidgets/__tests__/
 * fenceWidgetHost.test.ts. Deriving these from FENCE_WIDGET_CONTAINED_EVENTS
 * makes the test tautological against a shrunk constant.
 */
const CONTAINED_EVENTS = [
  'beforeinput',
  'input',
  'paste',
  'cut',
  'compositionstart',
  'compositionupdate',
  'compositionend',
  'change',
  'pointerdown',
  'mousedown',
  'keydown',
  'keyup',
];

const TREE = ['src/', '├── a.ts', '└── sub/', '    └── b.ts'].join('\n');

let editors: Editor[] = [];

function makeEditor(md: string): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: [StarterKit.configure({ heading: false }), TreeViewExtension],
    content: markdownToTiptap(md),
  });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  for (const e of editors) e.destroy();
  editors = [];
  document.body.innerHTML = '';
});

async function renameInputOf(editor: Editor): Promise<HTMLInputElement> {
  const root = editor.view.dom.parentElement ?? editor.view.dom;
  return await vi.waitFor(() => {
    const input = root.querySelector<HTMLInputElement>('input.squisq-tree-label');
    expect(input).not.toBeNull();
    return input!;
  });
}

describe('tree rename input containment (BUG A)', () => {
  it('mounts a rename input inside the widget host', async () => {
    const editor = makeEditor('```\n' + TREE + '\n```\n');
    const input = await renameInputOf(editor);
    expect(input.closest('.squisq-tree-widget-host')).not.toBeNull();
  });

  it('does not leak typing, paste, IME, pointer or key events to the editor DOM', async () => {
    const editor = makeEditor('```\n' + TREE + '\n```\n');
    const input = await renameInputOf(editor);

    const escaped: string[] = [];
    for (const name of CONTAINED_EVENTS) {
      editor.view.dom.addEventListener(name, () => escaped.push(name));
    }

    for (const name of CONTAINED_EVENTS) {
      input.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));
    }

    expect(escaped).toEqual([]);
  });
});
