import type { PaperLayout, PaperPage } from '@bendyline/squisq-formats/layout';

/** Names a size of paper, for the printer to take each page from the right tray. */
export const sheetName = ({ width, height }: Pick<PaperPage, 'width' | 'height'>): string =>
  `${width}x${height}`.replace(/\./g, '_');

/** Print rules that give each page the paper it was set on, edge to edge. */
export function printedSheets(layout: Pick<PaperLayout, 'pages'>): string {
  const sheets = new Map(layout.pages.map((page) => [sheetName(page), page]));
  return [...sheets]
    .map(
      ([name, { width, height }]) =>
        `@page sheet-${name} { size: ${width}pt ${height}pt; margin: 0; }\n` +
        `.squisq-paper-sheet[data-sheet='${name}'] { page: sheet-${name}; }`,
    )
    .join('\n');
}
