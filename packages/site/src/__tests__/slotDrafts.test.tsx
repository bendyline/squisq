import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalForageAdapter } from '@bendyline/squisq/storage';
import { StorageToolbar } from '../StorageToolbar';
import {
  createSlotContentContainer,
  getAllSlotMeta,
  getSlotMeta,
  loadSlot,
  saveSlot,
} from '../slotStorage';

// An independent connection seeds the persisted records as an earlier release
// would. In jsdom localForage uses its localStorage fallback.
const db = new LocalForageAdapter({ name: 'squisq-site', storeName: 'slots' });

function toolbar(source: string, onLoad = vi.fn()) {
  return render(
    <StorageToolbar
      activeSlot={0}
      currentSource={source}
      isDark={false}
      onLoad={onLoad}
      onSlotChange={vi.fn()}
    />,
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
    expect(await getSlotMeta(0)).toEqual({ name: 'Slot 1', lastModified: null, mediaCount: 0 });
  });

  it('preserves the previous draft on a failed save, then commits text and name together on retry', async () => {
    await db.set('slot:0:doc', 'previous draft');
    const legacyMeta = {
      name: 'Travel journal',
      lastModified: '2026-11-30T01:02:03Z',
      mediaCount: 0,
    };
    await db.set('slot:0:meta', legacyMeta);
    const bytes = new TextEncoder().encode('timing');
    await createSlotContentContainer(0).writeFile('take.timing.json', bytes);
    const first = toolbar('edited draft');
    await screen.findByRole('option', { name: /Travel journal/ });

    const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Storage is full', 'QuotaExceededError');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/Try Save again/);
    expect(await loadSlot(0)).toBe('previous draft');
    expect(await getSlotMeta(0)).toEqual({ ...legacyMeta, mediaCount: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved to Slot 1');
    expect(writes.mock.calls.map(([key]) => key)).toEqual([
      expect.stringMatching(/slot:0:doc$/),
      expect.stringMatching(/slot:0:doc$/),
    ]);
    first.unmount();

    const onLoad = vi.fn();
    toolbar('', onLoad);
    await screen.findByRole('option', { name: /Travel journal/ });
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));
    await waitFor(() => expect(onLoad).toHaveBeenCalledWith('edited draft'));
    expect(await createSlotContentContainer(0).readFile('take.timing.json')).toEqual(bytes.buffer);
  });

  it('reports storage read errors and retries the listing and Load', async () => {
    await saveSlot(0, 'recover me');
    vi.spyOn(Storage.prototype, 'key').mockImplementationOnce(() => {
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

  it('derives occupancy from the document and counts media independently of saves', async () => {
    await db.set('slot:0:meta', { name: 'stale metadata' });
    expect((await getAllSlotMeta())[0]).toBeNull();
    await saveSlot(0, '', 'Blank draft');
    const container = createSlotContentContainer(0);
    await container.writeFile('image.png', new Uint8Array([1, 2]));
    expect((await getAllSlotMeta())[0]).toMatchObject({ name: 'Blank draft', mediaCount: 1 });
    await container.removeFile('image.png');
    expect(await getSlotMeta(0)).toMatchObject({ name: 'Blank draft', mediaCount: 0 });
    expect(await loadSlot(0)).toBe('');
  });
});
