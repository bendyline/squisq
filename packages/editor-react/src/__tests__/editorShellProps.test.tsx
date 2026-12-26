/**
 * Prop-contract tests for `<EditorShell>`: chrome and Monaco themes, link delegation,
 * host modes, toolbar position, the Files badge, the Insert menu and link safety.
 *
 * The heavy editing surfaces are stubbed so the shell mounts under jsdom
 * without dragging in monaco-editor or Tiptap. The RawEditor stub records
 * the props it receives so we can assert `monacoTheme` reaches it.
 */
import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { RawEditorProps } from '../RawEditor';
import type { WysiwygEditorProps } from '../WysiwygEditor';
import type { MediaEntry, MediaProvider } from '@bendyline/squisq/schemas';
import {
  MemoryContentContainer,
  createMediaProviderFromContainer,
} from '@bendyline/squisq/storage';
import { useMediaProvider } from '@bendyline/squisq-react';

// Records the props the shell passes to RawEditor on each render.
const rawEditorProps: RawEditorProps[] = [];
const wysiwygEditorProps: WysiwygEditorProps[] = [];

vi.mock('../RawEditor', () => ({
  RawEditor: (props: RawEditorProps) => {
    rawEditorProps.push(props);
    return <div data-testid="raw-editor-stub" />;
  },
}));
vi.mock('../WysiwygEditor', () => ({
  WysiwygEditor: (props: WysiwygEditorProps) => {
    wysiwygEditorProps.push(props);
    return <div data-testid="wysiwyg-editor-stub" />;
  },
}));
vi.mock('../PreviewPanel', () => ({
  PreviewPanel: () => <div data-testid="preview-stub" />,
}));
vi.mock('@bendyline/squisq-formats/docx', () => ({
  docxToMarkdownDoc: async () => ({
    type: 'document',
    children: [
      {
        type: 'paragraph',
        children: [{ type: 'image', url: 'data:image/png;base64,iVBORw0KGgo=', alt: 'A chart' }],
      },
    ],
  }),
}));

const disposedMediaEditManagers = vi.hoisted((): unknown[] => []);
vi.mock('@bendyline/squisq-video-react/media-edit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@bendyline/squisq-video-react/media-edit')>();
  return {
    ...actual,
    createMediaEditRenderManager: (
      ...args: Parameters<typeof actual.createMediaEditRenderManager>
    ) => {
      const manager = actual.createMediaEditRenderManager(...args);
      const dispose = manager.dispose;
      manager.dispose = () => {
        disposedMediaEditManagers.push(manager);
        dispose();
      };
      return manager;
    },
  };
});

import { EditorShell } from '../EditorShell';
import { EditorProvider, useEditorContext, type EditorContextValue } from '../EditorContext';
import { Toolbar } from '../Toolbar';
import { fakeMediaProvider } from './fakeMediaRecorder';
import './resizeObserverStub';

// The Record media dialog is lazy (RecorderPanel imports it on first open),
// and that first import compiles the whole recorder graph. On a loaded CI
// runner that outlasted findByRole's 1s default, so the first test to open the
// dialog timed out waiting for the compiler, not the shell. Load it once here:
// the tests then time the dialog opening, which is what they are about.
beforeAll(async () => {
  await import('../recorder/RecorderModal');
}, 30_000);

function MarkdownSourceProbe() {
  const { markdownSource } = useEditorContext();
  return <pre data-testid="markdown-source">{markdownSource}</pre>;
}

function ContextProbe({ live }: { live: { ctx: EditorContextValue | null } }) {
  live.ctx = useEditorContext();
  return null;
}

function MediaProviderProbe({ expected }: { expected: MediaProvider }) {
  const provider = useMediaProvider();
  return (
    <span data-testid="media-context-probe">{provider === expected ? 'same' : 'missing'}</span>
  );
}

/** A provider that lists `counts[i]` files on its i-th listing, and the last count from then on. */
function mediaProviderWithCounts(counts: number[]): MediaProvider {
  let callCount = 0;
  return fakeMediaProvider({
    async listMedia() {
      const count = counts[Math.min(callCount, counts.length - 1)] ?? 0;
      callCount += 1;
      return Array.from({ length: count }, (_, i) => ({
        name: `file-${i + 1}.png`,
        mimeType: 'image/png',
        size: i + 1,
      }));
    },
  });
}

const mediaProviderWith = (count: number) => mediaProviderWithCounts([count]);

function mutableMediaProviderWith(entries: MediaEntry[]): {
  provider: MediaProvider;
  removed: string[];
} {
  let current = [...entries];
  const removed: string[] = [];
  return {
    removed,
    provider: fakeMediaProvider({
      async listMedia() {
        return current;
      },
      async removeMedia(relPath: string) {
        removed.push(relPath);
        current = current.filter((entry) => entry.name !== relPath);
      },
    }),
  };
}

beforeEach(() => {
  rawEditorProps.length = 0;
  wysiwygEditorProps.length = 0;
});

describe('<EditorShell> colorScheme prop', () => {
  it('applies dark chrome via data-theme when colorScheme="dark"', () => {
    const { container } = render(
      <EditorShell initialMarkdown="# hi" initialView="raw" colorScheme="dark" />,
    );
    const shell = container.querySelector('.squisq-editor-shell');
    expect(shell?.getAttribute('data-theme')).toBe('dark');
  });

  it('defaults to light chrome when colorScheme is omitted', () => {
    const { container } = render(<EditorShell initialMarkdown="# hi" initialView="raw" />);
    const shell = container.querySelector('.squisq-editor-shell');
    expect(shell?.getAttribute('data-theme')).toBe('light');
  });
});

it('gives the menus and dialogs on <body> the uxFont of the shells on the page', () => {
  const onBody = () => document.body.style.getPropertyValue('--squisq-ux-font');
  const shell = (uxFont: string) => (
    <EditorShell initialMarkdown="# hi" initialView="raw" uxFont={uxFont} />
  );
  const first = render(shell('Hanken Grotesk'));
  const second = render(shell('Georgia'));
  expect(onBody()).toBe('Georgia');
  second.unmount();
  expect(onBody()).toBe('Hanken Grotesk');
  first.unmount();
  expect(onBody()).toBe('');
});

