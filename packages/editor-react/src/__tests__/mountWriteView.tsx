import type { ComponentProps } from 'react';
import { render, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { expect } from 'vitest';
import { EditorProvider, useEditorContext, type EditorContextValue } from '../EditorContext';
import { WysiwygEditor } from '../WysiwygEditor';

export interface LiveWriteView {
  ctx: EditorContextValue;
  editor: Editor;
}

/**
 * Mounts the Write view, with any `children` before it in the same provider.
 * Read the result live: the context object changes on every render.
 */
export async function mountWriteView(
  markdown: string,
  {
    children,
    ...options
  }: Partial<
    Pick<ComponentProps<typeof EditorProvider>, 'children' | 'layoutMode' | 'mediaProvider'>
  > = {},
): Promise<LiveWriteView> {
  const live: { [K in keyof LiveWriteView]: LiveWriteView[K] | null } = { ctx: null, editor: null };
  function Probe() {
    live.ctx = useEditorContext();
    live.editor = live.ctx.tiptapEditor;
    return null;
  }
  render(
    <EditorProvider initialMarkdown={markdown} initialView="wysiwyg" {...options}>
      {children}
      <WysiwygEditor />
      <Probe />
    </EditorProvider>,
  );
  await waitFor(() => expect(live.editor).not.toBeNull());
  return live as LiveWriteView;
}
