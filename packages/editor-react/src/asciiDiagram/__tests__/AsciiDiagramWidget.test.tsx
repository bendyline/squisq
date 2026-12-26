import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { ASCII_CHAR_H, ASCII_CHAR_W, parseAsciiDiagram } from '@bendyline/squisq/doc';
import { markdownToTiptap } from '../../tiptapBridge';
import { AsciiDiagramExtension, ASCII_DIAGRAM_KEY } from '../AsciiDiagramExtension';
import { AsciiDiagramWidget } from '../AsciiDiagramWidget';
import { applyAsciiDiagramCommand } from '../asciiDiagramCommands';
import '../../__tests__/resizeObserverStub';

/**
 * A refused edit leaves the canvas exactly as it was, so the widget has to
 * say so — otherwise the change just appears to snap back.
 */

vi.mock('../asciiDiagramCommands', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../asciiDiagramCommands')>();
  return { ...actual, applyAsciiDiagramCommand: vi.fn() };
});

// jsdom has no PointerEvent, and a plain Event carries no coordinates.
globalThis.PointerEvent ??= class extends MouseEvent {} as unknown as typeof PointerEvent;

const ART = [
  '┌────────┐',
  '│ Alpha  │',
  '└───┬────┘',
  '    │',
  '    ▼',
  '┌────────┐',
  '│ Beta   │',
  '└────────┘',
].join('\n');

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
  vi.useRealTimers();
  vi.mocked(applyAsciiDiagramCommand).mockReset();
});

function mountWidget(art: string): HTMLElement {
  editor = new Editor({
    extensions: [StarterKit, AsciiDiagramExtension],
    content: markdownToTiptap('```\n' + art + '\n```\n'),
  });
  const blockId = ASCII_DIAGRAM_KEY.getState(editor.state)?.entries[0]?.id as string;
  return render(<AsciiDiagramWidget editor={editor} blockId={blockId} fallbackPos={0} />).container;
}

function renderWidget() {
  const container = mountWidget(ART);
  const status = container.querySelector('.squisq-ascii-diagram-notice') as HTMLElement;
  expect(status.getAttribute('role')).toBe('status');
  expect(status.getAttribute('aria-live')).toBe('polite');
  return status;
}

const rejectNext = () =>
  vi.mocked(applyAsciiDiagramCommand).mockImplementationOnce((_e, _id, _cmd, options) => {
    options?.onRejected?.();
    return false;
  });