describe('<EditorShell> link delegation', () => {
  it('passes the literal href to the host and suppresses browser navigation', () => {
    const onLinkClick = vi.fn();
    render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        onLinkClick={onLinkClick}
        toolbarSlotRight={
          <a href="../guide/agent-loop.md?mode=read#start">
            <span>Agent loop</span>
          </a>
        }
      />,
    );

    const link = screen.getByRole('link', { name: 'Agent loop' });
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.querySelector('span')?.dispatchEvent(event);

    expect(onLinkClick).toHaveBeenCalledWith('../guide/agent-loop.md?mode=read#start');
    expect(event.defaultPrevented).toBe(true);
  });

  it('allows the browser default when the host returns false', () => {
    render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        onLinkClick={() => false}
        toolbarSlotRight={<a href="#section">Section</a>}
      />,
    );

    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    screen.getByRole('link', { name: 'Section' }).dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it('marks delegated links as interactive and shows their href while hovered', () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        onLinkClick={vi.fn()}
        toolbarSlotRight={<a href="https://example.com/docs">Documentation</a>}
      />,
    );

    const shell = container.querySelector('.squisq-editor-shell');
    const link = screen.getByRole('link', { name: 'Documentation' });
    expect(shell?.getAttribute('data-link-handler')).toBe('true');
    expect(link.getAttribute('title')).toBeNull();

    fireEvent.mouseOver(link);
    expect(link.getAttribute('title')).toBe('https://example.com/docs');

    fireEvent.mouseOut(link, { relatedTarget: document.body });
    expect(link.getAttribute('title')).toBeNull();
  });

  it('does not add delegated-link affordances without a handler', () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        toolbarSlotRight={<a href="https://example.com/docs">Documentation</a>}
      />,
    );

    const shell = container.querySelector('.squisq-editor-shell');
    const link = screen.getByRole('link', { name: 'Documentation' });
    fireEvent.mouseOver(link);

    expect(shell?.getAttribute('data-link-handler')).toBeNull();
    expect(link.getAttribute('title')).toBeNull();
  });

  it('preserves an authored link title', () => {
    render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        onLinkClick={vi.fn()}
        toolbarSlotRight={
          <a href="https://example.com/docs" title="Read the documentation">
            Documentation
          </a>
        }
      />,
    );

    const link = screen.getByRole('link', { name: 'Documentation' });
    fireEvent.mouseOver(link);

    expect(link.getAttribute('title')).toBe('Read the documentation');
  });

  it('shows an editor link’s href from the editor root, never on the link', () => {
    // ProseMirror redraws a link whose attributes change under it — see
    // linkHoverTitle.test.ts for that half against a real editor.
    render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        onLinkClick={vi.fn()}
        toolbarSlotRight={
          <div className="ProseMirror" data-testid="editor-root">
            <a href="https://example.com/docs">Documentation</a> and prose
          </div>
        }
      />,
    );

    const root = screen.getByTestId('editor-root');
    const link = screen.getByRole('link', { name: 'Documentation' });

    fireEvent.mouseOver(link);
    expect(root.getAttribute('title')).toBe('https://example.com/docs');
    expect(link.hasAttribute('title')).toBe(false);

    fireEvent.mouseOut(link, { relatedTarget: root });
    expect(root.hasAttribute('title')).toBe(false);
  });

  it('leaves a finger on a squiggled link to the proofing card, and opens it for a mouse', () => {
    const onLinkClick = vi.fn();
    render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        onLinkClick={onLinkClick}
        toolbarSlotRight={
          // A fragment, so the tap the shell leaves alone has somewhere
          // jsdom can follow it without reporting unimplemented navigation.
          <a href="#the">
            <span data-proof-id="f1">teh</span>
          </a>
        }
      />,
    );

    const squiggle = screen.getByText('teh');
    const clickAs = (pointerType: string) => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
      Object.defineProperty(event, 'pointerType', { value: pointerType });
      squiggle.dispatchEvent(event);
      return event;
    };

    // The card the tap raises carries "Open link"; the shell stands down.
    const tap = clickAs('touch');
    expect(onLinkClick).not.toHaveBeenCalled();
    expect(tap.defaultPrevented).toBe(false);

    const click = clickAs('mouse');
    expect(onLinkClick).toHaveBeenCalledExactlyOnceWith('#the');
    expect(click.defaultPrevented).toBe(true);
  });
});

describe('<EditorShell> documentHeaderSlot', () => {
  function SourceLength() {
    const { markdownSource } = useEditorContext();
    return <span data-testid="header-source">{markdownSource.length}</span>;
  }

  it('renders between the toolbar and the document, inside the editor context', () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        documentHeaderSlot={<SourceLength />}
      />,
    );
    const row = container.querySelector('.squisq-editor-document-header');
    expect(row).not.toBeNull();
    expect(screen.getByTestId('header-source').textContent).toBe(String('# hi'.length));
    const header = container.querySelector('.squisq-editor-header');
    const content = container.querySelector('.squisq-editor-content');
    expect(header?.compareDocumentPosition(row!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(row?.compareDocumentPosition(content!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is left out of the preview', () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="preview"
        documentHeaderSlot={<span>Due today</span>}
      />,
    );
    expect(container.querySelector('.squisq-editor-document-header')).toBeNull();
  });
});

describe('<EditorShell> Write canvas settings', () => {
  it('exposes host settings as live CSS variables on the shell', () => {
    const { container, rerender } = render(
      <EditorShell
        initialMarkdown="Paragraph"
        writeCanvasSettings={{ textSize: 18, lineSpacing: 1.9 }}
      />,
    );
    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    expect(shell.style.getPropertyValue('--squisq-write-text-size')).toBe('18px');
    expect(shell.style.getPropertyValue('--squisq-write-line-spacing')).toBe('1.9');

    rerender(
      <EditorShell
        initialMarkdown="Paragraph"
        writeCanvasSettings={{ textSize: 20, lineSpacing: 2 }}
      />,
    );
    expect(shell.style.getPropertyValue('--squisq-write-text-size')).toBe('20px');
    expect(shell.style.getPropertyValue('--squisq-write-line-spacing')).toBe('2');
  });

  it('exposes host header/body fonts as live CSS variables on the shell', () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="Paragraph"
        writeCanvasSettings={{
          headerFont: '"Hanken Grotesk", system-ui, sans-serif',
          bodyFont: '"Lora", Georgia, serif',
        }}
      />,
    );
    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    expect(shell.style.getPropertyValue('--squisq-write-header-font')).toBe(
      '"Hanken Grotesk", system-ui, sans-serif',
    );
    expect(shell.style.getPropertyValue('--squisq-write-body-font')).toBe('"Lora", Georgia, serif');
  });
});

