/**
 * Closing the image-edit modal must not strand edits in the sidecar: the
 * layers autosave to `state.json`, so a close that skipped the picture
 * showed the edits again on reopen while the document kept the old image.
 */
import { forwardRef, useImperativeHandle } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import type { ImageEditDoc, MediaProvider } from '@bendyline/squisq/schemas';

const harness = vi.hoisted(() => ({
  doc: null as ImageEditDoc | null,
  saveSucceeds: true,
  saves: 0,
}));

vi.mock('../ImageEditor', () => ({
  ImageEditor: forwardRef(function ImageEditorStub(
    props: {
      saveFormat: 'png' | 'jpeg' | 'webp';
      onExport: (blob: Blob, format: 'png' | 'jpeg' | 'webp', doc: ImageEditDoc) => Promise<void>;
    },
    ref,
  ) {
    useImperativeHandle(ref, () => ({
      getDoc: () => harness.doc,
      save: async () => {
        harness.saves += 1;
        if (!harness.saveSucceeds || !harness.doc) return false;
        await props.onExport(new Blob(['jpeg']), props.saveFormat, harness.doc);
        return true;
      },
    }));
    return <div data-testid="image-editor-stub" />;
  }),
}));

import { ImageEditModal } from '../imageEditor/ImageEditModal';
import { IMAGE_EDIT_WRITE_BACK_FILENAME, imageEditSignature } from '../imageEditor/writeBack';
import { fakeMediaProvider } from './fakeMediaRecorder';
import { seeded, withText } from './imageEditFixtures';

function renderModal(container: MemoryContentContainer, mediaProvider: MediaProvider) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const view = render(
    <ImageEditModal
      relativePath="Unicorns_files/image.jpg"
      container={container}
      mediaProvider={mediaProvider}
      onClose={onClose}
      onSaved={onSaved}
      allowVersioning={false}
    />,
  );
  return { ...view, onClose, onSaved };
}

async function recordedSignatures(container: MemoryContentContainer): Promise<string[]> {
  const entries = await container.listFiles('.imageEdits');
  const records = entries.filter((e) => e.path.endsWith(`/${IMAGE_EDIT_WRITE_BACK_FILENAME}`));
  return Promise.all(
    records.map(async (e) => {
      const data = await container.readFile(e.path);
      return (JSON.parse(new TextDecoder().decode(data!)) as { signature: string }).signature;
    }),
  );
}

beforeEach(() => {
  harness.doc = null;
  harness.saveSucceeds = true;
  harness.saves = 0;
});

describe('ImageEditModal close', () => {
  it('writes edits back to the picture when × is tapped', async () => {
    const container = new MemoryContentContainer();
    const mediaProvider = fakeMediaProvider();
    harness.doc = withText();
    const { onClose, onSaved } = renderModal(container, mediaProvider);
    await screen.findByTestId('image-editor-stub');

    fireEvent.click(screen.getByTestId('image-edit-modal-close'));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
    expect(mediaProvider.addMedia).toHaveBeenCalledWith(
      'Unicorns_files/image.jpg',
      expect.any(Blob),
      'image/jpeg',
    );
    expect(await recordedSignatures(container)).toEqual([imageEditSignature(withText())]);
  });

  it('saves on Escape the same way', async () => {
    const mediaProvider = fakeMediaProvider();
    harness.doc = withText();
    const { onSaved } = renderModal(new MemoryContentContainer(), mediaProvider);
    await screen.findByTestId('image-editor-stub');

    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mediaProvider.addMedia).toHaveBeenCalledTimes(1);
  });

  it('just closes an untouched image', async () => {
    const mediaProvider = fakeMediaProvider();
    harness.doc = seeded();
    const { onClose, onSaved } = renderModal(new MemoryContentContainer(), mediaProvider);
    await screen.findByTestId('image-editor-stub');

    fireEvent.click(screen.getByTestId('image-edit-modal-close'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSaved).not.toHaveBeenCalled();
    expect(harness.saves).toBe(0);
    expect(mediaProvider.addMedia).not.toHaveBeenCalled();
  });

  it('remembers across sessions that the picture already matches the layers', async () => {
    const container = new MemoryContentContainer();
    const mediaProvider = fakeMediaProvider();
    harness.doc = withText();
    const first = renderModal(container, mediaProvider);
    await screen.findByTestId('image-editor-stub');
    fireEvent.click(screen.getByTestId('image-edit-modal-close'));
    await waitFor(() => expect(first.onSaved).toHaveBeenCalledTimes(1));
    first.unmount();

    const second = renderModal(container, mediaProvider);
    await screen.findByTestId('image-editor-stub');
    fireEvent.click(screen.getByTestId('image-edit-modal-close'));

    await waitFor(() => expect(second.onClose).toHaveBeenCalledTimes(1));
    expect(second.onSaved).not.toHaveBeenCalled();
    expect(mediaProvider.addMedia).toHaveBeenCalledTimes(1);
  });

  it('saves when the write-back record cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const container = new MemoryContentContainer();
    const read = container.readFile.bind(container);
    container.readFile = async (path) => {
      if (path.endsWith(IMAGE_EDIT_WRITE_BACK_FILENAME)) throw new Error('timeout');
      return read(path);
    };
    harness.doc = withText();
    const { onSaved } = renderModal(container, fakeMediaProvider());
    await screen.findByTestId('image-editor-stub');
    fireEvent.click(screen.getByTestId('image-edit-modal-close'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    warn.mockRestore();
  });

  it('closes on a press on the backdrop, not on a drag that ends there', async () => {
    harness.doc = seeded();
    const { onClose } = renderModal(new MemoryContentContainer(), fakeMediaProvider());
    const stub = await screen.findByTestId('image-editor-stub');
    const backdrop = screen.getByTestId('image-edit-modal');
    fireEvent.mouseDown(stub);
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    await act(async () => Promise.resolve());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(backdrop);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('stays open when the save fails, and the next × closes without saving', async () => {
    const mediaProvider = fakeMediaProvider();
    harness.doc = withText();
    harness.saveSucceeds = false;
    const { onClose, onSaved } = renderModal(new MemoryContentContainer(), mediaProvider);
    await screen.findByTestId('image-editor-stub');

    fireEvent.click(screen.getByTestId('image-edit-modal-close'));

    expect(await screen.findByText(/weren’t saved to the image/i)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('image-edit-modal-close').getAttribute('aria-label')).toBe(
      'Close without saving',
    );

    fireEvent.click(screen.getByTestId('image-edit-modal-close'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(harness.saves).toBe(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(mediaProvider.addMedia).not.toHaveBeenCalled();
  });
});
