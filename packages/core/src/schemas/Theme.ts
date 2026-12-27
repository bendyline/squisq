/**
 * Theme System
 *
 * A Theme bundles color palette, typography, visual style, render-style
 * algorithm, and per-block color schemes into one JSON-serializable object.
 *
 * Built-in themes and customizer-authored themes share this exact schema.
 * Customizer-authored themes additionally specify `seedColors` so the few
 * fields the user picked can be re-edited later; built-ins typically omit
 * `seedColors` and ship with explicit `colors` already filled in.
 *
 * Design principles:
 * - Fully JSON-serializable. No functions; no raw CSS font strings.
 * - Font families are structured `FontFamily` references resolved by
 *   `resolveFontFamily()` at render time.
 * - Doc carries an optional `themeId`; resolution happens at render time
 *   via `resolveTheme(id)`.
 * - `createTheme` deep-merges a base theme with partial overrides;
 *   `compileTheme` fills in defaults and derives missing color slots from
 *   `seedColors`; both produce a complete `Theme`.
 */

import type { LayoutHints } from './LayoutStrategy.js';
import type { AnimationType, ImageTreatment, TransitionType } from './Doc.js';
import type { PersistentLayerConfig } from './BlockTemplates.js';
import type { MotionProfileName } from './Motion.js';
import type { ThemePageStyle } from './PageStyle.js';
import { THEME_SCHEMA_VERSION } from './themeConstants.js';
import { validateTheme } from './themeValidator.js';
import { cloneAndFreezeData } from '../internal/immutable.js';

// ============================================
// Schema version
// ============================================

export { THEME_SCHEMA_VERSION } from './themeConstants.js';
export type ThemeSchemaVersion = typeof THEME_SCHEMA_VERSION;

/**
 * Frontmatter key under which a document inlines its custom Theme
 * definitions. The theme analog of `FRONTMATTER_CUSTOM_TEMPLATES_KEY`
 * (custom block templates). See `doc/customThemesFrontmatter.ts` for the
 * codec and `doc/resolveDocTheme.ts` for doc-scoped resolution.
 */
export const FRONTMATTER_CUSTOM_THEMES_KEY = 'squisq-custom-themes';

// ============================================
// Color Palette
// ============================================

/**
 * Core color palette for a theme. Every color is a `#rgb` or `#rrggbb` hex string.
 */
export interface ThemeColorPalette {
  /** Primary accent color */
  primary: string;
  /** Secondary accent color */
  secondary: string;
  /** Background color (typically dark) */
  background: string;
  /** Lighter background for contrast panels */
  backgroundLight: string;
  /** Main text color */
  text: string;
  /** Muted/secondary text color */
  textMuted: string;
  /** Highlight/emphasis color */
  highlight: string;
  /** Warning/alert color */
  warning: string;
}

/**
 * A named color scheme used by templates for per-block color variation
 * (e.g., statHighlight or sectionHeader).
 */
export interface ThemeColorScheme {
  /** Background fill */
  bg: string;
  /** Primary text tint */
  text: string;
  /** Accent / secondary tint */
  accent: string;
}

/**
 * Optional authoring metadata. When present and `colors` is partial,
 * `compileTheme` derives missing color slots from these seeds via OKLCh
 * lightening / darkening. Round-trips a customizer-authored theme back
 * into editable form.
 */
export interface ThemeSeedColors {
  primary: string;
  secondary?: string;
  accent?: string;
  background?: string;
  text?: string;
}

// ============================================
// Typography
// ============================================

/** Categorical bucket for a font family — drives default fallback. */
export type FontFamilyKind = 'sans' | 'serif' | 'mono' | 'display';

/**
 * Structured reference to a font family. Either a curated stack id (looked
 * up in `AVAILABLE_FONT_STACKS`) or a custom user-supplied name with a
 * structured fallback bucket. Themes never carry raw CSS family strings.
 */
export type FontFamily =
  | { stackId: string }
  | {
      custom: {
        name: string;
        fallback: 'serif' | 'sans-serif' | 'monospace' | 'system-ui';
      };
    };

/**
 * Typography settings for a theme.
 */
export interface ThemeTypography {
  /** Font family for body / description text */
  bodyFont: FontFamily;
  /** Font family for titles and headings */
  titleFont: FontFamily;
  /** Font family for code / monospaced text (optional) */
  monoFont?: FontFamily;
  /** Multiplier applied to LayoutHints.titleScale (default 1.0) */
  titleScale?: number;
  /** Multiplier applied to LayoutHints.bodyScale (default 1.0) */
  bodyScale?: number;
  /** Default body line height (default 1.4) */
  lineHeight?: number;
  /** Default title line height */
  titleLineHeight?: number;
  /** Default title font weight */
  titleWeight?: 'normal' | 'bold';
  /** Font family for social (burned-in, word-by-word) captions (default: titleFont) */
  captionFont?: FontFamily;
  /**
   * Letter case of social captions: `'upper'` (default) sets them in capitals;
   * `'as-written'` keeps the narration's own casing, so names keep their capitals.
   */
  captionCase?: 'upper' | 'as-written';
}

