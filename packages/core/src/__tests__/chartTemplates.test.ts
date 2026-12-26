/**
 * Chart templates end-to-end: markdown table → typed inputs → layers,
 * column-role params, stacked bars, pie geometry, content fallback, and
 * the showTable companion layer.
 */

import { describe, it, expect } from 'vitest';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import { parseMarkdown } from '../markdown/parse.js';
import { materializeLayers } from './materializeTestUtils.js';
import { materializeBlockLayers } from '../doc/materializeBlockLayers.js';
import { CHART_CHAR_WIDTH_EM } from '../doc/templates/chart/layout.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';
import { THEMES } from '../schemas/themeLibrary.js';
import type { DocBlock } from '../schemas/BlockTemplates.js';
import type { Layer, ShapeLayer, TextLayer, PathLayer, TableLayer } from '../schemas/Doc.js';

const TABLE_MD = `| Region | Q1 | Q2 |
| --- | ---: | ---: |
| West | 1,200 | 1,400 |
| East | $900 | 1,100 |
| South | 800 | — |
`;

function firstBlock(md: string) {
  return markdownToDoc(parseMarkdown(md), { generateCoverBlock: false }).blocks[0];
}

function chartBlock(template: string, params = '', md = TABLE_MD) {
  return firstBlock(`## Revenue by region {[${template}${params ? ` ${params}` : ''}]}\n\n${md}`);
}

function shapes(layers: Layer[], prefix: string): ShapeLayer[] {
  return layers.filter((l): l is ShapeLayer => l.type === 'shape' && l.id.startsWith(prefix));
}

function texts(layers: Layer[]): string[] {
  return layers.filter((l): l is TextLayer => l.type === 'text').map((l) => l.content.text);
}

