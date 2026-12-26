/**
 * Typing in the document while Find is open. Only navigation in the Find bar
 * may move the caret: a match count that changes under the author must not
 * select another match, because the next keystroke would replace it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorProvider, useEditorContext } from '../EditorContext';
import type { EditorContextValue } from '../EditorContext';
import { FindToolbar } from '../find/FindToolbar';
import { WysiwygEditor } from '../WysiwygEditor';

afterEach(cleanup);

type MonacoDouble = NonNullable<Parameters<EditorContextValue['setMonacoEditor']>[0]>;

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

function mount(markdown: string, view: 'wysiwyg' | 'raw') {
  const live: { ctx: EditorContextValue } = { ctx: null as unknown as EditorContextValue };
  function Probe() {
    live.ctx = useEditorContext();
    return null;
  }
  render(
    <EditorProvider initialMarkdown={markdown} initialView={view}>
      <FindToolbar onClose={() => {}} />
      {view === 'wysiwyg' && <WysiwygEditor />}
      <Probe />
    </EditorProvider>,
  );
  return live;
}

async function mountWrite(markdown: string) {
  const live = mount(markdown, 'wysiwyg');
  await waitFor(() => expect(live.ctx.tiptapEditor).not.toBeNull());
  await settle();
  return { live, editor: live.ctx.tiptapEditor as Editor };
}

const searchBox = () => screen.getByRole('searchbox', { name: 'Find in document' });

function find(query: string, enters = 0) {
  fireEvent.change(searchBox(), { target: { value: query } });
  for (let i = 0; i < enters; i += 1) fireEvent.keyDown(searchBox(), { key: 'Enter' });
}

describe('typing in the document with Find open', () => {
  it('keeps the caret when an edit to the last match shrinks the count (Write)', async () => {
    const { editor } = await mountWrite('alpha one\n\nalpha two\n\nalpha three\n');
    find('alpha', 2);
    expect(screen.getByText('3 of 3')).toBeTruthy();
    const last = editor.state.selection;
    expect(editor.state.doc.textBetween(last.from, last.to)).toBe('alpha');

    const caret = last.from + 2;
    act(() => void editor.commands.setTextSelection(caret));
    act(() => editor.view.dispatch(editor.state.tr.insertText('X')));
    await settle();
    act(() => editor.view.dispatch(editor.state.tr.insertText('Y')));
    await settle();

    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(editor.getText({ blockSeparator: '\n' })).toBe('alpha one\nalpha two\nalXYpha three');

    // Moving on from the Find bar still reveals a match.
    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    const { from, to } = editor.state.selection;
    expect(editor.state.doc.textBetween(from, to)).toBe('alpha');
  });

  it('keeps the caret when the count shrinks (Source)', async () => {
    const live = mount('alpha one\nalpha two\nalpha three\n', 'raw');
    const setSelection = vi.fn();
    const model = {
      getValue: () => live.ctx.markdownSource,
      getPositionAt: (offset: number) => ({ lineNumber: 1, column: offset + 1 }),
    };
    const monaco = {
      getModel: () => model,
      hasTextFocus: () => true,
      createDecorationsCollection: () => ({ clear: () => {} }),
      setSelection,
      revealRangeInCenter: () => {},
      getSelection: () => null,
    } as unknown as MonacoDouble;
    act(() => live.ctx.setMonacoEditor(monaco));
    find('alpha', 2);
    expect(screen.getByText('3 of 3')).toBeTruthy();
    setSelection.mockClear();

    act(() => live.ctx.setMarkdownSource('alpha one\nalpha two\nalXpha three\n'));
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(setSelection).not.toHaveBeenCalled();
  });

  it('does not select a word the author types that the query was waiting for', async () => {
    const { editor } = await mountWrite('one\n');
    find('alpha');
    expect(screen.getByText('No results')).toBeTruthy();

    act(() => editor.view.focus());
    act(() => void editor.commands.setTextSelection(editor.state.doc.content.size - 1));
    act(() => editor.view.dispatch(editor.state.tr.insertText(' alpha')));
    await settle();
    act(() => editor.view.dispatch(editor.state.tr.insertText('s')));
    await settle();
    expect(editor.getText()).toBe('one alphas');
  });
});
