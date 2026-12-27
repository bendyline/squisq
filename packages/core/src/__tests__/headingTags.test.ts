import { describe, expect, it } from 'vitest';
import { setHeadingLineParams } from '../markdown/headingTags.js';
import { parseMarkdown } from '../markdown/index.js';

function heading(line: string) {
  const node = parseMarkdown(line).children[0];
  if (node.type !== 'heading') throw new Error('expected a heading');
  return node;
}

describe('setHeadingLineParams', () => {
  it.each([
    ['## CEO {[factCard]} {#ceo}', '## CEO {[factCard duration=5]} {#ceo}'],
    ['## CEO {#ceo} {[factCard]}', '## CEO {#ceo} {[factCard duration=5]}'],
    ['## CEO {#ceo}', '## CEO {#ceo} {[duration=5]}'],
    ['## CEO {[factCard]}', '## CEO {[factCard duration=5]}'],
    ['## CEO {[factCard]} {#ceo duration=9 x=4}', '## CEO {[factCard duration=5]} {#ceo x=4}'],
  ])('sets a parameter in the existing tag, whichever order: %s', (line, expected) => {
    const out = setHeadingLineParams(line, { duration: '5' });
    expect(out).toBe(expected);
    expect(heading(out ?? '').templateAnnotation?.params).toEqual({ duration: '5' });
    expect(heading(out ?? '').children).toMatchObject([{ type: 'text', value: 'CEO' }]);
  });

  it('removes a parameter from a tag that comes before the attribute block', () => {
    expect(
      setHeadingLineParams('## Sum {[summary slideLayout=cards]} {#s1}', { slideLayout: null }),
    ).toBe('## Sum {[summary]} {#s1}');
  });

  it('keeps braces and words that are the author’s text', () => {
    expect(setHeadingLineParams('## GET /users/{id}', { duration: '5' })).toBe(
      '## GET /users/{id} {[duration=5]}',
    );
    expect(setHeadingLineParams('## Img {[imageWithCaption isTitle]}', { duration: '5' })).toBe(
      '## Img {[imageWithCaption duration=5 isTitle]}',
    );
  });
});
