import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import type { Layer, MediaProvider } from '@bendyline/squisq/schemas';
import { HeadingWithTemplate } from '../../TemplateAnnotation';
import { markdownToTiptap, tiptapToMarkdown } from '../../tiptapBridge';
import { encodeLayers } from '../adapters/blockLayers';
import { SceneBlockExtension, type SceneBlockExtensionOptions } from '../SceneBlockExtension';
import '../../__tests__/resizeObserverStub';

/**
 * Drawing and layout canvases mounted by the real extension: pointer and key
 * gestures in, the document's Markdown out.
 */

// jsdom has no PointerEvent, and a plain Event carries no coordinates.
globalThis.PointerEvent ??= class extends MouseEvent {} as unknown as typeof PointerEvent;

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = '';
});

type Point = { x: number; y: number };

async function mountCanvas(...lines: string[]) {
  return mountWith({}, ...lines);
}

type MountOptions = Partial<SceneBlockExtensionOptions> & { editable?: boolean };

async function mountWith({ editable = true, ...options }: MountOptions, ...lines: string[]) {
  const element = document.createElement('div');
  document.body.appendChild(element);
  editor = new Editor({
    element,
    editable,
    extensions: [
      StarterKit.configure({ heading: false }),
      HeadingWithTemplate,
      SceneBlockExtension.configure(options),
    ],
    content: markdownToTiptap(lines.join('\n\n')),
  });
  const root = element;
  const svg = await vi.waitFor(() => {
    const found = root.querySelector<SVGSVGElement>('svg.squisq-scene-viewport');
    expect(found).not.toBeNull();
    return found as SVGSVGElement;
  });
  const drag = (from: Point, to: Point) => {
    fireEvent.pointerDown(svg, { button: 0, clientX: from.x, clientY: from.y });
    fireEvent.pointerMove(svg, { buttons: 1, clientX: to.x, clientY: to.y });
    fireEvent.pointerUp(svg, { button: 0, clientX: to.x, clientY: to.y });
  };
  const button = (title: string) => {
    const found = root.querySelector<HTMLButtonElement>(`button[title="${title}"]`);
    if (!found) throw new Error(`no button titled ${title}`);
    return found;
  };
  return {
    root,
    svg,
    drag,
    clickAt: (point: Point) => drag(point, point),
    press: (key: string) => fireEvent.keyDown(svg, { key }),
    clickButton: (title: string) => fireEvent.click(button(title)),
    clickEdge: (index: number) =>
      fireEvent.click(root.querySelectorAll('.squisq-scene-edge')[index]),
    edgeCount: () => root.querySelectorAll('.squisq-scene-edge').length,
  };
}

