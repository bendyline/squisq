/**
 * Theme Utilities
 *
 * Template-facing helpers that read from the Theme object on the
 * TemplateContext. Templates call these instead of hard-coding style
 * decisions, so the same template code adapts to any theme.
 */

import type { TemplateContext } from '../../schemas/BlockTemplates.js';
import type { ThemeColorScheme, RenderStyle } from '../../schemas/Theme.js';
import type { Animation, AnimationType, ImageTreatment } from '../../schemas/Doc.js';
import { MOTION_PROFILES, type MotionProfile } from '../../schemas/Motion.js';
import { resolveFontFamily } from '../../schemas/fontStacks.js';
import { themeTextMarginPct, titleTypeScale } from '../../schemas/LayoutStrategy.js';
import { ownEntry } from './ownEntry.js';
import {
  hexToOklch,
  oklchDarken,
  oklchToHex,
  relativeLuminance,
  withAlpha,
} from '../../schemas/colorUtils.js';

/** Fallback color scheme when a name is not found in the theme. */
const FALLBACK_COLOR_SCHEME: ThemeColorScheme = {
  bg: '#1a365d',
  text: '#63b3ed',
  accent: '#90cdf4',
};

/**
 * Resolve a named color scheme from the theme, with a safe fallback.
 */
export function resolveColorScheme(
  context: TemplateContext,
  name: string | undefined,
): ThemeColorScheme {
  const schemes = context.theme.colorSchemes;
  const named = name && ownEntry(schemes, name);
  if (named) return named;
  // Fall back to first defined scheme, then hard fallback
  const keys = Object.keys(schemes);
  if (keys.length > 0) return schemes[keys[0]];
  return FALLBACK_COLOR_SCHEME;
}

/** Safe system font fallbacks. */
const FALLBACK_BODY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const FALLBACK_TITLE = 'Georgia, "Times New Roman", serif';
const FALLBACK_MONO = 'Consolas, "Courier New", monospace';

/**
 * Get the theme font family for a given role, resolved to a CSS string.
 * Templates call this to set `fontFamily` on text layers.
 *
 * Theme fields are structured `FontFamily` references (`{ stackId }` or
 * `{ custom: { name, fallback } }`); this helper resolves them to a
 * CSS font-family string with safe fallbacks.
 */
export function getThemeFont(context: TemplateContext, role: 'title' | 'body' | 'mono'): string {
  const { typography } = context.theme;
  switch (role) {
    case 'title':
      return resolveFontFamily(typography.titleFont, FALLBACK_TITLE);
    case 'body':
      return resolveFontFamily(typography.bodyFont, FALLBACK_BODY);
    case 'mono':
      return resolveFontFamily(typography.monoFont, FALLBACK_MONO);
  }
}

/**
 * Calculate a theme-aware scaled font size.
 * Applies the theme's typography scale multipliers on top of the
 * viewport-based font scale from LayoutStrategy.
 *
 * @param basePx  Base font size designed for 1920×1080
 * @param context Template context (includes fontScale, layout, theme)
 * @param isTitle Whether this is title text (uses titleScale) or body (bodyScale)
 */
export function themedFontSize(
  basePx: number,
  context: TemplateContext,
  isTitle: boolean = false,
): number {
  const { fontScale, layout, theme } = context;

  // Base scale from viewport + orientation
  const layoutScale = isTitle ? titleTypeScale(basePx, layout) : layout.bodyScale;

  // Theme multiplier (defaults to 1.0 when not set)
  const themeScale = isTitle
    ? (theme.typography.titleScale ?? 1.0)
    : (theme.typography.bodyScale ?? 1.0);

  return Math.round(basePx * fontScale * layoutScale * themeScale);
}

/** Size of a caption over a picture, a clip or a map: body text by the layout's `captionScale`. */
export function captionFontSize(basePx: number, context: TemplateContext): number {
  return Math.round(themedFontSize(basePx, context) * context.layout.captionScale);
}

/**
 * The margin between a slide's sides and its text, in percent of the width:
 * the theme's `style.blockPadding`, else the template's `own`.
 */
export function textMarginPct(context: TemplateContext, own: number): number {
  return themeTextMarginPct(context.theme) ?? own;
}

// ============================================
// Animation Helpers
// ============================================

/**
 * Scale an animation duration by the theme's animationSpeed multiplier.
 * A speed of 1.0 returns the base duration unchanged.
 */
export function scaleAnimationDuration(baseDuration: number, context: TemplateContext): number {
  const speed = context.theme.style.animationSpeed ?? 1.0;
  return baseDuration * speed;
}

/**
 * Get the theme's default animation type for a layer kind.
 * Returns `undefined` when the theme doesn't specify one (template picks its own).
 */
export function getDefaultAnimation(
  context: TemplateContext,
  layerType: 'text' | 'image',
): AnimationType | undefined {
  const rs: RenderStyle = context.theme.renderStyle;
  return layerType === 'text' ? rs.defaultTextAnimation : rs.defaultImageAnimation;
}

