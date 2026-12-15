/**
 * Reading and writing a document's `squisq-header` / `squisq-footer` in its
 * Markdown source, for the Header and footer dialog.
 */

import { HEADER_FOOTER_FRONTMATTER_KEYS, readHeaderFooterSource } from '@bendyline/squisq/doc';
import {
  parseFrontmatter,
  setFrontmatterValues,
  splitFrontmatterBlock,
} from '@bendyline/squisq/markdown';

/** The document's current header and footer source, read from its frontmatter. */
export function readHeaderFooterFromSource(markdownSource: string): {
  header: string;
  footer: string;
} {
  const { frontmatter } = splitFrontmatterBlock(markdownSource);
  const yaml = frontmatter?.replace(/^---\r?\n/, '').replace(/\r?\n---(\r?\n)?$/, '') ?? '';
  const source = readHeaderFooterSource(parseFrontmatter(yaml) ?? undefined);
  return { header: source.header ?? '', footer: source.footer ?? '' };
}

/**
 * The editor's Markdown as a header/footer value: one row per line, so the
 * blank line the editor writes between paragraphs is dropped and a one-row
 * value stays one line of frontmatter.
 */
export function normalizeHeaderFooterValue(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .join('\n');
}

/** The source with both keys written (an empty value removes its key). */
export function applyHeaderFooterToSource(
  markdownSource: string,
  header: string,
  footer: string,
): string {
  const next = {
    [HEADER_FOOTER_FRONTMATTER_KEYS.header]: normalizeHeaderFooterValue(header) || null,
    [HEADER_FOOTER_FRONTMATTER_KEYS.footer]: normalizeHeaderFooterValue(footer) || null,
  };
  return setFrontmatterValues(markdownSource, next);
}
