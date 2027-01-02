// @vitest-environment node
//
// Node, not jsdom: here `new URL('./fonts/…', import.meta.url)` stays a file:
// URL, the path the CLIs and other Node hosts take. (Under jsdom, Vite rewrites
// it to a dev-server URL that vitest.setup.ts answers.)

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadBundledFont, type BundledFont } from '../assets/fontFiles.js';
import { fontAwesomeFace, fontAwesomeFontData } from '../shared/fontAwesome.js';

const FILES: Record<BundledFont, string> = {
  'dejavu-sans': 'DejaVuSans.ttf',
  'dejavu-sans-bold': 'DejaVuSans-Bold.ttf',
  'dejavu-sans-mono': 'DejaVuSansMono.ttf',
  'noto-emoji': 'NotoEmoji-Regular.ttf',
  'noto-sans-sc': 'NotoSansSC-Regular.ttf',
  'noto-sans-kr': 'NotoSansKR-Regular.ttf',
  'fa-brands': 'fa-brands-400.otf',
  'fa-regular': 'fa-regular-400.otf',
  'fa-solid': 'fa-solid-900.otf',
  tinos: 'Tinos-Regular.ttf',
  'tinos-bold': 'Tinos-Bold.ttf',
  'tinos-italic': 'Tinos-Italic.ttf',
  'tinos-bold-italic': 'Tinos-BoldItalic.ttf',
};

/** The first four bytes of a TrueType (0x00010000) or CFF OpenType ('OTTO') font. */
function signature(bytes: Uint8Array): string {
  return Array.from(bytes.slice(0, 4), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('bundled fonts', () => {
  for (const [font, file] of Object.entries(FILES) as [BundledFont, string][]) {
    it(`loads ${font} from ./fonts/${file} as it is on disk`, async () => {
      const bytes = await loadBundledFont(font);
      const onDisk = readFileSync(new URL(`../assets/fonts/${file}`, import.meta.url));
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes.length).toBe(onDisk.length);
      expect(Buffer.from(bytes).equals(onDisk)).toBe(true);
      expect(signature(bytes)).toBe(file.endsWith('.otf') ? '4f54544f' : '00010000');
    });
  }

  it('loads a font once and shares it', async () => {
    const first = loadBundledFont('noto-sans-kr');
    const second = loadBundledFont('noto-sans-kr');
    expect(await first).toBe(await second);
  });

  it('hands each Font Awesome face its own file', async () => {
    const solid = await fontAwesomeFontData(fontAwesomeFace('solid'));
    const brands = await fontAwesomeFontData(fontAwesomeFace('brands'));
    expect(solid).toBe(await loadBundledFont('fa-solid'));
    expect(brands).toBe(await loadBundledFont('fa-brands'));
    expect(solid).not.toBe(brands);
  });
});
