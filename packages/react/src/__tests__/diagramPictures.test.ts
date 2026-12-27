import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderSquisqDiagramPicture, renderTreePicture } from '../export/diagramPictures';

const ASCII_DIAGRAM = [
  '```diagram',
  '+------------+',
  '|  Markdown  |',
  '+-----+------+',
  '      |',
  '      v',
  '+------------+',
  '|   Pages    |',
  '+------------+',
  '```',
].join('\n');

// jsdom has no layout, canvas or image decoding; stand in for the browser.
const BROWSER_STAND_INS: ReadonlyArray<[object, string, unknown]> = [
  [window.SVGElement.prototype, 'getBBox', () => ({ x: 0, y: 0, width: 400, height: 200 })],
  [HTMLImageElement.prototype, 'decode', () => Promise.resolve()],
  [
    HTMLCanvasElement.prototype,
    'getContext',
    () => ({
      fillStyle: '',
      fillRect: () => undefined,
      drawImage: () => undefined,
      // Eight pixels a character, sixteen for a wide one.
      measureText: (text: string) => ({
        width: [...text].reduce((sum, char) => sum + (char > '\u2fff' ? 16 : 8), 0),
      }),
    }),
  ],
  [
    HTMLCanvasElement.prototype,
    'toBlob',
    (callback: (blob: { arrayBuffer: () => Promise<ArrayBuffer> }) => void) =>
      callback({ arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer }),
  ],
];

describe('diagram pictures', () => {
  const originals = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(() => {
    for (const [target, name, value] of BROWSER_STAND_INS) {
      originals.set(name, Object.getOwnPropertyDescriptor(target, name));
      Object.defineProperty(target, name, { configurable: true, writable: true, value });
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const [target, name] of BROWSER_STAND_INS) {
      const original = originals.get(name);
      if (original) Object.defineProperty(target, name, original);
      else delete (target as Record<string, unknown>)[name];
    }
  });

  it('draws the diagram even when animation frames fire before React would commit', async () => {
    // A busy host app can deliver frames back to back, ahead of React's
    // scheduler; the picture used to be taken from an empty host then.
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(performance.now());
      return 0;
    });

    const picture = await renderSquisqDiagramPicture(ASCII_DIAGRAM);

    expect(picture).not.toBeNull();
    expect(picture?.width).toBeGreaterThan(0);
    expect(Array.from(picture?.data ?? [])).toEqual([137, 80, 78, 71]);
    // The off-screen host never outlives the call.
    expect(document.body.querySelector('svg.block-svg')).toBeNull();
  });

  it.each([
    ['a line longer than the picture may be', `└── ${'x'.repeat(116)}`, 680, 992],
    ['wide characters', '└── 项目说明文档文件夹', 208, 208],
  ])('keeps all of a file tree with %s', async (_name, line, width, drawnWidth) => {
    let svg = '';
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(async function (
      this: HTMLImageElement,
    ) {
      svg = decodeURIComponent(this.src);
    });
    const picture = await renderTreePicture(`src/\n${line}`);
    // Two lines and the padding, scaled with the width.
    expect(svg).toContain(`viewBox="0 0 ${drawnWidth} 72"`);
    expect(picture?.width).toBe(width);
    expect(picture?.height).toBe(Math.round((72 * width) / drawnWidth));
  });
});