describe('RawEditor monacoTheme prop', () => {
  it('maps colorScheme="dark" to monacoTheme="vs-dark"', () => {
    render(<EditorShell initialMarkdown="# hi" initialView="raw" colorScheme="dark" />);
    expect(screen.getByTestId('raw-editor-stub')).toBeTruthy();
    const last = rawEditorProps[rawEditorProps.length - 1];
    expect(last?.monacoTheme).toBe('vs-dark');
  });

  it('maps colorScheme="light" to monacoTheme="vs"', () => {
    render(<EditorShell initialMarkdown="# hi" initialView="raw" colorScheme="light" />);
    expect(screen.getByTestId('raw-editor-stub')).toBeTruthy();
    const last = rawEditorProps[rawEditorProps.length - 1];
    expect(last?.monacoTheme).toBe('vs');
  });
});

describe('<EditorShell> instance boundaries', () => {
  it('keeps a working media-edit manager under StrictMode', async () => {
    const live: { ctx: EditorContextValue | null } = { ctx: null };
    const provider = mediaProviderWith(0);
    render(
      <StrictMode>
        <EditorShell
          initialMarkdown="# hi"
          initialView="raw"
          mediaProvider={provider}
          toolbarSlotRight={<ContextProbe live={live} />}
        />
      </StrictMode>,
    );
    await screen.findByTestId('raw-editor-stub');
    expect(live.ctx!.mediaEditRenders).not.toBeNull();
    expect(disposedMediaEditManagers).not.toContain(live.ctx!.mediaEditRenders);
  });

  it('provides its mediaProvider to React preview/layer consumers', async () => {
    const provider = mediaProviderWith(0);
    await act(async () => {
      render(
        <EditorShell
          initialMarkdown="# hi"
          initialView="raw"
          mediaProvider={provider}
          toolbarSlotLeft={<MediaProviderProbe expected={provider} />}
        />,
      );
    });
    expect(screen.getByTestId('media-context-probe').textContent).toBe('same');
  });

  it('keeps view shortcuts inside the editor that received the key', async () => {
    const { container } = render(
      <>
        <EditorShell initialMarkdown="# first" initialView="raw" />
        <EditorShell initialMarkdown="# second" initialView="raw" />
      </>,
    );
    const shells = container.querySelectorAll<HTMLElement>('.squisq-editor-shell');
    const source = within(shells[1]).getByTestId('raw-editor-stub');
    const onSurfaceKeyDown = vi.fn();
    source.addEventListener('keydown', onSurfaceKeyDown);
    fireEvent.keyDown(source, {
      key: '!',
      code: 'Digit1',
      ctrlKey: true,
      shiftKey: true,
    });
    await waitFor(() => expect(within(shells[1]).getByTestId('wysiwyg-editor-stub')).toBeTruthy());
    expect(within(shells[0]).getByTestId('raw-editor-stub')).toBeTruthy();
    expect(onSurfaceKeyDown).not.toHaveBeenCalled();
  });

  it('opens Source from Write by its shortcut', async () => {
    render(<EditorShell initialMarkdown="# Story" initialView="wysiwyg" />);
    expect(screen.queryByRole('button', { name: 'View: Source' })).toBeNull();
    fireEvent.keyDown(screen.getByTestId('wysiwyg-editor-stub'), {
      key: '@',
      code: 'Digit2',
      ctrlKey: true,
      shiftKey: true,
    });
    await waitFor(() => expect(screen.getByTestId('raw-editor-stub')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'View: Source' })).toBeTruthy();
    expect(screen.queryByRole('menu', { name: 'View' })).toBeNull();
  });

  it('leaves unshifted heading shortcuts and Alt chords to the editing surface', () => {
    render(<EditorShell initialMarkdown="# original" initialView="raw" />);
    const source = screen.getByTestId('raw-editor-stub');
    for (const key of ['1', '2', '3', '4', '5', '6']) {
      fireEvent.keyDown(source, { key, ctrlKey: true });
    }
    fireEvent.keyDown(source, { key: '1', ctrlKey: true, shiftKey: true, altKey: true });
    expect(screen.getByTestId('raw-editor-stub')).toBeTruthy();
    expect(screen.queryByTestId('wysiwyg-editor-stub')).toBeNull();
  });

  it('keeps handled heading shortcuts from bubbling to the host', () => {
    const onHostKeyDown = vi.fn();
    render(
      <div onKeyDown={onHostKeyDown}>
        <EditorShell initialMarkdown="# original" initialView="wysiwyg" />
      </div>,
    );
    const event = new KeyboardEvent('keydown', {
      key: '2',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    // The real Tiptap keymap prevents the default when it handles a heading.
    event.preventDefault();
    fireEvent(screen.getByTestId('wysiwyg-editor-stub'), event);
    expect(onHostKeyDown).not.toHaveBeenCalled();
  });

  it('offers no drop zone in readOnly mode', async () => {
    const { container } = render(
      <EditorShell initialMarkdown="# original" initialView="raw" readOnly />,
    );
    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    const file = new File(['# replacement'], 'replacement.md', { type: 'text/markdown' });
    fireEvent.dragEnter(shell, {
      dataTransfer: {
        types: ['Files'],
        files: [file],
        items: [{ kind: 'file', type: 'text/markdown', getAsFile: () => file }],
      },
    });
    await act(async () => Promise.resolve());
    expect(container.querySelector('.squisq-drop-zone')).toBeNull();
  });

  it('leaves out the commands that rewrite the document in readOnly mode', async () => {
    const shell = (readOnly: boolean, files: number) => (
      <EditorShell
        key={`${readOnly}-${files}`}
        initialMarkdown="# original"
        initialView="raw"
        readOnly={readOnly}
        mediaProvider={mediaProviderWith(files)}
      />
    );
    const editing = [
      'Document settings',
      'Header and footer',
      'Custom layouts',
      'Transform document',
    ];
    const { rerender } = render(shell(false, 0));
    for (const name of [...editing, 'Attachments']) {
      expect(screen.queryAllByLabelText(name).length, name).toBeGreaterThan(0);
    }
    rerender(shell(true, 0));
    for (const name of [...editing, 'Attachments']) {
      expect(screen.queryAllByLabelText(name), name).toHaveLength(0);
    }
    // Files that came with the document can still be opened.
    rerender(shell(true, 2));
    expect(await screen.findByLabelText('Attachments, 2 files')).toBeTruthy();
  });

  it('attaches a dropped file of no known kind as a link instead of discarding it', async () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="# original"
        initialView="raw"
        mediaProvider={mutableMediaProviderWith([]).provider}
        toolbarSlotRight={<MarkdownSourceProbe />}
      />,
    );
    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    const file = new File([new Uint8Array([0x50, 0x4b, 5, 6])], 'archive.zip', {
      type: 'application/zip',
    });
    // jsdom's File lacks arrayBuffer().
    if (typeof file.arrayBuffer !== 'function') {
      Object.defineProperty(file, 'arrayBuffer', {
        value: async () => new Uint8Array([0x50, 0x4b, 5, 6]).buffer,
      });
    }
    const dataTransfer = {
      types: ['Files'],
      files: [file],
      items: [{ kind: 'file', type: 'application/zip', getAsFile: () => file }],
    };
    fireEvent.dragEnter(shell, { dataTransfer });
    const mediaZone = await waitFor(() => {
      const zone = container.querySelector<HTMLElement>('.squisq-drop-zone--media');
      expect(zone).toBeTruthy();
      return zone!;
    });
    fireEvent.drop(mediaZone, { dataTransfer });
    await waitFor(() =>
      expect(screen.getByTestId('markdown-source').textContent).toContain(
        '[archive.zip](archive.zip)',
      ),
    );
  });

  it.each([
    ['insert', '# original\n\n![A chart](Q3-image1.png)'],
    ['replace', '![A chart](Q3-image1.png)'],
  ])('stores the pictures of a Word file dropped on %s', async (zone, expected) => {
    const container = new MemoryContentContainer();
    const { container: dom } = render(
      <EditorShell
        initialMarkdown="# original"
        initialView="raw"
        mediaProvider={createMediaProviderFromContainer(container)}
        toolbarSlotRight={<MarkdownSourceProbe />}
      />,
    );
    const shell = dom.querySelector<HTMLElement>('.squisq-editor-shell')!;
    const file = new File(['word'], 'Q3.docx');
    // jsdom's File lacks arrayBuffer().
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(4) });
    const dataTransfer = {
      types: ['Files'],
      files: [file],
      items: [{ kind: 'file', type: '', getAsFile: () => file }],
    };
    fireEvent.dragEnter(shell, { dataTransfer });
    const target = await waitFor(() => {
      const found = dom.querySelector<HTMLElement>(`.squisq-drop-zone--${zone}`);
      expect(found).toBeTruthy();
      return found!;
    });
    fireEvent.drop(target, { dataTransfer });

    await waitFor(() =>
      expect(screen.getByTestId('markdown-source').textContent!.trim()).toBe(expected),
    );
    expect((await container.readFile('Q3-image1.png'))?.byteLength).toBe(8);
    expect(await screen.findByLabelText('Attachments, 1 file')).toBeTruthy();
  });
});

