import { describe, it, expect } from 'vitest';
import {
  materializeBlockLayers,
  type MaterializeBlockLayersOptions,
} from '../doc/materializeBlockLayers.js';
import { materializeLayers } from './materializeTestUtils.js';
import { DEFAULT_THEME } from '../schemas/themeLibrary.js';
import { TemplateBlock, PersistentLayerConfig } from '../schemas/BlockTemplates.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';
import type { Block, Layer, TextLayer, ShapeLayer } from '../schemas/Doc.js';

function makeTemplateBlock(overrides: Partial<TemplateBlock> = {}): TemplateBlock {
  return {
    template: 'title',
    id: 'test-title-1',
    duration: 5,
    audioSegment: 0,
    title: 'Hello World',
    ...overrides,
  } as TemplateBlock;
}

function makeRawBlock(layers: Layer[]): Block {
  return {
    id: 'raw-block-1',
    duration: 5,
    startTime: 0,
    audioSegment: 0,
    layers,
  };
}

const defaultContext: MaterializeBlockLayersOptions = {
  theme: DEFAULT_THEME,
  viewport: VIEWPORT_PRESETS.landscape,
  blockIndex: 0,
  totalBlocks: 5,
};

describe('materializeBlockLayers', () => {
  it('generates layers for a known template block', () => {
    const block = makeTemplateBlock({ template: 'title', title: 'Test Title' });
    const layers = materializeLayers(block, defaultContext);

    expect(Array.isArray(layers)).toBe(true);
    expect(layers.length).toBeGreaterThan(0);

    // titleBlock always produces at least a text layer with the title
    const textLayer = layers.find((l) => l.type === 'text');
    expect(textLayer).toBeDefined();
    expect((textLayer as TextLayer).content.text).toContain('Test Title');
  });

  it('returns raw block layers when block has pre-computed layers', () => {
    const existingLayers: Layer[] = [
      {
        type: 'shape',
        id: 'test-shape',
        content: { shape: 'rect', fill: '#ff0000' },
        position: { x: 0, y: 0, width: 100, height: 100 },
      } as ShapeLayer,
    ];
    const block = makeRawBlock(existingLayers);
    const layers = materializeLayers(block, defaultContext);

    expect(layers).toEqual(existingLayers);
    expect(layers).not.toBe(existingLayers);
    expect(layers[0]).not.toBe(existingLayers[0]);
    (layers[0] as ShapeLayer).content.fill = '#000000';
    expect((existingLayers[0] as ShapeLayer).content.fill).toBe('#ff0000');
  });

  it('resolves legacy template aliases through TEMPLATE_ALIASES', () => {
    // Regression: the old resolver used `block.template in templateRegistry`
    // without alias resolution, so docs authored with the legacy long ids
    // (`titleBlock`, `quoteBlock`, `mapBlock`, `listBlock`) rendered as
    // empty SVG cards in the linear/document view — `hasTemplate()` accepts
    // the alias, so `isAnnotatedBlock` returns true and the card wrapper
    // renders, but the registry lookup below would miss the alias and the
    // layer array came back empty.
    for (const alias of ['titleBlock', 'quoteBlock', 'listBlock']) {
      const block = makeTemplateBlock({
        template: alias as TemplateBlock['template'],
        title: 'Aliased',
        items: ['a', 'b', 'c'],
        quote: 'q',
      } as Partial<TemplateBlock>);
      expect(materializeBlockLayers(block, defaultContext).source, alias).toBe('template');
    }
  });

  describe('persistent layers injection', () => {
    const bottomLayer: Layer = {
      type: 'shape',
      id: 'bottom',
      content: { shape: 'rect', fill: '#000' },
      position: { x: 0, y: 0, width: 100, height: 100 },
    } as ShapeLayer;

    const topLayer: Layer = {
      type: 'shape',
      id: 'top',
      content: { shape: 'rect', fill: '#fff' },
      position: { x: 0, y: 0, width: 100, height: 100 },
    } as ShapeLayer;

    const persistentConfig: PersistentLayerConfig = {
      bottomLayers: [bottomLayer],
      topLayers: [topLayer],
    };

    it('injects persistent bottom and top layers around block layers', () => {
      const block = makeTemplateBlock({ template: 'title', title: 'With Persistent' });
      const layers = materializeLayers(block, {
        ...defaultContext,
        persistentLayers: persistentConfig,
      });

      expect(layers[0]).toEqual(bottomLayer);
      expect(layers[layers.length - 1]).toEqual(topLayer);
      // Middle layers (from template) should exist
      expect(layers.length).toBeGreaterThan(2);
    });

    it('respects useBottomLayer: false opt-out', () => {
      const block = makeTemplateBlock({
        template: 'title',
        title: 'No Bottom',
        useBottomLayer: false,
      });
      const layers = materializeLayers(block, {
        ...defaultContext,
        persistentLayers: persistentConfig,
      });

      expect(layers[0]).not.toEqual(bottomLayer);
      expect(layers[layers.length - 1]).toEqual(topLayer);
    });

    it('respects useTopLayer: false opt-out', () => {
      const block = makeTemplateBlock({
        template: 'title',
        title: 'No Top',
        useTopLayer: false,
      });
      const layers = materializeLayers(block, {
        ...defaultContext,
        persistentLayers: persistentConfig,
      });

      expect(layers[0]).toEqual(bottomLayer);
      expect(layers[layers.length - 1]).not.toEqual(topLayer);
    });

    it('skips injection when no persistent layers are configured', () => {
      const block = makeTemplateBlock({ template: 'title', title: 'No Persistent' });
      const withoutPersistent = materializeLayers(block, defaultContext);
      const withEmptyPersistent = materializeLayers(block, {
        ...defaultContext,
        persistentLayers: { bottomLayers: [], topLayers: [] },
      });

      expect(withoutPersistent).toEqual(withEmptyPersistent);
    });
  });
});
