import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { act, fireEvent, waitFor } from '@testing-library/react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
  type MockInstance,
} from 'vitest';
import { markdownToTiptap, tiptapToMarkdown } from '../../tiptapBridge';
import { replaceAsciiFenceText } from '../../asciiDiagram/asciiDiagramCommands';
import {
  MERMAID_DIAGRAM_KEY,
  MermaidDiagramExtension,
  findMermaidDiagramBlockPos,
  isMermaidSourceVisible,
  toggleMermaidSource,
} from '../MermaidDiagramExtension';
import '../../__tests__/resizeObserverStub';

// jsdom has no PointerEvent, and a plain Event carries no coordinates.
globalThis.PointerEvent ??= class extends MouseEvent {} as unknown as typeof PointerEvent;

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    mermaidAPI: {
      getDiagramFromText: vi.fn(async (source: string) =>
        /^\s*gantt\b/.test(source)
          ? { type: 'gantt', db: {} }
          : /^\s*timeline\b/.test(source)
            ? { type: 'timeline', db: {} }
            : {
                type: 'flowchart-v2',
                db: {
                  getVertices: () =>
                    new Map([
                      [
                        'start',
                        {
                          id: 'start',
                          domId: 'flowchart-start-0',
                          text: 'Start',
                          type: 'square',
                          classes: [],
                        },
                      ],
                      [
                        'next',
                        {
                          id: 'next',
                          domId: 'flowchart-next-1',
                          text: 'Next',
                          type: 'square',
                          classes: [],
                        },
                      ],
                    ]),
                  getEdges: () => [
                    {
                      id: 'L_start_next_0',
                      start: 'start',
                      end: 'next',
                      text: '',
                      type: 'arrow_point',
                    },
                  ],
                  getDirection: () => 'LR',
                },
              },
      ),
    },
    render: vi.fn(async (id: string, source: string) => {
      if (/^\s*gantt\b/.test(source)) {
        return {
          svg: `<svg id="${id}" viewBox="0 0 400 120"><g class="task"><rect x="10" y="20" width="100" height="30"/><text x="60" y="40">Design</text></g><g class="task"><rect x="130" y="20" width="100" height="30"/><text x="180" y="40">Implement</text></g><g class="task"><rect x="250" y="20" width="100" height="30"/><text x="300" y="40">Ship</text></g></svg>`,
          diagramType: 'gantt',
        };
      }
      if (/^\s*timeline\b/.test(source)) {
        return {
          svg: `<svg id="${id}" viewBox="0 0 400 160"><g class="timeline-title"><text x="20" y="20">Product launch</text></g><g class="timeline-period"><text x="40" y="50">Q1</text></g><g class="timeline-event"><text x="40" y="90">Research</text></g><g class="timeline-period"><text x="180" y="50">Q2</text></g><g class="timeline-event"><text x="150" y="90">Build</text></g><g class="timeline-event"><text x="220" y="120">Test</text></g><g class="timeline-period"><text x="330" y="50">Q3</text></g><g class="timeline-event"><text x="330" y="90">Launch</text></g></svg>`,
          diagramType: 'timeline',
        };
      }
      return {
        svg: `<svg id="${id}" viewBox="0 0 200 100"><g class="node" id="${id}-flowchart-start-0"><rect x="5" y="10" width="70" height="40" /><text x="40" y="35">Start</text></g><g class="node" id="${id}-flowchart-next-1"><rect x="125" y="10" width="70" height="40" /><text x="160" y="35">Next</text></g><path class="flowchart-link" data-id="L_start_next_0" d="M75 30L125 30" /></svg>`,
        diagramType: 'flowchart-v2',
      };
    }),
  },
}));

const SAMPLE = [
  'flowchart LR',
  '  client["MCP client"] <--> transport["Local stdio transport"]',
  '  transport <--> sdk["MCP SDK server"]',
  '',
  '  subgraph docblocks["DocBlocks MCP process"]',
  '    sdk --> tools["19 strict tools"]',
  '    tools --> guard["Guarded expensive operations"]',
  '  end',
].join('\n');

const editors: Editor[] = [];
let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  // Keep logging enabled, but fail this suite if its React synchronization regresses.
  consoleError = vi.spyOn(console, 'error');
});

