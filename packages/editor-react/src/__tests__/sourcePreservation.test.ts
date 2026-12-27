import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractPlainText, parseMarkdown } from '@bendyline/squisq/markdown';
import type { MarkdownNode } from '@bendyline/squisq/markdown';
import { persistFromWrite, ingestForWrite } from '../wrapPolicy';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';
import { createSourceBaseline, preserveSource } from '../sourcePreservation';

/**
 * The Write view used to save the bridge's normalized serialization of the
 * whole document after any edit, rewriting (and in places damaging) content
 * the user never touched. `preserveSource` keeps the original bytes of every
 * region an edit did not reach. These tests use the string bridge as the
 * normalizer; `wysiwygSourcePreservation.test.tsx` runs the real editor.
 */

const normalize = (md: string): string => tiptapToMarkdown(markdownToTiptap(md));

/** Load `original`, apply `edit` to its normalized form, save. */
function saveAfter(original: string, edit: (normalized: string) => string): string {
  const normalized = normalize(original);
  const baseline = createSourceBaseline(original, normalized);
  return preserveSource(baseline, edit(normalized));
}

const README = [
  'Project Readme',
  '==============',
  '',
  '[![Build](https://img.shields.io/badge/build-passing-green.svg)](https://example.com/ci)',
  '',
  'Some intro text with __bold underscores__ and _italic underscores_.',
  '',
  'Install',
  '-------',
  '',
  '* first star bullet',
  '* second star bullet',
  '',
  '| Option      | Default | Description       |',
  '|:------------|:-------:|------------------:|',
  '| `--verbose` | `false` | Print more output |',
  '',
  '~~~bash',
  'npm install --save my-package',
  '~~~',
  '',
  '```js title="x.js"',
  'const a = 1;',
  '```',
  '',
  '> [!NOTE]',
  '> GitHub alert body.',
  '',
  '> Outer quote',
  '',
  '[docs]: https://example.com/docs',
  '',
  'Last line of the readme.',
  '',
].join('\n');

