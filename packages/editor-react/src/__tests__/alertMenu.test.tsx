import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MarkdownAlertKind } from '@bendyline/squisq/markdown';
import { AlertMenu } from '../toolbar/AlertMenu';
import { alertMarkdown, insertSourceAlert } from '../toolbar/sourceActions';
import { EditorProvider, useEditorContext } from '../EditorContext';
import { Toolbar } from '../Toolbar';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(current: MarkdownAlertKind | null | undefined) {
  const trigger = document.body.appendChild(document.createElement('button'));
  const onSelect = vi.fn();
  const onClose = vi.fn();
  render(
    <AlertMenu
      trigger={trigger}
      menuRef={createRef<HTMLDivElement>()}
      colorScheme="light"
      current={current}
      onSelect={onSelect}
      onClose={onClose}
    />,
  );
  return { trigger, onSelect, onClose };
}

const names = () =>
  screen.getAllByRole('menuitemradio').map((item) => item.getAttribute('aria-label'));

describe('the Insert menu’s alert list', () => {
  it('names each kind and moves the focus in', () => {
    const { onSelect } = open(undefined);
    expect(names()).toEqual([
      'Insert note alert',
      'Insert tip alert',
      'Insert important alert',
      'Insert warning alert',
      'Insert caution alert',
    ]);
    expect(document.activeElement).toBe(screen.getAllByRole('menuitemradio')[0]);
    fireEvent.click(screen.getByLabelText('Insert warning alert'));
    expect(onSelect).toHaveBeenCalledWith('warning');
  });

  it('changes the alert at the caret, or takes it back to a quote', () => {
    const { onSelect } = open('tip');
    expect(document.activeElement).toBe(screen.getByLabelText('Change to tip alert'));
    expect(document.activeElement?.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByLabelText('Change to plain quote'));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it('walks with the arrow keys and hands the focus back', () => {
    const { trigger, onClose } = open(undefined);
    const menu = screen.getByRole('menu', { name: 'Alert type' });
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByLabelText('Insert caution alert'));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByLabelText('Insert note alert'));
    fireEvent.keyDown(menu, { key: 'ArrowLeft' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });
});

describe('alerts typed in the Source view', () => {
  it('writes an alert on lines of its own, around the selected text', () => {
    expect(alertMarkdown('note')).toBe('\n> [!NOTE]\n> Text\n');
    expect(alertMarkdown('caution', 'One\r\n\r\nTwo\n')).toBe('\n> [!CAUTION]\n> One\n>\n> Two\n');
  });

  it('keeps the text after the caret out of the alert', () => {
    const insertAt = (line: string, column: number) => {
      const at = {
        startLineNumber: 1,
        startColumn: column,
        endLineNumber: 1,
        endColumn: column,
      };
      const executeEdits = vi.fn((_source: string, _edits: Array<{ text: string }>) => true);
      const editor = {
        getSelection: () => at,
        getModel: () => ({
          getValueInRange: () => '',
          getLineContent: () => line,
          getLineMaxColumn: () => 7,
        }),
        executeEdits,
        setSelection: vi.fn(),
        revealPositionInCenterIfOutsideViewport: vi.fn(),
        focus: vi.fn(),
      };
      insertSourceAlert(editor as unknown as Parameters<typeof insertSourceAlert>[0], 'tip');
      expect(editor.setSelection).toHaveBeenCalledWith({
        startLineNumber: 3,
        startColumn: 3,
        endLineNumber: 3,
        endColumn: 7,
      });
      return executeEdits.mock.calls[0]![1][0]!.text;
    };
    expect(insertAt('Before after', 8)).toBe('\n> [!TIP]\n> Text\n\n');
    expect(insertAt('Before', 7)).toBe('\n> [!TIP]\n> Text\n');
  });

  it('is reached from Insert → Alert', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class implements ResizeObserver {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    let source = '';
    function Probe() {
      source = useEditorContext().markdownSource;
      return null;
    }
    render(
      <EditorProvider initialMarkdown="Intro" initialView="raw" allowRecording={false}>
        <Toolbar />
        <Probe />
      </EditorProvider>,
    );
    fireEvent.click(screen.getByLabelText('Insert'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Alert' }));
    fireEvent.click(await screen.findByLabelText('Insert tip alert'));
    expect(source).toBe('Intro\n> [!TIP]\n> Text\n');
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
