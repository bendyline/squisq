/**
 * Reference-style links and images.
 *
 * `[text][id]` and `![alt][id]` take their URL from a definition that can sit
 * anywhere in the document, so whatever renders it node by node has to look
 * them all up before it starts.
 */

import type {
  MarkdownBlockNode,
  MarkdownDocument,
  MarkdownImage,
  MarkdownLink,
  MarkdownLinkDefinition,
  MarkdownNode,
} from './types.js';

function childrenOf(node: MarkdownNode): MarkdownNode[] | undefined {
  const nested = (node as { children?: unknown }).children;
  return Array.isArray(nested) ? (nested as MarkdownNode[]) : undefined;
}

/**
 * The blocks with each reference that has a definition among them written as
 * the plain link or image it stands for. Arrays are copied only on the path to
 * a reference: without one, the array given is returned.
 */
export function resolveReferenceNodes(blocks: MarkdownBlockNode[]): MarkdownBlockNode[] {
  const definitions = new Map<string, MarkdownLinkDefinition>();
  const collect = (nodes: readonly MarkdownNode[]): void => {
    for (const node of nodes) {
      // As in CommonMark, the first of two definitions with one name counts.
      if (node.type === 'definition' && !definitions.has(node.identifier)) {
        definitions.set(node.identifier, node);
      }
      collect(childrenOf(node) ?? []);
    }
  };
  collect(blocks);
  if (definitions.size === 0) return blocks;

  const resolve = <T extends MarkdownNode>(nodes: readonly T[]): T[] => {
    let changed = false;
    const next = nodes.map((node) => {
      const nested = childrenOf(node);
      const children = nested && resolve(nested);
      const target =
        node.type === 'linkReference' || node.type === 'imageReference'
          ? definitions.get(node.identifier)
          : undefined;
      if (target) {
        changed = true;
        const { url, title } = target;
        const resolved: MarkdownNode =
          node.type === 'imageReference'
            ? ({ type: 'image', url, title, alt: node.alt } satisfies MarkdownImage)
            : ({
                type: 'link',
                url,
                title,
                children: children as MarkdownLink['children'],
              } satisfies MarkdownLink);
        return resolved as T;
      }
      if (children === nested) return node;
      changed = true;
      return { ...node, children } as T;
    });
    return changed ? next : (nodes as T[]);
  };

  return resolve(blocks);
}

/** The document with {@link resolveReferenceNodes} done to its blocks. */
export function resolveReferences(doc: MarkdownDocument): MarkdownDocument {
  const children = resolveReferenceNodes(doc.children);
  return children === doc.children ? doc : { ...doc, children };
}
