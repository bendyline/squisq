import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FenceRendererMap } from '@bendyline/squisq/fence';
import { markdownToTiptap, tiptapToMarkdown } from '../../tiptapBridge';
import { CODE_SNIPPET_KEY, CodeSnippetExtension } from '../../codeSnippet/CodeSnippetExtension';
import {
  HOST_FENCE_KEY,
  HostFenceExtension,
  findHostFenceBlockPos,
  replaceHostFenceText,
} from '../HostFenceExtension';
import { trackEditor } from '../../__tests__/testEditors';

const RENDERERS: FenceRendererMap = {
  'gezel-action': () => null,
};

function makeEditor(markdown: string): Editor {
  return trackEditor(
    new Editor({
      extensions: [
        StarterKit,
        CodeSnippetExtension.configure({ reservedLanguages: Object.keys(RENDERERS) }),
        HostFenceExtension.configure({ renderers: () => RENDERERS }),
      ],
      content: markdownToTiptap(markdown),
    }),
  );
}

function hostEntriesOf(editor: Editor) {
  return HOST_FENCE_KEY.getState(editor.state)?.entries ?? [];
}

function snippetEntriesOf(editor: Editor) {
  return CODE_SNIPPET_KEY.getState(editor.state)?.entries ?? [];
}

describe('HostFenceExtension', () => {
  it('claims registered fence languages and leaves the rest alone', () => {
    const editor = makeEditor(
      '```gezel-action\nkind: fire-craftbook\n```\n\n```typescript\nconst n = 1;\n```\n',
    );
    expect(hostEntriesOf(editor)).toHaveLength(1);
    // CodeSnippet keeps ordinary languages but not the reserved one.
    expect(snippetEntriesOf(editor)).toHaveLength(1);
  });

  it('without reservedLanguages, CodeSnippet claims the custom language (the land-grab this fixes)', () => {
    const editor = trackEditor(
      new Editor({
        extensions: [
          StarterKit,
          CodeSnippetExtension,
          HostFenceExtension.configure({ renderers: () => RENDERERS }),
        ],
        content: markdownToTiptap('```gezel-action\nkind: fire-craftbook\n```\n'),
      }),
    );
    expect(snippetEntriesOf(editor)).toHaveLength(1);
  });

  it('keeps a stable block id across unrelated edits', () => {
    const editor = makeEditor('```gezel-action\nkind: create-task\n```\n');
    const [before] = hostEntriesOf(editor);
    editor.commands.insertContentAt(0, '<p>Intro</p>');
    const [after] = hostEntriesOf(editor);
    expect(after.id).toBe(before.id);
    expect(after.pos).toBeGreaterThan(before.pos);
    expect(findHostFenceBlockPos(editor, before.id)).toBe(after.pos);
  });

  it('replaceHostFenceText rewrites the fence body in one transaction', () => {
    const editor = makeEditor('```gezel-action\nkind: create-task\n```\n');
    const [entry] = hostEntriesOf(editor);
    expect(replaceHostFenceText(editor, entry.id, 'kind: apply-edits')).toBe(true);
    expect(tiptapToMarkdown(editor.getHTML())).toContain('```gezel-action\nkind: apply-edits\n```');
  });

  it('shows the fence itself while its renderer throws, and the widget once it can', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let editor!: Editor;
    await act(async () => {
      editor = trackEditor(
        new Editor({
          extensions: [
            StarterKit,
            HostFenceExtension.configure({
              renderers: () => ({ chart: ({ value }) => `Title: ${JSON.parse(value).title}` }),
            }),
          ],
          content: markdownToTiptap('```chart\n{bad\n```\n'),
        }),
      );
    });
    const [entry] = hostEntriesOf(editor);
    const widget = () => editor.view.dom.querySelector('.squisq-host-fence-widget-host')!;
    expect(widget().querySelector('pre')?.textContent).toBe('{bad');
    await act(async () => void replaceHostFenceText(editor, entry.id, '{"title":"Sales"}'));
    expect(widget().textContent).toBe('Title: Sales');
    errors.mockRestore();
  });

  it('refuses writes when the editor is read-only', () => {
    const editor = makeEditor('```gezel-action\nkind: create-task\n```\n');
    const [entry] = hostEntriesOf(editor);
    editor.setEditable(false);
    expect(replaceHostFenceText(editor, entry.id, 'kind: apply-edits')).toBe(false);
  });

  it('is inert without a renderers getter', () => {
    const editor = trackEditor(
      new Editor({
        extensions: [StarterKit, HostFenceExtension],
        content: markdownToTiptap('```gezel-action\nkind: fire-craftbook\n```\n'),
      }),
    );
    expect(HOST_FENCE_KEY.getState(editor.state)).toBeUndefined();
  });
});