/** The document's Markdown, one entry per block. */
const blocks = () =>
  tiptapToMarkdown(editor!.getHTML())
    .trim()
    .split(/\n{2,}/)
    .map((block) => block.replace(/^(#+) +/, '$1 '));

const EIC = '### Editor {#eic} {[rectangle x=260 y=0 width=220 height=90]}';
const METRO = '### Metro {#metro} {[rectangle x=0 y=240 width=220 height=90]}';
const FEATURES = '### Features {#features} {[rectangle x=520 y=240 width=220 height=90]}';

describe('drawing canvas: children without ids of their own', () => {
  const DRAWING = [
    '## Newsroom {[drawing]}',
    EIC,
    METRO,
    FEATURES,
    '### {[arrow from=eic to=metro]}',
    '### {[arrow from=eic to=features]}',
  ];

  it('deletes the unlabelled connector that was clicked', async () => {
    const canvas = await mountCanvas(...DRAWING);
    canvas.clickEdge(1);
    expect(canvas.root.querySelectorAll('.squisq-scene-edge.selected')).toHaveLength(1);
    canvas.clickButton('Delete selected');
    expect(blocks()).toEqual(DRAWING.slice(0, -1));
  });

  it('moves the shape that was dragged when two share a label', async () => {
    const first = '### Server {[rectangle x=0 y=0 width=100 height=100]}';
    const canvas = await mountCanvas(
      '## Rack {[drawing]}',
      first,
      '### Server {[rectangle x=300 y=0 width=100 height=100]}',
    );
    canvas.drag({ x: 310, y: 10 }, { x: 410, y: 60 });
    expect(blocks().slice(1)).toEqual([
      first,
      '### Server {[rectangle x=400 y=50 width=100 height=100]}',
    ]);
  });

  it('deletes exactly the selected shapes when they share a label', async () => {
    const server = (x: number) => `### Server {[rectangle x=${x} y=0 width=100 height=100]}`;
    const canvas = await mountCanvas('## Rack {[drawing]}', server(0), server(200), server(400));
    canvas.drag({ x: -20, y: -20 }, { x: 350, y: 120 });
    canvas.clickButton('Delete selected');
    expect(blocks().slice(1)).toEqual([server(400)]);
    // The survivor now has the id of a deleted shape, but is not selected.
    canvas.press('Delete');
    expect(blocks().slice(1)).toEqual([server(400)]);
  });
});

describe('drawing canvas: connectors', () => {
  it('stays on its shape when a namesake above that shape is deleted', async () => {
    const server = (x: number, id = '') =>
      `### Server ${id}{[rectangle x=${x} y=0 width=100 height=100]}`;
    const arrow = '### {[arrow from=server-2 to=metro]}';
    const canvas = await mountCanvas('## Rack {[drawing]}', server(0), server(300), METRO, arrow);
    canvas.clickAt({ x: 50, y: 50 });
    canvas.press('Delete');
    expect(blocks().slice(1)).toEqual([server(300, '{#server-2} '), METRO, arrow]);
    expect(canvas.edgeCount()).toBe(1);
  });

  it('draws the positions and connections that headings carry in their attributes', async () => {
    const b = '### B {#b x=500 y=50} {[rect]}';
    const canvas = await mountCanvas(
      '## D {[drawing]}',
      '### A {#a x=100 y=50 connectsTo=b} {[rect]}',
      b,
    );
    expect(canvas.edgeCount()).toBe(1);
    canvas.drag({ x: 110, y: 60 }, { x: 130, y: 80 });
    expect(blocks().slice(1)).toEqual([
      '### A {#a x=100 y=50 connectsTo=b} {[rect x=120 y=70]}',
      b,
    ]);
    canvas.clickEdge(0);
    canvas.press('Delete');
    expect(blocks().slice(1)).toEqual(['### A {#a x=100 y=50} {[rect x=120 y=70]}', b]);
  });

  const READS = '### reads {[arrow from=metro to=features]}';
  const WRITES = '### writes {[arrow from=metro to=features]}';

  it.each(['button', 'key'])(
    'deletes the clicked one of two connectors between the same shapes (%s)',
    async (via) => {
      const canvas = await mountCanvas('## Desk {[drawing]}', METRO, FEATURES, READS, WRITES);
      canvas.clickEdge(1);
      if (via === 'button') canvas.clickButton('Delete selected');
      else canvas.press('Delete');
      expect(blocks()).toEqual(['## Desk {[drawing]}', METRO, FEATURES, READS]);
    },
  );

  it('deletes the connector clicked last, not the shape selected before it', async () => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO, FEATURES, READS);
    canvas.clickAt({ x: 50, y: 280 });
    canvas.clickEdge(0);
    canvas.clickButton('Delete selected');
    expect(blocks()).toEqual(['## Desk {[drawing]}', METRO, FEATURES]);
  });

  it('drops a half-drawn connector on Escape', async () => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO, FEATURES);
    canvas.clickButton('Connect (C)');
    fireEvent.pointerDown(canvas.svg, { button: 0, clientX: 50, clientY: 280 });
    fireEvent.pointerMove(canvas.svg, { buttons: 1, clientX: 600, clientY: 280 });
    expect(canvas.root.querySelector('.squisq-scene-connect-preview')).not.toBeNull();
    // `fireEvent` returns false when the key was used up, so nothing else acts on it.
    expect(canvas.press('Escape')).toBe(false);
    expect(canvas.root.querySelector('.squisq-scene-connect-preview')).toBeNull();
    fireEvent.pointerUp(canvas.svg, { button: 0, clientX: 600, clientY: 280 });
    expect(blocks()).toEqual(['## Desk {[drawing]}', METRO, FEATURES]);
  });

  it('writes one connector when the same two shapes are connected twice', async () => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO, FEATURES);
    for (let i = 0; i < 2; i++) {
      canvas.clickButton('Connect (C)');
      canvas.drag({ x: 50, y: 280 }, { x: 600, y: 280 });
    }
    expect(blocks()).toEqual([
      '## Desk {[drawing]}',
      METRO,
      FEATURES,
      '### {#edge-1} {[arrow from=metro to=features]}',
    ]);
  });
});

