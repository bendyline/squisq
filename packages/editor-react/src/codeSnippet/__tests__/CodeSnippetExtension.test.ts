import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it, vi } from 'vitest';
import { markdownToTiptap, tiptapToMarkdown } from '../../tiptapBridge';
import { replaceCodeSnippetText } from '../codeSnippetCommands';
import {
  CODE_SNIPPET_KEY,
  CodeSnippetExtension,
  findCodeSnippetBlockPos,
} from '../CodeSnippetExtension';
import { insertFenceBlock } from '../../toolbar/sceneBlockInserts';
import { trackEditor } from '../../__tests__/testEditors';

vi.mock('../CodeSnippetWidget', () => ({
  CodeSnippetWidget: () => null,
}));

function makeEditor(markdown: string, enabled = true): Editor {
  return trackEditor(
    new Editor({
      extensions: [StarterKit, CodeSnippetExtension.configure({ enabled })],
      content: markdownToTiptap(markdown),
    }),
  );
}

function entriesOf(editor: Editor) {
  return CODE_SNIPPET_KEY.getState(editor.state)?.entries ?? [];
}

describe('CodeSnippetExtension', () => {
  it('claims all explicit ordinary code languages, including unknown ones', () => {
    const editor = makeEditor(
      '```typescript\nconst n = 1;\n```\n\n```kusto\nTable | take 5\n```\n',
    );
    expect(entriesOf(editor)).toHaveLength(2);
  });

  it('does not steal plain, Mermaid, SVG, diagram, tree, or timeline fences', () => {
    const editor = makeEditor(
      [
        '```text\nplain\n```',
        '```mermaid\nflowchart LR\n  a --> b\n```',
        '```svg\n<svg viewBox="0 0 1 1"/>\n```',
        '```diagram\n+---+\n| A |\n+---+\n```',
        '```tree\nsrc/\n└── index.ts\n```',
        '```timeline\nMilestones: ● Start ─►\n```',
        '```\nuntagged\n```',
        '',
      ].join('\n\n'),
    );
    expect(entriesOf(editor)).toHaveLength(0);
  });

  it('keeps a stable block id and rewrites only the fence body', () => {
    const editor = makeEditor('```typescript\nconst before = true;\n```\n');
    const [before] = entriesOf(editor);
    editor.commands.insertContentAt(0, '<p>Intro</p>');
    const [shifted] = entriesOf(editor);
    expect(shifted.id).toBe(before.id);
    expect(shifted.pos).toBeGreaterThan(before.pos);
    expect(findCodeSnippetBlockPos(editor, before.id)).toBe(shifted.pos);

    expect(replaceCodeSnippetText(editor, before.id, 'const after: number = 2;')).toBe(true);
    expect(tiptapToMarkdown(editor.getHTML())).toContain(
      '```typescript\nconst after: number = 2;\n```',
    );
  });

  it('stores LF line endings whatever the code editor uses', () => {
    const editor = makeEditor('```typescript\nconst a = 1;\n```\n');
    const [entry] = entriesOf(editor);
    replaceCodeSnippetText(editor, entry.id, 'const a = 1;\r\nb;');
    expect(editor.state.doc.firstChild?.textContent).toBe('const a = 1;\nb;');
  });

  it('keeps the edit stream of its widget out of the document', () => {
    const editor = makeEditor('```typescript\nconst a = 1;\n```\n');
    const host = editor.view.dom.querySelector('.squisq-code-snippet-widget-host') as HTMLElement;
    const field = host.appendChild(document.createElement('textarea'));
    const names = ['beforeinput', 'input', 'compositionend', 'copy', 'cut', 'paste', 'keydown'];
    const escaped: string[] = [];
    for (const name of names) {
      editor.view.dom.addEventListener(name, () => escaped.push(name));
      field.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));
    }
    expect(escaped).toEqual([]);
  });

  it('supports clearing the Monaco model without losing the fence language', () => {
    const editor = makeEditor('```json\n{"key": true}\n```\n');
    const [entry] = entriesOf(editor);
    expect(replaceCodeSnippetText(editor, entry.id, '')).toBe(true);
    const node = editor.state.doc.nodeAt(findCodeSnippetBlockPos(editor, entry.id) ?? -1);
    expect(node?.textContent).toBe('');
    expect(node?.attrs.language).toBe('json');
  });

  it('marks only the newly inserted snippet for end-of-boilerplate focus', () => {
    const editor = makeEditor('Intro\n');

    insertFenceBlock(editor, '{\n  "key": "value"\n}', 'json', {
      focusInsertedCodeSnippet: true,
    });

    const state = CODE_SNIPPET_KEY.getState(editor.state);
    expect(state?.entries).toHaveLength(1);
    expect(state?.focusBlockId).toBe(state?.entries[0]?.id);

    editor.commands.insertContentAt(0, 'Before ');
    expect(CODE_SNIPPET_KEY.getState(editor.state)?.focusBlockId).toBeNull();
  });

  it('round-trips the language tag and source byte-for-byte', () => {
    const markdown = '```typescript\nconst n: number = 1;\n```\n';
    const editor = makeEditor(markdown);
    expect(tiptapToMarkdown(editor.getHTML())).toBe(markdown);
  });

  it('can be disabled', () => {
    const editor = makeEditor('```typescript\nconst n = 1;\n```\n', false);
    expect(CODE_SNIPPET_KEY.getState(editor.state)).toBeUndefined();
  });
});
