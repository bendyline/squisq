/**
 * Write direction of the tree loop: outline command → fence rewrite.
 *
 * parse → op → render → verify-reparse → single-transaction fence replace
 * (one undo step). Reuses the generic `replaceAsciiFenceText` (it only
 * touches codeBlock text, attributes untouched).
 */

import type { Editor } from '@tiptap/react';
import { parseTree, renderTree, type Tree } from '@bendyline/squisq/doc';
import { replaceAsciiFenceText } from '../asciiDiagram/asciiDiagramCommands';
import { findTreeBlockPos, parseTreeForNode } from './TreeViewExtension';
import {
  addItemOp,
  indentItemOp,
  moveItemOp,
  moveItemDownOp,
  moveItemUpOp,
  outdentItemOp,
  removeItemOp,
  renameItemOp,
  toggleDirOp,
  type TreeDropPosition,
} from './treeOps';

export type TreeCommand =
  | {
      kind: 'addItem';
      targetId: string;
      position: 'child' | 'siblingAfter';
      label?: string;
      isDir?: boolean;
    }
  | { kind: 'renameItem'; id: string; label: string }
  | { kind: 'indentItem'; id: string }
  | { kind: 'outdentItem'; id: string }
  | { kind: 'moveItem'; id: string; targetId: string; position: TreeDropPosition }
  | { kind: 'moveItemUp'; id: string }
  | { kind: 'moveItemDown'; id: string }
  | { kind: 'removeItem'; id: string }
  | { kind: 'toggleDir'; id: string }
  /**
   * Several edits as one fence rewrite. Every id names a row of the tree as it
   * is before the batch: a rewrite between them would hand out new ids.
   */
  | { kind: 'batch'; commands: readonly TreeCommand[] };

/** Re-export so the widget can rewrite raw fence text without a second copy. */
export { replaceAsciiFenceText as replaceTreeFenceText } from '../asciiDiagram/asciiDiagramCommands';

function countNodes(nodes: readonly Tree['roots'][number][]): number {
  let n = 0;
  for (const node of nodes) n += 1 + countNodes(node.children);
  return n;
}

function applyOp(editor: Editor, blockId: string, op: (t: Tree) => Tree): boolean {
  const pos = findTreeBlockPos(editor, blockId);
  if (pos === null) return false;
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'codeBlock') return false;
  const tree = parseTreeForNode(node);
  if (!tree) return false;

  const next = op(tree);
  if (next === tree) return false;
  const rendered = renderTree(next);

  // Verify before committing: the rendered art must re-parse to the same
  // node count, or we'd write a tree the outline can't read back.
  if (countNodes(parseTree(rendered).roots) !== countNodes(next.roots)) return false;

  // Promote the fence language to the explicit `tree` tag so this block's
  // identity survives a later flatten → markdown → re-import round-trip.
  return replaceAsciiFenceText(editor, pos, rendered, 'tree');
}

/** The tree with `cmd` applied; the same object when it changes nothing. */
function runCommand(tree: Tree, cmd: TreeCommand): Tree {
  switch (cmd.kind) {
    case 'addItem':
      return addItemOp(tree, cmd.targetId, cmd.position, cmd.label, cmd.isDir);
    case 'renameItem':
      return renameItemOp(tree, cmd.id, cmd.label);
    case 'indentItem':
      return indentItemOp(tree, cmd.id);
    case 'outdentItem':
      return outdentItemOp(tree, cmd.id);
    case 'moveItem':
      return moveItemOp(tree, cmd.id, cmd.targetId, cmd.position);
    case 'moveItemUp':
      return moveItemUpOp(tree, cmd.id);
    case 'moveItemDown':
      return moveItemDownOp(tree, cmd.id);
    case 'removeItem':
      return removeItemOp(tree, cmd.id);
    case 'toggleDir':
      return toggleDirOp(tree, cmd.id);
    case 'batch':
      return cmd.commands.reduce(runCommand, tree);
  }
  const _exhaustive: never = cmd;
  void _exhaustive;
  return tree;
}

export function applyTreeCommand(editor: Editor, blockId: string, cmd: TreeCommand): boolean {
  // Commands may outlive the render that created their controls. Enforce the
  // editor's current authority at dispatch time, not only in widget props.
  if (!editor.isEditable) return false;
  return applyOp(editor, blockId, (tree) => runCommand(tree, cmd));
}
