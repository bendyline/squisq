import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryContentContainer, scopeContainer } from '@bendyline/squisq/storage';
import {
  ImageEditVersionManager,
  createEmptyImageEditDoc,
  exportImageEditDoc,
  readImageEditDoc,
  writeImageEditDoc,
} from '@bendyline/squisq/imageEdit';
import type { ImageEditDoc, ImageEditLayer } from '@bendyline/squisq/schemas';

vi.mock('@bendyline/squisq/imageEdit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@bendyline/squisq/imageEdit')>();
  // jsdom cannot rasterize; the save feedback is what is under test.
  return {
    ...actual,
    exportImageEditDoc: vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' })),
  };
});

import { ImageEditor, type ImageEditorHandle } from '../ImageEditor';
import { ImageVersionHistoryDropdown } from '../imageEditor/ImageVersionHistoryDropdown';

async function sidecar() {
  const container = scopeContainer(new MemoryContentContainer(), 'pic');
  await writeImageEditDoc(container, createEmptyImageEditDoc(64, 48));
  return container;
}

describe('<ImageEditor> save feedback', () => {
  it('shows a failed write-back instead of only logging it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onExport = vi.fn(async () => {
      throw new Error('disk full');
    });
    render(
      <ImageEditor
        filesContainer={await sidecar()}
        onExport={onExport}
        saveBehavior="export"
        saveFormat="jpeg"
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Save and close' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('disk full');
    expect(screen.getByRole('button', { name: 'Save and close' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
    warn.mockRestore();
  });

  it('saves over a picture whose type the browser cannot write', async () => {
    const onExport = vi.fn(async () => {});
    render(
      <ImageEditor
        filesContainer={await sidecar()}
        onExport={onExport}
        saveBehavior="export"
        saveFormat="webp"
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Save and close' }));
    await waitFor(() => expect(onExport).toHaveBeenCalled());
    expect(vi.mocked(exportImageEditDoc).mock.lastCall?.[2]).toEqual({
      format: 'webp',
      pngFallback: true,
    });
  });

  it('marks the Save button busy and joins concurrent saves', async () => {
    let finish: () => void = () => {};
    const onExport = vi.fn(
      (_blob: Blob, _format: string, _doc: ImageEditDoc) =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const ref = createRef<ImageEditorHandle>();
    render(
      <ImageEditor
        ref={ref}
        filesContainer={await sidecar()}
        onExport={onExport}
        saveBehavior="export"
        saveFormat="jpeg"
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Save and close' }));

    const busy = await screen.findByRole('button', { name: 'Saving…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    // A close arriving mid-save rides the same save.
    const closeSave = ref.current!.save();
    await waitFor(() => expect(onExport).toHaveBeenCalledTimes(1));
    expect(onExport.mock.calls[0]![2]).toEqual(ref.current!.getDoc());

    await act(async () => finish());
    await expect(closeSave).resolves.toBe(true);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Save and close' })).toBeTruthy();
  });
});

/** Reject writes of `state.json` while `failing` is set. */
function unreliable(container: Awaited<ReturnType<typeof sidecar>>) {
  const write = container.writeFile.bind(container);
  const storage = { failing: true };
  container.writeFile = async (path, data, mimeType) => {
    if (storage.failing && path === 'state.json') throw new Error('quota exceeded');
    await write(path, data, mimeType);
  };
  return storage;
}

async function addShape() {
  fireEvent.click(await screen.findByRole('button', { name: 'Add layer' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: /Shape layer/ }));
}

describe('<ImageEditor> that keeps only its layers', () => {
  it.each(['button', 'handle'])('shows a failed save from the %s', async (from) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const container = await sidecar();
    unreliable(container);
    const ref = createRef<ImageEditorHandle>();
    render(<ImageEditor ref={ref} filesContainer={container} />);
    const button = await screen.findByRole('button', { name: 'Save' });
    if (from === 'button') fireEvent.click(button);
    else await act(async () => expect(await ref.current!.save()).toBe(false));

    expect((await screen.findByRole('alert')).textContent).toContain('quota exceeded');
    warn.mockRestore();
  });

  it('shows a failed autosave until the layers are stored', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const container = await sidecar();
    const storage = unreliable(container);
    render(<ImageEditor filesContainer={container} />);
    await addShape();
    expect((await screen.findByRole('alert', {}, { timeout: 3000 })).textContent).toContain(
      'quota exceeded',
    );
    // The editor stays: only a failed load replaces it.
    expect(screen.getByTestId('image-editor')).toBeTruthy();

    storage.failing = false;
    await addShape();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull(), { timeout: 3000 });
    expect((await readImageEditDoc(container))?.layers).toHaveLength(2);
    warn.mockRestore();
  });
});

describe('<ImageEditor> version history', () => {
  async function openHistory() {
    const container = await sidecar();
    const versions = new ImageEditVersionManager(container);
    await versions.saveVersion({ now: new Date(Date.UTC(2026, 0, 1)) });
    const ref = createRef<ImageEditorHandle>();
    render(
      <ImageEditor
        ref={ref}
        filesContainer={container}
        allowVersioning
        versioningAutoSaveIdleMs={0}
      />,
    );
    await addShape();
    const history = await screen.findByTestId('image-editor-history-trigger');
    const layers = () => ref.current!.getDoc()!.layers.length;
    return { container, versions, history, layers };
  }

  it('keeps edits that could not be stored when reverting', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { container, versions, history, layers } = await openHistory();
    const storage = unreliable(container);
    const write = container.writeFile;
    container.writeFile = async (path, data, mimeType) => {
      try {
        await write(path, data, mimeType);
      } finally {
        if (path === 'state.json') storage.failing = false;
      }
    };
    fireEvent.click(history);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert' }));
    await waitFor(() => expect(layers()).toBe(0));

    const [newest] = await versions.listVersions();
    expect((await versions.readVersion(newest!))?.layers).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
    warn.mockRestore();
  });

  it('says so when a version can no longer be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { container, versions, history, layers } = await openHistory();
    fireEvent.click(history);
    const revert = await screen.findByRole('button', { name: 'Revert' });
    for (const { path } of await versions.listVersions()) await container.removeFile(path);
    fireEvent.click(revert);

    expect((await screen.findByRole('alert')).textContent).toContain('no longer stored');
    expect(screen.getByTestId('image-editor-history-popover')).toBeTruthy();
    expect(layers()).toBe(1);
    warn.mockRestore();
  });

  it('offers the state before a revert, and marks the shown one as current', async () => {
    const { history, layers } = await openHistory();
    fireEvent.click(history);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert' }));
    await waitFor(() => expect(layers()).toBe(0));

    fireEvent.click(history);
    const current = await screen.findByText('Current');
    expect(current.closest('li')!.textContent).toContain('Original');
    const buttons = screen.getAllByRole<HTMLButtonElement>('button', { name: 'Revert' });
    expect(buttons.map((button) => button.disabled)).toEqual([false, true]);
    fireEvent.click(buttons[0]!);
    await waitFor(() => expect(layers()).toBe(1));
  });
});

describe('<ImageVersionHistoryDropdown>', () => {
  const shape = (id: string, patch: Partial<ImageEditLayer> = {}) =>
    ({
      id,
      name: id,
      type: 'shape',
      position: { x: 0, y: 0, width: 10, height: 10 },
      content: { shape: 'rect' },
      ...patch,
    }) as ImageEditLayer;
  const arrow = (x: number) =>
    shape('Arrow', {
      type: 'path',
      position: { x, y: 0, width: 10, height: 10 },
      content: { d: `M ${x} 0 L ${x + 10} 10` },
    } as Partial<ImageEditLayer>);
  const picture = (...layers: ImageEditLayer[]): ImageEditDoc => ({
    ...createEmptyImageEditDoc(64, 48),
    layers,
  });

  /** Open the popover on versions given oldest first. */
  function openVersions(docs: Array<ImageEditDoc | null | Error>) {
    const versions = docs.map((_, index) => ({
      path: String(index),
      timestamp: new Date(2026, 0, 1 + index),
    }));
    const versioning = {
      listVersions: async () => versions,
      readVersion: vi.fn(async ({ path }: { path: string }) => {
        const doc = docs[Number(path)];
        if (doc instanceof Error) throw doc;
        return doc;
      }),
    };
    render(
      <ImageVersionHistoryDropdown
        versioning={versioning as unknown as ImageEditVersionManager}
        currentDoc={createEmptyImageEditDoc(1, 1)}
        container={new MemoryContentContainer()}
        onRevert={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('image-editor-history-trigger'));
    const summaries = () =>
      [...document.querySelectorAll('.squisq-image-editor-version-popover__summary')].map(
        (row) => row.textContent,
      );
    return { versioning, summaries };
  }

  it.each([
    ['Hid “A”', [shape('A', { visible: false }), shape('B')]],
    ['Changed the opacity of “A”', [shape('A', { opacity: 0.5 }), shape('B')]],
    ['Changed the blending of “A”', [shape('A', { blendMode: 'multiply' }), shape('B')]],
    ['Renamed “A” to “Sky”', [shape('A', { name: 'Sky' }), shape('B')]],
    ['Locked “A”', [shape('A', { locked: true }), shape('B')]],
    ['Reordered layers', [shape('B'), shape('A')]],
    ['No changes', [shape('A', { visible: true, opacity: 1, locked: false }), shape('B')]],
  ])('says %s', async (summary, layers) => {
    const { summaries } = openVersions([picture(shape('A'), shape('B')), picture(...layers)]);
    await waitFor(() => expect(summaries()).toEqual([summary, 'Original']));
  });

  it('calls a moved arrow moved', async () => {
    const { summaries } = openVersions([picture(arrow(0)), picture(arrow(5))]);
    await waitFor(() => expect(summaries()).toEqual(['Moved “Arrow”', 'Original']));
  });

  it('says which versions cannot be read and compares the others', async () => {
    const { summaries, versioning } = openVersions([
      picture(),
      null,
      new Error('not JSON'),
      picture(shape('A')),
    ]);
    const unreadable = 'This version can’t be read';
    await waitFor(() =>
      expect(summaries()).toEqual(['Added “A”', unreadable, unreadable, 'Original']),
    );
    expect(versioning.readVersion).toHaveBeenCalledTimes(4);
  });

  it('says so when the versions cannot be listed', async () => {
    const versioning = { listVersions: () => Promise.reject(new Error('access was denied')) };
    render(
      <ImageVersionHistoryDropdown
        versioning={versioning as unknown as ImageEditVersionManager}
        currentDoc={createEmptyImageEditDoc(1, 1)}
        container={new MemoryContentContainer()}
        onRevert={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('image-editor-history-trigger'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Couldn’t list the versions: access was denied',
    );
    expect(screen.queryByText('No snapshots yet')).toBeNull();
  });
});

describe('<ImageEditor> Export menu', () => {
  function captureDownloads(): { names: string[]; restore: () => void } {
    const names: string[] = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    return { names, restore: () => spy.mockRestore() };
  }

  it('downloads a copy instead of writing back when Save writes the picture back', async () => {
    const downloads = captureDownloads();
    const onExport = vi.fn(async () => {});
    render(
      <ImageEditor
        filesContainer={await sidecar()}
        onExport={onExport}
        saveBehavior="export"
        saveFormat="png"
        exportBasename="photo"
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Export/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Export as JPEG' }));

    await waitFor(() => expect(downloads.names).toEqual(['photo.jpg']));
    // A JPEG must never reach the host that writes over the PNG.
    expect(onExport).not.toHaveBeenCalled();
    downloads.restore();
  });

  it('still hands Export to the host when Save only keeps the layers', async () => {
    const downloads = captureDownloads();
    const onExport = vi.fn(async (_blob: Blob, _format: string, _doc: ImageEditDoc) => {});
    render(<ImageEditor filesContainer={await sidecar()} onExport={onExport} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Export/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Export as WebP' }));

    await waitFor(() => expect(onExport).toHaveBeenCalledTimes(1));
    expect(onExport.mock.calls[0]![1]).toBe('webp');
    expect(downloads.names).toEqual([]);
    downloads.restore();
  });
});
