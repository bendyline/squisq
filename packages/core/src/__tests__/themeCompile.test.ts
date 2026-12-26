import { describe, it, expect } from 'vitest';
import {
  compileTheme,
  parseTheme,
  serializeTheme,
  STARTER_THEME,
  deriveColorPalette,
} from '../schemas/themeCompile.js';
import { contrastRatio } from '../schemas/colorUtils.js';
import { createTheme, createThemeRegistry } from '../schemas/Theme.js';
import type { Theme } from '../schemas/Theme.js';
import { resolveTheme, DEFAULT_THEME, THEMES } from '../schemas/themeLibrary.js';
import { resolveFontFamily } from '../schemas/fontStacks.js';

describe('deriveColorPalette', () => {
  it('fills all 8 palette slots from a single primary seed', () => {
    const palette = deriveColorPalette({ primary: '#3182ce' });
    expect(palette.primary).toBe('#3182ce');
    expect(palette.background).toMatch(/^#[0-9a-f]{6}$/);
    expect(palette.text).toMatch(/^#[0-9a-f]{6}$/);
    expect(palette.warning).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('lets explicit partial colors win over derived values', () => {
    const palette = deriveColorPalette({ primary: '#3182ce' }, { warning: '#ff00ff' });
    expect(palette.warning).toBe('#ff00ff');
  });

  it.each([
    ['#3182ce', undefined],
    ['#3182ce', '#ffffff'],
    ['#1a365d', '#ffffff'],
    ['#b45309', '#fdf6e3'],
  ])('sets the highlight of %s further off a %s page as the contrast rises', (primary, page) => {
    const [subtle, balanced, high] = (['subtle', 'balanced', 'high'] as const).map((contrast) => {
      const palette = deriveColorPalette({ primary, background: page }, {}, { contrast });
      return contrastRatio(palette.highlight, palette.background);
    });
    expect(balanced).toBeGreaterThan(subtle);
    expect(high).toBeGreaterThan(balanced);
  });
});

it.each(['constructor', 'toString', '__proto__', 'nope'])(
  'resolves the unknown id %s to the default theme',
  (id) => {
    expect(resolveTheme(id)).toBe(DEFAULT_THEME);
  },
);

describe('createTheme', () => {
  it('replaces the kind of a font, and merges a font of the same kind', () => {
    const custom = { custom: { name: 'Lobster', fallback: 'serif' as const } };
    const lobster = createTheme(DEFAULT_THEME, { typography: { titleFont: custom } });
    expect(lobster.typography.titleFont).toEqual(custom);
    expect(resolveFontFamily(lobster.typography.titleFont, '')).toContain('Lobster');
    const { titleFont, bodyFont } = createTheme(lobster, {
      typography: { titleFont: { custom: { name: 'Pacifico' } } },
    }).typography;
    expect(titleFont).toEqual({ custom: { name: 'Pacifico', fallback: 'serif' } });
    expect(bodyFont).toEqual(DEFAULT_THEME.typography.bodyFont);
    expect(
      createTheme(lobster, { typography: { titleFont: { stackId: 'system-sans' } } }).typography
        .titleFont,
    ).toEqual({ stackId: 'system-sans' });
  });
});

describe('compileTheme', () => {
  it("keeps a seeded base's colors unless it is given seeds of its own", () => {
    const base = compileTheme(
      {
        id: 'brand',
        seedColors: { primary: '#0b6e99' },
        colors: { background: '#ffffff', warning: '#ff00ff' },
      },
      { contrast: 'high' },
    );
    const derived = compileTheme({ id: 'child', colors: { text: '#111111' } }, { base });
    expect(derived.colors).toEqual({ ...base.colors, text: '#111111' });
    const reseeded = compileTheme({ id: 'child', seedColors: { primary: '#b45309' } }, { base });
    expect(reseeded.colors.primary).toBe('#b45309');
  });

  it('compiles a minimal partial into a complete validated Theme', () => {
    const theme = compileTheme({
      name: 'My Theme',
      seedColors: { primary: '#3182ce' },
    });
    expect(theme.id).toMatch(/^custom/);
    expect(theme.name).toBe('My Theme');
    expect(theme.colors.primary).toBe('#3182ce');
    expect(theme.colors.background).toMatch(/^#[0-9a-f]{6}$/);
    expect(theme.typography.bodyFont).toEqual(STARTER_THEME.typography.bodyFont);
    expect(theme.colorSchemes).toEqual(STARTER_THEME.colorSchemes);
    expect(theme.schemaVersion).toBe('1');
  });

  it('keeps the colors and typography of a theme without seedColors', () => {
    const reCompiled = compileTheme(DEFAULT_THEME);
    expect(reCompiled.colors).toEqual(DEFAULT_THEME.colors);
    expect(reCompiled.typography).toEqual(DEFAULT_THEME.typography);
  });

  it('honors typography overrides', () => {
    const theme = compileTheme({
      seedColors: { primary: '#3182ce' },
      typography: {
        titleFont: { stackId: 'playfair' },
        bodyFont: { custom: { name: 'Georgia', fallback: 'serif' } },
      },
    });
    expect(theme.typography.titleFont).toEqual({ stackId: 'playfair' });
    expect(theme.typography.bodyFont).toEqual({
      custom: { name: 'Georgia', fallback: 'serif' },
    });
  });
});

describe('compileTheme base inheritance', () => {
  it('inherits renderStyle and colorSchemes from a chosen base', () => {
    const base = resolveTheme('cinematic');
    const theme = compileTheme(
      { id: 'brand', name: 'Brand', seedColors: { primary: '#3182ce' } },
      { base },
    );
    expect(theme.basedOn).toBe('cinematic');
    // renderStyle inherited from the base (not the starter's 'standard')
    expect(theme.renderStyle.name).toBe(base.renderStyle.name);
    // colorSchemes inherited wholesale from the base
    expect(theme.colorSchemes).toEqual(base.colorSchemes);
    // ...but colors are still derived from the user's seed
    expect(theme.colors.primary).toBe('#3182ce');
  });

  it('replaces colorSchemes wholesale when the partial supplies them (removal sticks)', () => {
    const base = resolveTheme('cinematic');
    const theme = compileTheme(
      {
        id: 'brand',
        name: 'Brand',
        seedColors: { primary: '#3182ce' },
        colorSchemes: { onlyOne: { bg: '#111111', text: '#eeeeee', accent: '#3182ce' } },
      },
      { base },
    );
    // Only the scheme the user kept — the base's blue/green/… are gone.
    expect(Object.keys(theme.colorSchemes)).toEqual(['onlyOne']);
  });

  it('defaults to the neutral starter when no base is given (basedOn unset)', () => {
    const theme = compileTheme({
      id: 'brand',
      name: 'Brand',
      seedColors: { primary: '#3182ce' },
    });
    expect(theme.basedOn).toBeUndefined();
    expect(theme.renderStyle.name).toBe('standard');
  });
});

describe('parseTheme / serializeTheme round-trip', () => {
  it('serialize → parse is lossless for built-ins', () => {
    for (const [id, theme] of Object.entries(THEMES)) {
      const json = serializeTheme(theme);
      const parsed = parseTheme(json);
      expect(parsed).toEqual(theme);
      expect(parsed.id).toBe(id);
    }
  });

  it('parseTheme throws on invalid JSON', () => {
    expect(() => parseTheme('not json')).toThrow(/Invalid theme JSON/);
  });

  it('parseTheme throws on JSON that fails validation', () => {
    expect(() => parseTheme('{}')).toThrow(/Invalid parsed theme/);
  });
});

describe('caller-owned theme registries', () => {
  it('an explicit registry can override a built-in without process-global leakage', () => {
    const overlay = compileTheme({
      id: 'standard',
      name: 'Standard Override',
      seedColors: { primary: '#ff0000' },
    });
    const registry = createThemeRegistry([overlay]);
    const resolved = resolveTheme('standard', registry);
    expect(resolved.name).toBe('Standard Override');
    expect(resolved.colors.primary).toBe('#ff0000');
    expect(resolveTheme('standard').name).toBe('Standard Light');
  });

  it('resolves a custom id only through the registry that owns it', () => {
    const custom = compileTheme({
      id: 'custom-test-1',
      name: 'Custom Test One',
      seedColors: { primary: '#00aabb' },
    });
    const registry = createThemeRegistry([custom]);
    expect(resolveTheme('custom-test-1', registry).name).toBe('Custom Test One');
    expect(resolveTheme('custom-test-1')).toBe(DEFAULT_THEME);
    expect(registry.list().map((theme) => theme.id)).toContain('custom-test-1');
  });

  it('resolveTheme falls back to default for unknown ids', () => {
    expect(resolveTheme('nonexistent-theme')).toBe(DEFAULT_THEME);
    expect(resolveTheme(undefined)).toBe(DEFAULT_THEME);
  });

  it('validates and stores an immutable snapshot', () => {
    const registry = createThemeRegistry();
    const source = compileTheme({
      id: 'isolated-theme',
      name: 'Isolated',
      seedColors: { primary: '#336699' },
    });
    registry.register(source);
    source.name = 'Changed later';
    source.colors.primary = '#ffffff';

    const stored = registry.get('isolated-theme')!;
    expect(stored.name).toBe('Isolated');
    expect(stored.colors.primary).toBe('#336699');
    expect(Object.isFrozen(stored)).toBe(true);
    expect(Object.isFrozen(stored.colors)).toBe(true);
    expect(() => registry.register({ id: 'invalid' } as Theme)).toThrow(/invalid theme/i);
  });

  it('supports caller-owned registries with isolated state', () => {
    const source = compileTheme({
      id: 'tenant-theme',
      name: 'Tenant',
      seedColors: { primary: '#123456' },
    });
    const tenantA = createThemeRegistry([source]);
    const tenantB = createThemeRegistry();
    expect(tenantA.get('tenant-theme')?.name).toBe('Tenant');
    expect(tenantB.get('tenant-theme')).toBeUndefined();
  });

  it('freezes built-ins so lookup ergonomics do not expose mutable global state', () => {
    expect(Object.isFrozen(THEMES)).toBe(true);
    expect(Object.isFrozen(resolveTheme('cinematic'))).toBe(true);
  });
});

describe('FontFamily resolution', () => {
  it('resolves stackId to a CSS family string', () => {
    expect(resolveFontFamily({ stackId: 'inter' }, 'fallback')).toContain('Inter');
  });

  it('resolves { custom } to a quoted CSS family with fallback', () => {
    const css = resolveFontFamily(
      { custom: { name: 'My Font', fallback: 'sans-serif' } },
      'fallback',
    );
    expect(css).toContain('"My Font"');
    expect(css).toContain('sans-serif');
  });

  it('returns roleFallback for unknown stackId', () => {
    expect(resolveFontFamily({ stackId: 'no-such-stack' }, 'my-fallback')).toBe('my-fallback');
  });

  it('accepts legacy raw strings for backward compat', () => {
    expect(resolveFontFamily('Georgia, serif', 'fallback')).toBe('Georgia, serif');
  });
});