describe('chart templates from markdown tables', () => {
  it('columnChart renders one mark per series×row with heights proportional to values', () => {
    const layers = materializeLayers(chartBlock('columnChart'));
    const marks = shapes(layers, 'mark-');
    // 2 numeric columns × 3 rows, minus the null cell (South Q2).
    expect(marks).toHaveLength(5);

    const height = (id: string) => {
      const mark = marks.find((m) => m.id === id)!;
      return Number(mark.position.height);
    };
    // Q1: West 1200 vs East 900 vs South 800 — heights ordered accordingly.
    expect(height('mark-0-0')).toBeGreaterThan(height('mark-0-1'));
    expect(height('mark-0-1')).toBeGreaterThan(height('mark-0-2'));
    // Proportionality against a zero-based axis: heights scale ~linearly.
    expect(height('mark-0-0') / height('mark-0-2')).toBeCloseTo(1200 / 800, 1);

    // Category labels + numeric tick labels render.
    const textContents = texts(layers);
    expect(textContents).toContain('West');
    expect(textContents).toContain('Revenue by region');
  });

  it('barChart lays bars horizontally with widths proportional to values', () => {
    const layers = materializeLayers(chartBlock('barChart', 'valueColumns="Q1"'));
    const marks = shapes(layers, 'mark-');
    expect(marks).toHaveLength(3);
    const width = (id: string) => Number(marks.find((m) => m.id === id)!.position.width);
    expect(width('mark-0-0') / width('mark-0-2')).toBeCloseTo(1200 / 800, 1);
    // No negative or zero-collapsed geometry.
    for (const mark of marks) {
      expect(Number(mark.position.width)).toBeGreaterThan(0);
      expect(Number(mark.position.height)).toBeGreaterThan(0);
    }
  });

  it('bar value labels clear the bar ends and stay inside the viewport', () => {
    const layers = materializeLayers(
      chartBlock('barChart', 'showValues=true unit="km" valueColumns="Q1"'),
    );
    const marks = shapes(layers, 'mark-');
    const labels = layers.filter(
      (l): l is TextLayer => l.type === 'text' && l.id.startsWith('val-'),
    );
    expect(labels).toHaveLength(marks.length);
    for (const label of labels) {
      const mark = marks.find((m) => m.id === label.id.replace('val-', 'mark-'))!;
      const barEnd = Number(mark.position.x) + Number(mark.position.width);
      const fontSize = label.content.style.fontSize;
      const halfWidth = (label.content.text.length * fontSize * 0.58) / 2;
      const labelLeft = Number(label.position.x) - halfWidth; // anchor: center
      // The label's near edge starts past the bar end (no overlap)...
      expect(labelLeft).toBeGreaterThan(barEnd);
      // ...and its far edge stays inside the viewport.
      expect(Number(label.position.x) + halfWidth).toBeLessThanOrEqual(1920);
    }
  });

  it.each(['landscape', 'portrait'] as const)(
    'keeps the value of a negative bar or column off the category names in %s',
    (orientation) => {
      const md = '| Region | Change |\n| --- | ---: |\n| Americas | -100 |\n| Europe | 50 |\n';
      for (const template of ['barChart', 'columnChart']) {
        const layers = materializeLayers(chartBlock(template, 'showValues=true', md), {
          viewport: VIEWPORT_PRESETS[orientation],
        });
        const box = (id: string) => {
          const layer = layers.find((l): l is TextLayer => l.id === id && l.type === 'text')!;
          const { fontSize } = layer.content.style;
          const [w, h] = [layer.content.text.length * fontSize * CHART_CHAR_WIDTH_EM, fontSize];
          return { x: Number(layer.position.x), y: Number(layer.position.y), w, h };
        };
        const [value, name] = [box('val-0-0'), box('cat-0')];
        const apart =
          Math.abs(value.x - name.x) >= (value.w + name.w) / 2 ||
          Math.abs(value.y - name.y) >= (value.h + name.h) / 2;
        expect(apart, `${template} ${JSON.stringify([value, name])}`).toBe(true);
      }
    },
  );

  it('prints the values of a bar chart whose stacked= has one series to stack', () => {
    const layers = materializeLayers(
      chartBlock('barChart', 'stacked=true showValues=true valueColumns="Q1"'),
    );
    expect(layers.filter((l) => l.id.startsWith('val-'))).toHaveLength(3);
  });

  it('labels every tick with its own value', () => {
    const ticksOf = (template: string, values: number[]) => {
      const rows = values.map((value, i) => `| R${i} | ${value} |`).join('\n');
      const layers = materializeLayers(
        chartBlock(template, '', `| Row | Value |\n| --- | ---: |\n${rows}\n`),
      );
      return texts(layers.filter((l) => l.id.startsWith('tick-')));
    };
    expect(ticksOf('lineChart', [10_000, 11_200, 12_000])).toEqual([
      '10K',
      '10.5K',
      '11K',
      '11.5K',
      '12K',
    ]);
    expect(ticksOf('columnChart', [0.001, 0.002, 0.004])).toEqual([
      '0',
      '0.001',
      '0.002',
      '0.003',
      '0.004',
    ]);
  });

  it('stacked columns partition each category into cumulative segments', () => {
    const layers = materializeLayers(chartBlock('columnChart', 'stacked=true'));
    const marks = shapes(layers, 'mark-');
    // West: Q1 1200 + Q2 1400 stack; the series-1 segment sits on top of series-0.
    const s0 = marks.find((m) => m.id === 'mark-0-0')!;
    const s1 = marks.find((m) => m.id === 'mark-1-0')!;
    expect(Number(s0.position.x)).toBeCloseTo(Number(s1.position.x), 5);
    const s0Top = Number(s0.position.y);
    const s1Bottom = Number(s1.position.y) + Number(s1.position.height);
    expect(s1Bottom).toBeCloseTo(s0Top, 0);
  });

  it('pieChart slice sweeps are value-proportional and sum to a full circle', () => {
    const layers = materializeLayers(chartBlock('pieChart', 'valueColumns="Q1"'));
    const slices = layers.filter(
      (l): l is PathLayer => l.type === 'path' && l.id.startsWith('mark-'),
    );
    expect(slices).toHaveLength(3);
    // Clockwise degrees from the top where each wedge starts and ends.
    const angles = slices.map(({ content }) => {
      const [cx, cy, x1, y1, , , , , , x2, y2] = content.d.match(/-?[\d.]+/g)!.map(Number);
      const from = (x: number, y: number) =>
        (Math.atan2(x - cx, cy - y) * (180 / Math.PI) + 360) % 360;
      return [from(x1, y1), from(x2, y2)];
    });
    const east = (1200 / 2900) * 360;
    const south = (2100 / 2900) * 360;
    [0, east, east, south, south, 0].forEach((expected, i) => {
      expect(angles.flat()[i]).toBeCloseTo(expected, 1);
    });
    // Distinct slice colors from the theme rotation.
    const fills = new Set(slices.map((s) => s.content.fill));
    expect(fills.size).toBe(3);
  });

  it('donutChart slices are ring sectors (no path through the center)', () => {
    const layers = materializeLayers(chartBlock('donutChart', 'valueColumns="Q1"'));
    const slices = layers.filter(
      (l): l is PathLayer => l.type === 'path' && l.id.startsWith('mark-'),
    );
    expect(slices.length).toBeGreaterThan(0);
    // Donut sector paths contain two arcs (outer + inner), pie wedges only one.
    for (const slice of slices) {
      expect(slice.content.d.split('A ').length - 1).toBe(2);
    }
  });

  it('lineChart draws one line per series and gaps null cells', () => {
    const layers = materializeLayers(chartBlock('lineChart'));
    const lines = layers.filter(
      (l): l is PathLayer => l.type === 'path' && l.id.startsWith('line-'),
    );
    // Q1 has 3 points → one segment; Q2 has a trailing null → 2-point segment.
    expect(lines.length).toBe(2);
    const points = shapes(layers, 'pt-');
    expect(points).toHaveLength(5); // 6 cells minus the null gap
  });

  it('areaChart fills under each line', () => {
    const layers = materializeLayers(chartBlock('areaChart', 'valueColumns="Q1"'));
    const areas = layers.filter(
      (l): l is PathLayer => l.type === 'path' && l.id.startsWith('area-'),
    );
    expect(areas).toHaveLength(1);
    expect(areas[0].content.fillOpacity).toBeLessThan(1);
    expect(areas[0].content.d.endsWith('Z')).toBe(true);
  });

  it('scatterChart uses a numeric label column as the x axis', () => {
    const md = `| Hours | Score |
| ---: | ---: |
| 1 | 40 |
| 2 | 55 |
| 4 | 70 |
| 8 | 90 |
`;
    const layers = materializeLayers(chartBlock('scatterChart', '', md));
    const marks = shapes(layers, 'mark-');
    expect(marks).toHaveLength(4);
    const xs = marks.map((m) => Number(m.position.x));
    // Numeric x spacing: 1→2 gap is smaller than 4→8 gap.
    expect(xs[1] - xs[0]).toBeLessThan(xs[3] - xs[2]);
  });

  it('respects labelColumn and valueColumns roles by header name', () => {
    const layers = materializeLayers(
      chartBlock('columnChart', 'labelColumn="Region" valueColumns="Q2"'),
    );
    const marks = shapes(layers, 'mark-');
    expect(marks).toHaveLength(2); // Q2 has a null cell for South
  });

  it('renders a legend for multi-series charts and honors showLegend=false', () => {
    const withLegend = materializeLayers(chartBlock('columnChart'));
    expect(texts(withLegend)).toContain('Q1');
    expect(withLegend.some((l) => l.id.startsWith('legend-swatch-'))).toBe(true);

    const without = materializeLayers(chartBlock('columnChart', 'showLegend=false'));
    expect(without.some((l) => l.id.startsWith('legend-swatch-'))).toBe(false);
  });

  it('showTable appends the source table beneath the chart', () => {
    const layers = materializeLayers(chartBlock('columnChart', 'showTable=true'));
    const table = layers.find((l): l is TableLayer => l.type === 'table');
    expect(table).toBeDefined();
    expect(table!.content.headers).toEqual(['Region', 'Q1', 'Q2']);
    expect(table!.content.rows).toHaveLength(3);
    // Four rows of 2.4em, the header's 2px rule, two row rules and the 1px frame.
    const { fontSize } = table!.content.style;
    expect(Number(table!.position.height)).toBeGreaterThanOrEqual(4 * fontSize * 2.4 + 2 + 2 + 2);
    // The table band sits below every chart mark.
    const tableTop = Number(table!.position.y);
    for (const mark of shapes(layers, 'mark-')) {
      expect(Number(mark.position.y) + Number(mark.position.height)).toBeLessThanOrEqual(
        tableTop + 1,
      );
    }
  });

  it('showValues prints each value exactly on its mark', () => {
    const layers = materializeLayers(
      chartBlock('columnChart', 'showValues=true valueColumns="Q1"'),
    );
    const textContents = texts(layers);
    // A value label is the datum (ticks may still read "1K").
    expect(textContents).toContain('1,200');
    expect(textContents).not.toContain('1.2K');
  });

  it('stays in bounds in portrait viewports', () => {
    const layers = materializeLayers(chartBlock('columnChart', 'showTable=true'), {
      viewport: VIEWPORT_PRESETS.portrait,
    });
    const vp = VIEWPORT_PRESETS.portrait;
    for (const layer of layers) {
      if (typeof layer.position.x !== 'number') continue;
      const w = typeof layer.position.width === 'number' ? layer.position.width : 0;
      const h = typeof layer.position.height === 'number' ? layer.position.height : 0;
      // anchor: 'center' positions give the box center, not the top-left.
      const centered = layer.position.anchor === 'center';
      const left = centered ? Number(layer.position.x) - w / 2 : Number(layer.position.x);
      const top = centered ? Number(layer.position.y) - h / 2 : Number(layer.position.y);
      expect(left).toBeGreaterThanOrEqual(-1);
      expect(left + w).toBeLessThanOrEqual(vp.width + 1);
      expect(top + h).toBeLessThanOrEqual(vp.height + 1);
    }
  });

  it('handles a 20-row table by thinning category labels', () => {
    const rows = Array.from({ length: 20 }, (_, i) => `| Category ${i + 1} | ${(i + 1) * 10} |`);
    const md = `| Name | Value |\n| --- | ---: |\n${rows.join('\n')}\n`;
    const layers = materializeLayers(chartBlock('columnChart', '', md));
    expect(shapes(layers, 'mark-')).toHaveLength(20);
    const categoryLabels = layers.filter((l) => l.id.startsWith('cat-'));
    expect(categoryLabels.length).toBeLessThan(20);
  });
});

