/**
 * Theme Compilation
 *
 * Turns a partial Theme (typically authored by the customizer panel from
 * a few seed colors and preset choices) into a complete, validated Theme
 * by:
 *
 *   1. Filling unspecified fields from `opts.base`, or `STARTER_THEME` without one.
 *   2. Deriving missing color slots from `seedColors` via OKLCh math.
 *   3. Validating the result.
 *
 * Built-in themes ship as fully-specified Theme JSON and skip this step.
 */

import type {
  Theme,
  DeepPartial,
  ThemeColorPalette,
  ThemeColorScheme,
  ThemeSeedColors,
} from './Theme.js';
import { THEME_SCHEMA_VERSION, createTheme } from './Theme.js';
import { assertTheme } from './themeValidator.js';
import { defaultPageStyle } from './pageStyleDefaults.js';
import {
  oklchLighten,
  oklchDarken,
  oklchSetChroma,
  pickContrastingText,
  relativeLuminance,
  deriveScale,
  isHex,
} from './colorUtils.js';

const STARTER_COLOR_SCHEMES: Record<string, ThemeColorScheme> = {
  blue: { bg: '#1a365d', text: '#63b3ed', accent: '#90cdf4' },
  green: { bg: '#22543d', text: '#9ae6b4', accent: '#68d391' },
  purple: { bg: '#44337a', text: '#d6bcfa', accent: '#b794f4' },
  red: { bg: '#742a2a', text: '#fc8181', accent: '#feb2b2' },
  orange: { bg: '#744210', text: '#fbd38d', accent: '#f6ad55' },
  teal: { bg: '#234e52', text: '#81e6d9', accent: '#4fd1c5' },
};

/** Default theme used to fill in fields the customizer doesn't expose. */
export const STARTER_THEME: Theme = {
  schemaVersion: THEME_SCHEMA_VERSION,
  id: 'custom',
  name: 'Custom Theme',
  description: 'Customizer starter — gets overridden by user choices.',
  colors: {
    primary: '#3182ce',
    secondary: '#4a5568',
    background: '#1a202c',
    backgroundLight: '#2d3748',
    text: '#f7fafc',
    textMuted: '#a0aec0',
    highlight: '#4299e1',
    warning: '#fc8181',
  },
  typography: {
    bodyFont: { stackId: 'system-sans' },
    titleFont: { stackId: 'system-serif' },
    monoFont: { stackId: 'system-mono' },
    titleWeight: 'bold',
  },
  style: {
    textShadow: true,
    overlayOpacity: 0.45,
    animationSpeed: 1.0,
    borderRadius: 6,
  },
  renderStyle: {
    name: 'standard',
    defaultTextAnimation: 'fadeIn',
    defaultImageAnimation: 'slowZoom',
    ambientMotion: true,
    defaultTransition: { type: 'fade', duration: 0.7 },
  },
  colorSchemes: STARTER_COLOR_SCHEMES,
};

/**
 * Derive a full `ThemeColorPalette` from `seedColors`, with any explicit
 * `partialColors` taking precedence over derived values. Background and
 * text are guessed from luminance when the user gave only a primary.
 */
export function deriveColorPalette(
  seeds: ThemeSeedColors,
  partialColors: Partial<ThemeColorPalette> = {},
  opts: { contrast?: ContrastPreset } = {},
): ThemeColorPalette {
  const spread = opts.contrast === 'high' ? 0.22 : opts.contrast === 'subtle' ? 0.08 : 0.15;

  const primary = seeds.primary;
  const secondary = seeds.secondary ?? oklchSetChroma(oklchLighten(primary, 0.05), 0.5);
  // Decide light vs dark surface from the explicit background, the seed background,
  // or default to dark.
  const bgSeed = partialColors.background ?? seeds.background;
  let background: string;
  if (bgSeed) {
    background = bgSeed;
  } else {
    // Dark either way, and near-black under a light primary.
    background = relativeLuminance(primary) > 0.5 ? '#0a0a0a' : '#1a202c';
  }
  const isLightSurface = relativeLuminance(background) > 0.5;
  // The accent moves away from the page, so a higher contrast sets it further off.
  const accent =
    seeds.accent ?? (isLightSurface ? oklchDarken(primary, spread) : oklchLighten(primary, spread));

  const backgroundLight =
    partialColors.backgroundLight ??
    (isLightSurface ? oklchDarken(background, 0.04) : oklchLighten(background, 0.04));

  const text =
    partialColors.text ?? seeds.text ?? pickContrastingText(background, '#f7fafc', '#1a202c');
  const textMuted =
    partialColors.textMuted ??
    (isLightSurface ? oklchLighten(text, 0.25) : oklchDarken(text, 0.25));

  const highlight = partialColors.highlight ?? accent;
  const warning = partialColors.warning ?? '#fc8181';

  return {
    primary: partialColors.primary ?? primary,
    secondary: partialColors.secondary ?? secondary,
    background,
    backgroundLight,
    text,
    textMuted,
    highlight,
    warning,
  };
}

