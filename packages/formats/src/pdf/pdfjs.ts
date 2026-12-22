/** Loads pdf.js on first use, for the importer and the text reader. */

/** What the text reader and the importer share. Each types the parts it uses. */
export interface PdfjsModule {
  GlobalWorkerOptions?: { workerSrc?: string };
  OPS?: Record<string, number>;
  getDocument(params: Record<string, unknown>): { promise: Promise<unknown> };
}

/** Module-level storage for the worker source URL. */
let configuredWorkerSrc: string | undefined;

/**
 * Configure the pdfjs-dist PDF worker source URL.
 *
 * pdfjs-dist requires a worker for PDF parsing. In the **browser**, bundlers
 * (Vite, webpack) typically handle this automatically, or you can point to a
 * CDN-hosted worker script. In **Node.js / SSR / test** environments, call
 * this with a `file://` URL to the worker module **before** any import call.
 *
 * @example
 * ```ts
 * // Browser — CDN
 * configurePdfWorker('https://cdn.jsdelivr.net/npm/pdfjs-dist@4/legacy/build/pdf.worker.min.mjs');
 *
 * // Node / vitest — file URL
 * import { pathToFileURL } from 'url';
 * configurePdfWorker(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href);
 * ```
 */
export function configurePdfWorker(workerSrc: string): void {
  configuredWorkerSrc = workerSrc;
}

export async function loadPdfjs(): Promise<PdfjsModule> {
  // Dynamic import — the legacy build bundles a fake-worker fallback
  // that avoids a real Web Worker in environments that don't support it.
  let pdfjs: PdfjsModule;
  try {
    pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsModule;
  } catch {
    pdfjs = (await import('pdfjs-dist')) as unknown as PdfjsModule;
  }
  // If no workerSrc is set, pdfjs-dist's legacy build will attempt its
  // built-in fake-worker fallback. In browsers this usually works; in
  // Node.js the caller must have called configurePdfWorker() first.
  if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc && configuredWorkerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = configuredWorkerSrc;
  }
  return pdfjs;
}

/**
 * As {@link loadPdfjs}, and works without a configured worker: pdf.js then
 * parses on this thread. Meant for hosts that give files a thread or a process
 * of their own, also when bundled, where pdf.js cannot find its worker file.
 */
export async function loadPdfjsWithWorker(): Promise<PdfjsModule> {
  const pdfjs = await loadPdfjs();
  const { process } = globalThis as { process?: { versions?: { node?: string } } };
  const workerSrc = pdfjs.GlobalWorkerOptions?.workerSrc;
  if (!workerSrc || (process?.versions?.node && !configuredWorkerSrc)) {
    // Loading the module is enough: it registers itself with pdf.js.
    // @ts-expect-error pdfjs-dist has no types for its worker.
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  }
  return pdfjs;
}
