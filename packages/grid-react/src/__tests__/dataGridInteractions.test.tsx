/**
 * DataGrid interaction paths beyond the base component-contract suite:
 * keyboard navigation and the edit lifecycle (type-to-edit, Enter commit +
 * move, Escape cancel, Ctrl+A, Ctrl+Z journal undo), the copy handler's
 * TSV + HTML payloads, and the staleView refresh affordance.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DataGrid } from '../DataGrid';
import { TableStoreClient } from '../store/client';
import { EditJournal } from '../store/journal';
import type { TableDistinctResult, TableViewState } from '@bendyline/squisq/table';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 420,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => 800,
  });
});

function makeProvider(): TableStoreClient {
  return new TableStoreClient(
    {
      headers: ['Region', 'Revenue'],
      cells: [
        ['West', 100],
        ['East', 2000],
        ['North', 30],
      ],
    },
    { forceLocal: true },
  );
}

const EMPTY_VIEW: TableViewState = { sort: [], filter: [] };

async function mount(ui: React.ReactElement): Promise<{ host: HTMLElement; root: Root }> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(ui);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { host, root };
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function selectFirstCell(host: HTMLElement): HTMLElement {
  const cell = host.querySelector('[role="gridcell"]') as HTMLElement;
  cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  return cell;
}

function pressKey(target: HTMLElement, key: string, init: KeyboardEventInit = {}): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
}

const focusedCell = (host: HTMLElement): HTMLElement | null =>
  host.querySelector('[role="gridcell"][tabindex="0"]');

describe('DataGrid interactions', () => {
  it('arrow keys move focus; Ctrl jumps to edges; Ctrl+A selects all', async () => {
    const provider = makeProvider();
    const { host, root } = await mount(<DataGrid provider={provider} view={EMPTY_VIEW} />);
    const cell = selectFirstCell(host);
    await settle();
    expect(focusedCell(host)?.getAttribute('aria-colindex')).toBe('1');

    await act(async () => pressKey(cell, 'ArrowRight'));
    expect(focusedCell(host)?.getAttribute('aria-colindex')).toBe('2');

    await act(async () => pressKey(cell, 'ArrowDown', { ctrlKey: true }));
    expect(focusedCell(host)?.closest('[role="row"]')?.getAttribute('aria-rowindex')).toBe('4');

    await act(async () => pressKey(cell, 'a', { ctrlKey: true }));
    expect(host.querySelectorAll('[role="gridcell"][aria-selected="true"]').length).toBe(6);

    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });

  it('type-to-edit seeds the editor; Enter commits and moves down; Ctrl+Z undoes', async () => {
    const provider = makeProvider();
    const journal = new EditJournal();
    const { host, root } = await mount(
      <DataGrid provider={provider} journal={journal} view={EMPTY_VIEW} />,
    );
    const cell = selectFirstCell(host);
    await settle();

    await act(async () => pressKey(cell, 'S'));
    const input = host.querySelector('[role="gridcell"] input') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe('S');

    // Commit via Enter (bubbles from the input to the grid handler).
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, 'South');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await act(async () => pressKey(input, 'Enter'));
    await settle();

    expect(journal.dirtyCount).toBe(1);
    const rows = host.querySelectorAll('.squisq-grid-body [role="row"]');
    expect(rows[0]!.textContent).toContain('South');
    // Focus moved down a row after the commit.
    expect(focusedCell(host)?.closest('[role="row"]')?.getAttribute('aria-rowindex')).toBe('3');

    await act(async () => pressKey(cell, 'z', { ctrlKey: true }));
    await settle();
    expect(journal.dirtyCount).toBe(0);
    expect(host.querySelectorAll('.squisq-grid-body [role="row"]')[0]!.textContent).toContain(
      'West',
    );

    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });

  it('leaves every Alt+letter shortcut to the host', async () => {
    const provider = makeProvider();
    const { host, root } = await mount(
      <DataGrid provider={provider} journal={new EditJournal()} view={EMPTY_VIEW} />,
    );
    const cell = selectFirstCell(host);
    await settle();
    for (const key of ['a', 'b', 'Z']) {
      const event = new KeyboardEvent('keydown', {
        key,
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => cell.dispatchEvent(event));
      expect(event.defaultPrevented, key).toBe(false);
      expect(host.querySelector('[role="gridcell"] input'), key).toBeNull();
    }
    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });

  it('a message in the footer gives way to the row count when the view or selection changes', async () => {
    const provider = makeProvider();
    const { host, root } = await mount(<DataGrid provider={provider} view={EMPTY_VIEW} />);
    const status = () => host.querySelector('.squisq-grid-status')?.textContent;
    const copy = async () => {
      const event = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { setData: () => {} } });
      await act(async () => focusedCell(host)!.dispatchEvent(event));
      expect(status()).toBe('Copied 1×1 cells.');
    };
    const cell = selectFirstCell(host);
    await settle();

    await copy();
    await act(async () => pressKey(cell, 'ArrowDown'));
    expect(status()).toBe('3 rows, 2 columns');

    await copy();
    const view: TableViewState = {
      sort: [],
      filter: [{ column: 'Region', op: '=', value: 'East' }],
    };
    await act(async () => root.render(<DataGrid provider={provider} view={view} />));
    await settle();
    expect(status()).toBe('1 row (of 3), 2 columns');

    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });

  it.each(['describe', 'setView', 'rows'] as const)(
    'says so when the provider cannot answer %s, until it answers again',
    async (method) => {
      const provider = makeProvider();
      const failing = vi.spyOn(provider, method).mockRejectedValue(new Error('worker crashed'));
      const { host, root } = await mount(<DataGrid provider={provider} view={EMPTY_VIEW} />);
      const status = () => host.querySelector('.squisq-grid-status')?.textContent;
      await settle();
      expect(status()).toContain('worker crashed');

      failing.mockRestore();
      const next = makeProvider();
      await act(async () => root.render(<DataGrid provider={next} view={EMPTY_VIEW} />));
      await settle();
      expect(status()).toBe('3 rows, 2 columns');
      expect(host.querySelector('[role="gridcell"]')?.textContent).toBe('West');

      // The provider that is gone fails what it still had open.
      provider.dispose();
      await settle();
      expect(status()).toBe('3 rows, 2 columns');

      await act(async () => root.unmount());
      next.dispose();
      host.remove();
    },
  );

  it('the value picker ignores a late answer for another column and reports a failure', async () => {
    const provider = makeProvider();
    const answers: { resolve: (r: TableDistinctResult) => void; reject: (e: Error) => void }[] = [];
    provider.distinct = () =>
      new Promise((resolve, reject) => {
        answers.push({ resolve, reject });
      });
    const { host, root } = await mount(<DataGrid provider={provider} view={EMPTY_VIEW} />);
    const pickers = host.querySelectorAll<HTMLButtonElement>('.squisq-grid-valuebutton');
    const menu = () => host.querySelector('.squisq-grid-valuemenu')?.textContent;
    const result = (value: string) => ({ values: [value], totalDistinct: 1, hasBlank: false });

    await act(async () => pickers[0]!.click());
    await act(async () => pickers[1]!.click());
    await act(async () => answers[1]!.resolve(result('2000')));
    await act(async () => answers[0]!.resolve(result('West')));
    expect(menu()).toBe('2000');

    await act(async () => pickers[0]!.click());
    expect(menu()).toBe('loading…');
    await act(async () => answers[2]!.reject(new Error('worker crashed')));
    expect(menu()).toContain('worker crashed');

    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });

  it('a column resize ends when the browser takes the pointer away', async () => {
    const provider = makeProvider();
    const { host, root } = await mount(<DataGrid provider={provider} view={EMPTY_VIEW} />);
    const firstWidth = () =>
      host
        .querySelector<HTMLElement>('.squisq-grid-header')!
        .style.gridTemplateColumns.split(' ')[0];
    const pointer = async (target: EventTarget, type: string, clientX: number) =>
      act(async () => target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX })));

    await pointer(host.querySelector('.squisq-grid-resizer')!, 'pointerdown', 100);
    await pointer(window, 'pointermove', 130);
    expect(firstWidth()).toBe('170px');
    await pointer(window, 'pointercancel', 130);
    await pointer(window, 'pointermove', 300);
    expect(firstWidth()).toBe('170px');

    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });

  it('Escape cancels the editor without committing', async () => {
    const provider = makeProvider();
    const journal = new EditJournal();
    const { host, root } = await mount(
      <DataGrid provider={provider} journal={journal} view={EMPTY_VIEW} />,
    );
    const cell = selectFirstCell(host);
    await settle();

    await act(async () => pressKey(cell, 'F2'));
    const input = host.querySelector('[role="gridcell"] input') as HTMLInputElement;
    expect(input).toBeTruthy();
    await act(async () => pressKey(input, 'Escape'));
    expect(host.querySelector('[role="gridcell"] input')).toBeNull();
    expect(journal.dirtyCount).toBe(0);

    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });

  it('an uncoercible number is rejected in place — the editor stays open', async () => {
    const provider = makeProvider();
    const journal = new EditJournal();
    const { host, root } = await mount(
      <DataGrid provider={provider} journal={journal} view={EMPTY_VIEW} />,
    );
    const cell = selectFirstCell(host);
    await settle();
    // Move to the Revenue (numeric) column and edit.
    await act(async () => pressKey(cell, 'ArrowRight'));
    await act(async () => pressKey(cell, 'F2'));
    const input = host.querySelector('[role="gridcell"] input') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, 'not-a-number');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await act(async () => pressKey(input, 'Enter'));
    await settle();

    expect(journal.dirtyCount).toBe(0);
    const stillOpen = host.querySelector('[role="gridcell"] input') as HTMLInputElement;
    expect(stillOpen).toBeTruthy();
    expect(stillOpen.className).toContain('squisq-grid-editor--error');
    expect(stillOpen.title).toBe('not a number');

    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });

  it('copy writes TSV text/plain and an HTML table for the selection', async () => {
    const provider = makeProvider();
    const { host, root } = await mount(<DataGrid provider={provider} view={EMPTY_VIEW} />);
    const cell = selectFirstCell(host);
    await settle();
    // Extend the selection to the full 3×2 grid, then let prefetch settle.
    await act(async () => pressKey(cell, 'End', { ctrlKey: true, shiftKey: true }));
    await settle();

    const payload = new Map<string, string>();
    const copy = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(copy, 'clipboardData', {
      value: { setData: (type: string, data: string) => payload.set(type, data) },
    });
    await act(async () => cell.dispatchEvent(copy));

    expect(copy.defaultPrevented).toBe(true);
    expect(payload.get('text/plain')).toBe('West\t100\nEast\t2000\nNorth\t30');
    expect(payload.get('text/html')).toBe(
      '<table><tr><td>West</td><td>100</td></tr><tr><td>East</td><td>2000</td></tr><tr><td>North</td><td>30</td></tr></table>',
    );
    expect(host.querySelector('.squisq-grid-status')?.textContent).toContain('Copied 3×2 cells.');

    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });

  describe('copying more rows than the grid has on screen', () => {
    /** Mount `rowCount`×20 cells named `row:col`, select with `keys`, and copy. */
    async function copyFrom(
      rowCount: number,
      keys: [string, KeyboardEventInit][],
      gate?: (start: number) => Promise<void>,
    ): Promise<{ lines: string[]; status: string }> {
      const provider = new TableStoreClient(
        {
          headers: Array.from({ length: 20 }, (_, col) => `C${col}`),
          cells: Array.from({ length: rowCount }, (_, row) =>
            Array.from({ length: 20 }, (_, col) => `${row}:${col}`),
          ),
        },
        { forceLocal: true },
      );
      const { host, root } = await mount(<DataGrid provider={provider} view={EMPTY_VIEW} />);
      const cell = selectFirstCell(host);
      await settle();
      if (gate) {
        const rows = provider.rows.bind(provider);
        provider.rows = async (start, count) => {
          await gate(start);
          return rows(start, count);
        };
      }
      for (const [key, init] of keys) await act(async () => pressKey(cell, key, init));
      for (let i = 0; i < 5; i++) await settle();

      const written = new Map<string, string>();
      const copy = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(copy, 'clipboardData', {
        value: { setData: (type: string, value: string) => written.set(type, value) },
      });
      await act(async () => focusedCell(host)!.dispatchEvent(copy));
      const status = host.querySelector('.squisq-grid-status')?.textContent ?? '';
      await act(async () => root.unmount());
      provider.dispose();
      host.remove();
      return { lines: written.get('text/plain')?.split('\n') ?? [], status };
    }

    it('writes the values of every row in a long column', async () => {
      const { lines, status } = await copyFrom(3000, [
        ['ArrowDown', { ctrlKey: true, shiftKey: true }],
      ]);
      expect(lines).toHaveLength(3000);
      expect(lines[2999]).toBe('2999:0');
      expect(lines.filter((line) => line === '')).toEqual([]);
      expect(status).toContain('Copied 3000×1 cells.');
    });

    it('writes real values up to the cell cap and says where it stopped', async () => {
      const { lines, status } = await copyFrom(3000, [['a', { ctrlKey: true }]]);
      expect(lines).toHaveLength(2500);
      expect(lines[2499]!.split('\t')[19]).toBe('2499:19');
      expect(status).toContain('Copy truncated to 2500 rows');
    });

    it('stops at the first row that has not loaded instead of writing blanks', async () => {
      const { lines, status } = await copyFrom(
        3000,
        [['ArrowDown', { ctrlKey: true, shiftKey: true }]],
        (start) => (start < 400 ? Promise.resolve() : new Promise(() => {})),
      );
      expect(lines).toHaveLength(400);
      expect(lines[399]).toBe('399:0');
      expect(status).toContain('Copied only the first 400 of 3000 rows');
    });
  });

  it('copy follows a changed sort order without requiring a new selection', async () => {
    const provider = makeProvider();
    const { host, root } = await mount(<DataGrid provider={provider} view={EMPTY_VIEW} />);
    try {
      const cell = selectFirstCell(host);
      await settle();
      await act(async () => pressKey(cell, 'End', { ctrlKey: true, shiftKey: true }));
      await settle();
      await act(async () =>
        root.render(
          <DataGrid
            provider={provider}
            view={{ sort: [{ column: 'Revenue', dir: 'desc' }], filter: [] }}
          />,
        ),
      );
      await settle();
      await settle();
      const payload = new Map<string, string>();
      const copy = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(copy, 'clipboardData', {
        value: { setData: (type: string, data: string) => payload.set(type, data) },
      });
      await act(async () => focusedCell(host)!.dispatchEvent(copy));
      expect(payload.get('text/plain')).toBe('East\t2000\nWest\t100\nNorth\t30');
    } finally {
      await act(async () => root.unmount());
      provider.dispose();
      host.remove();
    }
  });

  it('editing a sorted column raises the refresh affordance; clicking re-sorts', async () => {
    const provider = makeProvider();
    const journal = new EditJournal();
    const view: TableViewState = { sort: [{ column: 'Revenue', dir: 'desc' }], filter: [] };
    const { host, root } = await mount(
      <DataGrid provider={provider} journal={journal} view={view} />,
    );
    await settle();
    let rows = host.querySelectorAll('.squisq-grid-body [role="row"]');
    expect(rows[0]!.textContent).toContain('East'); // 2000 first

    // Edit the top row's Revenue to a tiny value — order is now stale.
    const cell = selectFirstCell(host);
    await settle();
    await act(async () => pressKey(cell, 'ArrowRight'));
    await act(async () => pressKey(cell, 'F2'));
    const input = host.querySelector('[role="gridcell"] input') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, '1');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await act(async () => pressKey(input, 'Enter'));
    await settle();

    // Never auto re-sorted: the edited row stays where it was.
    rows = host.querySelectorAll('.squisq-grid-body [role="row"]');
    expect(rows[0]!.textContent).toContain('East');
    const refresh = host.querySelector('.squisq-grid-refresh') as HTMLButtonElement;
    expect(refresh?.textContent).toMatch(/refresh/);

    await act(async () => refresh.click());
    await settle();
    rows = host.querySelectorAll('.squisq-grid-body [role="row"]');
    expect(rows[0]!.textContent).toContain('West'); // 100 now tops the desc sort
    expect(host.querySelector('.squisq-grid-refresh')).toBeNull();

    await act(async () => root.unmount());
    provider.dispose();
    host.remove();
  });
});

