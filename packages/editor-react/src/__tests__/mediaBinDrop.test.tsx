import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MediaBin } from '../MediaBin.js';
import { fakeMediaBinProvider } from './fakeMediaBinProvider';

function dataTransfer(files: File[], itemTypes: string[]) {
  return {
    files,
    items: itemTypes.map((type) => ({ kind: 'file', type })),
    types: ['Files'],
    dropEffect: 'none',
  };
}

describe('MediaBin media drop target', () => {
  it('shows a red-dot Record button and delegates opening the recorder to its host', async () => {
    const { provider } = fakeMediaBinProvider();
    const onRecord = vi.fn();
    const { container } = render(
      <MediaBin mediaProvider={provider} isDark onRecord={onRecord} isRecorderOpen />,
    );

    const recordButton = screen.getByRole('button', { name: 'Record media' });
    expect(recordButton.getAttribute('aria-haspopup')).toBe('dialog');
    expect(recordButton.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.squisq-media-bin-record-dot')).not.toBeNull();

    fireEvent.click(recordButton);
    expect(onRecord).toHaveBeenCalledOnce();
  });

  it('shows a drop affordance and uploads a dropped image through the normal callback', async () => {
    const { provider, added } = fakeMediaBinProvider();
    const onMediaUploaded = vi.fn();
    const image = new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' });
    Object.defineProperty(image, 'arrayBuffer', {
      configurable: true,
      value: async () => new Uint8Array([1, 2, 3]).buffer,
    });

    const { container } = render(
      <MediaBin mediaProvider={provider} isDark onMediaUploaded={onMediaUploaded} />,
    );
    const bin = container.querySelector('.squisq-media-bin') as HTMLElement;
    const transfer = dataTransfer([image], ['image/png']);
    await screen.findByText('No files yet.');

    fireEvent.dragEnter(bin, { dataTransfer: transfer });
    expect(bin.classList.contains('squisq-media-bin--drop-active')).toBe(true);
    expect(screen.getByText('Drop media here')).toBeTruthy();

    fireEvent.drop(bin, { dataTransfer: transfer });

    await waitFor(() => expect(added).toEqual(['attachments/photo.png']));
    expect(onMediaUploaded).toHaveBeenCalledWith('attachments/photo.png', 'photo.png', 'image/png');
    expect(await screen.findByText('photo.png')).toBeTruthy();
    expect(screen.queryByText('Drop media here')).toBeNull();
  });

  it('uploads dropped video and audio, typing an untyped file from its extension', async () => {
    const { provider, added } = fakeMediaBinProvider();
    const onMediaUploaded = vi.fn();
    const video = new File([new Uint8Array([1, 2, 3])], 'clip.mp4', { type: 'video/mp4' });
    const audio = new File([new Uint8Array([4, 5])], 'take.mp3', { type: '' });
    for (const file of [video, audio]) {
      Object.defineProperty(file, 'arrayBuffer', {
        configurable: true,
        value: async () => new Uint8Array([1, 2, 3]).buffer,
      });
    }

    const { container } = render(
      <MediaBin mediaProvider={provider} isDark={false} onMediaUploaded={onMediaUploaded} />,
    );
    const bin = container.querySelector('.squisq-media-bin') as HTMLElement;
    const transfer = dataTransfer([video, audio], ['video/mp4', '']);
    await screen.findByText('No files yet.');

    fireEvent.dragEnter(bin, { dataTransfer: transfer });
    expect(bin.classList.contains('squisq-media-bin--drop-active')).toBe(true);

    fireEvent.drop(bin, { dataTransfer: transfer });

    await waitFor(() => expect(added).toEqual(['attachments/clip.mp4', 'attachments/take.mp3']));
    expect(onMediaUploaded).toHaveBeenCalledWith('attachments/clip.mp4', 'clip.mp4', 'video/mp4');
    expect(onMediaUploaded).toHaveBeenCalledWith('attachments/take.mp3', 'take.mp3', 'audio/mpeg');
  });

  function upload(container: HTMLElement, files: File[]) {
    for (const file of files) {
      Object.defineProperty(file, 'arrayBuffer', {
        configurable: true,
        value: async () => new TextEncoder().encode(file.name).buffer,
      });
    }
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files } });
  }

  it('stores a data file in the document’s data folder under an unused name', async () => {
    const { provider, added } = fakeMediaBinProvider();
    const onMediaUploaded = vi.fn();
    const { container } = render(
      <MediaBin mediaProvider={provider} isDark={false} onMediaUploaded={onMediaUploaded} />,
    );
    await screen.findByText('No files yet.');
    for (const expected of ['sales.csv', 'sales-1.csv']) {
      upload(container, [new File(['a'], 'sales.csv', { type: 'text/csv' })]);
      const path = `attachments/document_files/data/${expected}`;
      await waitFor(() =>
        expect(onMediaUploaded).toHaveBeenLastCalledWith(path, 'sales.csv', 'text/csv'),
      );
      await screen.findByText(expected);
    }
    expect(added).toHaveLength(2);
  });

  it('names the file that failed and still stores the others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { provider } = fakeMediaBinProvider();
    const store = provider.addMedia;
    provider.addMedia = async (name, data, mimeType) => {
      if (name === 'two.png') throw new Error('storage is full');
      return store(name, data, mimeType);
    };
    const { container, rerender } = render(<MediaBin mediaProvider={provider} isDark={false} />);
    await screen.findByText('No files yet.');
    upload(
      container,
      ['one.png', 'two.png', 'three.png'].map(
        (name) => new File(['x'], name, { type: 'image/png' }),
      ),
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('two.png');
    expect(alert.textContent).toContain('storage is full');
    expect(await screen.findByText('one.png')).toBeTruthy();
    expect(await screen.findByText('three.png')).toBeTruthy();
    expect(warn).toHaveBeenCalled();
    // The shell asks for a re-scan after each stored file.
    rerender(<MediaBin mediaProvider={provider} isDark={false} refreshKey={1} />);
    await waitFor(() =>
      expect(container.querySelector('[aria-busy="false"].squisq-media-bin')).not.toBeNull(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
    warn.mockRestore();
  });

  it('says so when a file cannot be removed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { provider } = fakeMediaBinProvider([{ name: 'a.png', mimeType: 'image/png', size: 1 }]);
    provider.removeMedia = async () => {
      throw new Error('locked');
    };
    const onMediaRemoved = vi.fn();
    render(<MediaBin mediaProvider={provider} isDark={false} onMediaRemoved={onMediaRemoved} />);
    fireEvent.contextMenu(await screen.findByText('a.png'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove image' }));
    expect((await screen.findByRole('alert')).textContent).toContain('a.png');
    expect(onMediaRemoved).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('offers no way to add, record or remove files when read-only', async () => {
    const { provider, added } = fakeMediaBinProvider([
      { name: 'a.png', mimeType: 'image/png', size: 1 },
    ]);
    const { container } = render(
      <MediaBin mediaProvider={provider} isDark={false} onRecord={vi.fn()} readOnly />,
    );
    const item = await screen.findByText('a.png');
    expect(screen.queryByRole('button', { name: 'Add files' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record media' })).toBeNull();
    fireEvent.contextMenu(item);
    expect(screen.queryByRole('menuitem')).toBeNull();
    const bin = container.querySelector('.squisq-media-bin') as HTMLElement;
    const transfer = dataTransfer([new File(['x'], 'b.png', { type: 'image/png' })], ['image/png']);
    fireEvent.dragEnter(bin, { dataTransfer: transfer });
    expect(bin.classList.contains('squisq-media-bin--drop-active')).toBe(false);
    fireEvent.drop(bin, { dataTransfer: transfer });
    await waitFor(() => expect(added).toEqual([]));
  });

  it('does not activate or upload for a non-media file', async () => {
    const { provider, added } = fakeMediaBinProvider();
    const text = new File(['notes'], 'notes.txt', { type: 'text/plain' });
    Object.defineProperty(text, 'arrayBuffer', {
      configurable: true,
      value: async () => new TextEncoder().encode('notes').buffer,
    });
    const { container } = render(<MediaBin mediaProvider={provider} isDark={false} />);
    const bin = container.querySelector('.squisq-media-bin') as HTMLElement;
    const transfer = dataTransfer([text], ['text/plain']);
    await screen.findByText('No files yet.');

    fireEvent.dragEnter(bin, { dataTransfer: transfer });
    expect(bin.classList.contains('squisq-media-bin--drop-active')).toBe(false);
    expect(screen.queryByText('Drop media here')).toBeNull();

    fireEvent.drop(bin, { dataTransfer: transfer });
    // Long enough for an upload to reach the provider.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(added).toEqual([]);
  });

  it('stores every file of a drop it accepted', async () => {
    const { provider, added } = fakeMediaBinProvider();
    const { container } = render(<MediaBin mediaProvider={provider} isDark={false} />);
    const bin = container.querySelector('.squisq-media-bin')!;
    await screen.findByText('No files yet.');
    const files = ['readings.dat', 'clip.mp4', 'notes.pdf'].map((name) =>
      Object.assign(new File(['x'], name), { arrayBuffer: async () => new ArrayBuffer(1) }),
    );
    const transfer = dataTransfer(files, ['', 'video/mp4', 'application/pdf']);
    fireEvent.dragEnter(bin, { dataTransfer: transfer });
    fireEvent.drop(bin, { dataTransfer: transfer });
    await waitFor(() => expect(added).toEqual(files.map((file) => `attachments/${file.name}`)));
  });

  it('reports the files of one upload together, in the order picked', async () => {
    const { provider } = fakeMediaBinProvider();
    const events: string[] = [];
    const store = provider.addMedia;
    provider.addMedia = async (name, ...rest) => {
      const path = await store(name, ...rest);
      events.push(`stored ${name}`);
      return path;
    };
    const onMediaUploaded = (_path: string, name: string) => {
      events.push(`reported ${name}`);
      // Where React would render what a report changed.
      queueMicrotask(() => events.push('render'));
    };
    const { container } = render(
      <MediaBin mediaProvider={provider} isDark={false} onMediaUploaded={onMediaUploaded} />,
    );
    await screen.findByText('No files yet.');
    upload(
      container,
      ['a.png', 'b.png'].map((name) => new File(['x'], name, { type: 'image/png' })),
    );
    await screen.findByText('b.png');
    expect(events.slice(0, 5)).toEqual([
      'stored a.png',
      'stored b.png',
      'reported a.png',
      'reported b.png',
      'render',
    ]);
  });

  it('shows why instead of an empty panel when the files cannot be listed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { provider } = fakeMediaBinProvider();
    provider.listMedia = () => Promise.reject(new Error('access was denied'));
    render(<MediaBin mediaProvider={provider} isDark={false} />);
    expect((await screen.findByRole('alert')).textContent).toContain('access was denied');
    expect(screen.queryByText('No files yet.')).toBeNull();
    warn.mockRestore();
  });

  it('keeps showing the open document’s files when an upload to another one ends', async () => {
    const former = fakeMediaBinProvider();
    const store = former.provider.addMedia;
    let finish = () => {};
    former.provider.addMedia = async (...args) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return store(...args);
    };
    const current = fakeMediaBinProvider([
      { name: 'attachments/current.csv', mimeType: 'text/csv', size: 1 },
    ]);
    const { container, rerender } = render(
      <MediaBin mediaProvider={former.provider} isDark={false} />,
    );
    await screen.findByText('No files yet.');
    const slow = Object.assign(new File(['x'], 'slow.pdf'), {
      arrayBuffer: async () => new ArrayBuffer(1),
    });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [slow] } });
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));

    rerender(<MediaBin mediaProvider={current.provider} isDark={false} />);
    await screen.findByText('current.csv');
    finish();
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(former.added).toEqual(['attachments/slow.pdf']);
    expect(screen.queryByText('slow.pdf')).toBeNull();
    expect(screen.getByText('current.csv')).toBeTruthy();
  });

  it('drags a file out under its whole name', async () => {
    const { provider } = fakeMediaBinProvider([
      { name: 'attachments/my_data.zip', mimeType: 'application/zip', size: 1 },
    ]);
    render(<MediaBin mediaProvider={provider} isDark={false} />);
    const setData = vi.fn();
    const item = (await screen.findByText('my_data.zip')).closest('.squisq-media-bin-item')!;
    fireEvent.dragStart(item, { dataTransfer: { setData } });
    expect(setData).toHaveBeenCalledWith('text/plain', '[my_data.zip](attachments/my_data.zip)');
  });

  it('makes video and audio entries draggable with playable-media source', async () => {
    const { provider } = fakeMediaBinProvider([
      { name: 'video/screen.webm', mimeType: 'video/webm', size: 1200 },
      { name: 'audio/narration.ogg', mimeType: 'audio/ogg', size: 800 },
    ]);
    render(<MediaBin mediaProvider={provider} isDark={false} />);

    const videoItem = (await screen.findByText('screen.webm')).closest(
      '.squisq-media-bin-item',
    ) as HTMLElement;
    const audioItem = screen
      .getByText('narration.ogg')
      .closest('.squisq-media-bin-item') as HTMLElement;
    expect(videoItem.getAttribute('draggable')).toBe('true');
    expect(audioItem.getAttribute('draggable')).toBe('true');

    const values = new Map<string, string>();
    const transfer = {
      setData: vi.fn((type: string, value: string) => values.set(type, value)),
      effectAllowed: 'none',
    };
    fireEvent.dragStart(videoItem, { dataTransfer: transfer });

    expect(values.get('text/plain')).toBe(
      '<video src="video/screen.webm" controls width="480"></video>',
    );
    expect(JSON.parse(values.get('application/x-squisq-media') ?? '{}')).toMatchObject({
      name: 'video/screen.webm',
      mimeType: 'video/webm',
    });
    expect(transfer.effectAllowed).toBe('copy');
  });
});
