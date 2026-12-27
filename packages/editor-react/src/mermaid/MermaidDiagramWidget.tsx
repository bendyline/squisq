/** Shared diagram chrome around a lossless Mermaid source/render/edit loop. */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Editor } from '@tiptap/react';
import { Icon } from '../Icon';
import { DiagramMaximizedOverlay } from '../diagram/DiagramMaximizedOverlay';
import { SceneBlockToolbar, type SceneBlockAction } from '../scene/SceneBlockToolbar';
import { SceneSideToolbar } from '../scene/SceneSideToolbar';
import { isMermaidSourceVisible, toggleMermaidSource } from './MermaidDiagramExtension';
import { MermaidDiagramCanvas, type MermaidNodeCanvasAction } from './MermaidDiagramCanvas';
import { MermaidShapePalette, type MermaidPopoverPosition } from './MermaidShapePalette';
import { applyMermaidSourceEdit } from './mermaidCommands';
import { useMermaidDiagramData } from './mermaidData';
import type {
  MermaidDiagramProperty,
  MermaidEditableEdge,
  MermaidEditableModel,
  MermaidEditableNode,
  MermaidEditableText,
  MermaidFlowchartDirection,
  MermaidSelection,
} from './mermaidModel';
import {
  mermaidDiagramProperties,
  mermaidEditableTexts,
  mermaidEditCapabilities,
} from './mermaidModel';
import {
  addMermaidNode,
  changeMermaidNodeShape,
  connectMermaidNodes,
  deleteMermaidNode,
  disconnectMermaidEdge,
  duplicateMermaidNode,
  renameMermaidNode,
  setMermaidEdgeLabel,
  setMermaidFlowchartDirection,
  type MermaidSourceEditResult,
} from './mermaidSourceOps';
import {
  addAdapterNode,
  connectAdapterNodes,
  deleteAdapterText,
  deleteAdapterNode,
  disconnectAdapterEdge,
  duplicateAdapterNode,
  renameAdapterText,
  renameAdapterNode,
  setAdapterEdgeLabel,
  setAdapterProperty,
} from './mermaidSourceAdapters';
import type { MermaidFlowchartShapeId } from './mermaidShapes';
import { DEFAULT_THEME } from '@bendyline/squisq/doc';
import { useMermaidSurfaceTheme } from './mermaidSurfaceTheme';
import type { MermaidThemeStore } from './mermaidThemeStore';

const MIN_DIAGRAM_HEIGHT = 160;
const DEFAULT_DIAGRAM_HEIGHT = 420;
const DIRECTION_PICKER_WIDTH = 344;
const DIRECTION_PICKER_MAX_HEIGHT = 360;
const PROPERTIES_PICKER_WIDTH = 320;
const PROPERTIES_PICKER_MAX_HEIGHT = 520;
const DIRECTION_PICKER_GAP = 6;
const VIEWPORT_GUTTER = 8;
const subscribeToDefaultTheme = () => () => undefined;
const getDefaultTheme = () => DEFAULT_THEME;

export interface MermaidDiagramWidgetProps {
  editor: Editor;
  blockId: string;
  host?: HTMLElement | null;
  themeStore?: MermaidThemeStore;
}

function sameSelection(left: MermaidSelection | null, right: MermaidSelection | null): boolean {
  return left?.kind === right?.kind && left?.id === right?.id;
}

function selectionExists(
  model: MermaidEditableModel | null,
  selection: MermaidSelection | null,
): boolean {
  if (!model || !selection) return false;
  if (selection.kind === 'node') return model.nodes.some((node) => node.id === selection.id);
  if (selection.kind === 'edge') return model.edges.some((edge) => edge.id === selection.id);
  return mermaidEditableTexts(model).some((text) => text.id === selection.id);
}

