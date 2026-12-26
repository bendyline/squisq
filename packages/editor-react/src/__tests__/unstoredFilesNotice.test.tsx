/** Files the host refuses to store are named in the editor, with the reason. */
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { EditorProvider } from '../EditorContext';
import { UnstoredFilesNotice } from '../UnstoredFilesNotice';
import { addFileToDocument, type MediaInsertionTarget } from '../mediaInsertion';
import { fakeMediaProvider } from './fakeMediaRecorder';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const target: MediaInsertionTarget = {
  activeView: 'preview',
  tiptapEditor: null,
  monacoEditor: null,
  appendMarkdown: () => undefined,
};

function file(name: string, bytes = 4): File {
  return Object.assign(new File(['x'], name), { arrayBuffer: async () => new ArrayBuffer(bytes) });
}

const add = (picked: File, mediaProvider: MediaProvider) =>
  act(async () => {
    await addFileToDocument(picked, target, { mediaProvider });
  });

it('names each file that was not stored until it is stored or dismissed', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  let full = true;
  const provider = fakeMediaProvider({
    addMedia: async (name) => {
      if (full) throw new Error('the storage is full');
      return name;
    },
  });
  render(
    <EditorProvider mediaProvider={provider}>
      <UnstoredFilesNotice />
    </EditorProvider>,
  );
  expect(screen.queryByRole('alert')).toBeNull();

  await add(file('photo.png'), provider);
  await add(file('numbers.csv'), provider);
  await add(file('nothing.png', 0), provider);
  const lines = () => [...screen.getByRole('alert').firstElementChild!.children];
  expect(lines().map((line) => line.textContent)).toEqual([
    'photo.png was not stored: the storage is full',
    'numbers.csv was not stored: the storage is full',
    'nothing.png was not stored: the file is empty or could not be read',
  ]);

  full = false;
  await add(file('photo.png'), provider);
  expect(lines()).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('alert')).toBeNull();
});