describe('<EditorShell> hostMode', () => {
  it('keeps chat embeds in Write view with Insert but without formatting or view tabs', async () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="Chat draft"
        initialView="raw"
        hostMode="chat"
        toolbarSlotRight={<button type="button">Send</button>}
      />,
    );

    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    expect(shell.dataset.hostMode).toBe('chat');
    expect(within(shell).getByTestId('wysiwyg-editor-stub')).toBeTruthy();
    expect(within(shell).queryByRole('button', { name: 'Custom layouts' })).toBeNull();
    expect(within(shell).queryByRole('button', { name: 'Transform document' })).toBeNull();
    expect(within(shell).queryByRole('button', { name: /^View/ })).toBeNull();
    expect(within(shell).queryByRole('button', { name: 'Document settings' })).toBeNull();
    expect(within(shell).queryByRole('button', { name: /^Bold/ })).toBeNull();
    const insert = within(shell).getByRole('button', { name: 'Insert' });
    expect(insert).toBeTruthy();
    expect(within(shell).getByRole('toolbar', { name: 'Editor toolbar' })).toBeTruthy();

    fireEvent.click(insert);
    expect(await screen.findByRole('menu')).toBeTruthy();

    fireEvent.keyDown(within(shell).getByTestId('wysiwyg-editor-stub'), {
      key: '@',
      code: 'Digit2',
      ctrlKey: true,
      shiftKey: true,
    });
    expect(within(shell).getByTestId('wysiwyg-editor-stub')).toBeTruthy();
    expect(within(shell).queryByTestId('raw-editor-stub')).toBeNull();
    expect(within(shell).getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('allows chat hosts to hide Insert independently', () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="Chat draft"
        hostMode="chat"
        showInsertControls={false}
        toolbarSlotRight={<button type="button">Send</button>}
      />,
    );

    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    expect(within(shell).queryByRole('button', { name: /^Bold/ })).toBeNull();
    expect(within(shell).queryByRole('button', { name: 'Insert' })).toBeNull();
    expect(within(shell).getByRole('toolbar', { name: 'Editor toolbar' })).toBeTruthy();
    expect(within(shell).getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('lets a document host hide the view tabs and stay in its initial view', () => {
    const { container } = render(
      <EditorShell initialMarkdown="Brief" initialView="wysiwyg" showViewTabs={false} />,
    );

    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    expect(shell.dataset.hostMode).toBe('document');
    expect(within(shell).queryByRole('button', { name: /^View: / })).toBeNull();
    expect(within(shell).getByRole('button', { name: /^Bold/ })).toBeTruthy();
    expect(within(shell).getByRole('button', { name: 'Insert' })).toBeTruthy();

    // With no tab to press, the view shortcut has nowhere to go.
    fireEvent.keyDown(within(shell).getByTestId('wysiwyg-editor-stub'), {
      key: '@',
      code: 'Digit2',
      ctrlKey: true,
      shiftKey: true,
    });
    expect(within(shell).getByTestId('wysiwyg-editor-stub')).toBeTruthy();
    expect(within(shell).queryByTestId('raw-editor-stub')).toBeNull();
  });

  it('allows chat hosts to opt back into formatting controls', () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="Chat draft"
        hostMode="chat"
        showFormattingControls
        toolbarSlotRight={<button type="button">Send</button>}
      />,
    );

    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    expect(within(shell).getByRole('button', { name: /^Bold/ })).toBeTruthy();
    expect(within(shell).getByRole('button', { name: 'Insert' })).toBeTruthy();
    expect(within(shell).getByRole('toolbar', { name: 'Formatting toolbar' })).toBeTruthy();
    expect(within(shell).getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  // The Header and footer dialog's fields: one line of inline Markdown each.
  it('offers only inline formatting and inserts to a one-line field', async () => {
    const { container } = render(
      <EditorShell initialMarkdown="Acme | Q3" hostMode="chat" showFormattingControls="inline" />,
    );

    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    expect(within(shell).getByRole('button', { name: /^Bold/ })).toBeTruthy();
    expect(within(shell).getByRole('button', { name: /^Italic/ })).toBeTruthy();
    for (const name of ['Heading 1', 'Heading 2', 'Heading 3', 'Bullet list', 'Numbered list']) {
      expect(within(shell).queryAllByRole('button', { name })).toHaveLength(0);
    }
    expect(within(shell).queryAllByRole('button', { name: 'Blockquote' })).toHaveLength(0);

    fireEvent.click(within(shell).getByRole('button', { name: 'Insert' }));
    const menu = await screen.findByRole('menu');
    const items = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent?.trim());
    expect(items).toEqual(expect.arrayContaining(['Link', 'Emoji']));
    for (const block of ['Table', 'Image', 'Chart', 'Code Snippet']) {
      expect(items).not.toContain(block);
    }
  });
});

describe('<EditorShell> toolbarPosition', () => {
  const childClasses = (shell: HTMLElement) =>
    Array.from(shell.children)
      .map((child) => child.className)
      .filter((name) => /squisq-editor-(header|content)|squisq-status-bar/.test(name));

  it('puts the toolbar above the content by default', () => {
    const { container } = render(<EditorShell initialMarkdown="Draft" hostMode="chat" />);

    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    expect(shell.dataset.toolbarPosition).toBeUndefined();
    const order = childClasses(shell);
    expect(order[0]).toMatch(/squisq-editor-header/);
    expect(order[1]).toMatch(/squisq-editor-content/);
  });

  it('renders a bottom toolbar after the content, before the status bar, in DOM order', () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="Draft"
        hostMode="chat"
        toolbarPosition="bottom"
        toolbarSlotRight={<button type="button">Send</button>}
      />,
    );

    const shell = container.querySelector<HTMLElement>('.squisq-editor-shell')!;
    expect(shell.dataset.toolbarPosition).toBe('bottom');
    const order = childClasses(shell);
    expect(order[0]).toMatch(/squisq-editor-content/);
    expect(order[1]).toMatch(/squisq-editor-header/);
    expect(order[2]).toMatch(/squisq-status-bar/);

    // Focus moves from the draft to the keys in the order they are seen.
    const editor = within(shell).getByTestId('wysiwyg-editor-stub');
    const send = within(shell).getByRole('button', { name: 'Send' });
    expect(editor.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('<EditorShell> Files badge', () => {
  it('opens the recorder dialog from the Attachments panel Record button', async () => {
    render(
      <EditorShell initialMarkdown="# hi" initialView="raw" mediaProvider={mediaProviderWith(0)} />,
    );

    fireEvent.click(await screen.findByLabelText('Attachments'));
    fireEvent.click(await screen.findByRole('button', { name: 'Record media' }));

    expect(await screen.findByRole('dialog', { name: 'Record media' })).toBeTruthy();
  });

  it('hides the Attachments panel Record button when the host disables recording', async () => {
    render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        mediaProvider={mediaProviderWith(0)}
        allowRecording={false}
      />,
    );

    fireEvent.click(await screen.findByLabelText('Attachments'));

    expect(screen.queryByRole('button', { name: 'Record media' })).toBeNull();
  });

  it('hides Attachments panel download actions when the host disables binary downloads', async () => {
    render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        mediaProvider={mediaProviderWith(1)}
        allowBinaryDownloads={false}
      />,
    );

    fireEvent.click(await screen.findByLabelText('Attachments, 1 file'));

    expect(await screen.findByText('file-1.png')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download file-1.png' })).toBeNull();
  });

  it('shows the mediaProvider file count on the paperclip button', async () => {
    const { container } = render(
      <EditorShell initialMarkdown="# hi" initialView="raw" mediaProvider={mediaProviderWith(3)} />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Attachments, 3 files')).toBeTruthy();
    });
    expect(container.querySelector('.squisq-toolbar-files-badge')?.textContent).toBe('3');
  });

  it('opens the accessory bin when opted in and files are present', async () => {
    render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        mediaProvider={mediaProviderWith(1)}
        showFilesWhenNotEmpty
      />,
    );

    expect(await screen.findByText('file-1.png')).toBeTruthy();
    expect(screen.getByLabelText('Attachments, 1 file').getAttribute('aria-pressed')).toBe('true');
  });

  it('compacts large visible counts while keeping the full count in the label', async () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        mediaProvider={mediaProviderWith(120)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Attachments, 120 files')).toBeTruthy();
    });
    expect(container.querySelector('.squisq-toolbar-files-badge')?.textContent).toBe('99+');
  });

  it('uses the MediaBin scan count when the panel discovers files', async () => {
    const { container } = render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        mediaProvider={mediaProviderWithCounts([0, 1])}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Attachments')).toBeTruthy();
    });
    fireEvent.click(screen.getByLabelText('Attachments'));

    await waitFor(() => {
      expect(screen.getByLabelText('Attachments, 1 file')).toBeTruthy();
    });
    expect(container.querySelector('.squisq-toolbar-files-badge')?.textContent).toBe('1');
  });

  it('hides internal metadata and version entries from the Attachments panel and its count', async () => {
    const { provider } = mutableMediaProviderWith([
      { name: '.gitignore', mimeType: 'text/plain', size: 11 },
      { name: 'notes_files/.gitignore', mimeType: 'text/plain', size: 11 },
      { name: '.versions/index.20260101T000000Z.md', mimeType: 'text/markdown', size: 24 },
      {
        name: '.imageEdits/hero-png-123/.versions/state.20260101T000000Z.json',
        mimeType: 'application/json',
        size: 256,
      },
      {
        name: '.imageEdits/hero-png-123/state.json',
        mimeType: 'application/json',
        size: 256,
      },
      { name: 'legacy_files/state.json', mimeType: 'application/json', size: 256 },
      { name: 'notes_files/hero.png', mimeType: 'image/png', size: 1024 },
    ]);

    render(<EditorShell initialMarkdown="# hi" initialView="raw" mediaProvider={provider} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Attachments, 1 file')).toBeTruthy();
    });
    fireEvent.click(screen.getByLabelText('Attachments, 1 file'));

    expect(await screen.findByText('hero.png')).toBeTruthy();
    expect(screen.queryByText('.gitignore')).toBeNull();
    expect(screen.queryByText('state.json')).toBeNull();
    expect(screen.getByText('Attachments (1)')).toBeTruthy();
  });

  it('removes a media file and matching markdown refs from the files context menu', async () => {
    const { provider, removed } = mutableMediaProviderWith([
      {
        name: 'attachments/pasted.png',
        mimeType: 'image/png',
        size: 1024,
      },
    ]);
    const changes: string[] = [];
    const initialMarkdown = [
      'Before',
      '',
      '![Screenshot](attachments/pasted.png)',
      '',
      'After',
    ].join('\n');

    render(
      <EditorShell
        initialMarkdown={initialMarkdown}
        initialView="raw"
        mediaProvider={provider}
        onChange={(source) => changes.push(source)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Attachments, 1 file')).toBeTruthy();
    });

    fireEvent.click(screen.getByLabelText('Attachments, 1 file'));
    const item = (await screen.findByText('pasted.png')).closest('.squisq-media-bin-item');
    expect(item).toBeTruthy();

    fireEvent.contextMenu(item as HTMLElement, { clientX: 24, clientY: 32 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove image' }));

    await waitFor(() => {
      expect(removed).toEqual(['attachments/pasted.png']);
    });
    await waitFor(() => {
      expect(screen.queryByText('pasted.png')).toBeNull();
    });
    await waitFor(() => {
      expect(changes[changes.length - 1]).toBe(['Before', '', '', 'After'].join('\n'));
    });
  });

  it('keeps text typed while a removed file is still being deleted', async () => {
    const { provider } = mutableMediaProviderWith([
      { name: 'pic.png', mimeType: 'image/png', size: 10 },
    ]);
    let finishDeleting = () => {};
    const removeMedia = provider.removeMedia.bind(provider);
    provider.removeMedia = async (path) => {
      await new Promise<void>((resolve) => (finishDeleting = resolve));
      await removeMedia(path);
    };
    const live: { ctx: EditorContextValue | null } = { ctx: null };
    render(
      <EditorShell
        initialMarkdown={'![Pic](pic.png)\n\nAfter'}
        initialView="raw"
        mediaProvider={provider}
        toolbarSlotRight={<ContextProbe live={live} />}
      />,
    );
    fireEvent.click(await screen.findByLabelText('Attachments, 1 file'));
    fireEvent.contextMenu(await screen.findByText('pic.png'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove image' }));

    act(() => live.ctx!.setMarkdownSource('![Pic](pic.png)\n\nAfter, and more'));
    await act(async () => finishDeleting());

    await waitFor(() => expect(live.ctx!.markdownSource).not.toContain('pic.png'));
    expect(live.ctx!.markdownSource).toContain('After, and more');
  });

  it('lists the files of a read-only document without changing them or the document', async () => {
    const { provider, removed } = mutableMediaProviderWith([
      { name: 'pic.png', mimeType: 'image/png', size: 10 },
    ]);
    const live: { ctx: EditorContextValue | null } = { ctx: null };
    const source = '![Pic](pic.png)\n\nAfter';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <EditorShell
        readOnly
        initialMarkdown={source}
        initialView="raw"
        mediaProvider={provider}
        toolbarSlotRight={<ContextProbe live={live} />}
      />,
    );
    fireEvent.click(await screen.findByLabelText('Attachments, 1 file'));
    fireEvent.contextMenu(await screen.findByText('pic.png'));
    expect(screen.queryByRole('menuitem', { name: 'Remove image' })).toBeNull();

    expect(screen.queryByRole('button', { name: 'Add files' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Record/ })).toBeNull();
    // Everything in the shell that stores a file goes through this provider.
    const { mediaProvider } = live.ctx!;
    await expect(mediaProvider!.addMedia('new.png', new Uint8Array(), 'image/png')).rejects.toThrow(
      'read-only',
    );
    await mediaProvider!.removeMedia('pic.png');
    expect(removed).toEqual([]);
    expect(live.ctx!.markdownSource).toBe(source);
    await expect(mediaProvider!.resolveUrl('pic.png')).resolves.toBe('pic.png');
    warn.mockRestore();
  });

  it('marks files as unused when the document does not reference them', async () => {
    const { container } = render(
      <EditorShell
        initialMarkdown={'![Used](attachments/used.png)\n\n# Notes'}
        initialView="raw"
        mediaProvider={
          mutableMediaProviderWith([
            {
              name: 'attachments/used.png',
              mimeType: 'image/png',
              size: 100,
            },
            {
              name: 'attachments/unused.png',
              mimeType: 'image/png',
              size: 200,
            },
          ]).provider
        }
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Attachments, 2 files')).toBeTruthy();
    });
    fireEvent.click(screen.getByLabelText('Attachments, 2 files'));

    await screen.findByText('used.png');
    await screen.findByText('unused.png');

    const items = Array.from(container.querySelectorAll('.squisq-media-bin-item'));
    const itemNamed = (name: string) =>
      items.find((item) => item.querySelector('.squisq-media-bin-name')?.textContent === name);
    const usedItem = itemNamed('used.png');
    const unusedItem = itemNamed('unused.png');

    expect(usedItem?.querySelector('.squisq-media-bin-unused-badge')).toBeNull();
    expect(unusedItem?.querySelector('.squisq-media-bin-unused-badge')?.textContent).toBe('Unused');
  });
});

