import { describe, it, expect } from 'vitest';
import { drawingBlock } from '../doc/templates/drawingBlock.js';
import { ctxWith, shape } from './sceneTestUtils.js';
import type { Block, ShapeLayer, PathLayer, TextLayer } from '../schemas/Doc.js';
import type { DrawingBlockInput } from '../schemas/BlockTemplates.js';

function makeInput(overrides: Partial<DrawingBlockInput> = {}): DrawingBlockInput {
  return { template: 'drawing', id: 'sketch', duration: 0, audioSegment: 0, ...overrides };
}

describe('drawingBlock template', () => {
  it('emits a shape + label layer for each rect/circle child', () => {
    const layers = drawingBlock(
      makeInput(),
      ctxWith([
        shape(
          'ceo',
          'rectangle',
          { x: '20', y: '20', width: '120', height: '80' },
          { title: 'CEO' },
        ),
        shape(
          'dev',
          'circle',
          { x: '20', y: '200', width: '100', height: '100' },
          { title: 'Dev' },
        ),
      ]),
    );
    // The first layer is the theme's page; the drawing's shapes follow.
    expect(layers[0]?.id).toBe('bg');
    const shapes = layers.filter((l): l is ShapeLayer => l.type === 'shape' && l.id !== 'bg');
    const texts = layers.filter((l): l is TextLayer => l.type === 'text');
    expect(shapes.map((s) => s.content.shape).sort()).toEqual(['circle', 'rect']);
    expect(texts.map((t) => t.content.text).sort()).toEqual(['CEO', 'Dev']);
  });

  it('keeps a line that runs left and up inside the frame', () => {
    const line = (box: Record<string, string>) =>
      drawingBlock(makeInput(), ctxWith([shape('l', 'line', box)])).find(
        (l): l is PathLayer => l.type === 'path',
      )!.content.d;
    const [x1, y1, x2, y2] = line({ x: '200', y: '100', width: '-200', height: '-100' })
      .match(/[\d.-]+/g)!
      .map(Number);
    // The same box as the line drawn the other way round.
    expect(line({ x: '0', y: '0', width: '200', height: '100' })).toBe(
      `M ${x2} ${y2} L ${x1} ${y1}`,
    );
  });

  it('renders a from/to line as a path connector behind the shapes', () => {
    const layers = drawingBlock(
      makeInput(),
      ctxWith([
        shape('a', 'rect', { x: '0', y: '0', width: '80', height: '60' }, { title: 'A' }),
        shape('b', 'rect', { x: '0', y: '200', width: '80', height: '60' }, { title: 'B' }),
        shape('l', 'arrow', { from: 'a', to: 'b' }),
      ]),
    );
    const paths = layers.filter((l): l is PathLayer => l.type === 'path');
    expect(paths).toHaveLength(1);
    expect(paths[0].content.endMarker).toBe('arrow');
    expect(paths[0].content.d.startsWith('M ')).toBe(true);
    // Connector emitted before the shapes (so it sits behind them), above the page.
    expect(layers.indexOf(paths[0])).toBeLessThan(
      layers.findIndex((l) => l.type === 'shape' && l.id !== 'bg'),
    );
    expect(layers.indexOf(paths[0])).toBeGreaterThan(layers.findIndex((l) => l.id === 'bg'));
  });

  it('places a freehand path with the shapes it was drawn against', () => {
    // The stroke runs from the first box's corner to the second's.
    const layers = drawingBlock(
      makeInput(),
      ctxWith([
        shape('a', 'rect', { x: '0', y: '0', width: '100', height: '100' }),
        shape('b', 'rect', { x: '300', y: '200', width: '100', height: '100' }),
        shape('p', 'path', { d: 'M 100 100 L 300 200' }),
      ]),
    );
    const box = (id: string) => layers.find((l) => l.id === id)!.position;
    const [a, b] = [box('shape-a'), box('shape-b')];
    const path = layers.find((l): l is PathLayer => l.id === 'shape-p')!;
    const [x1, y1, x2, y2] = path.content.d.match(/[\d.]+/gu)!.map(Number);
    expect(x1).toBeCloseTo(Number(a.x) + Number(a.width), 1);
    expect(y1).toBeCloseTo(Number(a.y) + Number(a.height), 1);
    expect(x2).toBeCloseTo(Number(b.x), 1);
    expect(y2).toBeCloseTo(Number(b.y), 1);
  });

  it('emits a title layer when input.title is set', () => {
    const layers = drawingBlock(
      makeInput({ title: 'Org chart' }),
      ctxWith([shape('a', 'rect', { x: '0', y: '0', width: '80', height: '60' })]),
    );
    expect(layers.find((l) => l.id === 'drawing-title')).toBeDefined();
  });

  it('returns the theme page and a hint for an empty drawing', () => {
    const layers = drawingBlock(makeInput({ title: 'Nothing yet' }), ctxWith([]));
    // The page, not black: an untouched drawing was a black slide in a light deck.
    expect(layers).toHaveLength(2);
    expect(layers[0].id).toBe('bg');
    expect(layers[1].type).toBe('text');
  });
});

describe('drawingBlock integration with materializeBlockLayers', () => {
  it('renders a drawing block through the template registry', async () => {
    const { materializeBlockLayers } = await import('../doc/materializeBlockLayers.js');
    const parent: Block = {
      id: 'sketch',
      startTime: 0,
      duration: 0,
      audioSegment: 0,
      template: 'drawing',
      title: 'Org chart',
      children: [
        shape(
          'ceo',
          'rectangle',
          { x: '20', y: '20', width: '120', height: '80' },
          { title: 'CEO' },
        ),
        shape(
          'dev',
          'rectangle',
          { x: '20', y: '220', width: '120', height: '80' },
          { title: 'Dev' },
        ),
        shape('l', 'arrow', { from: 'ceo', to: 'dev' }, { title: 'manages' }),
      ],
    };
    const layers = materializeBlockLayers(parent, { persistentLayers: false }).layers;
    expect(layers.map((l) => l.id)).toEqual(expect.arrayContaining(['shape-ceo', 'shape-dev']));
    expect(layers.some((l) => l.type === 'path')).toBe(true);
  });
});
