/**
 * Markdown → JSON Parser
 *
 * Parses a markdown string into a MarkdownDocument JSON structure
 * using the unified/remark ecosystem with GFM, math, and directive extensions.
 */

import { unified } from 'unified';
import { remarkWikiLinks } from './remarkWikiLinks.js';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { remarkMath } from './remarkMath.js';
import remarkDirective from 'remark-directive';
import remarkFrontmatter from 'remark-frontmatter';
import type { MarkdownDocument, ParseOptions } from './types.js';
import { fromMdast } from './convert.js';
import { remarkDollarMathRules } from './dollarMath.js';
import { keepRichTableCellSource } from './richTableCell.js';
import { remarkTextDirectiveRules } from './textDirectives.js';
import { parseFrontmatter } from './utils.js';
import { assertMarkdownDocumentWithinLimits, assertMarkdownSourceWithinLimits } from './limits.js';

/** A line that can close a frontmatter block. */
const CLOSING_FENCE_RE = /[\r\n]---[ \t]*(?:[\r\n]|$)/;

// Processors with all other extensions enabled, with and without frontmatter,
// kept to avoid rebuilding them on every call.
const defaultProcessors = new Map<boolean, any>();

// unified's .use() chaining changes the generic signature each time,
// making strict typing impractical — use a widened Processor type.
function buildProcessor(options: ParseOptions | undefined, frontmatter: boolean): any {
  let processor: any = unified().use(remarkWikiLinks).use(remarkParse);
  if (options?.gfm !== false) {
    processor = processor.use(remarkGfm);
  }
  if (options?.math !== false) {
    processor = processor.use(remarkMath).use(remarkDollarMathRules);
  }
  if (options?.directive !== false) {
    processor = processor.use(remarkDirective).use(remarkTextDirectiveRules);
  }
  if (frontmatter) {
    processor = processor.use(remarkFrontmatter, ['yaml']);
  }
  return processor;
}

/**
 * Parse a markdown string into a MarkdownDocument.
 *
 * All extensions (GFM, math, directives) are enabled by default.
 * Use the `options` parameter to disable specific extensions.
 *
 * @example
 * ```ts
 * const doc = parseMarkdown('# Hello\n\nWorld **bold** and *italic*');
 * // doc.type === 'document'
 * // doc.children[0].type === 'heading'
 * // doc.children[1].type === 'paragraph'
 * ```
 */
export function parseMarkdown(markdown: string, options?: ParseOptions): MarkdownDocument {
  options?.signal?.throwIfAborted();
  assertMarkdownSourceWithinLimits(markdown, options?.limits);
  // After an opening `---` the frontmatter extension reads to the end of the
  // text for the closing one. If there is none, the lines it gives back can no
  // longer become lists, quotes or footnotes, so it only runs where one exists.
  const frontmatter = options?.frontmatter !== false && CLOSING_FENCE_RE.test(markdown);
  const useDefaults =
    options?.gfm !== false && options?.math !== false && options?.directive !== false;

  let processor = useDefaults ? defaultProcessors.get(frontmatter) : undefined;
  if (!processor) {
    processor = buildProcessor(options, frontmatter);
    if (useDefaults) defaultProcessors.set(frontmatter, processor);
  }

  // Parse markdown → mdast tree (result is an mdast Root node)
  const mdastTree = processor.parse(markdown) as {
    type: string;
    children?: Array<{ type: string; value?: string }>;
  };

  keepRichTableCellSource(mdastTree, markdown);
  const doc = fromMdast(mdastTree as Parameters<typeof fromMdast>[0], {
    parseHtml: options?.parseHtml,
  });
  assertMarkdownDocumentWithinLimits(doc, options?.limits, options?.signal);

  if (frontmatter) {
    const yamlNode = mdastTree.children?.find((n) => n.type === 'yaml');
    if (yamlNode?.value) {
      const fm = parseFrontmatter(yamlNode.value);
      if (fm && Object.keys(fm).length > 0) {
        doc.frontmatter = fm;
      }
    }
  }

  return doc;
}
