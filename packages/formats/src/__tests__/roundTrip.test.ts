/**
 * Round-trip tests: MarkdownDocument → DOCX → MarkdownDocument.
 *
 * Verifies that core document structures survive the export → import cycle.
 */

import { describe, it, expect } from 'vitest';
import type {
  MarkdownDocument,
  MarkdownHeading,
  MarkdownParagraph,
  MarkdownStrong,
  MarkdownEmphasis,
  MarkdownInlineNode,
  MarkdownBlockNode,
} from '@bendyline/squisq/markdown';

import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
import { markdownDocToDocx } from '../docx/export';
import { docxToMarkdownDoc } from '../docx/import';

async function roundTrip(doc: MarkdownDocument): Promise<MarkdownDocument> {
  const buffer = await markdownDocToDocx(doc);
  return docxToMarkdownDoc(buffer);
}

function extractText(node: MarkdownInlineNode): string {
  if (node.type === 'text') return node.value;
  if ('children' in node) return (node.children as MarkdownInlineNode[]).map(extractText).join('');
  if ('value' in node) return node.value as string;
  return '';
}

function extractBlockText(block: MarkdownBlockNode): string {
  if ('children' in block)
    return (block.children as MarkdownInlineNode[]).map(extractText).join('');
  if ('value' in block) return block.value as string;
  return '';
}

describe('DOCX round-trip', () => {
  it('round-trips headings', async () => {
    const original: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'heading',
          depth: 1,
          children: [{ type: 'text', value: 'Main Title' }],
        } satisfies MarkdownHeading,
        {
          type: 'heading',
          depth: 2,
          children: [{ type: 'text', value: 'Section' }],
        } satisfies MarkdownHeading,
      ],
    };

    const result = await roundTrip(original);

    expect(result.children.length).toBeGreaterThanOrEqual(2);
    expect(result.children[0].type).toBe('heading');
    expect((result.children[0] as MarkdownHeading).depth).toBe(1);
    expect(extractBlockText(result.children[0])).toBe('Main Title');

    expect(result.children[1].type).toBe('heading');
    expect((result.children[1] as MarkdownHeading).depth).toBe(2);
    expect(extractBlockText(result.children[1])).toBe('Section');
  });

  it('round-trips paragraphs', async () => {
    const original: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [{ type: 'text', value: 'Hello world' }],
        } satisfies MarkdownParagraph,
        {
          type: 'paragraph',
          children: [{ type: 'text', value: 'Second paragraph' }],
        } satisfies MarkdownParagraph,
      ],
    };

    const result = await roundTrip(original);

    expect(result.children.length).toBe(2);
    expect(extractBlockText(result.children[0])).toBe('Hello world');
    expect(extractBlockText(result.children[1])).toBe('Second paragraph');
  });

  it('round-trips bold text', async () => {
    const original: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [
            { type: 'text', value: 'Normal ' },
            {
              type: 'strong',
              children: [{ type: 'text', value: 'bold' }],
            } satisfies MarkdownStrong,
            { type: 'text', value: ' text' },
          ],
        },
      ],
    };

    const result = await roundTrip(original);
    const para = result.children[0] as MarkdownParagraph;
    expect(para.type).toBe('paragraph');

    const boldNode = para.children.find((c: MarkdownInlineNode) => c.type === 'strong');
    expect(boldNode).toBeDefined();
    expect(extractText(boldNode!)).toBe('bold');
  });

  it('round-trips italic text', async () => {
    const original: MarkdownDocument = {
      type: 'document',
      children: [
        {
          type: 'paragraph',
          children: [
            {
              type: 'emphasis',
              children: [{ type: 'text', value: 'italic' }],
            } satisfies MarkdownEmphasis,
          ],
        },
      ],
    };

    const result = await roundTrip(original);
    const para = result.children[0] as MarkdownParagraph;
    const italicNode = para.children.find((c: MarkdownInlineNode) => c.type === 'emphasis');
    expect(italicNode).toBeDefined();
    expect(extractText(italicNode!)).toBe('italic');
  });
});

describe('DOCX round-trip — markdown comes back as written', () => {
  it.each([
    ['nested lists', '- a\n\n  - b\n\n    - c\n\n- d\n'],
    ['a list nested in a numbered one', '1. a\n\n   - b\n\n2. d\n\n3. e\n'],
    ['a list that starts above 1', '5. five\n\n6. six\n'],
    ['a code block of several lines', '```\nconst a = 1;\n\n  const b = 2;\n```\n'],
    ['two code blocks in a row', '```\none\n```\n\n```\ntwo\nthree\n```\n'],
    ['a link in a footnote', 'Text[^1].\n\n[^1]: See [the site](https://example.com).\n'],
    ['blocks in a footnote', 'Text[^1].\n\n[^1]: Intro\n\n    - item a\n\n    - item b\n'],
  ])('%s', async (_name, source) => {
    const back = await roundTrip(parseMarkdown(source));
    expect(stringifyMarkdown(back)).toBe(source);
  });
});

describe('DOCX round-trip — header and footer', () => {
  it.each([
    'Acme',
    'Acme |',
    '| Page {[page]}',
    'Acme | Q3 Review',
    '**Acme** | {[date]} | Page {[page]} of {[pages]}',
    '{[date:short]}',
    '{[date:iso]} | [acme.test](https://acme.test)',
  ])('returns %j as written', async (value) => {
    const original: MarkdownDocument = {
      type: 'document',
      frontmatter: { 'squisq-header': value, 'squisq-footer': value },
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Body' }] }],
    };
    const back = await roundTrip(original);
    expect(back.frontmatter).toEqual({ 'squisq-header': value, 'squisq-footer': value });
    expect(back.children.map(extractBlockText)).toEqual(['Body']);
  });

  it('keeps one row per line', async () => {
    const original: MarkdownDocument = {
      type: 'document',
      frontmatter: { 'squisq-footer': 'Confidential\nPage {[page]} | Acme' },
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Body' }] }],
    };
    expect((await roundTrip(original)).frontmatter).toEqual({
      'squisq-footer': 'Confidential\nPage {[page]} | Acme',
    });
  });

  it('returns a center-only row in its short form', async () => {
    const original: MarkdownDocument = {
      type: 'document',
      frontmatter: { 'squisq-footer': '| {[date:short]} |' },
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Body' }] }],
    };
    expect((await roundTrip(original)).frontmatter).toEqual({ 'squisq-footer': '{[date:short]}' });
  });
});
