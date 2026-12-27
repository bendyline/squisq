/**
 * Tiptap commands for drawing editing.
 *
 * The drawing counterpart to `diagramCommands.ts`. Each command finds a
 * shape's child heading inside a `{[drawing]}` section and mutates its
 * `{[shape …]}` annotation (the `dataTemplate` + `dataTemplateParams` node
 * attrs) or its text. Geometry/style live in the annotation params; the
 * shape's id lives in `dataBlockAttrs` (`#id`). All edits round-trip back to
 * markdown via `tiptapBridge` — no parallel data store.
 *
 * The section walk + a node rename are identical to diagrams, so those
 * generic helpers are reused from `diagramCommands.ts`.
 */

import type { Editor } from '@tiptap/react';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import {
  parsePandocAttrTokens,
  serializePandocAttributes,
  quoteAttrValue,
  type HeadingAttributes,
} from '@bendyline/squisq/markdown';
import { diagramChildrenOf } from '../../diagram/diagramCommands';
import { nodeAtOrNull } from '../nodeAtOrNull';
import { childInsertPos, headingRange, runEdit } from './layoutCommands';

export interface DrawingChild {
  /** Heading node start position (absolute). */
  pos: number;
  node: PMNode;
  /** Computed id, unique in the drawing (explicit `#id`, else slugified text). */
  id: string;
  /** Shape/connector kind from the `{[…]}` annotation (`dataTemplate`). */
  kind: string | null;
  /** Parsed `{[…]}` params (`dataTemplateParams`). */
  params: Record<string, string>;
  /** The heading's `{#id …}` block. */
  attrs: HeadingAttributes;
  /** Position and connections, from the annotation or the `{#id …}` block, which wins. */
  meta: NonNullable<HeadingAttributes['blockMeta']>;
  /** Heading text (the shape label). */
  text: string;
}

/** List the drawing's child shapes/connectors with their annotation parsed. */
export function listDrawingChildren(editor: Editor, parentPos: number): DrawingChild[] {
  return drawingChildrenOf(editor.state.doc, parentPos);
}

function drawingChildrenOf(doc: PMNode, parentPos: number): DrawingChild[] {
  return diagramChildrenOf(doc, parentPos).map((c) => {
    const a = c.node.attrs as { dataTemplate?: string | null; dataTemplateParams?: string | null };
    const tag = parsePandocAttrTokens(a.dataTemplateParams ?? '');
    const attrs = blockAttrs(c.node);
    return {
      pos: c.pos,
      node: c.node,
      id: c.id,
      kind: a.dataTemplate ?? null,
      params: tag.params ?? {},
      attrs,
      meta: { ...tag.blockMeta, ...attrs.blockMeta },
      text: headingText(c.node),
    };
  });
}

/**
 * Insert a new shape as a child heading at the end of the drawing section.
 * The heading carries `dataTemplate=<kind>`, `dataTemplateParams=<geometry>`,
 * and `dataBlockAttrs="#<id>"`, so it round-trips to `### label {#id} {[kind …]}`.
 */
export function addShape(
  editor: Editor,
  parentPos: number,
  id: string,
  kind: string,
  params: Record<string, string>,
  label = '',
): boolean {
  const parent = nodeAtOrNull(editor.state.doc, parentPos);
  if (!parent || parent.type.name !== 'heading') return false;
  const childDepth = childDepthFor(editor, parentPos, parent);
  const insertPos = childInsertPos(editor, parentPos);
  const tParams = serializeParams(params);

  return runEdit(editor, ({ tr, state }) => {
    const headingType = state.schema.nodes.heading;
    if (!headingType) return false;
    const content = label.length > 0 ? state.schema.text(label) : null;
    const heading = headingType.create(
      {
        level: childDepth,
        dataTemplate: kind,
        dataTemplateParams: tParams.length > 0 ? tParams : null,
        dataBlockAttrs: idToBlockAttrs(id),
      },
      content,
    );
    tr.insert(insertPos, heading);
    return true;
  });
}

/** Replace a shape's heading text (empty clears the label). */
export function renameShape(editor: Editor, parentPos: number, id: string, label: string): boolean {
  const target = listDrawingChildren(editor, parentPos).find((c) => c.id === id);
  if (!target) return false;
  return editKeepingNamedIds(editor, parentPos, (tr) => {
    const content = label ? tr.doc.type.schema.text(label) : Fragment.empty;
    tr.replaceWith(target.pos + 1, target.pos + target.node.nodeSize - 1, content);
  });
}

/** Set (or, where a value is empty, clear) a shape's geometry and style params. */
export function setShapeParams(
  editor: Editor,
  parentPos: number,
  id: string,
  values: Readonly<Record<string, string | undefined>>,
): boolean {
  return updateChildParams(editor, parentPos, id, (p) => {
    for (const [key, value] of Object.entries(values)) {
      if (value) p[key] = value;
      else delete p[key];
    }
  });
}

/**
 * Set a connector's end-styles / line-style / routing params (empty value
 * clears). A connection written as `connectsTo=` takes its style from its shape.
 * A dash pattern of its own would win over the line style, so that takes its place.
 */
