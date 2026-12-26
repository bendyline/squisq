import type { MediaEntry, MediaProvider } from '@bendyline/squisq/schemas';

export interface SavingMediaProvider extends MediaProvider {
  saved: { path: string; bytes: ArrayBuffer; mimeType: string }[];
}

/** A provider that keeps the bytes it is given; `returnPath` renames a file as a host may. */
export function savingMediaProvider(
  returnPath?: (requested: string) => string,
): SavingMediaProvider {
  const saved: SavingMediaProvider['saved'] = [];
  return {
    saved,
    async resolveUrl(relativePath: string) {
      return relativePath;
    },
    async listMedia(): Promise<MediaEntry[]> {
      return [];
    },
    async addMedia(name: string, data: ArrayBuffer | Blob | Uint8Array, mimeType: string) {
      // instanceof is realm-sensitive under vitest's VM pool — duck-type.
      const bytes: ArrayBuffer = ArrayBuffer.isView(data)
        ? (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
        : 'byteLength' in data
          ? (data as ArrayBuffer)
          : await (data as Blob).arrayBuffer();
      const path = returnPath ? returnPath(name) : name;
      saved.push({ path, bytes, mimeType });
      return path;
    },
    async removeMedia() {},
    dispose() {},
  };
}
