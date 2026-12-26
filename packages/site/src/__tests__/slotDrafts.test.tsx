import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalForageAdapter } from '@bendyline/squisq/storage';
import { StorageToolbar } from '../StorageToolbar';
import { createSlotContentContainer, getAllSlotMeta, loadSlot, saveSlot } from '../slotStorage';

// An independent connection seeds the persisted records as an earlier release
// would. In jsdom localForage uses its localStorage fallback.
const db = new LocalForageAdapter({ name: 'squisq-site', storeName: 'slots' });

function toolbar(source: string, onLoad = vi.fn()) {
  return render(
    <StorageToolbar activeSlot={0} currentSource={source} onLoad={onLoad} onSlotChange={vi.fn()} />,
  );
}

describe('saved slot drafts', () => {
  beforeEach(() => db.clear());
  afterEach(() => vi.restoreAllMocks());

  it('makes a legacy draft with no metadata loadable, including an empty string', async () => {
    await db.set('slot:0:doc', '');
    const onLoad = vi.fn();
    toolbar('unsaved edits', onLoad);
    await screen.findByRole('option', { name: 'Slot 2 — empty' });
    expect(screen.getByRole('option', { name: 'Slot 1' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));
    await waitFor(() => expect(onLoad).toHaveBeenCalledWith(''));
    expect((await getAllSlotMeta())[0]).toEqual({ lastModified: null });
  });

  it('preserves the previous draft on a failed save, then commits text and date together on retry', async () => {
    await db.set('slot:0:doc', 'previous draft');
    const legacyMeta = { lastModified: '2026-11-30T01:02:03Z' };
    await db.set('slot:0:meta', legacyMeta);
    const bytes = new TextEncoder().encode('timing');
    await createSlotContentContainer(0).writeFile('take.timing.json', bytes);
    const first = toolbar('edited draft');
    const dated = (iso: string) => `Slot 1 (${new Date(iso).toLocaleDateString()})`;
    await screen.findByRole('option', { name: dated(legacyMeta.lastModified) });

    const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Storage is full', 'QuotaExceededError');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/Try Save again/);
    expect(await loadSlot(0)).toBe('previous draft');
    expect((await getAllSlotMeta())[0]).toEqual(legacyMeta);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved to Slot 1');
    expect(writes.mock.calls.map(([key]) => key)).toEqual([
      expect.stringMatching(/slot:0:doc$/),
      expect.stringMatching(/slot:0:doc$/),
    ]);
    first.unmount();

    const saved = (await getAllSlotMeta())[0];
    expect(saved?.lastModified).toBeTruthy();
    expect(saved).not.toEqual(legacyMeta);
    const onLoad = vi.fn();
    toolbar('', onLoad);
    await screen.findByRole('option', { name: dated(saved!.lastModified!) });
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));
    await waitFor(() => expect(onLoad).toHaveBeenCalledWith('edited draft'));
    expect(await createSlotContentContainer(0).readFile('take.timing.json')).toEqual(bytes.buffer);
  });

  it('reports storage read errors and retries the listing and Load', async () => {
    await saveSlot(0, 'recover me');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new Error('temporarily unavailable');
    });
    const onLoad = vi.fn();
    toolbar('', onLoad);
    await screen.findByRole('alert');
    expect(screen.queryByRole('option', { name: /empty/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('option', { name: 'Slot 2 — empty' });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new Error('read interrupted');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));
    await screen.findByText(/Try Load again/);
    expect(onLoad).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));
    await waitFor(() => expect(onLoad).toHaveBeenCalledWith('recover me'));
  });

  it('derives occupancy from the document, not from metadata or media', async () => {
    await db.set('slot:0:meta', { lastModified: '2026-11-30T01:02:03Z' });
    await createSlotContentContainer(0).writeFile('image.png', new Uint8Array([1, 2]));
    expect((await getAllSlotMeta())[0]).toBeNull();
    await saveSlot(0, '');
    expect((await getAllSlotMeta())[0]).not.toBeNull();
    expect(await loadSlot(0)).toBe('');
  });
});
