import { TextSelection } from '@tiptap/pm/state';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { applyAlert } from '../alerts/alertCommands';
import { mountWriteView } from './mountWriteView';

beforeAll(() => {
  // jsdom ranges cannot say where they are; ProseMirror asks when it scrolls.
  const range = Range.prototype as unknown as Record<string, unknown>;
  range.getClientRects ??= () => [];
  range.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(cleanup);

async function mountWrite(markdown: string) {
  const live = await mountWriteView(markdown);
  const { editor } = live;
  await waitFor(() => expect(editor.getText().length).toBeGreaterThan(0));
  return {
    editor,
    source: () => live.ctx.markdownSource,
    /** Put the caret in the block that holds `text`. */
    caretIn: (text: string) => {
      let at = -1;
      editor.state.doc.descendants((node, pos) => {
        if (at < 0 && node.isTextblock && node.textContent.includes(text)) at = pos + 1;
      });
      if (at < 0) throw new Error(`No block holds "${text}"`);
      act(() => {
        editor.view.dispatch(
          editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)),
        );
      });
    },
  };
}

const ALERTS = [
  'Setup',
  '=====',
  '',
  '> [!note]',
  '> Needs __version 24__.',
  '',
  '> [!TIP]   Shortcut',
  '> * Press Ctrl+K',
  '',
  'After.',
  '',
].join('\n');

describe('alerts in the Write view', () => {
  it('shows an alert as a titled panel and never prints its marker', async () => {
    const { editor } = await mountWrite(ALERTS);
    const [note, tip] = screen.getAllByRole('note');
    expect(note.dataset.alert).toBe('note');
    expect(note.querySelector('svg')).not.toBeNull();
    expect(note.querySelector('select')?.value).toBe('note');
    expect(tip.querySelector('.squisq-write-alert-title')?.textContent).toBe('Shortcut');
    expect(tip.querySelector('li')?.textContent).toBe('Press Ctrl+K');
    expect(editor.view.dom.textContent).not.toContain('[!');
  });

  it('leaves an untouched alert byte for byte when something else is edited', async () => {
    const { editor, source, caretIn } = await mountWrite(ALERTS);
    caretIn('After.');
    act(() => {
      editor.commands.insertContent('Well. ');
    });
    await waitFor(() => expect(source()).toContain('Well. After.'));
    expect(source()).toBe(ALERTS.replace('After.', 'Well. After.'));
  });

  it('writes an edited alert with its marker and title', async () => {
    const { editor, source, caretIn } = await mountWrite(ALERTS);
    caretIn('Press');
    act(() => {
      editor.commands.insertContent('Just ');
    });
    await waitFor(() => expect(source()).toContain('Just Press Ctrl+K'));
    expect(source()).toMatch(/> \[!TIP\] {1,3}Shortcut\n> [-*] Just Press Ctrl\+K\n/);
    expect(source()).toContain('> [!note]\n> Needs __version 24__.');
  });

  it('offers its controls only while the document can be edited', async () => {
    const { editor } = await mountWrite(
      '> [!NOTE]\n> Mind the step.\n\n<audio src="clip.mp3" controls></audio>\n',
    );
    const pickerDisabled = () => screen.getByLabelText<HTMLSelectElement>('Alert type').disabled;
    const mediaEdit = () => document.querySelector('.squisq-audio-node-toolbar');
    await waitFor(() => expect(mediaEdit()).not.toBeNull());

    act(() => editor.setEditable(false));
    expect(pickerDisabled()).toBe(true);
    expect(mediaEdit()).toBeNull();

    act(() => editor.setEditable(true));
    expect(pickerDisabled()).toBe(false);
    expect(mediaEdit()).not.toBeNull();
  });

  it('changes the kind from the panel, and undoes it', async () => {
    const { editor, source } = await mountWrite('> [!NOTE]\n> Mind the step.\n');
    fireEvent.change(screen.getByLabelText('Alert type'), { target: { value: 'warning' } });
    await waitFor(() => expect(source()).toBe('> [!WARNING]\n> Mind the step.\n'));
    expect(screen.getByRole('note').dataset.alert).toBe('warning');
    act(() => {
      editor.commands.undo();
    });
    await waitFor(() => expect(source()).toBe('> [!NOTE]\n> Mind the step.\n'));
  });

  it('turns an alert back into a quote without dropping its title', async () => {
    const { source } = await mountWrite('> [!TIP] Shortcut\n> Press Ctrl+K.\n');
    fireEvent.change(screen.getByLabelText('Alert type'), { target: { value: 'quote' } });
    await waitFor(() => expect(source()).toBe('> Shortcut\n> Press Ctrl+K.\n'));
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('adds an alert after the caret’s block, around a selection, or on a quote', async () => {
    const { editor, source, caretIn } = await mountWrite('First.\n\nSecond.\n\n> Third.\n');
    caretIn('First');
    act(() => {
      applyAlert(editor, 'tip');
      editor.commands.insertContent('New words');
    });
    await waitFor(() => expect(source()).toContain('First.\n\n> [!TIP]\n> New words\n\nSecond.'));

    caretIn('Second');
    act(() => {
      const { from } = editor.state.selection;
      editor.commands.setTextSelection({ from, to: from + 6 });
      applyAlert(editor, 'caution');
    });
    await waitFor(() => expect(source()).toContain('\n\n> [!CAUTION]\n> Second.\n'));

    caretIn('Third');
    act(() => {
      applyAlert(editor, 'important');
    });
    await waitFor(() => expect(source()).toContain('> [!IMPORTANT]\n> Third.'));
  });

  it('puts an alert asked for inside a list after the list', async () => {
    const { editor, source, caretIn } = await mountWrite('- One\n- Two\n\nEnd.\n');
    caretIn('One');
    act(() => {
      applyAlert(editor, 'note');
      editor.commands.insertContent('Aside');
    });
    await waitFor(() => expect(source()).toBe('- One\n- Two\n\n> [!NOTE]\n> Aside\n\nEnd.\n'));
  });
});
