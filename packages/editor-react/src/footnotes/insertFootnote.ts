/**
 * The Insert menu's Footnote: a marker where the caret is, and its note after
 * the last one, or at the end of the document, with the caret in it.
 */

import type { Editor as TiptapEditor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type { editor as MonacoEditor } from 'monaco-editor';
import { documentContentEnd } from '../trailingParagraph';
import { scanFootnoteSyntax } from './FootnoteSyntaxExtension';

/** One more than the highest number in use. Exports number notes as they come, whatever they say here. */
export function nextFootnoteLabel(labels: Iterable<string>): string {
  let highest = 0;
  for (const label of labels) {
    if (/^\d{1,9}$/.test(label)) highest = Math.max(highest, Number(label));
  }
  return String(highest + 1);
}

/** False where no footnote can stand: in code, and in another footnote. */
export function insertFootnote(editor: TiptapEditor): boolean {
  return editor
    .chain()
    .focus()
    .command(({ tr, state, dispatch }) => {
      const { schema, doc, selection } = state;
      const { $to } = selection;
      const { paragraph } = schema.nodes;
      const { definitions, ranges } = scanFootnoteSyntax(doc);
      if (!paragraph || !$to.parent.inlineContent || $to.parent.type.spec.code) return false;
      if (definitions.some(({ from, to }) => $to.pos > from && $to.pos < to)) return false;
      if (!dispatch) return true;

      const label = nextFootnoteLabel(ranges.map((range) => range.label));
      const lead = `[^${label}]: `;
      const note = paragraph.create(null, schema.text(lead));
      const last = definitions.filter(({ from }) => doc.resolve(from).depth === 0).pop();
      let at = last?.to ?? documentContentEnd(doc);
      // An empty last line gives way, unless it is the one the marker goes into.
      const before = last ? null : doc.resolve(at).nodeBefore;
      const isSpare =
        before?.type === paragraph && before.content.size === 0 && $to.pos < at - before.nodeSize;
      if (isSpare) {
        at -= before.nodeSize;
        tr.replaceWith(at, at + before.nodeSize, note);
      } else tr.insert(at, note);
      // Without marks: a marker inside a link's text would be part of the link.
      const marker = schema.text(`[^${label}]`);
      tr.insert($to.pos, marker);
      // A selection in the last paragraph can end right before the note.
      const start = at + ($to.pos <= at ? marker.nodeSize : 0);
      tr.setSelection(TextSelection.create(tr.doc, start + 1 + lead.length)).scrollIntoView();
      return true;
    })
    .run();
}

/** The same in the Source view, as one undoable edit. */
export function insertSourceFootnote(monacoEditor: MonacoEditor.ICodeEditor): void {
  const selection = monacoEditor.getSelection();
  const model = monacoEditor.getModel();
  if (!selection || !model) return;
  const source = model.getValue();
  const label = nextFootnoteLabel(
    Array.from(source.matchAll(/\[\^([^\]\s]+)\]/g), (match) => match[1]!),
  );
  const caret = model.getOffsetAt(selection.getEndPosition());
  const end = Math.max(caret, source.trimEnd().length);
  const rangeOf = (from: number, to: number) => {
    const start = model.getPositionAt(from);
    const stop = model.getPositionAt(to);
    return {
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: stop.lineNumber,
      endColumn: stop.column,
    };
  };
  const marker = `[^${label}]`;
  const note = `\n\n${marker}: `;
  monacoEditor.pushUndoStop();
  monacoEditor.executeEdits(
    'toolbar-footnote',
    caret === end
      ? [{ range: rangeOf(end, source.length), text: marker + note }]
      : [
          { range: rangeOf(caret, caret), text: marker },
          { range: rangeOf(end, source.length), text: note },
        ],
  );
  monacoEditor.pushUndoStop();
  const position = model.getPositionAt(model.getValueLength());
  monacoEditor.setPosition(position);
  monacoEditor.revealPositionInCenterIfOutsideViewport(position);
  monacoEditor.focus();
}
