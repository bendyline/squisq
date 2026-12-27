import type { ImageEditDoc } from '@bendyline/squisq/schemas';

/** The layers a picture opens with: only the picture itself. */
export function seeded(): ImageEditDoc {
  return {
    version: 1,
    canvas: { width: 300, height: 400, background: 'transparent' },
    layers: [
      {
        id: 'base',
        type: 'image',
        name: 'Background',
        position: { x: 0, y: 0, width: 300, height: 400 },
        content: { src: 'assets/source.png', alt: '', fit: 'fill' },
      },
    ],
    meta: { sourcePath: 'assets/source.png' },
  };
}

/** `seeded()` with a text layer added. */
export function withText(): ImageEditDoc {
  const doc = seeded();
  doc.layers.push({
    id: 'layer-1',
    type: 'text',
    name: 'Text',
    position: { x: 10, y: 20, width: 240, height: 48 },
    content: { text: 'Look here', style: { fontSize: 32, color: '#111111' } },
  });
  return doc;
}
