/**
 * TreeOutlineWidget — the interactive outline editor mounted below a hidden
 * ASCII tree fence. Reads the live tree via `useTreeViewData` and writes
 * every structural edit back as regenerated tree art via `applyTreeCommand`
 * (op → render → verify → single-transaction fence rewrite).
 *
 * Manage-items UX: a toolbar (add file / add folder), inline-editable
 * labels, per-row controls (add child, indent/outdent, move up/down,
 * folder⇄file, delete), and collapse chevrons (widget-local, not
 * persisted). Enter in a label adds a sibling; Backspace on an empty label
 * deletes it.
 */

import { type DragEvent as ReactDragEvent, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import type { TreeNode } from '@bendyline/squisq/doc';
import { Icon } from '../Icon';
import { useTreeViewData } from './treeViewData';
import { applyTreeCommand, type TreeCommand } from './treeViewCommands';
import { containsNode, locate, sanitizeTreeLabel, type TreeDropPosition } from './treeOps';

interface TreeOutlineWidgetProps {
  editor: Editor;
  blockId: string;
  fallbackPos: number;
  host?: HTMLElement | null;
}

interface TreeDropTarget {
  id: string;
  position: TreeDropPosition;
}

const TREE_DRAG_MIME = 'application/x-squisq-tree-node';

function canDropNode(nodes: TreeNode[], sourceId: string, targetId: string): boolean {
  const source = locate(nodes, sourceId);
  return source != null && !containsNode(source.node, targetId);
}

function dropPositionForPointer(event: ReactDragEvent<HTMLElement>): TreeDropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.height <= 0) return 'child';
  const ratio = (event.clientY - rect.top) / rect.height;
  if (ratio < 0.3) return 'before';
  if (ratio > 0.7) return 'after';
  return 'child';
}

