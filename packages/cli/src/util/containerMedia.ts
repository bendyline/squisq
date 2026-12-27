/**
 * containerMedia: find the file a document's media reference names.
 *
 * A container is keyed by file path, but a document may write the same path as
 * `./a.png`, `my%20photo.png` or `clip.mp4#t=2`.
 */

import { isAbsolute, posix, win32 } from 'node:path';
import type { ContentContainer } from '@bendyline/squisq/storage';

/** A reference without its `?query` and `#fragment`. */
export function stripUrlSuffix(value: string): string {
  return value.split(/[?#]/, 1)[0] ?? value;
}

/**
 * The relative paths an authored reference may name, most literal first: as
 * written, without its URL suffix, then percent-decoded. Empty for a URL, an
 * absolute path, or one that climbs out of its folder.
 */
export function mediaPathCandidates(reference: string): string[] {
  const written = reference.trim().replace(/^<|>$/g, '');
  const path = stripUrlSuffix(written);
  const spellings = [written, path];
  try {
    spellings.push(decodeURIComponent(path));
  } catch {
    // A bare `%` is part of the name.
  }
  const candidates = spellings.map(relativePath).filter((value) => value !== null);
  return [...new Set(candidates)];
}

function relativePath(value: string): string | null {
  if (
    !value ||
    value.includes('\0') ||
    /^[a-z][a-z\d+.-]*:/i.test(value) ||
    posix.isAbsolute(value) ||
    win32.isAbsolute(value) ||
    isAbsolute(value)
  ) {
    return null;
  }
  const parts = value.replace(/\\/g, '/').split('/');
  if (parts.some((part) => part === '..')) return null;
  return parts.filter((part) => part && part !== '.').join('/') || null;
}

/** Read the container file that `reference` names, or null when there is none. */
export async function readReferencedFile(
  container: ContentContainer,
  reference: string,
): Promise<ArrayBuffer | null> {
  for (const path of new Set([reference, ...mediaPathCandidates(reference)])) {
    const data = await container.readFile(path);
    if (data) return data;
  }
  return null;
}
