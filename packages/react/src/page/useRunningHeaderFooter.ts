import { useMemo, useState } from 'react';
import {
  readDocHeaderFooter,
  type HeaderFooterContent,
  type HeaderFooterValues,
} from '@bendyline/squisq/doc';

/** What a page view was told about its header and footer (see `LinearDocViewProps.headerFooter`). */
export type RunningHeaderFooterOption =
  false | { page?: number; pages?: number; now?: Date; locale?: string } | undefined;

/**
 * Resolve a document's header and footer for the page rendition. "Today" is
 * when the view mounted, unless the host fixes it, so it never changes while
 * the page is on screen.
 */
export function useRunningHeaderFooter(
  frontmatter: Record<string, unknown> | undefined,
  option: RunningHeaderFooterOption,
): { header?: HeaderFooterContent; footer?: HeaderFooterContent; values: HeaderFooterValues } {
  const [mountedAt] = useState(() => new Date());
  const enabled = option !== false;
  const page = option ? option.page : undefined;
  const pages = option ? option.pages : undefined;
  const now = option ? option.now : undefined;
  const locale = option ? option.locale : undefined;
  return useMemo(() => {
    const values: HeaderFooterValues = {
      page: page ?? 1,
      pages: pages ?? Math.max(1, page ?? 1),
      now: now ?? mountedAt,
      ...(locale ? { locale } : {}),
    };
    return enabled ? { ...readDocHeaderFooter(frontmatter), values } : { values };
  }, [enabled, frontmatter, page, pages, now, locale, mountedAt]);
}
