/**
 * A paged document for an output that has no pages: a web page, a book, a
 * slide. Every directive that only a page can show becomes what comes closest.
 */

import type {
  MarkdownBlockNode,
  MarkdownContainerDirective,
  MarkdownDocument,
  MarkdownInlineNode,
  MarkdownLeafDirective,
  MarkdownList,
  MarkdownNode,
  MarkdownTextDirective,
} from '../../markdown/types.js';
import {
  collectPaperSources,
  columnsOf,
  groupPaperSources,
  isPaperContainer,
  isPaperLeaf,
  isPaperMark,
  listTitle,
} from './directives.js';
import {
  contentsHeadings,
  outlinePaperHeadings,
  referenceTarget,
  type PaperHeading,
} from './outline.js';
import { resolvePaperStyles } from './paperStyles.js';

const SIGNING_LINE = '_'.repeat(30);

function childrenOf(node: MarkdownNode): readonly MarkdownNode[] {
  const nested = (node as { children?: unknown }).children;
  return Array.isArray(nested) ? (nested as MarkdownNode[]) : [];
}

function isForPages(node: MarkdownNode): boolean {
  return (
    isPaperContainer(node, 'section') ||
    isPaperContainer(node, 'columns-box') ||
    isPaperContainer(node, 'signature') ||
    isPaperContainer(node, 'style') ||
    isPaperLeaf(node, 'toc') ||
    isPaperLeaf(node, 'citations') ||
    isPaperLeaf(node, 'page-break') ||
    isPaperMark(node, 'cite') ||
    isPaperMark(node, 'ref')
  );
}

/** Whether a document has a directive that only pages can show. */
export function hasPaperDirectives(doc: Pick<MarkdownDocument, 'children'>): boolean {
  const among = (nodes: readonly MarkdownNode[]): boolean =>
    nodes.some((node) => isForPages(node) || among(childrenOf(node)));
  return among(doc.children);
}

/**
 * A heading's or a source's words where a list repeats them: without notes,
 * which would count twice, and without links, which can't stand in a link.
 */
export function withoutNotesAndLinks(nodes: readonly MarkdownInlineNode[]): MarkdownInlineNode[] {
  return nodes.flatMap((node): MarkdownInlineNode[] => {
    if (node.type === 'footnoteReference') return [];
    if (node.type === 'link' || node.type === 'linkReference' || isPaperMark(node, 'cite')) {
      return withoutNotesAndLinks(node.children);
    }
    const nested = childrenOf(node) as MarkdownInlineNode[];
    return [
      nested.length > 0
        ? ({ ...node, children: withoutNotesAndLinks(nested) } as typeof node)
        : node,
    ];
  });
}

const text = (value: string): MarkdownInlineNode => ({ type: 'text', value });

/** Lines of one paragraph. */
function lines(words: readonly string[]): MarkdownBlockNode {
  return {
    type: 'paragraph',
    children: words.flatMap((line, index) => [
      ...(index > 0 ? [{ type: 'break' as const }] : []),
      text(line),
    ]),
  };
}

/** Entries as a list, each level inside the entry above it. */
function nestedList(headings: readonly PaperHeading[]): MarkdownList {
  const list: MarkdownList = { type: 'list', ordered: false, spread: false, children: [] };
  let index = 0;
  while (index < headings.length) {
    const { depth, id, node } = headings[index++]!;
    let end = index;
    while (end < headings.length && headings[end]!.depth > depth) end++;
    const inside = headings.slice(index, end);
    index = end;
    const entry: MarkdownInlineNode = {
      type: 'link',
      url: `#${id}`,
      children: withoutNotesAndLinks(node.children),
    };
    list.children.push({
      type: 'listItem',
      spread: false,
      children: [
        { type: 'paragraph', children: [entry] },
        ...(inside.length > 0 ? [nestedList(inside)] : []),
      ],
    });
  }
  return list;
}

/**
 * The document with the directives only pages can show written as ordinary
 * Markdown:
 *
 * - `::toc` is a list of links, and `::citations` a list of the sources,
 *   unless there is nothing to list
 * - `:::columns-box` has its columns one below the other
 * - `:::signature` is a line of underscores over the name
 * - `:ref` links to its heading, and shows the heading's words where it would
 *   show a page or a number
 * - `:cite`, `:::section` and `:::style` keep their content; `::page-break` goes
 *
 * A heading that a link now leads to gets the id it is known by. A document
 * without any of them is returned as it is.
 */
