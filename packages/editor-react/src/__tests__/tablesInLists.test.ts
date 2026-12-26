/**
 * Tables, tasks and empty bullets inside lists. A table under a bullet used to
 * be flattened into the bullet's text on save ("BudgetItemCostVenue1200"), and
 * a checklist item lost its bold, links, code and pictures.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { parseMarkdown, type MarkdownNode } from '@bendyline/squisq/markdown';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';
import { insertEmptyTable } from '../toolbar/sceneBlockInserts';
import { WikiLink } from '../WikiLink';

const extensions = [
  StarterKit,
  Image,
  Link.configure({ openOnClick: false }),
  Table,
  TableRow,
  TableCell,
  TableHeader,
  TaskList,
  TaskItem.configure({ nested: true }),
  WikiLink,
];

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function open(markdown: string): Editor {
  editor?.destroy();
  editor = new Editor({ extensions, content: markdownToTiptap(markdown) });
  return editor;
}

/** Open in Write, then save. */
const save = (markdown: string) => tiptapToMarkdown(open(markdown).getHTML()).trimEnd();

/** The block types core reads, nested ones indented under their parent. */
function shape(markdown: string): string[] {
  const out: string[] = [];
  const walk = (node: MarkdownNode, depth: number) => {
    const isBlock = ['list', 'listItem', 'table', 'paragraph'].includes(node.type);
    if (isBlock) out.push('  '.repeat(depth) + node.type);
    if (node.type === 'table' || !('children' in node)) return;
    for (const child of (node.children ?? []) as MarkdownNode[]) walk(child, depth + 1);
  };
  for (const child of parseMarkdown(markdown).children) walk(child, 0);
  return out;
}

const TABLE = ['| Item | Cost |', '| --- | --- |', '| Venue | 1200 |'];
const indented = (by: number) => TABLE.map((line) => ' '.repeat(by) + line).join('\n');

describe('a table inside a list item', () => {
  it.each([
    ['a bullet', `- Budget\n${indented(2)}`],
    ['a bullet with more after it', `- Budget\n${indented(2)}\n- Next`],
    ['a numbered item', `1. Budget\n${indented(3)}\n2. Next`],
    ['a two-digit numbered item', `10. Budget\n${indented(4)}\n11. Next`],
    ['a task', `- [ ] Budget\n${indented(2)}\n- [x] Next`],
    ['a nested bullet', `- Plan\n  - Budget\n${indented(4)}\n  - Next\n- Last`],
    ['a bullet, before its nested list', `- Budget\n${indented(2)}\n  - Next`],
    ['a bullet, after its nested list', `- Budget\n  - First\n\n${indented(2)}\n- Last`],
    ['a bullet, twice', `- Budget\n${indented(2)}\n\n${indented(2)}`],
  ])('is saved as written, under %s', (_name, markdown) => {
    expect(save(markdown)).toBe(markdown);
    const hosts: string[] = [];
    open(markdown).state.doc.descendants((node, _pos, parent) => {
      if (node.type.name === 'table') hosts.push(parent?.type.name ?? '');
    });
    expect(hosts.length).toBeGreaterThan(0);
    expect(new Set(hosts)).toEqual(new Set([markdown.startsWith('- [') ? 'taskItem' : 'listItem']));
  });

  it('is read the same way by core, wherever it sits in the item', () => {
    expect(shape(`- Budget\n  - First\n\n${indented(2)}\n- Last`)).toEqual([
      'list',
      '  listItem',
      '    paragraph',
      '    list',
      '      listItem',
      '        paragraph',
      '    table',
      '  listItem',
      '    paragraph',
    ]);
    expect(shape(`- [ ] Budget\n${indented(2)}`)).toEqual([
      'list',
      '  listItem',
      '    paragraph',
      '    table',
    ]);
  });

  it('is kept when a blank line separates it from the text', () => {
    expect(save(`- Budget\n\n${indented(2)}\n- Next`)).toBe(`- Budget\n${indented(2)}\n- Next`);
  });

  it('keeps lists inside its cells in the cell', () => {
    const live = open(`- Budget\n${indented(2)}`);
    let cell = 0;
    live.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell' && !cell) cell = pos + 2;
    });
    live.chain().setTextSelection(cell).toggleBulletList().run();
    const markdown = tiptapToMarkdown(live.getHTML());
    expect(markdown).toContain('| Item | Cost |');
    expect(markdown).toMatch(/^ {2}\| <div data-squisq-table-cell="">.*Venue.*\| 1200 \|$/m);
    expect(save(markdown)).toBe(markdown.trimEnd());
  });

  it('still ends the list when the table is at the left margin', () => {
    const markdown = `- Budget\n\n${TABLE.join('\n')}`;
    expect(save(markdown)).toBe(markdown);
    expect(open(markdown).state.doc.firstChild?.type.name).toBe('bulletList');
    expect(open(markdown).state.doc.child(1).type.name).toBe('table');
  });

  it('comes before a code block that follows the list', () => {
    const markdown = `- Budget\n${indented(2)}\n\n\`\`\`js\nrun();\n\`\`\``;
    expect(save(markdown)).toBe(markdown);
  });
});

