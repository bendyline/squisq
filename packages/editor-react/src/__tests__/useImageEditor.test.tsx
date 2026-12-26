import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import {
  readImageEditDoc,
  writeImageEditDoc,
  createEmptyImageEditDoc,
} from '@bendyline/squisq/imageEdit';
import { useImageEditor } from '../imageEditor/useImageEditor.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:stub');
});

describe('useImageEditor', () => {
  it('loads an existing state.json from the container', async () => {
    const container = new MemoryContentContainer();
    const doc = createEmptyImageEditDoc(120, 80);
    await writeImageEditDoc(container, doc);

    const { result } = renderHook(() => useImageEditor({ container, persistDebounceMs: 5 }));

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.state?.doc.canvas.width).toBe(120);
    expect(result.current.error).toBe(null);
  });

  it('seeds an empty doc when no state.json and no initialSrc', async () => {
    const container = new MemoryContentContainer();
    const { result } = renderHook(() => useImageEditor({ container, persistDebounceMs: 5 }));

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.state?.doc.layers).toHaveLength(0);
    // The seed should have been written back to the container.
    const persisted = await readImageEditDoc(container);
    expect(persisted).not.toBeNull();
  });

  it('reports a picture that cannot be decoded and stores nothing for it', async () => {
    class UndecodableImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_url: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal('Image', UndecodableImage);
    const container = new MemoryContentContainer();
    const { result } = renderHook(() =>
      useImageEditor({ container, initialSrc: 'data:image/jpeg;base64,AAAAGGZ0eXBoZWlj' }),
    );
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error!.message).toContain('could not be decoded');
    expect(result.current.state).toBeNull();
    expect(await container.listFiles()).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('persists state.json after a debounced action', async () => {
    const container = new MemoryContentContainer();
    await writeImageEditDoc(container, createEmptyImageEditDoc(50, 50));

    const { result } = renderHook(() => useImageEditor({ container, persistDebounceMs: 5 }));
    await waitFor(() => expect(result.current.ready).toBe(true));

    act(() => {
      result.current.dispatch({
        type: 'add-layer',
        layer: {
          type: 'shape',
          position: { x: 0, y: 0, width: 10, height: 10 },
          content: { shape: 'rect', fill: '#000' },
        },
      });
    });

    await waitFor(() => expect(result.current.state?.dirty).toBe(false), {
      timeout: 500,
    });

    const persisted = await readImageEditDoc(container);
    expect(persisted?.layers).toHaveLength(1);
  });

  it('uploadAsset writes bytes under assets/ and returns the path', async () => {
    const container = new MemoryContentContainer();
    await writeImageEditDoc(container, createEmptyImageEditDoc(10, 10));

    const { result } = renderHook(() => useImageEditor({ container, persistDebounceMs: 5 }));
    await waitFor(() => expect(result.current.ready).toBe(true));

    const bytes = new Uint8Array([1, 2, 3, 4]);
    // jsdom's Blob predates the arrayBuffer() method on some versions, so
    // shim a minimal Blob-like that the hook only needs `.arrayBuffer()`
    // and `.type` from.
    const file = {
      type: 'image/png',
      arrayBuffer: async () => bytes.buffer,
    } as unknown as Blob;
    let path = '';
    await act(async () => {
      path = await result.current.uploadAsset(file, 'pic.png');
    });
    expect(path).toMatch(/^assets\/.+\.png$/);
    const written = await container.readFile(path);
    expect(written).not.toBeNull();
    expect(written!.byteLength).toBe(4);
  });

  it('flush writes synchronously and clears dirty', async () => {
    const container = new MemoryContentContainer();
    await writeImageEditDoc(container, createEmptyImageEditDoc(10, 10));

    const { result } = renderHook(
      () => useImageEditor({ container, persistDebounceMs: 100000 }), // effectively disabled
    );
    await waitFor(() => expect(result.current.ready).toBe(true));

    act(() => {
      result.current.dispatch({
        type: 'set-canvas',
        canvas: { width: 25, height: 25 },
      });
    });
    expect(result.current.state?.dirty).toBe(true);

    await act(async () => {
      await result.current.flush();
    });
    expect(result.current.state?.dirty).toBe(false);
    const persisted = await readImageEditDoc(container);
    expect(persisted?.canvas.width).toBe(25);
  });

  it('does not mark a newer edit clean when an older write resolves', async () => {
    const container = new MemoryContentContainer();
    await writeImageEditDoc(container, createEmptyImageEditDoc(10, 10));
    const originalWrite = container.writeFile.bind(container);
    const gate = deferred<void>();
    const started = deferred<void>();
    let writes = 0;
    vi.spyOn(container, 'writeFile').mockImplementation(async (...args) => {
      writes += 1;
      if (writes === 1) {
        started.resolve();
        await gate.promise;
      }
      return originalWrite(...args);
    });
    const { result } = renderHook(() => useImageEditor({ container, persistDebounceMs: 5 }));
    await waitFor(() => expect(result.current.ready).toBe(true));

    act(() => result.current.dispatch({ type: 'set-canvas', canvas: { width: 20, height: 20 } }));
    await started.promise;
    act(() => result.current.dispatch({ type: 'set-canvas', canvas: { width: 30, height: 30 } }));
    gate.resolve();

    await waitFor(() => expect(result.current.state?.dirty).toBe(false));
    expect((await readImageEditDoc(container))?.canvas.width).toBe(30);
  });

  it('flushes a dirty debounce when the editor unmounts', async () => {
    const container = new MemoryContentContainer();
    await writeImageEditDoc(container, createEmptyImageEditDoc(10, 10));
    const { result, unmount } = renderHook(() =>
      useImageEditor({ container, persistDebounceMs: 100000 }),
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.dispatch({ type: 'set-canvas', canvas: { width: 44, height: 44 } }));
    unmount();
    await waitFor(async () => expect((await readImageEditDoc(container))?.canvas.width).toBe(44));
  });

  it('does not populate the URL cache after unmount', async () => {
    const container = new MemoryContentContainer();
    await writeImageEditDoc(container, createEmptyImageEditDoc(10, 10));
    await container.writeFile('assets/late.png', new Uint8Array([1]).buffer, 'image/png');
    const { result, unmount } = renderHook(() => useImageEditor({ container }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const originalRead = container.readFile.bind(container);
    const gate = deferred<ArrayBuffer | null>();
    vi.spyOn(container, 'readFile').mockImplementation((path) =>
      path === 'assets/late.png' ? gate.promise : originalRead(path),
    );
    const create = vi.mocked(URL.createObjectURL);
    const before = create.mock.calls.length;
    const pending = result.current.resolveAssetUrl('assets/late.png');
    unmount();
    gate.resolve(new Uint8Array([1]).buffer);
    await expect(pending).rejects.toThrow(/cancelled/);
    expect(create).toHaveBeenCalledTimes(before);
  });

  it('versioning is null when allowVersioning is false', async () => {
    const container = new MemoryContentContainer();
    await writeImageEditDoc(container, createEmptyImageEditDoc(10, 10));
    const { result } = renderHook(() => useImageEditor({ container, persistDebounceMs: 5 }));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.versioning).toBe(null);
  });

  it('versioning manager is exposed when allowVersioning is true', async () => {
    const container = new MemoryContentContainer();
    await writeImageEditDoc(container, createEmptyImageEditDoc(10, 10));
    const { result } = renderHook(() =>
      useImageEditor({
        container,
        persistDebounceMs: 5,
        allowVersioning: true,
        versioningAutoSaveIdleMs: 0, // disable autosave
      }),
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.versioning).not.toBe(null);
  });
});
