/**
 * Vitest setup — configures pdfjs-dist's worker for the Node test
 * environment. This file uses Node.js APIs (which is fine for tests)
 * so the library code itself stays browser-pure.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { afterAll, vi } from 'vitest';
import { configurePdfWorker } from './packages/formats/src/pdf/import';

const require = createRequire(import.meta.url);
const workerPath = require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
configurePdfWorker(pathToFileURL(workerPath).href);

// Under jsdom, Vite rewrites `new URL('./x.ttf', import.meta.url)` to a path
// on the dev server a browser would load it from (http://localhost:3000/
// packages/…), and Vitest runs no such server. Answer those requests from the
// repository as that server would, so code that fetches its own assets (the
// formats exporters' fonts, src/assets/fontFiles.ts) runs here as in an app.
if (typeof window !== 'undefined' && typeof globalThis.fetch === 'function') {
  const fetchFromNetwork = globalThis.fetch;
  // Not `new URL('./', import.meta.url)`: Vite rewrites that form too.
  const repoRoot = path.dirname(fileURLToPath(import.meta.url));
  globalThis.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, window.location.href);
    if (url.origin === window.location.origin) {
      const served = decodeURIComponent(url.pathname);
      const file = served.startsWith('/@fs/')
        ? served.slice('/@fs/'.length)
        : path.join(repoRoot, served);
      if (existsSync(file)) return new Response(await readFile(file));
    }
    return fetchFromNetwork(input, init);
  };
}

// jsdom deliberately leaves media controls unimplemented and logs errors even
// when the application handles them. Give every test a deterministic baseline;
// individual tests can still spy on or replace these configurable methods.
if (typeof HTMLMediaElement !== 'undefined') {
  Object.defineProperties(HTMLMediaElement.prototype, {
    play: {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(),
    },
    pause: { configurable: true, writable: true, value: () => undefined },
    load: { configurable: true, writable: true, value: () => undefined },
  });
}

// Tiptap's useEditor destroys an unmounted editor on a 1 ms timer, so a test
// file that ends right after unmounting can tear jsdom down first, and the
// editor's teardown then runs against missing globals (`window is not
// defined`) as an unhandled error that fails the whole run. Let those
// deferred destroys run while jsdom is still here.
afterAll(async () => {
  if (typeof window === 'undefined') return;
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 10));
});
