/**
 * Standalone Tiptap-backed rich text field for use inside `<JsonEditor>`.
 * Doesn't share `EditorContext` with the document editor — value is a
 * controlled markdown string. Reuses `markdownToTiptap` /
 * `tiptapToMarkdown` and `preserveSource` so fidelity matches the
 * WysiwygEditor.
 *
 * It must not import from WysiwygEditor or ImageNodeView: those need the
 * document editor's context, and `./json-editor` ships without it.
 */

import { useEffect, useMemo, useRef } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import { AlignedTableCell, AlignedTableHeader } from '../tiptap/alignedTableCells';
import { autolinkAttribute } from '../tiptap/autolinkAttribute';
import { isAllowedLinkHref } from '../tiptap/linkHrefPolicy';
import { MarkedCodeStarterKit, outsideInlineCode } from '../tiptap/markedInlineCode';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import { MarkdownEscape } from '../MarkdownEscape';
import { PlainTextClipboard } from '../PlainTextClipboard';
import { createDocumentHtmlSerializer } from '../documentHtml';
import { createSourceBaseline, preserveSource, type SourceBaseline } from '../sourcePreservation';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';

const FieldLink = Link.extend({
  addAttributes() {
    return { ...this.parent?.(), title: { default: null }, ...autolinkAttribute };
  },
  addPasteRules() {
    return outsideInlineCode(this.parent?.() ?? []);
  },
}).configure({
  openOnClick: false,
  autolink: false,
  HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
  isAllowedUri: (url, ctx) => isAllowedLinkHref(url, ctx.defaultValidate),
});

/** Inline, so an image in a sentence stays in it. */
const FieldImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: { default: null },
      height: { default: null },
      // The bridge carries the link of an image that stands alone, and its
      // place in a row of images, in these.
      'data-squisq-image-href': { default: null },
      'data-squisq-image-link-title': { default: null },
      'data-squisq-image-row': { default: null },
    };
  },
}).configure({ inline: true, allowBase64: true });

export interface EmbeddedRichTextFieldProps {
  value: string;
  onChange: (next: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  /** Name, description and state for assistive technology, on the editable element. */
  attributes?: Record<string, string | boolean | undefined>;
}

export function EmbeddedRichTextField(props: EmbeddedRichTextFieldProps) {
  const { value, onChange, readOnly = false, placeholder, attributes = {} } = props;
  const isExternalUpdate = useRef(false);
  const lastValueRef = useRef(value);
  const serializeHtml = useMemo(createDocumentHtmlSerializer, []);
  // The value as loaded, to write back every part of it an edit did not touch.
  const loadedRef = useRef<{ value: string; baseline: SourceBaseline | null }>({
    value,
    baseline: null,
  });

  const editor = useEditor({
    // The render reads no editor state; see WysiwygEditor.
    shouldRerenderOnTransaction: false,
    editable: !readOnly,
    extensions: [
      MarkedCodeStarterKit.configure({
        codeBlock: { HTMLAttributes: { class: 'squisq-code-block' } },
      }),
      Table.configure({ resizable: false }),
      TableRow,
      AlignedTableCell,
      AlignedTableHeader,
      FieldLink,
      FieldImage,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: placeholder ?? '' }),
      MarkdownEscape,
      PlainTextClipboard,
    ],
    content: markdownToTiptap(value),
    onUpdate: ({ editor: ed, transaction }) => {
      // The read-only sync's setEditable() emits `update` with an empty
      // transaction; that is not an edit to report.
      if (!transaction.docChanged || isExternalUpdate.current) return;
      const loaded = loadedRef.current;
      loaded.baseline ??= createSourceBaseline(
        loaded.value,
        tiptapToMarkdown(serializeHtml(transaction.before)),
      );
      const md = preserveSource(loaded.baseline, tiptapToMarkdown(serializeHtml(ed.state.doc)));
      lastValueRef.current = md;
      onChange(md);
    },
    editorProps: {
      attributes: {
        class: 'squisq-jf-richtext-prose',
        role: 'textbox',
        'aria-multiline': 'true',
        // ProseMirror writes every key it is given, an undefined one too.
        ...Object.fromEntries(
          Object.entries(attributes)
            .filter(([, attribute]) => attribute !== undefined)
            .map(([name, attribute]) => [name, String(attribute)]),
        ),
      },
    },
  });

  // Sync external value changes back into the editor (e.g., undo at the host level).
  useEffect(() => {
    if (!editor) return;
    if (value === lastValueRef.current) return;
    isExternalUpdate.current = true;
    try {
      editor.commands.setContent(markdownToTiptap(value), false);
      lastValueRef.current = value;
      loadedRef.current = { value, baseline: null };
    } finally {
      isExternalUpdate.current = false;
    }
  }, [editor, value]);

  useEffect(() => {
    if (editor) editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  return <EditorContent editor={editor} className="squisq-jf-richtext" />;
}
