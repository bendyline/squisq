/** The Source view draws the icon in front of each `{[icon]}` marker. */

import { render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { expect, it, vi } from 'vitest';

interface Decoration {
  range: { startLineNumber: number; startColumn: number };
  options: { showIfCollapsed?: boolean; before?: { content: string; inlineClassName: string } };
}

const fake = vi.hoisted(() => {
  const state = { lines: [] as string[], shown: [] as Decoration[] };
  // Whatever else RawEditor sets up on mount does nothing here.
  const inert = (): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => (key === Symbol.toPrimitive ? () => '' : inert()),
      apply: () => ({ dispose: () => undefined }),
    });
  const model = {
    getLineCount: () => state.lines.length,
    getLineContent: (line: number) => state.lines[line - 1],
    getValue: () => state.lines.join('\n'),
    getVersionId: () => 1,
  };
  const known: Record<string, unknown> = {
    getModel: () => model,
    getValue: model.getValue,
    getDomNode: () => null,
    createDecorationsCollection: (decorations: Decoration[]) => {
      state.shown = decorations;
      return { set: (next: Decoration[]) => (state.shown = next), clear: () => undefined };
    },
  };
  const editor = new Proxy(known, { get: (target, key: string) => target[key] ?? inert() });
  class Range {
    constructor(
      readonly startLineNumber: number,
      readonly startColumn: number,
    ) {}
  }
  return { state, editor, monaco: inert(), namespace: { Range } };
});

vi.mock('@monaco-editor/react', () => ({
  default: function Editor({
    value,
    onMount,
  }: {
    value: string;
    onMount: (editor: unknown, monaco: unknown) => void;
  }) {
    useEffect(() => {
      // The library creates its editor after its loader has settled.
      const timer = setTimeout(() => {
        fake.state.lines = value.split('\n');
        onMount(fake.editor, fake.monaco);
      });
      return () => clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- mounts once, as in the library
    }, []);
    return null;
  },
  loader: { config: () => undefined },
}));

vi.mock('../useMonacoLoader', () => ({
  useMonacoLoader: () => ({ monaco: fake.namespace, ready: true }),
  preloadMonaco: () => Promise.resolve(),
}));

import { EditorProvider } from '../EditorContext';
import { RawEditor } from '../RawEditor';

it('draws an icon marker of the document it opens with, and no block tag', async () => {
  render(
    <EditorProvider initialMarkdown={'# Links\n\nSee {[github]} here, not a {[list]} tag\n'}>
      <RawEditor />
    </EditorProvider>,
  );

  await waitFor(() => expect(fake.state.shown).toHaveLength(1));
  const [{ range, options }] = fake.state.shown;
  expect([range.startLineNumber, range.startColumn]).toEqual([3, 5]);
  expect(options.before?.inlineClassName).toBe('fa-glyph-decoration-brands');
  // Monaco draws nothing for an empty range without this.
  expect(options.showIfCollapsed).toBe(true);
});
