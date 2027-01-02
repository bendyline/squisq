import type { PaperDefaults } from '@bendyline/squisq/doc';

/**
 * What a Word file's pages and styles look like, as paper settings. Pass them
 * as `paper` to a PDF export for a PDF that matches a document made from the
 * same `template`.
 */
export async function readDocxPaper(
  bytes: ArrayBuffer | Uint8Array,
  options: { signal?: AbortSignal } = {},
): Promise<PaperDefaults> {
  const { WordTemplate } = await import('./paper/template.js');
  return (await WordTemplate.open(bytes, options.signal)).paper;
}
