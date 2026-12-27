import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import type { ImageEditDoc } from '@bendyline/squisq/schemas';
import { createEmptyImageEditDoc } from '@bendyline/squisq/imageEdit';
import { useEditorContext } from '../EditorContext';

const imageEditorProps: Array<{
  filesContainer: ContentContainer;
  saveFormat: 'png' | 'jpeg' | 'webp';
  onExport: (blob: Blob, format: 'png' | 'jpeg' | 'webp', doc: ImageEditDoc) => Promise<void>;
}> = [];

// The modal holds a ref to the editor, so the stub must accept one like the
// real (forwardRef) component does.
vi.mock('../ImageEditor', async () => {
  const { forwardRef } = await import('react');
  return {
    ImageEditor: forwardRef(function ImageEditorStub(
      props: (typeof imageEditorProps)[number],
      _ref,
    ) {
      imageEditorProps.push(props);
      return <div data-testid="image-editor-contract-stub" />;
    }),
  };
});
vi.mock('../RawEditor', () => ({ RawEditor: () => <div /> }));
vi.mock('../WysiwygEditor', () => ({ WysiwygEditor: () => <div /> }));
vi.mock('../PreviewPanel', () => ({ PreviewPanel: () => <div /> }));

import { EditorShell } from '../EditorShell';
import { fakeMediaProvider } from './fakeMediaRecorder';

function Trigger({ path }: { path: string }) {
  const { openImageEdit } = useEditorContext();
  return <button onClick={() => openImageEdit(path)}>edit</button>;
}

beforeEach(() => {
  imageEditorProps.length = 0;
});