describe('chart template fallback', () => {
  it('renders prose-only blocks as content instead of an empty chart', () => {
    const block = firstBlock('## Notes {[barChart]}\n\nJust a paragraph of prose.\n');
    const layers = materializeLayers(block);
    expect(layers.length).toBeGreaterThan(0);
    expect(layers.some((l) => l.id.startsWith('mark-'))).toBe(false);
    const textContents = texts(layers);
    expect(textContents.some((t) => t.includes('Just a paragraph of prose.'))).toBe(true);
  });

  it('falls back when the table has no numeric columns', () => {
    const md = `| Name | Status |
| --- | --- |
| Alpha | Ready |
| Beta | Blocked |
`;
    const layers = materializeLayers(chartBlock('pieChart', '', md));
    expect(layers.some((l) => l.id.startsWith('mark-'))).toBe(false);
    expect(texts(layers).some((t) => t.includes('Alpha'))).toBe(true);
  });

  it('falls back for pie charts whose values are all non-positive', () => {
    const md = `| Name | Delta |
| --- | ---: |
| A | -5 |
| B | 0 |
`;
    const layers = materializeLayers(chartBlock('pieChart', '', md));
    expect(layers.some((l) => l.type === 'path')).toBe(false);
    expect(texts(layers).some((t) => t.includes('-5'))).toBe(true);
  });
});

