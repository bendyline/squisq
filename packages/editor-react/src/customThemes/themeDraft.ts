/**
 * themeDraft — the editable subset of the Theme schema, shared by the
 * ThemeCustomizerPanel popover and the CustomThemeDialog.
 *
 * A `Draft` mirrors the handful of fields a user actually edits (name, seed
 * colors, N accents, fonts, style presets, and a base theme to inherit from).
 * `compileDraft` turns it into a full validated `Theme` via `compileTheme`;
 * everything the draft doesn't mention stays as it is in the theme being edited,
 * and in a new theme comes from the chosen base (or the compiler's neutral
 * STARTER_THEME when no base is picked).
 */

import type {
  Theme,
  FontFamily,
  ImageTreatment,
  ThemeSeedColors,
  ThemeColorScheme,
} from '@bendyline/squisq/schemas';
import {
  accentToColorScheme,
  compileTheme,
  deriveColorPalette,
  isHex,
  resolveTheme,
} from '@bendyline/squisq/schemas';

// ── Preset → schema-value tables ────────────────────────────────────

export const BORDER_RADIUS_PRESETS = {
  sharp: 0,
  soft: 6,
  rounded: 16,
} as const;
export type BorderRadiusPreset = keyof typeof BORDER_RADIUS_PRESETS;

export const ANIMATION_SPEED_PRESETS = {
  static: 0,
  subtle: 1.4,
  normal: 1.0,
  expressive: 0.7,
} as const;
export type AnimationSpeedPreset = keyof typeof ANIMATION_SPEED_PRESETS;

export const TEXT_SHADOW_PRESETS = {
  off: false,
  on: true,
} as const;
export type TextShadowPreset = keyof typeof TEXT_SHADOW_PRESETS;

export const CONTRAST_PRESETS = ['subtle', 'balanced', 'high'] as const;
export type ContrastPreset = (typeof CONTRAST_PRESETS)[number];

export const IMAGE_TREATMENT_PRESETS = ['none', 'mono', 'duotone', 'warm', 'cool'] as const;
export type ImageTreatmentPreset = (typeof IMAGE_TREATMENT_PRESETS)[number];

export const FALLBACK_OPTIONS = ['sans-serif', 'serif', 'monospace', 'system-ui'] as const;
export type FallbackOption = (typeof FALLBACK_OPTIONS)[number];

// ── Draft state — reflects the editable subset of the schema ────────

export interface CustomFontInput {
  kind: 'curated' | 'custom';
  stackId?: string;
  customName?: string;
  customFallback?: FallbackOption;
}

/** One editable accent: a color plus the colorScheme key it maps to. */
export interface AccentInput {
  key: string;
  color: string;
  /** The scheme this accent came from, kept as it is until `color` changes. */
  scheme?: ThemeColorScheme;
}

export interface Draft {
  name: string;
  /** Id of the base theme this draft inherits render style / layout from. */
  baseId?: string;
  seeds: ThemeSeedColors;
  /** The "N accents" — each becomes a `colorSchemes` entry. */
  accents: AccentInput[];
  /** True when `accents` is the theme's own list; false inherits the base's schemes. */
  accentsEdited: boolean;
  titleFont: CustomFontInput;
  bodyFont: CustomFontInput;
  borderRadius: BorderRadiusPreset;
  animationSpeed: AnimationSpeedPreset;
  textShadow: TextShadowPreset;
  contrast: ContrastPreset;
  imageTreatment: ImageTreatmentPreset;
  /** The theme's own grade, whose strength and color are kept until another one is chosen. */
  savedImageTreatment?: ImageTreatment;
}

export const DEFAULT_DRAFT: Draft = {
  name: 'My Theme',
  seeds: {
    primary: '#3182ce',
    secondary: '#4a5568',
    accent: '#63b3ed',
    background: '#1a202c',
    text: '#f7fafc',
  },
  accents: [],
  accentsEdited: false,
  titleFont: { kind: 'curated', stackId: 'system-serif' },
  bodyFont: { kind: 'curated', stackId: 'system-sans' },
  borderRadius: 'soft',
  animationSpeed: 'normal',
  textShadow: 'on',
  contrast: 'balanced',
  imageTreatment: 'none',
};

function findRadiusPreset(value: number | undefined): BorderRadiusPreset {
  if (value === undefined) return 'soft';
  let best: BorderRadiusPreset = 'soft';
  let bestDist = Infinity;
  (Object.entries(BORDER_RADIUS_PRESETS) as [BorderRadiusPreset, number][]).forEach(([k, v]) => {
    const d = Math.abs(v - value);
    if (d < bestDist) {
      best = k;
      bestDist = d;
    }
  });
  return best;
}