describe('drawing canvas: lines and strokes', () => {
  it.each([
    [
      'moves a level line that is pressed beside its stroke',
      '{[line x=100 y=100 width=300 height=0]}',
      [
        { x: 200, y: 104 },
        { x: 210, y: 124 },
      ],
      '{[line x=110 y=120 width=300 height=0]}',
    ],
    [
      'keeps the direction of an arrow that is moved',
      '{[arrow x=300 y=200 width=-200 height=-100]}',
      [
        { x: 200, y: 150 },
        { x: 220, y: 190 },
      ],
      '{[arrow x=320 y=240 width=-200 height=-100]}',
    ],
    [
      'moves a stroke, arcs and relative moves included',
      '{[path x=100 y=50 width=40 height=20 d="M100 50 l20 20 A10 5 0 0110 60 h5"]}',
      [
        { x: 110, y: 55 },
        { x: 140, y: 75 },
      ],
      '{[path x=130 y=70 width=40 height=20 d="M 130 70 l 20 20 A 10 5 0 0 1 40 80 h 5"]}',
    ],
  ])('%s', async (_name, before, [from, to], after) => {
    const canvas = await mountCanvas('## Desk {[drawing]}', `### {#s} ${before}`);
    canvas.drag(from, to);
    expect(blocks()[1]).toBe(`### {#s} ${after}`);
  });

  it('shows the short hex colors of a shape in its swatches', async () => {
    const canvas = await mountCanvas(
      '## Rack {[drawing]}',
      '### A {[rectangle x=0 y=0 width=100 height=100 fill=#f80 stroke=#123456]}',
    );
    canvas.clickAt({ x: 50, y: 50 });
    const swatches = canvas.root.querySelectorAll<HTMLInputElement>('input[type="color"]');
    expect([...swatches].map((swatch) => swatch.value)).toEqual(['#ff8800', '#123456']);
  });

  it('scales a stroke with its box', async () => {
    const canvas = await mountCanvas(
      '## Desk {[drawing]}',
      '### {#s} {[path x=30 y=20 width=100 height=40 d="M 30 20 C 30 60 130 20 130 60"]}',
    );
    canvas.clickAt({ x: 60, y: 40 });
    const handle = canvas.root.querySelector('[data-corner="se"]')!;
    fireEvent.pointerDown(handle, { button: 0, clientX: 130, clientY: 60 });
    fireEvent.pointerMove(canvas.svg, { buttons: 1, clientX: 230, clientY: 100 });
    fireEvent.pointerUp(canvas.svg, { button: 0, clientX: 230, clientY: 100 });
    expect(blocks()[1]).toBe(
      '### {#s} {[path x=30 y=20 width=200 height=80 d="M 30 20 C 30 100 230 20 230 100"]}',
    );
  });

  it.each([
    [
      'Line Arrow',
      'arrow',
      { x: 100, y: 300 },
      { x: 400, y: 100 },
      'x=100 y=300 width=300 height=-200',
    ],
    [
      'Line Arrow',
      'arrow',
      { x: 400, y: 100 },
      { x: 100, y: 100 },
      'x=400 y=100 width=-300 height=0',
    ],
    ['Line', 'line', { x: 100, y: 100 }, { x: 100, y: 400 }, 'x=100 y=100 width=0 height=300'],
  ])('draws a %s (%s) from the press to the release', async (title, kind, from, to, box) => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO);
    canvas.clickButton('Shape');
    canvas.clickButton(title);
    canvas.drag(from, to);
    expect(blocks()[2]).toBe(`### {#${kind}-1} {[${kind} ${box}]}`);
  });

  it.each([
    ['Pen (P)', undefined],
    ['Shape', 'Line Arrow'],
    ['Connect (C)', undefined],
  ])('drops what is being drawn when the system takes the pointer (%s)', async (tool, kind) => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO, FEATURES);
    canvas.clickButton(tool);
    if (kind) canvas.clickButton(kind);
    const before = blocks();
    const preview = () => canvas.root.querySelector('.squisq-scene-connect-preview');
    fireEvent.pointerDown(canvas.svg, { button: 0, clientX: 50, clientY: 280 });
    fireEvent.pointerMove(canvas.svg, { buttons: 1, clientX: 600, clientY: 290 });
    expect(preview()).not.toBeNull();
    fireEvent.pointerCancel(canvas.svg);
    expect(preview()).toBeNull();
    canvas.clickAt({ x: 900, y: 900 });
    expect(blocks()).toEqual(before);
  });

  it('keeps the selection under a Shift press and adds what the box touches', async () => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO, FEATURES);
    const selected = () => canvas.root.querySelectorAll('.squisq-scene-selection-outline').length;
    canvas.clickAt({ x: 50, y: 280 });
    expect(selected()).toBe(1);
    const at = (x: number, y: number) => ({ buttons: 1, shiftKey: true, clientX: x, clientY: y });
    fireEvent.pointerDown(canvas.svg, at(900, 500));
    fireEvent.pointerMove(canvas.svg, at(901, 500));
    expect(selected()).toBe(1);
    fireEvent.pointerMove(canvas.svg, at(700, 300));
    fireEvent.pointerUp(canvas.svg, at(700, 300));
    expect(selected()).toBe(2);
  });

  it('leaves the pointer to a connector until the press becomes a drag', async () => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO, FEATURES);
    // A captured pointer sends its click to the canvas, past the connector.
    const capture = vi.fn();
    canvas.svg.setPointerCapture = capture;
    canvas.clickAt({ x: 300, y: 285 });
    expect(capture).not.toHaveBeenCalled();
    canvas.drag({ x: 300, y: 285 }, { x: 340, y: 285 });
    expect(capture).toHaveBeenCalled();
  });

  it('drops a press that was released outside the canvas', async () => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO);
    fireEvent.pointerDown(canvas.svg, { button: 0, clientX: 50, clientY: 280 });
    fireEvent.pointerMove(canvas.svg, { buttons: 0, clientX: 400, clientY: 100 });
    expect(canvas.root.querySelector('.squisq-scene-layer[transform]')).toBeNull();
    fireEvent.pointerUp(canvas.svg, { button: 0, clientX: 400, clientY: 100 });
    expect(blocks()).toEqual(['## Desk {[drawing]}', METRO]);
  });

  it('places a text shape and opens it for typing', async () => {
    const prompt = vi.spyOn(window, 'prompt').mockImplementation(() => {
      throw new Error('prompt() is not supported.');
    });
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO);
    canvas.clickButton('Text (T)');
    canvas.clickAt({ x: 400, y: 50 });
    expect(prompt).not.toHaveBeenCalled();
    expect(blocks()[2]).toBe('### Text {#text-1} {[text x=400 y=50 width=160 height=34]}');
    const field = canvas.root.querySelector('.squisq-scene-text-editor .ProseMirror')!;
    expect(field.textContent).toBe('Text');
  });
});

