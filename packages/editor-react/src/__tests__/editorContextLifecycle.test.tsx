/**
 * EditorContext lifecycle behavior.
 *
 * 1. Versioning auto-save arms on mount: the first tick captures the document
 *    as opened, the baseline a user reverts to. Identical repeats are dropped,
 *    so a document gets one baseline, not one per open.
 *    (Whether a read-only open should write a baseline AT ALL is a separate
 *    product question — snapshotting the pre-edit content on first edit
 *    would keep the baseline and write nothing on a pure read. Not decided
 *    here; these tests pin the shipped behavior.)
 *
 * 2. `replaceAll` pushed FRONTMATTER-INCLUSIVE markdown straight into
 *    Tiptap, unlike WysiwygEditor's own sync path which strips it. YAML
 *    rendered as an `<hr>` plus literal `title: …` paragraphs until a
 *    post-paint effect re-set the stripped content. Both pushes were
 *    redundant with the `editorSource` sync effects each surface runs.
 */
import { StrictMode } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import type { ContentContainer } from '@bendyline/squisq/storage';
import {
  EditorProvider,
  useEditorContext,
  type EditorContextValue,
  type ViewPreferences,
} from '../EditorContext';

function Probe() {
  const ctx = useEditorContext();
  return <span data-testid="active">{ctx.versioning ? 'yes' : 'no'}</span>;
}

/** Snapshot paths currently in the container. */
async function snapshots(container: ContentContainer): Promise<string[]> {
  const files = await container.listFiles();
  return files.map((f) => f.path).filter((p) => p.startsWith('.versions/'));
}

async function seedSnapshot(container: ContentContainer, content: string): Promise<void> {
  await container.writeFile(
    '.versions/index.20260101T000000Z.md',
    new TextEncoder().encode(content),
    'text/markdown',
  );
}

const DOC = '# Doc\n\nBody.\n';