export function setConnectorStyle(
  editor: Editor,
  parentPos: number,
  id: string,
  style: { startStyle?: string; endStyle?: string; lineStyle?: string; routing?: string },
): boolean {
  const connector = connectorsOf(listDrawingChildren(editor, parentPos)).find((c) => c.id === id);
  if (!connector) return false;
  return setShapeParams(editor, parentPos, connector.child.id, {
    ...style,
    ...(style.lineStyle ? { dasharray: undefined } : {}),
  });
}

/**
 * Insert a connector (`{[arrow from=.. to=..]}`) as a child heading joining
 * two shapes by id. No-op when an identical one exists: the drawing shows only
 * one of them, so the other could be neither seen nor edited.
 */
export function addConnector(
  editor: Editor,
  parentPos: number,
  id: string,
  from: string,
  to: string,
): boolean {
  const wanted = { kind: 'arrow', from, to, label: '' };
  if (hasConnector(connectorsOf(listDrawingChildren(editor, parentPos)), wanted)) return false;
  return addShape(editor, parentPos, id, 'arrow', { from, to });
}

/**
 * Re-point a connector's `from` or `to` endpoint at a different shape. No-op
 * when an identical connector is already there (see {@link addConnector}).
 */
export function retargetConnector(
  editor: Editor,
  parentPos: number,
  connectorId: string,
  end: 'from' | 'to',
  newTarget: string,
): boolean {
  const children = listDrawingChildren(editor, parentPos);
  const connectors = connectorsOf(children);
  const target = connectors.find((c) => c.id === connectorId);
  if (!target) return false;
  const moved = { ...target, [end]: newTarget };
  if (hasConnector(connectors, moved)) return false;
  if (target.index === undefined) {
    return updateChildParams(editor, parentPos, connectorId, (p) => {
      p[end] = newTarget;
    });
  }
  const source = children.find((c) => c.id === moved.from);
  if (!source) return false;
  const connection = { target: moved.to, ...(moved.label ? { type: moved.label } : {}) };
  const connections = [...(target.child.meta.connectsTo ?? [])];
  return runEdit(editor, ({ tr }) => {
    if (source === target.child) {
      connections[moved.index!] = connection;
    } else {
      connections.splice(moved.index!, 1);
      writeConnections(tr, source, [...(source.meta.connectsTo ?? []), connection]);
    }
    writeConnections(tr, target.child, connections);
    return true;
  });
}

/** Delete one connector: its heading and body, or its entry in a `connectsTo=`. */
export function removeConnector(editor: Editor, parentPos: number, id: string): boolean {
  const target = connectorsOf(listDrawingChildren(editor, parentPos)).find((c) => c.id === id);
  if (!target) return false;
  if (target.index === undefined) return removeChildren(editor, parentPos, [target.child]);
  return editKeepingNamedIds(editor, parentPos, (tr) => {
    writeConnections(
      tr,
      target.child,
      (target.child.meta.connectsTo ?? []).filter((_, index) => index !== target.index),
    );
  });
}

/**
 * Delete the headings (and bodies) of the shapes with these ids, plus every
 * connector that referenced one, in one edit.
 */
export function removeShapes(editor: Editor, parentPos: number, ids: Iterable<string>): boolean {
  const doomed = new Set(ids);
  const children = listDrawingChildren(editor, parentPos);
  if (!children.some((c) => doomed.has(c.id))) return false;
  return removeChildren(
    editor,
    parentPos,
    children.filter(
      (c) =>
        doomed.has(c.id) ||
        (isConnector(c) && (doomed.has(c.params.from) || doomed.has(c.params.to))),
    ),
  );
}

// ============================================
// Internal helpers
// ============================================

/** A `line`/`arrow` child carrying `from`/`to` is a connector (not a plain line). */
function isConnector(c: DrawingChild): boolean {
  if (c.kind !== 'line' && c.kind !== 'arrow') return false;
  return c.params.from != null || c.params.to != null;
}

interface Connector {
  /** The id the drawing layout gives it. */
  id: string;
  kind: string | null;
  from: string;
  to: string;
  label: string;
  /** Its own heading, or the shape whose `connectsTo` holds it, at `index`. */
  child: DrawingChild;
  index?: number;
}

/** The connectors of a drawing, in both ways a document writes them. */
function connectorsOf(children: readonly DrawingChild[]): Connector[] {
  return children.flatMap((child): Connector[] => {
    if (isConnector(child)) {
      const { from, to } = child.params;
      return [{ id: child.id, kind: child.kind, from, to, label: child.text, child }];
    }
    return (child.meta.connectsTo ?? []).map(({ target, type }, index) => ({
      id: `${child.id}->${target}${type ? `:${type}` : ''}`,
      kind: 'arrow',
      from: child.id,
      to: target,
      label: type ?? '',
      child,
      index,
    }));
  });
}

/** Whether a connector with these ends, kind and label is already there. */
function hasConnector(
  connectors: readonly Connector[],
  wanted: Pick<Connector, 'kind' | 'from' | 'to' | 'label'>,
): boolean {
  return connectors.some(
    (c) =>
      c.kind === wanted.kind &&
      c.from === wanted.from &&
      c.to === wanted.to &&
      c.label === wanted.label,
  );
}

