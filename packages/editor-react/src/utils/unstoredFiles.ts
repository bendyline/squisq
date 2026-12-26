/**
 * Tells the editor on screen about files its provider was given and did not
 * store, from the insert, drop and paste code that has no view of its own.
 */
import type { MediaProvider } from '@bendyline/squisq/schemas';

/** `reason` is null once a file of that name is stored after all. */
type StoringListener = (fileName: string, reason: string | null) => void;

const listeners = new WeakMap<MediaProvider, Set<StoringListener>>();

export function onFileStoring(provider: MediaProvider, listener: StoringListener): () => void {
  const heard = listeners.get(provider) ?? new Set<StoringListener>();
  listeners.set(provider, heard.add(listener));
  return () => heard.delete(listener);
}

export function reportStoredFile(provider: MediaProvider, fileName: string): void {
  listeners.get(provider)?.forEach((listener) => listener(fileName, null));
}

export function reportUnstoredFile(provider: MediaProvider, fileName: string, err: unknown): void {
  const reason = err instanceof Error ? err.message : String(err);
  console.warn(`[squisq-editor] ${fileName} was not stored: ${reason}`);
  listeners.get(provider)?.forEach((listener) => listener(fileName, reason));
}