// ============================================
// Visual Style
// ============================================

/**
 * Global visual-style knobs that templates consult.
 */
export interface ThemeStyle {
  /** Default border radius for cards / shapes (px) */
  borderRadius?: number;
  /** Whether templates should default to text shadows */
  textShadow?: boolean;
  /** Darkness of overlay on image-backed blocks (0–1) */
  overlayOpacity?: number;
  /** Multiplier on all animation durations (1.0 = normal, <1 faster, >1 slower) */
  animationSpeed?: number;
  /**
   * The space between the sides of a slide and its text, as a percentage of the
   * width ("5%", at most "20%"). Without it each template keeps its own margin.
   * What is drawn (a chart, a diagram, a timeline, a conversation) and the plate
   * of a frosted cover keep their place either way.
   */
  blockPadding?: string;
  /**
   * Photographic grade applied to template imagery (full-bleed photos,
   * feature halves, accent strips) so photos look native to the theme.
   * Duotone tints default to the theme primary. Blocks opt out per
   * template via `imageTreatment: 'none'`.
   */
  imageTreatment?: ImageTreatment;
  /**
   * Framing for scheduled picture-in-picture presenter video, so a theme can
   * style the PiP (border, shadow, corner radius) to match. All fields are
   * optional — anything omitted is derived from the rest of the theme by
   * `pipStyleVars()`. See {@link PipStyle}.
   */
  pip?: PipStyle;
  /**
   * What sits behind a caption laid over a picture (imageWithCaption,
   * videoWithCaption, photoGrid), so a caption reads on any photo in a way
   * that suits the theme. Omitted → frosted glass; anything else omitted is
   * derived from the palette by `resolveCaptionStyle()`. See {@link CaptionStyle}.
   */
  caption?: CaptionStyle;
}

/** How a caption over a picture gets its contrast (see {@link CaptionStyle.backdrop}). */
export type CaptionBackdrop = 'glass' | 'label' | 'fade';

/**
 * A theme color for a caption: a palette role (`'text'`, `'primary'`, …), which
 * follows the palette when a theme is customized, or a `#rgb` or `#rrggbb` color.
 */
export type CaptionColor = keyof ThemeColorPalette | (string & {});

/**
 * Theme-driven caption backdrop for captions laid over pictures. Every field
 * is optional; `resolveCaptionStyle()` fills the gaps from the rest of the theme.
 */
export interface CaptionStyle {
  /**
   * - `'glass'` (default): a frosted plate hugging the caption. Neutral smoked
   *   glass under light text, the theme's own background frosted under dark
   *   text. It blurs the picture where the renderer can (the player, headless
   *   capture); its tint alone keeps the caption readable where it cannot
   *   (PowerPoint, browser video export).
   * - `'label'`: an opaque plate hugging the caption, in `fill` with `color`
   *   text — a paper label, a lower third, a highlighter block.
   * - `'fade'`: no plate; the picture deepens into the theme background toward
   *   the frame edge under the caption, like film subtitles.
   */
  backdrop?: CaptionBackdrop;
  /** Label face. Default `'text'` (an inverted label). Labels only. */
  fill?: CaptionColor;
  /**
   * Caption text color on a label. Default: whichever of the theme's text and
   * background colors stands out more against `fill`. Labels only.
   */
  color?: CaptionColor;
  /** A bar along the plate's leading edge (a lower third's rule). Plates only. */
  accent?: CaptionColor;
  /** A hairline around the plate. Plates only. */
  border?: CaptionColor;
  /** `'center'` (default) or `'left'`: the plate sits at the content margin. Plates only. */
  align?: 'center' | 'left';
  /**
   * Plate corner radius in px; at least half the plate's height draws a pill.
   * Default: the theme's `borderRadius`. Plates only.
   */
  cornerRadius?: number;
  /** Caption weight. Default `'normal'`. */
  fontWeight?: 'normal' | 'bold';
}

/**
 * Theme-driven framing for scheduled picture-in-picture presenter video. Every
 * field is optional; `pipStyleVars()` fills any gaps by deriving a fitting
 * default from the palette and {@link ThemeStyle.borderRadius}, so a theme that
 * declares no `pip` block still gets a PiP consistent with its look.
 */