export function MermaidDiagramWidget({
  editor,
  blockId,
  host,
  themeStore,
}: MermaidDiagramWidgetProps) {
  const data = useMermaidDiagramData(editor, blockId);
  const docTheme = useSyncExternalStore(
    themeStore?.subscribe ?? subscribeToDefaultTheme,
    themeStore?.getSnapshot ?? getDefaultTheme,
    themeStore?.getSnapshot ?? getDefaultTheme,
  );
  const theme = useMermaidSurfaceTheme(host, docTheme);
  const [model, setModel] = useState<MermaidEditableModel | null>(null);
  const [selection, setSelection] = useState<MermaidSelection | null>(null);
  const [renaming, setRenaming] = useState<MermaidSelection | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [openPopover, setOpenPopover] = useState<'shape' | 'direction' | 'properties' | null>(null);
  const [editNotice, setEditNotice] = useState('');
  const [maximized, setMaximized] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const inlineRef = useRef<HTMLDivElement>(null);
  const effectiveHeight = dragHeight ?? height;

  const onModelChange = useCallback((next: MermaidEditableModel | null) => {
    setModel(next);
    setSelection((current) => (selectionExists(next, current) ? current : null));
    setRenaming((current) => (selectionExists(next, current) ? current : null));
    setConnectSourceId((id) => (id && next?.nodes.some((node) => node.id === id) ? id : null));
  }, []);

  const applyEdit = useCallback(
    (edit: MermaidSourceEditResult): boolean => {
      if (!edit.ok) {
        setEditNotice(edit.reason ?? 'This Mermaid statement can only be changed in Source.');
        return false;
      }
      const applied = applyMermaidSourceEdit(editor, blockId, edit);
      setEditNotice(applied ? '' : 'The Mermaid code block changed before this edit was applied.');
      return applied;
    },
    [blockId, editor],
  );

  const texts = model ? mermaidEditableTexts(model) : [];
  const selectedNode =
    selection?.kind === 'node'
      ? (model?.nodes.find((node) => node.id === selection.id) ?? null)
      : null;
  const selectedEdge =
    selection?.kind === 'edge'
      ? (model?.edges.find((edge) => edge.id === selection.id) ?? null)
      : null;
  const selectedText =
    selection?.kind === 'text' ? (texts.find((text) => text.id === selection.id) ?? null) : null;
  const editCapabilities = model ? mermaidEditCapabilities(model) : null;
  const diagramProperties = model ? mermaidDiagramProperties(model) : [];

  const beginRename = useCallback((node: MermaidEditableNode) => {
    const next = { kind: 'node' as const, id: node.id };
    setSelection(next);
    setOpenPopover(null);
    setRenaming(next);
  }, []);

  const beginRenameEdge = useCallback((edge: MermaidEditableEdge) => {
    const next = { kind: 'edge' as const, id: edge.id };
    setSelection(next);
    setOpenPopover(null);
    setRenaming(next);
  }, []);

  const beginRenameText = useCallback((text: MermaidEditableText) => {
    const next = { kind: 'text' as const, id: text.id };
    setSelection(next);
    setOpenPopover(null);
    setRenaming(next);
  }, []);

  const commitRename = useCallback(
    (nodeId: string, label: string): boolean => {
      const node = model?.nodes.find((candidate) => candidate.id === nodeId);
      if (!data || !node) return false;
      if (label.trim() === node.label) {
        setRenaming(null);
        return true;
      }
      const applied = applyEdit(
        model?.kind === 'flowchart'
          ? renameMermaidNode(data.source, node, label)
          : model
            ? renameAdapterNode(data.source, model, node, label)
            : { ok: false, source: data.source },
      );
      if (applied) setRenaming(null);
      return applied;
    },
    [applyEdit, data, model],
  );

  const commitEdgeLabel = useCallback(
    (edgeId: string, label: string): boolean => {
      const edge = model?.edges.find((candidate) => candidate.id === edgeId);
      if (!data || !model || !edge) return false;
      if (label.trim() === edge.label.trim()) {
        setRenaming(null);
        return true;
      }
      const applied = applyEdit(
        model.kind === 'flowchart'
          ? setMermaidEdgeLabel(data.source, model, edge, label)
          : setAdapterEdgeLabel(data.source, model, edge, label),
      );
      if (applied) setRenaming(null);
      return applied;
    },
    [applyEdit, data, model],
  );

  const commitTextLabel = useCallback(
    (textId: string, label: string): boolean => {
      const text = model ? mermaidEditableTexts(model).find((item) => item.id === textId) : null;
      if (!data || !model || !text) return false;
      if (label.trim() === text.label.trim()) {
        setRenaming(null);
        return true;
      }
      let edit: MermaidSourceEditResult;
      if (model.kind !== 'flowchart') {
        edit = renameAdapterText(data.source, model, text, label);
      } else if (text.target === 'node') {
        const node = model.nodes.find((item) => item.id === text.targetId);
        edit = node
          ? renameMermaidNode(data.source, node, label)
          : { ok: false, source: data.source, reason: 'The selected node no longer exists.' };
      } else if (text.target === 'edge') {
        const edge = model.edges.find((item) => item.id === text.targetId);
        edit = edge
          ? setMermaidEdgeLabel(data.source, model, edge, label)
          : { ok: false, source: data.source, reason: 'The selected edge no longer exists.' };
      } else {
        edit = {
          ok: false,
          source: data.source,
          reason: 'This label can only be edited in Source.',
        };
      }
      const applied = applyEdit(edit);
      if (applied) setRenaming(null);
      return applied;
    },
    [applyEdit, data, model],
  );

  const beginConnect = useCallback((nodeId?: string) => {
    setConnecting(true);
    setConnectSourceId(nodeId ?? null);
    setRenaming(null);
    if (nodeId) setSelection({ kind: 'node', id: nodeId });
    setEditNotice('');
  }, []);

  const handleSelectNode = useCallback(
    (nodeId: string | null) => {
      if (!connecting || !nodeId || !model || !data) {
        const next = nodeId ? { kind: 'node' as const, id: nodeId } : null;
        setSelection(next);
        setRenaming((current) => (sameSelection(current, next) ? current : null));
        return;
      }
      if (!connectSourceId) {
        setConnectSourceId(nodeId);
        setSelection({ kind: 'node', id: nodeId });
        return;
      }
      const applied = applyEdit(
        model.kind === 'flowchart'
          ? connectMermaidNodes(data.source, model, connectSourceId, nodeId)
          : connectAdapterNodes(data.source, model, connectSourceId, nodeId),
      );
      if (applied) {
        setConnecting(false);
        setConnectSourceId(null);
        setSelection({ kind: 'node', id: nodeId });
      }
    },
    [applyEdit, connectSourceId, connecting, data, model],
  );

  const handleSelect = useCallback(
    (next: MermaidSelection | null) => {
      if (!next || next.kind === 'node') {
        handleSelectNode(next?.id ?? null);
        return;
      }
      if (connecting && next.kind === 'text') {
        const text = model ? mermaidEditableTexts(model).find((item) => item.id === next.id) : null;
        if (text?.target === 'node') {
          handleSelectNode(text.targetId);
          return;
        }
      }
      setSelection(next);
      setRenaming((current) => (sameSelection(current, next) ? current : null));
    },
    [connecting, handleSelectNode, model],
  );

  const handleNodeAction = useCallback(
    (action: MermaidNodeCanvasAction, nodeId: string) => {
      if (!model || !data) return;
      const node = model.nodes.find((candidate) => candidate.id === nodeId);
      if (!node) return;
      const nodeCapabilities = mermaidEditCapabilities(model);
      setSelection({ kind: 'node', id: nodeId });
      setRenaming(null);
      switch (action) {
        case 'rename':
          if (nodeCapabilities.renameNode) beginRename(node);
          break;
        case 'shape':
          if (nodeCapabilities.shape) setOpenPopover('shape');
          break;
        case 'duplicate': {
          if (!nodeCapabilities.duplicateNode) break;
          const result =
            model.kind === 'flowchart'
              ? duplicateMermaidNode(data.source, model, node)
              : duplicateAdapterNode(data.source, model, node);
          if (applyEdit(result) && result.nodeId) setSelection({ kind: 'node', id: result.nodeId });
          break;
        }
        case 'connect':
          if (nodeCapabilities.connect) beginConnect(nodeId);
          break;
        case 'delete':
          if (!nodeCapabilities.deleteNode) break;
          if (
            applyEdit(
              model.kind === 'flowchart'
                ? deleteMermaidNode(data.source, model, nodeId)
                : deleteAdapterNode(data.source, model, node),
            )
          ) {
            setSelection(null);
            setConnectSourceId(null);
          }
          break;
      }
    },
    [applyEdit, beginConnect, beginRename, data, model],
  );

  const handleDisconnect = useCallback(
    (edgeId: string) => {
      if (!model || !data) return;
      const edge = model.edges.find((candidate) => candidate.id === edgeId);
      if (!edge) return;
      if (
        applyEdit(
          model.kind === 'flowchart'
            ? disconnectMermaidEdge(data.source, model, edge)
            : disconnectAdapterEdge(data.source, model, edge),
        )
      ) {
        setSelection(null);
        setRenaming(null);
      }
    },
    [applyEdit, data, model],
  );

  const handleDeleteText = useCallback(
    (textId: string) => {
      if (!model || !data) return;
      const text = mermaidEditableTexts(model).find((item) => item.id === textId);
      if (!text || !text.deletable) return;
      let edit: MermaidSourceEditResult;
      if (model.kind !== 'flowchart') {
        edit = deleteAdapterText(data.source, model, text);
      } else if (text.target === 'node') {
        edit = deleteMermaidNode(data.source, model, text.targetId);
      } else if (text.target === 'edge') {
        const edge = model.edges.find((item) => item.id === text.targetId);
        edit = edge
          ? setMermaidEdgeLabel(data.source, model, edge, '')
          : { ok: false, source: data.source, reason: 'The selected edge no longer exists.' };
      } else {
        edit = {
          ok: false,
          source: data.source,
          reason: 'This label can only be removed in Source.',
        };
      }
      if (applyEdit(edit)) {
        setSelection(null);
        setRenaming(null);
      }
    },
    [applyEdit, data, model],
  );

  const onResizeStart = useCallback(
    (event: React.PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const startY = event.clientY;
      const startHeight =
        inlineRef.current?.getBoundingClientRect().height ??
        effectiveHeight ??
        DEFAULT_DIAGRAM_HEIGHT;
      const heightAt = (clientY: number) =>
        Math.max(MIN_DIAGRAM_HEIGHT, Math.round(startHeight + clientY - startY));
      const previousCursor = document.body.style.cursor;
      const previousSelect = document.body.style.userSelect;
      document.body.style.cursor = 'ns-resize';
      document.body.style.userSelect = 'none';
      const onMove = (moveEvent: PointerEvent) => setDragHeight(heightAt(moveEvent.clientY));
      const onEnd = (endEvent: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousSelect;
        setDragHeight(null);
        // A cancelled pointer reports no usable position.
        if (endEvent.type === 'pointerup') setHeight(heightAt(endEvent.clientY));
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
    },
    [effectiveHeight],
  );

  useEffect(() => {
    if (!editNotice) return;
    const timeout = window.setTimeout(() => setEditNotice(''), 7000);
    return () => window.clearTimeout(timeout);
  }, [editNotice]);

  if (!data) return null;
  const sourceVisible = isMermaidSourceVisible(editor, blockId);
  const sourceShown = sourceVisible && !maximized;
  const structured = model !== null;
  const nodeNoun = model && model.kind !== 'flowchart' ? model.nodeNoun : 'Node';
  const hasNonDirectionProperties = diagramProperties.some(
    (property) => property.id !== 'direction',
  );

  const actions: SceneBlockAction[] = [
    {
      id: 'add-node',
      label: nodeNoun,
      icon: <Icon icon="fa-solid fa-plus" />,
      title: editCapabilities?.addNode
        ? `Add Mermaid ${nodeNoun.toLowerCase()}`
        : 'This Mermaid grammar cannot represent an isolated node',
      disabled: !editCapabilities?.addNode,
      onClick: () => {
        if (!model) return;
        const result =
          model.kind === 'flowchart'
            ? addMermaidNode(data.source, model)
            : addAdapterNode(data.source, model);
        if (applyEdit(result) && result.nodeId) setSelection({ kind: 'node', id: result.nodeId });
      },
    },
    {
      id: 'connect',
      label: 'Connect',
      icon: <Icon icon="fa-solid fa-link" />,
      title: connecting
        ? 'Cancel connection'
        : editCapabilities?.connect
          ? `Connect two Mermaid ${nodeNoun.toLowerCase()}s`
          : (editCapabilities?.connectionHint ??
            'This Mermaid grammar has no explicit connections'),
      disabled: !editCapabilities?.connect || (selection !== null && selection.kind !== 'node'),
      active: connecting,
      onClick: () => {
        if (connecting) {
          setConnecting(false);
          setConnectSourceId(null);
        } else beginConnect(selectedNode?.id);
      },
    },
    {
      id: 'rename-label',
      label: selectedEdge ? 'Label' : selectedText ? 'Text' : 'Rename',
      icon: <Icon icon="fa-solid fa-pen" />,
      title: selectedEdge
        ? 'Edit connection label'
        : selectedText
          ? 'Edit Mermaid text'
          : 'Rename Mermaid node',
      disabled:
        (!selectedNode || !editCapabilities?.renameNode) &&
        (!selectedEdge || !editCapabilities?.edgeLabel) &&
        !selectedText,
      active: renaming !== null,
      onClick: () => {
        if (selectedNode) beginRename(selectedNode);
        else if (selectedEdge) beginRenameEdge(selectedEdge);
        else if (selectedText) beginRenameText(selectedText);
      },
    },
    {
      id: 'node-shape',
      label: 'Shape',
      icon: <Icon icon="fa-solid fa-shapes" />,
      title: editCapabilities?.shape
        ? 'Change Mermaid node shape'
        : 'Shapes are defined by this diagram grammar',
      disabled: !selectedNode || !editCapabilities?.shape,
      active: openPopover === 'shape',
      onClick: () => setOpenPopover((value) => (value === 'shape' ? null : 'shape')),
      popover:
        openPopover === 'shape' && selectedNode ? (
          <MermaidShapePalette
            selected={selectedNode.shape}
            onClose={() => setOpenPopover(null)}
            onPick={(shape: MermaidFlowchartShapeId) => {
              applyEdit(changeMermaidNodeShape(data.source, selectedNode, shape));
              setOpenPopover(null);
            }}
          />
        ) : undefined,
    },
    {
      id: 'duplicate-node',
      label: 'Duplicate',
      icon: <Icon icon="fa-solid fa-copy" />,
      disabled: !selectedNode || !editCapabilities?.duplicateNode,
      onClick: () => selectedNode && handleNodeAction('duplicate', selectedNode.id),
    },
    {
      id: 'disconnect-edge',
      label: 'Disconnect',
      icon: <Icon icon="fa-solid fa-link-slash" />,
      disabled: !selectedEdge || !editCapabilities?.disconnect,
      onClick: () => selectedEdge && handleDisconnect(selectedEdge.id),
    },
    {
      id: 'delete-node',
      label:
        selectedText?.target === 'node'
          ? 'Delete node'
          : selectedText?.target === 'edge'
            ? 'Remove label'
            : selectedText
              ? 'Delete text'
              : 'Delete',
      icon: <Icon icon="fa-solid fa-trash" />,
      danger: true,
      disabled:
        (!selectedNode || !editCapabilities?.deleteNode) &&
        (!selectedText || !selectedText.deletable),
      onClick: () => {
        if (selectedNode) handleNodeAction('delete', selectedNode.id);
        else if (selectedText) handleDeleteText(selectedText.id);
      },
    },
    {
      id: 'direction',
      label: 'Direction',
      icon: <Icon icon="fa-solid fa-arrows-up-down-left-right" />,
      disabled: !editCapabilities?.direction,
      active: openPopover === 'direction',
      onClick: () => setOpenPopover((value) => (value === 'direction' ? null : 'direction')),
      popover:
        openPopover === 'direction' && model?.direction ? (
          <MermaidDirectionPicker
            selected={model.direction}
            onClose={() => setOpenPopover(null)}
            onPick={(direction) => {
              applyEdit(
                model.kind === 'flowchart'
                  ? setMermaidFlowchartDirection(data.source, direction)
                  : setAdapterProperty(data.source, model, 'direction', direction),
              );
              setOpenPopover(null);
            }}
          />
        ) : undefined,
    },
    {
      id: 'diagram-properties',
      label: 'Properties',
      icon: <Icon icon="fa-solid fa-sliders" />,
      title: 'Edit Mermaid diagram properties',
      disabled: !structured || !hasNonDirectionProperties,
      active: openPopover === 'properties',
      onClick: () => setOpenPopover((value) => (value === 'properties' ? null : 'properties')),
      popover:
        openPopover === 'properties' && model && hasNonDirectionProperties ? (
          <MermaidPropertiesPalette
            properties={diagramProperties.filter((property) => property.id !== 'direction')}
            onClose={() => setOpenPopover(null)}
            onApply={(values) => {
              let nextSource = data.source;
              for (const [propertyId, value] of Object.entries(values)) {
                if (model.kind === 'flowchart') continue;
                const next = setAdapterProperty(nextSource, model, propertyId, value);
                if (next.ok) nextSource = next.source;
              }
              applyEdit({
                ok: nextSource !== data.source,
                source: nextSource,
                reason: 'The diagram properties are unchanged.',
              });
              setOpenPopover(null);
            }}
          />
        ) : undefined,
    },
    {
      id: 'mermaid-source',
      label: 'Source',
      icon: <Icon icon="fa-solid fa-code" />,
      title: sourceShown ? 'Hide Mermaid source' : 'Edit Mermaid source',
      onClick: () => {
        // The source opens in the page, behind the larger view.
        setMaximized(false);
        if (!maximized || !sourceVisible) toggleMermaidSource(editor, blockId);
      },
    },
  ];
  const toolbar = <SceneBlockToolbar actions={actions} />;
  const canvas = (
    <MermaidDiagramCanvas
      source={data.source}
      theme={theme}
      maximized={maximized}
      onToggleMaximize={() => setMaximized((value) => !value)}
      selection={selection}
      renaming={renaming}
      connecting={connecting}
      connectSourceId={connectSourceId}
      onModelChange={onModelChange}
      onSelect={handleSelect}
      onNodeAction={handleNodeAction}
      onEditEdgeLabel={(id) => {
        const edge = model?.edges.find((candidate) => candidate.id === id);
        if (edge) beginRenameEdge(edge);
      }}
      onEditText={(id) => {
        const text = texts.find((item) => item.id === id);
        if (text) beginRenameText(text);
      }}
      onCommitRename={commitRename}
      onCommitEdgeLabel={commitEdgeLabel}
      onCommitText={commitTextLabel}
      onCancelRename={() => setRenaming(null)}
      onCancelEdgeLabel={() => setRenaming(null)}
      onCancelText={() => setRenaming(null)}
      onDisconnectEdge={handleDisconnect}
      onDeleteText={handleDeleteText}
    />
  );

  const notice = editNotice && (
    <div className="squisq-mermaid-edit-notice" role="status">
      {editNotice} Open Source for the full Mermaid syntax.
    </div>
  );

  if (maximized) {
    return (
      <div
        className="squisq-diagram-inline-placeholder"
        style={effectiveHeight != null ? { height: effectiveHeight } : undefined}
      >
        <DiagramMaximizedOverlay host={host ?? null} onClose={() => setMaximized(false)}>
          <div className="squisq-scene-block-max">
            {canvas}
            <div className="squisq-scene-side-toolbar">{toolbar}</div>
            {notice}
          </div>
        </DiagramMaximizedOverlay>
      </div>
    );
  }

  return (
    <div className="squisq-scene-shell squisq-mermaid-shell">
      <SceneSideToolbar>{toolbar}</SceneSideToolbar>
      <div
        className="squisq-diagram-inline"
        ref={inlineRef}
        style={effectiveHeight != null ? { height: effectiveHeight } : undefined}
        data-height-pinned={effectiveHeight != null ? 'true' : undefined}
      >
        {canvas}
        <div
          className="squisq-diagram-resize-handle"
          onPointerDown={onResizeStart}
          onDoubleClick={() => {
            setDragHeight(null);
            setHeight(null);
          }}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize diagram height"
          title="Drag to resize · double-click to reset"
        />
      </div>
      {notice}
    </div>
  );
}

function useDismissibleMermaidPopover(
  ref: { readonly current: Element | null },
  onClose: () => void,
) {
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest('.squisq-scene-block-toolbar')) return;
      if (ref.current && !ref.current.contains(target)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // The topmost surface is the one that closes, not a maximized canvas too.
      event.stopPropagation();
      onClose();
    };
    // Capture phase: a canvas inside the document keeps these events to itself.
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose, ref]);
}

