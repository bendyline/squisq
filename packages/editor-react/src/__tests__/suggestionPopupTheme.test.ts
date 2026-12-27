/** Suggestion lists hang off `document.body`, outside the shell whose theme they must wear. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { buildMentionExtension } from '../MentionExtension';
import { WikiLink } from '../WikiLink';

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  document.body.replaceChildren();
});

describe.each([
  [
    'mention',
    buildMentionExtension(() => async () => [{ id: 'ada', label: 'Ada', scheme: 'person' }]),
    '@',
    '.squisq-mention-popover',
  ],
  [
    'wiki link',
    WikiLink.configure({
      getSupport: () => ({
        exists: async () => true,
        open: async () => undefined,
        suggest: async () => [{ target: 'ada', label: 'Ada', kind: 'article' as const }],
      }),
    }),
    '[[',
    '.squisq-wiki-suggestions',
  ],
])('%s suggestions', (_name, extension, trigger, selector) => {
  it.each(['light', 'dark'])('open in the editor theme: %s', async (theme) => {
    const shell = document.body.appendChild(document.createElement('div'));
    shell.dataset.theme = theme;
    editor = new Editor({
      element: shell.appendChild(document.createElement('div')),
      extensions: [StarterKit, extension],
      content: '<p></p>',
    });
    // jsdom has no text layout and no scrolling.
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 0, right: 0, top: 0, bottom: 0 });
    editor.commands.focus('end');
    editor.commands.insertContent(trigger);
    await waitFor(() =>
      expect(document.querySelector<HTMLElement>(selector)?.dataset.theme).toBe(theme),
    );
  });
});