async function makeEditor(markdown: string, enabled = true): Promise<Editor> {
  let editor!: Editor;
  // Tiptap mounts a separate React root; await its effects and Mermaid's async render.
  await act(async () => {
    editor = new Editor({
      extensions: [
        StarterKit.configure({
          codeBlock: { HTMLAttributes: { class: 'squisq-code-block' } },
        }),
        MermaidDiagramExtension.configure({ enabled }),
      ],
      content: markdownToTiptap(markdown),
    });
    editors.push(editor);
  });
  return editor;
}

function entriesOf(editor: Editor) {
  return MERMAID_DIAGRAM_KEY.getState(editor.state)?.entries ?? [];
}

afterEach(async () => {
  try {
    await act(async () => {
      for (const editor of editors) editor.destroy();
      editors.length = 0;
      // Widget destruction defers root.unmount() to the next timer turn.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    const actWarnings = consoleError.mock.calls.filter(
      ([message]) => typeof message === 'string' && /\bact\(/.test(message),
    );
    expect(actWarnings).toEqual([]);
  } finally {
    consoleError.mockRestore();
  }
});

describe('MermaidDiagramExtension', () => {
  it('claims explicit Mermaid fences regardless of diagram type or validity', async () => {
    const editor = await makeEditor(
      `\`\`\`mermaid\n${SAMPLE}\n\`\`\`\n\n\`\`\`mermaid\nnot finished yet\n\`\`\`\n`,
    );
    expect(entriesOf(editor)).toHaveLength(2);
  });

  it('does not steal ordinary code or ASCII diagram fences', async () => {
    const editor = await makeEditor(
      '```js\nflowchart LR\n  a --> b\n```\n\n```diagram\n+---+  +---+\n| A |->| B |\n+---+  +---+\n```\n',
    );
    expect(entriesOf(editor)).toHaveLength(0);
  });

  it('keeps one block id across edits above and inside the source fence', async () => {
    const editor = await makeEditor(`\`\`\`mermaid\n${SAMPLE}\n\`\`\`\n`);
    const [before] = entriesOf(editor);
    await act(async () => {
      editor.commands.insertContentAt(0, '<p>Before</p>');
    });
    const [shifted] = entriesOf(editor);
    expect(shifted.id).toBe(before.id);
    expect(shifted.pos).toBeGreaterThan(before.pos);

    await act(async () => {
      expect(replaceAsciiFenceText(editor, shifted.pos, `${SAMPLE}\n  guard --> documents`)).toBe(
        true,
      );
    });
    const [rewritten] = entriesOf(editor);
    expect(rewritten.id).toBe(before.id);
    expect(findMermaidDiagramBlockPos(editor, before.id)).toBe(rewritten.pos);
  });

  it('source visibility is session-only and does not mutate Mermaid text', async () => {
    const editor = await makeEditor(`\`\`\`mermaid\n${SAMPLE}\n\`\`\`\n`);
    const [entry] = entriesOf(editor);
    const before = tiptapToMarkdown(editor.getHTML());
    expect(isMermaidSourceVisible(editor, entry.id)).toBe(false);
    await act(async () => {
      toggleMermaidSource(editor, entry.id);
    });
    expect(isMermaidSourceVisible(editor, entry.id)).toBe(true);
    expect(tiptapToMarkdown(editor.getHTML())).toBe(before);
  });

  it('round-trips the complex graph as a Mermaid code block byte-for-byte', async () => {
    const markdown = `\`\`\`mermaid\n${SAMPLE}\n\`\`\`\n`;
    const editor = await makeEditor(markdown);
    expect(tiptapToMarkdown(editor.getHTML())).toBe(markdown);
  });

  it('exposes Gantt task CRUD, dependencies, and diagram properties', async () => {
    const editor = await makeEditor(
      '```mermaid\ngantt\n  title Project plan\n  dateFormat YYYY-MM-DD\n  section Build\n  Design :done, design, 2026-01-01, 3d\n  Implement :active, build, after design, 5d\n  Ship :milestone, after build, 0d\n```\n',
    );
    const root = editor.view.dom;
    await waitFor(() => {
      expect(root.querySelector('[data-squisq-node-id="design"]')).not.toBeNull();
    });

    const taskButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Task',
    );
    const connectButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Connect',
    );
    const directionButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Direction',
    );
    const propertiesButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Properties',
    );
    expect(taskButton?.disabled).toBe(false);
    expect(connectButton?.disabled).toBe(false);
    expect(directionButton?.disabled).toBe(true);
    expect(propertiesButton?.disabled).toBe(false);

    fireEvent.doubleClick(root.querySelector('[data-squisq-node-id="design"]')!);
    await waitFor(() => {
      expect(root.querySelector<HTMLInputElement>('[aria-label="Mermaid node label"]')?.value).toBe(
        'Design',
      );
    });
    const label = root.querySelector<HTMLInputElement>('[aria-label="Mermaid node label"]')!;
    fireEvent.change(label, { target: { value: 'Plan' } });
    fireEvent.keyDown(label, { key: 'Enter' });
    await waitFor(() => {
      expect(tiptapToMarkdown(editor.getHTML())).toContain('Plan :done, design, 2026-01-01, 3d');
    });

    fireEvent.click(propertiesButton!);
    await waitFor(() => {
      expect(root.querySelector('[aria-label="Mermaid diagram properties"]')).not.toBeNull();
    });
    expect(
      root.querySelectorAll('[aria-label="Mermaid diagram properties"] input[type="text"]'),
    ).toHaveLength(6);
  });

  it('edits Timeline events while explaining its ordered, connection-free grammar', async () => {
    const editor = await makeEditor(
      '```mermaid\ntimeline\n  title Product launch\n  Q1 : Research\n  Q2 : Build : Test\n  Q3 : Launch\n```\n',
    );
    const root = editor.view.dom;
    await waitFor(() => {
      expect(root.querySelector('[data-squisq-node-id="timeline-2-0"]')).not.toBeNull();
    });

    const eventButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Event',
    );
    const connectButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Connect',
    );
    expect(eventButton?.disabled).toBe(false);
    expect(connectButton?.disabled).toBe(true);
    expect(connectButton?.title).toContain('chronological order');

    fireEvent.click(root.querySelector('[data-squisq-node-id="timeline-2-0"]')!);
    await waitFor(() => {
      expect(root.querySelector('[aria-label="Selected Mermaid node actions"]')).not.toBeNull();
    });
    expect(
      root.querySelectorAll('[aria-label="Selected Mermaid node actions"] button'),
    ).toHaveLength(3);

    fireEvent.doubleClick(root.querySelector('[data-squisq-node-id="timeline-2-0"]')!);
    const label = await waitFor(() => {
      const input = root.querySelector<HTMLInputElement>('[aria-label="Mermaid node label"]');
      expect(input?.value).toBe('Research');
      return input!;
    });
    fireEvent.change(label, { target: { value: 'Discovery' } });
    fireEvent.keyDown(label, { key: 'Enter' });
    await waitFor(() => {
      expect(tiptapToMarkdown(editor.getHTML())).toContain('Q1 : Discovery');
    });
  });

  it('edits Timeline title and period annotations through rename-only flyovers', async () => {
    const editor = await makeEditor(
      '```mermaid\ntimeline\n  title Product launch\n  Q1 : Research\n  Q2 : Build : Test\n  Q3 : Launch\n```\n',
    );
    const root = editor.view.dom;
    await waitFor(() => {
      expect(root.querySelector('[data-squisq-text-id="property:title"]')).not.toBeNull();
      expect(root.querySelector('[data-squisq-text-id="timeline-period-2"]')).not.toBeNull();
    });

    fireEvent.click(root.querySelector('[data-squisq-text-id="timeline-period-2"]')!);
    await waitFor(() => {
      expect(
        root.querySelectorAll('[aria-label="Selected Mermaid text actions"] button'),
      ).toHaveLength(1);
    });
    fireEvent.doubleClick(root.querySelector('[data-squisq-text-id="timeline-period-2"]')!);
    const periodInput = await waitFor(() => {
      const input = root.querySelector<HTMLInputElement>('[aria-label="Mermaid text"]');
      expect(input?.value).toBe('Q1');
      return input!;
    });
    fireEvent.change(periodInput, { target: { value: 'First quarter' } });
    fireEvent.keyDown(periodInput, { key: 'Enter' });
    await waitFor(() => {
      expect(tiptapToMarkdown(editor.getHTML())).toContain('First quarter : Research');
    });

    fireEvent.doubleClick(root.querySelector('[data-squisq-text-id="property:title"]')!);
    const titleInput = await waitFor(() => {
      const input = root.querySelector<HTMLInputElement>('[aria-label="Mermaid text"]');
      expect(input?.value).toBe('Product launch');
      return input!;
    });
    fireEvent.change(titleInput, { target: { value: 'Release plan' } });
    fireEvent.keyDown(titleInput, { key: 'Enter' });
    await waitFor(() => {
      expect(tiptapToMarkdown(editor.getHTML())).toContain('title Release plan');
    });
  });

  it('selects rendered nodes and exposes palette plus on-canvas edit gestures', async () => {
    const editor = await makeEditor(
      '```mermaid\nflowchart LR\n  start["Start"] --> next["Next"]\n```\n',
    );
    const root = editor.view.dom;
    await waitFor(() => {
      expect(root.querySelector('g[data-squisq-node-id="start"]')).not.toBeNull();
    });

    fireEvent.click(root.querySelector('g[data-squisq-node-id="start"]')!);

    await waitFor(() => {
      expect(root.querySelector('[aria-label="Selected Mermaid node actions"]')).not.toBeNull();
    });
    expect(
      root.querySelectorAll('[aria-label="Selected Mermaid node actions"] button'),
    ).toHaveLength(5);

    const shapeButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Shape',
    );
    expect(shapeButton?.disabled).toBe(false);
    fireEvent.click(shapeButton!);
    await waitFor(() => {
      expect(root.querySelector('[aria-label="Mermaid node shapes"]')).not.toBeNull();
    });
    expect(root.querySelectorAll('[aria-label="Mermaid node shapes"] button')).toHaveLength(53);

    fireEvent.click(
      root.querySelector<HTMLButtonElement>(
        '[aria-label="Selected Mermaid node actions"] button[aria-label="Rename node"]',
      )!,
    );
    await waitFor(() => {
      expect(root.querySelector('[aria-label="Mermaid node label"]')).not.toBeNull();
    });
    const renameInput = root.querySelector<HTMLInputElement>('[aria-label="Mermaid node label"]');
    expect(renameInput?.value).toBe('Start');
    fireEvent.change(renameInput!, { target: { value: 'Begin' } });
    fireEvent.keyDown(renameInput!, { key: 'Enter' });
    await waitFor(() => {
      expect(tiptapToMarkdown(editor.getHTML())).toContain('start@{ shape: rect, label: "Begin" }');
    });
    expect(root.querySelector('[aria-label="Mermaid node label"]')).toBeNull();

    await waitFor(() => {
      expect(root.querySelector('g[data-squisq-node-id="start"]')).not.toBeNull();
    });
    fireEvent.doubleClick(root.querySelector('g[data-squisq-node-id="start"]')!);
    await waitFor(() => {
      expect(root.querySelector<HTMLInputElement>('[aria-label="Mermaid node label"]')?.value).toBe(
        'Start',
      );
    });
    const cancelInput = root.querySelector<HTMLInputElement>('[aria-label="Mermaid node label"]')!;
    fireEvent.change(cancelInput, { target: { value: 'Cancelled label' } });
    fireEvent.keyDown(cancelInput, { key: 'Escape' });
    expect(root.querySelector('[aria-label="Mermaid node label"]')).toBeNull();
    expect(tiptapToMarkdown(editor.getHTML())).not.toContain('Cancelled label');

    fireEvent.doubleClick(root.querySelector('g[data-squisq-node-id="start"]')!);
    await waitFor(() => {
      expect(root.querySelector('[aria-label="Mermaid node label"]')).not.toBeNull();
    });
    const blurInput = root.querySelector<HTMLInputElement>('[aria-label="Mermaid node label"]')!;
    fireEvent.change(blurInput, { target: { value: 'Click away' } });
    fireEvent.blur(blurInput);
    await waitFor(() => {
      expect(tiptapToMarkdown(editor.getHTML())).toContain(
        'start@{ shape: rect, label: "Click away" }',
      );
    });
  });

  it('selects a node label as text independently from its structural node', async () => {
    const editor = await makeEditor(
      '```mermaid\nflowchart LR\n  start["Start"] --> next["Next"]\n```\n',
    );
    const root = editor.view.dom;
    const text = await waitFor(() => {
      const item = root.querySelector('[data-squisq-text-id="node:start"]');
      expect(item).not.toBeNull();
      return item!;
    });

    fireEvent.click(text);
    await waitFor(() => {
      expect(root.querySelector('[aria-label="Selected Mermaid text actions"]')).not.toBeNull();
      expect(root.querySelector('[aria-label="Selected Mermaid node actions"]')).toBeNull();
    });
    fireEvent.doubleClick(text);
    const input = await waitFor(() => {
      const item = root.querySelector<HTMLInputElement>('[aria-label="Mermaid text"]');
      expect(item?.value).toBe('Start');
      return item!;
    });
    fireEvent.change(input, { target: { value: 'Begin' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(tiptapToMarkdown(editor.getHTML())).toContain('label: "Begin"');
    });
  });

  it('edits connector labels inline and exposes on-canvas disconnect', async () => {
    const editor = await makeEditor(
      '```mermaid\nflowchart LR\n  start["Start"] --> next["Next"]\n```\n',
    );
    const root = editor.view.dom;
    await waitFor(() => {
      expect(root.querySelector('.squisq-mermaid-edge-hit-target')).not.toBeNull();
    });
    expect(root.querySelector('.squisq-mermaid-edge-hit-target')?.getAttribute('aria-label')).toBe(
      'Connection from Start to Next',
    );

    fireEvent.click(root.querySelector('.squisq-mermaid-edge-hit-target')!);

    await waitFor(() => {
      expect(
        root.querySelector('[aria-label="Selected Mermaid connection actions"]'),
      ).not.toBeNull();
    });
    expect(root.querySelector('[aria-label="Mermaid node label"]')).toBeNull();
    expect(
      root.querySelectorAll('[aria-label="Selected Mermaid connection actions"] button'),
    ).toHaveLength(2);

    const sideLabelButton = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Label',
    );
    expect(sideLabelButton?.disabled).toBe(false);

    fireEvent.click(root.querySelector('button[aria-label="Edit connection label"]')!);
    await waitFor(() => {
      expect(root.querySelector('[aria-label="Mermaid connection label"]')).not.toBeNull();
    });
    const labelInput = root.querySelector<HTMLInputElement>(
      '[aria-label="Mermaid connection label"]',
    )!;
    expect(labelInput.value).toBe('');
    fireEvent.change(labelInput, { target: { value: 'continues' } });
    fireEvent.keyDown(labelInput, { key: 'Enter' });
    await waitFor(() => {
      expect(tiptapToMarkdown(editor.getHTML())).toContain('-->|"continues"| next["Next"]');
    });
    expect(root.querySelector('[aria-label="Mermaid connection label"]')).toBeNull();

    await waitFor(() => {
      expect(root.querySelector('button[aria-label="Disconnect nodes"]')).not.toBeNull();
    });
    fireEvent.click(root.querySelector('button[aria-label="Disconnect nodes"]')!);
    await waitFor(() => {
      const markdown = tiptapToMarkdown(editor.getHTML());
      expect(markdown).not.toContain('-->');
      expect(markdown).toContain('  start["Start"]\n  next["Next"]');
    });
  });

  it('offers a visual gallery of horizontal and vertical flow layouts', async () => {
    const editor = await makeEditor(
      '```mermaid\nflowchart LR\n  start["Start"] --> next["Next"]\n```\n',
    );
    const root = editor.view.dom;
    await waitFor(() => {
      expect(root.querySelector('button[aria-label="Direction"]')).not.toBeNull();
    });

    fireEvent.click(root.querySelector('button[aria-label="Direction"]')!);
    await waitFor(() => {
      expect(root.querySelector('[aria-label="Flowchart layout gallery"]')).not.toBeNull();
    });

    const gallery = root.querySelector('[aria-label="Flowchart layout gallery"]')!;
    expect(gallery.querySelectorAll('.squisq-mermaid-direction-card')).toHaveLength(4);
    expect(
      gallery
        .querySelector('[aria-label="Horizontal: left to right"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(gallery.querySelector('[aria-label="Vertical: top to bottom"]')!);
    await waitFor(() => {
      expect(tiptapToMarkdown(editor.getHTML())).toContain('flowchart TB');
    });
  });

  it('pans the rendered diagram with right-mouse drag and resets from Fit diagram', async () => {
    const editor = await makeEditor(
      '```mermaid\nflowchart LR\n  start["Start"] --> next["Next"]\n```\n',
    );
    const root = editor.view.dom;
    await waitFor(() => {
      expect(root.querySelector('.squisq-mermaid-svg')).not.toBeNull();
    });

    const viewport = root.querySelector<HTMLElement>('.squisq-mermaid-canvas-scroll')!;
    const diagram = root.querySelector<HTMLElement>('.squisq-mermaid-svg')!;
    const fitButton = root.querySelector<HTMLButtonElement>('button[aria-label="Fit diagram"]')!;
    expect(fitButton.getAttribute('aria-pressed')).toBe('true');
    expect(diagram.style.transform).toBe('translate3d(0px, 0px, 0)');

    fireEvent.click(root.querySelector('button[aria-label="Zoom out"]')!);
    await waitFor(() => expect(fitButton.getAttribute('aria-pressed')).toBe('false'));

    fireEvent.mouseDown(viewport, {
      button: 2,
      buttons: 2,
      clientX: 100,
      clientY: 80,
    });
    await waitFor(() => expect(viewport.dataset.panning).toBe('true'));
    fireEvent.mouseMove(window, {
      buttons: 2,
      clientX: 145,
      clientY: 110,
    });
    await waitFor(() => {
      expect(diagram.style.transform).toBe('translate3d(45px, 30px, 0)');
    });
    expect(fireEvent.contextMenu(viewport)).toBe(false);

    fireEvent.mouseUp(window, { button: 2, buttons: 0 });
    await waitFor(() => expect(viewport.dataset.panning).toBeUndefined());

    fireEvent.click(fitButton);
    await waitFor(() => {
      expect(fitButton.getAttribute('aria-pressed')).toBe('true');
      expect(diagram.style.transform).toBe('translate3d(0px, 0px, 0)');
    });
  });

  describe('toolbar popovers', () => {
    const FLOWCHART = 'flowchart LR\n  start["Start"] --> next["Next"]';
    const GANTT = 'gantt\n  title Plan\n  Design :a, 2024-01-01, 3d';

    async function openPopover(source: string, button: string, dialog: string) {
      const editor = await makeEditor(`Intro\n\n\`\`\`mermaid\n${source}\n\`\`\`\n`);
      // Listeners on the document only see events from an attached editor.
      const host = editor.view.dom.parentElement!;
      document.body.appendChild(host);
      onTestFinished(() => host.remove());
      const root = editor.view.dom;
      const node = await waitFor(() => {
        const found = root.querySelector('g[data-squisq-node-id]');
        expect(found).not.toBeNull();
        return found!;
      });
      fireEvent.click(node);
      const popover = () => root.querySelector(`[role="dialog"][aria-label="${dialog}"]`);
      const open = async () => {
        await waitFor(() => {
          const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
            (item) => item.textContent?.trim() === button,
          );
          expect(found?.disabled).toBe(false);
          fireEvent.click(found!);
        });
        expect(popover()).not.toBeNull();
      };
      await open();
      return { editor, root, node, popover, open };
    }

    it('keeps text pasted into the shape search out of the document', async () => {
      const { editor, popover } = await openPopover(FLOWCHART, 'Shape', 'Mermaid node shapes');
      const clipboardData = {
        types: ['text/plain'],
        files: [],
        items: [],
        getData: (type: string) => (/plain|text$/i.test(type) ? 'PASTED' : ''),
      };
      const before = tiptapToMarkdown(editor.getHTML());
      fireEvent.paste(popover()!.querySelector('input[type="search"]')!, { clipboardData });
      expect(tiptapToMarkdown(editor.getHTML())).toBe(before);
      // The same event on the document itself does paste. jsdom cannot scroll to it.
      editor.setOptions({ editorProps: { handleScrollToSelection: () => true } });
      act(() => void fireEvent.paste(editor.view.dom, { clipboardData }));
      expect(tiptapToMarkdown(editor.getHTML())).toContain('PASTED');
    });

    it('writes what is typed in the properties form', async () => {
      const { editor, popover } = await openPopover(
        GANTT,
        'Properties',
        'Mermaid diagram properties',
      );
      const title = popover()!.querySelector<HTMLInputElement>('input[type="text"]')!;
      fireEvent.change(title, { target: { value: 'Plan A' } });
      fireEvent.change(title, { target: { value: 'Plan AB' } });
      expect(title.value).toBe('Plan AB');
      fireEvent.click(popover()!.querySelector('button[type="submit"]')!);
      expect(tiptapToMarkdown(editor.getHTML())).toContain('title Plan AB');
    });

    it('keeps the height it opened with while the page scrolls', async () => {
      // The content fits its box, whose 1px borders scrollHeight leaves out.
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (
        this: Element,
      ) {
        return (parseFloat((this as HTMLElement).style.maxHeight) || 302) - 2;
      });
      onTestFinished(() => void vi.restoreAllMocks());
      const { popover } = await openPopover(GANTT, 'Properties', 'Mermaid diagram properties');
      const height = () => (popover() as HTMLElement).style.maxHeight;
      expect(height()).toBe('302px');
      for (let i = 0; i < 3; i++) fireEvent.scroll(window);
      expect(height()).toBe('302px');
    });

    it.each([
      ['Shape', 'Mermaid node shapes', FLOWCHART],
      ['Direction', 'Flowchart layout gallery', FLOWCHART],
      ['Properties', 'Mermaid diagram properties', GANTT],
    ])('closes %s on Escape and on a press on the canvas', async (button, dialog, source) => {
      const { node, popover, open } = await openPopover(source, button, dialog);
      const outside = vi.fn();
      document.addEventListener('keydown', outside);
      onTestFinished(() => document.removeEventListener('keydown', outside));
      fireEvent.keyDown(popover()!.querySelector('input, button')!, { key: 'Escape' });
      expect(popover()).toBeNull();
      expect(outside).not.toHaveBeenCalled();

      await open();
      fireEvent.pointerDown(popover()!);
      expect(popover()).not.toBeNull();
      fireEvent.pointerDown(node);
      expect(popover()).toBeNull();
    });
  });

  it('says why an edit was refused, also in full screen', async () => {
    const editor = await makeEditor('```mermaid\nflowchart LR\n  start --> next\n```\n');
    const node = (id: string) =>
      waitFor(() => {
        const found = document.querySelector(`g[data-squisq-node-id="${id}"]`);
        expect(found).not.toBeNull();
        return found!;
      });
    document.body.appendChild(editor.view.dom.parentElement!);
    onTestFinished(() => document.body.replaceChildren());
    await node('start');
    fireEvent.click(document.querySelector('button[title^="Maximize"]')!);
    const overlay = document.querySelector('.squisq-diagram-maximized-overlay')!;
    fireEvent.click(await node('start'));
    const connect = await waitFor(() => {
      const found = overlay.querySelector<HTMLButtonElement>(
        'button[title="Connect two Mermaid nodes"]',
      );
      expect(found?.disabled).toBe(false);
      return found!;
    });
    fireEvent.click(connect);
    fireEvent.click(await node('next'));
    expect(
      overlay.querySelector('[role="status"].squisq-mermaid-edit-notice')?.textContent,
    ).toMatch(/already connected/);
  });

  it('zooms on Ctrl + wheel without zooming the page as well', async () => {
    const editor = await makeEditor(`\`\`\`mermaid\n${SAMPLE}\n\`\`\`\n`);
    const canvas = editor.view.dom.querySelector('.squisq-mermaid-canvas-scroll')!;
    // `fireEvent` returns false when the page's own zoom was prevented.
    expect(fireEvent.wheel(canvas, { deltaY: -100 })).toBe(true);
    expect(fireEvent.wheel(canvas, { deltaY: -100, ctrlKey: true })).toBe(false);
    const scale = editor.view.dom.querySelector('.squisq-scene-view-controls')!;
    await waitFor(() => expect(scale.textContent).toContain('110%'));
  });

  it('goes back to the old height when the system takes a height drag', async () => {
    const editor = await makeEditor(`\`\`\`mermaid\n${SAMPLE}\n\`\`\`\n`);
    const inline = editor.view.dom.querySelector<HTMLElement>('.squisq-diagram-inline')!;
    const before = inline.style.height;
    fireEvent.pointerDown(inline.querySelector('.squisq-diagram-resize-handle')!, { clientY: 100 });
    fireEvent.pointerMove(window, { clientY: 700 });
    expect(inline.style.height).not.toBe(before);
    fireEvent.pointerCancel(window);
    fireEvent.pointerMove(window, { clientY: 900 });
    fireEvent.pointerUp(window, { clientY: 900 });
    expect(inline.style.height).toBe(before);
    expect(document.body.style.userSelect).toBe('');
  });

  it('can be disabled without registering a plugin state', async () => {
    const editor = await makeEditor(`\`\`\`mermaid\n${SAMPLE}\n\`\`\`\n`, false);
    expect(MERMAID_DIAGRAM_KEY.getState(editor.state)).toBeUndefined();
  });
});
