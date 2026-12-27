/**
 * A toolbar command changes the text the author is in, and no other. One page
 * can hold several editors (the Header and footer dialog mounts two of them
 * beside the document), a canvas textbox is an editor of its own inside the
 * document, and a data card's grid is not editor text at all.
 */
import { useMemo, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import type { Layer } from '@bendyline/squisq/schemas';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EditorProvider, useEditorContext } from '../EditorContext';
import type { EditorContextValue } from '../EditorContext';
import { EditorShell } from '../EditorShell';
import { SceneTextOverlay } from '../scene/text/SceneTextOverlay';
import type { SceneTextEditConfig } from '../scene/text/sceneTextConfig';
import { tiptapToMarkdown } from '../tiptapBridge';
import { Toolbar } from '../Toolbar';
import { WysiwygEditor } from '../WysiwygEditor';
import './resizeObserverStub';

beforeAll(() => {
  const range = Range.prototype as unknown as Record<string, unknown>;
  range.getClientRects ??= () => [];
  range.getBoundingClientRect ??= () => new DOMRect();
});

afterEach(cleanup);

const settle = (ms = 0) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

interface Live {
  ctx: EditorContextValue;
}

function Probe({ live }: { live: Live }) {
  live.ctx = useEditorContext();
  return null;
}

const emptyLive = (): Live => ({ ctx: null as unknown as EditorContextValue });

const editorOf = (live: Live) => live.ctx.tiptapEditor as Editor;

async function ready(live: Live) {
  await waitFor(() => expect(live.ctx.tiptapEditor).not.toBeNull());
  await settle();
}

function pressLinkShortcut(target: Element) {
  fireEvent.keyDown(target, { key: 'k', code: 'KeyK', ctrlKey: true });
}

/** Fill in the open link dialog and confirm it. */
function confirmLink(text: string, url: string) {
  fireEvent.change(screen.getByLabelText('Text'), { target: { value: text } });
  fireEvent.change(screen.getByLabelText('URL'), { target: { value: url } });
  fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
}

describe('Ctrl/Cmd+K with two editors on the page', () => {
  it.each(['wysiwyg', 'preview'] as const)(
    'opens the link dialog of the focused editor only (the other in %s)',
    async (otherView) => {
      const other = emptyLive();
      const focused = emptyLive();
      render(
        <>
          <EditorShell
            initialMarkdown={'# Outer\n\nBody\n'}
            initialView="wysiwyg"
            toolbarSlotRight={<Probe live={other} />}
          />
          <EditorShell
            initialMarkdown=""
            initialView="wysiwyg"
            toolbarSlotRight={<Probe live={focused} />}
          />
        </>,
      );
      await ready(other);
      await ready(focused);
      act(() => other.ctx.setActiveView(otherView));

      pressLinkShortcut(editorOf(focused).view.dom);
      expect(screen.getAllByRole('dialog', { name: 'Insert link' })).toHaveLength(1);
      confirmLink('site', 'https://example.com');
      await settle();

      expect(focused.ctx.markdownSource.trim()).toBe('[site](https://example.com)');
      expect(other.ctx.markdownSource).toBe('# Outer\n\nBody\n');
    },
  );
});

