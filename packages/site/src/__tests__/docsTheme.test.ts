import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const script = fs.readFileSync(path.join(repoDir, 'docs/_theme/docs.js'), 'utf8');

const entry = (title: string, text: string) => ({
  t: title,
  u: `${title}.html`,
  s: 'Guide',
  h: [],
  k: '',
  x: text,
});

const respond = (entries: unknown[]) => new Response(JSON.stringify(entries));

/** The search box of a docs page, with docs.js running on it. */
function searchBox(fetchIndex: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(fetchIndex));
  document.body.innerHTML =
    '<div class="sq-search"><input /><div class="sq-search-results" hidden></div></div>';
  runInThisContext(script);
  const input = document.querySelector('input')!;
  const results = document.querySelector('.sq-search-results')!;
  return {
    input,
    results,
    type: (value: string) => fireEvent.input(input, { target: { value } }),
  };
}

describe('docs search', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('highlights every word of a query and keeps the text as written', async () => {
    const { results, type } = searchBox(async () =>
      respond([entry('Templates', 'Adding a block & a <mark>')]),
    );
    type('add a mark');

    await waitFor(() => expect(results.querySelector('p')).not.toBeNull());
    const snippet = results.querySelector('p')!;
    expect(snippet.textContent).toBe('Adding a block & a <mark>…');
    expect([...snippet.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual([
      'Add',
      'a',
      'a',
      'mark',
    ]);
  });

  it('says when the index could not be loaded, and tries again on the next word', async () => {
    const answers = [new Response('Not found', { status: 404 }), respond([entry('Quote', 'Hi')])];
    const { results, type } = searchBox(async () => answers.shift()!);
    type('quo');
    await waitFor(() => expect(results.textContent).toMatch(/could not be loaded/));

    type('quote');
    await waitFor(() => expect(results.querySelector('strong')?.textContent).toBe('Quote'));
  });

  it('starts from the last result when the first key is ArrowUp', async () => {
    const { input, results, type } = searchBox(async () =>
      respond([entry('Note 1', ''), entry('Note 2', ''), entry('Note 3', '')]),
    );
    type('note');
    await waitFor(() => expect(results.querySelectorAll('a')).toHaveLength(3));
    // jsdom has no layout, so it has no scrollIntoView.
    for (const option of results.querySelectorAll('a')) option.scrollIntoView = () => undefined;

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(results.querySelector('[aria-selected="true"] strong')?.textContent).toBe('Note 3');
  });
});
