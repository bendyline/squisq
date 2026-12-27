/**
 * Tiptap commands for layout editing.
 *
 * The layout counterpart to `drawingCommands.ts`: each layer is a child
 * heading inside a `{[layout]}` section, and its `{[type …]}` annotation
 * (`dataTemplate` + `dataTemplateParams`) carries geometry/style while its
 * `{#id}` lives in `dataBlockAttrs`. The one difference from drawing is
 * that a **text** layer's content lives in the child heading's *body*
 * (paragraphs/lists/marks) rather than the heading text — so it round-trips
 * to readable markdown. All edits flow through the main editor's
 * transactions, so the doc's normal save path serializes them; there is no
 * parallel data store.
 *
 * The section walk is identical to diagrams/drawings, so those generic
 * helpers are reused from `diagramCommands.ts`.
 */

import type { Command, Editor } from '@tiptap/react';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { DOMSerializer, DOMParser as PMDOMParser, Fragment } from '@tiptap/pm/model';
import {
  parsePandocAttrTokens,
  serializePandocAttributes,
  quoteAttrValue,
} from '@bendyline/squisq/markdown';
import { listDiagramChildren } from '../../diagram/diagramCommands';
import { nodeAtOrNull } from '../nodeAtOrNull';

export interface LayoutChild {
  /** Heading node start position (absolute). */
  pos: number;
  node: PMNode;
  /** Computed id (explicit `#id`, else slugified text). */
  id: string;
  /** Layer kind from the `{[…]}` annotation (`text`/`rectangle`/`image`/…). */
  kind: string | null;
  /** Parsed `{[…]}` params (`dataTemplateParams`). */
  params: Record<string, string>;
  /** The child's body serialized to HTML (a text layer's rich content). */
  bodyHtml: string;
  /** Plain text of the body (newline-joined across block nodes). */
  bodyText: string;
}

/** Run one edit of the document. Commands also run in a read-only editor, so it is refused here. */
export function runEdit(editor: Editor, edit: Command): boolean {
  return editor.isEditable && editor.commands.command(edit);
}

/** List the layout's child layers with their annotation + body parsed. */
export function listLayoutChildren(editor: Editor, parentPos: number): LayoutChild[] {
  return listDiagramChildren(editor, parentPos).map((c) => {
    const a = c.node.attrs as { dataTemplate?: string | null; dataTemplateParams?: string | null };
    return {
      pos: c.pos,
      node: c.node,
      id: c.id,
      kind: a.dataTemplate ?? null,
      params: a.dataTemplateParams
        ? (parsePandocAttrTokens(a.dataTemplateParams).params ?? {})
        : {},
      bodyHtml: bodyToHtml(editor, c.pos, c.node),
      bodyText: bodyToText(editor, c.pos, c.node),
    };
  });
}

/**
 * Insert a new layer as a child heading at the end of the layout section.
 * The heading carries `dataTemplate=<kind>`, `dataTemplateParams=<geometry>`,
 * and `dataBlockAttrs="#<id>"`; a non-empty `bodyHtml` is parsed into the
 * child's body so it round-trips to `### {#id} {[kind …]}` + markdown body.
 */
export function addLayoutLayer(
  editor: Editor,
  parentPos: number,
  id: string,
  kind: string,
  params: Record<string, string>,
  bodyHtml = '',
): boolean {
  const parent = nodeAtOrNull(editor.state.doc, parentPos);
  if (!parent || parent.type.name !== 'heading') return false;
  const childDepth = childDepthFor(editor, parentPos, parent);
  const insertPos = childInsertPos(editor, parentPos);
  const tParams = serializeParams(params);
  const blockAttrs = idToBlockAttrs(id);

  return runEdit(editor, ({ tr, state }) => {
    const headingType = state.schema.nodes.heading;
    if (!headingType) return false;
    const heading = headingType.create({
      level: childDepth,
      dataTemplate: kind,
      dataTemplateParams: tParams.length > 0 ? tParams : null,
      dataBlockAttrs: blockAttrs,
    });
    let content = Fragment.from(heading);
    if (bodyHtml.trim()) content = content.append(htmlToBody(state.schema, bodyHtml));
    tr.insert(insertPos, content);
    return true;
  });
}

/** Set (or, where a value is empty, clear) a layer's geometry and style params. */
export function setLayoutParams(
  editor: Editor,
  parentPos: number,
  id: string,
  values: Readonly<Record<string, string>>,
): boolean {
  return updateChildParams(editor, parentPos, id, (p) => {
    for (const [key, value] of Object.entries(values)) {
      if (value) p[key] = value;
      else delete p[key];
    }
  });
}

/**
 * Replace a text layer's body with the content parsed from `bodyHtml`
 * (an empty value clears it). The heading + its `{[text …]}` annotation are
 * preserved; only the body changes.
 */
