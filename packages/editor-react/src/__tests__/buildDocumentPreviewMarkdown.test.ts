import { describe, expect, it } from 'vitest';
import type { Block, Doc } from '@bendyline/squisq/schemas';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { applyTransform } from '@bendyline/squisq/transform';
import { buildDocumentPreviewMarkdown } from '../buildDocumentPreviewMarkdown';

function docWith(blocks: Block[]): Doc {
  return {
    articleId: 'summary-doc',
    duration: 10,
    blocks,
    audio: { segments: [] },
    frontmatter: { title: 'Quarterly Report' },
  };
}

describe('buildDocumentPreviewMarkdown', () => {
  it('serializes programmatic transform blocks as readable document content', () => {
    const markdown = buildDocumentPreviewMarkdown(
      docWith([
        {
          id: 'transform-stat',
          template: 'statHighlight',
          startTime: 0,
          duration: 5,
          audioSegment: 0,
          stat: '42%',
          description: 'Year-over-year growth',
        } as Block,
        {
          id: 'transform-list',
          template: 'list',
          startTime: 5,
          duration: 5,
          audioSegment: 0,
          title: 'Priorities',
          items: ['Reliability', 'Speed'],
        } as Block,
      ]),
    );

    expect(markdown).toContain('# Quarterly Report');
    expect(markdown).toContain('## 42%');
    expect(markdown).toContain('Year-over-year growth');
    expect(markdown).toContain('## Priorities');
    expect(markdown).toContain('Reliability');
    expect(markdown).toContain('Speed');
    expect(markdown).not.toContain('{[statHighlight');
  });

  it('preserves authored blocks that a conservative transform kept', () => {
    const markdown = buildDocumentPreviewMarkdown(
      docWith([
        {
          id: 'authored',
          startTime: 0,
          duration: 5,
          audioSegment: 0,
          sourceHeading: {
            type: 'heading',
            depth: 2,
            children: [{ type: 'text', value: 'Context' }],
          },
          contents: [
            {
              type: 'paragraph',
              children: [{ type: 'text', value: 'Original supporting detail.' }],
            },
          ],
        },
      ]),
    );

    expect(markdown).toContain('## Context');
    expect(markdown).toContain('Original supporting detail.');
  });

  const summarized = (markdown: string, style: string) =>
    buildDocumentPreviewMarkdown(applyTransform(markdownToDoc(parseMarkdown(markdown)), style).doc);

  it('writes out both sides of a comparison', () => {
    const markdown = summarized(
      '# Testing\n\nThe company moved from manual testing to automated testing over the last year.\n',
      'data-driven',
    );
    expect(markdown).toContain('## Comparison\n\nmanual testing\n\nautomated testing');

    const labelled = buildDocumentPreviewMarkdown(
      docWith([
        {
          id: 'transform-two',
          template: 'twoColumn',
          startTime: 0,
          duration: 5,
          audioSegment: 0,
          left: { label: 'Before', sublabel: '3 days' },
          right: { label: 'After', sublabel: '1 hour' },
        } as Block,
      ]),
    );
    expect(labelled).toContain('Before — 3 days\n\nAfter — 1 hour');
  });

  it('keeps the words of a highlight that carries a picture', () => {
    const markdown = summarized(
      '# Report\n\nIntro.\n\n## Results\n\n![Chart](chart.png)\n\nRevenue grew 45% in the last year alone, the best result so far.\n',
      'minimal',
    );
    expect(markdown).toMatch(/^## 45%.*\n\n.*in the last year alone/m);
    expect(markdown).toContain('![Chart](chart.png)');
  });

  it('titles the document from a title that is a number', () => {
    const doc = docWith([]);
    expect(buildDocumentPreviewMarkdown({ ...doc, frontmatter: { title: 2024 } })).toContain(
      '# 2024',
    );
  });
});
