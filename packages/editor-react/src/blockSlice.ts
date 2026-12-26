/**
 * Helpers for extracting the immediate body of the heading-defined block
 * that's currently being edited. The template picker uses this slice to
 * decide which templates to surface as "Recommended for this block".
 *
 * Block boundary: from the target heading's position, take subsequent
 * top-level siblings up to (but not including) the next heading at any
 * depth. This matches the doc model where each heading owns its
 * immediate `contents` and subheadings become nested blocks.
 */

import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { flattenBlocks } from '@bendyline/squisq/doc';
import { extractPlainText, parseMarkdown } from '@bendyline/squisq/markdown';
import type {
  MarkdownBlockNode,
  MarkdownDocument,
  MarkdownHeading,
} from '@bendyline/squisq/markdown';
import type { Block } from '@bendyline/squisq/schemas';
import { profileBlockContents, recommendTemplatesForBlock } from '@bendyline/squisq/recommend';

/**
 * Which top-level heading of the Write view holds `pos`. Null outside one, and
 * for a heading inside a quote or list, which starts no block.
 */
export function headingIndexAt(doc: ProseMirrorNode, pos: number): number | null {
  let count = 0;
  let index: number | null = null;
  doc.forEach((node, offset) => {
    if (node.type.name !== 'heading') return;
    if (offset <= pos && pos < offset + node.nodeSize) index = count;
    count++;
  });
  return index;
}

/** The block of the document's n-th heading. Blocks without a heading do not count. */
export function blockAtHeadingIndex(blocks: Block[], index: number | null): Block | null {
  if (index === null) return null;
  return flattenBlocks(blocks).filter((block) => block.sourceHeading)[index] ?? null;
}

/** A heading's words and the body directly under it. */
export interface BlockSlice {
  heading: string;
  contents: MarkdownBlockNode[];
}

/**
 * The block types to suggest for a section. The heading counts: it is what
 * tells a cycle from a plain list, and core reads it when it picks a type by
 * itself, so a suggestion made without it disagrees with the slide on screen.
 */
export function recommendTemplatesForSlice(
  { heading, contents }: BlockSlice,
  templateNames: readonly string[],
): string[] {
  return recommendTemplatesForBlock(profileBlockContents(contents, { heading }), templateNames)
    .recommended;
}

function slicePastHeading(doc: MarkdownDocument, headingNode: MarkdownHeading): BlockSlice {
  const heading = extractPlainText(headingNode).trim();
  const children = doc.children;
  const startIdx = children.indexOf(headingNode);
  const out: MarkdownBlockNode[] = [];
  for (let i = startIdx + 1; i < children.length; i++) {
    const node = children[i];
    if (node.type === 'heading') break;
    out.push(node);
  }
  return { heading, contents: out };
}

/**
 * The section of the heading whose source range covers `lineNumber`
 * (1-indexed), or `null` when that line is not a heading. Callers that re-run
 * on every keystroke should pass the context's debounced `markdownDoc`.
 */
export function findBlockSliceAtLineInDoc(
  doc: MarkdownDocument,
  lineNumber: number,
): BlockSlice | null {
  for (const node of doc.children) {
    if (node.type !== 'heading') continue;
    const pos = node.position;
    if (!pos) continue;
    if (pos.start.line <= lineNumber && pos.end.line >= lineNumber) {
      return slicePastHeading(doc, node);
    }
  }
  return null;
}

/**
 * Parse `source` and return the section of the Nth top-level heading
 * (0-indexed). Used by the WYSIWYG path, which knows the heading's
 * index in the Tiptap doc but not its source line.
 */
export function findBlockSliceByHeadingIndex(
  source: string,
  headingIndex: number,
): BlockSlice | null {
  return findBlockSliceByHeadingIndexInDoc(parseMarkdown(source), headingIndex);
}

/** {@link findBlockSliceByHeadingIndex} over an already-parsed document. */
export function findBlockSliceByHeadingIndexInDoc(
  doc: MarkdownDocument,
  headingIndex: number,
): BlockSlice | null {
  let seen = 0;
  for (const node of doc.children) {
    if (node.type !== 'heading') continue;
    if (seen === headingIndex) {
      return slicePastHeading(doc, node);
    }
    seen++;
  }
  return null;
}