export interface PipStyle {
  /**
   * Corner radius of the PiP frame — a number (px), a CSS length/percentage
   * string (e.g. `'18%'`, `'50%'`), or `0` for square corners. Omitted →
   * derived from {@link ThemeStyle.borderRadius} (0 stays square).
   */
  cornerRadius?: number | string;
  /**
   * Frame border. `'none'` removes it; an explicit `{ width, color }` sets it.
   * Omitted → a subtle rim in the theme's text color that reads on both light
   * and dark slides.
   */
  border?: 'none' | { width?: number | string; color?: string };
  /**
   * Drop shadow. `false` / `'none'` → no shadow; `true` (or omitted) → a soft
   * themed shadow; a string → an explicit CSS `box-shadow` value.
   */
  shadow?: boolean | string;
}

// ============================================
// Render Style
// ============================================

/**
 * Render-style algorithm preset. Controls layout tweaks, default animations,
 * transitions, and per-template behavioral hints.
 */
export interface RenderStyle {
  /** Identifier for this algorithmic approach (e.g. "documentary", "magazine") */
  name: string;
  /** Partial overrides merged onto the orientation-based LayoutHints */
  layoutOverrides?: Partial<LayoutHints>;
  /** Default entrance animation for text layers */
  defaultTextAnimation?: AnimationType;
  /** Default animation for background / image layers */
  defaultImageAnimation?: AnimationType;
  /** Whether to apply Ken Burns ambient motion to images by default */
  ambientMotion?: boolean;
  /**
   * Motion profile documents inherit from this theme (`calm` when unset).
   * Decides whether charts grow, statistics count up, diagrams build in and
   * how text enters. Documents override it with `squisq-motion` / `Doc.motion`;
   * see `schemas/Motion.ts`.
   */
  motionProfile?: MotionProfileName;
  /** Default block-to-block transition */
  defaultTransition?: { type: TransitionType; duration?: number };
  /**
   * Per-template behavioral hints. Keys are template names, values are
   * string/number/boolean maps that templates can read to vary their output.
   * `title` reads `showAccentLine`; `statHighlight`, `fullBleedQuote` and the
   * charts read `entrance`.
   */
  templateHints?: Record<string, Record<string, string | number | boolean>>;
}

// ============================================
// Theme
// ============================================

/**
 * A complete, JSON-serializable theme definition. Built-in and customizer-
 * authored themes share this exact shape.
 */
export interface Theme {
  /** Schema version. Always '1' for now. */
  schemaVersion: ThemeSchemaVersion;
  /** Unique identifier (e.g. "documentary") */
  id: string;
  /** Human-readable display name */
  name: string;
  /** Short description for theme pickers */
  description?: string;
  /**
   * Id of the theme this custom theme was derived from, if any. Recorded
   * by `compileTheme({ base })` so a customizer can re-open the theme and
   * re-inherit the base's render style / color schemes / typography.
   * Absent on built-ins.
   */
  basedOn?: string;
  /** Optional authoring seeds (customizer fills these; built-ins typically omit) */
  seedColors?: ThemeSeedColors;
  /** Color palette */
  colors: ThemeColorPalette;
  /** Typography settings */
  typography: ThemeTypography;
  /** Global visual-style knobs */
  style: ThemeStyle;
  /** Algorithmic render-style preset */
  renderStyle: RenderStyle;
  /**
   * Named color schemes for per-block color variation.
   * Templates reference these by name (e.g. "blue", "warm").
   */
  colorSchemes: Record<string, ThemeColorScheme>;
  /** Optional persistent layers baked into the theme */
  persistentLayers?: PersistentLayerConfig;
  /**
   * Optional page art direction for Page (linear) mode. When absent,
   * `resolvePageStyle`/`defaultPageStyle` derive one from the fields above,
   * so legacy themes render pages without declaring this.
   */
  pageStyle?: ThemePageStyle;
}

// ============================================
// Deep-Partial helper type
// ============================================

/**
 * Recursively makes every property optional.
 */
export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

// ============================================
// Helpers
// ============================================

/**
 * Deep-merge `source` into `target`, returning a new object.
 * Arrays are replaced wholesale (not concatenated).
 */
function deepMerge<T extends Record<string, unknown>>(target: T, source: DeepPartial<T>): T {
  const result = { ...target } as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    const srcVal = (source as Record<string, unknown>)[key];
    const tgtVal = (target as Record<string, unknown>)[key];
    if (
      srcVal !== null &&
      typeof srcVal === 'object' &&
      !Array.isArray(srcVal) &&
      tgtVal !== null &&
      typeof tgtVal === 'object' &&
      !Array.isArray(tgtVal)
    ) {
      result[key] = deepMerge(
        tgtVal as Record<string, unknown>,
        srcVal as DeepPartial<Record<string, unknown>>,
      );
    } else if (srcVal !== undefined) {
      result[key] = srcVal;
    }
  }
  return result as T;
}

