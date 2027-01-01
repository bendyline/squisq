/** What is wrong with an input document and the files beside it. */

import type { DocDiagnostic } from '@bendyline/squisq/schemas';
import { validateMarkdownDoc } from '@bendyline/squisq/doc';
import { IMPORT_LOSS, type ReadInputResult } from './readInput.js';

/** Every finding `squisq validate` reports, except those about a saved presentation. */
export async function inputDiagnostics(input: ReadInputResult): Promise<DocDiagnostic[]> {
  const { container, diagnostics, doc, markdownDoc } = input;
  if (!markdownDoc) return [...new Set([...(doc.diagnostics ?? []), ...diagnostics])];
  // The container holds only files inside the document's folder, so a
  // `../outside.png` reference never counts as present.
  const paths = new Set((await container.listFiles()).map((entry) => entry.path));
  const structure = validateMarkdownDoc(markdownDoc, { assets: paths }).diagnostics;
  // A data file that is not there is a `missing-asset` already.
  return [...structure, ...diagnostics.filter(({ code }) => code !== 'data-src-missing')];
}

/**
 * The findings an export should name, each once: files it cannot show, what
 * reading the input left out, and with `data` what else is wrong with the files
 * beside the document.
 */
export async function fileWarnings(
  input: ReadInputResult,
  { data }: { data: boolean },
): Promise<string[]> {
  const found = (await inputDiagnostics(input)).filter(
    (item) =>
      item.code === 'missing-asset' ||
      item.code === IMPORT_LOSS ||
      (data && input.diagnostics.includes(item)),
  );
  return [...new Set(found.map((item) => item.message))];
}