describe('inserting into a canvas textbox', () => {
  const LAYER: Layer = {
    id: 'a',
    type: 'shape',
    position: { x: 0, y: 0, width: 100, height: 50 },
    content: { shape: 'rect' },
  };

  function Textbox({
    level,
    onCommit,
  }: {
    level: SceneTextEditConfig['level'];
    onCommit: (html: string) => void;
  }) {
    const { sceneTextChannel } = useEditorContext();
    const [open, setOpen] = useState(false);
    const config = useMemo<SceneTextEditConfig>(
      () => ({
        channel: sceneTextChannel,
        resolveEditableId: (id) => id,
        getHtml: () => '<p>Label</p>',
        commit: (_id, content) => onCommit(content.html),
        level,
      }),
      [sceneTextChannel, level, onCommit],
    );
    if (!open) return <button onClick={() => setOpen(true)}>Edit label</button>;
    return (
      <SceneTextOverlay
        config={config}
        layer={LAYER}
        editableId="a"
        viewport={{ width: 400, height: 300 }}
        transform={{ tx: 0, ty: 0, scale: 1 }}
        viewportToScreen={(x, y) => ({ x, y })}
        container={{ width: 400, height: 300 }}
        onClose={() => setOpen(false)}
      />
    );
  }

  async function openTextbox(level: SceneTextEditConfig['level']) {
    const live = emptyLive();
    const onCommit = vi.fn<(html: string) => void>();
    render(
      <EditorProvider initialMarkdown={'Doc text\n'} initialView="wysiwyg" allowRecording={false}>
        <Toolbar />
        <WysiwygEditor />
        <Textbox level={level} onCommit={onCommit} />
        <Probe live={live} />
      </EditorProvider>,
    );
    await ready(live);
    fireEvent.click(screen.getByRole('button', { name: 'Edit label' }));
    await waitFor(() => expect(live.ctx.activeSceneText).not.toBeNull());
    await settle(50); // The textbox focuses itself when it opens.
    const textbox = live.ctx.activeSceneText!.editor;
    act(() => {
      textbox.view.focus();
      textbox.commands.selectAll();
    });
    return { live, onCommit, textbox };
  }

  async function openPicker() {
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Emoji/ }));
    await settle(20); // The picker focuses its search box.
  }

  it('puts a link in the textbox, not the document', async () => {
    const { live, onCommit, textbox } = await openTextbox('inline');

    pressLinkShortcut(textbox.view.dom);
    await settle(20);
    // The dialog has the focus, and the textbox stays open behind it.
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    expect(onCommit).not.toHaveBeenCalled();

    confirmLink('site', 'https://example.com');
    await settle(20);
    expect(live.ctx.markdownSource).toBe('Doc text\n');
    expect(textbox.isDestroyed).toBe(false);
    expect(textbox.getText()).toBe('site');
    expect(textbox.getHTML()).toContain('href="https://example.com"');
  });

  it('puts an emoji in a label, and offers no icon there', async () => {
    const { live, onCommit, textbox } = await openTextbox('inline');
    await openPicker();
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.queryByRole('tab', { name: 'Brands' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Search emoji'), { target: { value: 'github' } });
    expect(screen.queryByRole('button', { name: 'Github' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Search emoji'), { target: { value: 'grinning' } });
    fireEvent.click(screen.getByRole('button', { name: 'grinning' }));
    await settle(20);
    expect(textbox.getText()).toBe('😀');
    expect(live.ctx.markdownSource).toBe('Doc text\n');
  });

  it.each([
    ['inline', false],
    ['block', true],
  ] as const)('puts a code snippet in no document from a textbox (%s)', async (level, allowed) => {
    const { live, textbox } = await openTextbox(level);
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    const entry = screen.getByRole<HTMLButtonElement>('menuitem', { name: 'Insert Code Snippet' });
    expect(entry.disabled).toBe(!allowed);
    if (allowed) {
      fireEvent.click(entry);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Insert JavaScript code snippet' }));
      expect(tiptapToMarkdown(textbox.getHTML())).toContain('```javascript\n');
    }
    expect(live.ctx.markdownSource).toBe('Doc text\n');
  });

  it('offers no superscript or subscript where the textbox has none', async () => {
    const { textbox } = await openTextbox('block');
    const disabled = (name: RegExp) =>
      screen.getByRole<HTMLButtonElement>('button', { name }).disabled;
    expect(disabled(/^Bold/)).toBe(false);
    for (const [mark, name] of [
      ['superscript', /^Superscript/],
      ['subscript', /^Subscript/],
    ] as const) {
      expect(disabled(name), mark).toBe(!textbox.schema.marks[mark]);
    }
  });

  it('puts an icon in a text box as its marker', async () => {
    const { live, textbox } = await openTextbox('block');
    await openPicker();
    fireEvent.click(screen.getByRole('tab', { name: 'Brands' }));
    fireEvent.click(screen.getByRole('button', { name: 'Github' }));
    await settle(20);
    expect(tiptapToMarkdown(textbox.getHTML()).trim()).toBe('{[github]}');
    expect(live.ctx.markdownSource).toBe('Doc text\n');
  });
});

describe('table buttons while a data card has the focus', () => {
  it('are disabled, like the other formatting controls', async () => {
    const live = emptyLive();
    render(
      <EditorProvider
        initialMarkdown={'| A | B |\n| --- | --- |\n| one | two |\n'}
        initialView="wysiwyg"
        allowRecording={false}
      >
        <Toolbar />
        <WysiwygEditor />
        <Probe live={live} />
      </EditorProvider>,
    );
    await ready(live);
    const editor = editorOf(live);
    let cell = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'one') cell = pos;
    });
    act(() => void editor.commands.setTextSelection(cell));

    const card = document.body.appendChild(document.createElement('div'));
    card.className = 'squisq-data-card';
    const filter = card.appendChild(document.createElement('input'));
    const names = [
      'Add column before',
      'Add column after',
      'Delete column',
      'Add row above',
      'Add row below',
      'Delete row',
      'Delete table',
    ];
    const enabled = () =>
      names.filter((name) => !screen.getByRole<HTMLButtonElement>('button', { name }).disabled);
    expect(enabled()).toEqual(names);
    act(() => filter.focus());
    await settle(5);
    expect(enabled()).toEqual([]);
    card.remove();
  });
});