it('keeps selection handles the same size on screen at any zoom', async () => {
  const { root, svg, clickAt } = await mountCanvas('## Desk {[drawing]}', METRO);
  clickAt({ x: 50, y: 280 });
  const onScreen = () => {
    const zoom = root.querySelector('.squisq-scene-viewport > g')!.getAttribute('transform')!;
    const scale = Number(zoom.split('scale(')[1].split(')')[0]);
    return Number(root.querySelector('[data-corner="se"]')!.getAttribute('width')) * scale;
  };
  const before = onScreen();
  fireEvent.wheel(svg, { deltaY: 600, ctrlKey: true });
  expect(onScreen()).toBeCloseTo(before);
});

describe('drawing canvas: text below the drawing', () => {
  const BELOW = ['---', 'Closing paragraph.'];

  it('stays when the last shape is deleted', async () => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO, FEATURES, ...BELOW);
    canvas.clickAt({ x: 600, y: 280 });
    canvas.press('Delete');
    expect(blocks()).toEqual(['## Desk {[drawing]}', METRO, ...BELOW]);
  });

  it('stays below a shape that is added', async () => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO, ...BELOW);
    canvas.clickButton('Shape');
    canvas.drag({ x: 500, y: 300 }, { x: 600, y: 400 });
    expect(blocks()).toEqual([
      '## Desk {[drawing]}',
      METRO,
      '### {#rect-1} {[rectangle x=500 y=300 width=100 height=100]}',
      ...BELOW,
    ]);
  });
});

