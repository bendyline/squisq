/**
 * Browser-local library of user-defined custom themes.
 *
 * The theme analog of `customTemplates/library.ts`. Library themes live in
 * `localStorage` under `THEME_LIBRARY_STORAGE_KEY`. They're a cross-doc
 * convenience — a personal collection the user reuses across documents — but
 * they're NOT used by the SSR / export pipeline. When a user applies a library
 * theme to a doc, `applyTheme` (in CustomThemeContext) copies the definition
 * into the doc's `customThemes` so the doc remains self-sufficient (the
 * markdown file ships with everything it needs), exactly as applying a library
 * template copies it into `Doc.customTemplates`.
 *
 * Safe to import in SSR / Node — reads return an empty library when
 * `localStorage` is unavailable, and a save there throws.
 */

import { validateTheme, type Theme } from '@bendyline/squisq/schemas';

export const THEME_LIBRARY_STORAGE_KEY = 'squisq:custom-theme-library';

interface LibraryPayload {
  /** Schema version for forward-compatibility. */
  version: 1;
  /** As stored. Entries this version cannot read are kept, and are not listed. */
  themes: unknown[];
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
  if (!storage) return { version: 1, themes: [] };
  try {
    const raw = storage.getItem(THEME_LIBRARY_STORAGE_KEY);
    if (!raw) return { version: 1, themes: [] };
    const parsed = JSON.parse(raw) as Partial<LibraryPayload>;
    if (parsed && Array.isArray(parsed.themes)) {
      return { version: 1, themes: parsed.themes };
    }
  } catch {
    // Corrupt payload — drop it.
  }
  return { version: 1, themes: [] };
}

/** Whether the payload was stored. Site storage can be full or blocked. */
function writePayload(payload: LibraryPayload): boolean {
  const storage = safeStorage();
  if (!storage) return false;
  try {
    storage.setItem(THEME_LIBRARY_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    return false;
  }
  for (const listener of listeners) listener();
  return true;
}

// A browser sends its `storage` event only to the other tabs.
const listeners = new Set<() => void>();

/** Call `listener` after the library changes, in this tab or another. Returns the unsubscribe. */
export function subscribeLibraryThemes(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_LIBRARY_STORAGE_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function isTheme(entry: unknown): entry is Theme {
  return validateTheme(entry).valid;
}

/** Whether a stored entry is the readable theme of that id. */
const hasId = (entry: unknown, id: string) => isTheme(entry) && entry.id === id;

/** Return every theme currently in the user's library, sorted by name. */
export function listLibraryThemes(): Theme[] {
  return readPayload()
    .themes.filter(isTheme)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Insert or replace a library theme (matched by `id`). Returns the persisted
 * list so callers can update their state without re-reading. Throws, with a
 * message for the user, when the browser does not store it.
 */
export function saveLibraryTheme(theme: Theme): Theme[] {
  const payload = readPayload();
  const idx = payload.themes.findIndex((entry) => hasId(entry, theme.id));
  if (idx >= 0) {
    payload.themes[idx] = theme;
  } else {
    payload.themes.push(theme);
  }
  if (!writePayload(payload)) {
    throw new Error(
      'The theme was not saved to your library: browser storage for this site is full or blocked.',
    );
  }
  return listLibraryThemes();
}

/** Remove a library theme by id. Returns the updated list. */
export function deleteLibraryTheme(id: string): Theme[] {
  const payload = readPayload();
  payload.themes = payload.themes.filter((entry) => !hasId(entry, id));
  writePayload(payload);
  return listLibraryThemes();
}

/** Wipe the entire theme library — useful for tests and "reset" affordances. */
export function clearThemeLibrary(): void {
  writePayload({ version: 1, themes: [] });
}
