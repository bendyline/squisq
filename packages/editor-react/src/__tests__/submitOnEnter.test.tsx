/** Chat-composer mode: Enter sends the message, except while it picks a suggestion. */
import { act, render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/react';
import { EditorProvider, useEditorContext } from '../EditorContext';
import { RawEditor } from '../RawEditor';
import { WysiwygEditor } from '../WysiwygEditor';

type KeyHandler = (event: {
  keyCode: number;
  preventDefault: () => void;
  stopPropagation: () => void;
}) => void;

const monaco = vi.hoisted(() => {
  const state = { dom: null as HTMLElement | null, onKeyDown: null as unknown };
  const inert = (): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => (key === Symbol.toPrimitive ? () => '' : inert()),
      apply: () => ({ dispose: () => undefined }),
    });
  const known: Record<string, unknown> = {
    getDomNode: () => state.dom,
    getValue: () => '',
    onKeyDown: (handler: unknown) => {
      state.onKeyDown = handler;
      return { dispose: () => undefined };
    },
  };
  const editor = new Proxy(known, { get: (target, key: string) => target[key] ?? inert() });
  const namespace = new Proxy({ KeyCode: { Enter: 3 } } as Record<string, unknown>, {
    get: (target, key: string) => target[key] ?? inert(),
  });
  return { state, editor, namespace };
});

vi.mock('@monaco-editor/react', () => ({
  default: function Editor({ onMount }: { onMount: (editor: unknown, monaco: unknown) => void }) {
    useEffect(() => onMount(monaco.editor, monaco.namespace), [onMount]);
    return null;
  },
  loader: { config: () => undefined },
}));

vi.mock('../useMonacoLoader', () => ({
  useMonacoLoader: () => ({ monaco: null, ready: true }),
  preloadMonaco: () => Promise.resolve(),
}));

describe('submitOnEnter', () => {
  it('leaves Enter to the open mention list in Write', async () => {
    const submit = vi.fn();
    let editor: Editor | null = null;
    function Probe() {
      editor = useEditorContext().tiptapEditor;
      return null;
    }
    render(
      <div className="squisq-editor-shell">
        <EditorProvider
          initialMarkdown="Hi"
          initialView="wysiwyg"
          mentionProvider={async () => [{ id: 'al', label: 'Alice', scheme: 'user' }]}
        >
          <WysiwygEditor submitOnEnter={submit} />
          <Probe />
        </EditorProvider>
      </div>,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    const live = editor as unknown as Editor;
    // jsdom has no text layout.
    vi.spyOn(live.view, 'coordsAtPos').mockReturnValue({ left: 0, right: 0, top: 0, bottom: 0 });
    const pressEnter = () =>
      act(() => {
        live.view.someProp('handleKeyDown', (handle) =>
          handle(live.view, new KeyboardEvent('keydown', { key: 'Enter' })),
        );
      });

    act(() => {
      live.commands.focus('end');
      live.commands.insertContent(' @al');
    });
    await waitFor(() =>
      expect(document.querySelector('.squisq-mention-popover')?.textContent).toContain('Alice'),
    );
    pressEnter();
    expect(submit).not.toHaveBeenCalled();
    expect(live.getText()).toBe('Hi @[Alice](user:al) ');

    await waitFor(() => expect(document.querySelector('.squisq-mention-popover')).toBeNull());
    pressEnter();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('leaves Enter to the open suggestion list in Source', async () => {
    const submit = vi.fn();
    monaco.state.dom = document.createElement('div');
    render(
      <EditorProvider initialMarkdown="@ad">
        <RawEditor submitOnEnter={submit} />
      </EditorProvider>,
    );
    const pressEnter = () => {
      const event = { keyCode: 3, preventDefault: vi.fn(), stopPropagation: vi.fn() };
      (monaco.state.onKeyDown as KeyHandler)(event);
      return event;
    };
    // The markup of Monaco 0.50's suggest widget while a row is highlighted.
    monaco.state.dom.innerHTML =
      '<div class="editor-widget suggest-widget"><div class="monaco-list-row focused"></div></div>';
    expect(pressEnter().preventDefault).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();

    monaco.state.dom.querySelector('.monaco-list-row')!.remove();
    expect(pressEnter().preventDefault).toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
