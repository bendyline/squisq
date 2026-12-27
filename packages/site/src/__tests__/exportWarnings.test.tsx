import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { MemoryContentContainer } from '@bendyline/squisq/storage';
import type { PptxExportOptions } from '@bendyline/squisq-formats/pptx';
import { ExportConfigModal } from '../ExportConfigModal';
import { FileToolbar } from '../FileToolbar';

const STALE = 'The slides show the sections as written.';

// A tab from before a redeploy asks for files the server no longer has.
vi.mock('@bendyline/squisq-video-react', () => {
  throw new Error('chunk is gone');
});
/** A workspace whose browser storage fails to read. */
const unreadable = new MemoryContentContainer();
unreadable.exists = async () => true;
unreadable.readFile = async () => {
  throw new Error('IndexedDB read failed');
};

// Only the reporting is under test here, not the deck.
vi.mock('@bendyline/squisq-formats/pptx', () => ({
  docToPptx: async (_doc: unknown, options: PptxExportOptions) => {
    options.onWarning?.(STALE);
    return new ArrayBuffer(1);
  },
}));

describe('what an export leaves out', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:export');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('keeps the export dialog open and lists it', async () => {
    const onClose = vi.fn();
    render(
      <ExportConfigModal currentSource={'# Harbor\n'} mediaProvider={null} onClose={onClose} />,
    );
    fireEvent.change(screen.getByLabelText('Format'), { target: { value: 'pptx' } });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    expect((await screen.findByRole('status')).textContent).toContain(STALE);
    expect(onClose).not.toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
  });

  it('says it after a quick download', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    render(
      <FileToolbar
        currentSource={'# Harbor\n'}
        onImport={vi.fn()}
        onZipImport={vi.fn()}
        mediaProvider={null}
        isDark={false}
        activeSlot={null}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Download/ }));
    fireEvent.click(screen.getByRole('button', { name: 'PowerPoint (.pptx)' }));

    await vi.waitFor(() => expect(alert).toHaveBeenCalledWith(expect.stringContaining(STALE)));
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
  });

  it.each([
    ['the exporter cannot be loaded', new MemoryContentContainer(), 'Video export failed'],
    ['a narration file cannot be read', unreadable, 'IndexedDB read failed'],
  ])('says why no video is made when %s', async (_case, container, reason) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    render(
      <FileToolbar
        currentSource={'{[audio src=take.mp3 anchor=document]}\n\n# Harbor\n'}
        onImport={vi.fn()}
        onZipImport={vi.fn()}
        mediaProvider={null}
        workspaceContainer={container}
        isDark={false}
        activeSlot={null}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Download/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Video / Animated GIF' }));

    await vi.waitFor(() => expect(alert).toHaveBeenCalledWith(expect.stringContaining(reason)));
    expect(screen.getByRole('button', { name: /Download/ })).toBeTruthy();
  });
});
