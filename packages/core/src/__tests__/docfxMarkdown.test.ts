import { describe, expect, it } from 'vitest';
import { normalizeDocfxMarkdown } from '../markdown/docfxMarkdown.js';

describe('normalizeDocfxMarkdown', () => {
  it('normalizes images, zones, layout, and admonitions while retaining content', () => {
    const input =
      '::: zone pivot="python"\n> [!NOTE]\n> Keep this.\n:::image type="content" source="x.png" alt-text="A diagram" :::\n:::zone-end\n';
    expect(normalizeDocfxMarkdown(input, { images: 'omit' })).toBe(
      '**Applies to: python**\n\n> **Note:**\n> Keep this.\nA diagram\n\n',
    );
    expect(normalizeDocfxMarkdown(':::image source="x.png" alt-text="A diagram":::')).toBe(
      '![A diagram](x.png)',
    );
  });
  it('preserves frontmatter and fenced examples and refuses unknown directives', () => {
    const source = '---\ntitle: Example\n---\n\n```md\n:::image source="x.png"::: \n```\n';
    expect(normalizeDocfxMarkdown(source, { images: 'omit' })).toBe(source);
    expect(() => normalizeDocfxMarkdown(':::code source="missing.cs":::')).toThrow(
      'Unsupported DocFX',
    );
  });
  it.each(['Use `<!--` to open.', '```html\n<!--\n```', 'Text <!-- done --> then `<!--`'])(
    'converts what follows a comment opener in code: %s',
    (before) => {
      const reference = (_kind: string, target: string) => `[Source](${target})`;
      const source = `${before}\n\n:::image source="a.png" alt-text="x":::\n\n:::row:::\n    :::column:::\n        Text.\n    :::column-end:::\n:::row-end:::\n\n<xref:A.B>\n`;
      const output = normalizeDocfxMarkdown(source, { reference });
      expect(output.startsWith(before)).toBe(true);
      expect(output).toContain('![x](a.png)');
      expect(output).toContain('\nText.\n');
      expect(output).toContain('[Source](A.B)');
      expect(output).not.toContain(':::');
    },
  );
  it('labels a code directive in words, as it labels the link form', () => {
    const reference = (_kind: string, target: string, label: string) => `[${label}](${target})`;
    for (const source of [
      ':::code language="csharp" source="a.cs":::\n',
      ':::code source="a.cs" :::\n',
      '[!code-csharp[](a.cs)]\n',
    ])
      expect(normalizeDocfxMarkdown(source, { reference })).toBe('[Code example](a.cs)\n');
  });
  it('handles images inside table cells while leaving comments intact', () => {
    const source =
      '| Item | :::image source="x.png" alt-text="Diagram"::: |\n\n<!-- :::image source="unused.png"::: -->\n';
    expect(normalizeDocfxMarkdown(source, { images: 'omit' })).toBe(
      '| Item | Diagram |\n\n<!-- :::image source="unused.png"::: -->\n',
    );
  });
});
