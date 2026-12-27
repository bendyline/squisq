import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createInHouseEngine } from '@bendyline/squisq-calc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import {
  markdownDocToXlsx,
  patchXlsxCellValues,
  xlsxToCellGrids,
} from '@bendyline/squisq-formats/xlsx';
import { markdownToTiptap } from '../tiptapBridge';
import { DATA_CARD_KEY } from '../dataCard/DataCardExtension';
import { DataCardWidget } from '../dataCard/DataCardWidget';
import { dataCardEditor } from './dataCardEditor';

const path = 'book.xlsx';
const engineFactory = async (config: Parameters<typeof createInHouseEngine>[0]) =>
  createInHouseEngine(config);
beforeAll(() => {
  for (const [name, value] of [
    ['offsetHeight', 420],
    ['offsetWidth', 800],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
  }
});
afterEach(cleanup);

async function setup() {
  let bytes = await markdownDocToXlsx(
    parseMarkdown(
      '## Sales {[dataTable sheet=Sales anchor=A1]}\n\n| Item | Value |\n| --- | --- |\n| Input | 100 |\n| Total | 0 |\n\n' +
        '## Rates {[dataTable sheet=Rates anchor=A1]}\n\n| Item | Value |\n| --- | --- |\n| Rate | 2 |\n',
    ),
  );
  bytes = await patchXlsxCellValues(bytes, [
    { sheet: 'Sales', ref: 'B3', formula: 'B2*2', cachedValue: 200 },
  ]);
  const provider: MediaProvider = {
    resolveUrl: async () =>
      `data:application/octet-stream;base64,${Buffer.from(bytes).toString('base64')}`,
    listMedia: vi.fn(async () => [
      { name: path, size: bytes.byteLength, mimeType: 'application/octet-stream' },
    ]),
    addMedia: async (name, data) => {
      bytes =
        data instanceof Blob
          ? await data.arrayBuffer()
          : ArrayBuffer.isView(data)
            ? (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
            : data;
      return name;
    },
    removeMedia: async () => {},
    dispose() {},
  };
  const block = `## Sales {[dataTable src=${path} sheet=Sales anchor=A1]}\n\n[book](${path})`;
  const editor = dataCardEditor(markdownToTiptap(`${block}\n\n${block}`));
  const onSaved = vi.fn();
  const revision = { current: 0 };
  const [element, twin] = DATA_CARD_KEY.getState(editor.state)!.entries.map(({ id }) => (
    <DataCardWidget
      key={id}
      editor={editor}
      blockId={id}
      getMediaProvider={() => provider}
      getMediaRevision={() => revision.current}
      getCalcEngineFactory={() => engineFactory}
      onMediaSaved={onSaved}
    />
  ));
  return {
    editor,
    element: element!,
    twin: twin!,
    bytes: () => bytes,
    onSaved,
    provider,
    revision,
  };
}

function valueCell(host: HTMLElement, row: number): HTMLElement | null {
  return host.querySelectorAll<HTMLElement>('[role="gridcell"]')[row * 2 + 1] ?? null;
}

async function openCell(host: HTMLElement, row: number): Promise<HTMLInputElement> {
  // Rows render before their values load, and the grid opens no editor on a
  // cell it has no value for yet — keep double-clicking until one opens.
  await waitFor(() => {
    const cell = valueCell(host, row);
    expect(cell).not.toBeNull();
    fireEvent.doubleClick(cell!);
    expect(host.querySelector('.squisq-grid-editor')).not.toBeNull();
  });
  return host.querySelector<HTMLInputElement>('.squisq-grid-editor')!;
}

async function editValue(host: HTMLElement, row: number, value: string) {
  const input = await openCell(host, row);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(host.querySelector('.squisq-grid-editor')).toBeNull());
}

describe('data card save and remount sequences', () => {
  it('restores unsaved values and formulas, then discards to the latest save', async () => {
    const card = await setup();
    let ui = render(card.element);
    await editValue(ui.container, 0, '150');
    await waitFor(() => expect(valueCell(ui.container, 1)?.textContent).toBe('300'));
    await editValue(ui.container, 1, '=B2*3');
    await waitFor(() => expect(valueCell(ui.container, 1)?.textContent).toBe('450'));
    ui.unmount();
    ui = render(card.element);
    await waitFor(() => {
      expect(valueCell(ui.container, 0)?.textContent).toBe('150');
      expect(valueCell(ui.container, 1)?.textContent).toBe('450');
    });
    fireEvent.click(ui.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(card.onSaved).toHaveBeenCalledOnce());
    await waitFor(() => expect(ui.container.querySelector('.squisq-grid-dirtybar')).toBeNull());
    const saved = await xlsxToCellGrids(card.bytes());
    expect(saved.sheets[0]!.cells[2]![1]).toMatchObject({ formula: 'B2*3', value: 450 });
    await editValue(ui.container, 1, '=B2*4');
    await waitFor(() => expect(valueCell(ui.container, 1)?.textContent).toBe('600'));
    fireEvent.click(ui.getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(valueCell(ui.container, 1)?.textContent).toBe('450');
      expect(ui.container.querySelector('.squisq-grid-dirtybar')).toBeNull();
    });
  });

  it('reloads a changed file only once the open cell is done', async () => {
    const card = await setup();
    const ui = render(card.element);
    const input = await openCell(ui.container, 0);
    fireEvent.change(input, { target: { value: '555' } });
    card.revision.current = 1;
    // The card looks for a new revision every 1.5 seconds.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 1600)));
    expect(ui.container.querySelector<HTMLInputElement>('.squisq-grid-editor')?.value).toBe('555');
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(card.provider.listMedia).toHaveBeenCalledTimes(2), {
      timeout: 3000,
    });
    await waitFor(() => expect(valueCell(ui.container, 0)?.textContent).toBe('555'));
  });

  it('counts each edit once, and none once a typed formula is undone', async () => {
    const card = await setup();
    const ui = render(card.element);
    const bar = () => ui.container.querySelector('.squisq-grid-dirtybar');
    await editValue(ui.container, 0, '=40+2');
    await waitFor(() => expect(valueCell(ui.container, 1)?.textContent).toBe('84'));
    expect(bar()?.textContent).toContain('1 unsaved edit');
    expect(bar()?.textContent).not.toContain('edits');
    fireEvent.keyDown(valueCell(ui.container, 0)!, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(valueCell(ui.container, 1)?.textContent).toBe('200'));
    await waitFor(() => expect(bar()).toBeNull());
  });

  it('stops editing and saving while the document is read-only, and keeps the edits', async () => {
    const card = await setup();
    const before = card.bytes();
    const ui = render(card.element);
    await editValue(ui.container, 0, '150');
    act(() => {
      card.editor.setEditable(false);
    });
    await waitFor(() => expect(ui.queryByRole('button', { name: 'Save' })).toBeNull());
    expect(ui.container.textContent).toContain('unsaved edits are kept');
    fireEvent.doubleClick(valueCell(ui.container, 0)!);
    expect(ui.container.querySelector('.squisq-grid-editor')).toBeNull();
    expect(card.bytes()).toBe(before);

    act(() => {
      card.editor.setEditable(true);
    });
    fireEvent.click(await ui.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(card.onSaved).toHaveBeenCalledOnce());
    const saved = await xlsxToCellGrids(card.bytes());
    expect(saved.sheets[0]!.cells[1]![1]).toMatchObject({ value: 150 });
  });

  it('reloads a changed worksheet annotation and restores each region independently', async () => {
    const card = await setup();
    const ui = render(card.element);
    await editValue(ui.container, 0, '150');
    await waitFor(() => expect(valueCell(ui.container, 1)?.textContent).toBe('300'));
    await act(async () => {
      card.editor.view.dispatch(
        card.editor.state.tr.setNodeAttribute(
          0,
          'dataTemplateParams',
          `src=${path} sheet=Rates anchor=A1`,
        ),
      );
    });
    await waitFor(() => expect(valueCell(ui.container, 0)?.textContent).toBe('2'));
    expect(ui.container.querySelector('.squisq-grid-dirtybar')).toBeNull();
    await act(async () => {
      card.editor.view.dispatch(
        card.editor.state.tr.setNodeAttribute(
          0,
          'dataTemplateParams',
          `src=${path} sheet=Sales anchor=A1`,
        ),
      );
    });
    await waitFor(() => {
      expect(valueCell(ui.container, 0)?.textContent).toBe('150');
      expect(valueCell(ui.container, 1)?.textContent).toBe('300');
    });
  });
});

