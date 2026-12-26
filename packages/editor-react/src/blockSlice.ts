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
import { extractPlainText } from '@bendyline/squisq/markdown';
import type {
  MarkdownBlockNode,
  MarkdownDocument,
  MarkdownHeading,
} from '@bendyline/squisq/markdown';
import type { Block } from '@bendyline/squisq/schemas';
import { profileBlockContents, recommendTemplatesForBlock } from '@bendyline/squisq/recommend';
import { headingKey, pairHeadings, parsedHeadingKey } from './headingPairs';

/** A top-level heading of the Write view: its place among them all. */
export interface ViewHeading {
  index: number;
  keys: readonly string[];
}

/**
 * The top-level heading of the Write view that holds `pos`. Null outside one,
 * and for a heading inside a quote or list, which starts no block.
 */
export function viewHeadingAt(doc: ProseMirrorNode, pos: number): ViewHeading | null {
  const keys: string[] = [];
  let index = -1;
  doc.forEach((node, offset) => {
    if (node.type.name !== 'heading') return;
    if (offset <= pos && pos < offset + node.nodeSize) index = keys.length;
    keys.push(headingKey(node.attrs.level as number, node.textContent));
  });
  return index < 0 ? null : { index, keys };
}

function findHeading<T>(
  { index, keys }: ViewHeading,
  parsed: readonly T[],
  headingOf: (item: T) => MarkdownHeading,
): T | null {
  const places = pairHeadings(
    keys,
    parsed.map((item) => parsedHeadingKey(headingOf(item))),
  );
  return parsed[places[index]!] ?? null;
}

/** The block that a heading of the Write view starts, if it starts one. */
export function blockOfHeading(blocks: Block[], heading: ViewHeading | null): Block | null {
  if (heading === null) return null;
  const withHeading = flattenBlocks(blocks).filter((block) => block.sourceHeading);
  return findHeading(heading, withHeading, (block) => block.sourceHeading!);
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

/** The section under a heading of the Write view, if the document has it. */
export function sliceOfHeading(doc: MarkdownDocument, heading: ViewHeading): BlockSlice | null {
  const headings = doc.children.filter((node) => node.type === 'heading');
  const found = findHeading(heading, headings, (node) => node);
  return found && slicePastHeading(doc, found);
}
