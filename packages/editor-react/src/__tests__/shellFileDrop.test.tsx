/** Files dropped on, or uploaded through, a mounted shell with the real Write view. */
import { createPortal } from 'react-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  MemoryContentContainer,
  createMediaProviderFromContainer,
} from '@bendyline/squisq/storage';
import { EditorShell } from '../EditorShell';
import { useEditorContext, type EditorContextValue } from '../EditorContext';
import './resizeObserverStub';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function file(name: string, type: string, content = 'Region,Revenue\nNorth,1200\n'): File {
  const created = new File([content], name, { type });
  // jsdom's File lacks arrayBuffer() and text().
  Object.defineProperties(created, {
    arrayBuffer: { value: async () => new TextEncoder().encode(content).buffer },
    text: { value: async () => content },
  });
  return created;
}

async function mountShell(markdown: string, documentPath?: string) {
  const container = new MemoryContentContainer();
  if (documentPath) await container.writeDocument(markdown, documentPath);
  const live: { ctx: EditorContextValue | null } = { ctx: null };
  function Probe() {
    live.ctx = useEditorContext();
    return createPortal(<div data-testid="dialog" />, document.body);
  }
  const { container: dom } = render(
    <EditorShell
      initialMarkdown={markdown}
      initialView="wysiwyg"
      workspaceContainer={container}
      mediaProvider={createMediaProviderFromContainer(container)}
      sidePanelSlot={<Probe />}
    />,
  );
  await waitFor(() => expect(live.ctx?.tiptapEditor).toBeTruthy());
  const editor = live.ctx!.tiptapEditor!;
  vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: 1, inside: -1 });
  const shell = dom.querySelector('.squisq-editor-shell')!;
  /** Drags `files` in; returns the drop zones the overlay offers for them. */
  const drag = (files: File[]) => {
    const dataTransfer = {
      types: ['Files'],
      items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })),
      files,
      getData: () => '',
      dropEffect: 'none',
    };
    fireEvent.dragEnter(shell, { dataTransfer });
    return dataTransfer;
  };
  return { container, dom, editor, drag, source: () => live.ctx!.markdownSource };
}

describe('files dropped on the Write view', () => {
  it.each([
    ['a CSV file', file('sales.csv', 'text/csv')],
    ['a CSV file as Excel names it', file('sales.csv', 'application/vnd.ms-excel')],
    ['a workbook', file('sales.xlsx', XLSX)],
  ])('stores %s and inserts its data block', async (_kind, sales) => {
    const { container, editor, drag, source } = await mountShell('Hello', 'report.md');
    const dataTransfer = drag([sales]);
    await act(async () => {
      fireEvent.drop(editor.view.dom.querySelector('p')!, { dataTransfer });
    });
    const path = `report_files/data/${sales.name}`;
    await waitFor(() => expect(source()).toContain(`## sales {[dataTable src=${path}]}`));
    expect(await container.exists(path)).toBe(true);
  });

  it('leaves the document alone when a file is dropped on a dialog', async () => {
    const { container, drag, source } = await mountShell('Hello', 'report.md');
    const dataTransfer = drag([file('sales.csv', 'text/csv')]);
    await act(async () => {
      fireEvent.drop(screen.getByTestId('dialog'), { dataTransfer });
    });
    expect(source()).toBe('Hello');
    expect(await container.exists('report_files/data/sales.csv')).toBe(false);
  });

  it('attaches an old Excel file as a link, where it was dropped', async () => {
    const { container, editor, drag, source } = await mountShell('Hello', 'report.md');
    act(() => void editor.commands.setTextSelection(6));
    const dataTransfer = drag([file('sales.xls', 'application/vnd.ms-excel')]);
    await act(async () => {
      fireEvent.drop(editor.view.dom.querySelector('p')!, { dataTransfer });
    });
    await waitFor(() => expect(source()).toContain('[sales.xls](sales.xls)Hello'));
    expect(await container.exists('sales.xls')).toBe(true);
  });

  it('says which file could not be stored, until that is dismissed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { container, editor, drag, source } = await mountShell('Hello', 'report.md');
    vi.spyOn(container, 'writeFile').mockRejectedValue(new Error('the storage is full'));
    const dataTransfer = drag([file('sales.csv', 'text/csv')]);
    await act(async () => {
      fireEvent.drop(editor.view.dom.querySelector('p')!, { dataTransfer });
    });
    const notice = await screen.findByRole('alert');
    expect(notice.textContent).toContain('sales.csv was not stored: the storage is full');
    expect(source()).toBe('Hello');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
    vi.restoreAllMocks();
  });

  it('places the picture and the data file of one drop', async () => {
    const { editor, drag, source } = await mountShell('Hello', 'report.md');
    const dataTransfer = drag([file('photo.png', 'image/png'), file('sales.csv', 'text/csv')]);
    await act(async () => {
      fireEvent.drop(editor.view.dom.querySelector('p')!, { dataTransfer });
    });
    await waitFor(() => expect(source()).toContain('![photo](photo.png)'));
    await waitFor(() => expect(source()).toContain('{[dataTable src='));
  });

  it('keeps references to the files dropped with a text that replaces the document', async () => {
    const { dom, drag, source } = await mountShell('Old text', 'report.md');
    const dataTransfer = drag([
      file('photo.png', ''),
      file('sales.csv', ''),
      file('notes.md', 'text/markdown', '# Notes\n\nText\n'),
    ]);
    await act(async () => {
      fireEvent.drop(dom.querySelector('.squisq-drop-zone--replace')!, { dataTransfer });
    });
    await waitFor(() =>
      expect(source()).toBe(
        '# Notes\n\nText\n\n' +
          '## sales {[dataTable src=report_files/data/sales.csv]}\n\n' +
          '[sales.csv](report_files/data/sales.csv)\n\n' +
          '![photo](photo.png)\n',
      ),
    );
  });

  it('names the data folder after the document as it is called at the drop', async () => {
    const { container, dom, drag } = await mountShell('Hello');
    await container.writeDocument('Hello', 'report.md');
    const dataTransfer = drag([file('q3.csv', '')]);
    await act(async () => {
      fireEvent.drop(dom.querySelector('.squisq-drop-zone--media')!, { dataTransfer });
    });
    await waitFor(async () =>
      expect(await container.exists('report_files/data/q3.csv')).toBe(true),
    );
  });

  it('shows the link to a dropped file as an attachment', async () => {
    const { dom, drag } = await mountShell('Hello', 'report.md');
    const dataTransfer = drag([file('archive.zip', '')]);
    await act(async () => {
      fireEvent.drop(dom.querySelector('.squisq-drop-zone--media')!, { dataTransfer });
    });
    await waitFor(() =>
      expect(dom.querySelector('a[href="archive.zip"]')?.className).toContain(
        'squisq-attachment-link',
      ),
    );
  });
});
