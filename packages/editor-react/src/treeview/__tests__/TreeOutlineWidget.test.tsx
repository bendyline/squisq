import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseTree } from '@bendyline/squisq/doc';
import { markdownToTiptap } from '../../tiptapBridge';
import { HeadingWithTemplate } from '../../TemplateAnnotation';
import { TreeOutlineWidget } from '../TreeOutlineWidget';
import { TREEVIEW_KEY, TreeViewExtension } from '../TreeViewExtension';

const ART = ['src/', '├── index.ts', '├── utils/', '│   └── math.ts', '└── config.ts'].join('\n');

const editors: Editor[] = [];

afterEach(() => {
  cleanup();
  for (const editor of editors) editor.destroy();
  editors.length = 0;
});

function makeEditor(art: string): Editor {
  const editor = new Editor({
    extensions: [
      StarterKit.configure({
        heading: false,
        codeBlock: { HTMLAttributes: { class: 'squisq-code-block' } },
      }),
      HeadingWithTemplate.configure({ levels: [1, 2, 3, 4, 5, 6] }),
      TreeViewExtension,
    ],
    content: markdownToTiptap(`\`\`\`tree\n${art}\n\`\`\`\n`),
  });
  editors.push(editor);
  return editor;
}

function blockIdOf(editor: Editor): string {
  const entries = TREEVIEW_KEY.getState(editor.state)?.entries ?? [];
  expect(entries).toHaveLength(1);
  return entries[0].id;
}

function artOf(editor: Editor): string {
  let text = '';
  editor.state.doc.descendants((node) => {
    if (node.type.name !== 'codeBlock') return true;
    text = node.textContent;
    return false;
  });
  return text;
}

const treeOf = (editor: Editor) => parseTree(artOf(editor));

function renderWidget(art = ART): Editor {
  const editor = makeEditor(art);
  render(<TreeOutlineWidget editor={editor} blockId={blockIdOf(editor)} fallbackPos={0} />);
  return editor;
}

function makeDataTransfer(): DataTransfer {
  const values = new Map<string, string>();
  return {
    effectAllowed: 'uninitialized',
    dropEffect: 'none',
    setData: vi.fn((type: string, value: string) => values.set(type, value)),
    getData: vi.fn((type: string) => values.get(type) ?? ''),
    get types() {
      return [...values.keys()];
    },
  } as unknown as DataTransfer;
}

function rowFor(label: string): HTMLElement {
  const input = screen.getByDisplayValue(label);
  const row = input.closest<HTMLElement>('.squisq-tree-row');
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

function setRowRect(row: HTMLElement): void {
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 30));
}

function fireDragAt(
  type: 'dragOver' | 'drop',
  row: HTMLElement,
  transfer: DataTransfer,
  clientY: number,
): void {
  const event = createEvent[type](row, { dataTransfer: transfer });
  Object.defineProperty(event, 'clientY', { value: clientY });
  fireEvent(row, event);
}

describe('TreeOutlineWidget drag and drop', () => {
  it('indents every level by the same step', () => {
    renderWidget(['a/', '└── b/', '    └── c/', '        └── d.ts'].join('\n'));
    const steps = screen.getAllByRole('treeitem').map((item) => item.style.paddingLeft);
    // The items nest, so each adds its own padding to its parent's.
    expect(steps).toEqual(['0px', '18px', '18px', '18px']);
  });

  it('drops before a row to reorder siblings', async () => {
    const editor = renderWidget();
    const indexRow = rowFor('index.ts');
    const transfer = makeDataTransfer();

    fireEvent.dragStart(screen.getByTitle('Drag config.ts to move'), { dataTransfer: transfer });
    setRowRect(indexRow);
    expect(transfer.effectAllowed).toBe('move');
    fireDragAt('dragOver', indexRow, transfer, 1);
    expect(indexRow.closest('.squisq-tree-item')?.classList).toContain(
      'squisq-tree-item--drop-before',
    );
    fireDragAt('drop', indexRow, transfer, 1);

    await waitFor(() =>
      expect(treeOf(editor).roots[0].children.map((node) => node.label)).toEqual([
        'config.ts',
        'index.ts',
        'utils/',
      ]),
    );
  });

  it('drops onto the middle of a row to indent as its last child', async () => {
    const editor = renderWidget();
    const utilsRow = rowFor('utils/');
    const transfer = makeDataTransfer();

    fireEvent.dragStart(screen.getByTitle('Drag config.ts to move'), { dataTransfer: transfer });
    setRowRect(utilsRow);
    fireDragAt('dragOver', utilsRow, transfer, 15);
    expect(utilsRow.closest('.squisq-tree-item')?.classList).toContain(
      'squisq-tree-item--drop-child',
    );
    fireDragAt('drop', utilsRow, transfer, 15);

    await waitFor(() => {
      const utils = treeOf(editor).roots[0].children.find((node) => node.label === 'utils/');
      expect(utils?.children.map((node) => node.label)).toEqual(['math.ts', 'config.ts']);
    });
  });
});

