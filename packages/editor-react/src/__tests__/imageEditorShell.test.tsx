/**
 * High-level smoke test for the `<ImageEditor>` shell — verifies it
 * mounts against a sidecar container, finishes its initial seed, and
 * renders the toolbar / canvas / panels.
 */
import { createRef } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryContentContainer, scopeContainer } from '@bendyline/squisq/storage';
import { writeImageEditDoc, createEmptyImageEditDoc } from '@bendyline/squisq/imageEdit';
import { DARK_SURFACE } from '@bendyline/squisq/schemas';
import { ImageEditor, type ImageEditorHandle } from '../ImageEditor.js';

async function openEditor(width: number, height: number) {
  const sidecar = scopeContainer(new MemoryContentContainer(), 'pic_files');
  await writeImageEditDoc(sidecar, createEmptyImageEditDoc(width, height));
  const ref = createRef<ImageEditorHandle>();
  render(<ImageEditor ref={ref} filesContainer={sidecar} />);
  await screen.findByTestId('image-editor');
  return { doc: () => ref.current!.getDoc()!, sidecar };
}

/** Pick `name` in the image importer. It decodes to `size`, or not at all. */
async function importPicture(name: string, size: { width: number; height: number } | null) {
  class PickedImage {
    naturalWidth = size?.width ?? 0;
    naturalHeight = size?.height ?? 0;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_url: string) {
      queueMicrotask(() => (size ? this.onload : this.onerror)?.());
    }
  }
  vi.stubGlobal('Image', PickedImage);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo');
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
  const picture = Object.assign(new File(['photo'], name, { type: 'image/png' }), {
    arrayBuffer: async () => new ArrayBuffer(5),
  });
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(picker, { target: { files: [picture] } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('<ImageEditor>', () => {
  it('mounts an existing state.json and shows toolbar / layers / properties', async () => {
    const parent = new MemoryContentContainer();
    const sidecar = scopeContainer(parent, 'pic_files');
    await writeImageEditDoc(sidecar, createEmptyImageEditDoc(64, 48));

    render(<ImageEditor filesContainer={sidecar} />);

    await waitFor(() => {
      expect(screen.getByTestId('image-editor')).toBeTruthy();
    });

    expect(screen.getByTestId('image-editor-toolbar')).toBeTruthy();
    expect(screen.getByTestId('image-editor-layers')).toBeTruthy();
    expect(screen.getByTestId('image-editor-properties')).toBeTruthy();

    // SVG canvas viewBox reflects the doc dimensions.
    const svg = document.querySelector('svg.squisq-image-editor-canvas');
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute('viewBox')).toBe('0 0 64 48');
  });

  it('shows the loading state before the seed completes', () => {
    const parent = new MemoryContentContainer();
    const sidecar = scopeContainer(parent, 'pic_files');
    render(<ImageEditor filesContainer={sidecar} />);
    expect(screen.getByText(/loading image editor/i)).toBeTruthy();
  });

  it('adds a centered shape layer from the Layers panel menu', async () => {
    const parent = new MemoryContentContainer();
    const sidecar = scopeContainer(parent, 'pic_files');
    await writeImageEditDoc(sidecar, createEmptyImageEditDoc(640, 480));

    render(<ImageEditor filesContainer={sidecar} />);
    await waitFor(() => expect(screen.getByTestId('image-editor')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Add layer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Shape layer' }));

    await waitFor(() => expect(screen.getByTitle('Rectangle')).toBeTruthy());
  });

  it('keeps a canvas and a layer valid while their fields are edited', async () => {
    const { doc } = await openEditor(640, 480);
    const width = screen.getByLabelText<HTMLInputElement>('Width');
    fireEvent.change(width, { target: { value: '' } });
    fireEvent.change(width, { target: { value: '-5' } });
    fireEvent.change(width, { target: { value: '0' } });
    expect(doc().canvas.width).toBe(640);
    fireEvent.change(width, { target: { value: '300' } });
    expect(doc().canvas.width).toBe(300);
    fireEvent.change(width, { target: { value: '' } });
    fireEvent.blur(width);
    expect(width.value).toBe('300');

    fireEvent.click(screen.getByRole('button', { name: 'Add layer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Shape layer' }));
    fireEvent.change(screen.getByLabelText('Opacity'), { target: { value: '5' } });
    expect(doc().layers[0]!.opacity).toBe(1);
  });

  it('zooms to a percentage as it is typed', async () => {
    await openEditor(1000, 800);
    const zoom = screen.getByLabelText<HTMLInputElement>('Zoom percentage');
    for (const text of ['1', '15', '150']) {
      fireEvent.change(zoom, { target: { value: text } });
      expect(zoom.value).toBe(text);
    }
    const canvas = document.querySelector('svg.squisq-image-editor-canvas')!;
    expect(canvas.getAttribute('width')).toBe('1500');
  });

  it('fits an imported picture into the canvas without distorting it', async () => {
    const { doc } = await openEditor(800, 600);
    await importPicture('photo.png', { width: 3000, height: 4000 });
    await waitFor(() => expect(doc().layers).toHaveLength(1));
    expect(doc().layers[0]!.position).toEqual({ x: 175, y: 0, width: 450, height: 600 });
  });

  it.each([
    ['the browser cannot decode', null, 'this browser cannot show it'],
    ['cannot be stored', { width: 30, height: 40 }, 'the disk is full'],
  ])('says so when an imported picture %s', async (_problem, size, reason) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { doc, sidecar } = await openEditor(800, 600);
    const write = vi.spyOn(sidecar, 'writeFile').mockRejectedValue(new Error('the disk is full'));
    await importPicture('IMG_1.heic', size);
    expect((await screen.findByRole('alert')).textContent).toContain(
      `Couldn’t add IMG_1.heic: ${reason}`,
    );
    expect(doc().layers).toEqual([]);
    expect(write).toHaveBeenCalledTimes(size ? 1 : 0);
  });

  it('labels a layer without a name by what it is', async () => {
    await openEditor(640, 480);
    fireEvent.click(screen.getByRole('button', { name: 'Add layer' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Shape layer' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' ' } });
    expect(screen.getByRole('button', { name: /^rect\s*shape$/i })).toBeTruthy();
  });

  it('names no keyboard shortcut, because the tools have none', async () => {
    await openEditor(640, 480);
    const tools = screen.getAllByRole('radio').map((tool) => tool.getAttribute('aria-label'));
    expect(tools).toEqual(['Select / move', 'Add text', 'Add shape', 'Crop', 'Zoom to rectangle']);
  });

  it('applies an explicit dark surface to the editor chrome', async () => {
    const parent = new MemoryContentContainer();
    const sidecar = scopeContainer(parent, 'pic_files');
    await writeImageEditDoc(sidecar, createEmptyImageEditDoc(64, 48));

    render(<ImageEditor filesContainer={sidecar} surface={DARK_SURFACE} />);

    await waitFor(() => {
      expect(screen.getByTestId('image-editor')).toBeTruthy();
    });

    const { style } = screen.getByTestId('image-editor');
    const color = (name: string) => style.getPropertyValue(`--squisq-image-editor-theme-${name}`);
    expect(color('bg')).toBe(DARK_SURFACE.background);
    expect(color('text')).toBe(DARK_SURFACE.text);
    // The panels and controls take a shade of the surface.
    expect(color('panel-bg')).toContain(DARK_SURFACE.background);
    expect(color('control-bg')).toContain(DARK_SURFACE.background);
  });

  it('leaves every documented color token to host stylesheets', async () => {
    await openEditor(64, 48);
    const css = readFileSync('packages/editor-react/src/imageEditor/image-editor.css', 'utf8');
    // `:where()` has no specificity, so any host rule on the root wins.
    const [block = '', defaults = ''] =
      /:where\(\.squisq-image-editor\) \{([^}]*)\}/.exec(css) ?? [];
    const inline = Array.from(screen.getByTestId('image-editor').style).filter((name) =>
      name.startsWith('--squisq-image-editor-'),
    );
    expect(inline.length).toBeGreaterThan(5);
    for (const name of inline) {
      expect(defaults).toContain(`${name.replace('-theme-', '-')}: var(${name})`);
      expect(css.replace(block, '')).not.toContain(name);
    }
    const surface = document.querySelector<HTMLElement>('.squisq-image-editor-surface')!;
    expect(surface.style.background).toBe('');
  });
});