describe('<Toolbar> Files badge', () => {
  it('places the Files button just before the document actions, which open with Document settings', () => {
    render(
      <EditorProvider initialMarkdown="# hi" initialView="raw" allowRecording={false}>
        <Toolbar onToggleFiles={() => {}} />
      </EditorProvider>,
    );

    const files = screen.getByRole('button', { name: 'Attachments' });
    const group = screen.getByRole('group', { name: 'Document actions' });
    expect(files.nextElementSibling).toBe(group);
    const documentSettings = screen.getByRole('button', { name: 'Document settings' });
    expect(group.querySelector('.squisq-toolbar-button')).toBe(documentSettings);
  });

  it('self-scans mediaProvider when fileCount is not controlled by a parent', async () => {
    const { container } = render(
      <EditorProvider
        initialMarkdown="# hi"
        initialView="raw"
        mediaProvider={mediaProviderWith(2)}
        allowRecording={false}
      >
        <Toolbar onToggleFiles={() => {}} />
      </EditorProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Attachments, 2 files')).toBeTruthy();
    });
    expect(container.querySelector('.squisq-toolbar-files-badge')?.textContent).toBe('2');
  });

  it('excludes .gitignore from a self-scanned count', async () => {
    const { provider } = mutableMediaProviderWith([
      { name: '.gitignore', mimeType: 'text/plain', size: 11 },
      { name: 'hero.png', mimeType: 'image/png', size: 1024 },
    ]);
    const { container } = render(
      <EditorProvider
        initialMarkdown="# hi"
        initialView="raw"
        mediaProvider={provider}
        allowRecording={false}
      >
        <Toolbar onToggleFiles={() => {}} />
      </EditorProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Attachments, 1 file')).toBeTruthy();
    });
    expect(container.querySelector('.squisq-toolbar-files-badge')?.textContent).toBe('1');
  });
});