export function withoutPaperDirectives(doc: MarkdownDocument): MarkdownDocument {
  if (!hasPaperDirectives(doc)) return doc;
  // Heading numbers are a matter of paper, so nothing shows them here.
  const headings = outlinePaperHeadings(doc, resolvePaperStyles(null));
  const byId = new Map(headings.map((heading) => [heading.id, heading]));
  const linked = new Map<MarkdownNode, string>();
  const findLinked = (nodes: readonly MarkdownNode[]): void => {
    for (const node of nodes) {
      const target = isPaperMark(node, 'ref') ? byId.get(referenceTarget(node)) : undefined;
      const entries = isPaperLeaf(node, 'toc') ? contentsHeadings(headings, node) : [];
      for (const heading of target ? [target] : entries) linked.set(heading.node, heading.id);
      findLinked(childrenOf(node));
    }
  };
  findLinked(doc.children);

  const bold = (words: MarkdownInlineNode[]): MarkdownBlockNode => ({
    type: 'paragraph',
    children: [{ type: 'strong', children: words }],
  });
  // One that lists nothing stays what it is, for an exporter to say that it left it out.
  const titled = (node: MarkdownLeafDirective, list: MarkdownBlockNode[]): MarkdownBlockNode[] => {
    const title = listTitle(node);
    return list.length > 0 ? [...(title ? [bold(title.children)] : []), ...list] : [node];
  };
  const contents = (node: MarkdownLeafDirective): MarkdownBlockNode[] => {
    const entries = contentsHeadings(headings, node);
    return titled(node, entries.length > 0 ? [nestedList(entries)] : []);
  };
  const sources = (node: MarkdownLeafDirective): MarkdownBlockNode[] =>
    titled(
      node,
      groupPaperSources(collectPaperSources(doc), node, doc.frontmatter).flatMap(
        ({ label, sources: members }): MarkdownBlockNode[] => [
          ...(label === null ? [] : [bold([text(label)])]),
          {
            type: 'list',
            ordered: false,
            spread: false,
            children: members.map((source) => ({
              type: 'listItem',
              spread: false,
              children: [{ type: 'paragraph', children: withoutNotesAndLinks(source.text) }],
            })),
          },
        ],
      ),
    );
  const signature = (node: MarkdownContainerDirective): MarkdownBlockNode[] => {
    const { name, title, date, label } = node.attributes ?? {};
    const signed = [label ? `${label} ${SIGNING_LINE}` : SIGNING_LINE, name ?? '', title ?? ''];
    return [...(date ? [lines([date])] : []), lines(signed.filter(Boolean))];
  };
  const reference = (node: MarkdownTextDirective): MarkdownInlineNode[] => {
    const heading = byId.get(referenceTarget(node));
    const own = visit(node.children);
    if (!heading) return own;
    return [
      {
        type: 'link',
        url: `#${heading.id}`,
        children: own.length > 0 ? own : withoutNotesAndLinks(heading.node.children),
      },
    ];
  };

  function visit<T extends MarkdownNode>(nodes: readonly T[]): T[] {
    return nodes.flatMap((node): MarkdownNode[] => {
      if (isPaperLeaf(node, 'page-break')) return [];
      if (isPaperLeaf(node, 'toc')) return contents(node);
      if (isPaperLeaf(node, 'citations')) return sources(node);
      if (isPaperContainer(node, 'section') || isPaperContainer(node, 'style')) {
        return visit(node.children);
      }
      if (isPaperContainer(node, 'columns-box')) return visit(columnsOf(node).flat());
      if (isPaperContainer(node, 'signature')) return [...signature(node), ...visit(node.children)];
      if (isPaperMark(node, 'cite')) return visit(node.children);
      if (isPaperMark(node, 'ref')) return reference(node);
      const nested = childrenOf(node);
      if (nested.length === 0) return [node];
      const copy = { ...node, children: visit(nested) } as MarkdownNode;
      const id = linked.get(node);
      if (id !== undefined && copy.type === 'heading') {
        copy.attributes = { ...copy.attributes, id };
      }
      return [copy];
    }) as T[];
  }

  return { ...doc, children: visit(doc.children) };
}