export function TreeOutlineWidget({ editor, blockId }: TreeOutlineWidgetProps) {
  const view = useTreeViewData(editor, blockId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const activeDragRef = useRef<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<TreeDropTarget | null>(null);

  const dispatch = (cmd: TreeCommand) => applyTreeCommand(editor, blockId, cmd);
  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearDragState = () => {
    activeDragRef.current = null;
    setDraggedId(null);
    setDropTarget(null);
  };

  const handleDragStart = (event: ReactDragEvent<HTMLElement>, id: string) => {
    event.stopPropagation();
    activeDragRef.current = id;
    setDraggedId(id);
    setDropTarget(null);
    event.dataTransfer.effectAllowed = 'move';
    // Firefox requires a text payload before it starts a native drag.
    event.dataTransfer.setData(TREE_DRAG_MIME, id);
    event.dataTransfer.setData('text/plain', id);
  };

  const handleDragOver = (event: ReactDragEvent<HTMLElement>, targetId: string) => {
    const sourceId = activeDragRef.current;
    if (!sourceId) return;
    event.preventDefault();
    event.stopPropagation();

    if (!view || !canDropNode(view.tree.roots, sourceId, targetId)) {
      event.dataTransfer.dropEffect = 'none';
      setDropTarget(null);
      return;
    }

    const position = dropPositionForPointer(event);
    event.dataTransfer.dropEffect = 'move';
    setDropTarget((current) =>
      current?.id === targetId && current.position === position
        ? current
        : { id: targetId, position },
    );
  };

  const handleDrop = (event: ReactDragEvent<HTMLElement>, targetId: string) => {
    const sourceId = activeDragRef.current;
    if (!sourceId) return;
    event.preventDefault();
    event.stopPropagation();
    const position = dropPositionForPointer(event);
    const canMove = view && canDropNode(view.tree.roots, sourceId, targetId);

    clearDragState();
    if (!canMove) return;
    const moved = dispatch({ kind: 'moveItem', id: sourceId, targetId, position });
    if (moved && position === 'child') {
      // Make the result visible when a node is dropped into a collapsed row.
      setCollapsed((current) => {
        if (!current.has(targetId)) return current;
        const next = new Set(current);
        next.delete(targetId);
        return next;
      });
    }
  };

  if (!view) return null;
  const roots = view.tree.roots;
  const firstRootId = roots[0].id;

  return (
    <div className="squisq-tree-outline">
      <div className="squisq-tree-toolbar">
        <button
          type="button"
          className="squisq-tree-btn"
          title="Add file"
          onClick={() =>
            dispatch({ kind: 'addItem', targetId: firstRootId, position: 'siblingAfter' })
          }
        >
          <Icon icon="fa-solid fa-plus" /> Item
        </button>
        <button
          type="button"
          className="squisq-tree-btn"
          title="Add folder"
          onClick={() =>
            dispatch({
              kind: 'addItem',
              targetId: firstRootId,
              position: 'siblingAfter',
              isDir: true,
            })
          }
        >
          <Icon icon="fa-solid fa-folder-plus" /> Folder
        </button>
      </div>

      <ul className="squisq-tree-rows" role="tree">
        {roots.map((node, index) => (
          <TreeRowView
            key={index}
            node={node}
            collapsed={collapsed}
            draggedId={draggedId}
            dropTarget={dropTarget}
            toggleCollapse={toggleCollapse}
            dispatch={dispatch}
            onDragStart={handleDragStart}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onDragEnd={clearDragState}
          />
        ))}
      </ul>

      {view.warnings.length > 0 ? (
        <div className="squisq-tree-warnings">
          {view.warnings.length} parser note{view.warnings.length === 1 ? '' : 's'}
        </div>
      ) : null}
    </div>
  );
}

function TreeRowView({
  node,
  nested = false,
  collapsed,
  draggedId,
  dropTarget,
  toggleCollapse,
  dispatch,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  node: TreeNode;
  /** Rows nest, so each level adds its indent to the one above. */
  nested?: boolean;
  collapsed: ReadonlySet<string>;
  draggedId: string | null;
  dropTarget: TreeDropTarget | null;
  toggleCollapse: (id: string) => void;
  dispatch: (cmd: TreeCommand) => boolean;
  onDragStart: (event: ReactDragEvent<HTMLElement>, id: string) => void;
  onDragOver: (event: ReactDragEvent<HTMLElement>, id: string) => void;
  onDrop: (event: ReactDragEvent<HTMLElement>, id: string) => void;
  onDragEnd: () => void;
}) {
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsed.has(node.id);
  const isDir = node.isDir || hasChildren;
  // What is being typed, and the label it was typed over: ids and rows can
  // pass to another node when the fence is rewritten, and the text must not.
  const [draft, setDraft] = useState<{ text: string; over: string } | null>(null);
  const label = draft?.over === node.label ? draft.text : node.label;
  const dropPosition = dropTarget?.id === node.id ? dropTarget.position : null;
  const itemClassName = [
    'squisq-tree-item',
    draggedId === node.id ? 'squisq-tree-item--dragging' : '',
    dropPosition ? `squisq-tree-item--drop-${dropPosition}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  /** Save the typed label and run `after` on this row, as one edit. */
  const commit = (...after: TreeCommand[]) => {
    // What a label cannot hold is not written; if only that was typed, nothing is.
    const saved = sanitizeTreeLabel(label);
    const renamed = label !== node.label && saved !== '' && saved !== node.label;
    const commands: TreeCommand[] = renamed
      ? [{ kind: 'renameItem', id: node.id, label }, ...after]
      : after;
    const applied = commands.length > 0 && dispatch({ kind: 'batch', commands });
    if (applied || !renamed) setDraft(null);
  };

  return (
    <li className={itemClassName} role="treeitem" style={{ paddingLeft: nested ? 18 : 0 }}>
      <div
        className="squisq-tree-row"
        onDragOver={(event) => onDragOver(event, node.id)}
        onDrop={(event) => onDrop(event, node.id)}
      >
        {hasChildren ? (
          <button
            type="button"
            className="squisq-tree-chevron"
            aria-label={isCollapsed ? 'Expand' : 'Collapse'}
            onClick={() => toggleCollapse(node.id)}
          >
            <Icon icon={`fa-solid ${isCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'}`} />
          </button>
        ) : (
          <span className="squisq-tree-chevron squisq-tree-chevron--empty" />
        )}
        <button
          type="button"
          className="squisq-tree-icon"
          title={isDir ? 'Make a file' : 'Make a folder'}
          onClick={() => dispatch({ kind: 'toggleDir', id: node.id })}
        >
          <Icon icon={`fa-solid ${isDir ? 'fa-folder' : 'fa-file'}`} />
        </button>
        <input
          className="squisq-tree-label"
          value={label}
          onChange={(e) => setDraft({ text: e.target.value, over: node.label })}
          onBlur={() => commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit({ kind: 'addItem', targetId: node.id, position: 'siblingAfter' });
            } else if (e.key === 'Backspace' && label.length === 0) {
              e.preventDefault();
              commit({ kind: 'removeItem', id: node.id });
            } else if (e.key === 'Tab') {
              e.preventDefault();
              commit({ kind: e.shiftKey ? 'outdentItem' : 'indentItem', id: node.id });
            }
          }}
        />
        <span className="squisq-tree-controls">
          <span
            className="squisq-tree-drag-handle"
            draggable
            aria-hidden="true"
            title={`Drag ${node.label} to move`}
            onDragStart={(event) => onDragStart(event, node.id)}
            onDragEnd={onDragEnd}
          >
            <Icon icon="fa-solid fa-grip-vertical" />
          </span>
          <button
            type="button"
            title="Add child"
            onClick={() => dispatch({ kind: 'addItem', targetId: node.id, position: 'child' })}
          >
            <Icon icon="fa-solid fa-plus" />
          </button>
          <button
            type="button"
            title="Outdent"
            onClick={() => dispatch({ kind: 'outdentItem', id: node.id })}
          >
            <Icon icon="fa-solid fa-outdent" />
          </button>
          <button
            type="button"
            title="Indent"
            onClick={() => dispatch({ kind: 'indentItem', id: node.id })}
          >
            <Icon icon="fa-solid fa-indent" />
          </button>
          <button
            type="button"
            title="Move up"
            onClick={() => dispatch({ kind: 'moveItemUp', id: node.id })}
          >
            <Icon icon="fa-solid fa-arrow-up" />
          </button>
          <button
            type="button"
            title="Move down"
            onClick={() => dispatch({ kind: 'moveItemDown', id: node.id })}
          >
            <Icon icon="fa-solid fa-arrow-down" />
          </button>
          <button
            type="button"
            title="Delete"
            className="squisq-tree-delete"
            onClick={() => dispatch({ kind: 'removeItem', id: node.id })}
          >
            <Icon icon="fa-solid fa-trash" />
          </button>
        </span>
      </div>
      {hasChildren && !isCollapsed ? (
        <ul className="squisq-tree-rows" role="group">
          {node.children.map((child, index) => (
            <TreeRowView
              key={index}
              node={child}
              nested
              collapsed={collapsed}
              draggedId={draggedId}
              dropTarget={dropTarget}
              toggleCollapse={toggleCollapse}
              dispatch={dispatch}
              onDragStart={onDragStart}
              onDragOver={onDragOver}
              onDrop={onDrop}
              onDragEnd={onDragEnd}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
