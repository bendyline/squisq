/**
 * Native managed-cover PNG smoke test.
 *
 * Exercises the public CLI API Qualla's Electron wallpaper export consumes.
 * The test only needs Playwright Chromium and self-skips when Chromium is not
 * installed, keeping the generic cover renderer independent of ffmpeg.
 */
import { before, describe, it } from 'mocha';
import { expect } from 'chai';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import type { Doc } from '@bendyline/squisq/schemas';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { renderDocCoverToPng } from '../api.js';
import { requireNativeTools } from './helpers.js';

describe('native managed-cover PNG e2e', function () {
  this.timeout(120_000);

  before(async function () {
    await requireNativeTools(this, 'chromium');
  });

  it('renders the cover at the requested dimensions', async () => {
    const doc: Doc = {
      articleId: 'cover-e2e',
      duration: 0,
      blocks: [],
      audio: { segments: [] },
      startBlock: {
        title: 'A Managed Cover',
        subtitle: 'Rendered through the public API',
      },
    };

    const result = await renderDocCoverToPng(doc, new MemoryContentContainer(), {
      width: 320,
      height: 180,
    });

    expect(Array.from(result.bytes.slice(0, 8))).to.deep.equal([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const png = Buffer.from(result.bytes);
    expect(png.readUInt32BE(16)).to.equal(320);
    expect(png.readUInt32BE(20)).to.equal(180);
  });

  it('draws a document whose pictures are too large for one message to the browser', async () => {
    const pixel = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    // Decoders stop at the image's end, so the padding only adds size.
    const large = new Uint8Array(45 * 1024 * 1024);
    large.set(pixel);
    const container = new MemoryContentContainer();
    await container.writeFile('hero.png', large, 'image/png');
    await container.writeFile('map.png', large, 'image/png');
    const { bytes } = await renderDocCoverToPng(
      markdownToDoc(parseMarkdown('# Harbor\n\n![Hero](hero.png)\n\n![Map](map.png)\n')),
      container,
      { width: 320, height: 180 },
    );
    expect(Buffer.from(bytes).readUInt32BE(16)).to.equal(320);
  });

  it('draws the theme fonts from embedded font files', async () => {
    // A monospace face under warm-earth's font names looks nothing like PT Serif,
    // DM Sans or any fallback, so the cover only matches the plain render if
    // the embedded files were ignored.
    const mono = await readFile(
      createRequire(import.meta.url).resolve('dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf'),
    );
    const doc: Doc = {
      articleId: 'cover-fonts-e2e',
      themeId: 'warm-earth',
      duration: 0,
      blocks: [],
      audio: { segments: [] },
      startBlock: { title: 'Embedded Faces', subtitle: 'Drawn from the supplied files' },
    };
    const size = { width: 480, height: 270 };
    const plain = await renderDocCoverToPng(doc, new MemoryContentContainer(), size);
    const embedded = await renderDocCoverToPng(doc, new MemoryContentContainer(), {
      ...size,
      fonts: ['PT Serif', 'DM Sans'].map((family) => ({
        family,
        data: mono,
        format: 'truetype' as const,
        weight: '100 900',
      })),
    });
    const again = await renderDocCoverToPng(doc, new MemoryContentContainer(), size);
    expect(Buffer.from(again.bytes).equals(Buffer.from(plain.bytes))).to.equal(true);
    expect(Buffer.from(embedded.bytes).equals(Buffer.from(plain.bytes))).to.equal(false);
  });
});
