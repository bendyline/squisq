/**
 * Page breaks in the Write view.
 *
 * `::page-break` starts a new page in a paged document. The Markdown bridge
 * keeps it as the words it is written with, like footnotes. This extension
 * draws such a paragraph as a line across the page that says what it is, and
 * lets the keyboard treat it as one thing: Backspace and Delete take it out
 * whole, and typing on it goes below it. The Markdown is untouched.
 */

import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

/** The directive, as core's paged documents read it. */
export const PAGE_BREAK_MARKDOWN = '::page-break';

export function isPageBreak(node: ProseMirrorNode | null | undefined): boolean {
  return node?.type.name === 'paragraph' && node.textContent.trim() === PAGE_BREAK_MARKDOWN;
}

function buildDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (isPageBreak(node)) {
      decorations.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: 'squisq-page-break',
          role: 'separator',
          'aria-label': 'Page break',
        }),
      );
    }
    return !node.isTextblock;
  });
  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

/** The page break a key would reach from a bare caret: its own, or the one it is up against. */
function pageBreakAt(
  { selection, doc }: EditorState,
  key: 'Backspace' | 'Delete',
): { from: number; to: number } | null {
  const { $from, empty } = selection;
  if (!empty || $from.depth === 0) return null;
  const from = $from.before();
  const to = $from.after();
  if (isPageBreak($from.parent)) return { from, to };
  if (key === 'Backspace' && $from.parentOffset === 0) {
    const before = doc.resolve(from).nodeBefore;
    return before && isPageBreak(before) ? { from: from - before.nodeSize, to: from } : null;
  }
  if (key === 'Delete' && $from.parentOffset === $from.parent.content.size) {
    const after = doc.resolve(to).nodeAfter;
    return after && isPageBreak(after) ? { from: to, to: to + after.nodeSize } : null;
  }
  return null;
}

function removePageBreak(view: EditorView, key: 'Backspace' | 'Delete'): boolean {
  const found = pageBreakAt(view.state, key);
  if (!found) return false;
  const { tr, doc, schema, selection } = view.state;
  // A document is never left without a paragraph.
  if (found.to - found.from === doc.content.size) {
    tr.replaceWith(found.from, found.to, schema.nodes.paragraph!.create());
  } else tr.delete(found.from, found.to);
  if (isPageBreak(selection.$from.parent)) {
    const near = tr.doc.resolve(Math.min(found.from, tr.doc.content.size));
    tr.setSelection(TextSelection.near(near, key === 'Delete' ? 1 : -1));
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

const PAGE_BREAK_KEY = new PluginKey<DecorationSet>('squisq-page-break');

/** Draws `::page-break` paragraphs in the Write view. */
export const PageBreakExtension = Extension.create({
  name: 'squisqPageBreak',

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: PAGE_BREAK_KEY,
        state: {
          init: (_, state) => buildDecorations(state.doc),
          apply: (transaction, previous, _oldState, newState) =>
            transaction.docChanged ? buildDecorations(newState.doc) : previous,
        },
        props: {
          decorations: (state) => PAGE_BREAK_KEY.getState(state) ?? null,
          handleKeyDown: (view, event) => {
            if (event.ctrlKey || event.metaKey || event.altKey || !view.editable) return false;
            const { key } = event;
            return (key === 'Backspace' || key === 'Delete') && removePageBreak(view, key);
          },
          handleTextInput: (view, _from, _to, text) => {
            const { $from, $to } = view.state.selection;
            if (!isPageBreak($from.parent) || !$from.sameParent($to)) return false;
            const { tr, schema } = view.state;
            const after = $from.after();
            tr.insert(after, schema.nodes.paragraph!.create(null, schema.text(text)));
            tr.setSelection(TextSelection.create(tr.doc, after + 1 + text.length));
            view.dispatch(tr.scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