describe('chart data via structured data fences', () => {
  it('reads headers/rows from a json data fence when the body has no table', () => {
    const md = [
      '## Fence fed {[columnChart]}',
      '',
      '```json data',
      '{"headers": ["Label", "Value"], "rows": [["A", "10"], ["B", "30"]]}',
      '```',
      '',
    ].join('\n');
    const block = firstBlock(md);
    expect(block.templateData?.headers).toEqual(['Label', 'Value']);
    const layers = materializeLayers(block);
    expect(shapes(layers, 'mark-')).toHaveLength(2);
  });

  it('plots number cells from a json data fence', () => {
    const md = [
      '## Fence numbers {[columnChart]}',
      '',
      '```json data',
      '{"headers": ["Label", "Value"], "rows": [["A", 10], ["B", 30]]}',
      '```',
      '',
    ].join('\n');
    expect(shapes(materializeLayers(firstBlock(md)), 'mark-')).toHaveLength(2);
  });

  it('plots number cells on a typed template block instead of failing', () => {
    const block = {
      id: 'species',
      template: 'barChart',
      duration: 6,
      audioSegment: 0,
      title: 'Species',
      headers: ['Group', 'Species'],
      rows: [
        ['Birds', 216],
        ['Mammals', 36],
        ['Fish', 168],
      ],
      showValues: true,
      showTable: true,
    } as unknown as DocBlock;
    const result = materializeBlockLayers(block, { persistentLayers: false });
    expect(result.diagnostic).toBeUndefined();
    expect(result.source).toBe('template');
    const marks = shapes(result.layers, 'mark-');
    expect(marks).toHaveLength(3);
    const width = (id: string) => Number(marks.find((m) => m.id === id)!.position.width);
    expect(width('mark-0-0') / width('mark-0-1')).toBeCloseTo(216 / 36, 1);
    expect(texts(result.layers)).toContain('216');
    const table = result.layers.find((l): l is TableLayer => l.type === 'table');
    expect(table!.content.rows).toEqual([
      ['Birds', '216'],
      ['Mammals', '36'],
      ['Fish', '168'],
    ]);
  });

  it('keeps author-supplied fence data over the body table', () => {
    const md = [
      '## Override {[columnChart]}',
      '',
      '```json data',
      '{"headers": ["X", "Y"], "rows": [["only", "42"]]}',
      '```',
      '',
      TABLE_MD,
    ].join('\n');
    const layers = materializeLayers(firstBlock(md));
    expect(shapes(layers, 'mark-')).toHaveLength(1);
  });
});

