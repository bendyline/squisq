/**
 * Tests for the image-edit affordance + modal:
 *   - EditorContext exposes openImageEdit / closeImageEdit / bumpMediaRevision
 *   - <EditorShell> mounts an `<ImageEditModal>` when the target is set
 *
 * The Tiptap NodeView itself isn't exercised here; we verify the surrounding
 * context + shell wiring directly via a small harness.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  MemoryContentContainer,
  createMediaProviderFromContainer,
} from '@bendyline/squisq/storage';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { EditorProvider, useEditorContext } from '../EditorContext';

// Stub the heavy editing surfaces so the shell can mount under jsdom
// without dragging in monaco-editor or Tiptap. We only care about the
// shell's modal-mounting wiring here.
vi.mock('../RawEditor', () => ({
  RawEditor: () => <div data-testid="raw-editor-stub" />,
}));
vi.mock('../WysiwygEditor', () => ({
  WysiwygEditor: () => <div data-testid="wysiwyg-editor-stub" />,
}));
vi.mock('../PreviewPanel', () => ({
  PreviewPanel: () => <div data-testid="preview-stub" />,
}));

import { EditorShell } from '../EditorShell';
import './resizeObserverStub';

// ── Context harness ──────────────────────────────────────

function ContextHarness() {
  const ctx = useEditorContext();
  return (
    <div>
      <span data-testid="target">{ctx.imageEditTarget ?? 'null'}</span>
      <span data-testid="revision">{ctx.mediaRevision}</span>
      <button data-testid="open" type="button" onClick={() => ctx.openImageEdit('hero.png')}>
        open
      </button>
      <button data-testid="close" type="button" onClick={ctx.closeImageEdit}>
        close
      </button>
      <button data-testid="bump" type="button" onClick={ctx.bumpMediaRevision}>
        bump
      </button>
    </div>
  );
}

describe('EditorContext image-edit actions', () => {
  it('starts with imageEditTarget=null and mediaRevision=0', () => {
    render(
      <EditorProvider>
        <ContextHarness />
      </EditorProvider>,
    );
    expect(screen.getByTestId('target').textContent).toBe('null');
    expect(screen.getByTestId('revision').textContent).toBe('0');
  });

  it('openImageEdit sets the target, closeImageEdit clears it', () => {
    render(
      <EditorProvider>
        <ContextHarness />
      </EditorProvider>,
    );
    act(() => {
      fireEvent.click(screen.getByTestId('open'));
    });
    expect(screen.getByTestId('target').textContent).toBe('hero.png');
    act(() => {
      fireEvent.click(screen.getByTestId('close'));
    });
    expect(screen.getByTestId('target').textContent).toBe('null');
  });

  it('bumpMediaRevision increments monotonically', () => {
    render(
      <EditorProvider>
        <ContextHarness />
      </EditorProvider>,
    );
    expect(screen.getByTestId('revision').textContent).toBe('0');
    act(() => {
      fireEvent.click(screen.getByTestId('bump'));
    });
    act(() => {
      fireEvent.click(screen.getByTestId('bump'));
    });
    expect(screen.getByTestId('revision').textContent).toBe('2');
  });
});

// ── Shell + modal harness ────────────────────────────────

/**
 * A floating button that uses `useEditorContext` to dispatch
 * `openImageEdit(path)` from inside the shell — this lets us trigger
 * the modal without spinning up a full Tiptap NodeView.
 */
function TriggerButton({ path }: { path: string }) {
  const { openImageEdit } = useEditorContext();
  return (
    <button data-testid="trigger" type="button" onClick={() => openImageEdit(path)}>
      open
    </button>
  );
}

async function setupShellWithImage(): Promise<{
  container: MemoryContentContainer;
  mediaProvider: MediaProvider;
}> {
  const container = new MemoryContentContainer();
  // Seed a 1×1 PNG so resolveUrl returns a fetchable blob URL.
  const onePixel = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  await container.writeFile('hero.png', onePixel.buffer, 'image/png');
  const mediaProvider = createMediaProviderFromContainer(container);
  return { container, mediaProvider };
}

describe('<EditorShell> image-edit modal wiring', () => {
  it('opens the modal when openImageEdit is dispatched and closes via the close button', async () => {
    const { container, mediaProvider } = await setupShellWithImage();
    render(
      <EditorShell
        initialMarkdown="# hi"
        workspaceContainer={container}
        mediaProvider={mediaProvider}
        toolbarSlotRight={<TriggerButton path="hero.png" />}
      />,
    );

    expect(screen.queryByTestId('image-edit-modal')).toBeNull();

    const trigger = screen.getByTestId('trigger');
    trigger.focus();
    await act(async () => {
      fireEvent.click(trigger);
    });

    await waitFor(() => {
      expect(screen.getByTestId('image-edit-modal')).toBeTruthy();
    });
    // Shows the relative path in the header.
    expect(screen.getByText('hero.png')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId('image-edit-modal-close'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('image-edit-modal-close'));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('image-edit-modal')).toBeNull();
    });
    expect(document.activeElement).toBe(screen.getByTestId('trigger'));
  });

  it('opens the modal with a transient sidecar when only a mediaProvider is wired (no host container)', async () => {
    const { mediaProvider } = await setupShellWithImage();
    render(
      <EditorShell
        initialMarkdown="# hi"
        mediaProvider={mediaProvider}
        toolbarSlotRight={<TriggerButton path="hero.png" />}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('trigger'));
    });
    // Modal now mounts even without a host container — the sidecar is
    // backed by a fresh MemoryContentContainer the modal owns.
    await waitFor(() => {
      expect(screen.getByTestId('image-edit-modal')).toBeTruthy();
    });
  });

  it('does NOT mount the modal when no mediaProvider is wired', async () => {
    render(
      <EditorShell initialMarkdown="# hi" toolbarSlotRight={<TriggerButton path="hero.png" />} />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('trigger'));
    });
    // Without a media provider the modal has no way to resolve the source
    // or write the result back — the guard bails out.
    expect(screen.queryByTestId('image-edit-modal')).toBeNull();
  });
});