describe('drawing canvas: shape palette', () => {
  async function openPalette() {
    const canvas = await mountCanvas('A paragraph.', '## Desk {[drawing]}', METRO);
    canvas.clickButton('Shape');
    const search = () =>
      canvas.root.querySelector<HTMLInputElement>('.squisq-shape-palette-search');
    expect(search()).not.toBeNull();
    return { canvas, search };
  }

  it('keeps what is typed or pasted in its search field out of the document', async () => {
    const { search } = await openPalette();
    const escaped: string[] = [];
    const names = ['beforeinput', 'input', 'compositionend', 'copy', 'cut', 'paste', 'keydown'];
    for (const name of names) {
      editor!.view.dom.addEventListener(name, () => escaped.push(name));
    }
    for (const name of names) {
      search()!.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));
    }
    expect(escaped).toEqual([]);
  });

  it('closes on Escape and on a press on the canvas', async () => {
    const { canvas, search } = await openPalette();
    fireEvent.keyDown(search()!, { key: 'Escape' });
    expect(search()).toBeNull();

    canvas.clickButton('Shape');
    expect(search()).not.toBeNull();
    fireEvent.pointerDown(canvas.svg, { button: 0, clientX: 900, clientY: 900 });
    expect(search()).toBeNull();
  });
});

it.each(['Shape', 'Pen (P)'])('closes the shape palette when %s is clicked', async (title) => {
  const canvas = await mountCanvas('## Desk {[drawing]}', METRO);
  const search = () => canvas.root.querySelector('.squisq-shape-palette-search');
  canvas.clickButton('Shape');
  expect(search()).not.toBeNull();
  canvas.clickButton(title);
  expect(search()).toBeNull();
});

it('zooms on Ctrl + wheel without zooming the page as well', async () => {
  const { root, svg } = await mountCanvas('## Desk {[drawing]}', METRO);
  const zoom = () => root.querySelector('.squisq-scene-viewport > g')!.getAttribute('transform');
  const before = zoom();
  // `fireEvent` returns false when the page's own zoom was prevented.
  expect(fireEvent.wheel(svg, { deltaY: -100 })).toBe(true);
  expect(zoom()).toBe(before);
  expect(fireEvent.wheel(svg, { deltaY: -100, ctrlKey: true })).toBe(false);
  expect(zoom()).not.toBe(before);
});

describe('inline text editing', () => {
  it.each([
    ['a drawing text', '## Desk {[drawing]}', '### **Metro** desk {#m} {[text x=0 y=0]}'],
    [
      'a text box',
      '## Page {[layout]}',
      '### {#t} {[text x=0 y=0 width=400 height=200]}\n\nOne  \ntwo',
    ],
  ])('writes nothing when %s is opened and left as it was', async (_name, ...lines) => {
    const canvas = await mountCanvas(...lines);
    const updates = vi.fn();
    editor!.on('update', updates);
    fireEvent.doubleClick(canvas.svg, { button: 0, clientX: 80, clientY: 45 });
    const field = canvas.root.querySelector('.squisq-scene-text-editor .ProseMirror')!;
    expect(field.textContent).not.toBe('');
    fireEvent.blur(field);
    expect(canvas.root.querySelector('.squisq-scene-text-editor')).toBeNull();
    expect(updates).not.toHaveBeenCalled();
  });
});

