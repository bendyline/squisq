/**
 * Page number / Page count / Date: toolbar buttons inside a header or footer
 * editor that insert the placeholder each rendition fills in. Rendered in the
 * nested editor's toolbar, so `insertAtCursor` targets that editor.
 */

import { useEditorContext } from '../EditorContext';

const PLACEHOLDER_BUTTONS = [
  { token: '{[page]}', label: 'Page number', title: 'Insert the page or slide number' },
  { token: '{[pages]}', label: 'Page count', title: 'Insert the number of pages or slides' },
  { token: '{[date]}', label: 'Date', title: "Insert today's date" },
] as const;

export function HeaderFooterInsertButtons() {
  const { insertAtCursor, tiptapEditor } = useEditorContext();
  // Inline, at the caret: `insertAtCursor` reads its text as Markdown blocks
  // in the Write view, which would put the placeholder on a row of its own.
  const insert = (token: string) => {
    if (tiptapEditor) {
      tiptapEditor.chain().focus().insertContent({ type: 'text', text: token }).run();
    } else {
      insertAtCursor(token);
    }
  };
  return (
    <div className="squisq-header-footer-inserts" role="group" aria-label="Insert placeholder">
      {PLACEHOLDER_BUTTONS.map((button) => (
        <button
          key={button.token}
          type="button"
          className="squisq-header-footer-insert"
          title={button.title}
          // Keep the caret where it is: a mousedown would blur the editor first.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insert(button.token)}
        >
          {button.label}
        </button>
      ))}
    </div>
  );
}
