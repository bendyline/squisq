/**
 * `reviewProviders` end to end: a provider handed to the shell is scheduled,
 * its findings reach the panel, and a host that passes none gets no review at
 * all — nothing scheduled, no provider constructed.
 */
import { useState, type ReactElement } from 'react';
import type { editor as MonacoEditorNs, IRange } from 'monaco-editor';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import type { ReviewEvent, ReviewFinding, ReviewRequest } from '@bendyline/squisq/review';
import { EditorProvider, useEditorContext, type EditorContextValue } from '../../EditorContext';
import { mountWriteView } from '../../__tests__/mountWriteView';
import { ReviewRoot } from '../ReviewContext.js';
import { ReviewPanel } from '../ReviewPanel.js';
import type { ReviewCapability, ReviewProvider } from '../types.js';

const DOC = '# Title\n\nThe quick brown fox.\n';

function provider(overrides: Partial<ReviewProvider> = {}): ReviewProvider {
  return {
    id: 'assist',
    label: 'Writing review',
    hue: 'assist',
    debounceMs: 10,
    async *review(request: ReviewRequest): AsyncIterable<ReviewEvent> {
      yield {
        type: 'findings',
        findings: request.blocks.map((block) => ({
          id: `b${block.key}`,
          source: 'assist',
          start: block.offset,
          end: block.offset + 3,
          blockKey: block.key,
          severity: 'suggestion' as const,
          category: 'clarity',
          message: `Consider rewriting ${block.heading ?? 'this'}.`,
          originalText: block.text.slice(0, 3),
          suggestions: [],
        })),
      };
      yield { type: 'done' };
    },
    ...overrides,
  };
}

function mount(providers: readonly ReviewProvider[] | undefined) {
  return render(
    <EditorProvider initialMarkdown={DOC}>
      <ReviewRoot providers={providers}>
        <ReviewPanel />
      </ReviewRoot>
    </EditorProvider>,
  );
}

