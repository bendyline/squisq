import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { describe, expect, it, vi } from 'vitest';

const monacoPaths = vi.hoisted(() => [] as string[]);
const monacoThemes = vi.hoisted(() => [] as string[]);

vi.mock('@monaco-editor/react', () => ({
  default: ({ path, theme }: { path?: string; theme?: string }) => {
    if (path) monacoPaths.push(path);
    if (theme) monacoThemes.push(theme);
    return <div data-testid="monaco-editor" />;
  },
}));

vi.mock('../../useMonacoLoader', () => ({
  useMonacoLoader: () => ({ monaco: {}, ready: true }),
}));

vi.mock('../codeSnippetData', () => ({
  useCodeSnippetData: () => ({
    fenceLanguage: 'sh',
    label: 'Sh',
    monacoLanguage: 'shell',
    source: 'echo hello',
  }),
}));

import { CodeSnippetWidget } from '../CodeSnippetWidget';

function editorStub(): Editor {
  return {
    isEditable: true,
    on: vi.fn(),
    off: vi.fn(),
  } as unknown as Editor;
}

function flushAnimationFrame(): Promise<void> {
  return act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

/**
 * Monaco's theme is page-global — a widget must not mount `<MonacoEditor>`
 * (and thereby re-apply its own theme to every editor on the page) when its
 * host sits in a detached tree, which happens when ProseMirror rebuilds
 * decorations while the WYSIWYG view is being torn down. Regression coverage
 * for the dark-mode Source view flipping light after a Write → Source switch.
 */
describe('CodeSnippetWidget detached host', () => {
  it('resolves the scheme from a connected [data-theme] ancestor', () => {
    monacoThemes.length = 0;
    const shell = document.createElement('div');
    shell.dataset.theme = 'dark';
    const host = document.createElement('div');
    shell.appendChild(host);
    document.body.appendChild(shell);

    const view = render(<CodeSnippetWidget editor={editorStub()} blockId="b1" host={host} />);
    expect(view.queryByTestId('monaco-editor')).not.toBeNull();
    expect(monacoThemes[monacoThemes.length - 1]).toBe('vs-dark');

    view.unmount();
    shell.remove();
  });

  it('never mounts Monaco for a host that stays detached', async () => {
    monacoThemes.length = 0;
    const shell = document.createElement('div');
    shell.dataset.theme = 'dark';
    const host = document.createElement('div');
    shell.appendChild(host);
    // shell is never appended to the document — the teardown-zombie shape.

    const view = render(<CodeSnippetWidget editor={editorStub()} blockId="b1" host={host} />);
    expect(view.queryByTestId('monaco-editor')).toBeNull();

    await flushAnimationFrame();
    expect(view.queryByTestId('monaco-editor')).toBeNull();
    expect(monacoThemes).toHaveLength(0);

    view.unmount();
  });

  it('recovers when the host attaches a frame after the first render', async () => {
    monacoThemes.length = 0;
    const shell = document.createElement('div');
    shell.dataset.theme = 'dark';
    const host = document.createElement('div');
    shell.appendChild(host);

    const view = render(<CodeSnippetWidget editor={editorStub()} blockId="b1" host={host} />);
    expect(view.queryByTestId('monaco-editor')).toBeNull();

    document.body.appendChild(shell);
    await flushAnimationFrame();
    expect(view.queryByTestId('monaco-editor')).not.toBeNull();
    expect(monacoThemes[monacoThemes.length - 1]).toBe('vs-dark');

    view.unmount();
    shell.remove();
  });

  it('keeps the historical light default for host-less mounts', () => {
    monacoThemes.length = 0;
    const view = render(<CodeSnippetWidget editor={editorStub()} blockId="b1" />);
    expect(view.queryByTestId('monaco-editor')).not.toBeNull();
    expect(monacoThemes[monacoThemes.length - 1]).toBe('vs');
    view.unmount();
  });
});

describe('CodeSnippetWidget Monaco model identity', () => {
  it('does not reuse a model path when the same block id remounts', () => {
    monacoPaths.length = 0;
    const editor = editorStub();
    const first = render(<CodeSnippetWidget editor={editor} blockId="code-snippet-1" />);
    const firstPath = monacoPaths[monacoPaths.length - 1];

    first.rerender(<CodeSnippetWidget editor={editor} blockId="code-snippet-1" />);
    expect(monacoPaths[monacoPaths.length - 1]).toBe(firstPath);
    first.unmount();

    const second = render(<CodeSnippetWidget editor={editor} blockId="code-snippet-1" />);
    const secondPath = monacoPaths[monacoPaths.length - 1];
    second.unmount();

    expect(firstPath).toMatch(/\/code-snippet-1\.sh$/u);
    expect(secondPath).toMatch(/\/code-snippet-1\.sh$/u);
    expect(secondPath).not.toBe(firstPath);
  });
});

function copyButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('.squisq-code-snippet-copy');
  if (!button) throw new Error('copy button missing');
  return button;
}

/**
 * The snippet header's Copy button. A host that owns clipboard permissions
 * (Electron, a native shell) supplies `onCopyCode`; everyone else falls
 * through to `navigator.clipboard`. Either way the button reports what
 * happened rather than failing silently.
 */
describe('CodeSnippetWidget copy button', () => {
  it('prefers the host clipboard adapter and reports success', async () => {
    const onCopy = vi.fn(async () => undefined);
    const view = render(
      <CodeSnippetWidget editor={editorStub()} blockId="b1" onCopyCode={() => onCopy} />,
    );

    await act(async () => {
      fireEvent.click(copyButton(view.container));
    });

    await waitFor(() => expect(onCopy).toHaveBeenCalledWith('echo hello', { language: 'sh' }));
    await waitFor(() => expect(copyButton(view.container).dataset.copyState).toBe('copied'));
    view.unmount();
  });

  it('falls back to navigator.clipboard when no adapter is supplied', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const view = render(<CodeSnippetWidget editor={editorStub()} blockId="b1" />);
    await act(async () => {
      fireEvent.click(copyButton(view.container));
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('echo hello'));
    view.unmount();
  });

  it('surfaces a failed copy instead of claiming success', async () => {
    const onCopy = vi.fn(async () => {
      throw new Error('denied');
    });
    const view = render(
      <CodeSnippetWidget editor={editorStub()} blockId="b1" onCopyCode={() => onCopy} />,
    );

    await act(async () => {
      fireEvent.click(copyButton(view.container));
    });

    await waitFor(() => expect(copyButton(view.container).dataset.copyState).toBe('failed'));
    view.unmount();
  });

  it('reads the adapter at click time so a host can swap it live', async () => {
    const first = vi.fn(async () => undefined);
    const second = vi.fn(async () => undefined);
    let current = first;
    const view = render(
      <CodeSnippetWidget editor={editorStub()} blockId="b1" onCopyCode={() => current} />,
    );

    current = second;
    await act(async () => {
      fireEvent.click(copyButton(view.container));
    });

    await waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    expect(first).not.toHaveBeenCalled();
    view.unmount();
  });
});