describe('grid stylesheet', () => {
  const css = readFileSync(resolve(__dirname, '../styles/index.css'), 'utf8');

  it('takes every color and shadow from a token of its own', () => {
    const outsideTokens = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/var\(--squisq-grid-(?:[^()]|\([^()]*\))*\)/g, '');
    expect(outsideTokens.match(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(/gi)).toBeNull();
  });

  it('shows both the ring and the edited mark on the focused cell', () => {
    const style = document.createElement('style');
    style.textContent = css;
    const cell = document.createElement('div');
    cell.className = 'squisq-grid-cell squisq-grid-cell--focus squisq-grid-cell--dirty';
    const grid = document.createElement('div');
    grid.className = 'squisq-grid';
    document.body.append(style, grid, cell);
    const shadow = () => getComputedStyle(cell).getPropertyValue('box-shadow');

    // jsdom never matches `:not(:focus-within)` as false, so the rule for a
    // grid with focus shows only on a cell outside one.
    expect(shadow()).toContain('--squisq-grid-focus-ring');
    expect(shadow()).toContain('--squisq-grid-dirty');
    grid.append(cell);
    expect(shadow()).toContain('--squisq-grid-border');
    expect(shadow()).toContain('--squisq-grid-dirty');
    style.remove();
    grid.remove();
  });

  it('keeps a touch drag on the column resizer from scrolling', () => {
    expect(css).toMatch(/\.squisq-grid-resizer \{[^}]*touch-action: none;/);
  });
});
