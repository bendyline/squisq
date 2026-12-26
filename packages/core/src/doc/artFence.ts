import type { MarkdownBlockNode, MarkdownCodeBlock } from '../markdown/types.js';
import { isDataFence } from './structuredData.js';

/** The body's one code fence, not counting data fences: those hold inputs, not art. */
export function findArtFence(
  contents: MarkdownBlockNode[] | undefined,
): MarkdownCodeBlock | undefined {
  const fences = (contents ?? []).filter(
    (node): node is MarkdownCodeBlock => node.type === 'code' && !isDataFence(node),
  );
  return fences.length === 1 ? fences[0] : undefined;
}
