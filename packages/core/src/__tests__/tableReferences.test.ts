import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../markdown/parse.js';
import { stringifyMarkdown } from '../markdown/index.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import { docToMarkdown } from '../doc/docToMarkdown.js';
import { flattenBlocks } from '../doc/markdownToDoc.js';
import { validateMarkdownSource } from '../doc/validate.js';
import { materializeBlockLayers } from '../doc/materializeBlockLayers.js';
import { parseTableReference } from '../doc/tableReferences.js';
import { DEFAULT_THEME } from '../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS } from '../schemas/Viewport.js';
import type { Block } from '../schemas/Doc.js';

const SOURCE = `# Report

## Q3 results {#q3-results}

Regional results for the quarter.

| Region | Revenue | Staff |
| ------ | ------: | ----: |
| North  | $4,200  |    31 |
| South  | $900    |    24 |
| East   | $1,500  |    12 |

| Quarter | Revenue |
| ------- | ------: |
| Q2      |     5.1 |
| Q3      |     6.6 |

### North leads Q3 revenue {[barChart data=#q3-results valueColumns=Revenue sort=Revenue:desc]}

North brought in $4,200, 64% of the total.

### Quarter over quarter {[columnChart data=#q3-results table=2]}
`;

function blockById(source: string, id: string): Block {
  const doc = markdownToDoc(parseMarkdown(source));
  const block = flattenBlocks(doc.blocks).find((entry) => entry.id === id);
  if (!block) throw new Error(`no block ${id}`);
  return block;
}

describe('parseTableReference', () => {
  it('accepts an id with or without #', () => {
    expect(parseTableReference('#q3-results')).toBe('q3-results');
    expect(parseTableReference(' q3-results ')).toBe('q3-results');
    expect(parseTableReference('#')).toBeNull();
    expect(parseTableReference(undefined)).toBeNull();
  });
});

describe('table references', () => {
  it('fills a chart from the named section, sorting formatted numbers by value', () => {
    const block = blockById(SOURCE, 'north-leads-q3-revenue');
    expect(block.templateData?.headers).toEqual(['Region', 'Revenue', 'Staff']);
    expect(block.templateData?.rows).toEqual([
      ['North', '$4,200', '31'],
      ['East', '$1,500', '12'],
      ['South', '$900', '24'],
    ]);
  });

  it('picks the nth table with table=', () => {
    const block = blockById(SOURCE, 'quarter-over-quarter');
    expect(block.templateData?.headers).toEqual(['Quarter', 'Revenue']);
    expect(block.templateData?.rows).toEqual([
      ['Q2', '5.1'],
      ['Q3', '6.6'],
    ]);
  });

  it('resolves an id the heading text gives', () => {
    const source = `## Fees by berth\n\n| Berth | Fee |\n| --- | --: |\n| A | 1 |\n| B | 2 |\n\n## Chart {[pieChart data=#fees-by-berth]}\n`;
    expect(blockById(source, 'chart').templateData?.rows).toEqual([
      ['A', '1'],
      ['B', '2'],
    ]);
  });

  it('applies a summary to the referenced rows', () => {
    const source = `## Orders {#orders}\n\n| Region | Units |\n| --- | --: |\n| North | 3 |\n| South | 1 |\n| North | 2 |\n\n## By region {[columnChart data=#orders groupBy=Region]}\n`;
    const block = blockById(source, 'by-region');
    expect(block.templateData?.headers).toEqual(['Region', 'Units']);
    expect(block.templateData?.rows).toEqual([
      ['North', '5'],
      ['South', '1'],
    ]);
  });

  it("keeps a block's own table over a reference", () => {
    const source = `## A {#a}\n\n| X | Y |\n| - | - |\n| a | 1 |\n| b | 2 |\n\n## B {[barChart data=#a]}\n\n| X | Y |\n| - | - |\n| own | 9 |\n| row | 8 |\n`;
    expect(blockById(source, 'b').templateData?.rows).toEqual([
      ['own', '9'],
      ['row', '8'],
    ]);
  });

  it('reports a missing section and a missing table', () => {
    const doc = markdownToDoc(
      parseMarkdown(
        `## A {#a}\n\nNo table here.\n\n## B {[barChart data=#nowhere]}\n\n## C {[barChart data=#a]}\n\n## D {[barChart data=#a table=3]}\n`,
      ),
    );
    const codes = (doc.diagnostics ?? []).map((entry) => `${entry.code}:${entry.blockId ?? ''}`);
    expect(codes).toContain('data-ref-missing:b');
    expect(codes).toContain('data-ref-no-table:c');
    expect(codes).toContain('data-ref-no-table:d');
  });

  it('never writes the resolved rows back into the markdown', () => {
    const doc = markdownToDoc(parseMarkdown(SOURCE));
    const markdown = stringifyMarkdown(docToMarkdown(doc));
    expect(markdown).toContain('data=#q3-results');
    expect(markdown.match(/\| North/g)?.length).toBe(1);
  });

  it('draws the chart on a slide rather than falling back to content', () => {
    const block = blockById(SOURCE, 'north-leads-q3-revenue');
    const { layers } = materializeBlockLayers(block, {
      theme: DEFAULT_THEME,
      viewport: VIEWPORT_PRESETS.landscape,
    });
    expect(layers.some((layer) => layer.id === 'mark-0-0')).toBe(true);
  });

  it('lints the new params as known', () => {
    const result = validateMarkdownSource(
      `## T {#t}\n\n| A | B |\n| - | - |\n| x | 1 |\n| y | 2 |\n\n## C {[barChart data=#t table=1 groupBy=A aggregate=mean bucket=month limit=5 other=true sample=10]}\n`,
    );
    const unknown = result.diagnostics.filter((entry) => entry.code === 'unknown-input');
    expect(unknown).toEqual([]);
  });
});

describe('dollar signs in tags', () => {
  it('reads a tag whose params hold two dollar signs, not TeX', () => {
    const heading = parseMarkdown(
      "## Revenue {[barChart valueColumns='Revenue ($K)' sort='\"Revenue ($K)\":desc' unit=$K]}",
    ).children[0] as { templateAnnotation?: { template: string; params: Record<string, string> } };
    expect(heading.templateAnnotation).toEqual({
      template: 'barChart',
      params: { valueColumns: 'Revenue ($K)', sort: '"Revenue ($K)":desc', unit: '$K' },
    });
  });

  it('reads a chart over a dollar column end to end', () => {
    const source = `## Q3 {#q3}\n\n| Region | Revenue ($) |\n| --- | --: |\n| A | $1,200 |\n| B | $900 |\n| C | $4,000 |\n\n## Chart {[barChart data=#q3 valueColumns="Revenue ($)" sort='"Revenue ($)":desc' unit=$]}\n`;
    const rows = blockById(source, 'chart').templateData?.rows as string[][] | undefined;
    expect(rows?.[0]).toEqual(['C', '$4,000']);
  });

  it('leaves math outside a tag, and prose prices, as they were', () => {
    const math = parseMarkdown('Energy is $E = mc^2$ here.').children[0] as {
      children: { type: string }[];
    };
    expect(math.children.map((child) => child.type)).toContain('inlineMath');
    const heading = parseMarkdown('## Costs of $x$ {[barChart unit=$]}').children[0] as {
      children: { type: string }[];
      templateAnnotation?: { params: Record<string, string> };
    };
    expect(heading.children.map((child) => child.type)).toContain('inlineMath');
    expect(heading.templateAnnotation?.params).toEqual({ unit: '$' });
  });
});
