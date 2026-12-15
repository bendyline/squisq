import { useMemo } from 'react';
import { readDocHeaderFooter, slideChromeBandExtent } from '@bendyline/squisq/doc';
import type { Doc, ViewportConfig } from '@bendyline/squisq/schemas';

/**
 * CSS custom properties that tell the player's own overlays how much of the
 * slide a header or footer band occupies, as a share of its height:
 * `--squisq-header-band` (standard captions sit below it) and
 * `--squisq-footer-band` (the slideshow controls sit above it). Empty when
 * the document has neither.
 */
export function useHeaderFooterBandVars(
  doc: Pick<Doc, 'frontmatter'>,
  viewport: ViewportConfig,
): Record<string, string> {
  const frontmatter = doc.frontmatter;
  return useMemo(() => {
    const { header, footer } = readDocHeaderFooter(frontmatter);
    const vars: Record<string, string> = {};
    const pct = (extent: number) => `${((extent / viewport.height) * 100).toFixed(3)}%`;
    if (header) vars['--squisq-header-band'] = pct(slideChromeBandExtent(header, viewport));
    if (footer) vars['--squisq-footer-band'] = pct(slideChromeBandExtent(footer, viewport));
    return vars;
  }, [frontmatter, viewport]);
}