describe('chart series colors follow the theme', () => {
  const seriesFills = (themeId: string, params = '') =>
    shapes(
      materializeLayers(chartBlock('columnChart', params), { theme: THEMES[themeId] }),
      'mark-',
    )
      .filter((mark) => mark.id.endsWith('-0'))
      .map((mark) => String(mark.content.fill).toLowerCase());

  it('leads with the theme accents when no scheme is named', () => {
    // Series 0 and 1 of the first row: Bold red then orange, Magazine red then
    // blue, Cinematic gold — not every theme's leading blue and green schemes.
    expect(seriesFills('bold')).toEqual([THEMES.bold.colors.primary, THEMES.bold.colors.secondary]);
    expect(seriesFills('magazine')).toEqual([
      THEMES.magazine.colors.primary,
      THEMES.magazine.colors.secondary,
    ]);
    expect(seriesFills('cinematic')[0]).toBe(THEMES.cinematic.colors.primary);
  });

  it('keeps the default theme on its blue and green', () => {
    expect(seriesFills('standard')).toEqual([
      THEMES.standard.colorSchemes.blue.accent.toLowerCase(),
      THEMES.standard.colorSchemes.green.accent.toLowerCase(),
    ]);
  });

  it('skips a theme accent that does not stand off the background', () => {
    // Documentary's muted navy primary is ~2.3:1 on its navy ground.
    expect(seriesFills('documentary')[0]).not.toBe(THEMES.documentary.colors.primary);
  });

  it('starts from a named scheme as before', () => {
    expect(seriesFills('bold', 'colorScheme=green')[0]).toBe(
      THEMES.bold.colorSchemes.green.accent.toLowerCase(),
    );
  });
});