describe('reviewProviders on the shell', () => {
  it('renders nothing at all when the host passes no providers', async () => {
    mount(undefined);
    await act(async () => {});
    expect(screen.queryByLabelText('Review findings')).toBeNull();
  });

  it('schedules a supplied provider and shows its findings', async () => {
    vi.useFakeTimers();
    mount([provider()]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(screen.getByLabelText('Review findings')).toBeTruthy();
    expect(screen.getByText('Writing review')).toBeTruthy();
    expect(screen.getByText('Consider rewriting Title.')).toBeTruthy();
    vi.useRealTimers();
  });

  it('gives the provider the document as blocks, with its heading', async () => {
    vi.useFakeTimers();
    const seen: ReviewRequest[] = [];
    mount([
      provider({
        async *review(request) {
          seen.push(request);
          yield { type: 'done' };
        },
      }),
    ]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(seen[0]?.blocks[0]).toMatchObject({ heading: 'Title', startLine: 1 });
    expect(seen[0]?.blocks[0]?.text).toContain('quick brown fox');
    vi.useRealTimers();
  });

  it('surfaces a failing provider instead of an empty panel', async () => {
    vi.useFakeTimers();
    mount([
      provider({
        // eslint-disable-next-line require-yield
        async *review() {
          throw new Error('model unreachable');
        },
      }),
    ]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(screen.getByText('model unreachable')).toBeTruthy();
    vi.useRealTimers();
  });

  it('dismisses a finding without re-running the provider', async () => {
    vi.useFakeTimers();
    const review = vi.fn(provider().review);
    mount([
      provider({
        review: review as unknown as ReviewProvider['review'],
        dismissFinding: async () => undefined,
      }),
    ]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    const passes = review.mock.calls.length;

    await act(async () => {
      screen.getByLabelText(/^Dismiss:/).click();
    });

    expect(screen.queryByText(/Consider rewriting/)).toBeNull();
    expect(review.mock.calls.length).toBe(passes);
    vi.useRealTimers();
  });
});

/** Findings on fixed text, so a test can say where each one is. */
function findingOn(source: string, text: string, extra: Partial<ReviewFinding> = {}) {
  const start = source.indexOf(text);
  return {
    id: text,
    source: 'assist',
    start,
    end: start + text.length,
    severity: 'suggestion',
    category: 'clarity',
    message: `About ${text}.`,
    originalText: text,
    suggestions: [],
    ...extra,
  } satisfies ReviewFinding;
}

function reporting(
  findings: (request: ReviewRequest) => ReviewFinding[],
  overrides: Partial<ReviewProvider> = {},
): ReviewProvider {
  return provider({
    async *review(request) {
      yield { type: 'findings', findings: findings(request) };
    },
    ...overrides,
  });
}

describe('the providers a host passes', () => {
  /** A host that keeps the text in state, and so renders again on every edit. */
  let host: { edit: (text: string) => void; rename: (fileName: string) => void };

  function Host({ reviewers }: { reviewers: () => readonly ReviewCapability[] }): ReactElement {
    const [, setText] = useState('');
    const [fileName, setFileName] = useState('a.md');
    return (
      <EditorProvider initialMarkdown={DOC} fileName={fileName}>
        <ReviewRoot providers={reviewers()}>
          <ReviewPanel />
        </ReviewRoot>
        <Edit
          onReady={(setSource) => {
            host = {
              edit: (text) => {
                setSource(text);
                setText(text);
              },
              rename: setFileName,
            };
          }}
        />
      </EditorProvider>
    );
  }

  function Edit({ onReady }: { onReady: (setSource: (text: string) => void) => void }): null {
    onReady(useEditorContext().setMarkdownSource);
    return null;
  }

  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it('may be a new array, adapter or factory on every render, and survive a rename', async () => {
    vi.useFakeTimers();
    const passes = { inline: 0, made: 0 };
    let made = 0;
    let disposed = 0;
    const counting = (id: 'inline' | 'made') => (request: ReviewRequest) => {
      passes[id] += 1;
      return [findingOn(request.source, 'fox', { source: id })];
    };
    const view = render(
      <Host
        reviewers={() => [
          reporting(counting('inline'), { id: 'inline', dispose: () => void (disposed += 1) }),
          () => {
            made += 1;
            return reporting(counting('made'), { id: 'made', dispose: () => void (disposed += 1) });
          },
        ]}
      />,
    );
    const shown = () => screen.queryAllByText('About fox.').length;
    await wait(50);
    expect(shown()).toBe(2);

    act(() => host.edit(`${DOC}\nMore.\n`));
    expect(shown()).toBe(2);
    await wait(50);
    expect(passes).toEqual({ inline: 2, made: 2 });

    act(() => host.rename('b.md'));
    await wait(50);
    expect(passes).toEqual({ inline: 3, made: 3 });
    expect(shown()).toBe(2);
    expect([made, disposed]).toEqual([1, 0]);

    // The factory's provider goes with the shell; the host's own does not.
    view.unmount();
    expect(disposed).toBe(1);
    vi.useRealTimers();
  });

  it('are listed most serious first, with Dismiss only where it can last', async () => {
    vi.useFakeTimers();
    const rows = (id: string) => (request: ReviewRequest) =>
      [
        findingOn(request.source, 'quick', { source: id }),
        findingOn(request.source, 'fox', { source: id, severity: 'error' }),
        findingOn(request.source, 'brown', { source: id, severity: 'error' }),
      ] satisfies ReviewFinding[];
    mount([
      reporting(rows('assist')),
      reporting(rows('other'), { id: 'other', dismissFinding: async () => undefined }),
    ]);
    await wait(50);
    const lists = [...document.querySelectorAll('.squisq-review-panel-list')];
    const excerpts = lists.map((list) =>
      [...list.querySelectorAll('.squisq-review-panel-excerpt')].map((row) => row.textContent),
    );
    expect(excerpts).toEqual([
      ['brown', 'fox', 'quick'],
      ['brown', 'fox', 'quick'],
    ]);
    expect(lists.map((list) => list.querySelectorAll('[title="Dismiss"]').length)).toEqual([0, 3]);
    vi.useRealTimers();
  });
});

describe('going to a finding', () => {
  const TEXT = 'Teh one.\n\nThe other teh, teh end.\n';
  let context: EditorContextValue;
  const Probe = (): null => {
    context = useEditorContext();
    return null;
  };
  const review = (texts: string[]) => (
    <ReviewRoot
      providers={[
        reporting((request) => texts.map((text) => findingOn(request.source, text)), {
          debounceMs: 0,
          dismissFinding: async () => undefined,
        }),
      ]}
    >
      <ReviewPanel />
      <Probe />
    </ReviewRoot>
  );
  const click = (text: string) =>
    act(async () => (await screen.findByText(`About ${text}.`)).click());

  it('selects its mark in the Write view', async () => {
    const live = await mountWriteView(TEXT, { children: review(['other']) });
    live.editor.setOptions({ editorProps: { handleScrollToSelection: () => true } });
    await vi.waitFor(() =>
      expect(live.editor.view.dom.querySelector('[data-review-id]')).not.toBeNull(),
    );
    // Typed since the pass: the mark has moved with its word.
    act(() => void live.editor.commands.insertContentAt(1, 'So: '));
    await click('other');
    const { from, to } = live.editor.state.selection;
    expect(live.editor.state.doc.textBetween(from, to)).toBe('other');
    expect(context.activeView).toBe('wysiwyg');
  });

  it('opens Source for one the Write view cannot place', async () => {
    await mountWriteView(TEXT, { children: review(['teh']) });
    await click('teh');
    expect(context.activeView).toBe('raw');
  });

  it('puts the caret on it in Source, in a second Monaco instance too', async () => {
    /** Monaco as far as review uses it; `shift` moves every mark, as typing above it would. */
    const fakeMonaco = () => {
      let ranges: IRange[] = [];
      let shift = 0;
      const setPosition = vi.fn();
      const positionAt = (offset: number) => {
        const lines = TEXT.slice(0, offset).split('\n');
        return { lineNumber: lines.length, column: lines[lines.length - 1].length + 1 };
      };
      const editor = {
        getModel: () => ({
          getValue: () => TEXT,
          getValueLength: () => TEXT.length,
          getPositionAt: positionAt,
        }),
        createDecorationsCollection: () => ({
          set: (next: MonacoEditorNs.IModelDeltaDecoration[]) => {
            ranges = next.map(({ range }) => range);
            shift = 0;
          },
          getRange: (index: number) => {
            const range = ranges[index];
            if (!range) return null;
            const startLineNumber = range.startLineNumber + shift;
            return {
              ...range,
              startLineNumber,
              getStartPosition: () => ({ lineNumber: startLineNumber, column: range.startColumn }),
            };
          },
        }),
        onDidChangeCursorSelection: () => ({ dispose: () => undefined }),
        revealPositionInCenter: vi.fn(),
        focus: vi.fn(),
        setPosition,
      };
      return {
        editor: editor as unknown as MonacoEditorNs.IStandaloneCodeEditor,
        setPosition,
        marks: () => ranges.length,
        moveMarks: (lines: number) => {
          shift = lines;
        },
      };
    };
    render(
      <EditorProvider initialMarkdown={TEXT} initialView="raw">
        {review(['other', 'end'])}
      </EditorProvider>,
    );
    const first = fakeMonaco();
    act(() => context.setMonacoEditor(first.editor));
    await vi.waitFor(() => expect(first.marks()).toBe(2));
    // Drawing the marks again leaves those that are up where typing moved them.
    first.moveMarks(2);
    act(() => screen.getByLabelText('Dismiss: About end.').click());
    expect(first.marks()).toBe(1);
    await click('other');
    expect(first.setPosition).toHaveBeenLastCalledWith({ lineNumber: 5, column: 5 });

    // Source mounts a new Monaco each time its tab opens.
    act(() => {
      context.setMonacoEditor(null);
      context.setActiveView('wysiwyg');
    });
    const second = fakeMonaco();
    act(() => {
      context.setActiveView('raw');
      context.setMonacoEditor(second.editor);
    });
    expect(second.marks()).toBe(1);
    await click('other');
    expect(second.setPosition).toHaveBeenLastCalledWith({ lineNumber: 3, column: 5 });
  });

  it('goes to the block that holds it now, in Blocks layout', async () => {
    const live = await mountWriteView('# One\n\na\n\n# Two\n\nother\n', {
      layoutMode: 'block',
      children: review(['other']),
    });
    await screen.findByText('About other.');
    act(() => context.setMarkdownSource(`# New\n\nn\n\n${context.markdownSource}`));
    await act(async () => screen.getByText('About other.').click());
    await vi.waitFor(() => expect(live.editor.getText()).toContain('other'));
    expect(context.activeView).toBe('wysiwyg');
  });
});
