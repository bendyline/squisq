/** Escape in a menu of the image editor closes that menu, not the dialog around it. */
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryContentContainer } from '@bendyline/squisq/storage';

vi.mock('@bendyline/squisq/imageEdit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@bendyline/squisq/imageEdit')>()),
  // jsdom cannot rasterize.
  exportImageEditDoc: async () => new Blob(['png'], { type: 'image/png' }),
}));

import { ImageEditModal } from '../imageEditor/ImageEditModal';
import { fakeMediaProvider } from './fakeMediaRecorder';
import { withText } from './imageEditFixtures';

/** A container in which every picture has layers that are not in the picture yet. */
class EditedContainer extends MemoryContentContainer {
  override async readFile(path: string): Promise<ArrayBuffer | null> {
    if (!path.endsWith('/state.json')) return super.readFile(path);
    return new TextEncoder().encode(JSON.stringify(withText())).buffer as ArrayBuffer;
  }
}

it.each([
  ['Add layer', 'Text layer'],
  ['Export image', 'Export as PNG'],
  ['Version history', 'Version history'],
  ['Add shape', 'Search shapes…'],
])('Escape in the open %s menu closes only that menu', async (trigger, content) => {
  const mediaProvider = fakeMediaProvider({ resolveUrl: async () => 'data:image/png;base64,AA==' });
  const onClose = vi.fn();
  render(
    <ImageEditModal
      relativePath="image.png"
      container={new EditedContainer()}
      mediaProvider={mediaProvider}
      onClose={onClose}
      onSaved={onClose}
      allowVersioning
    />,
  );
  await screen.findByTestId('image-editor');
  const shown = () =>
    screen.queryAllByText(content).length + screen.queryAllByPlaceholderText(content).length > 0;
  const button = screen.getByTitle(new RegExp(`^${trigger}`));
  fireEvent.click(button);
  expect(shown()).toBe(true);

  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  await waitFor(() => expect(shown()).toBe(false));
  // Saving on close reads the write-back record first.
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(onClose).not.toHaveBeenCalled();
  expect(mediaProvider.addMedia).not.toHaveBeenCalled();
});
