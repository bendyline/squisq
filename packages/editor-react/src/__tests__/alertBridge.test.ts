import { describe, expect, it } from 'vitest';
import {
  MARKDOWN_ALERT_KINDS,
  parseMarkdown,
  readAlert,
  type MarkdownBlockNode,
} from '@bendyline/squisq/markdown';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';

const roundTrip = (markdown: string) => tiptapToMarkdown(markdownToTiptap(markdown)).trim();

/** What core reads in the first block: its kind, title and block types. */
function read(markdown: string) {
  const node = parseMarkdown(markdown).children[0];
  const alert = node ? readAlert(node) : null;
  return (
    alert && {
      kind: alert.kind,
      title: alert.customTitle ? alert.title : '',
      types: alert.children.map((child: MarkdownBlockNode) => child.type),
    }
  );
}

describe('alerts in the Write view bridge', () => {
  it.each(MARKDOWN_ALERT_KINDS)('carries a %s through as a quote with its kind', (kind) => {
    const markdown = `> [!${kind.toUpperCase()}]\n> Read this **first**.\n> Then go on.`;
    const html = markdownToTiptap(markdown);
    expect(html).toContain(`<blockquote data-squisq-alert="${kind}">`);
    expect(html).not.toContain('[!');
    expect(tiptapToMarkdown(html).trim()).toBe(markdown);
  });

  it('keeps a title, whatever is in it', () => {
    for (const title of ['Shortcut', 'A > B & "C"', '50% off', 'Use \\*stars\\*']) {
      const markdown = `> [!TIP] ${title}\n> Press Ctrl+K.`;
      expect(roundTrip(markdown), title).toBe(markdown);
    }
  });

  it('takes words beside the marker as text when nothing follows them', () => {
    expect(roundTrip('> [!warning] Back up first.')).toBe('> [!WARNING]\n> Back up first.');
    expect(roundTrip('> [!TIP] Use **bold**\n> for weight.')).toBe(
      '> [!TIP]\n> Use **bold**\n> for weight.',
    );
  });

  it.each([
    ['bullets', '> [!NOTE]\n> - One\n>   - Nested\n> - Two', ['list']],
    ['text and tasks', '> [!NOTE] To do\n> Before we go:\n> - [ ] Pack\n> - [x] Book', null],
    ['a fence', '> [!TIP]\n> ```bash\n> npm run dev\n> ```', ['code']],
    ['a nested quote', '> [!CAUTION]\n> > Quoted words', ['blockquote']],
    ['a table', '> [!NOTE]\n>\n> | A | B |\n> | --- | --- |\n> | 1 | 2 |', ['table']],
  ])('keeps %s inside an alert', (_name, markdown, types) => {
    const saved = roundTrip(markdown);
    expect(saved).toBe(markdown);
    if (types) expect(read(saved)?.types).toEqual(types);
  });

  it('writes what core reads back as the same alert', () => {
    for (const markdown of [
      '> [!NOTE]\n>\n> Set off by a bare line.',
      '> [!NOTE]\n> 3. Third\n> 4. Fourth',
      '> [!NOTE]\n> 2024. That was the year.\n> More text.',
      '> [!NOTE]\n>\n> 3. Third\n> 4. Fourth',
      '> [!IMPORTANT]\n> First\n>\n> Second',
    ]) {
      const once = roundTrip(markdown);
      expect(read(once), markdown).toEqual(read(markdown));
      expect(roundTrip(once), 'saving again changes nothing').toBe(once);
    }
  });

  it('keeps an alert apart from the quotes and alerts around it', () => {
    const markdown = '> [!NOTE]\n> One\n\n> A quotation\n\n> [!TIP]\n> Two';
    const saved = roundTrip(markdown);
    expect(saved).toBe(markdown);
    expect(parseMarkdown(saved).children.map((node) => readAlert(node)?.kind)).toEqual([
      'note',
      undefined,
      'tip',
    ]);
  });

  it('opens an empty alert with a line to type on', () => {
    expect(markdownToTiptap('> [!NOTE]')).toBe(
      '<blockquote data-squisq-alert="note"><p></p></blockquote>',
    );
    expect(read(roundTrip('> [!NOTE]'))?.kind).toBe('note');
  });

  it('leaves ordinary quotes and unknown markers alone', () => {
    for (const markdown of ['> Just words', '> [!SOMETHING]\n> Words', '> See [!NOTE] below']) {
      expect(markdownToTiptap(markdown)).toContain('<blockquote><p>');
    }
    expect(roundTrip('> Just words')).toBe('> Just words');
  });

  it('keeps a `:::note` directive in its own form', () => {
    const saved = roundTrip(':::note[Heads up]\nMind the step.\n:::');
    expect(saved).toMatch(/^:::note\[Heads up\]\n+Mind the step\.\n+:::$/);
    expect(read(saved)).toEqual({ kind: 'note', title: 'Heads up', types: ['paragraph'] });
  });
});
