import { describe, expect, it } from 'vitest';
import { markdownToDoc, resolveTemplateName } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import {
  findBlockSliceAtLineInDoc,
  findBlockSliceByHeadingIndex,
  recommendTemplatesForSlice,
} from '../blockSlice';
import { TEMPLATE_NAMES } from '../TemplatePicker';

const DOC = `# Guide

Hello.

## The water *cycle*

- Evaporation
- Condensation
- Rain

## Supplies

- Rope
- Lamp
- Map
`;

describe('block slices', () => {
  it('give a heading’s words and the body under it', () => {
    const doc = parseMarkdown(DOC);
    const slice = findBlockSliceAtLineInDoc(doc, 5);
    expect(slice?.heading).toBe('The water cycle');
    expect(slice?.contents.map((node) => node.type)).toEqual(['list']);
    expect(findBlockSliceByHeadingIndex(DOC, 1)).toEqual(slice);
    expect(findBlockSliceAtLineInDoc(doc, 3)).toBeNull();
  });

  // The heading is what makes this list a cycle. Without it the picker
  // suggested a plain list for the slide core had already drawn as a ring.
  it('suggest what core picks for the same section', () => {
    const picked = markdownToDoc(parseMarkdown(DOC)).blocks[0]?.children?.[0];
    expect(resolveTemplateName(picked?.template ?? '')).toBe('cycle');
    const suggest = (index: number) =>
      recommendTemplatesForSlice(findBlockSliceByHeadingIndex(DOC, index)!, TEMPLATE_NAMES);
    expect(suggest(1)).toContain('cycle');
    expect(suggest(2)).not.toContain('cycle');
  });
});
