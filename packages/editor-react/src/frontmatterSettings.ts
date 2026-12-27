import {
  COVER_SLIDE_FRONTMATTER_KEYS,
  DASHBOARD_FRONTMATTER_KEYS,
  DEFAULT_COVER_SLIDE_SETTINGS,
  DEFAULT_DASHBOARD_SETTINGS,
} from '@bendyline/squisq/doc';
import { PROOF_FRONTMATTER_KEYS } from '@bendyline/squisq/proof';

/** Canonical and legacy keys for frontmatter settings managed by the editor. */
export const FRONTMATTER_SETTING_KEYS = {
  theme: { canonical: 'squisq-theme', legacy: ['themeId', 'theme'] as const },
  transform: { canonical: 'squisq-transform', legacy: 'transform-style' as const },
  captions: { canonical: 'squisq-captions', legacy: 'caption-style' as const },
  coverSlide: COVER_SLIDE_FRONTMATTER_KEYS.enabled,
  coverTemplate: COVER_SLIDE_FRONTMATTER_KEYS.template,
  coverDuration: COVER_SLIDE_FRONTMATTER_KEYS.duration,
  coverPlayback: COVER_SLIDE_FRONTMATTER_KEYS.playback,
  videoLoop: { canonical: 'squisq-video-loop', legacy: 'video-loop' as const },
  videoPresentation: {
    canonical: 'squisq-video-presentation',
    legacy: 'video-presentation' as const,
  },
  pipSize: { canonical: 'squisq-pip-size', legacy: 'pip-size' as const },
  pipShape: { canonical: 'squisq-pip-shape', legacy: 'pip-shape' as const },
  pipPosition: { canonical: 'squisq-pip-position', legacy: 'pip-position' as const },
  dashboardLayout: DASHBOARD_FRONTMATTER_KEYS.layout,
  dashboardTitle: DASHBOARD_FRONTMATTER_KEYS.showTitle,
  dashboardStyle: DASHBOARD_FRONTMATTER_KEYS.style,
  proofing: PROOF_FRONTMATTER_KEYS.enabled,
  proofDialect: PROOF_FRONTMATTER_KEYS.dialect,
} as const;

/**
 * Settings the editor reads from frontmatter but never writes: choosing a
 * display mode or stage shape in the Use view lasts for the session only.
 * They have no `squisq-` spelling.
 */
export const FRONTMATTER_EDITOR_KEYS = {
  /** Which display mode the Use view opens in. */
  displayMode: 'display-mode',
  /** The stage shape for slides, video and dashboards. */
  renderAs: 'document-render-as',
} as const;

/** Runtime defaults whose equivalent frontmatter entries can be omitted. */
export const FRONTMATTER_SETTING_DEFAULTS = {
  theme: 'standard',
  transform: '',
  captions: 'standard',
  coverSlide: DEFAULT_COVER_SLIDE_SETTINGS.enabled,
  coverTemplate: DEFAULT_COVER_SLIDE_SETTINGS.template,
  coverDuration: DEFAULT_COVER_SLIDE_SETTINGS.duration,
  coverPlayback: DEFAULT_COVER_SLIDE_SETTINGS.playback,
  videoLoop: false,
  videoPresentation: 'background',
  pipSize: 'small',
  pipShape: 'square',
  pipPosition: 'bottom-right',
  dashboardLayout: DEFAULT_DASHBOARD_SETTINGS.layout,
  dashboardTitle: DEFAULT_DASHBOARD_SETTINGS.showTitle,
  dashboardStyle: DEFAULT_DASHBOARD_SETTINGS.style,
} as const;

/**
 * A frontmatter value as the text it reads as. `title: 2024` parses to a
 * number and `title: true` to a boolean; lists and nested values are not text.
 */
export function frontmatterText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined;
}

/** Return `null` when a setting matches its runtime default so writers remove it. */
export function omitFrontmatterDefault<T extends string | number | boolean>(
  value: T,
  defaultValue: T,
): T | null {
  return value === defaultValue ? null : value;
}

/**
 * The `squisq-theme` value a theme choice persists (`null` removes the key).
 *
 * `''` means "no theme of its own" and always removes the key. Without a
 * host default theme the built-in default (`standard`) is removed too — the
 * historical behavior, since an absent key renders as `standard` anyway.
 * With a host default an absent key inherits THAT theme, so every concrete
 * choice — `standard` included — is written to pin the document to it.
 */
export function themeFrontmatterValue(themeId: string, hasHostDefault: boolean): string | null {
  if (!themeId) return null;
  return hasHostDefault
    ? themeId
    : omitFrontmatterDefault<string>(themeId, FRONTMATTER_SETTING_DEFAULTS.theme);
}
