/** How long the document on its real pages is, in the status bar's view region. */

import type { PaperLayout } from '@bendyline/squisq-formats/layout';

export function PageCountStatus({ layout }: { layout: PaperLayout }) {
  const { length } = layout.pages;
  return (
    <span className="squisq-status-pages" data-testid="page-count">
      {length === 1 ? '1 page' : `${length} pages`}
    </span>
  );
}
