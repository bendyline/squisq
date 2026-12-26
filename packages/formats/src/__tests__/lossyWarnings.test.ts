/**
 * Tests for the registry's consolidated lossy-path warnings, all surfaced
 * through `ConversionResult.warnings`:
 *  - xlsx export drops non-table content (tables-only fidelity)
 *  - transform → markdown: slides are written out; a block with no words is reported
 */

import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown, type MarkdownDocument } from '@bendyline/squisq/markdown';
import type { Block } from '@bendyline/squisq/schemas';
import { applyTransform, getTransformStyleIds } from '@bendyline/squisq/transform';
import { convert } from '../registry/index';

// ── shared Markdown exporter capability profiles ───────────────────

describe('Markdown exporters warn about unsupported AST extensions', () => {
  const extendedMarkdown: MarkdownDocument = {
    type: 'document',
    children: [
      {
        type: 'paragraph',
        children: [
          { type: 'text', value: 'Assigned to ' },
          {
            type: 'mention',
            targetKind: 'user',
            targetId: '42',
            displayName: 'Ada',
          },
        ],
      },
      {
        type: 'containerDirective',
        name: 'spoiler',
        children: [{ type: 'paragraph', children: [{ type: 'text', value: 'The end' }] }],
      },
      { type: 'leafDirective', name: 'toc', children: [{ type: 'text', value: 'Contents' }] },
    ],
  };

  it('surfaces the omitted node types through ConversionResult', async () => {
    const result = await convert({ kind: 'markdown', markdown: extendedMarkdown }, 'docx');
    const warning = result.warnings.find((item) => /unsupported Markdown node/i.test(item));

    expect(warning).toMatch(/omitted 1 .*: leafDirective \(1\)\./);
  });

  it.each(['docx', 'epub', 'pdf'])('%s keeps the words it does not warn about', async (to) => {
    const markdown =
      'Ask @[Ada](user:42) about [the guide][g].\n\n:::spoiler\nThe end\n:::\n\n[g]: https://x.test\n';
    const { bytes, warnings } = await convert({ kind: 'markdown', markdown }, to);
    let text: string;
    if (to === 'pdf') {
      const back = await convert({ kind: 'bytes', data: bytes, filename: 'a.pdf' }, 'md');
      text = new TextDecoder().decode(back.bytes);
    } else {
      const zip = await JSZip.loadAsync(bytes);
      const parts = Object.keys(zip.files).filter((name) => /\.x(?:ht)?ml$/.test(name));
      const xml = await Promise.all(parts.map((name) => zip.file(name)!.async('string')));
      text = xml.join('').replace(/<[^>]+>/g, '');
    }
    for (const words of ['@Ada', 'the guide', 'The end']) expect(text).toContain(words);
    expect(warnings).toEqual([]);
  });

  it.each(['docx', 'epub', 'pdf', 'pptx'])(
    '%s does not call what it draws left out: a footnote, an icon, an inline directive',
    async (to) => {
      const markdown = 'Text[^a] {[github]} and :abbr[hello].\n\n[^a]: A\n';
      expect((await convert({ kind: 'markdown', markdown }, to)).warnings).toEqual([]);
    },
  );

  it.each(['pdf', 'pptx'])('%s names a leaf directive only when it has no words', async (to) => {
    const warnings = async (markdown: string) =>
      (await convert({ kind: 'markdown', markdown }, to)).warnings;
    expect(await warnings('::repo[Repo name]\n')).toEqual([]);
    expect(await warnings('::toc\n')).toEqual([expect.stringContaining('leafDirective (1)')]);
  });

  it('does not warn for the supported Markdown subset', async () => {
    const result = await convert({ kind: 'markdown', markdown: '# Title\n\nBody.' }, 'docx');
    expect(result.warnings.some((item) => /unsupported Markdown node/i.test(item))).toBe(false);
  });
});

describe('xlsx export warns about omitted non-table content', () => {
  it('warns when prose / lists accompany the table(s)', async () => {
    const md =
      '# Report\n\nIntro prose paragraph.\n\n- a\n- b\n\n| A | B |\n| - | - |\n| 1 | 2 |\n';
    const result = await convert({ kind: 'markdown', markdown: md }, 'xlsx');
    expect(result.warnings.some((w) => /tables-only/i.test(w))).toBe(true);
    // Two omitted blocks: the paragraph and the list (heading names the sheet).
    expect(result.warnings.find((w) => /tables-only/i.test(w))).toMatch(/2 non-table block/);
  });

  it('does not warn for a heading + table only document', async () => {
    const md = '# Sales\n\n| A |\n| - |\n| x |\n';
    const result = await convert({ kind: 'markdown', markdown: md }, 'xlsx');
    expect(result.warnings.some((w) => /tables-only/i.test(w))).toBe(false);
  });

  it('counts what stands beside a table in a quote, but not the table', async () => {
    const table = '> | A |\n> | - |\n> | x |\n';
    const alone = await convert({ kind: 'markdown', markdown: table }, 'xlsx');
    expect(alone.warnings).toEqual([]);

    const withText = await convert({ kind: 'markdown', markdown: `> Note.\n>\n${table}` }, 'xlsx');
    expect(withText.warnings.find((w) => /tables-only/i.test(w))).toMatch(/1 non-table block/);
  });
});