describe('AsciiDiagramWidget rejected-edit notice', () => {
  it('explains a refused edit in a live region, then clears it', () => {
    vi.useFakeTimers();
    const status = renderWidget();
    expect(status.textContent).toBe('');

    rejectNext();
    fireEvent.click(screen.getByTitle('Add node'));
    expect(status.textContent).toMatch(/wasn't applied/);

    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(status.textContent).toBe('');
  });

  it('drops the notice as soon as an edit goes through', () => {
    const status = renderWidget();
    rejectNext();
    fireEvent.click(screen.getByTitle('Add node'));
    expect(status.textContent).not.toBe('');

    vi.mocked(applyAsciiDiagramCommand).mockReturnValueOnce(true);
    fireEvent.click(screen.getByTitle('Add node'));
    expect(status.textContent).toBe('');
  });

  it('says nothing for an edit that was simply a no-op', () => {
    const status = renderWidget();
    vi.mocked(applyAsciiDiagramCommand).mockReturnValueOnce(false);
    fireEvent.click(screen.getByTitle('Add node'));
    expect(status.textContent).toBe('');
  });
});

describe('AsciiDiagramWidget canvas gestures', () => {
  // Three boxes that share a first label line, so their ids are only
  // `worker`, `worker-2`, `worker-3` in reading order.
  const WORKERS = ['first', 'second', 'third']
    .map((name) => ['┌────────┐', '│ Worker │', `│ ${name.padEnd(6)} │`, '└────────┘'].join('\n'))
    .join('\n\n');
  const ROWS_PER_WORKER = 5;

  function mountCanvas(art: string) {
    const container = mountWidget(art);
    const svg = container.querySelector('svg.squisq-scene-viewport') as SVGSVGElement;
    expect(svg).toBeTruthy();
    const updates = vi.fn();
    editor!.on('update', updates);
    const layerBox = (id: string) => {
      const rect = container.querySelector(`[data-layer-id="node-card-${id}"] rect`) as SVGElement;
      return { x: Number(rect.getAttribute('x')), y: Number(rect.getAttribute('y')) };
    };
    const drag = (from: { x: number; y: number }, to: { x: number; y: number }) => {
      fireEvent.pointerDown(svg, { button: 0, clientX: from.x, clientY: from.y });
      fireEvent.pointerMove(svg, { buttons: 1, clientX: to.x, clientY: to.y });
      fireEvent.pointerUp(svg, { button: 0, clientX: to.x, clientY: to.y });
    };
    return { container, svg, updates, layerBox, drag };
  }

  const names = () =>
    parseAsciiDiagram(editor!.state.doc.firstChild!.textContent)
      .nodes.slice()
      .sort((a, b) => a.row - b.row)
      .map((n) => n.label.split('\n')[1]);

  async function useRealCommands() {
    const actual =
      await vi.importActual<typeof import('../asciiDiagramCommands')>('../asciiDiagramCommands');
    vi.mocked(applyAsciiDiagramCommand).mockImplementation(actual.applyAsciiDiagramCommand);
  }

  function selectFirstTwo(canvas: ReturnType<typeof mountCanvas>) {
    const third = canvas.layerBox('worker-3');
    canvas.drag({ x: third.x - 40, y: -40 }, { x: third.x + 20, y: third.y - ASCII_CHAR_H / 2 });
  }

  it.each(['button', 'key'])('deletes exactly the selected boxes in one edit (%s)', async (via) => {
    await useRealCommands();
    const canvas = mountCanvas(WORKERS);
    selectFirstTwo(canvas);
    if (via === 'button') fireEvent.click(screen.getByTitle('Delete selected node'));
    else fireEvent.keyDown(canvas.svg, { key: 'Delete' });
    expect(names()).toEqual(['third']);
    expect(canvas.updates).toHaveBeenCalledTimes(1);
  });

  it('selects nothing after a delete, so a second press deletes nothing', async () => {
    await useRealCommands();
    const canvas = mountCanvas(WORKERS);
    selectFirstTwo(canvas);
    fireEvent.click(screen.getByTitle('Delete selected node'));
    fireEvent.click(screen.getByTitle('Delete selected node'));
    fireEvent.keyDown(canvas.svg, { key: 'Delete' });
    expect(names()).toEqual(['third']);
  });

  it('moves exactly the selected boxes in one edit', async () => {
    await useRealCommands();
    const canvas = mountCanvas(WORKERS);
    selectFirstTwo(canvas);
    const first = canvas.layerBox('worker');
    const start = { x: first.x + 10, y: first.y + 10 };
    canvas.drag(start, { x: start.x, y: start.y + ASCII_CHAR_H * ROWS_PER_WORKER * 3 });
    expect(names()).toEqual(['third', 'first', 'second']);
    expect(canvas.updates).toHaveBeenCalledTimes(1);
  });

  it('resizes the box whose handle is dragged when several are selected', async () => {
    await useRealCommands();
    const canvas = mountCanvas(WORKERS);
    selectFirstTwo(canvas);
    const handle = canvas.container.querySelectorAll('[data-corner="e"]')[1];
    const second = canvas.layerBox('worker-2');
    const at = (cols: number) => ({
      buttons: 1,
      clientX: second.x + cols * ASCII_CHAR_W,
      clientY: second.y + 5,
    });
    fireEvent.pointerDown(handle, at(10));
    fireEvent.pointerMove(handle, at(20));
    fireEvent.pointerUp(handle, at(20));
    const widths = parseAsciiDiagram(editor!.state.doc.firstChild!.textContent).nodes.map(
      (n) => n.wCols,
    );
    expect(widths).toEqual([10, 20, 10]);
  });

  const box = (label: string) => ['┌──────────┐', `│ ${label.padEnd(8)} │`, '└──────────┘'];
  const beside = (left: string[], right: string[]) =>
    left.map((line, i) => `${line}        ${right[i]}`);

  it.each([
    [
      'two unconnected boxes, one below and beside the other',
      [...box('Alpha'), '', '', '', ...box('Beta').map((line) => ' '.repeat(16) + line)],
      ['alpha', 'beta'],
    ],
    [
      'a second arrow into one box',
      [...beside(box('Alpha'), box('Gamma')), '     │', '     │', '     ▼', ...box('Beta')],
      ['gamma', 'beta'],
    ],
    [
      'a second arrow out of one box',
      [...box('Alpha'), '     │', '     │', '     ▼', ...beside(box('Beta'), box('Gamma'))],
      ['alpha', 'gamma'],
    ],
  ])('shows a new arrow where it lands: %s', async (_case, art, [source, target]) => {
    await useRealCommands();
    const { container, svg, layerBox } = mountCanvas(art.join('\n'));
    const edges = () =>
      [...container.querySelectorAll('.squisq-scene-edge-path')].map((p) => p.getAttribute('d'));
    const before = edges().length;
    const inside = (id: string) => {
      const { x, y } = layerBox(id);
      return { button: 0, buttons: 1, clientX: x + 30, clientY: y + 20 };
    };
    fireEvent.click(screen.getByTitle(/^Connect/));
    fireEvent.pointerDown(svg, inside(source));
    fireEvent.pointerMove(svg, inside(target));
    const preview = container.querySelector('path.squisq-scene-connect-preview')?.getAttribute('d');
    fireEvent.pointerUp(svg, inside(target));
    expect(edges()).toHaveLength(before + 1);
    expect(edges()).toContain(preview);
  });

  it('lets Escape cancel a label edit or a connection before it leaves full screen', () => {
    mountCanvas(ART);
    fireEvent.click(document.querySelector('button[title^="Maximize"]')!);
    const overlay = () => document.querySelector('.squisq-diagram-maximized-overlay');
    const svg = overlay()!.querySelector('svg.squisq-scene-viewport')!;
    const rect = svg.querySelector('[data-layer-id="node-card-alpha"] rect')!;
    const at = (dx: number) => ({
      buttons: 1,
      clientX: Number(rect.getAttribute('x')) + dx,
      clientY: Number(rect.getAttribute('y')) + 10,
    });

    fireEvent.doubleClick(svg, at(10));
    const field = () => overlay()?.querySelector('[contenteditable="true"], textarea, input');
    expect(field()).toBeTruthy();
    fireEvent.keyDown(field()!, { key: 'Escape' });
    expect(overlay()).not.toBeNull();
    expect(field()).toBeNull();

    fireEvent.click(screen.getByTitle(/^Connect/));
    fireEvent.pointerDown(svg, at(10));
    fireEvent.pointerMove(svg, at(400));
    fireEvent.keyDown(svg, { key: 'Escape' });
    expect(overlay()).not.toBeNull();
    fireEvent.keyDown(svg, { key: 'Escape' });
    expect(overlay()).toBeNull();
  });

  it('goes back to the old height when the system takes a height drag', () => {
    const { container } = mountCanvas(ART);
    const inline = container.querySelector('.squisq-diagram-inline') as HTMLElement;
    const before = inline.style.height;
    const handle = container.querySelector('.squisq-diagram-resize-handle') as HTMLElement;
    fireEvent.pointerDown(handle, { button: 0, clientY: 100 });
    fireEvent.pointerMove(window, { clientY: 700 });
    expect(inline.style.height).not.toBe(before);
    fireEvent.pointerCancel(window);
    expect(inline.style.height).toBe(before);
    expect(document.body.style.userSelect).toBe('');
    fireEvent.pointerMove(window, { clientY: 900 });
    fireEvent.pointerUp(window, { clientY: 900 });
    expect(inline.style.height).toBe(before);
  });

  it('writes nothing when a resize handle is only clicked', async () => {
    await useRealCommands();
    const canvas = mountCanvas(ART);
    const alpha = canvas.layerBox('alpha');
    const inside = { x: alpha.x + 10, y: alpha.y + 10 };
    canvas.drag(inside, inside);
    const handle = canvas.container.querySelector('[data-corner="se"]') as SVGElement;
    const corner = { buttons: 1, clientX: alpha.x + 10 * ASCII_CHAR_W, clientY: alpha.y };
    fireEvent.pointerDown(handle, corner);
    fireEvent.pointerMove(handle, corner);
    fireEvent.pointerUp(handle, corner);
    expect(canvas.updates).not.toHaveBeenCalled();
  });
});
