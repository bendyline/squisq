/**
 * Font Stacks
 *
 * Curated registry of font families used by built-in themes and offered in
 * the theme customizer. Each stack has a stable `id` (referenced by JSON
 * theme files via `{ stackId }`) and a CSS `family` string that resolves
 * to the actual font when rendered.
 *
 * Themes never carry raw CSS font strings — they reference a `stackId` or
 * specify a `{ custom: { name, fallback } }` form, both of which resolve
 * here at render time.
 */

import type { FontFamily, FontFamilyKind } from './Theme.js';

export interface FontStack {
  /** Stable identifier referenced by Theme JSON. */
  id: string;
  /** Display label for pickers. */
  label: string;
  /** Full CSS font-family string with safe fallbacks. */
  family: string;
  /** Categorical bucket for the picker UI. */
  kind: FontFamilyKind;
  /**
   * Google Fonts family name, when this stack is served by Google Fonts.
   * Used by exports that bundle a `<link>` to fonts.googleapis.com so the
   * face renders correctly even when the host page doesn't preload it.
   * Omit (or set to undefined) for purely system stacks.
   */
  googleFontFamily?: string;
}

/** All curated stacks, in the order they should appear in pickers. */
export const AVAILABLE_FONT_STACKS: FontStack[] = [
  // System defaults
  {
    id: 'system-sans',
    label: 'System Sans',
    family: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    kind: 'sans',
  },
  {
    id: 'system-serif',
    label: 'System Serif',
    family: 'Georgia, "Times New Roman", serif',
    kind: 'serif',
  },
  {
    id: 'system-mono',
    label: 'System Mono',
    family: 'Consolas, "Courier New", monospace',
    kind: 'mono',
  },
  {
    // The face of letters, contracts and government forms. The two that stand
    // in where it is missing have the same widths, so lines break alike.
    id: 'times',
    label: 'Times New Roman',
    family: '"Times New Roman", Tinos, "Liberation Serif", Times, serif',
    kind: 'serif',
  },
  // Curated Google Fonts
  {
    id: 'inter',
    label: 'Inter',
    family: '"Inter", "Segoe UI", Roboto, sans-serif',
    kind: 'sans',
    googleFontFamily: 'Inter',
  },
  {
    id: 'ibm-plex-sans',
    label: 'IBM Plex Sans',
    family: '"IBM Plex Sans", "Segoe UI", Roboto, sans-serif',
    kind: 'sans',
    googleFontFamily: 'IBM Plex Sans',
  },
  {
    id: 'roboto',
    label: 'Roboto',
    family: '"Roboto", "Segoe UI", Arial, sans-serif',
    kind: 'sans',
    googleFontFamily: 'Roboto',
  },
  {
    id: 'dm-sans',
    label: 'DM Sans',
    family: '"DM Sans", "Segoe UI", Roboto, sans-serif',
    kind: 'sans',
    googleFontFamily: 'DM Sans',
  },
  {
    // PT Serif's companion sans (same designers, shared proportions); also a macOS system font.
    id: 'pt-sans',
    label: 'PT Sans',
    family: '"PT Sans", "Helvetica Neue", Arial, sans-serif',
    kind: 'sans',
    googleFontFamily: 'PT Sans',
  },
  {
    id: 'oswald',
    label: 'Oswald',
    // Condensed grotesques make a far better stand-in for Oswald than
    // Impact/Arial Black, whose extreme weight distorts every layout
    // tuned for the real face.
    family: '"Oswald", "Arial Narrow", "Helvetica Neue Condensed", "Roboto Condensed", sans-serif',
    kind: 'display',
    googleFontFamily: 'Oswald',
  },
  {
    id: 'playfair',
    label: 'Playfair Display',
    family: '"Playfair Display", Georgia, serif',
    kind: 'serif',
    googleFontFamily: 'Playfair Display',
  },
  {
    id: 'source-serif',
    label: 'Source Serif',
    family: '"Source Serif 4", "PT Serif", Georgia, serif',
    kind: 'serif',
    googleFontFamily: 'Source Serif 4',
  },
  {
    id: 'merriweather',
    label: 'Merriweather',
    family: '"Merriweather", Georgia, serif',
    kind: 'serif',
    googleFontFamily: 'Merriweather',
  },
  {
    id: 'lora',
    label: 'Lora',
    family: '"Lora", "Merriweather", Georgia, serif',
    kind: 'serif',
    googleFontFamily: 'Lora',
  },
  {
    id: 'pt-serif',
    label: 'PT Serif',
    family: '"PT Serif", Georgia, serif',
    kind: 'serif',
    googleFontFamily: 'PT Serif',
  },
  {
    id: 'crimson',
    label: 'Crimson Text',
    family: '"Crimson Text", Georgia, serif',
    kind: 'serif',
    googleFontFamily: 'Crimson Text',
  },
  {
    id: 'cormorant',
    label: 'Cormorant Garamond',
    family: '"Cormorant Garamond", Garamond, Georgia, serif',
    kind: 'serif',
    googleFontFamily: 'Cormorant Garamond',
  },
  {
    id: 'dm-serif',
    label: 'DM Serif Display',
    family: '"DM Serif Display", Georgia, serif',
    kind: 'display',
    googleFontFamily: 'DM Serif Display',
  },
  {
    id: 'jetbrains-mono',
    label: 'JetBrains Mono',
    family: '"JetBrains Mono", "Fira Code", Consolas, monospace',
    kind: 'mono',
    googleFontFamily: 'JetBrains Mono',
  },
  // Themed system stacks with emoji fallbacks (used by gezellig)
  {
    id: 'system-sans-emoji',
    label: 'System Sans + Emoji',
    family:
      'system-ui, -apple-system, "Segoe UI", Roboto, "OpenMoji Color", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif',
    kind: 'sans',
  },
  {
    id: 'system-serif-emoji',
    label: 'System Serif + Emoji',
    family:
      'Georgia, "Times New Roman", "OpenMoji Color", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", serif',
    kind: 'serif',
  },
];