function useClampedMermaidPopoverPosition(
  ref: { readonly current: HTMLElement | null },
  preferredWidth: number,
  preferredMaxHeight: number,
): MermaidPopoverPosition | null {
  const [position, setPosition] = useState<MermaidPopoverPosition | null>(null);
  useLayoutEffect(() => {
    const picker = ref.current;
    const anchor = picker?.parentElement;
    if (!picker || !anchor) return;

    const editorShell = picker.closest('.squisq-editor-shell') as HTMLElement | null;
    const statusBar = editorShell?.querySelector('.squisq-status-bar') as HTMLElement | null;
    const measure = () => {
      const anchorRect = anchor.getBoundingClientRect();
      const shellRect = editorShell?.getBoundingClientRect();
      const statusRect = statusBar?.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
      const boundaryTop = Math.max(VIEWPORT_GUTTER, (shellRect?.top ?? 0) + VIEWPORT_GUTTER);
      const boundaryBottom =
        Math.min(viewportHeight, statusRect?.top ?? viewportHeight) - VIEWPORT_GUTTER;
      const targetHeight = Math.min(
        preferredMaxHeight,
        // The 1px borders count towards the box, not towards scrollHeight.
        picker.scrollHeight + 2,
        Math.floor(viewportHeight * 0.7),
      );
      const belowTop = anchorRect.bottom + DIRECTION_PICKER_GAP;
      const roomBelow = Math.max(0, boundaryBottom - belowTop);
      const roomAbove = Math.max(0, anchorRect.top - DIRECTION_PICKER_GAP - boundaryTop);
      const opensAbove = roomBelow < targetHeight && roomAbove > roomBelow;
      const availableHeight = opensAbove ? roomAbove : roomBelow;
      const maxHeight = Math.max(0, Math.min(targetHeight, Math.floor(availableHeight)));
      const top = opensAbove
        ? Math.max(boundaryTop, anchorRect.top - DIRECTION_PICKER_GAP - maxHeight)
        : belowTop;
      const width = Math.max(0, Math.min(preferredWidth, viewportWidth - VIEWPORT_GUTTER * 2));
      const opensLeft = Boolean(anchor.closest('.squisq-scene-side-toolbar'));
      const preferredLeft = opensLeft
        ? anchorRect.left - DIRECTION_PICKER_GAP - width
        : anchorRect.left;
      const left = Math.max(
        VIEWPORT_GUTTER,
        Math.min(preferredLeft, viewportWidth - width - VIEWPORT_GUTTER),
      );
      const next: MermaidPopoverPosition = {
        position: 'fixed',
        top: Math.round(top),
        left: Math.round(left),
        right: 'auto',
        width: Math.round(width),
        maxHeight,
      };
      setPosition((current) =>
        current &&
        current.top === next.top &&
        current.left === next.left &&
        current.width === next.width &&
        current.maxHeight === next.maxHeight
          ? current
          : next,
      );
    };

    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(anchor);
    if (editorShell) observer?.observe(editorShell);
    if (statusBar) observer?.observe(statusBar);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [preferredMaxHeight, preferredWidth, ref]);
  return position;
}

function MermaidPropertiesPalette({
  properties,
  onApply,
  onClose,
}: {
  properties: readonly MermaidDiagramProperty[];
  onApply: (values: Readonly<Record<string, string | boolean>>) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(properties.map((property) => [property.id, property.value])),
  );
  const setValue = (id: string, value: string | boolean) =>
    setValues((current) => ({ ...current, [id]: value }));
  const ref = useRef<HTMLFormElement>(null);
  useDismissibleMermaidPopover(ref, onClose);
  const position = useClampedMermaidPopoverPosition(
    ref,
    PROPERTIES_PICKER_WIDTH,
    PROPERTIES_PICKER_MAX_HEIGHT,
  );

  return (
    <form
      ref={ref}
      className="squisq-mermaid-properties"
      role="dialog"
      aria-label="Mermaid diagram properties"
      style={position ?? { visibility: 'hidden' }}
      onSubmit={(event) => {
        event.preventDefault();
        onApply(values);
      }}
    >
      <div className="squisq-mermaid-properties-header">
        <strong>Diagram properties</strong>
        <button type="button" onClick={onClose} aria-label="Close diagram properties">
          <Icon icon="fa-solid fa-xmark" />
        </button>
      </div>
      <div className="squisq-mermaid-properties-fields">
        {properties.map((property) => (
          <label key={property.id}>
            {property.type === 'boolean' ? (
              <span className="squisq-mermaid-property-toggle">
                <input
                  type="checkbox"
                  checked={values[property.id] === true}
                  onChange={(event) => setValue(property.id, event.currentTarget.checked)}
                />
                <span>{property.label}</span>
              </span>
            ) : (
              <>
                <span>{property.label}</span>
                {property.type === 'select' ? (
                  <select
                    value={String(values[property.id] ?? '')}
                    onChange={(event) => setValue(property.id, event.currentTarget.value)}
                  >
                    {property.options?.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={String(values[property.id] ?? '')}
                    placeholder={property.placeholder}
                    onChange={(event) => setValue(property.id, event.currentTarget.value)}
                  />
                )}
              </>
            )}
          </label>
        ))}
      </div>
      <div className="squisq-mermaid-properties-footer">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" data-primary="true">
          Apply
        </button>
      </div>
    </form>
  );
}

function MermaidDirectionPicker({
  selected,
  onPick,
  onClose,
}: {
  selected: MermaidFlowchartDirection;
  onPick: (direction: MermaidFlowchartDirection) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDismissibleMermaidPopover(ref, onClose);
  const position = useClampedMermaidPopoverPosition(
    ref,
    DIRECTION_PICKER_WIDTH,
    DIRECTION_PICKER_MAX_HEIGHT,
  );

  const directions: {
    id: Exclude<MermaidFlowchartDirection, 'TD'>;
    label: string;
    detail: string;
  }[] = [
    { id: 'LR', label: 'Horizontal', detail: 'Left to right' },
    { id: 'TB', label: 'Vertical', detail: 'Top to bottom' },
    { id: 'RL', label: 'Horizontal reversed', detail: 'Right to left' },
    { id: 'BT', label: 'Vertical reversed', detail: 'Bottom to top' },
  ];
  return (
    <div
      ref={ref}
      className="squisq-mermaid-direction-picker"
      role="dialog"
      aria-label="Flowchart layout gallery"
      style={position ?? { visibility: 'hidden' }}
    >
      <div className="squisq-mermaid-direction-heading">
        <strong>Flow direction</strong>
        <span>Re-layout this flowchart without changing its content.</span>
      </div>
      {directions.map((direction) => (
        <button
          key={direction.id}
          type="button"
          className="squisq-mermaid-direction-card"
          aria-label={`${direction.label}: ${direction.detail.toLowerCase()}`}
          aria-pressed={selected === direction.id || (selected === 'TD' && direction.id === 'TB')}
          onClick={() => onPick(direction.id)}
        >
          <MermaidDirectionThumbnail direction={direction.id} />
          <span className="squisq-mermaid-direction-copy">
            <strong>{direction.label}</strong>
            <small>{direction.detail}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

function MermaidDirectionThumbnail({
  direction,
}: {
  direction: Exclude<MermaidFlowchartDirection, 'TD'>;
}) {
  const horizontal = direction === 'LR' || direction === 'RL';
  const reversed = direction === 'RL' || direction === 'BT';
  const first = horizontal ? { x: reversed ? 79 : 7, y: 21 } : { x: 43, y: reversed ? 39 : 3 };
  const second = horizontal ? { x: reversed ? 7 : 79, y: 21 } : { x: 43, y: reversed ? 3 : 39 };
  const path =
    direction === 'LR'
      ? 'M41 32H75'
      : direction === 'RL'
        ? 'M79 32H45'
        : direction === 'TB'
          ? 'M60 25V35'
          : 'M60 39V29';
  const arrow =
    direction === 'LR'
      ? '75,32 68,28 68,36'
      : direction === 'RL'
        ? '45,32 52,28 52,36'
        : direction === 'TB'
          ? '60,35 56,28 64,28'
          : '60,29 56,36 64,36';

  return (
    <svg viewBox="0 0 120 64" aria-hidden="true">
      <rect x={first.x} y={first.y} width="34" height="22" rx="3" />
      <rect x={second.x} y={second.y} width="34" height="22" rx="3" />
      <path d={path} />
      <polygon points={arrow} />
      <text x={first.x + 17} y={first.y + 14}>
        A
      </text>
      <text x={second.x + 17} y={second.y + 14}>
        B
      </text>
    </svg>
  );
}