describe('preserveSource', () => {
  it('returns the original byte for byte when nothing was edited', () => {
    expect(saveAfter(README, (n) => n)).toBe(README);
  });

  it('changes only the edited line', () => {
    const saved = saveAfter(README, (n) =>
      n.replace('Last line of the readme.', 'Last line of the readme, edited.'),
    );
    expect(saved).toBe(
      README.replace('Last line of the readme.', 'Last line of the readme, edited.'),
    );
  });

  it('keeps an original code fence opener while its body is edited', () => {
    const saved = saveAfter(README, (n) => n.replace('const a = 1;', 'const a = 2;'));
    expect(saved).toContain('```js title="x.js"\nconst a = 2;\n```');
    expect(saved).toBe(README.replace('const a = 1;', 'const a = 2;'));
  });

  it('never splices a normalized fence opener onto an original closer', () => {
    // The original opens with ~~~; the editor normalizes that to ```. Changing
    // the opener in the editor must not leave the original ~~~ closer behind
    // a ``` opener, which would never close.
    const original = 'Intro.\n\n~~~bash\nnpm install\n~~~\n\nAfter.\n';
    const normalized = 'Intro.\n\n```bash\nnpm install\n```\n\nAfter.\n';
    const baseline = createSourceBaseline(original, normalized);
    const edited = normalized.replace('```bash', '```sh');
    const saved = preserveSource(baseline, edited);
    expect(saved).toBe(edited);
  });

  it('inserts a new paragraph between untouched blocks', () => {
    const saved = saveAfter(README, (n) =>
      n.replace('> Outer quote\n', '> Outer quote\n\nA brand new paragraph.\n'),
    );
    expect(saved).toContain('A brand new paragraph.');
    // Everything else is still the original source.
    expect(saved.replace('\nA brand new paragraph.\n', '')).toBe(README);
  });

  it('re-serializes only the block an edit touched', () => {
    // Deleting a list item leaves the other as it was, and so the setext
    // heading, underscores and padded table around the list.
    const saved = saveAfter(README, (n) => n.replace('- second star bullet\n', ''));
    expect(saved).toBe(README.replace('* second star bullet\n', ''));
  });

  it('keeps original text the editor never showed beside an untouched neighbour', () => {
    // Suppose a comment normalized away entirely: it has no normalized lines.
    const original = 'Intro.\n\n<!-- maintainer note -->\n\nBody.\n\nOutro.\n';
    const normalized = 'Intro.\n\nBody.\n\nOutro.\n';
    const baseline = createSourceBaseline(original, normalized);
    // Editing the block after it keeps it after the untouched block before it.
    expect(preserveSource(baseline, normalized.replace('Body.', 'Body, edited.'))).toBe(
      original.replace('Body.', 'Body, edited.'),
    );
    // Deleting both of its neighbours removes it with them.
    expect(preserveSource(baseline, 'Outro.\n')).toBe('Outro.\n');
  });

  it('never joins a kept line onto the next block when the line between is deleted', () => {
    // The bridge gives each line of a soft-wrapped paragraph its own
    // paragraph. Deleting the last one must not leave the first glued to the
    // thematic break, which would make it a setext heading.
    const original = 'Para line one\nPara line two\n\n---\n\nAfter.\n';
    const saved = saveAfter(original, (n) => n.replace('Para line two\n\n', ''));
    expect(saved).toBe('Para line one\n\n---\n\nAfter.\n');
    expect(normalize(saved)).toBe(normalize(original).replace('Para line two\n\n', ''));
  });

  it('keeps a missing final newline when the end is untouched', () => {
    const original = 'Title\n=====\n\nFirst.\n\nNo newline at the end.';
    const saved = saveAfter(original, (n) => n.replace('First.', 'First, edited.'));
    expect(saved).toBe('Title\n=====\n\nFirst, edited.\n\nNo newline at the end.');
  });

  it('round-trips a CRLF document and gives new lines its line ending', () => {
    const original = README.replace(/\n/g, '\r\n');
    expect(saveAfter(original, (n) => n)).toBe(original);
    const saved = saveAfter(original, (n) =>
      n.replace('Last line of the readme.', 'Edited last line.\n\nAnd one more.'),
    );
    expect(saved).toBe(
      README.replace('Last line of the readme.', 'Edited last line.\n\nAnd one more.').replace(
        /\n/g,
        '\r\n',
      ),
    );
  });

  const spliced = (lines: string[], start: number, remove: number, ...added: string[]) => [
    ...lines.slice(0, start),
    ...added,
    ...lines.slice(start + remove),
  ];

  it('changes one row of a table and keeps its columns lined up', () => {
    const table = [
      '| Name   |  Price | Notes |',
      '|:-------|-------:|-------|',
      '| Apples |  10.00 | ripe  |',
      '| Pears  |   5.50 |       |',
      '| Figs   | 120.00 | dried |',
      '',
      'Prices of today.',
      '',
    ];
    const edit = (from: string | RegExp, to: string) =>
      saveAfter(table.join('\n'), (md) => md.replace(from, to)).split('\n');
    expect(edit('5.50', '6')).toEqual(spliced(table, 3, 1, '| Pears  |      6 |       |'));
    expect(edit('| Figs |', '| Dates |')).toEqual(
      spliced(table, 4, 1, '| Dates  | 120.00 | dried |'),
    );
    // A longer word moves its own row only.
    expect(edit('ripe', 'very ripe')).toEqual(
      spliced(table, 2, 1, '| Apples |  10.00 | very ripe |'),
    );
    expect(edit(/\| Pears.*\n/, '')).toEqual(spliced(table, 3, 1));
  });

  it('wraps only the list item that was edited', () => {
    const list = [
      '- The first item is long enough for its author to break it by hand',
      '  at a place of their own.',
      '- The second one is broken early,',
      '  because it reads better like that, and it goes on for a while.',
      '- Short.',
      '',
      'A paragraph wrapped by hand at about seventy columns, so that the way',
      'this document is written is easy to tell, and the editor keeps to it.',
      '',
    ];
    const source = list.join('\n');
    const { displayBody, state } = ingestForWrite(source);
    const save = (md: string) => persistFromWrite(normalize(md), state);
    const baseline = createSourceBaseline(source, save(displayBody));
    const saved = preserveSource(baseline, save(displayBody.replace('first', 'very first')));
    expect(saved).toContain('- The very first item');
    expect(saved.endsWith(list.slice(2).join('\n'))).toBe(true);
  });

  /** What the parser that slides and exports use makes of `md`: nesting and words. */
  const outline = (md: string): string => {
    const read = (node: MarkdownNode): string =>
      'children' in node &&
      ['root', 'document', 'list', 'listItem', 'blockquote'].includes(node.type)
        ? `${node.type}(${(node.children as MarkdownNode[]).map(read).join(' ')})`
        : `${node.type}:${extractPlainText(node)}`;
    return parseMarkdown(md).children.map(read).join(' ');
  };

  it.each([
    ['stars', '* one\n\n* two\n\n* three\n'],
    ['stars around a paragraph', '* one\n\n  more\n\n* two\n\n* three\n'],
    ['wide markers', '*   one\n\n    two\n\n*   three\n'],
    ['wide numbers', '1.  one\n\n    two\n\n2.  three\n'],
    ['nesting by four', '- one\n\n  x\n\n    - two\n\n      y\n\n        - three\n'],
    ['a list under a heading', '# H\n\n* one\n\n* two\n\n# three\n\n* four\n'],
  ])('keeps a list one list when an item changes: %s', (_name, source) => {
    for (const word of ['one', 'two', 'three']) {
      const saved = saveAfter(source, (md) => md.replace(word, 'changed'));
      expect(outline(saved)).toBe(outline(source).replace(word, 'changed'));
    }
  });

  it('gives an edited or added item the bullet of its list', () => {
    const list = ['* one', '* two', '  + inner', '  + other', '* three', '', 'End.', ''];
    const save = (from: string, to: string) =>
      saveAfter(list.join('\n'), (md) => md.replace(from, to)).split('\n');
    expect(save('- two', '- 2nd')).toEqual(spliced(list, 1, 1, '* 2nd'));
    expect(save('  - inner', '  - deep')).toEqual(spliced(list, 2, 1, '  + deep'));
    expect(save('- three', '- three\n- four')).toEqual(spliced(list, 5, 0, '* four'));
    expect(save('End.', '- four\n\nEnd.')).toEqual(spliced(list, 6, 0, '* four', ''));
    expect(save('End.', 'End.\n\n- new').slice(-3)).toEqual(['', '- new', '']);
  });

  it('writes two lists in one style when an edit runs from one into the other', () => {
    const source = '* a\n* b\n\nText.\n\n+ c\n+ d\n';
    expect(saveAfter(source, (md) => md.replace('Text.', 'Words.'))).toBe(
      source.replace('Text.', 'Words.'),
    );
    const both = saveAfter(source, (md) =>
      md.replace('- b\n\nText.\n\n- c', '- B\n\nWords.\n\n- C'),
    );
    expect(both).toBe('- a\n- B\n\nWords.\n\n- C\n- d\n');
  });

  it('writes a list anew when an added item would not be indented like the rest', () => {
    const source = '- a\n    - b\n    - c\n\nEnd.\n';
    expect(saveAfter(source, (md) => md.replace('  - c\n', '  - c\n  - d\n'))).toBe(
      '- a\n  - b\n  - c\n  - d\n\nEnd.\n',
    );
    expect(saveAfter(source, (md) => md.replace('End', 'The end'))).toBe(
      source.replace('End', 'The end'),
    );
  });

  it('keeps the rows of a table with Windows line endings', () => {
    const table = '| A   | B |\r\n|-----|---|\r\n| one | 2 |\r\n| two | 3 |\r\n';
    expect(saveAfter(table, (md) => md.replace('two', 'x'))).toBe(table.replace('two', 'x  '));
  });

  it.each([
    ['a rule under a list', '* one\n---\n\nEnd.\n'],
    ['a rule under a quote', '>  one\n***\n\nEnd.\n'],
    ['an empty heading under a list', '* one\n##\n\nEnd.\n'],
    ['a rule above a heading', 'Words\n***\n#  one\n'],
    ['an empty heading above a heading', 'Words\n ##\n#  one\n'],
    ['a rule between two lists', '* one\n***\n+ two\n'],
  ])('keeps %s when the text beside it changes', (_name, source) => {
    const saved = saveAfter(source, (md) => md.replace('one', 'changed'));
    expect(outline(saved)).toBe(outline(source).replace('one', 'changed'));
  });

  it('is a pass-through when the source is already normalized', () => {
    const original = '# Title\n\nParagraph.\n';
    expect(normalize(original)).toBe(original);
    expect(saveAfter(original, (n) => n.replace('Paragraph.', 'Changed.'))).toBe(
      '# Title\n\nChanged.\n',
    );
  });
});