describe('<Toolbar> Insert menu', () => {
  it('positions from its rendered width and stays inside a resized viewport', async () => {
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const rectSpy = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        return this.classList.contains('squisq-insert-menu')
          ? new DOMRect(0, 0, 256, 300)
          : new DOMRect();
      });

    try {
      render(
        <EditorProvider initialMarkdown="Intro" initialView="raw" allowRecording={false}>
          <Toolbar />
        </EditorProvider>,
      );
      const trigger = screen.getByLabelText('Insert');
      trigger.getBoundingClientRect = () => new DOMRect(181, 40, 30, 40);
      fireEvent.click(trigger);
      const menu = await screen.findByRole('menu');

      // The old 200px estimate left the actual 256px menu at x=181 (right=437).
      expect(menu.style.left).toBe('8px');

      // Follow a live trigger after a resize, then clamp its measured menu even
      // when the trigger itself straddles the new viewport's right edge.
      trigger.getBoundingClientRect = () => new DOMRect(300, 40, 30, 40);
      fireEvent(window, new Event('resize'));
      expect(menu.style.left).toBe('74px');
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
      fireEvent(window, new Event('resize'));
      expect(menu.style.left).toBe('56px');
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: originalInnerWidth,
      });
    }
  });

  it('flips above its trigger when the rendered menu would cross the viewport bottom', async () => {
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    const scrollHeightSpy = vi
      .spyOn(Element.prototype, 'scrollHeight', 'get')
      .mockImplementation(function (this: Element) {
        return this.classList.contains('squisq-insert-menu') ? 300 : 0;
      });

    try {
      render(
        <EditorProvider initialMarkdown="Intro" initialView="raw" allowRecording={false}>
          <Toolbar />
        </EditorProvider>,
      );

      const trigger = screen.getByLabelText('Insert');
      trigger.getBoundingClientRect = () => new DOMRect(24, 700, 40, 40);

      fireEvent.click(trigger);
      const menu = await screen.findByRole('menu');

      await waitFor(() => {
        expect(menu.dataset.placement).toBe('up');
        expect(menu.style.top).toBe('396px');
        expect(menu.style.maxHeight).toBe('688px');
      });
    } finally {
      scrollHeightSpy.mockRestore();
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: originalInnerHeight,
      });
    }
  });

  it('closes on global Escape and returns focus to the Insert trigger', async () => {
    render(
      <EditorProvider initialMarkdown="Intro" initialView="raw" allowRecording={false}>
        <Toolbar />
      </EditorProvider>,
    );

    const trigger = screen.getByLabelText('Insert');
    fireEvent.click(trigger);
    expect(await screen.findByRole('menu')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('opens media recording from the Insert menu instead of the main toolbar', async () => {
    render(
      <EditorProvider
        initialMarkdown="Intro"
        initialView="raw"
        mediaProvider={mediaProviderWith(0)}
      >
        <Toolbar />
      </EditorProvider>,
    );

    expect(screen.queryByRole('button', { name: 'Record media' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Insert'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Record media' }));

    expect(screen.queryByRole('menu')).toBeNull();
    expect(await screen.findByRole('dialog', { name: 'Record media' })).toBeTruthy();
  });

  it('opens document narration from the Insert menu as its own dialog', async () => {
    render(
      <EditorProvider
        initialMarkdown="# Title"
        initialView="raw"
        mediaProvider={mediaProviderWith(0)}
      >
        <Toolbar />
      </EditorProvider>,
    );

    fireEvent.click(screen.getByLabelText('Insert'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Document narration' }));

    expect(screen.queryByRole('menu')).toBeNull();
    // A separate controller from "Record media", so the two dialogs never
    // share open state — and it names what it captures.
    expect(await screen.findByRole('dialog', { name: 'Record document narration' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Record media' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Show narration mode' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Show slides mode' })).toBeTruthy();
  });

  it('adds a default task list from the Insert menu in raw fallback mode', async () => {
    render(
      <EditorProvider initialMarkdown="Intro" initialView="raw" allowRecording={false}>
        <Toolbar />
        <MarkdownSourceProbe />
      </EditorProvider>,
    );

    fireEvent.click(screen.getByLabelText('Insert'));
    const item = await screen.findByRole('menuitem', { name: /Task List/i });

    fireEvent.click(item);

    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toBe(
        ['Intro', '- [ ] Task 1', '- [ ] Task 2', '- [ ] Task 3', ''].join('\n'),
      );
    });
  });

  it('adds an explicit authored timeline fence from the Insert menu', async () => {
    render(
      <EditorProvider initialMarkdown="Intro" initialView="raw" allowRecording={false}>
        <Toolbar />
        <MarkdownSourceProbe />
      </EditorProvider>,
    );

    fireEvent.click(screen.getByLabelText('Insert'));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Timeline/i }));

    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toContain(
        '```timeline\nMilestones: ● Start',
      );
    });
  });

  it('opens the Mermaid type gallery and inserts the selected diagram grammar', async () => {
    render(
      <EditorProvider initialMarkdown="Intro" initialView="raw" allowRecording={false}>
        <Toolbar />
        <MarkdownSourceProbe />
      </EditorProvider>,
    );

    fireEvent.click(screen.getByLabelText('Insert'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Complex Diagram (Mermaid)' }));
    expect(await screen.findByRole('menu', { name: 'Mermaid diagram type' })).toBeTruthy();
    expect(screen.getByText(/Flow direction remains a separate edit/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Insert Gantt Mermaid diagram' }));

    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toContain(
        '```mermaid\ngantt\n  title Project plan\n  dateFormat YYYY-MM-DD',
      );
    });
  });

  it('adds a typed code fence from the Code Snippet submenu', async () => {
    render(
      <EditorProvider initialMarkdown="Intro" initialView="raw" allowRecording={false}>
        <Toolbar />
        <MarkdownSourceProbe />
      </EditorProvider>,
    );

    fireEvent.click(screen.getByLabelText('Insert'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Insert Code Snippet' }));
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Insert TypeScript code snippet' }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toContain(
        "```typescript\nconst message: string = 'Hello, world!';\n```",
      );
    });
  });
});

