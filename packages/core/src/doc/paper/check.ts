import { extractPlainText, findNodesByType } from '../../markdown/utils.js';
import type { MarkdownDocument } from '../../markdown/types.js';
import type { DocDiagnostic } from '../../schemas/Doc.js';
import { collectPaperSources, isPaperContainer, isPaperMark } from './directives.js';
import { listNumberingProblem } from './numbering.js';
import { outlinePaperHeadings, referenceTarget } from './outline.js';
import { readPaperSettings, splitPaperSections } from './settings.js';

/** What an author should put right before a document is set on pages. */
export function checkPaperDocument(doc: MarkdownDocument): DocDiagnostic[] {
  const settings = readPaperSettings(doc);
  splitPaperSections(doc.children, settings);
  const found: DocDiagnostic[] = [...new Set(settings.problems)].map((message) => ({
    severity: 'warning',
    code: 'paper-setting',
    message,
  }));

  for (const block of findNodesByType(doc, 'containerDirective')) {
    const message = isPaperContainer(block, 'style') ? listNumberingProblem(block) : null;
    if (message) {
      found.push({ severity: 'warning', code: 'paper-setting', message, ...lineOf(block) });
    }
  }
  const marks = findNodesByType(doc, 'textDirective');
  const references = marks.filter((mark) => isPaperMark(mark, 'ref'));
  if (references.length > 0) {
    const known = new Set(outlinePaperHeadings(doc, settings.styles).map(({ id }) => id));
    for (const reference of references) {
      const target = referenceTarget(reference);
      if (known.has(target)) continue;
      found.push({
        severity: 'warning',
        code: 'missing-reference',
        message: target
          ? `A :ref leads to "${target}", and no heading has that id.`
          : 'A :ref needs to={the id of a heading}.',
        ...lineOf(reference),
      });
    }
  }
  for (const source of marks.some((mark) => isPaperMark(mark, 'cite'))
    ? collectPaperSources(doc)
    : []) {
    if (source.plainText) continue;
    found.push({
      severity: 'warning',
      code: 'unnamed-source',
      message: `The source "${source.id}" is cited without its name. Put it in brackets or in full=.`,
      ...lineOf(source.marks[0]!),
    });
  }
  for (const paragraph of findNodesByType(doc, 'paragraph')) {
    if (!/^:{3,}$/.test(extractPlainText(paragraph).trim())) continue;
    found.push({
      severity: 'warning',
      code: 'stray-directive-fence',
      message:
        'These colons close nothing and are printed. A block that holds other blocks needs more ' +
        'colons than they have.',
      ...lineOf(paragraph),
    });
  }
  return found;
}

function lineOf(node: { position?: { start: { line: number } } }): { line?: number } {
  return node.position ? { line: node.position.start.line } : {};
}
