/**
 * The fonts the exporters embed, shipped as font files in `./fonts`.
 *
 * Each URL is written as `new URL('./fonts/…', import.meta.url)` with a
 * literal path, the form bundlers (Vite, webpack, Parcel) recognise: an app
 * that bundles this package copies the file into its own build and rewrites
 * the URL to match. Unbundled, the URL points into this package's `dist/fonts`
 * (the build copies them there), which Node reads from disk.
 *
 * Only dynamic imports reach this module, so it always builds into its own
 * chunk at the top of `dist`, next to `dist/fonts`.
 *
 * The fonts used to travel as base64 in JavaScript. That is a third larger,
 * and megabytes of random-looking text trip credential scanners: the Visual
 * Studio Marketplace refused an extension carrying them, where runs of the
 * CJK and Font Awesome data read as an AWS key and a Google API key.
 */

export type BundledFont =
  | 'dejavu-sans'
  | 'dejavu-sans-bold'
  | 'dejavu-sans-mono'
  | 'noto-emoji'
  | 'noto-sans-sc'
  | 'noto-sans-kr'
  | 'tinos'
  | 'tinos-bold'
  | 'tinos-italic'
  | 'tinos-bold-italic'
  | 'fa-brands'
  | 'fa-regular'
  | 'fa-solid';

const FONT_URLS: Record<BundledFont, () => URL> = {
  'dejavu-sans': () => new URL('./fonts/DejaVuSans.ttf', import.meta.url),
  'dejavu-sans-bold': () => new URL('./fonts/DejaVuSans-Bold.ttf', import.meta.url),
  'dejavu-sans-mono': () => new URL('./fonts/DejaVuSansMono.ttf', import.meta.url),
  'noto-emoji': () => new URL('./fonts/NotoEmoji-Regular.ttf', import.meta.url),
  'noto-sans-sc': () => new URL('./fonts/NotoSansSC-Regular.ttf', import.meta.url),
  'noto-sans-kr': () => new URL('./fonts/NotoSansKR-Regular.ttf', import.meta.url),
  tinos: () => new URL('./fonts/Tinos-Regular.ttf', import.meta.url),
  'tinos-bold': () => new URL('./fonts/Tinos-Bold.ttf', import.meta.url),
  'tinos-italic': () => new URL('./fonts/Tinos-Italic.ttf', import.meta.url),
  'tinos-bold-italic': () => new URL('./fonts/Tinos-BoldItalic.ttf', import.meta.url),
  'fa-brands': () => new URL('./fonts/fa-brands-400.otf', import.meta.url),
  'fa-regular': () => new URL('./fonts/fa-regular-400.otf', import.meta.url),
  'fa-solid': () => new URL('./fonts/fa-solid-900.otf', import.meta.url),
};

/** Loaded fonts, kept: an app exports many documents, and the CJK face is 10 MB. */
const loaded = new Map<BundledFont, Promise<Uint8Array>>();

/**
 * A bundled font's bytes, loaded on first use. The bytes are shared between
 * callers, so they must not be modified.
 */
export function loadBundledFont(font: BundledFont): Promise<Uint8Array> {
  let bytes = loaded.get(font);
  if (!bytes) {
    // In a promise, so a URL that cannot be built (a bundle without
    // `import.meta.url`) rejects like a missing file instead of throwing.
    bytes = Promise.resolve().then(() => readFontFile(FONT_URLS[font]()));
    bytes.catch(() => loaded.delete(font));
    loaded.set(font, bytes);
  }
  return bytes.catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not load the bundled font "${font}": ${reason}. Squisq's fonts ship in ` +
        `@bendyline/squisq-formats/dist/fonts beside the code that loads them; a build ` +
        `that moves that code must copy them along.`,
    );
  });
}

interface NodeProcess {
  getBuiltinModule?(id: 'node:fs/promises'): { readFile(path: URL): Promise<Uint8Array> };
}

async function readFontFile(url: URL): Promise<Uint8Array> {
  if (url.protocol === 'file:') {
    // Node: the CLIs, tests, and apps that run this package unbundled. Its
    // file system comes from `process.getBuiltinModule` (every Node this
    // package supports has it), not an `import()` a browser bundler would
    // try to resolve or flag; a browser never has a file: URL here.
    const fs = (globalThis as { process?: NodeProcess }).process?.getBuiltinModule?.(
      'node:fs/promises',
    );
    if (!fs) throw new Error(`reading ${url.href} needs Node's file system`);
    return new Uint8Array(await fs.readFile(url));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url.href} answered HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
