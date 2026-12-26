/**
 * library — localStorage-backed library of user-defined templates.
 *
 * Verifies the CRUD shape (list / save / delete), and that
 * each operation persists across reads. Uses jsdom's localStorage.
 */

import { createElement, type ReactNode } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  listLibraryTemplates,
  saveLibraryTemplate,
  deleteLibraryTemplate,
  LIBRARY_STORAGE_KEY,
} from '../library';
import { CustomTemplateProvider, useCustomTemplates } from '../CustomTemplateContext';
import type { CustomTemplateDefinition } from '@bendyline/squisq/schemas';

function defn(name: string, label = name): CustomTemplateDefinition {
  return {
    name,
    label,
    viewport: { width: 1920, height: 1080 },
    layers: [
      {
        id: 'a',
        type: 'text',
        position: { x: '0%', y: '0%', width: '100%' },
        content: { text: name, style: { fontSize: 24, color: '#000' } },
      },
    ],
  };
}

describe('library', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns an empty list when no templates are saved', () => {
    expect(listLibraryTemplates()).toEqual([]);
  });

  it('saveLibraryTemplate persists across reads', () => {
    saveLibraryTemplate(defn('a', 'Alpha'));
    expect(listLibraryTemplates().map((t) => t.name)).toEqual(['a']);
    expect(window.localStorage.getItem(LIBRARY_STORAGE_KEY)).toBeTruthy();
  });

  it('saving a template with an existing name replaces it', () => {
    saveLibraryTemplate(defn('a', 'Alpha'));
    saveLibraryTemplate({ ...defn('a', 'Alpha v2'), description: 'updated' });
    const list = listLibraryTemplates();
    expect(list).toHaveLength(1);
    expect(list[0].label).toBe('Alpha v2');
    expect(list[0].description).toBe('updated');
  });

  it('list sorts by label', () => {
    saveLibraryTemplate(defn('z', 'Zebra'));
    saveLibraryTemplate(defn('a', 'Aardvark'));
    saveLibraryTemplate(defn('m', 'Mango'));
    expect(listLibraryTemplates().map((t) => t.label)).toEqual(['Aardvark', 'Mango', 'Zebra']);
  });

  it('deleteLibraryTemplate removes by name and is a no-op for missing names', () => {
    saveLibraryTemplate(defn('a'));
    saveLibraryTemplate(defn('b'));
    let after = deleteLibraryTemplate('a');
    expect(after.map((t) => t.name)).toEqual(['b']);
    after = deleteLibraryTemplate('not-there');
    expect(after.map((t) => t.name)).toEqual(['b']);
  });

  it('gracefully recovers from a corrupt payload', () => {
    window.localStorage.setItem(LIBRARY_STORAGE_KEY, '{not-valid-json');
    expect(listLibraryTemplates()).toEqual([]);
    // Subsequent save replaces the corrupt blob with a clean one.
    saveLibraryTemplate(defn('a'));
    expect(listLibraryTemplates().map((t) => t.name)).toEqual(['a']);
  });

  it('filters structurally invalid array entries instead of crashing sort', () => {
    window.localStorage.setItem(
      LIBRARY_STORAGE_KEY,
      JSON.stringify({ version: 1, templates: [null, {}, defn('valid')] }),
    );
    expect(listLibraryTemplates().map((template) => template.name)).toEqual(['valid']);
  });

  it('filters definitions whose nested layers are malformed', () => {
    const malformed = {
      name: 'broken',
      label: 'Broken',
      viewport: { width: 1920, height: 1080 },
      layers: [{ id: 'missing-content', type: 'text', position: { x: 0, y: 0 } }],
    };
    window.localStorage.setItem(
      LIBRARY_STORAGE_KEY,
      JSON.stringify({ version: 1, templates: [malformed, defn('valid')] }),
    );
    expect(listLibraryTemplates().map((template) => template.name)).toEqual(['valid']);
  });

  it('reports a save that the browser refuses, and lists only what is stored', () => {
    saveLibraryTemplate(defn('a'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => saveLibraryTemplate(defn('b'))).toThrow(
      /storage for this site is full or blocked/,
    );
    expect(deleteLibraryTemplate('a').map((t) => t.name)).toEqual(['a']);
    expect(listLibraryTemplates().map((t) => t.name)).toEqual(['a']);
  });

  it('shows every mounted provider what is saved and deleted elsewhere on the page', () => {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(CustomTemplateProvider, {
        docTemplates: [],
        onDocTemplatesChange: () => {},
        children,
      });
    const { result } = renderHook(() => useCustomTemplates(), { wrapper });
    const other = renderHook(() => useCustomTemplates(), { wrapper });
    const names = () => result.current!.allTemplates.map((t) => t.name);

    act(() => void saveLibraryTemplate(defn('a')));
    expect(names()).toEqual(['a']);
    act(() => other.result.current!.upsertLibraryTemplate(defn('b')));
    expect(names()).toEqual(['a', 'b']);
    act(() => void deleteLibraryTemplate('a'));
    expect(names()).toEqual(['b']);
  });

  it('keeps stored entries it cannot read when saving and deleting', () => {
    const newer = { name: 'newer', label: 'Newer', layers: [{ id: 'x', type: 'hologram' }] };
    window.localStorage.setItem(
      LIBRARY_STORAGE_KEY,
      JSON.stringify({ version: 1, templates: [newer, defn('a')] }),
    );
    saveLibraryTemplate(defn('b'));
    deleteLibraryTemplate('a');
    expect(JSON.parse(window.localStorage.getItem(LIBRARY_STORAGE_KEY)!)).toEqual({
      version: 1,
      templates: [newer, defn('b')],
    });
  });
});
