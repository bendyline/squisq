/**
 * Alert commands for the Write view: insert a note, tip or warning, change
 * which kind it is, and turn it back into an ordinary quote.
 *
 * An alert is a `blockquote` with a kind (see `markdownQuote.ts`), so these
 * only wrap paragraphs in one, insert one, or change its attributes. Plain
 * functions over the ProseMirror state; the menu and the alert's own picker
 * share them.
 */

import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { findWrapping } from '@tiptap/pm/transform';
import { markdownAlertKind, type MarkdownAlertKind } from '@bendyline/squisq/markdown';

/** The alert a `blockquote` node is, or null for an ordinary quote. */
export function alertOfNode(
  node: ProseMirrorNode,
): { kind: MarkdownAlertKind; title: string } | null {
  if (node.type.name !== 'blockquote') return null;
  const { alert, alertTitle } = node.attrs as { alert?: unknown; alertTitle?: unknown };
  const kind = markdownAlertKind(typeof alert === 'string' ? alert : null);
  return kind ? { kind, title: typeof alertTitle === 'string' ? alertTitle : '' } : null;
}

/** The innermost quote around the selection and the position it starts at. */
function quoteAround(state: EditorState): { node: ProseMirrorNode; pos: number } | null {
  const { $from } = state.selection;
  for (let depth = $from.sharedDepth(state.selection.to); depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === 'blockquote') return { node, pos: $from.before(depth) };
  }
  return null;
}

/** The kind of the alert the caret is in: null in a plain quote, undefined outside one. */
export function activeAlertKind(editor: Editor): MarkdownAlertKind | null | undefined {
  const quote = quoteAround(editor.state);
  return quote ? (alertOfNode(quote.node)?.kind ?? null) : undefined;
}

/**
 * Make the quote at `pos` an alert of `kind`, or an ordinary quote for null.
 * A title the author wrote stays when the kind changes, and becomes the
 * quote's first paragraph when there is no alert left to head.
 */
export function setAlertKindAt(
  state: EditorState,
  pos: number,
  kind: MarkdownAlertKind | null,
): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'blockquote') return null;
  const title = alertOfNode(node)?.title ?? '';
  const tr = state.tr.setNodeMarkup(pos, undefined, {
    ...node.attrs,
    alert: kind,
    alertTitle: kind ? title || null : null,
  });
  if (!kind && title)
    tr.insert(pos + 1, state.schema.nodes.paragraph.create(null, state.schema.text(title)));
  return tr;
}

/**
 * Apply an alert at the selection, as one undoable edit:
 *
 * - inside a quote or an alert, that quote takes the kind;
 * - selected blocks, or an empty line, are wrapped in a new alert;
 * - otherwise a new, empty alert follows the block the caret is in.
 */
export function applyAlert(editor: Editor, kind: MarkdownAlertKind | null): boolean {
  const { state } = editor;
  const quote = quoteAround(state);
  if (quote) {
    const tr = setAlertKindAt(state, quote.pos, kind);
    if (tr) editor.view.dispatch(tr);
    editor.commands.focus();
    return !!tr;
  }
  const type = state.schema.nodes.blockquote;
  if (!kind || !type) return false;
  const attrs = { alert: kind, alertTitle: null };
  const { $from, $to, empty } = state.selection;
  const range = $from.blockRange($to);
  // Only whole blocks of the page: a list item cannot hold a quote in the
  // Markdown this view writes, so a caret in a list gets its alert after it.
  const wraps = range && range.depth === 0 && (!empty || $from.parent.content.size === 0);
  const wrapping = wraps ? findWrapping(range, type, attrs) : null;
  if (range && wrapping) {
    editor.view.dispatch(state.tr.wrap(range, wrapping).scrollIntoView());
  } else {
    const end = $to.depth > 0 ? $to.after(1) : $to.pos;
    const alert = type.create(attrs, state.schema.nodes.paragraph.create());
    const tr = state.tr.insert(end, alert);
    editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 2)).scrollIntoView());
  }
  editor.commands.focus();
  return true;
}
