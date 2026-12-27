import { describe, it, expect } from 'vitest';
import { buildSvgString } from '../imageEdit/export';
import { createEmptyImageEditDoc, addLayer } from '../imageEdit/state';
import { MemoryContentContainer } from '../storage/ContentContainer';
import type { PathLayer } from '../schemas/Doc';
import type { ImageEditLayer } from '../schemas/ImageEditDoc';

const container = new MemoryContentContainer();

describe('buildSvgString — path (drawing shape) layers', () => {
  it('renders a named shape (shapeKind) as a <path>, deriving d from the box', async () => {
    let doc = createEmptyImageEditDoc(200, 200);
    const diamond: ImageEditLayer = {
      id: 'p1',
      type: 'path',
      position: { x: 10, y: 20, width: 100, height: 80 },
      content: {
        d: 'M 0 0',
        shapeKind: 'diamond',
        fill: '#3399ff',
        stroke: '#1a4d80',
        strokeWidth: 2,
      },
    };
    doc = addLayer(doc, diamond);

    const svg = await buildSvgString(doc, container);
    expect(svg).toContain('<path');
    expect(svg).toContain('fill="#3399ff"');
    expect(svg).toContain('stroke="#1a4d80"');
    // A diamond inscribed in [10,20,100,80] starts at the top-center (60,20).
    expect(svg).toContain('d="M 60 20');
    // The seed `d="M 0 0"` must NOT survive — geometry is re-derived.
    expect(svg).not.toContain('d="M 0 0"');
  });

  it('renders an arrow path with an end marker def', async () => {
    let doc = createEmptyImageEditDoc(200, 200);
    const arrow: ImageEditLayer = {
      id: 'a1',
      type: 'path',
      position: { x: 0, y: 0, width: 100, height: 100 },
      content: {
        d: 'M 0 0 L 100 100',
        stroke: '#000000',
        strokeWidth: 2,
        fill: 'none',
        endMarker: 'arrow',
      },
    };
    doc = addLayer(doc, arrow);

    const svg = await buildSvgString(doc, container);
    expect(svg).toContain('<marker id="marker-end-a1"');
    expect(svg).toContain('marker-end="url(#marker-end-a1)"');
    expect(svg).toContain('fill="none"');
  });

  it('still renders native rect/circle/line shape layers', async () => {
    let doc = createEmptyImageEditDoc(100, 100);
    doc = addLayer(doc, {
      id: 's1',
      type: 'shape',
      position: { x: 5, y: 5, width: 40, height: 30 },
      content: { shape: 'rect', fill: '#fff', borderRadius: 4 },
    });
    const svg = await buildSvgString(doc, container);
    expect(svg).toContain('<rect x="5" y="5" width="40" height="30"');
    expect(svg).toContain('rx="4"');
  });
});

describe('buildSvgString — the export matches the editor canvas', () => {
  const svgOf = (layer: ImageEditLayer) =>
    buildSvgString(addLayer(createEmptyImageEditDoc(100, 100), layer), container);
  const position = { x: 10, y: 10, width: 60, height: 40 };
  const path = (id: string, content: Partial<PathLayer['content']>): ImageEditLayer => ({
    id,
    type: 'path',
    position,
    content: { d: 'M 0 0 L 9 9', ...content },
  });

  it('draws no outline at stroke width 0', async () => {
    for (const shape of ['rect', 'circle', 'line'] as const) {
      const svg = await svgOf({
        id: 's',
        type: 'shape',
        position,
        content: { shape, fill: '#fff', stroke: '#1a4d80', strokeWidth: 0 },
      });
      expect(svg, shape).toContain('stroke-width="0"');
    }
  });

  it('keeps the height of a blank text line', async () => {
    const svg = await svgOf({
      id: 't',
      type: 'text',
      position,
      content: { text: 'A\n\nB', style: { fontSize: 10, lineHeight: 1, color: '#000' } },
    });
    expect(svg).toContain('<tspan x="10" dy="10">\u00a0</tspan><tspan x="10" dy="10">B</tspan>');
  });

  it('draws a path layer’s dashed border, fill opacity and gradient', async () => {
    const dashed = await svgOf(
      path('p', { borderStyle: 'dashed', fill: '#f00', fillOpacity: 0.2 }),
    );
    expect(dashed).toContain('stroke-dasharray="6 4"');
    expect(dashed).toContain('fill-opacity="0.2"');

    const gradient = await svgOf(
      path('g', { fill: '#f00', gradient: { from: '#111', to: '#222' } }),
    );
    expect(gradient).toMatch(
      /<linearGradient id="gradient-g" x1="0\.5" y1="0" x2="0\.5" y2="1"><stop offset="0%" stop-color="#111"\/><stop offset="100%" stop-color="#222"\/>/,
    );
    expect(gradient).toContain('fill="url(#gradient-g)"');
  });

  it('points markers at a safe id, whatever the layer is called', async () => {
    const svg = await svgOf(path('a "b" & (1)', { startMarker: 'arrow', endMarker: 'arrow' }));
    const ids = [...svg.matchAll(/<marker id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    for (const id of ids) {
      expect(id).toMatch(/^[\w-]+$/);
      expect(svg).toContain(`="url(#${id})"`);
    }
  });

  it('fills in unset fields as the canvas does', async () => {
    const image = await svgOf({
      id: 'i',
      type: 'image',
      position,
      content: { src: 'data:image/png;base64,AAAA', alt: '' },
    });
    expect(image).toContain('preserveAspectRatio="none"');

    const line = await svgOf({ id: 'l', type: 'shape', position, content: { shape: 'line' } });
    expect(line).toContain('stroke="#000" stroke-width="1"');
  });

  it('composites a layer with its blend mode', async () => {
    const layer = (blendMode?: GlobalCompositeOperation) => svgOf({ ...path('p', {}), blendMode });
    expect(await layer('multiply')).toContain('style="mix-blend-mode:multiply"');
    expect(await layer('lighter')).toContain('style="mix-blend-mode:plus-lighter"');
    expect(await layer('source-over')).not.toContain('style=');
    expect(await layer()).not.toContain('style=');
  });

  it('refuses an image address that an SVG picture cannot load', async () => {
    for (const src of ['https://example.com/a.png', 'blob:https://example.com/1']) {
      await expect(
        svgOf({ id: 'i', type: 'image', position, content: { src, alt: '' } }),
      ).rejects.toThrow(src);
    }
  });
});
