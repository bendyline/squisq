/**
 * The Insert menu's Footnote and Page break, and how the Write view draws and
 * edits a page break.
 */
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { describe, expect, it } from 'vitest';
import { FootnoteSyntaxExtension } from '../footnotes/FootnoteSyntaxExtension';
import { insertFootnote, nextFootnoteLabel } from '../footnotes/insertFootnote';
import { PageBreakExtension } from '../pageBreak/PageBreakExtension';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';
import { insertPageBreak } from '../toolbar/sceneBlockInserts';
import { appendedSourceMarkdown } from '../toolbar/sourceActions';
import { trackEditor } from './testEditors';

/** An editor with the caret right after `caret`. */
function makeEditor(markdown: string, caret: string): Editor {
  const editor = trackEditor(
    new Editor({
      extensions: [StarterKit, FootnoteSyntaxExtension, PageBreakExtension],
      content: markdownToTiptap(markdown),
    }),
  );
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    const index = node.isText ? (node.text ?? '').indexOf(caret) : -1;
    if (at === -1 && index !== -1) at = pos + index + caret.length;
  });
  if (at === -1) throw new Error(`There is no "${caret}".`);
  editor.commands.setTextSelection(at);
  return editor;
}
const markdownOf = (editor: Editor) => tiptapToMarkdown(editor.getHTML()).trimEnd();
function press(editor: Editor, key: string): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('insertFootnote', () => {
  it('numbers after the highest number, whatever other labels there are', () => {
    expect(nextFootnoteLabel([])).toBe('1');
    expect(nextFootnoteLabel(['city', '2', '7', '2'])).toBe('8');
  });

  it('puts the marker at the caret and the caret into its note at the end', () => {
    const editor = makeEditor(
      'The pier was rebuilt. Ferries run.\n\n## Later\n\nMore.',
      'rebuilt.',
    );
    expect(insertFootnote(editor)).toBe(true);
    editor.commands.insertContent('City records, 2019.');
    expect(markdownOf(editor)).toBe(
      'The pier was rebuilt.[^1] Ferries run.\n\n## Later\n\nMore.\n\n[^1]: City records, 2019.',
    );
  });

  it('follows the notes that are there, before what comes after them', () => {
    const editor = makeEditor('One.[^1] Two.\n\n[^1]: First.\n\nAfter.', 'Two.');
    insertFootnote(editor);
    editor.commands.insertContent('Second.');
    expect(markdownOf(editor)).toBe('One.[^1] Two.[^2]\n\n[^1]: First.\n\n[^2]: Second.\n\nAfter.');
  });

  it('works at the end of the last paragraph, and keeps selected text', () => {
    const editor = makeEditor('Only this.', 'Only');
    const { to } = editor.state.selection;
    editor.commands.setTextSelection({ from: to - 4, to: to + 6 });
    insertFootnote(editor);
    editor.commands.insertContent('Note.');
    expect(markdownOf(editor)).toBe('Only this.[^1]\n\n[^1]: Note.');
  });

  it('stays out of code and of other notes', () => {
    expect(insertFootnote(makeEditor('```\ncode\n```', 'code'))).toBe(false);
    expect(insertFootnote(makeEditor('One.[^1]\n\n[^1]: First.', 'First'))).toBe(false);
  });

  it('is taken back in one step', () => {
    const editor = makeEditor('One.\n\nTwo.', 'One.');
    insertFootnote(editor);
    editor.commands.undo();
    expect(markdownOf(editor)).toBe('One.\n\nTwo.');
  });
});

describe('page breaks', () => {
  it('go after the paragraph, and typing goes on below', () => {
    const editor = makeEditor('One two.\n\nThree.', 'One');
    insertPageBreak(editor);
    expect(markdownOf(editor)).toBe('One two.\n\n::page-break\n\nThree.');
    editor.commands.insertContent('Now ');
    expect(markdownOf(editor)).toBe('One two.\n\n::page-break\n\nNow Three.');
  });

  it('are drawn as a line that names itself', () => {
    const editor = makeEditor('One.\n\n::page-break\n\nTwo.', 'One.');
    const line = editor.view.dom.querySelector('.squisq-page-break');
    expect(line?.getAttribute('aria-label')).toBe('Page break');
    expect(editor.view.dom.querySelectorAll('.squisq-page-break')).toHaveLength(1);
  });

  it.each([
    ['Backspace', '::page-break', 0],
    ['Delete', 'One.', 0],
    ['Backspace', 'Two.', -4],
  ])('go whole with %s after "%s"', (key, caret, offset) => {
    const editor = makeEditor('One.\n\n::page-break\n\nTwo.', caret);
    editor.commands.setTextSelection(editor.state.selection.to + offset);
    expect(press(editor, key)).toBe(true);
    expect(markdownOf(editor)).toBe('One.\n\nTwo.');
  });

  it('leave other keys and other places alone', () => {
    const editor = makeEditor('One.\n\n::page-break\n\nTwo.', 'Two.');
    press(editor, 'Backspace');
    expect(markdownOf(editor)).toContain('::page-break');
  });

  it('keep what is typed on them out of the directive', () => {
    const editor = makeEditor('One.\n\n::page-break\n\nTwo.', '::page');
    const { from, to } = editor.state.selection;
    const isTaken = editor.view.someProp('handleTextInput', (handle) =>
      handle(editor.view, from, to, 'x', () => editor.state.tr),
    );
    expect(isTaken).toBe(true);
    expect(markdownOf(editor)).toBe('One.\n\n::page-break\n\nx\n\nTwo.');
  });

  it('read as a page break right under a line of text in Source', () => {
    const { children } = parseMarkdown(`Text${appendedSourceMarkdown('pageBreak')}More`);
    expect(children.map(({ type }) => type)).toEqual(['paragraph', 'leafDirective', 'paragraph']);
  });
});