describe('a task item keeps its formatting', () => {
  it.each([
    '- [ ] **Book** the [venue](https://example.com) with `code`',
    '- [x] *Done* ~~later~~',
    '- [ ] ![Map](map.png)',
    '- [ ] Plan\n  - [x] **Nested** task\n- [ ] Next',
  ])('%s', (markdown) => {
    expect(save(markdown)).toBe(markdown);
  });

  it('keeps two paragraphs apart', () => {
    const live = open('- [ ] First');
    live.chain().focus('end').splitBlock().insertContent('Second').run();
    expect(tiptapToMarkdown(live.getHTML()).trimEnd()).toBe('- [ ] First\n\n  Second');
  });
});

describe('an empty list item', () => {
  it.each(['- One\n- \n- Three', '1. One\n2. \n3. Three', '- One\n  - \n- Three', '- '])(
    'is still an item after reopening: %j',
    (markdown) => {
      const html = markdownToTiptap(markdown);
      expect(html.match(/<li>/g)).toHaveLength(markdown.split('\n').length);
      expect(tiptapToMarkdown(html).replace(/\n+$/, '')).toBe(markdown);
    },
  );

  it('does not claim a line of prose', () => {
    expect(markdownToTiptap('Title\n-')).toContain('<h2>Title</h2>');
    expect(markdownToTiptap('1984.')).toBe('<p>1984.</p>');
    expect(markdownToTiptap('Yes\n+')).not.toContain('<li>');
  });
});

describe('Insert → Table', () => {
  const blocks = (live: Editor) => {
    const names: string[] = [];
    live.state.doc.forEach((node) => names.push(node.type.name));
    return names;
  };
  const caretCell = (live: Editor) => live.state.selection.$from.node(3)?.type.name;

  it.each([
    ['a bullet', '- One\n- Two'],
    ['a nested bullet', '- One\n  - Two'],
    ['a task', '- [ ] One\n- [ ] Two'],
    ['a bullet that holds only a wiki link', '- One\n- [[Budget]]'],
    ['the only bullet, holding a wiki link', '- [[Budget]]'],
    ['a task that holds only a wiki link', '- [ ] One\n- [ ] [[Budget]]'],
  ])('goes below the list from %s', (_name, markdown) => {
    const live = open(markdown);
    live.commands.focus('end');
    insertEmptyTable(live);
    expect(blocks(live)[1]).toBe('table');
    expect(caretCell(live)).toBe('tableHeader');
    expect(tiptapToMarkdown(live.getHTML()).startsWith(`${markdown}\n\n|`)).toBe(true);
  });

  it('takes the place of the empty bullet Enter left behind', () => {
    const live = open('- One');
    live.chain().focus('end').splitListItem('listItem').run();
    insertEmptyTable(live);
    live.commands.insertContent('Item');
    expect(tiptapToMarkdown(live.getHTML())).toMatch(/^- One\n\n\| Item \|/);
  });

  it('replaces a list that is only an empty bullet', () => {
    const live = open('Intro\n\n- ');
    live.commands.focus('end');
    insertEmptyTable(live);
    expect(blocks(live).slice(0, 2)).toEqual(['paragraph', 'table']);
  });

  it('goes below the table from inside a cell', () => {
    const live = open(TABLE.join('\n'));
    live.commands.setTextSelection(4);
    insertEmptyTable(live);
    expect(blocks(live).slice(0, 2)).toEqual(['table', 'table']);
  });

  it('is undone in one step', () => {
    const live = open('- One');
    live.chain().focus('end').splitListItem('listItem').run();
    const before = live.getJSON();
    insertEmptyTable(live);
    live.commands.undo();
    expect(live.getJSON()).toEqual(before);
  });
});
