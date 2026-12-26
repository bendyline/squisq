import { afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { EditorContent } from '@tiptap/react';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { EditorProvider } from '../EditorContext';
import { ImageWithMediaProvider } from '../ImageNodeView';
import { fakeMediaProvider } from './fakeMediaRecorder';

const editors: Editor[] = [];

// The node views must unmount before their editor goes.
afterEach(() => {
  cleanup();
  for (const editor of editors.splice(0)) editor.destroy();
});

/** The Write view's image node for `src`, in an editor of its own. */
export function mountImageNode(
  src: string,
  resolve: MediaProvider['resolveUrl'] = async (path) => path,
  attrs: { alt?: string; title?: string } = {},
) {
  const provider = fakeMediaProvider({ resolveUrl: vi.fn(resolve) });
  const editor = new Editor({
    extensions: [StarterKit, ImageWithMediaProvider.configure({ inline: false })],
    content: { type: 'doc', content: [{ type: 'image', attrs: { src, ...attrs } }] },
  });
  editors.push(editor);
  const result = render(
    <EditorProvider initialMarkdown="" mediaProvider={provider} allowRecording={false}>
      <EditorContent editor={editor} />
    </EditorProvider>,
  );
  return { ...result, editor, provider };
}

/** A `resolveUrl` over workspace files given as data URLs. */
export function resolveFrom(files: Record<string, string>): MediaProvider['resolveUrl'] {
  return async (path) => files[path] ?? path;
}
