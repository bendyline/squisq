import type { Node as PMNode } from '@tiptap/pm/model';
import { normalizeShapeKind } from '@bendyline/squisq/doc';

interface PlacedBlock {
  node: PMNode;
  pos: number;
}

/**
 * The blocks after the heading at `pos`, up to the next heading of its level
 * or above. One walk over the siblings: `doc.nodeAt` counts from the start of
 * the document each time, too slow for something done on every key press.
 */
export function blocksUnder(parent: PMNode, index: number, pos: number): PlacedBlock[] {
  const blocks: PlacedBlock[] = [];
  const heading = parent.child(index);
  let next = pos + heading.nodeSize;
  for (let i = index + 1; i < parent.childCount; i++) {
    const node = parent.child(i);
    if (node.type.name === 'heading' && node.attrs.level <= heading.attrs.level) break;
    blocks.push({ node, pos: next });
    next += node.nodeSize;
  }
  return blocks;
}

/**
 * The blocks a layout's text boxes show on the canvas, by position, so the
 * page doesn't show them again. An empty last line isn't one of them: at the
 * end of the document it is the only place left to type.
 */
export function textBoxBlocks(doc: PMNode): Map<number, PMNode> {
  const found = new Map<number, PMNode>();
  doc.descendants((layout, layoutPos, parent, index) => {
    if (parent && layout.type.name === 'heading' && layout.attrs.dataTemplate === 'layout') {
      const blocks = blocksUnder(parent, index, layoutPos);
      // The boxes are the headings of the highest level in the layout.
      let boxLevel = Infinity;
      for (const { node } of blocks)
        if (node.type.name === 'heading') boxLevel = Math.min(boxLevel, node.attrs.level);
      let inBox = false;
      blocks.forEach(({ node, pos }, i) => {
        if (node.type.name === 'heading') {
          inBox =
            node.attrs.level === boxLevel && normalizeShapeKind(node.attrs.dataTemplate) === 'text';
        } else if (node.type.name === 'horizontalRule') {
          inBox = false;
        } else if (inBox) {
          const last = (blocks[i + 1]?.node.type.name ?? 'heading') === 'heading';
          if (!last || node.type.name !== 'paragraph' || node.content.size > 0)
            found.set(pos, node);
        }
      });
    }
    return !layout.isTextblock;
  });
  return found;
}