describe('EditorContext — versioning auto-save arming', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function open(container: ContentContainer, initialMarkdown = DOC) {
    return render(
      <EditorProvider
        initialMarkdown={initialMarkdown}
        allowVersioning
        workspaceContainer={container}
        versioningAutoSaveIdleMs={5000}
      >
        <Probe />
      </EditorProvider>,
    );
  }

  async function idle(ms = 6000): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it('an open captures the as-opened document as a baseline snapshot', async () => {
    const container = new MemoryContentContainer();
    await container.writeDocument(DOC, 'index.md');

    open(container);
    await idle();

    // This is the point of arming on mount: without it there is nothing to
    // revert to but the post-edit states.
    expect(await snapshots(container)).toHaveLength(1);
  });

  it('an open whose source already matches the latest snapshot stamps nothing', async () => {
    const container = new MemoryContentContainer();
    await container.writeDocument(DOC, 'index.md');
    await seedSnapshot(container, DOC);

    open(container);
    await idle();

    // `saveVersion`'s unchanged-check is what keeps the mount arm cheap.
    expect(await snapshots(container)).toHaveLength(1);
  });

  // The host loaded CRLFs and the live source is LF, so only the first open misses the
  // seeded snapshot.
  it('a normalizing host stamps exactly one baseline across repeated opens', async () => {
    const container = new MemoryContentContainer();
    await container.writeDocument('# Doc\r\n\r\nBody.\r\n', 'index.md');
    await seedSnapshot(container, '# Doc\r\n\r\nBody.\r\n');

    for (let i = 0; i < 3; i++) {
      const { unmount } = open(container, DOC); // LF live source ≠ CRLF seed
      await idle();
      unmount();
    }

    // The seeded CRLF snapshot + exactly one LF baseline. NOT one per open.
    expect(await snapshots(container)).toHaveLength(2);
  });

  it('does not re-arm when the effect re-runs without a source change', async () => {
    // Only an actual edit (or the mount) starts the idle clock.
    const container = new MemoryContentContainer();
    await container.writeDocument(DOC, 'index.md');

    const { rerender } = open(container);
    await idle();

    const onSaveVersion = vi.fn();
    rerender(
      <EditorProvider
        initialMarkdown={DOC}
        allowVersioning
        workspaceContainer={container}
        versioningAutoSaveIdleMs={4000}
        onSaveVersion={onSaveVersion}
      >
        <Probe />
      </EditorProvider>,
    );
    await idle();

    expect(onSaveVersion).not.toHaveBeenCalled();
  });

  it('still saves an edit when the idle delay changes while it waits', async () => {
    const container = new MemoryContentContainer();
    await container.writeDocument(DOC, 'index.md');
    let live!: EditorContextValue;
    function Live() {
      live = useEditorContext();
      return null;
    }
    const editor = (idleMs: number) => (
      <EditorProvider
        initialMarkdown={DOC}
        allowVersioning
        workspaceContainer={container}
        versioningAutoSaveIdleMs={idleMs}
      >
        <Live />
      </EditorProvider>
    );
    const { rerender } = render(editor(5000));
    await idle();
    act(() => live.setMarkdownSource('# Doc\n\nEdited.\n'));
    await idle(3000);
    rerender(editor(4000));
    // The clock goes on: one second of the new delay is left.
    await idle(900);
    expect(await snapshots(container)).toHaveLength(1);
    await idle(200);
    expect(await snapshots(container)).toHaveLength(2);
  });

  it('captures the as-opened document under StrictMode', async () => {
    const container = new MemoryContentContainer();
    await container.writeDocument(DOC, 'index.md');
    render(
      <StrictMode>
        <EditorProvider initialMarkdown={DOC} allowVersioning workspaceContainer={container}>
          <Probe />
        </EditorProvider>
      </StrictMode>,
    );
    await idle();
    expect(await snapshots(container)).toHaveLength(1);
  });

  /**
   * The timer must arm for its actual purpose — this is what stops any
   * arming change from silently becoming "disable auto-save".
   */
  it('an edit arms the timer and stamps the edited content', async () => {
    const container = new MemoryContentContainer();
    await container.writeDocument(DOC, 'index.md');

    let setSource!: (s: string) => void;
    function Editor() {
      const ctx = useEditorContext();
      setSource = ctx.setMarkdownSource;
      return null;
    }
    render(
      <EditorProvider
        initialMarkdown={DOC}
        allowVersioning
        workspaceContainer={container}
        versioningAutoSaveIdleMs={5000}
      >
        <Editor />
      </EditorProvider>,
    );
    await idle();
    const baseline = await snapshots(container);
    expect(baseline).toHaveLength(1); // the as-opened baseline

    act(() => {
      setSource('# Doc\n\nBody edited by a human.\n');
    });
    await idle();

    const after = await snapshots(container);
    expect(after).toHaveLength(2); // baseline + the edit
    const saved = await container.readFile(after[after.length - 1]!);
    expect(new TextDecoder().decode(saved!)).toContain('edited by a human');
    // The baseline still holds the as-opened text, which is what makes
    // "revert to how I found it" possible.
    const first = await container.readFile(baseline[0]!);
    expect(new TextDecoder().decode(first!)).not.toContain('edited by a human');
  });

  it('the idle delay is still honored — no snapshot before it elapses', async () => {
    const container = new MemoryContentContainer();
    await container.writeDocument(DOC, 'index.md');

    let setSource!: (s: string) => void;
    function Editor() {
      setSource = useEditorContext().setMarkdownSource;
      return null;
    }
    render(
      <EditorProvider
        initialMarkdown={DOC}
        allowVersioning
        workspaceContainer={container}
        versioningAutoSaveIdleMs={5000}
      >
        <Editor />
      </EditorProvider>,
    );
    act(() => {
      setSource('# Doc\n\nTyping…\n');
    });
    await idle(2000);
    expect(await snapshots(container)).toEqual([]);
    await idle(4000);
    expect(await snapshots(container)).toHaveLength(1);
  });
});

