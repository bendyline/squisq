/**
 * Gestures on the image editor's canvas, and that the canvas shows what core's
 * exporter draws into the file.
 */
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import {
  buildSvgString,
  createEmptyImageEditDoc,
  writeImageEditDoc,
} from '@bendyline/squisq/imageEdit';
import type { ImageEditDoc, ImageEditLayer } from '@bendyline/squisq/schemas';
import { ImageEditor, type ImageEditorHandle } from '../ImageEditor';
import { pointer } from './pointerGestures';

const WIDTH = 1000;
const HEIGHT = 800;

beforeEach(() => {
  // One canvas pixel is one client pixel.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const box = this.getAttribute('viewBox')?.split(' ').map(Number);
    return new DOMRect(0, 0, box?.[2] ?? WIDTH, box?.[3] ?? HEIGHT);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const container = new MemoryContentContainer();

async function openEditor(layers: ImageEditLayer[] = []) {
  await writeImageEditDoc(container, { ...createEmptyImageEditDoc(WIDTH, HEIGHT), layers });
  const ref = createRef<ImageEditorHandle>();
  render(<ImageEditor ref={ref} filesContainer={container} />);
  await screen.findByTestId('image-editor');
  const canvas = document.querySelector('svg.squisq-image-editor-canvas')!;
  const doc = (): ImageEditDoc => ref.current!.getDoc()!;
  return { canvas, doc };
}

function dragFrom(target: Element, from: [number, number], to: [number, number]) {
  pointer('pointerdown', target, ...from);
  pointer('pointermove', target, ...to);
  pointer('pointerup', target, ...to);
}

/** The first element of `tag` in the exported file. */
async function exported(doc: ImageEditDoc, tag: string): Promise<Element> {
  const svg = await buildSvgString(doc, container);
  return new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector(`g > ${tag}`)!;
}

const outline = () =>
  document.querySelector('.squisq-image-editor-selection-handles rect[stroke-dasharray]');
const handle = (index: number) =>
  document.querySelectorAll('.squisq-image-editor-selection-handles rect[stroke="#39f"]')[
    index + 1
  ]!;
const EAST = 3;

/** A `path` element's endpoints. */
const pathEnds = (element: Element) =>
  (element.getAttribute('d')!.match(/-?[\d.]+/g) ?? []).map(Number);
/** A `line` element's endpoints. */
const lineEnds = (element: Element) =>
  ['x1', 'y1', 'x2', 'y2'].map((name) => Number(element.getAttribute(name)));

describe('the canvas and the exported file', () => {
  it('draw every layer alike', async () => {
    const position = { x: 100, y: 200, width: 300, height: 80 };
    const { canvas, doc } = await openEditor([
      { id: 'borderless', type: 'shape', position, content: { shape: 'rect', strokeWidth: 0 } },
      { id: 'unsized', type: 'shape', position: { x: 0, y: 0 }, content: { shape: 'rect' } },
      {
        id: 'centered',
        type: 'shape',
        position: { x: '50%', y: '25%', width: '20%', height: 40, anchor: 'center' },
        content: { shape: 'circle', fill: '#fff' },
      },
      { id: 'plain-line', type: 'shape', position, content: { shape: 'line' } },
      {
        id: 'star',
        type: 'path',
        position: { x: '10%', y: 10, height: 90 },
        content: { d: '', shapeKind: 'star' },
      },
      {
        id: 'caption',
        type: 'text',
        position: { x: '100%', y: '100%', width: 50, height: 20, anchor: 'bottom-right' },
        content: { text: 'Hi', style: { fontSize: 20, color: '#111111' } },
      },
      {
        id: 'glow',
        type: 'shape',
        position,
        blendMode: 'multiply',
        content: { shape: 'rect', fill: '#ff0000' },
      },
    ]);
    const file = new DOMParser().parseFromString(
      await buildSvgString(doc(), container),
      'image/svg+xml',
    );
    const GEOMETRY = ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'd'];
    const PAINT = ['fill', 'stroke', 'stroke-width'];
    const describeLayers = (root: ParentNode) =>
      [...root.querySelectorAll('svg > g[data-layer-id]')].map((g) => {
        const drawn = g.querySelector('rect, circle, line, text, path:not(marker *)')!;
        const attributes = [...GEOMETRY, ...PAINT].map((name) => [name, drawn.getAttribute(name)]);
        const blend = /mix-blend-mode:\s*([\w-]+)/.exec(g.getAttribute('style') ?? '')?.[1];
        return { id: g.getAttribute('data-layer-id'), blend, ...Object.fromEntries(attributes) };
      });
    expect(describeLayers(canvas.parentElement!)).toEqual(describeLayers(file));
  });
});

describe('selection handles', () => {
  it('keep their size on screen at any zoom', async () => {
    await openEditor([
      {
        id: 'box',
        type: 'shape',
        position: { x: 100, y: 100, width: 300, height: 200 },
        content: { shape: 'rect' },
      },
    ]);
    fireEvent.click(screen.getByRole('button', { name: /^rect\s*shape$/i }));
    const widthOnScreen = (zoom: number) => Number(handle(EAST).getAttribute('width')) * zoom;
    expect(widthOnScreen(1)).toBe(10);
    fireEvent.change(screen.getByLabelText('Zoom percentage'), { target: { value: '20' } });
    expect(widthOnScreen(0.2)).toBeCloseTo(10);
  });
});

describe('a drag on the canvas', () => {
  const box = (id: string): ImageEditLayer => ({
    id,
    type: 'shape',
    position: { x: 100, y: 100, width: 300, height: 200 },
    content: { shape: 'rect', fill: '#ff0000' },
  });

  it('that the system cancels ends there', async () => {
    const { canvas, doc } = await openEditor([box('a')]);
    const rect = canvas.querySelector('g[data-layer-id] rect')!;
    pointer('pointerdown', rect, 200, 200);
    pointer('pointermove', rect, 210, 200);
    pointer('pointercancel', rect, 210, 200);
    pointer('pointermove', canvas, 700, 700);
    expect(doc().layers[0]!.position).toMatchObject({ x: 110, y: 100 });

    fireEvent.click(screen.getByRole('radio', { name: 'Crop' }));
    pointer('pointerdown', canvas, 20, 20);
    pointer('pointermove', canvas, 300, 200);
    pointer('pointercancel', canvas, 300, 200);
    pointer('pointermove', canvas, 500, 500);
    pointer('pointerup', canvas, 500, 500);
    expect(doc().canvas).toMatchObject({ width: WIDTH, height: HEIGHT });
  });

  it.each([
    ['Redline rectangle', 'button'],
    ['Crop', 'radio'],
  ])('with %s outlines the rectangle, as thin at any zoom', async (tool, role) => {
    const { canvas } = await openEditor();
    fireEvent.click(screen.getByRole(role, { name: tool }));
    pointer('pointerdown', canvas, 400, 300);
    pointer('pointermove', canvas, 100, 100);
    const preview = canvas.querySelector('[stroke-dasharray]')!;
    expect(preview.tagName).toBe('rect');
    const drawn = ['x', 'y', 'width', 'height', 'vector-effect'].map((name) =>
      preview.getAttribute(name),
    );
    expect(drawn).toEqual(['100', '100', '300', '200', 'non-scaling-stroke']);
  });
});

it.each([
  ['a', undefined, 1],
  ['no', true, 0],
])('opens %s text editor on a double click when locked is %s', async (_name, locked, editors) => {
  const { canvas } = await openEditor([
    {
      id: 'caption',
      type: 'text',
      locked,
      position: { x: 100, y: 100, width: 100, height: 40 },
      content: { text: 'Hi', style: { fontSize: 20, color: '#111111' } },
    },
  ]);
  fireEvent.doubleClick(canvas.querySelector('g[data-layer-id]')!);
  expect(canvas.querySelectorAll('textarea')).toHaveLength(editors);
});

describe('lines and arrows on the canvas', () => {
  it.each([
    ['Redline arrow', 'path', pathEnds],
    ['Line', 'line', lineEnds],
  ] as const)('a %s follows its box when moved and resized', async (tool, tag, ends) => {
    const { canvas, doc } = await openEditor();
    if (tool === 'Line') {
      fireEvent.click(screen.getByRole('radio', { name: /add shape/i }));
      fireEvent.click(screen.getByTitle('Line'));
    } else {
      fireEvent.click(screen.getByRole('button', { name: tool }));
    }
    // Drawn from right to left.
    dragFrom(canvas, [600, 300], [200, 500]);
    const layer = () => canvas.querySelector(`g[data-layer-id] ${tag}:not(marker *)`)!;
    expect(ends(layer())).toEqual([600, 300, 200, 500]);
    expect(Number(outline()!.getAttribute('width'))).toBeGreaterThan(400);

    dragFrom(layer(), [400, 400], [430, 380]);
    expect(ends(layer())).toEqual([630, 280, 230, 480]);

    dragFrom(handle(EAST), [640, 380], [650, 380]);
    expect(ends(layer())).toEqual([640, 280, 230, 480]);

    const x = screen.getByLabelText('X');
    expect(x).toHaveProperty('value', '230');
    fireEvent.change(x, { target: { value: '200' } });
    expect(ends(layer())).toEqual([610, 280, 200, 480]);
    expect(ends(await exported(doc(), tag))).toEqual([610, 280, 200, 480]);
  });

  it('keep their place and paint when a line becomes a rectangle', async () => {
    const { canvas, doc } = await openEditor([
      {
        id: 'line',
        type: 'shape',
        position: { x: 600, y: 300, width: -400, height: 200 },
        content: { shape: 'line', stroke: '#cc0000', strokeWidth: 4 },
      },
    ]);
    const line = canvas.querySelector('g[data-layer-id] line')!;
    pointer('pointerdown', line, 400, 400);
    pointer('pointerup', line, 400, 400);
    fireEvent.change(screen.getByLabelText('Shape'), { target: { value: 'rect' } });

    const rect = await exported(doc(), 'rect');
    const box = ['x', 'y', 'width', 'height'].map((name) => rect.getAttribute(name));
    expect(box).toEqual(['200', '300', '400', '200']);
    expect(rect.getAttribute('fill')).toBe('none');
    expect(screen.getByText('Fill').parentElement!.querySelector('[type="text"]')).toHaveProperty(
      'value',
      'none',
    );
  });

  it('opens an arrow whose box was moved away from it, and selects the arrow', async () => {
    const { canvas, doc } = await openEditor([
      {
        id: 'arrow',
        type: 'path',
        position: { x: 600, y: 500, width: 200, height: 100 },
        content: { d: 'M 500 400 L 700 500', stroke: '#cc0000', strokeWidth: 15, fill: 'none' },
      },
    ]);
    const path = canvas.querySelector('g[data-layer-id] path')!;
    expect(pathEnds(path)).toEqual([500, 400, 700, 500]);

    act(() => {
      pointer('pointerdown', path, 600, 450);
      pointer('pointerup', path, 600, 450);
    });
    expect(screen.getByLabelText('X')).toHaveProperty('value', '500');
    expect(Number(outline()!.getAttribute('x'))).toBeLessThan(500);
    expect(Number(outline()!.getAttribute('x'))).toBeGreaterThan(450);
    expect(pathEnds(await exported(doc(), 'path'))).toEqual([500, 400, 700, 500]);
  });
});
