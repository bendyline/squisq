/** Loads pdf.js on first use, for the importer and the text reader. */

/** What the text reader and the importer share. Each types the parts it uses. */
export interface PdfjsModule {
  GlobalWorkerOptions?: { workerSrc?: string };
  OPS?: Record<string, number>;
  getDocument(params: Record<string, unknown>): { promise: Promise<unknown> };
}

/** Module-level storage for the worker source URL. */
let configuredWorkerSrc: string | undefined;

/** Whether pdf.js came with a worker of its own, as it does in Node. */
let hasOwnWorker: boolean | undefined;

/**
 * Configure the pdfjs-dist PDF worker source URL.
 *
 * pdfjs-dist requires a worker for PDF parsing. In the **browser**, call this
 * **before** any import call, with the worker file your bundler emits or a
 * CDN-hosted one. **Node.js** needs no call while pdf.js can find the worker
 * file beside it; a bundled app passes the `file://` URL of its copy. Any
 * other URL is for browsers, and Node imports ignore it.
 *
 * @example
 * ```ts
 * configurePdfWorker('https://cdn.jsdelivr.net/npm/pdfjs-dist@4/legacy/build/pdf.worker.min.mjs');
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
  const options = pdfjs.GlobalWorkerOptions;
  if (options) {
    hasOwnWorker ??= !!options.workerSrc;
    // Code that server and browser share configures the browser's URL, which Node cannot import.
    if (configuredWorkerSrc && (!hasOwnWorker || configuredWorkerSrc.startsWith('file:'))) {
      options.workerSrc = configuredWorkerSrc;
    }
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
  if (!workerSrc || (process?.versions?.node && workerSrc !== configuredWorkerSrc)) {
    // Loading the module is enough: it registers itself with pdf.js.
    // @ts-expect-error pdfjs-dist has no types for its worker.
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  }
  return pdfjs;
}
