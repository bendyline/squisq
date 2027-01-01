import { describe, expect, it } from 'vitest';
import { validateMarkdownSource, withoutPaperDirectives } from '../doc';
import { parseMarkdown, stringifyMarkdown } from '../markdown';

const plain = (source: string): string =>
  stringifyMarkdown(withoutPaperDirectives(parseMarkdown(source)));

describe('a paged document without its pages', () => {
  it('returns a document that has none of the directives as it is', () => {
    const doc = parseMarkdown('# Title\n\n:::note\nText.\n:::\n');
    expect(withoutPaperDirectives(doc)).toBe(doc);
  });

  it('lists the headings a contents table would, as links that lead to them', () => {
    const shown = plain(
      '# Contents\n\n::toc{depth=2}\n\n# One *word*[^1]\n\n## A [link](https://example.com)\n\n### Deep\n\n# Two {#second}\n\n# Left out {.unlisted}\n\n[^1]: Note.\n',
    );
    expect(shown).toContain('- [One *word*](#one-word)\n  - [A link](#a-link)\n- [Two](#second)\n');
    expect(shown).toContain('# One *word*[^1] {#one-word}');
    expect(shown).not.toContain('{#deep}');
    expect(shown).not.toContain('(#left-out)');
  });

  it('puts the title a list has in brackets over it', () => {
    const shown = plain(
      '::toc[On these pages]\n\n# One\n\n:cite[*Book*]{#b}\n\n::citations[Books]\n',
    );
    expect(shown).toContain('**On these pages**\n\n- [One](#one)\n');
    expect(shown).toContain('**Books**\n\n- *Book*\n');
  });

  it('leaves a list of nothing as it is, for an exporter to report', () => {
    expect(plain('::toc[Contents]\n\nText.\n')).toBe('::toc[Contents]\n\nText.\n');
    expect(plain('::citations\n\nText.\n')).toBe('::citations\n\nText.\n');
  });

  it('opens sections, columns and styles in reading order', () => {
    const shown = plain(
      ':::::section{pages=lower-roman}\n# Before\n\n::::columns-box{border=right}\nLeft\n\n+++\n\nRight\n::::\n\n:::style{name=notice}\nNotice.\n:::\n:::::\n\n::page-break\n\nAfter.\n',
    );
    expect(shown).toBe('# Before\n\nLeft\n\nRight\n\nNotice.\n\nAfter.\n');
  });

  it('writes a signature as a line over the name', () => {
    const shown = withoutPaperDirectives(
      parseMarkdown(
        ':::signature{name="Dana Lee" title=Editor date="May 1" label=By:}\nFor all.\n:::\n',
      ),
    );
    const words = shown.children.map((node) =>
      'children' in node
        ? node.children.map((child) => ('value' in child ? child.value : '/')).join('')
        : '',
    );
    expect(words).toEqual(['May 1', `By: ${'_'.repeat(30)}/Dana Lee/Editor`, 'For all.']);
  });

  it('links a reference to its heading, and keeps the words the author gave it', () => {
    const shown = plain(
      '# Scope\n\nSee :ref{to=scope show=page}, :ref[above]{to=scope} and :ref[gone]{to=nowhere}.\n',
    );
    expect(shown).toContain('See [Scope](#scope), [above](#scope) and gone.');
    expect(shown).toContain('# Scope {#scope}');
  });

  it('lists the sources by kind', () => {
    const shown = plain(
      '---\nsquisq-citation-kinds:\n  book: Books\n---\n\nAs :cite[*Zoo*, 1999]{#zoo kind=book} and :cite[*Ant*]{#ant kind=book} say, and :cite[a letter]{#letter}.\n\n::citations{group=kind}\n',
    );
    expect(shown).toContain('As *Zoo*, 1999 and *Ant* say, and a letter.');
    expect(shown).toContain('**Books**\n\n- *Ant*\n- *Zoo*, 1999\n');
    expect(shown).toContain('**Other**\n\n- a letter\n');
  });
});

describe('validation of a paged document', () => {
  const codes = (source: string): string[] =>
    validateMarkdownSource(source).diagnostics.map(({ code }) => code);

  it('reports settings that mean nothing, lost references and unnamed sources', () => {
    expect(
      codes(
        '---\nsquisq-page-setup: { size: letterish }\n---\n\nSee :ref{to=gone} and :cite{#a}.\n',
      ),
    ).toEqual(expect.arrayContaining(['paper-setting', 'missing-reference', 'unnamed-source']));
  });

  it('points at colons left over from a block with too few of them', () => {
    const [found] = validateMarkdownSource(
      ':::section\n\n:::style{name=a}\nText.\n:::\n\n:::\n',
    ).diagnostics;
    expect(found).toMatchObject({ code: 'stray-directive-fence', line: 7 });
  });

  it('has nothing to say about one that is in order', () => {
    expect(
      codes(
        '---\nsquisq-page-setup: { size: letter }\n---\n\n# Scope\n\nSee :ref{to=scope} and :cite[A book]{#a}, :cite{#a}.\n',
      ),
    ).toEqual([]);
  });
});
