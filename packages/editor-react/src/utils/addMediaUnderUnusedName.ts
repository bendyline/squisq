import type { MediaProvider } from '@bendyline/squisq/schemas';

interface NameTurns {
  tail: Promise<unknown>;
  /** Names given out whose files the media listing may not show yet. */
  reserved: Set<string>;
}

const turnsByProvider = new WeakMap<MediaProvider, NameTurns>();

/** Files on many disks differ by more than case and accent composition. */
const nameKey = (name: string): string => name.normalize('NFC').toLowerCase();

const MAX_MARKDOWN_NAMES = 50;

function inTurn<T>(turns: NameTurns, step: () => T | Promise<T>): Promise<T> {
  const result = turns.tail.then(step);
  turns.tail = result.catch(() => undefined);
  return result;
}

/**
 * Whether the provider holds a Markdown file. Media listings leave Markdown
 * out, and the document itself is such a file.
 */
async function holdsMarkdown(provider: MediaProvider, name: string): Promise<boolean> {
  const url = await provider.resolveUrl(name);
  if (url === name) return false;
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

async function pickUnusedName(
  provider: MediaProvider,
  name: string,
  reserved: ReadonlySet<string>,
): Promise<string> {
  const listed = (await provider.listMedia()).map((entry) => nameKey(entry.name));
  // Providers may file uploads under a folder of their own (`attachments/`).
  const isTaken = (candidate: string): boolean => {
    const key = nameKey(candidate);
    return reserved.has(key) || listed.some((entry) => entry === key || entry.endsWith(`/${key}`));
  };
  const slash = name.lastIndexOf('/');
  const dot = name.lastIndexOf('.');
  const stem = dot > slash + 1 ? name.slice(0, dot) : name;
  const extension = name.slice(stem.length);
  const isMarkdown = extension.toLowerCase() === '.md';
  let candidate = name;
  for (
    let suffix = 1;
    isTaken(candidate) || (isMarkdown && (await holdsMarkdown(provider, candidate)));
    suffix += 1
  ) {
    if (isMarkdown && suffix > MAX_MARKDOWN_NAMES) {
      throw new Error(`no unused name was found for "${name}"`);
    }
    candidate = `${stem}-${suffix}${extension}`;
  }
  return candidate;
}

/**
 * Store a new file without replacing one that is already there: `addMedia`
 * overwrites by design, so an upload takes `name`, or `name-1`, `name-2`, …
 * when that is used. Resolves to the path to reference. Rejects when the
 * stored names cannot be listed, because then no name is known to be free.
 */
export async function addMediaUnderUnusedName(
  provider: MediaProvider,
  name: string,
  data: ArrayBuffer | Blob | Uint8Array,
  mimeType: string,
): Promise<string> {
  let turns = turnsByProvider.get(provider);
  if (!turns) {
    turns = { tail: Promise.resolve(), reserved: new Set() };
    turnsByProvider.set(provider, turns);
  }
  const { reserved } = turns;
  const unused = await inTurn(turns, async () => {
    const picked = await pickUnusedName(provider, name, reserved);
    reserved.add(nameKey(picked));
    return picked;
  });
  try {
    return await provider.addMedia(unused, data, mimeType);
  } finally {
    // In a turn of its own: a listing read before the file was written must
    // still find the name reserved.
    void inTurn(turns, () => reserved.delete(nameKey(unused)));
  }
}