/** Write a shape's connections where it has them, else in its `{#id …}` block. */
function writeConnections(
  tr: Transaction,
  child: DrawingChild,
  connections: NonNullable<DrawingChild['meta']['connectsTo']>,
): void {
  const inTag = child.params.connectsTo != null && child.attrs.params?.connectsTo == null;
  const { connectsTo: _old, ...params } = (inTag ? child.params : child.attrs.params) ?? {};
  if (connections.length > 0) {
    params.connectsTo = connections
      .map(({ target, type }) => (type ? `${target}:${type}` : target))
      .join(',');
  }
  if (inTag) tr.setNodeAttribute(child.pos, 'dataTemplateParams', serializeParams(params) || null);
  else writeBlockAttrs(tr, child.pos, { ...child.attrs, params });
}

/** Delete children (in document order) with their bodies, last one first. */
function removeChildren(
  editor: Editor,
  parentPos: number,
  children: readonly DrawingChild[],
): boolean {
  const ranges = children.map((c) => headingRange(editor, c.pos)).reverse();
  const removed = new Set(children.map((c) => c.id));
  return editKeepingNamedIds(editor, parentPos, (tr) => {
    for (const child of listDrawingChildren(editor, parentPos)) {
      const connections = child.meta.connectsTo ?? [];
      const kept = connections.filter(({ target }) => !removed.has(target));
      if (kept.length < connections.length) writeConnections(tr, child, kept);
    }
    for (const [start, end] of ranges) tr.delete(start, end);
  });
}

/**
 * Run an edit that can change the id of a heading without a `{#id}` (its label
 * is renamed, or a namesake above it goes away). Where a connector names such a
 * heading, its old id is written on it in the same transaction, so the
 * connector still finds it.
 */
function editKeepingNamedIds(
  editor: Editor,
  parentPos: number,
  edit: (tr: Transaction) => void,
): boolean {
  const before = listDrawingChildren(editor, parentPos);
  const named = new Set(
    connectorsOf(before).flatMap((c) => (c.index === undefined ? [c.from, c.to] : [c.to])),
  );
  return runEdit(editor, ({ tr }) => {
    edit(tr);
    const idAt = new Map(drawingChildrenOf(tr.doc, parentPos).map((c) => [c.pos, c.id]));
    for (const child of before) {
      const { pos, deletedAfter } = tr.mapping.mapResult(child.pos);
      if (deletedAfter || !named.has(child.id) || idAt.get(pos) === child.id) continue;
      writeBlockAttrs(tr, pos, { ...blockAttrs(tr.doc.nodeAt(pos)!), id: child.id });
    }
    return true;
  });
}

/** Read params, mutate, and write the heading's `dataTemplateParams` back. */
function updateChildParams(
  editor: Editor,
  parentPos: number,
  id: string,
  mutate: (params: Record<string, string>) => void,
): boolean {
  const target = listDrawingChildren(editor, parentPos).find((c) => c.id === id);
  if (!target) return false;
  const params = { ...target.params };
  mutate(params);
  const tParams = serializeParams(params);
  return runEdit(editor, ({ tr }) => {
    if (!nodeAtOrNull(tr.doc, target.pos)) return false;
    tr.setNodeAttribute(target.pos, 'dataTemplateParams', tParams.length > 0 ? tParams : null);
    return true;
  });
}

/** Child heading depth: inherit existing children's level, else parent+1. */
function childDepthFor(editor: Editor, parentPos: number, parent: PMNode): number {
  const parentDepth = (parent.attrs as { level: number }).level;
  const existing = listDrawingChildren(editor, parentPos);
  const inherited = existing[0]?.node.attrs.level as number | undefined;
  return Math.min(6, inherited ?? parentDepth + 1);
}

/** Serialize a param map to a `{[…]}` body string (`k=v k=v`), quoted canonically. */
function serializeParams(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${k}=${quoteAttrValue(v)}`)
    .join(' ');
}

function blockAttrs(node: PMNode): HeadingAttributes {
  const raw = (node.attrs as { dataBlockAttrs?: string | null }).dataBlockAttrs;
  return raw ? parsePandocAttrTokens(raw) : {};
}

function writeBlockAttrs(tr: Transaction, pos: number, attrs: HeadingAttributes): void {
  tr.setNodeAttribute(pos, 'dataBlockAttrs', stripBraces(serializePandocAttributes(attrs)));
}

/** The `#id` inner string for `dataBlockAttrs` (no outer braces). */
function idToBlockAttrs(id: string): string | null {
  return stripBraces(serializePandocAttributes({ id }));
}

function stripBraces(s: string | null): string | null {
  if (s == null || s === '{}') return null;
  if (s.startsWith('{') && s.endsWith('}')) return s.slice(1, -1);
  return s;
}

function headingText(node: PMNode): string {
  let text = '';
  node.content.forEach((child) => {
    if (child.isText) text += child.text ?? '';
  });
  return text;
}
