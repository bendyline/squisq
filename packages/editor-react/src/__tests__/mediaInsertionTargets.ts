/** Editor stand-ins for the `mediaInsertion` tests. */
import { vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import type { MediaInsertionTarget } from '../mediaInsertion';

export function wysiwygTarget(editor: Editor): MediaInsertionTarget {
  return {
    activeView: 'wysiwyg',
    tiptapEditor: editor,
    monacoEditor: null,
    appendMarkdown: vi.fn(),
  };
}

/** Just enough of a Monaco editor for an insertion over `lines`; `edits` collects what it writes. */
export function fakeMonaco(lines: string[], line: number, column: number) {
  const edits: string[] = [];
  const selection = {
    startLineNumber: line,
    startColumn: column,
    endLineNumber: line,
    endColumn: column,
  };
  const monaco = {
    getSelection: () => selection,
    getModel: () => ({
      getLineContent: (n: number) => lines[n - 1] ?? '',
      getLineCount: () => lines.length,
    }),
    executeEdits: (_source: string, ops: Array<{ text: string }>) => {
      edits.push(...ops.map((op) => op.text));
      return true;
    },
    focus: () => undefined,
  } as unknown as MediaInsertionTarget['monacoEditor'];
  const target: MediaInsertionTarget = {
    activeView: 'raw',
    tiptapEditor: null,
    monacoEditor: monaco,
    appendMarkdown: vi.fn(),
  };
  return { monaco, target, edits };
}
