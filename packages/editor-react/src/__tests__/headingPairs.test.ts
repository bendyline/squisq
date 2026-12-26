import { describe, expect, it } from 'vitest';
import { flattenBlocks, markdownToDoc } from '@bendyline/squisq/doc';
import { extractPlainText, parseMarkdown } from '@bendyline/squisq/markdown';
import { blockOfHeading, sliceOfHeading, viewHeadingAt } from '../blockSlice';
import { headingKey, pairHeadings } from '../headingPairs';
import { markdownToTiptap } from '../tiptapBridge';
import { blockAnchors } from '../useHeadingLayout';
import { dataCardEditor } from './dataCardEditor';

const AFTER = '## Rain\n\n- Evaporation\n- Rain\n\n## Tools\n\nA rope.\n';

/** Each has a heading that only one side takes for a heading of the document. */
const UNEVEN = {
  'an empty heading': `# Guide\n\n##\n\n${AFTER}`,
  'a heading in a note box': `# Guide\n\n:::note\n## Boxed\n\ntext\n:::\n\n${AFTER}`,
  'an indented heading': `# Guide\n\n   ## Set in\n\ntext\n\n${AFTER}`,
};

describe.each(Object.entries(UNEVEN))('in a document with %s', (_name, source) => {
  it('finds the section of a heading in the Write view', () => {
    const editor = dataCardEditor(markdownToTiptap(source));
    const markdown = parseMarkdown(source);
    const { blocks } = markdownToDoc(markdown);
    const found: Record<string, unknown> = {};
    editor.state.doc.forEach((node, pos) => {
      if (node.type.name !== 'heading') return;
      const heading = viewHeadingAt(editor.state.doc, pos)!;
      const own = blockOfHeading(blocks, heading)?.sourceHeading;
      found[node.textContent] = [
        own && extractPlainText(own),
        sliceOfHeading(markdown, heading)?.contents.map(({ type }) => type),
      ];
    });
    expect(found).toMatchObject({ Rain: ['Rain', ['list']], Tools: ['Tools', ['paragraph']] });
    if ('Boxed' in found) expect(found.Boxed).toEqual([undefined, undefined]);
  });

  it('finds the heading of a block in the Write view', () => {
    const container = document.createElement('div');
    container.innerHTML = markdownToTiptap(source);
    const blocks = flattenBlocks(markdownToDoc(parseMarkdown(source)).blocks);
    const anchors = blockAnchors(blocks, container);
    blocks.forEach((block, index) => {
      const words = extractPlainText(block.sourceHeading!);
      const shown = anchors[index]?.textContent;
      if (['Guide', 'Rain', 'Tools'].includes(words)) expect(shown).toBe(words);
      else expect(shown).toBeUndefined();
    });
  });
});

describe('pairing headings', () => {
  const keys = (...texts: string[]) => texts.map((text) => headingKey(2, text));

  it('keeps headings with the same words apart', () => {
    expect(pairHeadings(keys('A', 'X', 'X', 'B'), keys('A', '', 'X', 'X', 'B'))).toEqual([
      0, 2, 3, 4,
    ]);
  });

  it('knows a heading whose words are still being typed', () => {
    expect(pairHeadings(keys('A', 'Water cyc', 'B'), keys('A', 'Water c', 'B'))).toEqual([0, 1, 2]);
  });
});
