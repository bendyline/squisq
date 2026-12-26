import { vi } from 'vitest';
import type { MediaEntry, MediaProvider } from '@bendyline/squisq/schemas';

/** An in-memory MediaProvider and the `fetch` that serves its URLs. */
export function memoryProvider(initial: Record<string, Uint8Array> = {}) {
  const files = new Map<string, { data: Uint8Array; mimeType: string }>();
  for (const [name, data] of Object.entries(initial)) files.set(name, { data, mimeType: 'x/y' });
  const provider: MediaProvider = {
    resolveUrl: async (path) => `mem:${path}`,
    listMedia: async (): Promise<MediaEntry[]> =>
      [...files].map(([name, f]) => ({ name, mimeType: f.mimeType, size: f.data.byteLength })),
    addMedia: vi.fn(async (name, data, mimeType) => {
      const bytes =
        data instanceof Uint8Array
          ? data
          : new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
      files.set(name, { data: bytes, mimeType });
      return name;
    }),
    removeMedia: vi.fn(async (path) => {
      files.delete(path);
    }),
    dispose: () => {},
  };
  const fetchImpl = (async (url: string) => {
    const file = files.get(String(url).replace(/^mem:/, ''));
    if (!file) return { ok: false, status: 404 } as Response;
    return {
      ok: true,
      status: 200,
      text: async () => new TextDecoder().decode(file.data),
      blob: async () => new Blob([file.data.slice()]),
    } as Response;
  }) as typeof fetch;
  return { provider, files, fetchImpl };
}