/**
 * Expand one accent color into a full `{bg, text, accent}` color scheme via
 * the OKLCh scale — dark saturated bg, light readable text, the picked accent.
 * Falls back to a neutral scheme when the input isn't a valid hex. Shared by
 * the editor's accent list and file-import theme inference so both derive
 * identical schemes from the same accent.
 */
export function accentToColorScheme(accent: string): ThemeColorScheme {
  if (!isHex(accent)) return { bg: '#1a202c', text: '#e2e8f0', accent: '#63b3ed' };
  const scale = deriveScale(accent, 0.3);
  return { bg: scale.darker2, text: scale.lighter2, accent: scale.base };
}

/** How far `deriveColorPalette` moves the primary off the page to make the accent. */
export type ContrastPreset = 'subtle' | 'balanced' | 'high';

export interface CompileOptions {
  /** Contrast level for OKLCh derivation (default 'balanced'). */
  contrast?: ContrastPreset;
  /**
   * Base theme to inherit from. When provided, the partial is deep-merged
   * over this theme instead of the neutral `STARTER_THEME`, so the compiled
   * theme inherits the base's render style, color schemes, typography, and
   * persistent layers — and only the fields the user changed are overridden.
   * The base's id is recorded on the result as `basedOn`.
   */
  base?: Theme;
}

/**
 * Compile a partial Theme into a complete one. Fills missing fields from
 * the base (`opts.base` when given, else `STARTER_THEME`), derives missing
 * color slots from `seedColors` (when present), and validates the result.
 */
export function compileTheme(partial: DeepPartial<Theme>, opts: CompileOptions = {}): Theme {
  // Step 1: deep-merge over the base (a chosen theme, or the neutral starter)
  const base = opts.base ?? STARTER_THEME;
  const merged = createTheme(base, partial);
  merged.schemaVersion = THEME_SCHEMA_VERSION;
  // Record which theme this was derived from so a customizer can re-inherit.
  if (opts.base && !merged.basedOn) merged.basedOn = opts.base.id;

  // Step 1b: colorSchemes is a map the user edits wholesale (add / remove
  // accents). Deep-merge can't delete keys, so replace it outright when the
  // partial provides it. This lets a
  // removed accent actually disappear rather than lingering from the base.
  if (partial.colorSchemes !== undefined) {
    merged.colorSchemes = partial.colorSchemes as Record<string, ThemeColorScheme>;
  }

  // Step 2: derive the color slots the partial leaves open from its seeds. Seeds
  // that come from the base already made the colors merged above.
  if (partial.seedColors && merged.seedColors) {
    const partialColors = (partial.colors ?? {}) as Partial<ThemeColorPalette>;
    merged.colors = deriveColorPalette(merged.seedColors, partialColors, {
      contrast: opts.contrast,
    });
  }

  // Step 2b: fill page art direction from existing fields when absent, so
  // every compiled theme carries an explicit, serializable pageStyle.
  if (!merged.pageStyle) {
    merged.pageStyle = defaultPageStyle(merged);
  }

  // Step 3: validate
  return assertTheme(merged, `compiled theme "${merged.id}"`);
}

/**
 * Parse a JSON string into a validated Theme. Throws on invalid input.
 */
export function parseTheme(json: string): Theme {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid theme JSON: ${msg}`);
  }
  return assertTheme(parsed, 'parsed theme');
}

/**
 * Serialize a Theme to a stable, pretty-printed JSON string. Round-trips
 * cleanly through `parseTheme`.
 */
export function serializeTheme(theme: Theme): string {
  return JSON.stringify(theme, null, 2);
}