/**
 * Theme-aware entrance animation for a template layer.
 *
 * The theme's `renderStyle.defaultTextAnimation` / `defaultImageAnimation`
 * overrides the entrance *type*; the template keeps its authored duration,
 * delay, and stagger. Templates opt in per layer:
 *
 * ```ts
 * animation: themedEntrance(context, 'text', { type: 'fadeIn', duration: 2 })
 * ```
 *
 * `slowZoom` is excluded — it's an ambient treatment handled by the
 * `applyRenderStyleToLayers` post-pass, not an entrance.
 */
export function themedEntrance(
  context: TemplateContext,
  layerType: 'text' | 'image',
  fallback: Animation,
): Animation {
  const type = getDefaultAnimation(context, layerType);
  if (!type || type === 'slowZoom' || type === fallback.type) return fallback;
  return { ...fallback, type };
}

// ============================================
// Motion Profile Helpers
// ============================================

/** The motion profile in force for this block. A context without one behaves as `calm`. */
export function getMotionProfile(context: TemplateContext): MotionProfile {
  return context.motion ?? MOTION_PROFILES.calm;
}

/**
 * Profile-aware entrance for a text or caption layer.
 *
 * Under `calm` the `themedEntrance` result is returned as is: the fallback
 * object itself, unless the theme sets another type. Other profiles, and a
 * `calm` whose `textEntrance` is overridden, swap in their entrance type, duration and easing while keeping the
 * template's authored delay (scaled by the profile's `delayScale`), so
 * staggers survive. The theme's `defaultTextAnimation` still applies first
 * through `themedEntrance`, and a `typewriter` theme keeps its typewriter.
 *
 * ```ts
 * animation: motionEntrance(context, { type: 'fadeIn', duration: 1, delay: 0.3 })
 * ```
 */
export function motionEntrance(
  context: TemplateContext,
  fallback: Animation,
  layerType: 'text' | 'image' = 'text',
): Animation {
  const themed = themedEntrance(context, layerType, fallback);
  const profile = getMotionProfile(context);
  const { textEntrance } = profile;
  const plain = MOTION_PROFILES.calm.textEntrance;
  const isPlainCalm =
    profile.name === 'calm' &&
    textEntrance.type === plain.type &&
    textEntrance.duration === plain.duration &&
    textEntrance.easing === plain.easing &&
    textEntrance.delayScale === plain.delayScale;
  if (isPlainCalm) return themed;
  if (themed.type === 'typewriter' || themed.type === 'none') return themed;
  return {
    ...themed,
    type: textEntrance.type,
    duration: textEntrance.duration,
    ...(themed.delay != null ? { delay: motionDelay(context, themed.delay) } : {}),
    ...(textEntrance.easing ? { easing: textEntrance.easing } : {}),
  };
}

/** A template-authored delay scaled by the profile (identity under `calm`). */
export function motionDelay(context: TemplateContext, delay: number): number {
  const scale = getMotionProfile(context).textEntrance.delayScale;
  return scale === 1 ? delay : Number((delay * scale).toFixed(3));
}

// ============================================
// Style Helpers
// ============================================

/**
 * Whether the theme defaults to text shadows.
 * Templates should consult this when choosing `shadow: true/false`.
 */
export function shouldUseShadow(context: TemplateContext): boolean {
  return context.theme.style.textShadow ?? true;
}

/**
 * Get the theme's overlay opacity for image-backed blocks.
 */
export function getOverlayOpacity(context: TemplateContext): number {
  return context.theme.style.overlayOpacity ?? 0.5;
}

/**
 * Resolve the effective photographic treatment for a block's imagery.
 *
 * Precedence: the block's `imageTreatment` override ('none' opts out, a
 * type forces that grade) → the theme's `style.imageTreatment` → none.
 * Duotone tints default to the theme primary. Templates pass the result
 * straight into `ImageLayer.content.treatment`.
 */
export function themedImageTreatment(
  context: TemplateContext,
  override?: 'none' | 'mono' | 'duotone' | 'warm' | 'cool',
): ImageTreatment | undefined {
  if (override === 'none') return undefined;
  const themeTreatment = context.theme.style.imageTreatment;
  const base: ImageTreatment | undefined = override
    ? { type: override, strength: themeTreatment?.strength }
    : themeTreatment;
  if (!base || base.type === 'none') return undefined;
  if (base.type === 'duotone' && !base.color) {
    return { ...base, color: context.theme.colors.primary };
  }
  return base;
}

/**
 * Theme-derived surface gradient for text-first templates.
 *
 * Runs from the theme's alternate surface into a slightly deepened
 * background, staying inside the theme's own hue. Templates must use
 * this instead of hard-coding a dark endpoint (`#0f1520`, `#1e2030`, …):
 * hard-coded navy endpoints made light themes render dark panels and
 * warm themes drift cold halfway down the block.
 */
export function themedSurfaceGradient(context: TemplateContext, angleDeg = 160): string {
  const { background, backgroundLight } = context.theme.colors;
  return `linear-gradient(${angleDeg}deg, ${backgroundLight} 0%, ${oklchDarken(background, 0.04)} 100%)`;
}