/**
 * Real-world Markdown (this repository's own READMEs and guides) with
 * deterministic edits. Whatever is preserved, the editor must read the saved
 * file back exactly as it holds the edited document — preservation may keep
 * original bytes, never change what the document says.
 */
describe('preserveSource on real documents', () => {
  const repoRoot = resolve(__dirname, '../../../..');
  const files = [
    'README.md',
    'CONTRIBUTING.md',
    'MIGRATION.md',
    ...readdirSync(join(repoRoot, 'docs'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `docs/${name}`),
    ...['core', 'editor-react', 'formats', 'react', 'graph', 'video', 'cli'].map(
      (pkg) => `packages/${pkg}/README.md`,
    ),
  ];

  // Deterministic edits: change, insert after, and delete a few lines.
  function* edits(normalized: string): Generator<[string, string]> {
    const lines = normalized.split('\n');
    // Prose only: a line inside a fence is code, and emptying a fence leaves
    // text the editor never holds (it writes an empty block with a blank line).
    let inFence = false;
    const prose = lines
      .map((line, index) => {
        if (/^(`{3,}|~{3,})/.test(line)) inFence = !inFence;
        return { line, index, inFence };
      })
      .filter(({ line, inFence }) => !inFence && /^[A-Za-z]/.test(line) && line.length > 20);
    for (const { line, index } of prose.filter((_, k) => k % 7 === 3).slice(0, 4)) {
      const changed = [...lines];
      changed[index] = line.replace(/\b(\w+)\b/, '$1 edited');
      yield [`change line ${index}`, changed.join('\n')];
      const inserted = [...lines];
      inserted.splice(index + 1, 0, '', 'An inserted paragraph.');
      yield [`insert after ${index}`, inserted.join('\n')];
      // Deleting a paragraph removes its separator with it, as the editor does.
      const deleted = [...lines];
      deleted.splice(index, lines[index + 1] === '' ? 2 : 1);
      yield [`delete paragraph ${index}`, deleted.join('\n')];
    }
  }

  for (const file of files) {
    it(`preserves untouched content of ${file} without changing its meaning`, () => {
      const original = readFileSync(join(repoRoot, file), 'utf8');
      const normalized = normalize(original);
      const baseline = createSourceBaseline(original, normalized);
      expect(preserveSource(baseline, normalized)).toBe(original);
      for (const [label, edited] of edits(normalized)) {
        const saved = preserveSource(baseline, edited);
        // Loading the saved file gives back exactly what the editor held.
        expect(normalize(saved), `${file}: ${label}`).toBe(edited);
      }
    });
  }
});
