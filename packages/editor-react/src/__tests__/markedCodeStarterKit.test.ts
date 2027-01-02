/** @vitest-environment jsdom */
import { Editor, getSchema } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEscape } from '../MarkdownEscape';
import { buildSceneTextExtensions } from '../scene/text/sceneTiptap';
import { HeadingWithTemplate } from '../TemplateAnnotation';
import { MarkedCodeStarterKit } from '../tiptap/markedInlineCode';

/**
 * Every option given to the kit was dropped, so both headings loaded and
 * Tiptap warned "Duplicate extension names found: ['heading']" each time an
 * editor opened.
 */
describe('MarkedCodeStarterKit', () => {
  afterEach(() => vi.restoreAllMocks());

  it('leaves out what it is told to, so a replacement is the only one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [
        MarkedCodeStarterKit.configure({ heading: false }),
        HeadingWithTemplate.configure({ levels: [1, 2, 3, 4, 5, 6] }),
        MarkdownEscape,
      ],
      content: '<h2>Hello</h2>',
    });
    const headings = editor.extensionManager.extensions.filter((e) => e.name === 'heading');
    editor.destroy();
    expect(headings).toHaveLength(1);
    expect(warn.mock.calls.flat().join(' ')).not.toContain('Duplicate extension names');
  });

  it('passes settings on to the extensions it holds', () => {
    const schema = getSchema([
      MarkedCodeStarterKit.configure({
        codeBlock: { HTMLAttributes: { class: 'squisq-code-block' } },
      }),
      MarkdownEscape,
    ]);
    const spec = schema.nodes.codeBlock!.spec.toDOM!(schema.nodes.codeBlock!.create());
    expect(JSON.stringify(spec)).toContain('squisq-code-block');
  });

  it('keeps everything when configured with nothing', () => {
    const nodes = (kit: typeof MarkedCodeStarterKit) =>
      Object.keys(getSchema([kit, MarkdownEscape]).nodes);
    const names = nodes(MarkedCodeStarterKit);
    expect(names).toEqual(expect.arrayContaining(['heading', 'bulletList', 'codeBlock']));
    expect(nodes(MarkedCodeStarterKit.configure({}))).toEqual(names);
  });

  it('gives one-line scene text no blocks to hold', () => {
    const nodes = Object.keys(getSchema(buildSceneTextExtensions('inline')).nodes);
    for (const block of ['heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock']) {
      expect(nodes, block).not.toContain(block);
    }
    expect(Object.keys(getSchema(buildSceneTextExtensions('block')).nodes)).toContain('bulletList');
  });
});
