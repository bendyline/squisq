import { describe, expect, it, vi } from 'vitest';
import { platformShortcut } from '../platformShortcuts';

describe('platformShortcut', () => {
  it('includes Shift in view shortcut labels', () => {
    expect(platformShortcut('Shift+1', 'Win32')).toBe('Ctrl+Shift+1');
    expect(platformShortcut('Shift+2', 'MacIntel')).toBe('⌘⇧2');
  });

  it('uses the Command glyph on Apple platforms', () => {
    expect(platformShortcut('2', 'MacIntel')).toBe('⌘2');
    expect(platformShortcut('3', 'iPhone')).toBe('⌘3');
  });

  it('uses Ctrl on Windows and Linux', () => {
    expect(platformShortcut('1', 'Win32')).toBe('Ctrl+1');
    expect(platformShortcut('2', 'Linux x86_64')).toBe('Ctrl+2');
  });
});

it('names the Mac’s own keys in the toolbar on a Mac', async () => {
  vi.resetModules();
  vi.stubGlobal('navigator', { platform: 'MacIntel' });
  try {
    const { BUTTONS } = await import('../toolbar/toolbarButtons');
    const titles = BUTTONS.map(({ title }) => title);
    expect(titles).toContain('Bold (⌘B)');
    expect(titles.filter((title) => title.includes('Ctrl'))).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