describe('preview keeps the active editing surface', () => {
  it.each(['wysiwyg', 'raw'] as const)(
    'preserves %s identity through preview for undo history',
    (view) => {
      render(<EditorShell initialMarkdown="# Story" initialView={view} />);
      const editing = screen.getByTestId(
        view === 'raw' ? 'raw-editor-stub' : 'wysiwyg-editor-stub',
      );
      const chooseView = (name: string) => {
        fireEvent.click(screen.getByRole('button', { name: /^View: / }));
        fireEvent.click(screen.getByRole('menuitemradio', { name }));
      };
      chooseView('Slideshow');
      expect(editing.isConnected).toBe(true);
      expect(editing.closest('[hidden]')).not.toBeNull();
      expect(screen.getByTestId('preview-stub')).toBeTruthy();
      chooseView(view === 'raw' ? 'Source' : 'Write');
      expect(screen.getByTestId(view === 'raw' ? 'raw-editor-stub' : 'wysiwyg-editor-stub')).toBe(
        editing,
      );
      expect(editing.closest('[hidden]')).toBeNull();
    },
  );
});

describe('EditorShell accessible names', () => {
  it.each(['raw', 'wysiwyg'] as const)('passes the host name to %s', async (initialView) => {
    render(<EditorShell initialView={initialView} ariaLabel="Project brief" />);
    await screen.findByTestId(`${initialView}-editor-stub`);
    const props =
      initialView === 'raw'
        ? rawEditorProps[rawEditorProps.length - 1]
        : wysiwygEditorProps[wysiwygEditorProps.length - 1];
    expect(props?.ariaLabel).toBe(
      initialView === 'raw' ? 'Project brief — source' : 'Project brief',
    );
  });

  it('uses the file name when the host has not supplied a label', async () => {
    render(<EditorShell fileName="notes.md" />);
    await screen.findByTestId('wysiwyg-editor-stub');
    expect(wysiwygEditorProps[wysiwygEditorProps.length - 1]?.ariaLabel).toBe('Edit notes.md');
  });
});