const FONT_ROLES = ['titleFont', 'bodyFont', 'monoFont', 'captionFont'] as const;

/**
 * Create a new theme by deep-merging overrides onto a base theme. A font is a
 * stack id or a custom family, so an override that names one drops the other.
 * The returned theme gets its own `id` if one is provided in overrides,
 * otherwise keeps the base theme's `id` suffixed with "-custom".
 */
export function createTheme(base: Theme, overrides: DeepPartial<Theme>): Theme {
  const merged = deepMerge(
    base as unknown as Record<string, unknown>,
    overrides as DeepPartial<Record<string, unknown>>,
  ) as unknown as Theme;
  for (const role of FONT_ROLES) {
    const font = overrides.typography?.[role];
    if (!font) continue;
    const stale = 'stackId' in font ? 'custom' : 'stackId';
    merged.typography[role] = Object.fromEntries(
      Object.entries(merged.typography[role] ?? {}).filter(([key]) => key !== stale),
    ) as unknown as FontFamily;
  }
  if (!overrides.id && merged.id === base.id) {
    merged.id = `${base.id}-custom`;
  }
  if (!merged.schemaVersion) merged.schemaVersion = THEME_SCHEMA_VERSION;
  return merged;
}

// ============================================
// Surface Schemes — orthogonal to Theme
// ============================================

/**
 * A Surface Scheme is the light/dark axis, orthogonal to the editorial
 * identity of a Theme. A Theme chooses voice (serif vs sans, muted vs
 * bold, documentary vs magazine); a SurfaceScheme chooses what the paper
 * looks like. Any theme can render on either surface.
 */
export interface SurfaceScheme {
  /** Identifier — 'light', 'dark', or a custom id. */
  id: string;
  background: string;
  backgroundLight: string;
  text: string;
  textMuted: string;
}

/** Near-white paper with dark text — standard light mode. */
export const LIGHT_SURFACE: SurfaceScheme = {
  id: 'light',
  background: '#ffffff',
  backgroundLight: '#f5f5f5',
  text: '#1a1a1a',
  textMuted: '#666666',
};

/** Dark charcoal paper with light text — standard dark mode. */
export const DARK_SURFACE: SurfaceScheme = {
  id: 'dark',
  background: '#1a202c',
  backgroundLight: '#2d3748',
  text: '#f0f0f0',
  textMuted: '#a0aec0',
};

/**
 * Overlay a SurfaceScheme's surface colors onto a Theme's palette,
 * leaving everything else (primary, highlight, warning, typography,
 * style, renderStyle, colorSchemes) untouched.
 */
export function applySurface(theme: Theme, surface: SurfaceScheme): Theme {
  return {
    ...theme,
    colors: {
      ...theme.colors,
      background: surface.background,
      backgroundLight: surface.backgroundLight,
      text: surface.text,
      textMuted: surface.textMuted,
    },
  };
}

// ============================================
// Caller-owned registry — for custom themes
// ============================================

/** A caller-owned custom-theme registry for SSR tenants, tests, and embedders. */
export interface ThemeRegistry {
  register(theme: Theme): void;
  unregister(id: string): boolean;
  get(id: string): Theme | undefined;
  list(): Theme[];
}

function validatedThemeSnapshot(theme: Theme): Theme {
  const result = validateTheme(theme);
  if (!result.valid || !result.theme) {
    const details = result.errors
      .slice(0, 5)
      .map((error) => `${error.path || '<root>'}: ${error.message}`)
      .join('; ');
    throw new TypeError(`Cannot register invalid theme: ${details}`);
  }
  return cloneAndFreezeData(result.theme);
}

/**
 * Create a registry whose state is owned by the caller rather than the
 * process. Registered values are validated and stored as deeply frozen
 * snapshots, so later caller mutation cannot alter resolution behavior.
 */
export function createThemeRegistry(initialThemes: readonly Theme[] = []): ThemeRegistry {
  const themes = new Map<string, Theme>();
  const registry: ThemeRegistry = {
    register(theme): void {
      const snapshot = validatedThemeSnapshot(theme);
      themes.set(snapshot.id, snapshot);
    },
    unregister(id): boolean {
      return themes.delete(id);
    },
    get(id): Theme | undefined {
      return themes.get(id);
    },
    list(): Theme[] {
      return Array.from(themes.values());
    },
  };
  for (const theme of initialThemes) registry.register(theme);
  return Object.freeze(registry);
}
