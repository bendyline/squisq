import { describe, expect, it } from 'vitest';
import { rewriteMarkdownReferences } from '../markdown/contentReferences.js';

describe('rewriteMarkdownReferences', () => {
  it('preserves untouched source, frontmatter, and code exactly', () => {
    const source =
      '---\ntags: [one, two]\n---\n\nHeading\n=======\n\n[link](old.html)\n\n```md\n[code](old.html)\n```\n';
    const output = rewriteMarkdownReferences(source, {
      rewriteUrl: (url) => (url === 'old.html' ? 'new.md' : undefined),
    });
    expect(output).toBe(source.replace('[link](old.html)', '[link](new.md)'));
    expect(rewriteMarkdownReferences(source)).toBe(source);
  });
  it('rewrites definitions and drops inline and reference images with alt text', () => {
    const source =
      '[guide][ref] ![photo](photo.png) ![logo][logo]\n\n[ref]: old.html\n[logo]: logo.png\n';
    const output = rewriteMarkdownReferences(source, {
      images: 'omit',
      rewriteUrl: (url) => (url === 'old.html' ? 'new.md' : undefined),
    });
    expect(output).toContain('[guide][ref] photo logo');
    expect(output).toContain('[ref]: new.md');
  });
  it('handles nested image links without overlapping edits', () => {
    expect(
      rewriteMarkdownReferences('[![Logo](a.png)](old.html)\n', {
        images: 'omit',
        rewriteUrl: () => 'new.md',
      }),
    ).toBe('[Logo](new.md)\n');
  });
  it('handles raw HTML without changing surrounding prose', () => {
    const source = 'Before <a href="old.html">link</a> <img src="x.png" alt="Diagram"> after\n';
    const output = rewriteMarkdownReferences(source, {
      images: 'omit',
      rewriteUrl: (url) => (url === 'old.html' ? 'new.md' : undefined),
    });
    expect(output).toBe('Before <a href="new.md">link</a> Diagram after\n');
  });
  it('rewrites an inline HTML link without closing it early', () => {
    const rewriteUrl = () => 'new.md';
    expect(
      rewriteMarkdownReferences('See <a href="old.html">docs</a> now.\n', { rewriteUrl }),
    ).toBe('See <a href="new.md">docs</a> now.\n');
    expect(
      rewriteMarkdownReferences('<a href="old.html" title="x">**docs**</a> now.\n', { rewriteUrl }),
    ).toBe('<a href="new.md" title="x">**docs**</a> now.\n');
  });
  it('drops a whole inline picture, keeping its alt text', () => {
    expect(
      rewriteMarkdownReferences(
        'x <picture><source srcset="a.webp"><img src="a.png" alt="A"></picture> y\n',
        { images: 'omit' },
      ),
    ).toBe('x A y\n');
  });
  it('tells an image definition from a link definition', () => {
    const source =
      '![alt][a] [text][b] ![both][c] [both][c]\n\n[a]: a.png\n[b]: b.md\n[c]: c.png\n';
    const seen: string[] = [];
    rewriteMarkdownReferences(source, {
      rewriteUrl: (url, kind) => {
        seen.push(`${kind} ${url}`);
        return undefined;
      },
    });
    expect(seen).toEqual(['image a.png', 'link b.md', 'link c.png']);
  });
  it('keeps fragments and Unicode intact and escapes image alt text', () => {
    expect(
      rewriteMarkdownReferences('日本 [link](old.html#part) ![a\\[b\\]](x.png)\n', {
        images: 'omit',
        rewriteUrl: (url) => url.replace('old.html', 'new.md'),
      }),
    ).toBe('日本 [link](new.md#part) a\\[b]\n');
  });
  it('retains picture alt text as text and leaves unrelated media alone', () => {
    const source =
      '<picture><source srcset="x.webp"><img src="x.png" alt="&lt;script&gt;"></picture>\n\n<audio><source src="sound.mp3"></audio>\n';
    const output = rewriteMarkdownReferences(source, { images: 'omit' });
    expect(output).not.toContain('<picture');
    expect(output).not.toContain('<script>');
    expect(output).toContain('&lt;script&gt;');
    expect(output).toContain('<source src="sound.mp3">');
  });
  it('rewrites synthesized autolinks without losing surrounding source or formatting', () => {
    const source = 'Before  *www\\.example.org* and [guide](old.md) after.\n';
    const result = rewriteMarkdownReferences(source, {
      rewriteUrl: (url) =>
        url.startsWith('http://www.example.org')
          ? 'https://example.org/news'
          : url === 'old.md'
            ? 'new.md'
            : undefined,
    });
    expect(result).toBe(
      'Before  *[www.example.org](https://example.org/news)* and [guide](new.md) after.\n',
    );
    expect(rewriteMarkdownReferences(source)).toBe(source);
  });
});
