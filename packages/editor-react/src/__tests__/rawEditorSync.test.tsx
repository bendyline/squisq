/**
 * A text that reaches the Source view from outside it: a setting written to
 * the frontmatter, or a document the host loads.
 *
 * `@monaco-editor/react` loads the new `value` itself, as one undoable edit, in
 * an effect that runs before RawEditor's own. The double below does the same
 * over an editor with one line ending per model, as Monaco has.
 */

import { act, render } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface EditorProps {
  value: string;
  options: { readOnly?: boolean };
  onMount: (editor: unknown, monaco: unknown) => void;
  onChange: (value: string) => void;
}

const fake = vi.hoisted(() => {
  const state = { text: '', undo: [] as string[], folded: 0, type: (_text: string) => {} };
  const normalize = (text: string) => {
    const crlf = (text.match(/\r\n/g) ?? []).length;
    const lf = (text.match(/\n/g) ?? []).length - crlf;
    return text.replace(/\r?\n/g, crlf > lf ? '\r\n' : '\n');
  };
  const model = {};
  const known: Record<string, unknown> = {
    getModel: () => model,
    getValue: () => state.text,
    setValue: (text: string) => {
      state.text = normalize(text);
      state.undo = [];
    },
    edit: (text: string) => {
      const eol = state.text.includes('\r\n') ? '\r\n' : '\n';
      state.undo.push(state.text);
      state.text = text.replace(/\r?\n/g, eol);
    },
    updateOptions: (options: { folding?: boolean }) => {
      if (options.folding) state.folded += 1;
    },
    getDomNode: () => null,
  };
  // Whatever else RawEditor sets up on mount does nothing here.
  const inert = (): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => (key === Symbol.toPrimitive ? () => '' : inert()),
      apply: () => ({ dispose: () => undefined }),
    });
  const editor = new Proxy(known, {
    get: (target, key: string) => target[key] ?? inert(),
  }) as { setValue(text: string): void };
  return { state, editor, monaco: inert(), edit: known.edit as (text: string) => void, normalize };
});

vi.mock('@monaco-editor/react', () => ({
  default: function Editor({ value, options, onMount, onChange }: EditorProps) {
    const mounted = useRef(false);
    useEffect(() => {
      if (mounted.current) {
        if (options.readOnly) {
          fake.editor.setValue(value);
          onChange(fake.state.text);
        } else if (value !== fake.state.text) fake.edit(value);
        return;
      }
      mounted.current = true;
      fake.state.text = fake.normalize(value);
      onMount(fake.editor, fake.monaco);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- as in the library
    }, [value]);
    fake.state.type = (text) => {
      fake.edit(text);
      onChange(fake.state.text);
    };
    return null;
  },
  loader: { config: () => undefined },
}));

vi.mock('../useMonacoLoader', () => ({
  useMonacoLoader: () => ({ monaco: null, ready: true }),
  preloadMonaco: () => Promise.resolve(),
}));

import { EditorProvider, useEditorContext, type EditorContextValue } from '../EditorContext';
import { RawEditor } from '../RawEditor';

let ctx: EditorContextValue | null = null;
function Probe() {
  ctx = useEditorContext();
  return null;
}

function mount(source: string, readOnly = false) {
  render(
    <EditorProvider initialMarkdown={source}>
      <RawEditor readOnly={readOnly} />
      <Probe />
    </EditorProvider>,
  );
}

const SUMMARY = '### Recap {[summary]}\n\nIn short.\n';

beforeEach(() => {
  fake.state.undo = [];
  fake.state.folded = 0;
});

describe('RawEditor and a text from outside', () => {
  it('keeps the undo history when only the line endings differ from the editor', () => {
    mount('---\r\ntitle: A\r\n---\r\n\r\nBody\r\n');
    act(() => fake.state.type('---\r\ntitle: A\r\n---\r\n\r\nBody abc\r\n'));
    // A setting written with LF into a CRLF document.
    act(() => ctx!.setMarkdownSource('---\ntitle: A\nsquisq-theme: bold\n---\n\r\nBody abc\r\n'));
    expect(fake.state.text).toContain('squisq-theme: bold');
    expect(fake.state.undo).toHaveLength(2);
  });

  it('folds the summaries of another document, but not of the one being edited', () => {
    mount(`# One\n\n${SUMMARY}`);
    act(() => fake.state.type(`# One, edited\n\n${SUMMARY}`));
    act(() => ctx!.setMarkdownSource(`---\ntitle: A\n---\n# One, edited\n\n${SUMMARY}`));
    expect(fake.state.folded).toBe(0);

    act(() => ctx!.setMarkdownSource(`# Two\n\n${SUMMARY}`));
    expect(fake.state.folded).toBe(1);
  });

  it('leaves a text loaded into a read-only view as the host wrote it', () => {
    mount('One\n', true);
    const next = 'Two\r\n\r\nTwo\r\n\nTwo\n';
    act(() => ctx!.setMarkdownSource(next));
    expect(fake.state.text).not.toBe(next);
    expect(ctx!.markdownSource).toBe(next);
  });
});
