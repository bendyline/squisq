import React from 'react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import { WikiLink } from '../WikiLink';
import { HeadingWithTemplate } from '../TemplateAnnotation';
import { EditorProvider, useEditorContext } from '../EditorContext';
import { PlainHtmlPreview } from '../PlainHtmlPreview';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';

afterEach(cleanup);
function Article({ source = 'See [[reference/new article]].' }: { source?: string }) {
  const editor = useEditor({
    extensions: [StarterKit, WikiLink],
    content: markdownToTiptap(source),
  });
  return <EditorContent editor={editor} />;
}
function PresentationSnapshot() {
  const { doc, markdownSource } = useEditorContext();
  return <output data-testid="wiki-projection">{JSON.stringify({ doc, markdownSource })}</output>;
}
describe('wiki editor', () => {
  it('preserves wiki links inside the heading content wrapper on save and reopen', () => {
    const source = '# [[reference/blah]]wiki-html and [[reference/other|A & <br> "label"]]';
    const editor = new Editor({
      extensions: [
        StarterKit.configure({ heading: false }),
        HeadingWithTemplate,
        WikiLink.extend({ addNodeView: undefined }),
      ],
      content: markdownToTiptap(source),
    });
    try {
      expect(editor.getHTML()).toContain('class="squisq-heading-content"');
      const saved = tiptapToMarkdown(editor.getHTML());
      expect(saved.trim()).toBe(source);
      editor.commands.setContent(markdownToTiptap(saved));
      expect(editor.getHTML()).toContain('data-wiki-link="reference/blah"');
      expect(editor.getHTML()).toContain('data-wiki-link="reference/other"');
      expect(tiptapToMarkdown(editor.getHTML())).toBe(saved);
    } finally {
      editor.destroy();
    }
  });
  it('preserves friendly labels and escaped pipes in table cells', () => {
    const source = '| Link | Text |\n| --- | --- |\n| [[foo\\|Friendly name]] | A\\|B |';
    const editor = new Editor({
      extensions: [
        StarterKit,
        Table,
        TableRow,
        TableCell,
        TableHeader,
        WikiLink.extend({ addNodeView: undefined }),
      ],
      content: markdownToTiptap(source),
    });
    try {
      const saved = tiptapToMarkdown(editor.getHTML());
      expect(saved.trim()).toBe(source);
      editor.commands.setContent(markdownToTiptap(saved));
      expect(editor.getHTML()).toContain('data-wiki-label="Friendly name"');
      expect(tiptapToMarkdown(editor.getHTML())).toBe(saved);
    } finally {
      editor.destroy();
    }
  });
  it('keeps code and HTML-looking words literal inside friendly names', () => {
    const source = '[[foo|Use `code` and <br> literally]]';
    const editor = new Editor({
      extensions: [StarterKit, WikiLink.extend({ addNodeView: undefined })],
      content: markdownToTiptap(source),
    });
    try {
      expect(editor.getJSON().content?.[0].content?.[0].attrs?.label).toBe(
        'Use `code` and <br> literally',
      );
      expect(tiptapToMarkdown(editor.getHTML()).trim()).toBe(source);
    } finally {
      editor.destroy();
    }
  });
  it('shows a friendly name but follows only the article target', async () => {
    const open = vi.fn(async () => {});
    render(
      <EditorProvider wikiLinks={{ exists: async () => true, open }}>
        <Article source="[[reference/foo|Friendly article]]" />
      </EditorProvider>,
    );
    const link = await screen.findByRole('button', {
      name: 'Open article: Friendly article (reference/foo)',
    });
    await waitFor(() => expect((link as HTMLButtonElement).disabled).toBe(false));
    expect(link.textContent).toBe('Friendly article');
    fireEvent.click(link);
    await waitFor(() => expect(open).toHaveBeenCalledWith('reference/foo', { create: true }));
  });
  it('drops stale presentation links when targets disappear without changing source', async () => {
    const source = 'See [[foo]].';
    const open = vi.fn(async () => {});
    const { rerender } = render(
      <EditorProvider initialMarkdown={source} wikiLinks={{ exists: async () => true, open }}>
        <PresentationSnapshot />
      </EditorProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('wiki-projection').textContent).toContain('"url":"foo.md"'),
    );
    rerender(
      <EditorProvider initialMarkdown={source} wikiLinks={{ exists: async () => false, open }}>
        <PresentationSnapshot />
      </EditorProvider>,
    );
    await waitFor(() => {
      const snapshot = screen.getByTestId('wiki-projection').textContent;
      expect(snapshot).toContain('"url":""');
      expect(snapshot).not.toContain('"url":"foo.md"');
      expect(snapshot).toContain(source);
    });
    expect(open).not.toHaveBeenCalled();
  });
  it('links the readable targets in every preview when one cannot be read', async () => {
    const source = 'See [[a]], [[b]] and [[c]].';
    const wikiLinks = {
      exists: async (target: string) => {
        if (target === 'b') throw new Error('Permission denied');
        return true;
      },
      open: async () => {},
    };
    const { container } = render(
      <EditorProvider initialMarkdown={source} wikiLinks={wikiLinks}>
        <PresentationSnapshot />
        <PlainHtmlPreview markdown={source} wikiLinks={wikiLinks} />
      </EditorProvider>,
    );
    await waitFor(() =>
      expect(
        (screen.getByTestId('wiki-projection').textContent!.match(/"url":"[^"]*"/g) ?? []).join(),
      ).toContain('"url":"a.md","url":"","url":"c.md"'),
    );
    await waitFor(() =>
      expect(container.querySelector('iframe')!.srcdoc.match(/href="[^"]*\.md"/g)).toEqual([
        'href="a.md"',
        'href="c.md"',
      ]),
    );
  });
  it('round-trips an atomic node without escaping names or changing code', () => {
    const source =
      'See [[my_notes]] and [[reference/A & B|Café & **literal** "label"]]. `[[code]]`';
    const editor = new Editor({
      extensions: [StarterKit, WikiLink.extend({ addNodeView: undefined })],
      content: markdownToTiptap(source),
    });
    try {
      expect(tiptapToMarkdown(editor.getHTML()).trim()).toBe(source);
    } finally {
      editor.destroy();
    }
  });
  it('shows a create action, and creates only on activation', async () => {
    const open = vi.fn(async () => {});
    render(
      <EditorProvider wikiLinks={{ exists: async () => false, open }}>
        <Article />
      </EditorProvider>,
    );
    const link = await screen.findByRole('button', {
      name: 'Create article: reference/new article',
    });
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(link);
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith('reference/new article', { create: true }),
    );
  });
  it('keeps lookup failures visible and does not enable creation', async () => {
    const open = vi.fn(async () => {});
    render(
      <EditorProvider
        wikiLinks={{
          exists: async () => {
            throw new Error('Permission denied');
          },
          open,
        }}
      >
        <Article />
      </EditorProvider>,
    );
    expect((await screen.findByRole('alert')).textContent).toContain('Permission denied');
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });
});