export function setLayoutText(
  editor: Editor,
  parentPos: number,
  id: string,
  bodyHtml: string,
): boolean {
  const target = listLayoutChildren(editor, parentPos).find((c) => c.id === id);
  if (!target) return false;
  const bodyStart = target.pos + target.node.nodeSize;
  const [, bodyEnd] = headingRange(editor, target.pos);
  return runEdit(editor, ({ tr, state }) => {
    if (!nodeAtOrNull(tr.doc, target.pos)) return false;
    const body = bodyHtml.trim() ? htmlToBody(state.schema, bodyHtml) : Fragment.empty;
    tr.replaceWith(bodyStart, bodyEnd, body);
    return true;
  });
}

/**
 * Delete the headings and bodies of the layers with these ids, in one edit:
 * removing one can renumber the computed ids of the others.
 */
export function removeLayoutLayers(
  editor: Editor,
  parentPos: number,
  ids: Iterable<string>,
): boolean {
  const doomed = new Set(ids);
  const ranges = listLayoutChildren(editor, parentPos)
    .filter((c) => doomed.has(c.id))
    .map((c) => headingRange(editor, c.pos));
  if (ranges.length === 0) return false;
  return runEdit(editor, ({ tr }) => {
    for (const [start, end] of ranges.reverse()) tr.delete(start, end);
    return true;
  });
}

// ============================================
// Internal helpers
// ============================================

/** Read params, mutate, and write the heading's `dataTemplateParams` back. */
function updateChildParams(
  editor: Editor,
  parentPos: number,
  id: string,
  mutate: (params: Record<string, string>) => void,
): boolean {
  const target = listLayoutChildren(editor, parentPos).find((c) => c.id === id);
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

/**
 * Body range `[start, end)` for a layout or drawing child — the heading plus
 * its body, stopping at the next heading OR a horizontal rule. A layout textbox
 * can't contain an `hr` (the `block` editor level forbids it), so a `---` always
 * marks the end of the canvas's content; bounding on it keeps a trailing
 * child's body from swallowing loose document content that follows the
 * block (e.g. a closing paragraph after a `---`).
 */
export function headingRange(editor: Editor, pos: number): [number, number] {
  const { state } = editor;
  const node = nodeAtOrNull(state.doc, pos);
  if (!node) return [pos, pos];
  let cursor = pos + node.nodeSize;
  const docSize = state.doc.content.size;
  while (cursor < docSize) {
    const n = state.doc.nodeAt(cursor);
    if (!n) break;
    if (n.type.name === 'heading' || n.type.name === 'horizontalRule') break;
    cursor += n.nodeSize;
  }
  return [pos, cursor];
}

/** Serialize a child's body fragment to HTML (a text layer's rich content). */
function bodyToHtml(editor: Editor, headingPos: number, headingNode: PMNode): string {
  const { state } = editor;
  const bodyStart = headingPos + headingNode.nodeSize;
  const [, bodyEnd] = headingRange(editor, headingPos);
  if (bodyEnd <= bodyStart) return '';
  const fragment = state.doc.slice(bodyStart, bodyEnd).content;
  if (fragment.size === 0) return '';
  const dom = DOMSerializer.fromSchema(state.schema).serializeFragment(fragment);
  const div = document.createElement('div');
  div.appendChild(dom);
  return div.innerHTML;
}

/** Plain text of a child's body (newline-joined across block nodes). */
function bodyToText(editor: Editor, headingPos: number, headingNode: PMNode): string {
  const { state } = editor;
  const bodyStart = headingPos + headingNode.nodeSize;
  const [, bodyEnd] = headingRange(editor, headingPos);
  if (bodyEnd <= bodyStart) return '';
  return state.doc.textBetween(bodyStart, bodyEnd, '\n').trim();
}

/**
 * Parse HTML into a Fragment of block nodes for the doc body. It can come from
 * the document's author, so it is parsed outside the page, where nothing runs.
 */
function htmlToBody(schema: Schema, html: string): Fragment {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  return PMDOMParser.fromSchema(schema).parse(body).content;
}

/**
 * Where to append a new layout or drawing child: after the last child, with any
 * headings nested in it (or, with no children, after the parent heading's
 * bounded body). It stops at the block's `---`, so new children don't leapfrog
 * content that follows it.
 */
export function childInsertPos(editor: Editor, parentPos: number): number {
  const { doc } = editor.state;
  const parentLevel = nodeAtOrNull(doc, parentPos)?.attrs.level as number;
  const children = listDiagramChildren(editor, parentPos);
  const last = children.length > 0 ? children[children.length - 1].pos : parentPos;
  let end = headingRange(editor, last)[1];
  for (;;) {
    const next = nodeAtOrNull(doc, end);
    if (next?.type.name !== 'heading' || next.attrs.level <= parentLevel) return end;
    end = headingRange(editor, end)[1];
  }
}

/** Child heading depth: inherit existing children's level, else parent+1. */
function childDepthFor(editor: Editor, parentPos: number, parent: PMNode): number {
  const parentDepth = (parent.attrs as { level: number }).level;
  const existing = listLayoutChildren(editor, parentPos);
  const inherited = existing[0]?.node.attrs.level as number | undefined;
  return Math.min(6, inherited ?? parentDepth + 1);
}

/** Serialize a param map to a `{[…]}` body string (`k=v k=v`), quoted canonically. */
function serializeParams(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${k}=${quoteAttrValue(v)}`)
    .join(' ');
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