describe('<EditorShell> link safety', () => {
  const renderWithLink = (
    href: string,
    text: string,
    safety: Partial<import('../linkSafety/useLinkSafety').LinkSafety> = {},
    onLinkClick?: (href: string) => boolean | undefined,
  ) => {
    const open = vi.fn();
    render(
      <EditorShell
        initialMarkdown="# hi"
        initialView="raw"
        linkSafety={{ open, ...safety }}
        {...(onLinkClick ? { onLinkClick } : {})}
        toolbarSlotRight={<a href={href}>{text}</a>}
      />,
    );
    const click = () => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      act(() => {
        screen.getByRole('link', { name: text }).dispatchEvent(event);
      });
      return event;
    };
    return { open, click };
  };

  it('asks before opening a web link, and opens it only on Open link', () => {
    const { open, click } = renderWithLink('https://accounts.example.com/a?b=1', 'Check activity');
    expect(click().defaultPrevented).toBe(true);
    const dialog = screen.getByTestId('link-safety-dialog');
    expect(within(dialog).getByText('accounts.example.com')).toBeTruthy();
    expect(within(dialog).getByText('https://accounts.example.com/a?b=1')).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Cancel');
    expect(open).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Open link' }));
    expect(open).toHaveBeenCalledWith('https://accounts.example.com/a?b=1');
    expect(screen.queryByTestId('link-safety-dialog')).toBeNull();
  });

  it('opens nothing on Cancel', () => {
    const { open, click } = renderWithLink('https://x.example.com/', 'X');
    click();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByTestId('link-safety-dialog')).toBeNull();
  });

  it('remembers a trusted site through the host, and skips the question for it', () => {
    const trusted = new Set<string>();
    const trust = vi.fn((host: string) => trusted.add(host));
    const { open, click } = renderWithLink('https://Docs.Example.com/a', 'Docs', {
      trust,
      isTrusted: (host) => trusted.has(host),
    });
    click();
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Always open links to docs.example.com' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
    expect(trust).toHaveBeenCalledWith('docs.example.com');
    expect(open).toHaveBeenCalledTimes(1);

    click();
    expect(screen.queryByTestId('link-safety-dialog')).toBeNull();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('offers no "Always open" without a place to remember it', () => {
    const { click } = renderWithLink('https://x.example.com/', 'X');
    click();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('warns when the link text names another site', () => {
    const { click } = renderWithLink('https://evil.example.net/login', 'paypal.com');
    click();
    expect(
      screen.getByText('The link says paypal.com, but it goes to evil.example.net.'),
    ).toBeTruthy();
  });

  it('leaves other links to the host delegate, or to the browser without one', () => {
    const onLinkClick = vi.fn(() => true as const);
    const { open, click } = renderWithLink('notes/other.md', 'Other', {}, onLinkClick);
    expect(click().defaultPrevented).toBe(true);
    expect(onLinkClick).toHaveBeenCalledWith('notes/other.md');
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByTestId('link-safety-dialog')).toBeNull();
  });

  it('lets the browser handle a non-web link when there is no host delegate', () => {
    const { click } = renderWithLink('#top', 'Back to top');
    expect(click().defaultPrevented).toBe(false);
    expect(screen.queryByTestId('link-safety-dialog')).toBeNull();
  });
});