describe('in a read-only editor', () => {
  const EDGE = '### reads {[arrow from=metro to=features]}';

  it('leaves a drawing as it is', async () => {
    const canvas = await mountCanvas('## Desk {[drawing]}', METRO, FEATURES, EDGE);
    editor!.setEditable(false);
    canvas.drag({ x: 50, y: 280 }, { x: 90, y: 300 });
    fireEvent.change(canvas.root.querySelector('input[type="color"]')!, {
      target: { value: '#123456' },
    });
    canvas.press('Delete');
    canvas.clickEdge(0);
    canvas.press('Delete');
    canvas.clickButton('Connect (C)');
    canvas.drag({ x: 600, y: 280 }, { x: 50, y: 280 });
    canvas.clickButton('Text (T)');
    canvas.clickAt({ x: 400, y: 50 });
    expect(canvas.root.querySelector('.squisq-scene-text-editor')).toBeNull();
    expect(blocks()).toEqual(['## Desk {[drawing]}', METRO, FEATURES, EDGE]);
  });

  it('leaves a layout as it is', async () => {
    const note = '### {#note} {[text x=60 y=640 width=600 height=120]}';
    const canvas = await mountCanvas('## Page {[layout]}', note, 'Read this');
    editor!.setEditable(false);
    canvas.drag({ x: 100, y: 660 }, { x: 130, y: 680 });
    fireEvent.doubleClick(canvas.svg, { button: 0, clientX: 100, clientY: 660 });
    expect(canvas.root.querySelector('.squisq-scene-text-editor')).toBeNull();
    canvas.press('Delete');
    canvas.clickButton('Add text');
    expect(blocks()).toEqual(['## Page {[layout]}', note, 'Read this']);
  });

  it('shows the layers of an older layout without rewriting them', async () => {
    const box: Layer = {
      type: 'shape',
      id: 'box',
      content: { shape: 'rect', fill: '#abc' },
      position: { x: 10, y: 10, width: 100, height: 100 },
    };
    const heading = `## Page {layers=${encodeLayers([box])}} {[layout]}`;
    const canvas = await mountWith({ editable: false }, heading);
    expect(canvas.root.querySelector('[data-layer-id="box"]')).not.toBeNull();
    expect(blocks()).toEqual([heading]);
  });
});

