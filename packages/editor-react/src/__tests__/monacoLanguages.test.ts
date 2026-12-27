import { describe, expect, it } from 'vitest';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import {
  monacoLanguageRequestKey,
  monacoLanguagesForDocument,
  normalizeMonacoLanguage,
} from '../monacoLanguageDetection';
import { loadMonacoLanguages } from '../monacoLanguages';

describe('Monaco language demand detection', () => {
  it('normalizes common filename and fence aliases', () => {
    expect(normalizeMonacoLanguage(' TSX ')).toBe('typescript');
    expect(normalizeMonacoLanguage('yml')).toBe('yaml');
    expect(normalizeMonacoLanguage('sh')).toBe('shell');
    expect(normalizeMonacoLanguage('kusto')).toBe('kusto');
  });

  it('requests only languages present in a Markdown document', () => {
    const source = [
      '# Example',
      '',
      '```ts highlight-lines',
      'const value = 1;',
      '```',
      '',
      '~~~jsonc',
      '{ // comment',
      '}',
      '~~~',
    ].join('\n');

    expect(monacoLanguagesForDocument('markdown', source)).toEqual([
      'markdown',
      'typescript',
      'jsonc',
    ]);
  });

  it('does not treat shorter nested markers or closing fences as languages', () => {
    const source = ['````python', '```not-a-new-fence', '````', '```', 'plain', '```'].join('\n');

    expect(monacoLanguagesForDocument('markdown', source)).toEqual(['markdown', 'python']);
  });

  it.each([
    ['inline code that starts a line', ['```npm install``` does it']],
    ['a tagged fence line inside an untagged fence', ['```', '```js', '```']],
    ['a tagged fence line inside a tagged fence', ['```markdown', '```ts', '```']],
  ])('finds the language of a fence after %s', (_name, before) => {
    const source = [...before, '', '```python', 'pass', '```'].join('\n');
    expect(monacoLanguagesForDocument('markdown', source)).toEqual(['markdown', 'python']);
  });

  it('reads a fence tagged with the name of an object member', () => {
    expect(monacoLanguagesForDocument('markdown', '```constructor\n```')).toEqual([
      'markdown',
      'constructor',
    ]);
  });

  it('does not scan ordinary code files for Markdown fences', () => {
    expect(monacoLanguagesForDocument('tsx', '```python\npass\n```')).toEqual(['typescript']);
  });

  it('uses a stable, deduplicated cache key for equivalent requests', () => {
    expect(monacoLanguageRequestKey(['python', 'md', 'python'])).toBe('syntax:markdown,python');
    expect(monacoLanguageRequestKey(['md', 'python'], { languageServices: true })).toBe(
      'services:markdown,python',
    );
  });
});

describe('Monaco language demand loading', () => {
  it('loads TypeScript syntax registration together with its language service', async () => {
    await loadMonacoLanguages('typescript', { languageServices: true });

    expect(monaco.languages.getLanguages()).toContainEqual(
      expect.objectContaining({
        id: 'typescript',
        extensions: expect.arrayContaining(['.ts']),
      }),
    );
  });
});
