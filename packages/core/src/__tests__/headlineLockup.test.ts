import { describe, expect, it } from 'vitest';
import type { DocBlock } from '../schemas/BlockTemplates.js';
import type { Layer, TextLayer } from '../schemas/Doc.js';
import { buildPreviewDoc } from '../doc/buildPreviewDoc.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import { materializeBlockLayers } from '../doc/templates/index.js';
import { parseMarkdown } from '../markdown/index.js';
import { VIEWPORT_PRESETS, type ViewportConfig } from '../schemas/Viewport.js';

const HEADING = 'The same place';
const BODIES: Record<string, string> = {
  content: 'Only a paragraph of prose.',
  cards: '- Speed: it loads fast\n- Trust: nothing is hidden',
  list: '- One\n- Two\n- Three',
  compare: '**Pros**\n\n- One\n- Two\n\n**Cons**\n\n- Three\n- Four',
  dataTable: '| Plan | Cost |\n|---|---|\n| Free | None |\n| Team | Some |',
  columnChart: '| Q | Sold |\n|---|---|\n| Q1 | 4 |\n| Q2 | 9 |',
  donutChart: '| Q | Sold |\n|---|---|\n| Q1 | 4 |\n| Q2 | 9 |',
  diagram: '```diagram\n┌───┐     ┌───┐\n│ A │ ──> │ B │\n└───┘     └───┘\n```',
  tree: '```tree\nsrc/\n├── a.ts\n└── b.ts\n```',
  timeline: '```timeline\nPlan: ● One ─────● Two ─────►\n```',
  twoColumn: '- Then: by hand\n- Now: by itself',
};

const layersOf = (markdown: string, viewport: ViewportConfig = VIEWPORT_PRESETS.landscape) => {
  const { blocks } = buildPreviewDoc(markdownToDoc(parseMarkdown(markdown)));
  return materializeBlockLayers(blocks[blocks.length - 1] as unknown as DocBlock, { viewport })
    .layers;
};
/** The top-left corner of a layer in slide pixels, however its position is written. */
function corner({ position }: Layer, viewport: ViewportConfig): [number, number] {
  const px = (value: string | number | undefined, size: number) =>
    typeof value === 'string' ? (parseFloat(value) / 100) * size : (value ?? 0);
  const [w, h] = [px(position.width, viewport.width), px(position.height, viewport.height)];
  const centred = position.anchor === 'center';
  return [
    Math.round(px(position.x, viewport.width) - (centred ? w / 2 : 0)),
    Math.round(px(position.y, viewport.height) - (centred ? h / 2 : 0)),
  ];
}

describe('the headline lockup', () => {
  // A deck that moves from a chart to a list to prose must not make its
  // headline jump: every template sets it in one place.
  it.each(['landscape', 'portrait'] as const)('stands in one place on a %s slide', (preset) => {
    const viewport = VIEWPORT_PRESETS[preset];
    const places = Object.entries(BODIES).map(([template, body]) => {
      const layers = layersOf(`## ${HEADING} {[${template}]}\n\n${body}`, viewport);
      const title = layers.find(
        (layer): layer is TextLayer => layer.type === 'text' && layer.content.text === HEADING,
      );
      const rule = layers.find((layer) => layer.id === 'accent-rule');
      expect(title, template).toBeDefined();
      expect(rule, template).toBeDefined();
      return [template, corner(title!, viewport), corner(rule!, viewport)[0]] as const;
    });
    const [, [x, y], ruleX] = places[0]!;
    for (const [template, [left, top], rule] of places) {
      expect(Math.abs(left - x), `${template} left`).toBeLessThanOrEqual(1);
      expect(Math.abs(top - y), `${template} top`).toBeLessThanOrEqual(1);
      expect(Math.abs(rule - ruleX), `${template} rule`).toBeLessThanOrEqual(1);
    }
  });
});

describe('what stands between two columns', () => {
  const markOf = (tag: string) => {
    const layer = layersOf(`## Sides {[twoColumn ${tag}]}`).find(({ id }) => id === 'connector');
    return layer?.type === 'text' ? layer.content.text : undefined;
  };
  it('is an arrow only when one side becomes the other, or when asked for', () => {
    expect(markOf('left=Before right=After')).toBe('→');
    expect(markOf('left=Monthly right=Yearly')).toBeUndefined();
    expect(markOf('left=Monthly right=Yearly mark=vs')).toBe('vs');
    expect(markOf('left=Before right=After mark=none')).toBeUndefined();
  });
});
