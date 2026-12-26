/**
 * The section walk that drawing and layout editing share: a section's child
 * headings and the id each one is found by.
 */

import type { Editor } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { parsePandocAttrTokens, type HeadingAttributes } from '@bendyline/squisq/markdown';
import { blocksUnder } from '../scene/textBoxBlocks';

export interface HeadingLocation {
  /** Node start position in the doc (absolute). */
  pos: number;
  /** The heading PMNode. */
  node: PMNode;
  /** Id among its siblings: explicit `#id` if set, otherwise the slugified text. */
  id: string;
}

/**
 * Slugify heading text the same way `core/src/doc/markdownToDoc.ts` does
 * (so an unset `#id` round-trips cleanly).
 */
function slugify(text: string): string {
  const out = text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return out || 'block';
}

function getHeadingText(node: PMNode): string {
  let text = '';
  node.content.forEach((child) => {
    if (child.isText) text += child.text ?? '';
  });
  return text;
}

function getHeadingAttrs(node: PMNode): HeadingAttributes {
  const raw = (node.attrs as Record<string, unknown>).dataBlockAttrs;
  if (typeof raw === 'string' && raw.length > 0) {
    return parsePandocAttrTokens(raw);
  }
  return {};
}

/**
 * One id per sibling, since an edit finds its heading by id: a repeated label
 * gets `-2`, `-3` in document order, as in `markdownToDoc`. Authored ids are
 * set aside first, so a slug never takes one that a connector may name.
 */
function siblingIds(headings: readonly PMNode[]): string[] {
  const authored = headings.map((node) => getHeadingAttrs(node).id);
  const reserved = new Set(authored);
  const used = new Set<string>();
  return headings.map((node, i) => {
    const own = authored[i];
    const base = own ?? slugify(getHeadingText(node));
    let id = base;
    for (let n = 2; used.has(id) || (id !== own && reserved.has(id)); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  });
}

/**
 * Find the diagram section that starts at `parentPos` (the position of the
 * parent heading with `dataTemplate === 'diagram'`). Returns the headings
 * that should appear as diagram nodes — defined as every heading at the
 * **shallowest** depth greater than the parent within the section, until
 * the next equal-or-shallower heading.
 *
 * Using the shallowest deeper depth (rather than a strict parentDepth + 1)
 * mirrors `markdownToDoc`'s stack behavior: when authors skip a level
 * (e.g. `# parent` + `### child`), those `###` headings are still treated
 * as direct children of the `#` parent. Any headings deeper than the
 * detected child depth are sub-sections of a node and are not surfaced as
 * separate diagram nodes.
 */
export function listDiagramChildren(editor: Editor, parentPos: number): HeadingLocation[] {
  return diagramChildrenOf(editor.state.doc, parentPos);
}

/** {@link listDiagramChildren} for a document that is not (yet) the editor's. */
export function diagramChildrenOf(doc: PMNode, parentPos: number): HeadingLocation[] {
  const parent = doc.nodeAt(parentPos);
  if (!parent || parent.type.name !== 'heading') return [];
  const at = doc.resolve(parentPos);
  const headings = blocksUnder(at.parent, at.index(), parentPos).filter(
    ({ node }) => node.type.name === 'heading',
  );
  // The shapes are the headings of the highest level in the section.
  const childDepth = Math.min(...headings.map(({ node }) => node.attrs.level as number));
  const found = headings.filter(({ node }) => node.attrs.level === childDepth);
  const ids = siblingIds(found.map(({ node }) => node));
  return found.map(({ pos, node }, i) => ({ pos, node, id: ids[i] }));
}