describe('layout canvas', () => {
  it('leaves an empty line that ends the document to type in', async () => {
    await mountCanvas('## Page {[layout]}', '### {#t} {[text x=0 y=0]}', 'Read this');
    const hidden = () =>
      [...editor!.view.dom.querySelectorAll('p[data-squisq-scene-child]')].map(
        (el) => el.textContent,
      );
    editor!.commands.insertContentAt(editor!.state.doc.content.size, { type: 'paragraph' });
    expect(editor!.view.dom.querySelectorAll(':scope > p')).toHaveLength(2);
    expect(hidden()).toEqual(['Read this']);
  });

  it('never lets the markup of an older layout run', async () => {
    const note: Layer = {
      type: 'text',
      id: 'note',
      content: {
        text: '',
        html: '<p>Hi<img src="x" onerror="alert(1)"></p>',
        style: { fontSize: 20, color: '#000000' },
      },
      position: { x: 0, y: 0, width: 100, height: 100 },
    };
    // An image loads, and its handler runs, as soon as `innerHTML` creates it in the page.
    const write = vi.spyOn(Element.prototype, 'innerHTML', 'set');
    await mountCanvas(`## Page {layers=${encodeLayers([note])}} {[layout]}`);
    expect(blocks()[2]).toBe('Hi');
    expect(write.mock.calls.filter(([html]) => /onerror/.test(html))).toEqual([]);
    write.mockRestore();
  });

  const NOTE = '### {#note} {[text x=60 y=640 width=600 height=120]}';
  const ARROW = '### {#pointer} {[arrow x=700 y=400 width=240 height=60]}';

  it('leaves the layers beside a line, arrow or polygon to the pointer', async () => {
    const canvas = await mountCanvas('## Page {[layout]}', NOTE, 'Read this', ARROW);
    canvas.drag({ x: 100, y: 660 }, { x: 130, y: 680 });
    expect(blocks()).toEqual([
      '## Page {[layout]}',
      NOTE.replace('x=60 y=640', 'x=90 y=660'),
      'Read this',
      ARROW,
    ]);
  });

  it.each([
    ['[star x=800 y=400 width=200 height=200]', '[star x=810 y=420 width=200 height=200]'],
    ['[arrow x=800 y=400]', '[arrow x=810 y=420]'],
    ['[path d="M 800 400 L 1000 600"]', '[path d="M 810 420 L 1010 620" x=810 y=420]'],
  ])('moves %s from where it is', async (before, after) => {
    const canvas = await mountCanvas('## Page {[layout]}', `### {#s} {${before}}`);
    canvas.drag({ x: 850, y: 440 }, { x: 860, y: 460 });
    expect(blocks()[1]).toBe(`### {#s} {${after}}`);
  });

  it('shows a picture from the media provider', async () => {
    const resolveUrl = vi.fn(async (path: string) => `blob:${path}`);
    const mediaProvider = { resolveUrl } as unknown as MediaProvider;
    const canvas = await mountWith(
      { mediaProvider: () => mediaProvider },
      '## Page {[layout]}',
      '### {#pic} {[image src=photos/a.jpg x=40 y=40 width=320 height=240]}',
    );
    await vi.waitFor(() =>
      expect(canvas.root.querySelector('image')?.getAttribute('href')).toBe('blob:photos/a.jpg'),
    );
  });

  it('hides the text of a text box, which the canvas shows, and no other text', async () => {
    await mountCanvas(
      '## Page {[layout]}',
      'Introduction.',
      NOTE,
      'Read this',
      '- and this',
      '### {#b} {[rectangle x=0 y=0]}',
      'About the box.',
      '---',
      'Closing paragraph.',
    );
    const hidden = () =>
      [...editor!.view.dom.querySelectorAll('[data-squisq-scene-child]')]
        .filter((el) => el.tagName !== 'H3')
        .map((el) => el.textContent);
    expect(hidden()).toEqual(['Read this', 'and this']);
    // Nobody can type in a hidden line, so the one with the caret shows.
    let list = 0;
    editor!.state.doc.forEach((node, pos) => {
      if (node.type.name === 'bulletList') list = pos;
    });
    editor!.commands.setTextSelection(list + 4);
    expect(hidden()).toEqual(['Read this']);
    editor!.commands.setTextSelection(1);
    expect(hidden()).toEqual(['Read this', 'and this']);
  });

  it.each([
    ['Add text', '### Text 1', 'text-2'],
    ['Add box', '### Box 1', 'box-2'],
  ])('%s gives the new layer an id no child heading has', async (title, undrawn, id) => {
    const canvas = await mountCanvas('## Page {[layout]}', undrawn, 'Unrelated notes.');
    canvas.clickButton(title);
    expect(blocks().slice(0, 3)).toEqual(['## Page {[layout]}', undrawn, 'Unrelated notes.']);
    expect(blocks()[3]).toContain(`{#${id}}`);
    canvas.clickAt({ x: 800, y: 500 });
    canvas.press('Delete');
    expect(blocks()).toEqual(['## Page {[layout]}', undrawn, 'Unrelated notes.']);
  });

  it('deletes exactly the selected layers when they share a heading', async () => {
    const box = (x: number) => `### Box {[rectangle x=${x} y=0 width=100 height=100]}`;
    const canvas = await mountCanvas('## Page {[layout]}', box(0), box(200), box(400));
    canvas.drag({ x: -20, y: -20 }, { x: 350, y: 120 });
    canvas.press('Delete');
    expect(blocks().slice(1)).toEqual([box(400)]);
  });
});