describe('EditorContext — view state', () => {
  let live!: EditorContextValue;
  function Live() {
    live = useEditorContext();
    return null;
  }

  it('shows the source of a file renamed from Markdown to code while it is open', () => {
    const editor = (fileName: string) => (
      <EditorProvider initialMarkdown={DOC} initialView="wysiwyg" fileName={fileName}>
        <Live />
      </EditorProvider>
    );
    const { rerender } = render(editor('notes.md'));
    expect([live.activeView, live.editingView]).toEqual(['wysiwyg', 'wysiwyg']);
    rerender(editor('notes.json'));
    expect([live.activeView, live.editingView]).toEqual(['raw', 'raw']);
  });

  it('keeps the block-tag choice when new view preferences say nothing about it', () => {
    const editor = () => (
      <EditorProvider initialMarkdown={DOC} viewPreferences={{ outline: true }}>
        <Live />
      </EditorProvider>
    );
    const { rerender } = render(editor());
    act(() => live.setBlockTagVisibility('always'));
    rerender(editor());
    expect(live.blockTagVisibility).toBe('always');
  });

  it('reports both of two changes made at once', () => {
    const onChange = vi.fn<(preferences: ViewPreferences) => void>();
    render(
      <EditorProvider initialMarkdown={DOC} onViewPreferencesChange={onChange}>
        <Live />
      </EditorProvider>,
    );
    act(() => {
      live.setOutlineVisible(true);
      live.setStatusBarVisible(false);
    });
    expect(onChange).toHaveBeenLastCalledWith({
      outline: true,
      showStatusBar: false,
      inlinePreview: live.inlinePreviewVisible,
      blockTags: true,
      blockTagVisibility: live.blockTagVisibility,
      themeInheritance: live.themeInheritance,
      layoutMode: live.layoutMode,
    });
  });
});

describe('EditorContext — replaceAll', () => {
  const SRC = '---\ntitle: My Doc\nsquisq-theme: bold\n---\n\n# Heading\n\nBody text.\n';

  function harness() {
    const setContentCalls: unknown[] = [];
    const setValueCalls: string[] = [];
    let replaceAll!: (t: string) => void;
    let read!: () => string;

    function Wire() {
      const ctx = useEditorContext();
      replaceAll = ctx.replaceAll;
      read = () => ctx.markdownSource;
      return (
        <button
          data-testid="register"
          onClick={() => {
            ctx.setTiptapEditor({
              commands: { setContent: (html: unknown) => setContentCalls.push(html) },
            } as unknown as Parameters<typeof ctx.setTiptapEditor>[0]);
            ctx.setMonacoEditor({
              setValue: (v: string) => setValueCalls.push(v),
              getModel: () => null,
              getPosition: () => null,
            } as unknown as Parameters<typeof ctx.setMonacoEditor>[0]);
          }}
        >
          register
        </button>
      );
    }

    const utils = render(
      <EditorProvider initialMarkdown={'# Old\n'}>
        <Wire />
      </EditorProvider>,
    );
    act(() => {
      utils.getByTestId('register').click();
    });
    return {
      setContentCalls,
      setValueCalls,
      replaceAll: (t: string) => act(() => replaceAll(t)),
      // Indirect: `read` is re-bound on every render, so capturing it here
      // would freeze the first render's closure.
      read: () => read(),
    };
  }

  it('does not bypass the editors own editorSource sync (no direct pushes at all)', () => {
    const h = harness();
    h.replaceAll(SRC);
    // Both surfaces sync themselves from `editorSource`, applying the
    // transform their view needs (Tiptap strips frontmatter; block mode
    // scopes to the active block's slice). Pushing here skipped all of it.
    expect(h.setContentCalls).toEqual([]);
    expect(h.setValueCalls).toEqual([]);
  });

  it('still updates the source of truth, which is what the sync effects read', () => {
    const h = harness();
    h.replaceAll(SRC);
    expect(h.read()).toBe(SRC);
  });
});