/**
 * Translucent overlay tint derived from the theme background, for text
 * bands/scrims painted over imagery. Light themes get a light scrim with
 * dark theme text on top; dark themes get the familiar dark scrim —
 * `theme.colors.text` stays legible on it by construction.
 */
export function themedScrim(context: TemplateContext, alpha?: number): string {
  const a = alpha ?? Math.max(0.55, getOverlayOpacity(context));
  return withAlpha(context.theme.colors.background, a);
}

/**
 * Whether the theme's slides are light: dark text on a pale surface (the
 * same luminance split `compileTheme` uses to derive a theme's panels).
 */
export function isLightSurface(context: TemplateContext): boolean {
  return relativeLuminance(context.theme.colors.background) > 0.5;
}

/** How far below the surface, in OKLCh lightness, the light wash's tint sits. */
const LIGHT_WASH_DEPTH = 0.055;
/** The wash is a pastel: its chroma never exceeds this. */
const LIGHT_WASH_MAX_CHROMA = 0.045;
/** A color with less chroma than this has no hue worth tinting with. */
const LIGHT_WASH_MIN_CHROMA = 0.03;
/** The theme's primary leads the wash when it has at least this much color. */
const LIGHT_WASH_PRIMARY_CHROMA = 0.06;
/** Share of the ellipse, from its centre, the wash leaves clear. */
const LIGHT_WASH_CLEAR_PCT = 30;

/** The hue a light wash tints with: `accent`, else the theme's most colorful accent. */
function lightWashHue(context: TemplateContext, accent?: string): { C: number; h: number } | null {
  if (accent) {
    const own = hexToOklch(accent);
    return own && own.C >= LIGHT_WASH_MIN_CHROMA ? own : null;
  }
  const { primary, highlight, secondary } = context.theme.colors;
  const lead = hexToOklch(primary);
  if (lead && lead.C >= LIGHT_WASH_PRIMARY_CHROMA) return lead;
  // A neutral primary (Minimalist's slate) is a theme choosing restraint: the
  // wash borrows the hue of the accent that has one, at half the pastel's
  // chroma, so the frame reads cool or warm rather than colored.
  let best: { C: number; h: number } | null = null;
  for (const lch of [lead, hexToOklch(highlight), hexToOklch(secondary)]) {
    if (lch && lch.C >= LIGHT_WASH_MIN_CHROMA && (!best || lch.C > best.C)) best = lch;
  }
  return best && { C: Math.min(best.C, LIGHT_WASH_MAX_CHROMA) / 2, h: best.h };
}

/**
 * The backdrop a LIGHT theme gives a headline slide (title, big text, the
 * cover without a photo), painted over the theme background: a clear pool of
 * the surface where the words sit, with a pale tint of the theme's accent
 * gathering toward the frame's edges.
 *
 * Dark themes glow the accent BEHIND the headline. That glow cannot carry
 * over: a translucent dark primary on a pale surface is a shade, not a light,
 * and reads as a gray-brown smudge behind the words (Morning Light's brown,
 * Minimalist's slate). Here the tint is a pastel built in OKLCh — a little
 * darker than the surface, at most {@link LIGHT_WASH_MAX_CHROMA} — so the
 * frame takes the theme's color while the text keeps the plain surface.
 * One radial gradient in the `ellipse at X% Y%` form PowerPoint export reads.
 *
 * @param centerY Where the clear pool is centred, in percent of the frame height.
 * @param accent  An author's color to tint with instead of the theme's accent.
 */
export function lightHeadlineWash(
  context: TemplateContext,
  { centerY = 40, accent }: { centerY?: number; accent?: string } = {},
): string {
  const { background } = context.theme.colors;
  const surface = hexToOklch(background);
  const hue = lightWashHue(context, accent);
  const tint =
    surface && hue
      ? oklchToHex(surface.L - LIGHT_WASH_DEPTH, Math.min(hue.C, LIGHT_WASH_MAX_CHROMA), hue.h)
      : oklchDarken(background, LIGHT_WASH_DEPTH);
  const y = Math.round(Math.max(0, Math.min(100, centerY)) * 10) / 10;
  return (
    `radial-gradient(ellipse at 50% ${y}%, ${withAlpha(tint, 0)} ${LIGHT_WASH_CLEAR_PCT}%, ` +
    `${tint} 100%)`
  );
}

// ============================================
// Template Hint Access
// ============================================

/**
 * Read a per-template hint from the theme's renderStyle.
 * Returns `fallback` when the hint isn't defined.
 *
 * @example
 * ```ts
 * const entrance = getTemplateHint(context, 'statHighlight', 'entrance', 'subtle');
 * ```
 */
export function getTemplateHint<T extends string | number | boolean>(
  context: TemplateContext,
  templateName: string,
  key: string,
  fallback: T,
): T {
  const hints = context.theme.renderStyle.templateHints;
  if (!hints) return fallback;
  const tplHints = hints[templateName];
  if (!tplHints || !(key in tplHints)) return fallback;
  return tplHints[key] as T;
}
