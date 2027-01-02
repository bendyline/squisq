/**
 * Markdown opened in the Write view, edited there and saved: the bridge's HTML
 * goes through a Tiptap editor with the Write view's own nodes, because a node
 * that does not parse the bridge's markup loses content no string test sees.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { parseMarkdown, type MarkdownNode } from '@bendyline/squisq/markdown';
import { AlertExtension } from '../alerts/AlertExtension';
import { buildSceneTextExtensions } from '../scene/text/sceneTiptap';
import { ImageWithMediaProvider } from '../ImageNodeView';
import { InlineIcon } from '../InlineIcon';
import { MarkdownEscape } from '../MarkdownEscape';
import { buildMentionExtension } from '../MentionExtension';
import { createSourceBaseline, preserveSource } from '../sourcePreservation';
import { HeadingWithTemplate } from '../TemplateAnnotation';
import { AlignedTableCell, AlignedTableHeader } from '../tiptap/alignedTableCells';
import { CodeFenceSource } from '../tiptap/codeFenceSource';
import { ListDelimiter } from '../tiptap/listDelimiter';
import { MarkedCodeStarterKit } from '../tiptap/markedInlineCode';
import { TiptapAudio } from '../tiptap/TiptapAudio';
import { TiptapVideo } from '../tiptap/TiptapVideo';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';
import { Subscript, Superscript } from '../VerticalAlign';
import { WikiLink } from '../WikiLink';
import { LinkWithTitle } from '../WysiwygEditor';

const extensions = [
  MarkedCodeStarterKit.configure({ heading: false }),
  HeadingWithTemplate.configure({ levels: [1, 2, 3, 4, 5, 6] }),
  CodeFenceSource,
  ListDelimiter,
  AlertExtension,
  Superscript,
  Subscript,
  MarkdownEscape,
  Table,
  TableRow,
  AlignedTableCell,
  AlignedTableHeader,
  TaskList,
  TaskItem.configure({ nested: true }),
  LinkWithTitle.configure({ openOnClick: false }),
  ImageWithMediaProvider.configure({ inline: false }),
  TiptapVideo,
  TiptapAudio,
  buildMentionExtension(() => null),
  InlineIcon,
  WikiLink.configure({ getSupport: () => null }),
];

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function openHtml(html: string): Editor {
  editor?.destroy();
  editor = new Editor({ extensions, content: html });
  return editor;
}
const open = (markdown: string) => openHtml(markdownToTiptap(markdown));
const markdownOf = (live: Editor) => tiptapToMarkdown(live.getHTML()).trimEnd();
/** Open in Write, then write every block back out. */
const save = (markdown: string) => markdownOf(open(markdown));

/** Open, change the document, and save as the Write view does: only the edit is rewritten. */
function edit(markdown: string, change: (live: Editor) => void): string {
  const live = open(markdown);
  const baseline = createSourceBaseline(markdown, tiptapToMarkdown(live.getHTML()));
  change(live);
  return preserveSource(baseline, tiptapToMarkdown(live.getHTML())).trimEnd();
}

function nodesOf(live: Editor, type: string): Array<{ node: ProseMirrorNode; pos: number }> {
  const found: Array<{ node: ProseMirrorNode; pos: number }> = [];
  live.state.doc.descendants((node, pos) => {
    if (node.type.name === type) found.push({ node, pos });
  });
  return found;
}

/** Type at the end of the text node that contains `text`. */
const typeAfter = (text: string, typed: string) => (live: Editor) => {
  let target = -1;
  live.state.doc.descendants((node, pos) => {
    if (target < 0 && node.isText && node.text?.includes(text)) target = pos + node.nodeSize;
  });
  expect(target).toBeGreaterThan(0);
  live.view.dispatch(live.state.tr.insertText(typed, target));
};