describe('TreeOutlineWidget label editing', () => {
  const lines = (...rows: string[]) => rows.join('\n');
  const labels = () =>
    screen
      .getAllByRole<HTMLInputElement>('textbox')
      .map((input) => input.value)
      .join(' ');
  const visit = (label: string) => {
    fireEvent.focus(screen.getByDisplayValue(label));
    fireEvent.blur(screen.getByDisplayValue(label));
  };
  const rename = (from: HTMLElement, to: string) =>
    fireEvent.change(from, { target: { value: to } });
  const buttonIn = (label: string, title: string) =>
    rowFor(label).querySelector<HTMLElement>(`[title="${title}"]`) as HTMLElement;

  it('shows a row that became a folder, and leaving its label keeps it one', () => {
    const editor = renderWidget();
    fireEvent.click(buttonIn('config.ts', 'Make a folder'));
    expect(artOf(editor)).toContain('config.ts/');
    visit('config.ts/');
    expect(artOf(editor)).toContain('config.ts/');
  });

  it('shows an undone rename that kept the id, and leaving its label keeps it undone', () => {
    const editor = renderWidget(lines('src/', '└── App.ts'));
    rename(screen.getByDisplayValue('App.ts'), 'app.ts');
    fireEvent.blur(screen.getByDisplayValue('app.ts'));
    expect(artOf(editor)).toContain('app.ts');
    act(() => {
      editor.commands.undo();
    });
    visit('App.ts');
    expect(artOf(editor)).toContain('App.ts');
  });

  it('shows the rows that are left after a delete, in any script', () => {
    const editor = renderWidget(lines('文档/', '├── 一', '├── 二', '└── 三'));
    fireEvent.click(buttonIn('一', 'Delete'));
    expect(labels()).toBe('文档/ 二 三');
    visit('二');
    expect(artOf(editor)).toBe(lines('文档/', '├── 二', '└── 三'));
  });

  it('drops what was typed over a row when another row takes its place', () => {
    const editor = renderWidget(lines('文档/', '├── 一', '├── 二', '└── 三'));
    rename(screen.getByDisplayValue('一'), '');
    fireEvent.keyDown(screen.getAllByRole('textbox')[1], { key: 'Backspace' });
    expect(labels()).toBe('文档/ 二 三');
    expect(artOf(editor)).toBe(lines('文档/', '├── 二', '└── 三'));
  });

  it.each(['', '  ', '|||', 'a.ts|'])(
    'shows the saved name again when %j is left in a label',
    (typed) => {
      const editor = renderWidget(lines('src/', '└── a.ts'));
      const input = screen.getByDisplayValue('a.ts');
      rename(input, typed);
      fireEvent.blur(input);
      expect(labels()).toBe('src/ a.ts');
      expect(artOf(editor)).toBe(lines('src/', '└── a.ts'));
    },
  );

  it.each([
    ['Enter', lines('src/', '├── a.ts', '├── zed.ts', '├── item1', '└── c.ts')],
    ['Tab', lines('src/', '├── a.ts', '│   └── zed.ts', '└── c.ts')],
  ])('%s after a rename saves it and acts on the renamed row', (key, expected) => {
    const editor = renderWidget(lines('src/', '├── a.ts', '├── b.ts', '└── c.ts'));
    const input = screen.getByDisplayValue('b.ts');
    rename(input, 'zed.ts');
    fireEvent.keyDown(input, { key });
    expect(artOf(editor)).toBe(expected);
    act(() => {
      editor.commands.undo();
    });
    expect(artOf(editor)).toBe(lines('src/', '├── a.ts', '├── b.ts', '└── c.ts'));
  });

  it.each([
    ['Enter', lines('src/', '├── a/', '│   ├── x.ts', '│   ├── main.ts', '│   └── item1')],
    ['Tab', lines('src/', '├── a/', '│   └── x.ts', '│       └── main.ts')],
  ])('%s after a rename leaves a row with the old name alone', (key, expected) => {
    const rest = lines('└── b/', '    ├── y.ts', '    └── index.ts');
    const editor = renderWidget(lines('src/', '├── a/', '│   ├── x.ts', '│   └── index.ts', rest));
    const input = screen.getAllByDisplayValue('index.ts')[0];
    rename(input, 'main.ts');
    fireEvent.keyDown(input, { key });
    expect(artOf(editor)).toBe(lines(expected, rest));
  });
});
