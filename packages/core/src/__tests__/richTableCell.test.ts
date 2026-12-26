import { describe, expect, it } from 'vitest';
import { parseMarkdown, stringifyMarkdown } from '../markdown/index.js';
import { extractPlainText } from '../markdown/utils.js';
import type { MarkdownTable, MarkdownTableCell } from '../markdown/types.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import { buildPreviewDoc } from '../doc/buildPreviewDoc.js';

/** What the Write view writes when a checklist is inserted into a table cell. */
const RICH =
  '<div data-squisq-table-cell=""><p>After the table.</p><ul data-type="taskList">' +
  '<li data-checked="false" data-type="taskItem"><div><p>Book &#124; venue</p></div></li>' +
  '<li data-checked="true" data-type="taskItem"><div><p><strong>Paid</strong> deposit</p></div></li>' +
  '</ul></div>';
const MARKDOWN = `# Plan\n\n| ${RICH} | Notes |\n| --- | --- |\n| plain **cell** | x |\n`;

function firstCell(markdown: string): MarkdownTableCell {
  const table = parseMarkdown(markdown).children.find(
    (node): node is MarkdownTable => node.type === 'table',
  );
  if (!table) throw new Error('no table');
  return table.children[0].children[0];
}

describe('rich table cells', () => {
  it('read as lines with checkbox markers instead of HTML', () => {
    const cell = firstCell(MARKDOWN);
    expect(extractPlainText(cell)).toBe('After the table.\n☐ Book | venue\n☑ Paid deposit');
    expect(JSON.stringify(cell.children)).not.toContain('<');
    expect(cell.children).toContainEqual({
      type: 'strong',
      children: [{ type: 'text', value: 'Paid' }],
    });
  });

  it('write back the exact envelope the editor reopens', () => {
    const out = stringifyMarkdown(parseMarkdown(MARKDOWN));
    expect(out).toContain(`| ${RICH} |`);
    expect(out).toContain('plain **cell**');
  });

  it('leave ordinary cells alone', () => {
    const table = parseMarkdown(MARKDOWN).children.find((node) => node.type === 'table') as
      MarkdownTable | undefined;
    const plain = table?.children[1].children[0];
    expect(plain?.richHtml).toBeUndefined();
    expect(plain && extractPlainText(plain)).toBe('plain cell');
  });

  it('number ordered lists, bullet plain ones and keep line breaks', () => {
    const cell = firstCell(
      '| <div data-squisq-table-cell=""><ol><li><p>One</p></li><li><p>Two</p></li></ol>' +
        '<ul><li><p>Dot</p></li></ul><p>a<br>b</p></div> |\n| --- |\n',
    );
    expect(extractPlainText(cell)).toBe('1. One\n2. Two\n• Dot\na\nb');
  });

  it.each([
    [
      '<ul data-type="taskList"><li data-checked="false"><p></p></li><li data-checked="true"><p>B</p></li></ul>',
      '☐ \n☑ B',
    ],
    ['<ul><li><p>A</p></li><li><p></p></li><li><p>C</p></li></ul>', '• A\n• \n• C'],
    ['<ul><li><p>A</p></li><li><p></p></li></ul><p>after</p>', '• A\n• \nafter'],
    ['<ul><li><p></p><ul><li><p>B</p></li></ul></li></ul>', '• \n  • B'],
  ])('give an empty item a line of its own: %s', (html, expected) => {
    const cell = firstCell(`| <div data-squisq-table-cell="">${html}</div> |\n| --- |\n`);
    expect(extractPlainText(cell)).toBe(expected);
  });

  it.each([
    ['0', '0. A\n1. B'],
    ['3', '3. A\n4. B'],
    ['', '1. A\n2. B'],
  ])('start an ordered list at start="%s"', (start, expected) => {
    const cell = firstCell(
      `| <div data-squisq-table-cell=""><ol start="${start}"><li><p>A</p></li><li><p>B</p></li></ol></div> |\n| --- |\n`,
    );
    expect(extractPlainText(cell)).toBe(expected);
  });

  it.each([
    ['See https://example.com now', 'See https://example.com now'],
    ['mail a@b.com or ratio a:b', 'mail a@b.com or ratio a:b'],
    ['*x* _y_ ~~z~~ \\*w', '*x* _y_ ~~z~~ \\*w'],
    ['cost $5$ &amp; `code` [[page]]', 'cost $5$ & `code` [[page]]'],
    ['a \\| b &#124; c', 'a | b | c'],
    ['bad &#1114112; <a href="&#xFFFFFFFF;">link</a>', 'bad \uFFFD link'],
  ])('read the cell as HTML, not as Markdown: %s', (text, expected) => {
    const html = `<div data-squisq-table-cell=""><ul><li><p>${text}</p></li></ul></div>`;
    // The same row at the top, after a byte order mark, and inside a quote.
    for (const [before, quote] of [
      ['', ''],
      ['\uFEFF', ''],
      ['\u{1F600}\n\n', '> '],
    ]) {
      const source = `${before}${quote}| H |\n${quote}| --- |\n${quote}| ${html} |\n`;
      const doc = parseMarkdown(source);
      const holder = doc.children.find((node) => node.type === 'blockquote') ?? doc;
      const table = holder.children.find((node): node is MarkdownTable => node.type === 'table');
      const cell = table?.children[1].children[0];
      expect(cell && extractPlainText(cell)).toBe(`• ${expected}`);
      expect(cell?.richHtml).toBe(html);
      expect(stringifyMarkdown(doc)).toContain(html);
    }
  });

  it('reach the slideshow as readable text', () => {
    const preview = buildPreviewDoc(markdownToDoc(parseMarkdown(MARKDOWN)));
    // What templates draw: the table's header/row text and the cells' inline
    // children. (`richHtml` rides along only for writing Markdown back.)
    const drawn = JSON.stringify(preview.blocks, (key, value: unknown) =>
      key === 'richHtml' ? undefined : value,
    );
    expect(drawn).toContain('☐ Book | venue');
    expect(drawn).not.toContain('data-squisq-table-cell');
    expect(drawn).not.toContain('taskItem');
  });
});