function findAnimationPreset(value: number | undefined): AnimationSpeedPreset {
  if (value === undefined || value === 0) return value === 0 ? 'static' : 'normal';
  let best: AnimationSpeedPreset = 'normal';
  let bestDist = Infinity;
  (Object.entries(ANIMATION_SPEED_PRESETS) as [AnimationSpeedPreset, number][]).forEach(
    ([k, v]) => {
      if (v === 0) return; // 'static' handled above
      const d = Math.abs(v - value);
      if (d < bestDist) {
        best = k;
        bestDist = d;
      }
    },
  );
  return best;
}

function fontFamilyToInput(f: FontFamily | undefined, fallbackStackId: string): CustomFontInput {
  if (!f) return { kind: 'curated', stackId: fallbackStackId };
  if ('stackId' in f) return { kind: 'curated', stackId: f.stackId };
  if ('custom' in f)
    return {
      kind: 'custom',
      customName: f.custom.name,
      customFallback: f.custom.fallback,
    };
  return { kind: 'curated', stackId: fallbackStackId };
}

function inputToFontFamily(input: CustomFontInput): FontFamily {
  if (input.kind === 'curated') {
    return { stackId: input.stackId ?? 'system-sans' };
  }
  return {
    custom: {
      name: input.customName ?? 'Sans',
      fallback: input.customFallback ?? 'sans-serif',
    },
  };
}

/** Read a theme's per-block color schemes back into the editable accent list. */
export function accentsFromTheme(theme: Theme | null): AccentInput[] {
  if (!theme) return [];
  return Object.entries(theme.colorSchemes).map(([key, scheme]) => ({
    key,
    color: scheme.accent,
    scheme,
  }));
}

/**
 * Expand one accent color into a full `{bg, text, accent}` color scheme.
 * Delegates to core's `accentToColorScheme` so file-import theme inference
 * and the editor's accent list derive identical schemes.
 */
export function schemeFromAccent(accent: string): ThemeColorScheme {
  return accentToColorScheme(accent);
}

/** The accent seed `contrast` gives: the further off the primary color, the higher it is. */
function contrastAccent(seeds: ThemeSeedColors, contrast: ContrastPreset): string {
  return deriveColorPalette({ ...seeds, accent: undefined }, {}, { contrast }).highlight;
}

/**
 * Choose a contrast preset. It acts on the accent seed, and a draft always has
 * one, so the choice is written there, where a saved theme keeps it.
 */
export function withContrast(draft: Draft, contrast: ContrastPreset): Draft {
  if (!isHex(draft.seeds.primary)) return { ...draft, contrast };
  return {
    ...draft,
    contrast,
    seeds: { ...draft.seeds, accent: contrastAccent(draft.seeds, contrast) },
  };
}

/** The preset that gives a theme's accent; a color picked by hand reads as balanced. */
function contrastFromAccent(seeds: ThemeSeedColors, accent: string): ContrastPreset {
  const presets: ContrastPreset[] = ['balanced', 'subtle', 'high'];
  return presets.find((preset) => contrastAccent(seeds, preset) === accent) ?? 'balanced';
}

export function themeToDraft(theme: Theme | null): Draft {
  if (!theme) return { ...DEFAULT_DRAFT };
  const seeds: ThemeSeedColors = theme.seedColors ?? {
    primary: theme.colors.primary,
    secondary: theme.colors.secondary,
    accent: theme.colors.highlight,
    background: theme.colors.background,
    text: theme.colors.text,
  };
  return {
    name: theme.name,
    baseId: theme.basedOn,
    seeds: {
      primary: seeds.primary,
      secondary: seeds.secondary,
      accent: seeds.accent,
      background: seeds.background,
      text: seeds.text,
    },
    accents: accentsFromTheme(theme),
    // The theme's own accents, not its base's, so they survive a re-save.
    accentsEdited: true,
    titleFont: fontFamilyToInput(theme.typography.titleFont, 'system-serif'),
    bodyFont: fontFamilyToInput(theme.typography.bodyFont, 'system-sans'),
    borderRadius: findRadiusPreset(theme.style.borderRadius),
    animationSpeed: findAnimationPreset(theme.style.animationSpeed),
    textShadow: theme.style.textShadow === false ? 'off' : 'on',
    contrast: contrastFromAccent(seeds, seeds.accent ?? theme.colors.highlight),
    imageTreatment: theme.style.imageTreatment?.type ?? 'none',
    savedImageTreatment: theme.style.imageTreatment,
  };
}

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'custom'
  );
}

/** `id`, or `id-2`, `id-3`… when another theme already uses it. */
function uniqueId(id: string, taken: readonly string[]): string {
  let candidate = id;
  for (let n = 2; taken.includes(candidate); n++) candidate = `${id}-${n}`;
  return candidate;
}

/**
 * Why `draft` cannot be saved, in words for the user, or null when it can.
 * `accentLabel` is what the form calls the accent seed color.
 */
