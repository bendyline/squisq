/**
 * Derive the image editor's colors from a Theme + SurfaceScheme, mirroring
 * `useJsonViewTokens` in squisq-react, so it re-themes with the rest of
 * Squisq (light/dark surface, theme palette, font family overrides).
 *
 * They are written as `--squisq-image-editor-theme-*`: an inline value beats
 * every host rule, so image-editor.css makes them the defaults of the
 * documented `--squisq-image-editor-*` tokens instead.
 */

import { useMemo, type CSSProperties } from 'react';
import {
  applySurface,
  resolveFontFamily,
  type SurfaceScheme,
  type Theme,
} from '@bendyline/squisq/schemas';
import { DEFAULT_THEME } from '@bendyline/squisq/doc';
import { useAutoSurface } from '@bendyline/squisq-react';

/** Inline style for the root `.squisq-image-editor`. */
export function useImageEditorTokens(
  theme: Theme | undefined,
  surface: SurfaceScheme | 'auto' | undefined,
): CSSProperties {
  const auto = useAutoSurface(surface === 'auto');
  const effectiveSurface = surface === 'auto' ? auto : (surface ?? undefined);

  return useMemo(() => {
    const baseTheme = theme ?? DEFAULT_THEME;
    const finalTheme = effectiveSurface ? applySurface(baseTheme, effectiveSurface) : baseTheme;

    const bg = finalTheme.colors.background;
    const text = finalTheme.colors.text;
    const muted = finalTheme.colors.textMuted;
    const accent = finalTheme.colors.primary;

    // Panel / control surfaces are derived by mixing toward the opposite
    // pole (text color), so the same recipe works for both light and dark
    // surfaces without conditional branches.
    const panelBg = `color-mix(in srgb, ${bg} 92%, ${text} 8%)`;
    const panelBorder = `color-mix(in srgb, ${bg} 80%, ${text} 20%)`;
    const controlBg = `color-mix(in srgb, ${bg} 86%, ${text} 14%)`;
    const controlBorder = `color-mix(in srgb, ${bg} 72%, ${text} 28%)`;

    const bodyFont = resolveFontFamily(
      finalTheme.typography.bodyFont,
      'system-ui, -apple-system, sans-serif',
    );

    return {
      ['--squisq-image-editor-theme-bg' as string]: bg,
      ['--squisq-image-editor-theme-panel-bg' as string]: panelBg,
      ['--squisq-image-editor-theme-panel-border' as string]: panelBorder,
      ['--squisq-image-editor-theme-text' as string]: text,
      ['--squisq-image-editor-theme-text-muted' as string]: muted,
      ['--squisq-image-editor-theme-accent' as string]: accent,
      ['--squisq-image-editor-theme-control-bg' as string]: controlBg,
      ['--squisq-image-editor-theme-control-border' as string]: controlBorder,
      ['--squisq-image-editor-theme-body-font' as string]: bodyFont,
    };
  }, [theme, effectiveSurface]);
}
