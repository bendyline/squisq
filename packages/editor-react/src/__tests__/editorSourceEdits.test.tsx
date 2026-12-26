/**
 * The undoable source-edit actions, in Source view.
 *
 * Monaco's `setValue` clears its undo stack, so these actions must edit the
 * model in place between undo stops — including `replaceAll`, which version
 * reverts and host-applied rewrites (an AI review "Apply") go through.
 */
import { describe, expect, it } from 'vitest';
import { act } from '@testing-library/react';
import type { EditorContextValue } from '../EditorContext';
import { captureEditorContext } from './captureEditorContext';

type MonacoDouble = Parameters<EditorContextValue['setMonacoEditor']>[0];

interface RecordedEdit {
  source: string;
  ops: Array<{
    range: {
      startLineNumber: number;
      startColumn: number;
      endLineNumber: number;
      endColumn: number;
    };
    text: string;
  }>;
}

const DOC = '# Title\n\nFirst paragraph.\n\n## Next\n\nSecond paragraph.\n';

const captureContext = (layoutMode?: 'document' | 'block', source = DOC) =>
  captureEditorContext({ initialMarkdown: source, layoutMode });

/** A Monaco double over `text` that records undo stops, edits and setValue. */
function fakeMonaco(text: string, calls: string[], edits: RecordedEdit[], cursorOffset = 0) {
  const positionAt = (offset: number) => {
    const before = text.slice(0, offset);
    const lines = before.split('\n');
    return { lineNumber: lines.length, column: (lines[lines.length - 1] ?? '').length + 1 };
  };
  const cursor = positionAt(cursorOffset);
  return {
    getModel: () => ({
      getValue: () => text,
      getValueLength: () => text.length,
      getPositionAt: positionAt,
      getOffsetAt: (position: { lineNumber: number; column: number }) => {
        const lines = text.split('\n');
        let offset = 0;
        for (let i = 0; i < position.lineNumber - 1; i++) offset += (lines[i] ?? '').length + 1;
        return offset + position.column - 1;
      },
      getValueInRange: () => '',
    }),
    getSelection: () => ({
      startLineNumber: cursor.lineNumber,
      startColumn: cursor.column,
      endLineNumber: cursor.lineNumber,
      endColumn: cursor.column,
      getEndPosition: () => cursor,
    }),
    getPosition: () => cursor,
    pushUndoStop: () => calls.push('undoStop'),
    executeEdits: (source: string, ops: RecordedEdit['ops']) => {
      calls.push(`edit:${source}`);
      edits.push({ source, ops });
      return true;
    },
    setValue: () => calls.push('setValue'),
    revealLineInCenterIfOutsideViewport: () => calls.push('reveal'),
    focus: () => calls.push('focus'),
  } as unknown as MonacoDouble;
}

function sourceView(ctx: { current: EditorContextValue | null }, monaco: MonacoDouble) {
  act(() => {
    ctx.current?.setActiveView('raw');
    ctx.current?.setMonacoEditor(monaco);
  });
}

describe('applySourceEdits in Source view', () => {
  it('edits the model in place between undo stops, at the right positions', () => {
    const calls: string[] = [];
    const edits: RecordedEdit[] = [];
    const ctx = captureContext();
    sourceView(ctx, fakeMonaco(DOC, calls, edits));
    const offset = DOC.indexOf('\n\n## Next');
    act(() => {
      expect(
        ctx.current?.applySourceEdits([{ start: offset, end: offset, text: '\n\nInserted.' }], {
          baseSource: DOC,
        }),
      ).toBe(true);
    });
    expect(calls).toEqual(['undoStop', 'edit:squisq-source-edits', 'undoStop']);
    expect(edits[0]?.ops).toEqual([
      {
        range: { startLineNumber: 3, startColumn: 17, endLineNumber: 3, endColumn: 17 },
        text: '\n\nInserted.',
      },
    ]);
  });

  it('applies nothing when the document no longer matches the planned base', () => {
    const calls: string[] = [];
    const ctx = captureContext();
    sourceView(ctx, fakeMonaco(DOC, calls, []));
    act(() => {
      expect(
        ctx.current?.applySourceEdits([{ start: 0, end: 0, text: 'x' }], { baseSource: 'stale' }),
      ).toBe(false);
    });
    expect(calls).toEqual([]);
  });

  it('rejects overlapping or out-of-range edits without touching the model', () => {
    const calls: string[] = [];
    const ctx = captureContext();
    sourceView(ctx, fakeMonaco(DOC, calls, []));
    act(() => {
      expect(
        ctx.current?.applySourceEdits([
          { start: 0, end: 5, text: 'a' },
          { start: 3, end: 6, text: 'b' },
        ]),
      ).toBe(false);
      expect(ctx.current?.applySourceEdits([{ start: 0, end: 9999, text: '' }])).toBe(false);
    });
    expect(calls).toEqual([]);
  });

  it('refuses in Preview with no editor behind it', () => {
    const ctx = captureContext();
    act(() => ctx.current?.setActiveView('preview'));
    expect(ctx.current?.applySourceEdits([{ start: 0, end: 0, text: 'x' }])).toBe(false);
  });

  it('applies in a block layout, where Source still holds the whole file', () => {
    const calls: string[] = [];
    const edits: RecordedEdit[] = [];
    const block = captureContext('block');
    sourceView(block, fakeMonaco(DOC, calls, edits));
    expect(block.current?.blockScoped).toBe(false);
    expect(block.current?.editorSource).toBe(DOC);
    const start = DOC.indexOf('Second');
    expect(
      block.current?.applySourceEdits([{ start, end: start + 'Second'.length, text: 'Last' }]),
    ).toBe(true);
    expect(edits[0].ops[0].range.startLineNumber).toBe(7);
  });

  it('refuses while Write is scoped to one block', () => {
    const block = captureContext('block');
    act(() => block.current?.setActiveView('wysiwyg'));
    expect(block.current?.blockScoped).toBe(true);
    expect(block.current?.applySourceEdits([{ start: 0, end: 0, text: 'x' }])).toBe(false);
  });
});

