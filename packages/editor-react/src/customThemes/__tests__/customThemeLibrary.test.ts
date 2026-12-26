/**
 * customThemeLibrary — localStorage-backed library of user-defined themes.
 * The theme analog of customTemplates' library test. Uses jsdom's localStorage.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  listLibraryThemes,
  saveLibraryTheme,
  deleteLibraryTheme,
  clearThemeLibrary,
  THEME_LIBRARY_STORAGE_KEY,
} from '../customThemeLibrary';
import { compileTheme } from '@bendyline/squisq/schemas';
import type { Theme } from '@bendyline/squisq/schemas';

function theme(id: string, name = id): Theme {
  return compileTheme({ id, name, seedColors: { primary: '#3182ce' } });
}

describe('customThemeLibrary', () => {
  beforeEach(() => clearThemeLibrary());
  afterEach(() => vi.restoreAllMocks());

  it('save → list round-trips, sorted by name', () => {
    saveLibraryTheme(theme('b', 'Beta'));
    saveLibraryTheme(theme('a', 'Alpha'));
    expect(listLibraryThemes().map((t) => t.name)).toEqual(['Alpha', 'Beta']);
  });

  it('save replaces by id', () => {
    saveLibraryTheme(theme('a', 'Alpha'));
    saveLibraryTheme(theme('a', 'Alpha 2'));
    const list = listLibraryThemes();
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('Alpha 2');
  });

  it('delete removes by id', () => {
    saveLibraryTheme(theme('a'));
    saveLibraryTheme(theme('b'));
    deleteLibraryTheme('a');
    expect(listLibraryThemes().map((t) => t.id)).toEqual(['b']);
  });

  it('clear empties the library', () => {
    saveLibraryTheme(theme('a'));
    clearThemeLibrary();
    expect(listLibraryThemes()).toEqual([]);
  });

  it('filters invalid stored entries instead of crashing sort', () => {
    window.localStorage.setItem(
      THEME_LIBRARY_STORAGE_KEY,
      JSON.stringify({ version: 1, themes: [null, {}, theme('valid')] }),
    );
    expect(listLibraryThemes().map((entry) => entry.id)).toEqual(['valid']);
  });

  it('reports a save that the browser refuses, and lists only what is stored', () => {
    saveLibraryTheme(theme('a'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => saveLibraryTheme(theme('b'))).toThrow(/storage for this site is full or blocked/);
    expect(deleteLibraryTheme('a').map((t) => t.id)).toEqual(['a']);
    expect(listLibraryThemes().map((t) => t.id)).toEqual(['a']);
  });

  it('keeps stored entries it cannot read when saving and deleting', () => {
    const newer = { id: 'newer', name: 'Newer', schemaVersion: '9' };
    window.localStorage.setItem(
      THEME_LIBRARY_STORAGE_KEY,
      JSON.stringify({ version: 1, themes: [newer, theme('a')] }),
    );
    saveLibraryTheme(theme('b'));
    deleteLibraryTheme('a');
    expect(JSON.parse(window.localStorage.getItem(THEME_LIBRARY_STORAGE_KEY)!)).toEqual({
      version: 1,
      themes: [newer, theme('b')],
    });
  });
});
