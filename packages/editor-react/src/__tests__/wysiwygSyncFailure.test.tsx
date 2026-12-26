/**
 * A source that cannot be loaded into the Write view.
 *
 * The load used to set an "external update in progress" flag that only the
 * end of a successful load cleared. A throw left it set for good: Write kept
 * showing what the user typed while every edit was dropped before reaching
 * the document, so nothing was saved and Source showed the old text. Editing
 * now pauses visibly instead, and the next source to load resumes it.
 */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountWriteView } from './mountWriteView';
import './resizeObserverStub';

vi.mock('../tiptapBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tiptapBridge')>();
  return {
    ...actual,
    markdownToTiptap: (...args: Parameters<typeof actual.markdownToTiptap>) => {
      if (args[0].includes('UNLOADABLE')) throw new Error('cannot convert');
      return actual.markdownToTiptap(...args);
    },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const DOC = '## Plan\n\nFirst paragraph.\n';

describe('Write view source load failure', () => {
  it('pauses editing visibly, drops no edit silently, and resumes on the next load', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ref = await mountWriteView(DOC);
    const unloadable = '## Plan\n\nUNLOADABLE paragraph.\n';

    act(() => ref.ctx.setMarkdownSource(unloadable));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(ref.editor.isEditable).toBe(false);
    expect(logged).toHaveBeenCalled();

    // Tiptap still holds the previous text; nothing it does may overwrite the
    // source the editor failed to load.
    act(() => {
      ref.editor.commands.insertContentAt(1, 'stale ');
    });
    expect(ref.ctx.markdownSource).toBe(unloadable);

    const recovered = '## Plan\n\nRecovered paragraph.\n';
    act(() => ref.ctx.setMarkdownSource(recovered));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(ref.editor.isEditable).toBe(true);
    expect(ref.editor.getText()).toContain('Recovered paragraph.');

    act(() => {
      ref.editor.commands.insertContentAt(ref.editor.state.doc.content.size - 1, ' More.');
    });
    await waitFor(() => expect(ref.ctx.markdownSource).toContain('Recovered paragraph. More.'));
  });

  it('resumes when the text goes back to what it was before the failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ref = await mountWriteView(DOC);
    act(() => ref.ctx.setMarkdownSource('## Plan\n\nUNLOADABLE paragraph.\n'));
    await screen.findByRole('alert');

    act(() => ref.ctx.setMarkdownSource(DOC));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(ref.editor.isEditable).toBe(true);
    act(() => {
      ref.editor.commands.insertContentAt(ref.editor.state.doc.content.size - 1, ' More.');
    });
    await waitFor(() => expect(ref.ctx.markdownSource).toContain('First paragraph. More.'));
  });

  it('stores no file dropped beside the page while editing is paused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const addMedia = vi.fn(async (name: string) => name);
    const ref = await mountWriteView(DOC, {
      mediaProvider: {
        resolveUrl: async (path) => path,
        listMedia: async () => [],
        addMedia,
        removeMedia: async () => {},
        dispose: () => {},
      },
    });
    // jsdom has no layout to find a drop position in.
    const elementFromPoint = document.elementFromPoint;
    document.elementFromPoint = () => null;
    const desk = screen.getByTestId('wysiwyg-container');
    const drop = (name: string) => {
      const file = Object.assign(new File([new Uint8Array([1])], name, { type: 'image/png' }), {
        arrayBuffer: async () => new ArrayBuffer(1),
      });
      fireEvent.drop(desk, {
        dataTransfer: { files: [file], items: [], types: ['Files'], getData: () => '' },
      });
    };

    act(() => ref.ctx.setMarkdownSource('## Plan\n\nUNLOADABLE paragraph.\n'));
    await screen.findByRole('alert');
    drop('while-paused.png');

    act(() => ref.ctx.setMarkdownSource('## Plan\n\nRecovered paragraph.\n'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    drop('after.png');
    await waitFor(() => expect(addMedia).toHaveBeenCalled());
    expect(addMedia.mock.calls.map(([name]) => name)).toEqual(['after.png']);
    document.elementFromPoint = elementFromPoint;
  });
});
