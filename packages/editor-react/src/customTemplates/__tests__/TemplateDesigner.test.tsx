/**
 * TemplateDesigner — the draft survives slow uploads, stray clicks and a save
 * that did not work.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CustomTemplateDefinition, MediaProvider } from '@bendyline/squisq/schemas';
import { EditorProvider, useEditorContext } from '../../EditorContext';
import { CustomLayoutManager } from '../CustomLayoutManager';
import { CustomTemplateProvider } from '../CustomTemplateContext';
import { listLibraryTemplates, saveLibraryTemplate } from '../library';
import { TemplateDesigner } from '../TemplateDesigner';
import { TOKEN_DRAG_MIME } from '../tokenDefs';
import { UnstoredFilesNotice } from '../../UnstoredFilesNotice';

const layout = (name: string, text = '{title}'): CustomTemplateDefinition => ({
  name,
  label: name,
  viewport: { width: 1920, height: 1080 },
  layers: [
    {
      id: 'a',
      type: 'text',
      position: { x: '0%', y: '0%', width: '50%' },
      content: { text, style: { fontSize: 40, color: '#fff' } },
    },
  ],
});

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('alert', vi.fn());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('TemplateDesigner', () => {
  it('adds an uploaded background behind the layers placed while it uploaded', async () => {
    let finishUpload: ((path: string) => void) | undefined;
    const mediaProvider: MediaProvider = {
      resolveUrl: async (path) => path,
      listMedia: async () => [],
      addMedia: () => new Promise((resolve) => (finishUpload = resolve)),
      removeMedia: async () => {},
      dispose: () => {},
    };
    const onSave = vi.fn<(def: CustomTemplateDefinition) => void>();
    render(
      <TemplateDesigner
        initial={layout('hero')}
        onSave={onSave}
        onClose={() => {}}
        mediaProvider={mediaProvider}
      />,
    );

    const file = new File(['x'], 'big.png', { type: 'image/png' });
    file.arrayBuffer = async () => new ArrayBuffer(1);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(finishUpload).toBeDefined());
    const canvas = document.querySelector('.squisq-template-designer-scene svg')!;
    fireEvent.drop(canvas, {
      dataTransfer: { getData: (type: string) => (type === TOKEN_DRAG_MIME ? 'token-title' : '') },
    });
    await act(async () => finishUpload!('media/big.png'));
    fireEvent.click(screen.getByRole('button', { name: 'Save to this doc' }));

    expect(onSave.mock.calls[0][0].layers.map((layer) => layer.type)).toEqual([
      'image',
      'text',
      'text',
    ]);
  });

  it('names a background that could not be stored, once, where it can be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mediaProvider: MediaProvider = {
      resolveUrl: async (path) => path,
      listMedia: async () => [],
      addMedia: async () => {
        throw new Error('the storage is full');
      },
      removeMedia: async () => {},
      dispose: () => {},
    };
    render(
      <EditorProvider mediaProvider={mediaProvider}>
        <UnstoredFilesNotice />
        <TemplateDesigner onSave={() => {}} onClose={() => {}} mediaProvider={mediaProvider} />
      </EditorProvider>,
    );
    const file = new File(['x'], 'big.png', { type: 'image/png' });
    file.arrayBuffer = async () => new ArrayBuffer(1);
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [file] },
    });

    // The editor's own notice is behind the dialog, hidden from everyone.
    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(screen.getByRole('dialog').contains(alerts[0]!)).toBe(true);
    expect(alerts[0]!.textContent).toContain('big.png was not stored: the storage is full');
  });

  it('closes on a press on the backdrop, not on a drag that ends there', () => {
    const onClose = vi.fn();
    render(<TemplateDesigner onSave={() => {}} onClose={onClose} />);
    const backdrop = document.querySelector('.squisq-template-designer-overlay')!;

    // A text drag released outside the panel: the browser clicks the backdrop.
    fireEvent.mouseDown(screen.getByLabelText('Label'));
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('stays open and says why when the layout could not be saved', () => {
    const onClose = vi.fn();
    render(
      <TemplateDesigner
        initial={layout('hero')}
        onSave={() => {
          throw new Error('Storage is full.');
        }}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save to library' }));
    expect(alert).toHaveBeenCalledWith('Storage is full.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not save a new layout over another of the same name', () => {
    saveLibraryTemplate(layout('hero', 'library copy'));
    const onSave = vi.fn();
    const designer = (initial: CustomTemplateDefinition) => (
      <CustomTemplateProvider docTemplates={[layout('hero')]} onDocTemplatesChange={() => {}}>
        <TemplateDesigner key={initial.name} initial={initial} onSave={onSave} onClose={() => {}} />
      </CustomTemplateProvider>
    );
    const { rerender } = render(designer(layout('other')));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'hero' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to this doc' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save to library' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(alert).toHaveBeenLastCalledWith(expect.stringContaining('already'));

    // Saving a layout over its own copy is how it is updated.
    rerender(designer(layout('hero')));
    fireEvent.click(screen.getByRole('button', { name: 'Save to library' }));
    expect(onSave).toHaveBeenCalledOnce();
  });
});

describe('CustomLayoutManager', () => {
  function Source() {
    return <pre data-testid="source">{useEditorContext().markdownSource}</pre>;
  }

  function open(onClose = vi.fn()) {
    render(
      <EditorProvider initialMarkdown={'# Hi\n'}>
        <CustomLayoutManager onClose={onClose} />
        <Source />
      </EditorProvider>,
    );
    return onClose;
  }

  it('stays open when a text drag ends on its backdrop', () => {
    const onClose = open();
    const backdrop = document.querySelector('.squisq-layout-manager-overlay')!;
    fireEvent.mouseDown(screen.getByLabelText('Label'));
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not list a library layout the browser refused to store', () => {
    saveLibraryTemplate(layout('hero'));
    open();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'second' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to library' }));
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('full or blocked'));
    expect(screen.queryByText('second')).toBeNull();
    expect(listLibraryTemplates().map((template) => template.name)).toEqual(['hero']);
  });
});