describe('replaceAll in Source view', () => {
  it('keeps Monaco undo history: a minimal in-place edit, never setValue', () => {
    const calls: string[] = [];
    const edits: RecordedEdit[] = [];
    const ctx = captureContext();
    sourceView(ctx, fakeMonaco(DOC, calls, edits));
    act(() => ctx.current?.replaceAll(DOC.replace('First paragraph.', 'Rewritten paragraph.')));
    expect(calls).toEqual(['undoStop', 'edit:squisq-source-edits', 'undoStop']);
    expect(calls).not.toContain('setValue');
    // Only the differing middle is replaced.
    expect(edits[0]?.ops[0]?.text).toBe('Rewritten');
  });
});

describe('replaceAll with an editor that holds other text', () => {
  it.each([
    ['a byte order mark', '\uFEFFThe word is old here.\n'],
    ['mixed line endings', 'One\r\n\r\nTwo\r\n\r\nThe word is old here.\n'],
  ])('gives exactly the new text in Preview for a document with %s', (_case, source) => {
    // Monaco drops the mark and gives every line the same ending.
    const model = source.replace('\uFEFF', '').replace(/\r?\n/g, '\r\n');
    const calls: string[] = [];
    const ctx = captureContext(undefined, source);
    act(() => {
      ctx.current?.setMonacoEditor(fakeMonaco(model, calls, []));
      ctx.current?.setActiveView('preview');
    });
    const next = source.replace('old', 'NEW');
    act(() => ctx.current?.replaceAll(next));
    expect(ctx.current?.markdownSource).toBe(next);
    expect(calls).toEqual([]);
  });

  it('replaces the document in a read-only Source view, whose model takes no edits', () => {
    const ctx = captureContext();
    const monaco = { ...fakeMonaco(DOC, [], []), executeEdits: () => false } as MonacoDouble;
    sourceView(ctx, monaco);
    act(() => ctx.current?.replaceAll('# Other\n'));
    expect(ctx.current?.markdownSource).toBe('# Other\n');
  });
});

describe('insertBlockAfterCursor in Source view', () => {
  it('inserts after the cursor block as one undoable edit', () => {
    const calls: string[] = [];
    const edits: RecordedEdit[] = [];
    const ctx = captureContext();
    sourceView(ctx, fakeMonaco(DOC, calls, edits, DOC.indexOf('First')));
    act(() => {
      expect(ctx.current?.insertBlockAfterCursor('```js\nlet a = 1;\n```')).toBe(true);
    });
    expect(calls.slice(0, 3)).toEqual(['undoStop', 'edit:squisq-insert-block', 'undoStop']);
    expect(edits[0]?.ops[0]?.text).toBe('\n\n```js\nlet a = 1;\n```\n\n');
  });

  it('hands a builder the surrounding heading depths, and a null result cancels', () => {
    const calls: string[] = [];
    const ctx = captureContext();
    sourceView(ctx, fakeMonaco(DOC, calls, [], DOC.indexOf('First')));
    let seen: unknown = null;
    act(() => {
      expect(
        ctx.current?.insertBlockAfterCursor(
          (context) => {
            seen = context;
            return null;
          },
          { placement: 'sectionEnd' },
        ),
      ).toBe(false);
    });
    expect(seen).toEqual({ sectionDepth: 1, nextHeadingDepth: 2, maxHeadingDepth: 6 });
    expect(calls).toEqual([]);
  });

  it('refuses in Preview', () => {
    const ctx = captureContext();
    act(() => ctx.current?.setActiveView('preview'));
    expect(ctx.current?.insertBlockAfterCursor('text')).toBe(false);
  });
});
