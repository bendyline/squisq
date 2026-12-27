import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { IRange } from 'monaco-editor';
import type { CustomTemplateDefinition } from '@bendyline/squisq/schemas';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomTemplateProvider, useDocCustomTemplates } from '../customTemplates';
import { saveLibraryTemplate } from '../customTemplates/library';
import { EditorProvider, useEditorContext, type EditorContextValue } from '../EditorContext';
import { EditorShell } from '../EditorShell';
import { applySourceEditsToText } from '../sourceEdits';
import { Toolbar } from '../Toolbar';
import { WysiwygEditor } from '../WysiwygEditor';
import { mountWriteView } from './mountWriteView';
import './resizeObserverStub';

const originalElementsFromPoint = document.elementsFromPoint;
const originalElementFromPoint = document.elementFromPoint;

beforeEach(() => {
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: () => [],
  });
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => null,
  });
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: originalElementsFromPoint,
  });
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: originalElementFromPoint,
  });
});

function renderEditor() {
  render(
    <EditorProvider
      initialMarkdown={'# Heading {[title]}\n\nBody text.\n'}
      initialView="wysiwyg"
      blockTagVisibility="always"
    >
      <WysiwygEditor />
    </EditorProvider>,
  );
}

async function chooseQuote() {
  const search = await screen.findByRole('searchbox', { name: 'Search block types' });
  await waitFor(() => expect(document.activeElement).toBe(search));

  fireEvent.click(screen.getByRole('button', { name: /^Quote\b/ }));

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

describe('WysiwygEditor inline block-type picker focus', () => {
  it('restores document focus after choosing a block type with the pointer', async () => {
    renderEditor();

    const editor = await screen.findByTestId('wysiwyg-editor');
    const badge = await screen.findByTitle('Change block type');
    // The badge opens on click; its mousedown only preserves the selection.
    // A pointer click reports a non-zero click count.
    fireEvent.mouseDown(badge);
    fireEvent.click(badge, { detail: 1 });

    await chooseQuote();
    await waitFor(() => expect(document.activeElement).toBe(editor));
  });

  it('returns focus to the badge after choosing a block type from the keyboard', async () => {
    renderEditor();

    const badge = await screen.findByTitle('Change block type');
    // Enter or Space on a native button fires a click with detail 0.
    fireEvent.click(badge, { detail: 0 });

    await chooseQuote();
    // Choosing a block type re-renders the heading, so look the badge up again.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTitle('Change block type')),
    );
  });
});

it('offers no block type to choose in a read-only document', async () => {
  render(
    <EditorProvider
      initialMarkdown={'# Heading {[title]}\n\nBody text.\n'}
      initialView="wysiwyg"
      blockTagVisibility="always"
      readOnly
    >
      <WysiwygEditor readOnly />
    </EditorProvider>,
  );
  fireEvent.click(await screen.findByTitle('Change block type'), { detail: 1 });
  expect(screen.queryByRole('dialog')).toBeNull();
});

