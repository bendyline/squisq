import { describe, it, expect } from 'vitest';
import { diagramBlock } from '../doc/templates/diagramBlock.js';
import { createTemplateContext } from '../schemas/BlockTemplates.js';
import { DEFAULT_THEME, resolveTheme } from '../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';
import type { Block, Layer, ShapeLayer, PathLayer, TextLayer } from '../schemas/Doc.js';
import type { DiagramBlockInput } from '../schemas/BlockTemplates.js';

function makeBlock(overrides: Partial<Block> & { id: string }): Block {
  return {
    startTime: 0,
    duration: 0,
    audioSegment: 0,
    ...overrides,
  } as Block;
}

function makeInput(overrides: Partial<DiagramBlockInput> = {}): DiagramBlockInput {
  return {
    template: 'diagram',
    id: 'family-tree',
    duration: 0,
    audioSegment: 0,
    ...overrides,
  };
}

describe('diagramBlock template', () => {
  it('paints the themed surface on a diagram slide, including an empty one', () => {
    const theme = resolveTheme('warm-earth');
    const ctx = createTemplateContext(theme, 0, 1, VIEWPORT_PRESETS.landscape);
    for (const nodes of [[], [{ id: 'a', label: 'First', x: 0, y: 0, w: 180, h: 64 }]]) {
      const layers = diagramBlock(makeInput({ nodes }), ctx);
      const background = layers[0] as ShapeLayer;
      expect(background.id).toBe('diagram-bg');
      expect(background.content.fill).toContain(theme.colors.backgroundLight);
      expect(background.position).toEqual({ x: 0, y: 0, width: '100%', height: '100%' });
      // The old opt-in spelling still paints it; `none` leaves a diagram drawn
      // inside another slide's region transparent.
      expect(diagramBlock(makeInput({ background: 'surface', nodes }), ctx)[0]?.id).toBe(
        'diagram-bg',
      );
      expect(
        diagramBlock(makeInput({ background: 'none', nodes }), ctx).some(
          (layer) => layer.id === 'diagram-bg',
        ),
      ).toBe(false);
    }
  });
  it('emits node card + label layers for each child', () => {
    const ctx = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    ctx.children = [
      makeBlock({ id: 'a', title: 'Alpha', x: 100, y: 100 }),
      makeBlock({ id: 'b', title: 'Beta', x: 400, y: 100 }),
    ];
    const layers = diagramBlock(makeInput(), ctx);
    // Node cards: every shape but the slide's surface.
    const cards = layers.filter((l) => l.type === 'shape' && l.id !== 'diagram-bg') as ShapeLayer[];
    const texts = layers.filter((l) => l.type === 'text') as TextLayer[];
    expect(cards.length).toBe(2);
    expect(texts.length).toBe(2);
    expect(texts[0].content.text).toBe('Alpha');
    expect(texts[1].content.text).toBe('Beta');
  });

  it('inherits node, edge, and label colors from the active theme by default', () => {
    const theme = resolveTheme('warm-earth');
    const ctx = createTemplateContext(theme, 0, 1, VIEWPORT_PRESETS.landscape);
    ctx.children = [
      makeBlock({ id: 'a', title: 'Alpha', x: 100, y: 100, connectsTo: [{ target: 'b' }] }),
      makeBlock({ id: 'b', title: 'Beta', x: 400, y: 100 }),
    ];

    const layers = diagramBlock(makeInput(), ctx);
    const card = layers.find(
      (layer): layer is ShapeLayer => layer.type === 'shape' && layer.id === 'node-card-a',
    );
    const edge = layers.find((layer): layer is PathLayer => layer.type === 'path');
    const label = layers.find(
      (layer): layer is TextLayer => layer.type === 'text' && layer.id === 'node-label-a',
    );
    expect(card?.content.fill).toBe(theme.colors.backgroundLight);
    expect(card?.content.stroke).toBe(theme.colors.primary);
    expect(edge?.content.stroke).toBe(theme.colors.primary);
    expect(label?.content.style.color).toBe(theme.colors.text);

    const explicit = diagramBlock(makeInput({ colorScheme: 'blue' }), ctx);
    const explicitCard = explicit.find(
      (layer): layer is ShapeLayer => layer.type === 'shape' && layer.id === 'node-card-a',
    );
    expect(explicitCard?.content.fill).toBe(theme.colorSchemes.blue.bg);
    expect(explicitCard?.content.stroke).toBe(theme.colorSchemes.blue.text);
  });

  it('emits a path layer with arrow for each connectsTo entry', () => {
    const ctx = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    ctx.children = [
      makeBlock({ id: 'a', x: 100, y: 100, connectsTo: [{ target: 'b' }] }),
      makeBlock({ id: 'b', x: 400, y: 100 }),
    ];
    const layers = diagramBlock(makeInput(), ctx);
    const paths = layers.filter((l) => l.type === 'path') as PathLayer[];
    expect(paths.length).toBe(1);
    expect(paths[0].content.endMarker).toBe('arrow');
    expect(paths[0].content.d.startsWith('M ')).toBe(true);
  });

  it('emits a typed edge label when connection has a type', () => {
    const ctx = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    ctx.children = [
      makeBlock({ id: 'a', x: 100, y: 100, connectsTo: [{ target: 'b', type: 'requires' }] }),
      makeBlock({ id: 'b', x: 400, y: 100 }),
    ];
    const layers = diagramBlock(makeInput(), ctx);
    const labels = layers.filter(
      (l): l is TextLayer => l.type === 'text' && l.id.startsWith('edge-label-'),
    );
    expect(labels.length).toBe(1);
    expect(labels[0].content.text).toBe('requires');
  });

  it('returns a single hint text layer when there are no children', () => {
    const ctx = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    ctx.children = [];
    const layers = diagramBlock(makeInput({ title: 'Empty' }), ctx);
    expect(layers.map((layer) => layer.id)).toEqual(['diagram-bg', 'diagram-empty']);
    expect(layers[1].type).toBe('text');
  });

  it('emits a title layer when input.title is set', () => {
    const ctx = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    ctx.children = [makeBlock({ id: 'a', title: 'A', x: 100, y: 100 })];
    const layers = diagramBlock(makeInput({ title: 'My Diagram' }), ctx);
    const titleLayer = layers.find((l): l is TextLayer => l.id === 'diagram-title');
    expect(titleLayer).toBeDefined();
    expect(titleLayer?.content.text).toBe('My Diagram');
  });

  it('handles children without explicit positions via auto-layout', () => {
    const ctx = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    ctx.children = [
      makeBlock({ id: 'a', title: 'A' }),
      makeBlock({ id: 'b', title: 'B' }),
      makeBlock({ id: 'c', title: 'C' }),
    ];
    const layers = diagramBlock(makeInput(), ctx);
    const cards = layers.filter((l) => l.type === 'shape' && l.id !== 'diagram-bg');
    expect(cards.length).toBe(3);
  });
});

describe('diagramBlock integration with materializeBlockLayers', () => {
  it('renders through the full template registry', async () => {
    const { materializeBlockLayers } = await import('../doc/materializeBlockLayers.js');
    const parentBlock: Block = {
      id: 'family',
      startTime: 0,
      duration: 0,
      audioSegment: 0,
      template: 'diagram',
      title: 'Family Tree',
      children: [
        makeBlock({ id: 'a', title: 'A', x: 100, y: 100 }),
        makeBlock({ id: 'b', title: 'B', x: 400, y: 100, connectsTo: [{ target: 'a' }] }),
      ],
    };
    const layers = materializeBlockLayers(parentBlock, { persistentLayers: false }).layers;
    // Should contain at least one shape (node card) and one path (edge).
    const types = new Set(layers.map((l: Layer) => l.type));
    expect(types.has('shape')).toBe(true);
    expect(types.has('path')).toBe(true);
  });
});
