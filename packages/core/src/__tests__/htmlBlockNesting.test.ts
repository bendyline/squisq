import { describe, expect, it } from 'vitest';
import {
  enclosedMarkdown,
  extractPlainText,
  nestHtmlBlocks,
  parseMarkdown,
  type HtmlNode,
  type MarkdownBlockNode,
} from '../markdown/index';

const drawHtml = (nodes: HtmlNode[]): string =>
  nodes
    .map((node) => {
      if (node.type === 'htmlComment') return '';
      if (node.type === 'htmlElement') {
        return `<${node.tagName}>${drawHtml(node.children)}</${node.tagName}>`;
      }
      const blocks = enclosedMarkdown(node);
      return blocks ? draw(blocks) : node.value.trim();
    })
    .join('');

/** Elements and the text in them, without attributes. */
const draw = (nodes: MarkdownBlockNode[]): string =>
  nestHtmlBlocks(nodes)
    .map((node) =>
      node.type === 'htmlBlock' ? drawHtml(node.htmlChildren) : `[${extractPlainText(node)}]`,
    )
    .join('');

const nested = (...blocks: string[]) => draw(parseMarkdown(blocks.join('\n\n')).children);

describe('nestHtmlBlocks', () => {
  it('puts the Markdown between two tags inside the element', () => {
    expect(
      nested(
        'Before.',
        '<details>\n<summary>More</summary>',
        'One.',
        'Two.',
        '</details>',
        'After.',
      ),
    ).toBe('[Before.]<details><summary>More</summary>[One.][Two.]</details>[After.]');
  });

  it('nests elements in each other, and several in a row', () => {
    expect(
      nested(
        '<div>',
        'a',
        '<section>',
        'b',
        '</section>',
        'c',
        '</div>',
        'd',
        '<div>',
        'e',
        '</div>',
      ),
    ).toBe('<div>[a]<section>[b]</section>[c]</div>[d]<div>[e]</div>');
    expect(nested('<div>', 'a', '</div>\n<div>', 'b', '</div>')).toBe(
      '<div>[a]</div><div>[b]</div>',
    );
  });

  it('fills the cells of a table and the items of a list', () => {
    expect(nested('<table>\n<tr>\n<td>', 'a', '</td>\n<td>', 'b', '</td>\n</tr>\n</table>')).toBe(
      '<table><tbody><tr><td>[a]</td><td>[b]</td></tr></tbody></table>',
    );
    expect(nested('<ul>\n<li>', 'a', '<li>', 'b', '</ul>')).toBe(
      '<ul><li>[a]</li><li>[b]</li></ul>',
    );
  });

  it.each([
    ['is never closed', ['<div>', 'a', 'b']],
    ['was never opened', ['a', '</div>', 'b']],
    ['closes in its own block', ['<div>x</div>', 'a', '<div>y</div>']],
    [
      'only looks like a tag',
      ['<div title="</p>">x</div>', '<!-- <div> -->', 'a', '<!-- </div> -->'],
    ],
  ])('leaves the blocks alone when an element %s', (_name, blocks) => {
    const { children } = parseMarkdown(blocks.join('\n\n'));
    expect(nestHtmlBlocks(children)).toBe(children);
  });

  it('leaves the blocks alone when the sanitizer would drop the element and what is in it', () => {
    const { children } = parseMarkdown('<object>\n\na\n\n</object>');
    expect(nestHtmlBlocks(children)).toBe(children);
  });

  it('takes no attribute an author wrote for a place of its own', () => {
    expect(nested('<div>\n<hr data-squisq-blocks="0">', 'a', '</div>')).toBe(
      '<div><hr></hr>[a]</div>',
    );
  });

  it('stays quick on thousands of tags that are never closed', () => {
    const { children } = parseMarkdown('<div>\n\na\n\n</div>');
    const many = (raw: string): MarkdownBlockNode => ({
      type: 'htmlBlock',
      rawHtml: raw.repeat(20000),
      htmlChildren: [],
    });
    const start = performance.now();
    nestHtmlBlocks([many('<b>'), many('</i>'), many('<a "'), ...children]);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
