import { vi } from 'vitest';
import type { MediaEntry, MediaProvider } from '@bendyline/squisq/schemas';

/** A provider over an in-memory list; an added file lands under `attachments/`. */
export function fakeMediaBinProvider(initialEntries: MediaEntry[] = []) {
  const entries = [...initialEntries];
  const added: string[] = [];
  const resolveUrl = vi.fn(async (path: string) => `blob:${path}`);
  const provider: MediaProvider = {
    resolveUrl,
    async addMedia(name, data, mimeType) {
      const relativePath = `attachments/${name}`;
      added.push(relativePath);
      entries.push({
        name: relativePath,
        mimeType,
        size: data instanceof Blob ? data.size : data.byteLength,
      });
      return relativePath;
    },
    async listMedia() {
      return [...entries];
    },
    async removeMedia() {},
    dispose() {},
  };
  return { provider, added, resolveUrl };
}
