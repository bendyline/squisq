/**
 * Browser-local library of user-defined custom templates.
 *
 * Library templates live in `localStorage` under
 * `LIBRARY_STORAGE_KEY`. They're a cross-doc convenience — a personal
 * collection of designs the user reuses across documents — but they're
 * NOT used by the SSR pipeline. When a user applies a library template
 * to a block, `applyTemplate` (in CustomTemplateContext) copies the
 * definition into the doc's `customTemplates` so the doc remains
 * self-sufficient (the markdown file ships with everything it needs).
 *
 * Safe to import in SSR / Node — reads return an empty library when
 * `localStorage` is unavailable, and a save there throws.
 */

import {
  isCustomTemplateDefinition,
  type CustomTemplateDefinition,
} from '@bendyline/squisq/schemas';

export const LIBRARY_STORAGE_KEY = 'squisq:custom-template-library';

interface LibraryPayload {
  /** Schema version for forward-compatibility. */
  version: 1;
  /** As stored. Entries this version cannot read are kept, and are not listed. */
  templates: unknown[];
}

function safeStorage(): Storage | null {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    // Some browsers throw on localStorage access in private mode.
    return null;
  }
}

function readPayload(): LibraryPayload {
  const storage = safeStorage();
  if (!storage) return { version: 1, templates: [] };
  try {
    const raw = storage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return { version: 1, templates: [] };
    const parsed = JSON.parse(raw) as Partial<LibraryPayload>;
    if (parsed && Array.isArray(parsed.templates)) {
      return { version: 1, templates: parsed.templates };
    }
  } catch {
    // Corrupt payload — drop it.
  }
  return { version: 1, templates: [] };
}

/** Whether the payload was stored. Site storage can be full or blocked. */
function writePayload(payload: LibraryPayload): boolean {
  const storage = safeStorage();
  if (!storage) return false;
  try {
    storage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    return false;
  }
  for (const listener of listeners) listener();
  return true;
}

// A browser sends its `storage` event only to the other tabs.
const listeners = new Set<() => void>();

/** Call `listener` after the library changes, in this tab or another. Returns the unsubscribe. */
export function subscribeLibraryTemplates(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === LIBRARY_STORAGE_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Whether a stored entry is the readable template of that name. */
const isNamed = (entry: unknown, name: string) =>
  isCustomTemplateDefinition(entry) && entry.name === name;

/** Return every template currently in the user's library, sorted by label. */
export function listLibraryTemplates(): CustomTemplateDefinition[] {
  return readPayload()
    .templates.filter(isCustomTemplateDefinition)
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Insert or replace a library template (matched by `name`). Returns
 * the persisted list so callers can update their state without
 * re-reading. Throws, with a message for the user, when the browser does
 * not store it.
 */
export function saveLibraryTemplate(def: CustomTemplateDefinition): CustomTemplateDefinition[] {
  const payload = readPayload();
  const idx = payload.templates.findIndex((entry) => isNamed(entry, def.name));
  if (idx >= 0) {
    payload.templates[idx] = def;
  } else {
    payload.templates.push(def);
  }
  if (!writePayload(payload)) {
    throw new Error(
      'The layout was not saved to your library: browser storage for this site is full or blocked.',
    );
  }
  return listLibraryTemplates();
}

/** Remove a library template by name. Returns the updated list. */
export function deleteLibraryTemplate(name: string): CustomTemplateDefinition[] {
  const payload = readPayload();
  payload.templates = payload.templates.filter((entry) => !isNamed(entry, name));
  writePayload(payload);
  return listLibraryTemplates();
}