export function draftProblem(draft: Draft, accentLabel: string): string | null {
  if (!draft.name.trim()) return 'Give the theme a name.';
  const fonts: [string, CustomFontInput][] = [
    ['heading', draft.titleFont],
    ['body', draft.bodyFont],
  ];
  for (const [label, font] of fonts) {
    if (font.kind === 'custom' && !font.customName?.trim()) return `Name the ${label} font.`;
  }
  const colors: [string, string | undefined][] = [
    ['Primary', draft.seeds.primary],
    ['Secondary', draft.seeds.secondary],
    [accentLabel, draft.seeds.accent],
    ['Background', draft.seeds.background],
    ['Text', draft.seeds.text],
    ...(draft.accentsEdited ? draft.accents : []).map((a, i): [string, string] => [
      `Accent ${i + 1}`,
      a.color,
    ]),
  ];
  for (const [label, color] of colors) {
    if (color === undefined || isHex(color)) continue;
    const found = color ? `"${color}" is not a color` : 'the color is empty';
    return `${label}: ${found}. Use a hex value such as #3182ce.`;
  }
  return null;
}

/**
 * Draft patch from a theme inferred from an imported office file: name,
 * seeds, accents (marked authored so the file's schemes survive a re-save),
 * and fonts. Deliberately leaves `baseId` and the style presets untouched —
 * the user's in-progress choices there aren't the file's to overwrite.
 */
export function draftPatchFromImportedTheme(theme: Theme): Partial<Draft> {
  const d = themeToDraft(theme);
  return {
    name: d.name,
    seeds: d.seeds,
    accents: d.accents,
    accentsEdited: d.accents.length > 0,
    titleFont: d.titleFont,
    bodyFont: d.bodyFont,
  };
}

export interface CompileDraftOptions {
  /** The theme being edited. It keeps its id and everything the draft did not change. */
  edited?: Theme | null;
  /** Ids of the other custom themes; a new theme's id is made different from all of them. */
  takenIds?: readonly string[];
}

/** The grade to write, or undefined when there is none and the base has none to turn off. */
function compiledImageTreatment(draft: Draft, base: Theme | undefined): ImageTreatment | undefined {
  const inherited = base?.style.imageTreatment;
  const type = draft.imageTreatment;
  const known = [draft.savedImageTreatment, inherited].find((t) => t?.type === type);
  if (known || (type === 'none' && !inherited)) return known;
  return type === 'none' ? { type } : { type, strength: 0.5 };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` with the differences between `before` and `after` applied, and no others. */
function withChanges(value: unknown, before: unknown, after: unknown): unknown {
  if (JSON.stringify(before) === JSON.stringify(after)) return value;
  if (!isRecord(value) || !isRecord(before) || !isRecord(after)) return after;
  const result = { ...value };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const next = withChanges(value[key], before[key], after[key]);
    if (next === undefined) delete result[key];
    else result[key] = next;
  }
  return result;
}

/** Compile a `Draft` into a full validated `Theme`. */
export function compileDraft(
  draft: Draft,
  { edited, takenIds = [] }: CompileDraftOptions = {},
): Theme {
  const id = edited?.id.startsWith('custom-')
    ? edited.id
    : uniqueId(`custom-${slugify(draft.name)}`, takenIds);
  const theme = compileWithId(draft, id);
  if (!edited) return theme;
  const unchanged = compileWithId(themeToDraft(edited), id);
  return { ...(withChanges(edited, unchanged, theme) as Theme), id };
}

/**
 * Colors derive from the seed colors; the accent list (when edited) replaces
 * `colorSchemes` wholesale; everything else comes from the base theme.
 */
function compileWithId(draft: Draft, id: string): Theme {
  const base = draft.baseId ? resolveTheme(draft.baseId) : undefined;
  const colorSchemes = draft.accentsEdited
    ? Object.fromEntries(
        draft.accents.map((a) => [
          a.key,
          a.scheme?.accent === a.color ? a.scheme : schemeFromAccent(a.color),
        ]),
      )
    : undefined;

  const imageTreatment = compiledImageTreatment(draft, base);

  return compileTheme(
    {
      id,
      name: draft.name,
      seedColors: draft.seeds,
      typography: {
        titleFont: inputToFontFamily(draft.titleFont),
        bodyFont: inputToFontFamily(draft.bodyFont),
      },
      style: {
        borderRadius: BORDER_RADIUS_PRESETS[draft.borderRadius],
        animationSpeed: ANIMATION_SPEED_PRESETS[draft.animationSpeed],
        textShadow: TEXT_SHADOW_PRESETS[draft.textShadow],
        ...(imageTreatment ? { imageTreatment } : {}),
      },
      ...(colorSchemes ? { colorSchemes } : {}),
    },
    { contrast: draft.contrast, base },
  );
}

/** Add a fresh accent slot, under a key no other accent uses, with a sensible starting color. */
export function nextAccent(accents: AccentInput[]): AccentInput {
  let n = accents.length + 1;
  while (accents.some((a) => a.key === `accent${n}`)) n++;
  return { key: `accent${n}`, color: '#63b3ed' };
}