describe('two cards over the same cells', () => {
  async function openBoth() {
    const card = await setup();
    const first = render(card.element).container;
    const second = render(card.twin).container;
    for (const host of [first, second]) {
      await waitFor(() => expect(valueCell(host, 1)?.textContent).toBe('200'));
    }
    return { card, first, second };
  }
  const bar = (host: HTMLElement) => host.querySelector('.squisq-grid-dirtybar');
  const button = (host: HTMLElement, name: string) =>
    [...host.querySelectorAll('button')].find(({ textContent }) => textContent === name)!;
  const press = (host: HTMLElement, name: string) => fireEvent.click(button(host, name));

  it('shows, counts and undoes in both what is changed in one', async () => {
    const { first, second } = await openBoth();
    await editValue(first, 0, '150');
    await waitFor(() => {
      expect(valueCell(second, 0)?.textContent).toBe('150');
      expect(valueCell(second, 1)?.textContent).toBe('300');
    });
    await editValue(second, 1, '=B2*3');
    await waitFor(() => expect(valueCell(first, 1)?.textContent).toBe('450'));
    for (const host of [first, second]) {
      await waitFor(() => expect(bar(host)?.textContent).toContain('2 unsaved edits'));
    }
    press(first, 'Discard');
    for (const host of [first, second]) {
      await waitFor(() => {
        expect(valueCell(host, 0)?.textContent).toBe('100');
        expect(valueCell(host, 1)?.textContent).toBe('200');
        expect(bar(host)).toBeNull();
      });
    }
  });

  it('saves the formula of one with the value of the other', async () => {
    const { card, first, second } = await openBoth();
    await editValue(first, 1, '=B2*3');
    await waitFor(() => expect(valueCell(first, 1)?.textContent).toBe('300'));
    await editValue(second, 0, '10');
    for (const host of [first, second]) {
      await waitFor(() => expect(valueCell(host, 1)?.textContent).toBe('30'));
    }
    press(second, 'Save');
    await waitFor(() => expect(card.onSaved).toHaveBeenCalledOnce());
    for (const host of [first, second]) await waitFor(() => expect(bar(host)).toBeNull());
    const saved = await xlsxToCellGrids(card.bytes());
    expect(saved.sheets[0]!.cells[1]![1]).toMatchObject({ value: 10 });
    expect(saved.sheets[0]!.cells[2]![1]).toMatchObject({ formula: 'B2*3', value: 30 });

    // Neither card has read the file again yet.
    await editValue(first, 1, '7');
    press(first, 'Save');
    await waitFor(() => expect(card.onSaved).toHaveBeenCalledTimes(2));
    const again = await xlsxToCellGrids(card.bytes());
    expect(again.sheets[0]!.cells[2]![1]).toMatchObject({ value: 7 });
    expect(again.sheets[0]!.cells[2]![1]!.formula).toBeUndefined();
    for (const host of [first, second]) {
      await waitFor(() => expect(valueCell(host, 1)?.textContent).toBe('7'));
      expect(bar(host)).toBeNull();
    }
  });

  it('writes an edit once when both cards are told to save', async () => {
    const { card, first, second } = await openBoth();
    await editValue(first, 0, '150');
    await waitFor(() => expect(bar(second)).not.toBeNull());
    const saves = [button(first, 'Save'), button(second, 'Save')];
    for (const save of saves) fireEvent.click(save);
    await waitFor(() => expect(card.onSaved).toHaveBeenCalled());
    for (const host of [first, second]) await waitFor(() => expect(bar(host)).toBeNull());
    expect(card.onSaved).toHaveBeenCalledOnce();
    const saved = await xlsxToCellGrids(card.bytes());
    expect(saved.sheets[0]!.cells[1]![1]).toMatchObject({ value: 150 });
  });
});
