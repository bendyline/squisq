import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MediaProvider } from '@bendyline/squisq/schemas';
import { App } from '../App';

const shell = vi.hoisted(() => ({ mediaProvider: null as unknown }));

// The app's own wiring is under test here, not the editor or the demos.
vi.mock('@bendyline/squisq-editor-react', () => ({
  EditorShell: (props: { mediaProvider: unknown }) => {
    shell.mediaProvider = props.mediaProvider;
    return <div>the editor</div>;
  },
  ThemeCustomizerPanel: () => null,
}));
vi.mock('@bendyline/squisq-editor-react/styles', () => ({}));
vi.mock('@bendyline/squisq-calc/worker?worker', () => ({ default: class {} }));
vi.mock('@ironcalc/wasm/wasm_bg.wasm?url', () => ({ default: '' }));
vi.mock('../harperConfig', () => ({ siteProofingProvider: null, siteProofingIgnoreStore: null }));
vi.mock('../FileToolbar', () => ({ FileToolbar: () => null }));
vi.mock('../StorageToolbar', () => ({ StorageToolbar: () => null }));
vi.mock('../DebugPanel', () => ({ DebugPanel: () => <div>the debug panel</div> }));
vi.mock('../ImageEditorDemo', () => ({ ImageEditorDemo: () => <div>the image demo</div> }));
vi.mock('../JsonEditorDemo', () => ({ JsonEditorDemo: () => <div>the JSON demo</div> }));
vi.mock('../CodeContextDemo', () => ({ CodeContextDemo: () => <div>the code demo</div> }));

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('the demo app', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens with its defaults when the browser blocks site storage', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Access is denied for this document.', 'SecurityError');
    });
    render(<App />);
    expect(screen.getByText('the editor')).toBeTruthy();
  });

  it('keeps the first document’s media provider alive under StrictMode', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    const provider = shell.mediaProvider as MediaProvider;
    await act(async () => {
      const path = await provider.addMedia('photo.png', new Uint8Array([1]), 'image/png');
      expect(await provider.resolveUrl(path)).toBe('blob:photo');
    });
  });

  it('shows what a toolbar button opens while a demo view is on screen', () => {
    render(<App />);
    press('Image Editor');
    press('Show Debug');
    press('Advanced…');
    expect(screen.getByText('the image demo')).toBeTruthy();
    expect(screen.getByText('the debug panel')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    press('JSON Editor');
    expect(screen.getByText('the JSON demo')).toBeTruthy();
    expect(screen.queryByText('the image demo')).toBeNull();
    press('Close JSON Editor');
    expect(screen.getByText('the editor')).toBeTruthy();
  });

  it('gives the Advanced options dialog focus and closes it with Escape', () => {
    render(<App />);
    const opener = screen.getByRole('button', { name: 'Advanced…' });
    opener.focus();
    press('Advanced…');
    const dialog = screen.getByRole('dialog', { name: 'Advanced options' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