const STACKS_BY_ID = new Map(AVAILABLE_FONT_STACKS.map((s) => [s.id, s]));

/** Look up a stack by id. Returns undefined if not registered. */
export function getFontStack(id: string): FontStack | undefined {
  return STACKS_BY_ID.get(id);
}

/** Fallback CSS family per kind, for tools that need one. */
export const FONT_FALLBACKS: Record<FontFamilyKind, string> = {
  sans: 'system-ui, sans-serif',
  serif: 'Georgia, serif',
  mono: 'Consolas, monospace',
  display: '"Arial Narrow", "Helvetica Neue", Arial, sans-serif',
};

/**
 * Resolve a `FontFamily` reference (or legacy raw string) to a CSS family string.
 * Used by `getThemeFont` at render time. Never returns an empty string —
 * unrecognized stackIds fall back to the requested role's default.
 */
export function resolveFontFamily(
  family: FontFamily | string | undefined,
  roleFallback: string,
): string {
  if (!family) return roleFallback;
  if (typeof family === 'string') return family;
  if ('stackId' in family) {
    const stack = STACKS_BY_ID.get(family.stackId);
    return stack ? stack.family : roleFallback;
  }
  if ('custom' in family) {
    const { name, fallback } = family.custom;
    const fb =
      fallback === 'serif'
        ? 'Georgia, serif'
        : fallback === 'monospace'
          ? 'Consolas, monospace'
          : 'system-ui, sans-serif';
    // Always quote caller-owned family names. Besides preserving punctuation,
    // this prevents a custom name from terminating the font-family value and
    // injecting additional declarations. CSS string escapes are deliberately
    // ASCII-only so the result is safe in both style properties and generated
    // stylesheet text.
    const safeName = `"${name
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/[\n\r\f]/g, (ch) => `\\${ch.codePointAt(0)!.toString(16)} `)
      .replace(/</g, '\\3c ')}"`;
    return `${safeName}, ${fb}`;
  }
  return roleFallback;
}

/** Convenience: quick `{ stackId }` factory for code that constructs themes. */
export function fontStack(id: string): FontFamily {
  return { stackId: id };
}

/**
 * Build a `https://fonts.googleapis.com/css2?...` URL that loads the
 * subset of supplied `FontFamily` references that are served by Google
 * Fonts. Returns `null` when nothing in the list needs Google hosting
 * (system stacks, custom fonts, or unknown stack ids) — callers can use
 * that to skip emitting a `<link>` entirely.
 *
 * The URL requests regular + bold (400/700) for each family, which is
 * what the templates use. `display=swap` keeps the fallback visible
 * while the web font streams in.
 */
