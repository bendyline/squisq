import { describe, it, expect } from 'vitest';
import type { MaterializeBlockLayersOptions } from '../doc/materializeBlockLayers.js';
import { materializeLayers } from './materializeTestUtils.js';
import { DEFAULT_THEME } from '../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';
import { createTemplateContext, type TemplateBlock } from '../schemas/BlockTemplates.js';
import { themedFontSize } from '../doc/utils/themeUtils.js';
import type { TableLayer } from '../schemas/Doc.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDataTableBlock(overrides: Record<string, unknown> = {}): TemplateBlock {
  return {
    template: 'dataTable',
    id: 'dt-1',
    duration: 5,
    audioSegment: 0,
    headers: ['Name', 'Value'],
    rows: [
      ['Alpha', '100'],
      ['Beta', '200'],
    ],
    ...overrides,
  } as TemplateBlock;
}

const defaultContext: MaterializeBlockLayersOptions = {
  theme: DEFAULT_THEME,
  viewport: VIEWPORT_PRESETS.landscape,
  blockIndex: 0,
  totalBlocks: 5,
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('dataTable template', () => {
  it('produces layers including a table layer', () => {
    const layers = materializeLayers(makeDataTableBlock(), defaultContext);
    expect(layers.length).toBeGreaterThan(0);

    const tableLayer = layers.find((l) => l.type === 'table');
    expect(tableLayer).toBeDefined();
  });

  it('table layer contains the correct headers', () => {
    const layers = materializeLayers(makeDataTableBlock(), defaultContext);
    const tableLayer = layers.find((l) => l.type === 'table') as TableLayer;

    expect(tableLayer.content.headers).toEqual(['Name', 'Value']);
  });

  it('table layer contains the correct rows', () => {
    const layers = materializeLayers(makeDataTableBlock(), defaultContext);
    const tableLayer = layers.find((l) => l.type === 'table') as TableLayer;

    expect(tableLayer.content.rows).toEqual([
      ['Alpha', '100'],
      ['Beta', '200'],
    ]);
  });

  it('includes a title text layer when title is provided', () => {
    const layers = materializeLayers(makeDataTableBlock({ title: 'My Table' }), defaultContext);
    const textLayers = layers.filter((l) => l.type === 'text');

    expect(textLayers.length).toBeGreaterThanOrEqual(1);
    const titleLayer = textLayers.find((l) => l.type === 'text' && l.content.text === 'My Table');
    expect(titleLayer).toBeDefined();
  });

  it('omits title layer when no title is given', () => {
    const layers = materializeLayers(makeDataTableBlock({ title: undefined }), defaultContext);
    const textLayers = layers.filter((l) => l.type === 'text');

    // Should have no text layers (only bg + table)
    expect(textLayers.length).toBe(0);
  });

  it('includes a background layer', () => {
    const layers = materializeLayers(makeDataTableBlock(), defaultContext);
    // Background is the first layer (shape with gradient fill)
    expect(['shape', 'image']).toContain(layers[0].type);
  });

  it('passes column alignment to the table layer', () => {
    const layers = materializeLayers(
      makeDataTableBlock({ align: ['left', 'right'] }),
      defaultContext,
    );
    const tableLayer = layers.find((l) => l.type === 'table') as TableLayer;

    expect(tableLayer.content.align).toEqual(['left', 'right']);
  });

  it('applies theme colors to table styling', () => {
    const layers = materializeLayers(makeDataTableBlock(), defaultContext);
    const tableLayer = layers.find((l) => l.type === 'table') as TableLayer;
    const style = tableLayer.content.style;

    // Style fields should be populated strings/numbers
    expect(style.headerBackground).toBeTruthy();
    expect(style.headerColor).toBeTruthy();
    expect(style.cellColor).toBeTruthy();
    expect(style.borderColor).toBeTruthy();
    expect(typeof style.fontSize).toBe('number');
    expect(style.fontSize).toBeGreaterThan(0);
  });

  it('adjusts table position when title is present vs absent', () => {
    const withTitle = materializeLayers(makeDataTableBlock({ title: 'Title' }), defaultContext);
    const withoutTitle = materializeLayers(
      makeDataTableBlock({ title: undefined }),
      defaultContext,
    );

    const tableWithTitle = withTitle.find((l) => l.type === 'table') as TableLayer;
    const tableWithoutTitle = withoutTitle.find((l) => l.type === 'table') as TableLayer;

    // Table should be positioned lower when a title is present
    expect(tableWithTitle.position.y).not.toBe(tableWithoutTitle.position.y);
  });

  it('works with portrait viewport', () => {
    const portraitContext: MaterializeBlockLayersOptions = {
      ...defaultContext,
      viewport: VIEWPORT_PRESETS.portrait,
    };
    const layers = materializeLayers(makeDataTableBlock(), portraitContext);
    expect(layers.length).toBeGreaterThan(0);
    const tableLayer = layers.find((l) => l.type === 'table');
    expect(tableLayer).toBeDefined();
  });

  it('handles empty rows gracefully', () => {
    const layers = materializeLayers(
      makeDataTableBlock({ headers: ['A', 'B'], rows: [] }),
      defaultContext,
    );
    const tableLayer = layers.find((l) => l.type === 'table') as TableLayer;
    expect(tableLayer.content.rows).toEqual([]);
  });

  it('keeps a partially resolved data-reference preview renderable', () => {
    const layers = materializeLayers(
      makeDataTableBlock({ headers: undefined, rows: undefined }),
      defaultContext,
    );
    const tableLayer = layers.find((l) => l.type === 'table') as TableLayer;

    expect(tableLayer.content.headers).toEqual([]);
    expect(tableLayer.content.rows).toEqual([]);
  });

  it('sizes large tables for ten visible body rows while retaining the scroll data', () => {
    const rows = Array.from({ length: 25 }, (_, index) => [`Row ${index + 1}`, `${index + 1}`]);
    const tenRows = materializeLayers(
      makeDataTableBlock({ rows: rows.slice(0, 10) }),
      defaultContext,
    );
    const largeTable = materializeLayers(makeDataTableBlock({ rows }), defaultContext);
    const tenRowLayer = tenRows.find((l) => l.type === 'table') as TableLayer;
    const largeTableLayer = largeTable.find((l) => l.type === 'table') as TableLayer;

    expect(largeTableLayer.content.rows).toHaveLength(25);
    expect(largeTableLayer.content.maxVisibleRows).toBe(10);
    expect(largeTableLayer.position.height).toBe(tenRowLayer.position.height);
  });

  it('sizes the table band to hold its rows and their rules without scrolling', () => {
    const rows = Array.from({ length: 6 }, (_, index) => [`Row ${index + 1}`, `${index + 1}`]);
    const layers = materializeLayers(makeDataTableBlock({ rows }), defaultContext);
    const table = layers.find((l) => l.type === 'table') as TableLayer;
    const viewportHeight = VIEWPORT_PRESETS.landscape.height;
    const bandHeight = (parseFloat(String(table.position.height)) / 100) * viewportHeight;

    // TableLayer: 2.4em per row, a 2px header rule, 1px between the six body
    // rows, and a 1px frame top and bottom.
    const rendered = 7 * table.content.style.fontSize * 2.4 + 2 + 5 + 2;
    expect(bandHeight).toBeGreaterThanOrEqual(rendered);
  });
});

describe('dataTable width', () => {
  const wide = makeDataTableBlock({
    title: 'Theme Sweep Results',
    headers: ['Area', 'Signal', 'Status', 'Owner'],
    rows: [
      ['Contrast', 'Text vs. surface across every theme', 'Review pending', 'Design'],
      ['Spacing', 'Card and gutter rhythm on phones', 'Review pending', 'Layout'],
      ['Media', 'Crop and captions for portrait frames', 'Approved', 'Media'],
    ],
  });
  const portrait: MaterializeBlockLayersOptions = {
    ...defaultContext,
    viewport: VIEWPORT_PRESETS.portrait,
  };
  const table = (block: TemplateBlock, context: MaterializeBlockLayersOptions) =>
    materializeLayers(block, context).find((l) => l.type === 'table') as TableLayer;

  // A table wider than its box ran off the slide's right edge in a sideways
  // scroller, which a still slide, a video, or a portrait phone never shows.
  it('wraps a table too wide for its box and keeps its type readable', () => {
    const fitted = table(wide, portrait);
    expect(fitted.content.wrap).toBe(true);
    const { width: W } = VIEWPORT_PRESETS.portrait;
    expect(fitted.position.width).toBe(W - Math.round(W * 0.08) * 2);
    // The template's base size: a short table grows past it, a wrapped one never does.
    const base = themedFontSize(
      28,
      createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.portrait),
      false,
    );
    expect(fitted.content.style.fontSize).toBeLessThanOrEqual(base);
    expect(fitted.content.style.fontSize).toBeGreaterThanOrEqual(Math.round(base * 0.6));
  });

  it('keeps a table that fits as written on one line per cell', () => {
    const fits = table(makeDataTableBlock(), defaultContext);
    expect(fits.content.wrap).toBeUndefined();
    const { width: W } = VIEWPORT_PRESETS.landscape;
    expect(Number(fits.position.width)).toBeLessThanOrEqual(W - Math.round(W * 0.07) * 2);
  });
});

describe('dataTable growth', () => {
  // A three-row table set at its 28px base stayed a thin band mid-frame; the
  // slideshow cannot grow it (tables are geometry-bound), so the template does.
  it('grows a short, narrow table, never past its title', () => {
    const layers = materializeLayers(makeDataTableBlock(), defaultContext);
    const tableLayer = layers.find((l) => l.type === 'table') as TableLayer;
    const titleLayer = layers.find((l) => l.id === 'title');
    const context = createTemplateContext(DEFAULT_THEME, 0, 1, VIEWPORT_PRESETS.landscape);
    expect(tableLayer.content.style.fontSize).toBeGreaterThan(themedFontSize(28, context, false));
    if (titleLayer?.type === 'text') {
      expect(tableLayer.content.style.fontSize).toBeLessThanOrEqual(
        titleLayer.content.style.fontSize * 0.8,
      );
    }
    expect(tableLayer.content.wrap).toBeUndefined();
  });
});
