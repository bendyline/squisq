/** Where a Word file's paragraphs ended up in the imported document. */

import type { MarkdownBlockNode, MarkdownNode } from '@bendyline/squisq/markdown';
import { findDescendants } from './dom.js';

export class BlockPlaces {
  /** Every paragraph as the file had it, before tracked changes were settled. */
  private readonly order: Element[] = [];
  private readonly nodes = new Map<Element, MarkdownNode>();

  /** Take note of a part's paragraphs, in the order they are read. */
  add(root: Element): void {
    for (const paragraph of findDescendants(root, 'p')) this.order.push(paragraph);
  }

  /** `element`, a paragraph or something around some, became part of `node`. */
  note(element: Element, node: MarkdownNode): void {
    this.nodes.set(element, node);
  }

  /**
   * Which of the document's blocks each paragraph is in. One that left nothing
   * behind is at the block after it, or at the one before when it was the last.
   */
  resolve(blocks: readonly MarkdownBlockNode[]): (paragraph: Element | null) => number | null {
    const indexes = new Map<MarkdownNode, number>();
    const mark = (node: MarkdownNode, index: number): void => {
      indexes.set(node, index);
      if ('children' in node && Array.isArray(node.children)) {
        for (const child of node.children as MarkdownNode[]) mark(child, index);
      }
    };
    blocks.forEach(mark);

    const own = (paragraph: Element): number | undefined => {
      for (let at: Node | null = paragraph; at; at = at.parentNode) {
        const node = this.nodes.get(at as Element);
        const index = node && indexes.get(node);
        if (index !== undefined) return index;
      }
      return undefined;
    };
    const places = new Map(this.order.map((paragraph, index) => [paragraph, index]));
    return (paragraph) => {
      const start = paragraph ? places.get(paragraph) : undefined;
      if (start === undefined) return null;
      for (let at = start; at < this.order.length; at++) {
        const index = own(this.order[at]!);
        if (index !== undefined) return index;
      }
      for (let at = start - 1; at >= 0; at--) {
        const index = own(this.order[at]!);
        if (index !== undefined) return index;
      }
      return null;
    };
  }
}