export function buildGoogleFontsUrl(families: Array<FontFamily | undefined>): string | null {
  const names = new Set<string>();
  for (const f of families) {
    if (!f || typeof f === 'string') continue;
    if ('stackId' in f) {
      const stack = STACKS_BY_ID.get(f.stackId);
      if (stack?.googleFontFamily) names.add(stack.googleFontFamily);
    }
  }
  if (names.size === 0) return null;
  // css2 syntax: ?family=Name+With+Spaces:wght@400;700&family=Other:wght@400;700&display=swap
  const params = Array.from(names)
    .sort()
    .map((name) => `family=${encodeURIComponent(name).replace(/%20/g, '+')}:wght@400;700`)
    .join('&');
  return `https://fonts.googleapis.com/css2?${params}&display=swap`;
}

// ── Arbitrary font-name matching ─────────────────────────────────────
//
// Used by file-import theme inference (OOXML fontScheme → FontFamily):
// a typeface name from an office document either matches a curated stack
// or becomes a `{ custom }` reference that preserves the original face.

/** Normalize a raw typeface name for lookup: trim, unquote, lowercase, collapse whitespace. */
function normalizeFontName(name: string): string {
  return name
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Normalized name → stackId. Seeded from every stack's label and Google
 * Fonts family name, plus explicit aliases for common variants and the
 * web-safe faces that already anchor the system stacks' CSS families.
 */
const STACK_NAME_ALIASES: ReadonlyMap<string, string> = (() => {
  const aliases: Record<string, string> = {};
  for (const stack of AVAILABLE_FONT_STACKS) {
    aliases[normalizeFontName(stack.label)] = stack.id;
    if (stack.googleFontFamily) aliases[normalizeFontName(stack.googleFontFamily)] = stack.id;
  }
  Object.assign(aliases, {
    playfair: 'playfair',
    'source serif pro': 'source-serif',
    'crimson pro': 'crimson',
    cormorant: 'cormorant',
    georgia: 'system-serif',
    times: 'times',
    tinos: 'times',
    'liberation serif': 'times',
    consolas: 'system-mono',
    'courier new': 'system-mono',
    courier: 'system-mono',
    'segoe ui': 'system-sans',
    'system-ui': 'system-sans',
  });
  return new Map(Object.entries(aliases));
})();

const MONO_NAME_RE =
  /\b(mono|monospace|consolas|courier|menlo|inconsolata|cascadia|fira code|source code|code)\b/;
const SERIF_NAME_RE =
  /\b(georgia|times|garamond|cambria|caslon|baskerville|bodoni|didot|palatino|book antiqua|goudy|minion|charter|constantia|century schoolbook|antiqua|roman)\b/;

/**
 * Guess the structured fallback bucket for an arbitrary typeface name.
 * Deliberately never guesses `system-ui` — a wrong serif/sans guess is
 * recoverable in the customizer; `system-ui` erases the signal entirely.
 */
export function guessFontFallback(
  name: string,
): 'serif' | 'sans-serif' | 'monospace' | 'system-ui' {
  const n = normalizeFontName(name);
  if (MONO_NAME_RE.test(n)) return 'monospace';
  if ((n.includes('serif') && !n.includes('sans')) || SERIF_NAME_RE.test(n)) return 'serif';
  return 'sans-serif';
}

/**
 * Map an arbitrary typeface name (e.g. from an imported office document's
 * fontScheme) to a `FontFamily`: a curated `{ stackId }` when the name
 * matches a known stack, else `{ custom }` preserving the original name
 * (original casing, quotes stripped) with a heuristic fallback bucket.
 * Empty/blank names resolve to the system sans stack.
 */
export function matchFontFamily(name: string): FontFamily {
  const normalized = normalizeFontName(name);
  if (!normalized) return { stackId: 'system-sans' };
  const stackId = STACK_NAME_ALIASES.get(normalized);
  if (stackId) return { stackId };
  const displayName = name.trim().replace(/^["']+|["']+$/g, '');
  return { custom: { name: displayName, fallback: guessFontFallback(name) } };
}
