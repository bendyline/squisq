/**
 * What a paged document knows about its own headings: the number each one
 * carries, the id links reach it by, and whether a contents table lists it.
 */

import { extractPlainText } from '../../markdown/utils.js';
import type {
  MarkdownBlockNode,
  MarkdownDocument,
  MarkdownHeading,
  MarkdownLeafDirective,
  MarkdownTextDirective,
} from '../../markdown/types.js';
import { slugify } from '../slug.js';
import { uniqueId } from '../uniqueId.js';
import type { PaperStyleSheet } from './paperStyles.js';
import { formatPaperNumber } from './values.js';

export interface PaperHeading {
  node: MarkdownHeading;
  depth: number;
  id: string;
  text: string;
  /** As it is printed: `II.`, `1.2`, `Part 3:`. Null for a heading without one. */
  number: string | null;
  /** Whether it counts. One that does may still print no number (`number-text: none`). */
  counted: boolean;
  /** Whether contents tables leave it out. */
  unlisted: boolean;
}

/** Every heading in reading order, those inside containers, lists and quotes too. */
function headingsIn(nodes: readonly MarkdownBlockNode[], found: MarkdownHeading[]): void {
  for (const node of nodes) {
    if (node.type === 'heading') found.push(node);
    else if (node.type !== 'footnoteDefinition' && 'children' in node) {
      headingsIn(node.children as MarkdownBlockNode[], found);
    }
  }
}

/** The heading a contents table stands under is its title: not an entry, and without a number. */
function contentsTitles(nodes: readonly MarkdownBlockNode[], found: Set<MarkdownHeading>): void {
  nodes.forEach((node, index) => {
    const next = nodes[index + 1];
    if (node.type === 'heading' && next?.type === 'leafDirective' && next.name === 'toc') {
      found.add(node);
    }
    if (node.type === 'containerDirective') contentsTitles(node.children, found);
  });
}

/**
 * Number and name a document's headings. A heading marked `{.unnumbered}`
 * takes no number and doesn't count; one marked `{.unlisted}` stays out of
 * contents tables. The title of a contents table is both.
 */
export function outlinePaperHeadings(
  doc: Pick<MarkdownDocument, 'children'>,
  styles: PaperStyleSheet,
): PaperHeading[] {
  const nodes: MarkdownHeading[] = [];
  headingsIn(doc.children, nodes);
  const titles = new Set<MarkdownHeading>();
  contentsTitles(doc.children, titles);

  const used = new Set(nodes.flatMap((node) => node.attributes?.id ?? []));
  const counts = [0, 0, 0, 0, 0, 0, 0];
  return nodes.map((node) => {
    const text = extractPlainText(node).replace(/\s+/g, ' ').trim();
    const classes = node.attributes?.classes ?? [];
    const style = styles.get(`heading-${node.depth}`);
    const counted = style.number !== null && !classes.includes('unnumbered') && !titles.has(node);
    let number: string | null = null;
    if (counted) {
      counts[node.depth]!++;
      counts.fill(0, node.depth + 1);
      number =
        style.numberText.replace(/#([1-6])?/g, (_, level?: string) => {
          const depth = level ? Number(level) : node.depth;
          const format = styles.get(`heading-${depth}`).number ?? 'decimal';
          return formatPaperNumber(counts[depth]!, format);
        }) || null;
    }
    return {
      node,
      depth: node.depth,
      id: node.attributes?.id ?? uniqueId(slugify(text), used),
      text,
      number,
      counted,
      unlisted: classes.includes('unlisted') || titles.has(node),
    };
  });
}

/** The first and last heading level a `::toc{from=1 depth=3}` lists. */
export function contentsLevels(node: MarkdownLeafDirective): { from: number; depth: number } {
  return {
    from: Number(node.attributes?.from) || 1,
    depth: Number(node.attributes?.depth) || 3,
  };
}

/** The headings a `::toc` lists. */
export function contentsHeadings(
  headings: readonly PaperHeading[],
  node: MarkdownLeafDirective,
): PaperHeading[] {
  const { from, depth } = contentsLevels(node);
  return headings.filter(
    (heading) => !heading.unlisted && heading.depth >= from && heading.depth <= depth,
  );
}

/** The heading id a `:ref{to=…}` names, with or without a `#` before it. */
export function referenceTarget(node: MarkdownTextDirective): string {
  return (node.attributes?.to ?? '').replace(/^#/, '');
}
