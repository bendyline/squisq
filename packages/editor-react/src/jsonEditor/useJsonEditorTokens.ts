/**
 * Derive the CSS custom-property bag for `<JsonEditor>` from a Theme +
 * Surface. Mirrors the JsonView token hook in the react package, but
 * uses an editor-specific prefix so the two can coexist on a page.
 */

import { useMemo } from 'react';
import type { CSSProperties } from 'react';
import { type SurfaceScheme, type Theme } from '@bendyline/squisq/schemas';
import { buildJsonFormTokens } from '@bendyline/squisq/jsonForm';
import { useAutoSurface } from '@bendyline/squisq-react';

export function useJsonEditorTokens(
  theme: Theme | undefined,
  surface: SurfaceScheme | 'auto' | undefined,
): CSSProperties {
  // Reactive `prefers-color-scheme` tracking (matches `<JsonView>`), so the
  // editor re-themes live when the OS switches light/dark under `'auto'`.
  const auto = useAutoSurface(surface === 'auto');
  const effectiveSurface = surface === 'auto' ? auto : surface;

  return useMemo(
    () =>
      buildJsonFormTokens(theme, effectiveSurface, {
        prefix: '--squisq-jsonform',
      }) as unknown as CSSProperties,
    [theme, effectiveSurface],
  );
}
