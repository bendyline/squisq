import { describe, expect, it } from 'vitest';
import type { Block, Doc } from '../schemas/Doc.js';
import { docToMarkdown } from '../doc/docToMarkdown.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import { readableDoc } from '../doc/readableDoc.js';
import { parseMarkdown } from '../markdown/parse.js';
import { stringifyMarkdown } from '../markdown/stringify.js';
import { applyTransform } from '../transform/index.js';

function docWith(blocks: Array<Record<string, unknown>>): Doc {
  return {
    articleId: 'summary-doc',
    duration: 10,
    blocks: blocks.map(
      (block, i) =>
        ({ id: `b${i}`, startTime: 0, duration: 5, audioSegment: 0, ...block }) as Block,
    ),
    audio: { segments: [] },
  };
}

const written = (doc: Doc) => stringifyMarkdown(docToMarkdown(readableDoc(doc)));
const summarized = (markdown: string, style: string) =>
  written(applyTransform(markdownToDoc(parseMarkdown(markdown)), style).doc);

describe('readableDoc', () => {
  it.each(['documentary', 'magazine', 'data-driven', 'narrative', 'minimal'])(
    'writes out the highlights of a one-section document in %s',
    (style) => {
      const markdown = summarized(
        '# The Mountain\n\nThe ranger paused at the overlook. "The mountain decides who climbs it," she said quietly.\n',
        style,
      );
      expect(markdown).toMatch(/^# The Mountain\n/);
      expect(markdown).toContain('The mountain decides who climbs it');
      expect(markdown).not.toContain('{[quote');
    },
  );

  it('writes out both sides of a comparison', () => {
    expect(
      summarized(
        '# Testing\n\nThe company moved from manual testing to automated testing over the last year.\n',
        'data-driven',
      ),
    ).toContain('## Comparison\n\nmanual testing\n\nautomated testing');

    const sides = docWith([
      {
        template: 'twoColumn',
        left: { label: 'Before', sublabel: '3 days' },
        right: { label: 'After', sublabel: '1 hour' },
      },
    ]);
    expect(written(sides)).toContain('Before — 3 days\n\nAfter — 1 hour');
  });

  it('keeps the words of a highlight that carries a picture', () => {
    const markdown = summarized(
      '# Report\n\nIntro.\n\n## Results\n\n![Chart](chart.png)\n\nRevenue grew 45% in the last year alone, the best result so far.\n',
      'minimal',
    );
    expect(markdown).toMatch(/^## 45%.*\n\n.*in the last year alone/m);
    expect(markdown).toContain('![Chart](chart.png)');
  });

  it('writes a picture that only slides show once, in the first of them', () => {
    const doc = docWith([
      { template: 'imageWithCaption', imageSrc: 'pier.jpg', imageAlt: 'The pier' },
      { template: 'statHighlight', stat: '45%', accentImage: { src: 'pier.jpg' } },
    ]);
    expect(written(doc)).toBe('## The pier\n\n![The pier](pier.jpg)\n\n## 45%\n');
  });

  it('titles the document from its cover, else from a title that is text or a number', () => {
    const doc = docWith([]);
    expect(written({ ...doc, frontmatter: { title: 2024 } })).toContain('# 2024');
    expect(written({ ...doc, frontmatter: { title: ['a', 'b'] } })).not.toContain('# ');
    const covered = markdownToDoc(parseMarkdown('---\ntitle: Harbor\n---\n\n## Costs\n\nHigh.\n'));
    expect(written(covered)).toContain('# Harbor\n\n## Costs');
  });

  it('leaves the document it is given, and its authored blocks, as they are', () => {
    const doc = markdownToDoc(parseMarkdown('# Harbor\n\nIntro.\n\n# Costs\n\nHigh.\n'));
    const before = JSON.stringify(doc);
    const readable = readableDoc(doc);
    expect(readable.blocks).toEqual(doc.blocks);
    expect(JSON.stringify(doc)).toBe(before);
  });
});