describe('choosing a layout that is only in the browser library', () => {
  const hero = (name: string): CustomTemplateDefinition => ({
    name,
    label: 'My Hero',
    viewport: { width: 1920, height: 1080 },
    layers: [
      {
        id: 'a',
        type: 'text',
        position: { x: '0%', y: '0%', width: '50%' },
        content: { text: '{title}', style: { fontSize: 40, color: '#fff' } },
      },
    ],
  });

  async function choose(markdown: string, layoutMode: 'document' | 'block') {
    let context: EditorContextValue | undefined;
    function Probe() {
      context = useEditorContext();
      return null;
    }
    render(
      <EditorProvider
        initialMarkdown={markdown}
        initialView="wysiwyg"
        layoutMode={layoutMode}
        blockTagVisibility="always"
      >
        <WysiwygEditor />
        <Probe />
      </EditorProvider>,
    );
    fireEvent.click(await screen.findByTitle('Change block type'), { detail: 1 });
    fireEvent.click(await screen.findByRole('button', { name: /^My Hero\b/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    return context!;
  }

  const templatesOf = (markdown: string) => markdownToDoc(parseMarkdown(markdown)).customTemplates;

  it.each(['document', 'block'] as const)(
    'copies its definition into the document in %s layout',
    async (layoutMode) => {
      saveLibraryTemplate(hero('my-hero'));
      const context = await choose(
        '---\nauthor: Ada\n---\n\n# Heading {[title]}\n\nBody text.\n\n## Next\n\nMore.\n',
        layoutMode,
      );

      expect(context.markdownSource).toMatch(
        /^---\nauthor: Ada\nsquisq-custom-templates: \{"my-hero":.*\}\n---\n\n# Heading \{\[my-hero\]\}\n\nBody text\.\n\n## Next\n\nMore\.\n$/,
      );
      expect(templatesOf(context.markdownSource)).toEqual([hero('my-hero')]);
    },
  );

  /** The toolbar's own picker, with the library its gallery lists. */
  function LibraryToolbar() {
    return (
      <CustomTemplateProvider {...useDocCustomTemplates()}>
        <Toolbar />
      </CustomTemplateProvider>
    );
  }

  async function chooseInToolbar() {
    fireEvent.click(await screen.findByRole('button', { name: /^Block:/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^My Hero\b/ }));
  }

  it.each(['document', 'block'] as const)(
    'copies its definition when the toolbar’s picker chooses it in %s layout',
    async (layoutMode) => {
      saveLibraryTemplate(hero('my-hero'));
      const live = await mountWriteView('# Heading {[title]}\n\nBody text.\n\n## Next\n\nMore.\n', {
        layoutMode,
        children: <LibraryToolbar />,
      });
      act(() => void live.editor.commands.setTextSelection(2));
      await chooseInToolbar();
      await waitFor(() => expect(live.ctx.markdownSource).toContain('# Heading {[my-hero]}'));
      expect(live.ctx.markdownSource).toContain('\n\nBody text.\n\n## Next\n\nMore.\n');
      expect(templatesOf(live.ctx.markdownSource)).toEqual([hero('my-hero')]);
    },
  );

  it('offers the library in the shell’s toolbar, and copies what is picked there', async () => {
    saveLibraryTemplate(hero('my-hero'));
    const onChange = vi.fn<(source: string) => void>();
    render(
      <EditorShell initialMarkdown={'# Heading {[title]}\n\nBody text.\n'} onChange={onChange} />,
    );
    await chooseInToolbar();
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const source = onChange.mock.lastCall![0];
    expect(source).toContain('# Heading {[my-hero]}');
    expect(templatesOf(source)).toEqual([hero('my-hero')]);
  });

  it('copies its definition in the edit that tags the heading in the Source view', async () => {
    saveLibraryTemplate(hero('my-hero'));
    const source = '---\nauthor: Ada\n---\n\n# Heading {[title]}\n\nBody text.\n';
    const positionAt = (offset: number) => {
      const lines = source.slice(0, offset).split('\n');
      return { lineNumber: lines.length, column: lines[lines.length - 1]!.length + 1 };
    };
    const offsetAt = (line: number, column: number) =>
      source
        .split('\n')
        .slice(0, line - 1)
        .join('\n').length +
      (line > 1 ? 1 : 0) +
      column -
      1;
    const results: string[] = [];
    const disposable = { dispose: () => {} };
    const monaco = {
      getModel: () => ({
        getValue: () => source,
        getLineContent: (line: number) => source.split('\n')[line - 1],
        getPositionAt: positionAt,
      }),
      getPosition: () => ({ lineNumber: 5, column: 3 }),
      onDidChangeCursorPosition: () => disposable,
      onDidChangeModelContent: () => disposable,
      executeEdits: (_name: string, edits: { range: IRange; text: string }[]) => {
        results.push(
          applySourceEditsToText(
            source,
            edits.map(({ range, text }) => ({
              start: offsetAt(range.startLineNumber, range.startColumn),
              end: offsetAt(range.endLineNumber, range.endColumn),
              text,
            })),
          ),
        );
      },
      focus: () => {},
    } as unknown as NonNullable<EditorContextValue['monacoEditor']>;
    function MountMonaco() {
      const { setMonacoEditor } = useEditorContext();
      useEffect(() => setMonacoEditor(monaco), [setMonacoEditor]);
      return null;
    }
    render(
      <EditorProvider initialMarkdown={source} initialView="raw" allowRecording={false}>
        <LibraryToolbar />
        <MountMonaco />
      </EditorProvider>,
    );
    await chooseInToolbar();

    // One edit, so one undo step.
    expect(results).toHaveLength(1);
    expect(results[0]).toContain('\n\n# Heading {[my-hero]}\n\nBody text.\n');
    expect(results[0]).toContain('---\nauthor: Ada\nsquisq-custom-templates: {"my-hero":');
    expect(templatesOf(results[0]!)).toEqual([hero('my-hero')]);
  });

  it('takes one undo to go back', async () => {
    const markdown = '# Heading {[title]}\n\nBody text.\n';
    saveLibraryTemplate(hero('my-hero'));
    const context = await choose(markdown, 'document');
    expect(templatesOf(context.markdownSource)).toEqual([hero('my-hero')]);

    act(() => void context.tiptapEditor!.commands.undo());
    await waitFor(() => expect(screen.getByTitle('Change block type')).toBeTruthy());
    expect(context.tiptapEditor!.state.doc.attrs.sourceFrontmatter).toBe('');
  });

  it('copies nothing when the block type chosen is a built-in of the same name', async () => {
    saveLibraryTemplate(hero('quote'));
    render(
      <EditorProvider
        initialMarkdown={'# Heading {[title]}\n\nBody text.\n'}
        initialView="wysiwyg"
        blockTagVisibility="always"
      >
        <WysiwygEditor />
        <SourceProbe />
      </EditorProvider>,
    );
    fireEvent.click(await screen.findByTitle('Change block type'), { detail: 1 });
    await chooseQuote();
    expect(screen.getByTestId('source').textContent).toBe('# Heading {[quote]}\n\nBody text.\n');
  });
});

describe.each([
  ['text', 'Intro.\n'],
  ['a quoted heading', '# Start\n\n> ## Quoted\n'],
])('the block type gallery of a heading after %s', (_name, before) => {
  const markdown = `${before}\n# Beta {[list]}\n\n- One\n- Two\n\n# Last\n`;

  it('is about that heading when its badge opens it', async () => {
    render(
      <EditorProvider initialMarkdown={markdown} initialView="wysiwyg" blockTagVisibility="always">
        <WysiwygEditor />
      </EditorProvider>,
    );
    fireEvent.click(await screen.findByTitle('Change block type'), { detail: 1 });
    expect(await screen.findByRole('dialog', { name: 'Block Type for Beta' })).toBeTruthy();
  });

  it('is about that heading when the toolbar opens it', async () => {
    const live = await mountWriteView(markdown, { children: <Toolbar /> });
    let beta = 0;
    live.editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Beta') beta = pos;
    });
    act(() => void live.editor.commands.setTextSelection(beta));
    fireEvent.click(await screen.findByRole('button', { name: /^Block:/ }));
    expect(await screen.findByRole('dialog', { name: 'Block Type for Beta' })).toBeTruthy();
  });
});

function SourceProbe() {
  return <pre data-testid="source">{useEditorContext().markdownSource}</pre>;
}
