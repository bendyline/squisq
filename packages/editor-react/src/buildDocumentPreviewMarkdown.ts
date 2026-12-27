/** The text of a transformed Doc for Document mode, its slides written out as sections. */

import { docToMarkdown, readableDoc } from '@bendyline/squisq/doc';
import { stringifyMarkdown } from '@bendyline/squisq/markdown';
import type { Doc } from '@bendyline/squisq/schemas';

/** Serialize a transformed Doc into readable Markdown for Document mode. */
export function buildDocumentPreviewMarkdown(doc: Doc): string {
  return stringifyMarkdown(docToMarkdown(readableDoc(doc)));
}