describe('ImageEditModal storage contract', () => {
  it('writes JPEG bytes/MIME back to a .jpg path', async () => {
    const mediaProvider = fakeMediaProvider();
    render(
      <EditorShell
        initialMarkdown="# image"
        mediaProvider={mediaProvider}
        toolbarSlotRight={<Trigger path="photo.jpg" />}
      />,
    );
    fireEvent.click(screen.getByText('edit'));
    await waitFor(() => expect(screen.getByTestId('image-editor-contract-stub')).toBeTruthy());
    const props = imageEditorProps[imageEditorProps.length - 1]!;
    expect(props.saveFormat).toBe('jpeg');
    await act(async () =>
      props.onExport(new Blob(['jpeg']), 'jpeg', createEmptyImageEditDoc(1, 1)),
    );
    expect(mediaProvider.addMedia).toHaveBeenCalledWith(
      'photo.jpg',
      expect.any(Blob),
      'image/jpeg',
    );
  });

  it('stores a PNG as a PNG when the browser could not write the picture’s own type', async () => {
    const mediaProvider = fakeMediaProvider();
    render(
      <EditorShell
        initialMarkdown="# image"
        workspaceContainer={new MemoryContentContainer()}
        mediaProvider={mediaProvider}
        toolbarSlotRight={<Trigger path="photo.webp" />}
      />,
    );
    fireEvent.click(screen.getByText('edit'));
    await screen.findByTestId('image-editor-contract-stub');
    await act(async () =>
      imageEditorProps[0]!.onExport(
        new Blob(['png'], { type: 'image/png' }),
        'webp',
        createEmptyImageEditDoc(1, 1),
      ),
    );
    expect(mediaProvider.addMedia).toHaveBeenCalledWith(
      'photo.webp',
      expect.any(Blob),
      'image/png',
    );
  });

  it('hashes sidecar paths so sanitized-name collisions remain separate', async () => {
    const parent = new MemoryContentContainer();
    const mediaProvider = fakeMediaProvider();
    const first = render(
      <EditorShell
        initialMarkdown="# image"
        workspaceContainer={parent}
        mediaProvider={mediaProvider}
        toolbarSlotRight={<Trigger path="a/b.png" />}
      />,
    );
    fireEvent.click(screen.getByText('edit'));
    await waitFor(() => expect(imageEditorProps).toHaveLength(1));
    const firstContainer = imageEditorProps[0].filesContainer;
    first.unmount();

    render(
      <EditorShell
        initialMarkdown="# image"
        workspaceContainer={parent}
        mediaProvider={mediaProvider}
        toolbarSlotRight={<Trigger path="a_b.png" />}
      />,
    );
    fireEvent.click(screen.getByText('edit'));
    await waitFor(() => expect(imageEditorProps).toHaveLength(2));
    const secondContainer = imageEditorProps[1].filesContainer;
    await firstContainer.writeFile('sentinel', new Uint8Array([1]).buffer);
    await secondContainer.writeFile('sentinel', new Uint8Array([2]).buffer);
    const paths = (await parent.listFiles('.imageEdits')).map((entry) => entry.path);
    expect(paths.filter((path) => path.endsWith('/sentinel'))).toHaveLength(2);
  });

  describe('when the host stores the edited picture under another path', () => {
    const picture = () => {
      const blob = new Blob(['edited'], { type: 'image/png' });
      Object.defineProperty(blob, 'arrayBuffer', {
        value: async () => new TextEncoder().encode('edited').buffer,
      });
      return blob;
    };

    async function saveAs(stored: string, markdown: string, shown: string) {
      const container = new MemoryContentContainer();
      const mediaProvider = fakeMediaProvider({
        addMedia: vi.fn(async () => stored),
        resolveUrl: vi.fn(async () => `data:image/png;base64,${btoa(shown)}`),
      });
      const sources: string[] = [];
      render(
        <EditorShell
          initialMarkdown={markdown}
          workspaceContainer={container}
          mediaProvider={mediaProvider}
          toolbarSlotRight={<Trigger path="hero.png" />}
          onChange={(source) => sources.push(source)}
        />,
      );
      fireEvent.click(screen.getByText('edit'));
      await screen.findByTestId('image-editor-contract-stub');
      const props = imageEditorProps[imageEditorProps.length - 1]!;
      await props.filesContainer.writeFile('state.json', new TextEncoder().encode('{}'));
      let failure: unknown = null;
      await act(async () => {
        await props
          .onExport(picture(), 'png', createEmptyImageEditDoc(1, 1))
          .catch((err: unknown) => (failure = err));
      });
      const sidecars = (await container.listFiles('.imageEdits'))
        .map((entry) => entry.path)
        .filter((path) => path.endsWith('/state.json'));
      return { source: sources[sources.length - 1] ?? markdown, failure, sidecars };
    }

    it('points the document at the new path and moves the layers with it', async () => {
      const { source, failure, sidecars } = await saveAs(
        'hero-1.png',
        '![Hero](hero.png)\n\n`![x](hero.png)` and [file](hero.png)\n',
        'original',
      );
      expect(failure).toBeNull();
      expect(source).toBe('![Hero](hero-1.png)\n\n`![x](hero.png)` and [file](hero.png)\n');
      expect(sidecars).toHaveLength(1);
      expect(sidecars[0]).toContain('/hero-1.png-');
      expect(screen.queryByTestId('image-edit-modal')).toBeNull();
    });

    it('changes nothing when the old reference shows the new picture', async () => {
      const { source, failure, sidecars } = await saveAs(
        'notes_files/hero.png',
        '![Hero](hero.png)\n',
        'edited',
      );
      expect(failure).toBeNull();
      expect(source).toBe('![Hero](hero.png)\n');
      expect(sidecars[0]).toContain('/hero.png-');
    });

    it('fails visibly when no reference could be updated', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { source, failure } = await saveAs('hero-1.png', 'No picture\n', 'original');
      expect(String(failure)).toContain('hero-1.png');
      expect(source).toBe('No picture\n');
      expect(screen.getByTestId('image-edit-modal')).toBeTruthy();
      error.mockRestore();
    });
  });

  it('refuses unsupported source formats instead of writing mismatched bytes', async () => {
    render(
      <EditorShell
        initialMarkdown="# image"
        mediaProvider={fakeMediaProvider()}
        toolbarSlotRight={<Trigger path="animated.gif" />}
      />,
    );
    fireEvent.click(screen.getByText('edit'));
    await waitFor(() => expect(screen.getByText(/supports PNG, JPEG, and WebP/i)).toBeTruthy());
    expect(screen.queryByTestId('image-editor-contract-stub')).toBeNull();
  });
});