describe('csv export warns about the tables it leaves out', () => {
  const table = '| A |\n| - |\n| x |\n';
  const quoted = '> | B |\n> | - |\n> | y |\n';

  it('finds a table inside a quote', async () => {
    const result = await convert({ kind: 'markdown', markdown: quoted }, 'csv');
    expect(new TextDecoder().decode(result.bytes)).toContain('y');
    expect(result.warnings).toEqual([]);
  });

  it('counts tables inside containers', async () => {
    const result = await convert({ kind: 'markdown', markdown: `${table}\n${quoted}` }, 'csv');
    expect(result.warnings.some((w) => w.includes('has 2 tables'))).toBe(true);
  });
});

describe('a transformed document in a format made of text', () => {
  const CONTENT_MD = `# Big Title

An intro paragraph with plenty of words so the transform has real content.

## Numbers

Revenue grew by 45% last quarter across every region and product line worldwide.

- Point one with several words to analyze here
- Point two with several words to analyze here

| Metric | Value |
| - | - |
| Users | 1000 |
`;

  const asText = async (markdown: string, to: string, transformStyle: string) => {
    const { bytes, warnings } = await convert({ kind: 'markdown', markdown }, to, {
      transformStyle,
    });
    if (to === 'md') return { text: new TextDecoder().decode(bytes), warnings };
    const back = await convert({ kind: 'bytes', data: bytes, filename: `a.${to}` }, 'md');
    return { text: new TextDecoder().decode(back.bytes), warnings };
  };

  it.each(getTransformStyleIds())('keeps the title and the statistic in %s', async (style) => {
    const { text, warnings } = await asText(CONTENT_MD, 'md', style);
    expect(text).toMatch(/^# Big Title/m);
    // This style leaves the prose out by design.
    if (style !== 'headings-and-features') expect(text).toContain('45%');
    expect(warnings).toEqual([]);
  });

  it.each(['md', 'docx', 'pdf'])(
    'writes the highlight that is all of a document to %s',
    async (to) => {
      const markdown =
        '# The Mountain\n\nThe ranger paused at the overlook. "The mountain decides who climbs it," she said quietly.\n';
      const { text, warnings } = await asText(markdown, to, 'magazine');
      expect(text).toContain('The Mountain');
      expect(text).toContain('The mountain decides who climbs it');
      expect(warnings).toEqual([]);
    },
  );

  it('writes each picture the slides show once', async () => {
    const markdown = ['Freight grew by 45%', 'Fares fell by 12%', 'Repairs rose by 30%']
      .map((fact, i) => `## Part ${i}\n\n${fact} last year.\n\n![Quay ${i}](quay-${i}.png)\n`)
      .join('\n');
    const doc = markdownToDoc(parseMarkdown(markdown));
    const slides = JSON.stringify(applyTransform(doc, 'magazine').doc.blocks);
    const { text } = await asText(markdown, 'md', 'magazine');
    for (const i of [0, 1, 2]) {
      const picture = `![Quay ${i}](quay-${i}.png)`;
      expect(text.split(picture)).toHaveLength(slides.includes(`quay-${i}.png`) ? 2 : 1);
    }
    expect(text).toContain('![Quay 0](quay-0.png)');
  });

  it('warns about a block it has no words or picture for', async () => {
    const doc = markdownToDoc(parseMarkdown(CONTENT_MD));
    const bare: Block = { id: 'bare', startTime: 0, duration: 5, audioSegment: 0, template: 'map' };
    const result = await convert(
      { kind: 'doc', doc: { ...doc, blocks: [...doc.blocks, bare] } },
      'md',
      { transformStyle: 'magazine' },
    );
    expect(result.warnings.some((w) => /round-trip to markdown/i.test(w))).toBe(true);
  });

  it('does not warn without a transform', async () => {
    const result = await convert({ kind: 'markdown', markdown: CONTENT_MD }, 'md');
    expect(result.warnings.some((w) => /round-trip to markdown/i.test(w))).toBe(false);
  });
});
