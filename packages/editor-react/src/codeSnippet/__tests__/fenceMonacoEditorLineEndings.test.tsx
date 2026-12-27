import { render } from '@testing-library/react';
import type { OnMount } from '@monaco-editor/react';
import { describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({ onMount: undefined as OnMount | undefined }));

vi.mock('@monaco-editor/react', () => ({
  default: ({ onMount }: { onMount?: OnMount }) => {
    captured.onMount = onMount;
    return null;
  },
}));

vi.mock('../../useMonacoLoader', () => ({
  useMonacoLoader: () => ({ monaco: {}, ready: true }),
}));

import { FenceMonacoEditor } from '../FenceMonacoEditor';

const EOL = { LF: 0, CRLF: 1 };

/** A model on Monaco's default line ending for Windows. */
function windowsModel(...lines: string[]) {
  let eol = '\r\n';
  return {
    setEOL: (sequence: number) => {
      eol = sequence === EOL.LF ? '\n' : '\r\n';
    },
    /** What `setValue` does: a new text buffer, so the default again. */
    flush: () => {
      eol = '\r\n';
    },
    getValue: () => lines.join(eol),
  };
}

describe('FenceMonacoEditor line endings', () => {
  it('keeps every model it shows on LF, so its text is the fence text', () => {
    render(
      <FenceMonacoEditor
        modelPath="inmemory://test/a.ts"
        language="typescript"
        source="a"
        editable
        colorScheme="light"
        onChange={() => undefined}
        ariaLabel="code"
      />,
    );
    let model = windowsModel('a', 'b');
    let modelChanged = () => {};
    let contentChanged = (_e: { isFlush: boolean }) => {};
    const monacoEditor = {
      getModel: () => model,
      onDidChangeModel: (listener: typeof modelChanged) => (modelChanged = listener),
      onDidChangeModelContent: (listener: typeof contentChanged) => (contentChanged = listener),
    };
    captured.onMount?.(
      monacoEditor as unknown as Parameters<OnMount>[0],
      { editor: { EndOfLineSequence: EOL } } as unknown as Parameters<OnMount>[1],
    );
    expect(model.getValue()).toBe('a\nb');

    model.flush();
    contentChanged({ isFlush: true });
    expect(model.getValue()).toBe('a\nb');

    model = windowsModel('c', 'd');
    modelChanged();
    expect(model.getValue()).toBe('c\nd');
  });
});
