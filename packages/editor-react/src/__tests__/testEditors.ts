/** Tiptap editors for tests: each one goes away with its test. */
import { afterEach } from 'vitest';
import { Editor, type Extensions } from '@tiptap/core';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';

const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

/** Destroys `editor` after the current test, once the test file's own `afterEach` hooks ran. */
export function trackEditor(editor: Editor): Editor {
  editors.push(editor);
  return editor;
}

/** The Markdown an editor with `extensions` writes back for `md`. */
export function throughEditor(md: string, extensions: Extensions): string {
  const editor = new Editor({ extensions, content: markdownToTiptap(md) });
  const out = tiptapToMarkdown(editor.getHTML());
  editor.destroy();
  return out;
}
