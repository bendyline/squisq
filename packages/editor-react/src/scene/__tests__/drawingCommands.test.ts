import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { HeadingWithTemplate } from '../../TemplateAnnotation';
import { markdownToTiptap, tiptapToMarkdown } from '../../tiptapBridge';
import {
  removeConnector,
  removeShapes,
  renameShape,
  retargetConnector,
  setConnectorStyle,
  setShapeParams,
} from '../commands/drawingCommands';

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

/** An editor whose document is one drawing, its heading at position 0. */
function drawing(...lines: string[]): Editor {
  editor = new Editor({
    extensions: [StarterKit.configure({ heading: false }), HeadingWithTemplate],
    content: markdownToTiptap(lines.join('\n\n')),
  });
  return editor;
}

const children = (e: Editor) =>
  tiptapToMarkdown(e.getHTML())
    .trim()
    .split(/\n{2,}/)
    .slice(1)
    .map((block) => block.replace(/^(#+) +/, '$1 '));

describe('renameShape', () => {
  it('keeps the connectors of a shape that is named only by its label', () => {
    const e = drawing(
      '## App {[drawing]}',
      '### Web {[rectangle x=0 y=0]}',
      '### Store {[cylinder x=300 y=0]}',
      '### {[arrow from=web to=store]}',
    );
    renameShape(e, 0, 'web', 'Front end');
    expect(children(e)).toEqual([
      '### Front end {#web} {[rectangle x=0 y=0]}',
      '### Store {[cylinder x=300 y=0]}',
      '### {[arrow from=web to=store]}',
    ]);
  });

  it('writes no id when nothing refers to the shape', () => {
    const e = drawing('## App {[drawing]}', '### Web {[rectangle x=0 y=0]}');
    renameShape(e, 0, 'web', 'Front end');
    expect(children(e)).toEqual(['### Front end {[rectangle x=0 y=0]}']);
  });

  it('clears a label', () => {
    const e = drawing('## App {[drawing]}', '### Web {#web} {[rectangle x=0 y=0]}');
    renameShape(e, 0, 'web', '');
    expect(children(e)).toEqual(['### {#web} {[rectangle x=0 y=0]}']);
  });
});

describe('connections written as connectsTo=', () => {
  const A = '### A {#a x=100 y=50 connectsTo=b,c:reads} {[rect]}';
  const B = '### B {#b} {[rect]}';
  const C = '### C {[rect connectsTo=a]}';

  it.each<[string, (e: Editor) => boolean, string[]]>([
    [
      'removes one of two',
      (e) => removeConnector(e, 0, 'a->b'),
      ['### A {#a x=100 y=50 connectsTo=c:reads} {[rect]}', B, C],
    ],
    [
      'removes the last one, also from the tag',
      (e) => removeConnector(e, 0, 'c->a'),
      [A, B, '### C {[rect]}'],
    ],
    [
      'moves the end of one',
      (e) => retargetConnector(e, 0, 'c->a', 'to', 'b'),
      [A, B, '### C {[rect connectsTo=b]}'],
    ],
    [
      'moves the start of one',
      (e) => retargetConnector(e, 0, 'a->c:reads', 'from', 'b'),
      ['### A {#a x=100 y=50 connectsTo=b} {[rect]}', '### B {#b connectsTo=c:reads} {[rect]}', C],
    ],
    [
      'styles one through its shape, where the drawing reads it',
      (e) => setConnectorStyle(e, 0, 'c->a', { lineStyle: 'dashed' }),
      [A, B, '### C {[rect connectsTo=a lineStyle=dashed]}'],
    ],
    [
      'takes a line style in place of a dash pattern of its own',
      (e) => {
        setShapeParams(e, 0, 'c', { dasharray: '8 6' });
        setConnectorStyle(e, 0, 'c->a', { endStyle: 'circle' });
        expect(children(e)[2]).toContain('dasharray="8 6"');
        return setConnectorStyle(e, 0, 'c->a', { lineStyle: 'dotted' });
      },
      [A, B, '### C {[rect connectsTo=a endStyle=circle lineStyle=dotted]}'],
    ],
    [
      'goes with the shape it points at',
      (e) => removeShapes(e, 0, ['b']),
      ['### A {#a x=100 y=50 connectsTo=c:reads} {[rect]}', C],
    ],
    [
      'keeps finding a shape that is renamed',
      (e) => renameShape(e, 0, 'c', 'Cache'),
      [A, B, '### Cache {#c} {[rect connectsTo=a]}'],
    ],
  ])('%s', (_name, edit, expected) => {
    const e = drawing('## App {[drawing]}', A, B, C);
    expect(edit(e)).toBe(true);
    expect(children(e)).toEqual(expected);
  });
});

describe('retargetConnector', () => {
  it('refuses a move that would hide the connector behind an identical one', () => {
    const lines = [
      '### A {#a} {[rectangle x=0 y=0]}',
      '### B {#b} {[rectangle x=300 y=0]}',
      '### C {#c} {[rectangle x=600 y=0]}',
      '### {#e1} {[arrow from=a to=b]}',
      '### {#e2} {[arrow from=a to=c]}',
    ];
    const e = drawing('## App {[drawing]}', ...lines);
    expect(retargetConnector(e, 0, 'e2', 'to', 'b')).toBe(false);
    expect(children(e)).toEqual(lines);
    expect(retargetConnector(e, 0, 'e2', 'from', 'b')).toBe(true);
  });
});
