/**
 * Derive the CSS custom-property bag for `<JsonView>` from a Theme + Surface.
 * Mirrors the pattern in LinearDocView so JsonView re-themes consistently
 * with the rest of Squisq.
 */

import { useMemo } from 'react';
import { type SurfaceScheme, type Theme } from '@bendyline/squisq/schemas';
import { buildJsonFormTokens } from '@bendyline/squisq/jsonForm';
import { useAutoSurface } from '../hooks/useAutoSurface';

export function useJsonViewTokens(
  theme: Theme | undefined,
  surface: SurfaceScheme | 'auto' | undefined,
): React.CSSProperties {
  const auto = useAutoSurface(surface === 'auto');
  const effectiveSurface = surface === 'auto' ? auto : (surface ?? undefined);

  return useMemo(
    () =>
      buildJsonFormTokens(theme, effectiveSurface, {
        prefix: '--squisq-json',
      }) as unknown as React.CSSProperties,
    [theme, effectiveSurface],
  );
}