/** Change attributes of the first node of a type, as its controls do. */
const setOn = (type: string, attrs: Record<string, unknown>) => (live: Editor) => {
  const { node, pos } = nodesOf(live, type)[0]!;
  live.view.dispatch(live.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
};

/** What core reads: block types and text, without positions. */
function shape(markdown: string): string {
  const walk = (node: MarkdownNode): string => {
    const children = 'children' in node ? ((node.children ?? []) as MarkdownNode[]) : [];
    const own = 'value' in node ? JSON.stringify(node.value) : 'url' in node ? node.url : '';
    return `${node.type}${own ? `<${own}>` : ''}${children.length ? `(${children.map(walk).join(' ')})` : ''}`;
  };
  return parseMarkdown(markdown).children.map(walk).join('\n');
}

describe('mentions', () => {
  it('load as mention nodes and keep their target when the line is edited', () => {
    const markdown = 'Hey @[Leo](person:leo), look';
    expect(nodesOf(open(markdown), 'mention')[0]?.node.attrs).toMatchObject({
      id: 'leo',
      label: 'Leo',
      kind: 'person',
    });
    expect(edit(markdown, typeAfter('look', '!'))).toBe('Hey @[Leo](person:leo), look!');
  });
});

describe('images', () => {
  it.each([
    ['a path with parentheses and a space', 'See ![s](<shot (1).png>) here', 'shot (1).png', null],
    ['balanced parentheses', 'See ![s](shot(1).png) here', 'shot(1).png', null],
    ['an unbalanced parenthesis', 'See ![s](<d/1) pic.png>) here', 'd/1) pic.png', null],
    ['a title', 'Text ![s](logo.png "Our logo") more', 'logo.png', 'Our logo'],
    ['a title with a parenthesis', 'Text ![s](logo.png "1) logo") more', 'logo.png', '1) logo'],
    ['a title, alone on its line', '![s](foo.png "Title")', 'foo.png', 'Title'],
    ['an escaped path', '![s](media/my\\_shot\\(1\\).png)', 'media/my_shot(1).png', null],
  ])('keep %s', (_name, markdown, src, title) => {
    const image = nodesOf(open(markdown), 'image')[0]!;
    expect(image.node.attrs).toMatchObject({ src, title, alt: 's' });
    const written = tiptapToMarkdown(markdownToTiptap(markdown));
    expect(shape(written)).toBe(shape(markdown));
    expect(nodesOf(open(save(markdown)), 'image')[0]!.node.attrs).toEqual(image.node.attrs);
  });

  it.each([
    ['on its own line', 'Before.\n\n[![CI](ci.svg)](https://x.test/ci "Build")\n\nAfter.'],
    ['with a title of its own', '[![CI](ci.svg "Status")](https://x.test/ci "The \\"build\\"")'],
    ['in a bullet', '- one\n- [![CI](ci.svg)](https://x.test/ci "Build")'],
    ['in a quote', '> [![CI](ci.svg)](https://x.test/ci "Build")'],
    ['in a table cell', '| h |\n| --- |\n| [![CI](ci.svg)](https://x.test/ci "Build") |'],
    ['resized', '[<img alt="CI" src="ci.svg" width="40">](https://x.test/ci "Build")'],
  ])('keep the title of the link around them %s', (_name, markdown) => {
    expect(save(markdown)).toBe(markdown);
    expect(tiptapToMarkdown(markdownToTiptap(markdown)).trimEnd()).toBe(markdown);
  });

  it('keep their path when the text beside them is edited', () => {
    expect(edit('- see ![s](<shot (1).png> "T")', typeAfter('see', ' it'))).toBe(
      '- see it ![s](<shot (1).png> "T")',
    );
  });

  it('stay separate when several share a line, and leave no empty lines behind', () => {
    const markdown = 'Trip\n\n![a](a.png) ![b](b.png "B") [![c](c.png)](https://c.test)\n\nEnd';
    const live = open(markdown);
    expect(live.state.doc.content.content.map((node) => node.type.name)).toEqual([
      'paragraph',
      'image',
      'image',
      'image',
      'paragraph',
    ]);
    expect(edit(markdown, typeAfter('End', '!'))).toBe(`${markdown}!`);
    expect(edit(markdown, setOn('image', { width: 100, height: 50 }))).toContain(
      '<img alt="a" src="a.png" width="100" height="50"> ![b](b.png "B") [![c](c.png)](https://c.test)',
    );
    expect(
      nodesOf(open('![a](x.png) and ![b](y.png)'), 'image').map((i) => i.node.attrs.src),
    ).toEqual(['x.png', 'y.png']);
  });

  it('keep their own links when several share a line, whatever their form', () => {
    const [a, b] = [
      '[<img alt="A" src="a.png" width="420" height="219">](https://x.test/a)',
      '[<img alt="B" src="b.png" width="420">](https://x.test/b "B")',
    ];
    for (const row of [a + b, `${a} ${b}`, `${b} ![c](c.png)${a}`, `> ${a} ${b}`]) {
      const images = nodesOf(open(row), 'image').map(({ node }) => node.attrs);
      expect(images.map(({ href }) => href ?? '')).toEqual(
        [...row.matchAll(/x\.test\/\w|!\[c\]/g)].map(([at]) =>
          at === '![c]' ? '' : `https://${at}`,
        ),
      );
      expect(save(row)).toBe(row);
    }
  });

  it('start a line of their own once the image before them is gone', () => {
    const removeFirst = (live: Editor) => {
      const { node, pos } = nodesOf(live, 'image')[0]!;
      live.view.dispatch(live.state.tr.delete(pos, pos + node.nodeSize));
    };
    expect(edit('One\n\n![a](a.png) ![b](b.png)', removeFirst)).toBe('One\n\n![b](b.png)');
  });

  it.each([
    ['a reference link', '[<img alt="npm" src="https://x.test/n_v.svg" height="20">][npm-url]'],
    ['a reference link in a bullet', '- [<img alt="npm" src="n.svg" height="20">][npm-url]\n- b'],
    [
      'a reference link around Markdown',
      '[![Build \\[1\\]](https://x.test/b.svg "T")][travis] now',
    ],
    ['a line of text', 'Press <img alt="Go" src="go.png" width="16"> to start'],
    ['a heading', '# Tool <img alt="logo" src="logo.svg" width="90">'],
    [
      'a <picture>',
      '<a href="https://x.test"><picture><source srcset="dark.svg"><img alt="Tiers" src="light.svg"></picture></a>',
    ],
  ])('stay as written inside %s, which the editor cannot show', (_name, markdown) => {
    expect(save(markdown)).toBe(markdown);
    expect(nodesOf(open(markdown), 'image')).toHaveLength(0);
  });

  it('keep a bare `&` in the address and the description when resized', () => {
    expect(edit('![Drag & drop](a.png?x=1&copy=2)', setOn('image', { width: 10 }))).toBe(
      '<img alt="Drag & drop" src="a.png?x=1&copy=2" width="10">',
    );
    const entity = '<img alt="&amp;lt; &lt;b&gt;" src="a.png" width="10">';
    expect(save(entity)).toBe(entity);
  });

  it.each([
    [
      'a bullet',
      '- [![a](b.png)](https://x.test)',
      '- [<img alt="a" src="b.png" width="10">](https://x.test)',
    ],
    [
      'a table cell',
      '| h | z |\n| --- | --- |\n| [![a](b.png)](https://x.test) | y |',
      '| h | z |\n| --- | --- |\n| [<img alt="a" src="b.png" width="10">](https://x.test) | y |',
    ],
    [
      'a paragraph of its own',
      '[![a](b.png)](<my file.zip>)',
      '[<img alt="a" src="b.png" width="10">](<my file.zip>)',
    ],
  ])('keep their link when resized in %s', (_name, markdown, saved) => {
    const resize = setOn('image', { width: 10 });
    expect(edit(markdown, resize)).toBe(saved);
    expect(nodesOf(open(saved), 'image')[0]!.node.attrs).toMatchObject({
      src: 'b.png',
      width: 10,
      href: markdown.includes('my file') ? 'my file.zip' : 'https://x.test',
    });
  });
});

describe('links', () => {
  it.each([
    ['[1) intro.pdf](<doc_files/1) intro.pdf>) end', 'doc_files/1) intro.pdf', null],
    ['[my (draft.zip](<doc_files/my (draft.zip>) end', 'doc_files/my (draft.zip', null],
    ['[t](http://x.com "smile :)") end', 'http://x.com', 'smile :)'],
    ['[t](http://x.com "open (") end', 'http://x.com', 'open ('],
    ['[t](docs/my\\_file.md) end', 'docs/my_file.md', null],
    ['[t](a\\\\_b.md) end', 'a\\_b.md', null],
    ['[t](<a\\>b c.md>) end', 'a>b c.md', null],
  ])('%s reads as core reads it, and is written back as the same link', (markdown, href, title) => {
    const live = open(markdown);
    const link = nodesOf(live, 'text')[0]!.node.marks.find((mark) => mark.type.name === 'link');
    expect(link?.attrs).toMatchObject({ href, title });
    expect(live.state.doc.textContent).toMatch(/ end$/);
    expect(shape(save(markdown))).toBe(shape(markdown));
  });
});

describe('backticks and tags inside a link or image', () => {
  it.each([
    ['a link title', '- [home](https://x.test "Returns `true` if `a` is") | x'],
    ['the title of a link around code', '[`a`](https://x.test "Not `b`") end'],
    ['a tag in a title', '[t](https://x.test "a <br> <sup>2</sup> {[github]}") end'],
    ['an image description and title', '![Run `npm i`](a.png "Run `npm`")'],
  ])('%s stay as written', (_name, markdown) => {
    expect(save(markdown)).toBe(markdown);
  });

  it('are plain characters to the editor', () => {
    const image = nodesOf(open('![Run `npm i`](a.png "Run `npm`")'), 'image')[0]!;
    expect(image.node.attrs).toMatchObject({ alt: 'Run `npm i`', title: 'Run `npm`' });
    const superscript = 'x <sup>[1](#x "See `a`")</sup>';
    expect(tiptapToMarkdown(markdownToTiptap(superscript)).trimEnd()).toBe(superscript);
  });
});

describe('video and audio with a nested <source>', () => {
  const CLIP =
    '<video controls>\n  <source src="clip.mp4" type="video/mp4">\n  Your browser cannot play this.\n</video>';

  it.each([
    ['on one line', '<video controls><source src="clip.mp4" type="video/mp4"></video>'],
    ['over several lines', CLIP],
    ['over several lines, in a bullet', `- Watch\n\n${CLIP.replace(/^/gm, '  ')}\n- Next`],
  ])('%s keeps its file and everything after it', (_name, clip) => {
    const markdown = `Intro\n\n${clip}\n\nText after\n\n## More`;
    expect(nodesOf(open(markdown), 'video')[0]!.node.attrs.src).toBe('clip.mp4');
    expect(edit(markdown, setOn('video', { placement: 'overlay' }))).toBe(
      markdown.replace('<video controls', '<video controls data-squisq-video-placement="overlay"'),
    );
  });

  it('keeps an audio clip’s sources too, and a changed file wins over them', () => {
    const markdown = '<audio controls><source src="a.ogg"><source src="a.mp3"></audio>';
    expect(save(markdown)).toBe(markdown);
    expect(edit(markdown, setOn('audio', { src: 'b.mp3' }))).toBe(
      markdown.replace('<audio', '<audio src="b.mp3"'),
    );
  });

  it('does not let an unclosed tag take the rest of the document', () => {
    for (const tag of ['<video src="a.mp4" controls>', '<video controls>']) {
      const live = open(`${tag}\n\nText after\n\n## More`);
      expect(live.state.doc.lastChild?.type.name).toBe('heading');
      expect(live.state.doc.textContent).toContain('Text after');
      expect(markdownOf(live)).toContain(tag);
    }
  });

  it('takes `controls` from the attribute, not from the file name', () => {
    const markdown = '<video src="video/flight-controls.mp4"></video>';
    expect(edit(markdown, setOn('video', { width: 300 }))).toBe(
      '<video src="video/flight-controls.mp4" width="300"></video>',
    );
  });

  it('survives being moved into a table cell', () => {
    const live = open('| a | z |\n| --- | --- |\n| b | y |');
    const cell = nodesOf(live, 'tableCell')[0]!;
    const video = live.schema.nodes.video!.create({ src: 'v.mp4', controls: true });
    live.view.dispatch(live.state.tr.insert(cell.pos + cell.node.nodeSize - 1, video));
    const saved = markdownOf(live);
    expect(nodesOf(open(saved), 'video')[0]?.node.attrs.src).toBe('v.mp4');
    expect(save(saved)).toBe(saved);
  });
});

describe('blocks inside a list item', () => {
  it.each([
    ['code', '- item\n  ```js\n  const a = 1;\n\n    b();\n  ```\n- second\n\nafter **bold**'],
    [
      'code in numbered steps',
      '1. Install\n   ```bash\n   npm i\n   ```\n2. Run\n   ~~~\n   go\n   ~~~',
    ],
    ['code in a nested item', '- a\n  - b\n    ```\n    x `y\n    z` {\n    ```\n  - c'],
    ['a quote', '- a\n\n  > q\n  > r\n- b'],
    ['a second paragraph', '- a\n\n  b\n- c'],
    ['a second paragraph and a list', '- a\n\n  b\n  - c\n- d'],
    ['a heading and a rule', '- a\n\n  ## h\n\n  ---\n\n  end'],
    ['blocks after a nested list', '1. a\n   - b\n\n   c\n   ```\n   d\n   ```\n2. e'],
    ['blocks in a task', '- [ ] a\n\n  > q\n\n  ```\n  x\n  ```\n- [x] b'],
    ['a video', '- a\n\n  <video src="v.mp4" controls></video>\n- b'],
    ['audio in numbered steps', '1. a\n\n   <audio src="n.mp3" controls></audio>\n2. b'],
  ])('%s is saved as written', (_name, markdown) => {
    expect(save(markdown)).toBe(markdown);
    expect(open(markdown).state.doc.childCount).toBe(
      markdown.includes('after') && markdown.includes('bold') ? 2 : 1,
    );
  });

  it.each([
    ['a sub-list after a blank line', '1. one\n\n   - x\n\n2. two\n\nafter'],
    ['a loose sub-list', '- a\n\n  - b\n\n  - c'],
    ['a paragraph, then a sub-list', '- a\n\n  b\n\n  - c'],
    ['a blank line before code', '1. a\n\n   ```js\n   x\n   ```\n\n2. b'],
    ['wide markers', '-   a\n\n    b\n\n    - c'],
    ['indented code', '- a\n\n      code\n        more'],
    ['a quote under the text', '- a\n  > q\n- b'],
    ['a fence on the marker’s line', '- ```js\n  x\n  ```\n- b'],
    ['a list on the marker’s line', '- - a\n  - b\n- c'],
    ['a wrapped line', '- Founded in\n  1984.\n- one\n  two **three\n  four**'],
    ['a hard break', '- a  \n  b'],
  ])('%s keeps the structure core reads', (_name, markdown) => {
    const flat = (source: string) => shape(source).replace(/\\n/g, ' ');
    expect(flat(save(markdown))).toBe(flat(markdown));
  });

  it('keeps a sub-list nested when one of its items is edited', () => {
    expect(edit('1. one\n\n   - x\n\n2. two', typeAfter('x', '!'))).toMatch(/^1\. one\n+ {3}- x!/);
    expect(edit('- a\n\n  b\n\n  - c', typeAfter('c', '!'))).toMatch(/\n {2}- c!$/);
  });

  it('shows a wrapped line as part of the bullet', () => {
    const live = open('- Founded in\n  1984.');
    expect(live.getText().trim()).toBe('Founded in 1984.');
    expect(nodesOf(live, 'orderedList')).toHaveLength(0);
  });

  it('writes a quote or code the editor put there as its own block', () => {
    const saved = markdownOf(
      openHtml(
        '<ol><li><p>Install:</p><pre><code>npm i tool\n# start it\nif (a) {\n    run *all*\n}</code></pre></li>' +
          '<li><p>a</p><blockquote><p>q</p></blockquote></li></ol>',
      ),
    );
    expect(shape(saved)).toBe(
      'list(listItem(paragraph(text<"Install:">) code<"npm i tool\\n# start it\\nif (a) {\\n    run *all*\\n}">) ' +
        'listItem(paragraph(text<"a">) blockquote(paragraph(text<"q">))))',
    );
  });

  it.each([
    ['a bullet', '<ul><li><p>One</p></li><li><p></p><p>Three</p></li></ul>', '- One\n- Three'],
    ['the first bullet', '<ul><li><p></p><p>Three</p></li></ul>', '- Three'],
    ['a number', '<ol><li><p>One</p></li><li><p></p><p>Three</p></li></ol>', '1. One\n2. Three'],
    [
      'a task',
      '<ul data-type="taskList"><li data-type="taskItem"><p>One</p></li>' +
        '<li data-type="taskItem" data-checked="true"><p></p><p>Three</p></li></ul>',
      '- [ ] One\n- [x] Three',
    ],
  ])('keeps the marker of %s whose first paragraph is empty', (_name, html, saved) => {
    expect(markdownOf(openHtml(html))).toBe(saved);
  });
});

describe('empty bullets', () => {
  it.each([
    ['a heading', '# Notes\n- \n- \n- '],
    ['a rule', 'a\n\n---\n- \n- Two'],
    ['a code block', '```\nx\n```\n- \n- Two'],
    ['a quote', '> q\n- \n- Two'],
    ['a table', '| a |\n| --- |\n| b |\n- \n- Two'],
  ])('directly under %s are a list', (_name, markdown) => {
    expect(open(markdown).state.doc.lastChild?.type.name).toBe('bulletList');
    expect(shape(save(markdown))).toBe(shape(markdown));
  });
});

describe('thematic breaks', () => {
  it.each(['* * *', '- - -', '_ _ _', '----', '*****', '-  -  -', '> * * *'])('%s', (rule) => {
    const live = open(`a\n\n${rule}\n\nb`);
    expect(nodesOf(live, 'horizontalRule')).toHaveLength(1);
    expect(shape(markdownOf(live))).toBe(shape(`a\n\n${rule}\n\nb`));
  });
});

describe('quotes', () => {
  it('are read without a space after the marker, and with up to three before it', () => {
    for (const markdown of ['>one\n>two\n>three', ' > one\n > two\n > three']) {
      const live = open(markdown);
      expect(nodesOf(live, 'blockquote')).toHaveLength(1);
      expect(live.getText().trim()).toBe('one\n\ntwo\n\nthree');
      const saved = edit(markdown, typeAfter('two', '!'));
      expect(nodesOf(open(saved), 'blockquote')).toHaveLength(1);
      expect(shape(saved)).toBe(shape(markdown.replace('two', 'two!')));
    }
  });

  it('keep a picture and the text around it', () => {
    const markdown = '> one\n> ![x](y.png)\n> two\n>\n> ---\n>\n> three';
    expect(save(markdown)).toBe(markdown);
  });

  it('keep a code sample that itself shows a fence', () => {
    const markdown = '> ```\n> ```js\n> code\n> ```\n> after';
    const live = open(markdown);
    expect(nodesOf(live, 'codeBlock').map(({ node }) => node.textContent)).toEqual(['```js\ncode']);
    expect(shape(markdownOf(live))).toBe(shape(markdown));
  });
});

describe('text that only looks like Markdown', () => {
  it.each([
    '- not a list',
    '+ not a list',
    '* not a list',
    '1. not a list',
    '> not a quote',
    '>not a quote',
    '---',
    '* * *',
    '-',
    '```js',
    '~~~',
    '# not a heading',
  ])('%s stays a paragraph wherever it is saved', (text) => {
    const paragraph = (live: Editor) =>
      live.state.schema.node('paragraph', null, live.schema.text(text));
    for (const wrap of [
      (p: string) => `<p>before</p>${p}<p>after</p>`,
      (p: string) => `<blockquote>${p}</blockquote>`,
      (p: string) => `<ul><li>${p}</li><li><p>next</p></li></ul>`,
      (p: string) => `<ul><li><p>first</p>${p}</li></ul>`,
    ]) {
      const live = openHtml(wrap('<p>@@</p>'));
      const { pos, node } = nodesOf(live, 'paragraph').find(
        ({ node: p }) => p.textContent === '@@',
      )!;
      live.view.dispatch(live.state.tr.replaceWith(pos, pos + node.nodeSize, paragraph(live)));
      const before = live.state.doc.toString();
      const saved = markdownOf(live);
      expect(shape(saved)).toContain(`paragraph(text<${JSON.stringify(text)}>)`);
      const again = open(saved);
      expect(again.state.doc.textContent).toBe(live.state.doc.textContent);
      expect(again.state.doc.childCount).toBe(live.state.doc.childCount);
      expect(before).toContain('paragraph');
      expect(markdownOf(again)).toBe(saved);
    }
  });

  it('is escaped after a line break too', () => {
    expect(tiptapToMarkdown('<p>Notes:<br>- a</p>')).toBe('Notes:  \n\\- a\n');
    expect(shape(tiptapToMarkdown('<p>Notes:<br>==</p>'))).toBe(
      'paragraph(text<"Notes:"> break text<"==">)',
    );
  });

  it.each([
    '1) one\n\n2) two',
    '| a | b',
    '-5 degrees',
    '1984.',
    '2 * 3',
    '-- Ada',
    '#tag',
    '\\- a',
  ])('%s is written as it was', (markdown) => {
    expect(save(markdown)).toBe(markdown);
  });
});

describe('attribute values that hold markup characters', () => {
  it('survive where the DOM writes them unescaped', () => {
    expect(edit('## Big {[statHighlight stat=">50%"]}', typeAfter('Big', 'ger'))).toBe(
      '## Bigger {[statHighlight stat=">50%"]}',
    );
    expect(edit('![a > b](a.png)', setOn('image', { alt: 'a > c' }))).toBe('![a > c](a.png)');
    expect(edit('- ![a > b](a.png) x', typeAfter('x', 'y'))).toContain('![a > b](a.png)');
  });
});

/** A key typed at the caret, seen by the input rules first as in a browser. */
const type = (live: Editor, text: string) => {
  const { from, to } = live.state.selection;
  const { view } = live;
  const insert = () => live.state.tr.insertText(text);
  const handled = view.someProp('handleTextInput', (rule) => rule(view, from, to, text, insert));
  if (!handled) view.dispatch(insert());
};

describe('headings and numbered lists in every spelling', () => {
  /** What the Write view and the parser of every other view make of `markdown`. */
  const kinds = (markdown: string) => {
    const seen: string[] = [];
    open(markdown).state.doc.descendants((node) => {
      if (node.type.name === 'heading') seen.push(`h${node.attrs.level}`);
      if (node.type.name === 'orderedList') seen.push(`${node.attrs.start}:${node.childCount}`);
    });
    const parsed: string[] = [];
    const walk = (node: MarkdownNode) => {
      if (node.type === 'heading') parsed.push(`h${node.depth}`);
      if (node.type === 'list' && node.ordered)
        parsed.push(`${node.start}:${node.children.length}`);
      if ('children' in node) (node.children as MarkdownNode[]).forEach(walk);
    };
    walk(parseMarkdown(markdown));
    return { seen, parsed };
  };

  it.each([
    ['an empty heading', 'Words\n\n##\n\nMore', ['h2']],
    ['an empty heading right under words', 'Words\n###  \nMore', ['h3']],
    ['indented headings', ' # One\n\n  ## Two\n   ### Three\n\n    # code', ['h1', 'h2', 'h3']],
    ['headings in a list item', '- ##\n- a\n\n   ## In', ['h2', 'h2']],
    ['a heading in a quote', '> ##\n>\n>  # In', ['h2', 'h1']],
    ['a tag, which is no heading', '#tag\n\n#######', []],
    ['a list', '1) one\n2) two\n   - inner\n3) three', ['1:3']],
    ['a list that starts late', '7) one\n8) two', ['7:2']],
    ['a list in a list', '- a\n  1) b\n  2) c\n- 1) d', ['1:2', '1:1']],
    ['two lists', '1. one\n2. two\n1) three', ['1:2', '1:1']],
    ['a list under words', 'Words\n1) one\n2) two', ['1:2']],
    ['numbers in the middle of words', 'Words (a or\n2) b) and\n1984. More', []],
    ['the same in a quote', '> Words (a or\n> 2) b) and\n> 1984. More', []],
    ['the same under an alert', '> [!NOTE]\n> 2) b\n> 3) c', []],
    ['a list in a quote', '> Words\n>\n> 2) b\n> 3) c', ['2:2']],
    ['a number that is too long', '1234567890) one', []],
  ])('agree with the parser: %s', (_name, markdown, expected) => {
    const { seen, parsed } = kinds(markdown);
    expect(parsed).toEqual(expected);
    expect(seen).toEqual(expected);
    expect(kinds(save(markdown)).parsed).toEqual(expected);
  });

  it('are written back as they were', () => {
    for (const markdown of [
      '# One\n\n##\n\nWords',
      '## {[map]}',
      '1) one\n2) two\n   - inner\n3) three',
      '1. one\n2. two\n\n1) three',
      '- a\n  1) b\n  2) c',
      '> [!NOTE]\n> 1) one\n> 2) two',
    ]) {
      expect(save(markdown)).toBe(markdown);
    }
  });

  it('keep their spelling when something in them changes', () => {
    const list = '1)  one\n2)  two\n\nWords\n\n5) five\n6) six';
    expect(edit(list, typeAfter('six', '!'))).toBe(list.replace('six', 'six!'));
    expect(edit(list, typeAfter('two', '!'))).toBe(
      list.replace('1)  one\n2)  two', '1) one\n2) two!'),
    );
    const set = '  ## In\n\n##\n\nWords';
    expect(edit(set, typeAfter('Words', '!'))).toBe(set.replace('Words', 'Words!'));
    const wrapped = 'Words (a or\n2) b).\n\nMore';
    expect(edit(wrapped, typeAfter('More', '!'))).toBe(wrapped.replace('More', 'More!'));
  });

  it('stay a list behind words and quotes', () => {
    const late = '<ol start="9"><li><p>nine</p></li></ol>';
    for (const html of [
      `<blockquote><p>Words</p>${late}</blockquote>`,
      `<blockquote><p>Words</p></blockquote><blockquote>${late}</blockquote>`,
    ]) {
      const written = markdownOf(openHtml(html));
      expect(kinds(written)).toEqual({ seen: ['9:1'], parsed: ['9:1'] });
      expect(save(written)).toBe(written);
    }
  });

  it('make a list as they are typed', () => {
    const live = open('');
    for (const key of '1) one') type(live, key);
    live.commands.splitListItem('listItem');
    for (const key of 'two') type(live, key);
    expect(markdownOf(live)).toBe('1) one\n2) two');
  });

  it('keep words that only look like a list as words', () => {
    const live = openHtml('<p>1) one</p>');
    expect(markdownOf(live)).toBe('1\\) one');
    expect(kinds(markdownOf(live))).toEqual({ seen: [], parsed: [] });
    expect(open(markdownOf(live)).getText()).toBe('1) one');
  });
});

describe('inline code inside other marks', () => {
  it('stays the innermost mark in whatever order they were applied', () => {
    const live = open('word');
    live.chain().selectAll().toggleCode().toggleItalic().toggleBold().run();
    live.commands.setLink({ href: 'a.md' });
    expect(markdownOf(live)).toBe('[***`word`***](a.md)');
    live.chain().selectAll().toggleCode().run();
    expect(markdownOf(live)).toBe('[***word***](a.md)');
  });

  it.each(['inline', 'block'] as const)('survives in %s text on the canvas', (level) => {
    const markdown = 'See [`x`](a.md) and **`y`**';
    const live = new Editor({
      extensions: buildSceneTextExtensions(level),
      content: markdownToTiptap(markdown),
    });
    expect(markdownOf(live)).toBe(markdown);
    live.destroy();
  });

  it('drops the escape of a character that becomes code', () => {
    const live = open('costs \\$3');
    live.chain().selectAll().toggleCode().run();
    expect(markdownOf(live)).toBe('`costs $3`');
  });

  it('keeps `*` and addresses in code as typed or pasted', () => {
    const typed = open('`x *y` z');
    typed.commands.focus('end');
    type(typed, '*');
    expect(typed.getHTML()).toBe('<p><code>x *y</code> z*</p>');

    for (const pasted of ['a *b* c', '~~b~~', '__b__', 'https://x.test/a']) {
      const live = open('`xy`');
      live.commands.setTextSelection(2);
      live.view.pasteText(pasted, new Event('paste') as ClipboardEvent);
      expect(live.getHTML(), pasted).toBe(`<p><code>x${pasted}y</code></p>`);
    }
  });
});

describe('code spans that hold backticks', () => {
  it.each([
    ['one inside', 'Use ``a`b`` here'],
    ['a run at the start', 'An explicit ` ```mermaid ` fence'],
    ['one at each end', 'Call `` `x` `` now'],
    ['a longer run at each end', 'Print ` ``x`` ` twice'],
    ['runs of two lengths', 'Print ```a`b``c``` twice'],
    ['one, inside a link', 'See [``a`b``](x.md) for more'],
    ['beside a shorter span', 'Both ``a`b`` and `c` work'],
    ['a space before the first', 'As in `` `foo ${42}` → "foo 42"`` here'],
    ['and two spaces in a row', 'Print `a  b` and `c ` here'],
  ])('keep %s when their line is edited', (_name, markdown) => {
    const live = open(markdown);
    live.commands.insertContentAt(live.state.doc.content.size - 1, '!');
    expect(markdownOf(live)).toBe(`${markdown}!`);
  });

  it('are read as core reads them', () => {
    const code = (markdown: string) => {
      const found: string[] = [];
      open(markdown).state.doc.descendants((node) => {
        if (node.marks.some((mark) => mark.type.name === 'code')) found.push(node.text ?? '');
      });
      return found;
    };
    expect(code('Pad `` a`b `` and ` x ` off')).toEqual(['a`b', 'x']);
    expect(code('Wrapped ``a`b\nc`` span')).toEqual(['a`b c']);
    expect(code('> Wrapped ``a`b\n> c`` span')).toEqual(['a`b c']);
    expect(code('    ```\n    x\n    ```\n\nThen `y`')).toEqual(['y']);
    expect(code('An `` unclosed run, then `x`')).toEqual(['x']);
    expect(code('An escaped \\`` run`')).toEqual([' run']);
    expect(code('| h |\n| --- |\n| ``a`b`` |')).toEqual(['a`b']);
  });

  it('do not take in the table rows below a cell with two bare backticks', () => {
    const markdown = '| n | d |\n| --- | --- |\n| `a` | `` |\n| `b` | `x` |\n| `c` | `` |';
    expect(save(markdown)).toBe(markdown);
    expect(shape(save('An `` run\n' + markdown))).toContain('table(');
  });
});

describe('superscript', () => {
  it('keeps code and a wiki link beside a link', () => {
    for (const markdown of ['<sup>`a` [1](#x)</sup>', 'H<sub>[[Page]] [1](#x) `b`</sub>O']) {
      expect(tiptapToMarkdown(markdownToTiptap(markdown)).trimEnd()).toBe(markdown);
    }
  });
});

describe('page directives', () => {
  const markdown = [
    '::::section{pages=lower-roman start=1}',
    '',
    ':::columns-box{border="right bottom" widths="3 2"}',
    '**Harbor Commission**\\',
    '18 Quay Street',
    '',
    '+++',
    '',
    'Plan 7',
    ':::',
    '',
    '# Contents {.unnumbered}',
    '',
    '::toc{depth=2}',
    '',
    '::citations{group=kind}',
    '',
    '::::',
    '',
    '::page-break',
    '',
    '# Purpose {#purpose}',
    '',
    'It follows :cite[*Tidal Waters*]{#tidal kind=standard full="*Sampling in Tidal Waters*, 2nd ed."}.',
    '',
    'See section :ref{to=purpose show=number} on page :ref{to=purpose show=page}.',
    '',
    ':::signature{name="Ines Moreau" title="Head of Water Quality" date="Issued March 4"}',
    ':::',
  ].join('\n');

  const directivesOf = (source: string) => {
    const found: unknown[] = [];
    const visit = (node: MarkdownNode) => {
      if ('name' in node && node.type !== 'inlineIcon')
        found.push([node.type, node.name, node.attributes]);
      if ('children' in node) (node.children as MarkdownNode[]).forEach(visit);
    };
    visit(parseMarkdown(source));
    return found;
  };

  it('mean the same when every block is written back out', () => {
    expect(directivesOf(markdown)).toHaveLength(9);
    expect(directivesOf(save(markdown))).toEqual(directivesOf(markdown));
    expect(shape(save(markdown))).toBe(shape(markdown));
  });

  it('keep their source when the text inside them is edited', () => {
    expect(edit(markdown, typeAfter('18 Quay Street', ' West'))).toBe(
      markdown.replace('18 Quay Street', '18 Quay Street West'),
    );
  });
});
