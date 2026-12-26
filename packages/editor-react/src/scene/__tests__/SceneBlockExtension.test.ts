import { describe, expect, it } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import type { Editor } from '@tiptap/react';
import { findSceneHeadingPos, getHeadingKey, sceneHeadingKeys } from '../SceneBlockExtension';
import { textBoxBlocks } from '../textBoxBlocks';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    text: {},
    paragraph: { group: 'block', content: 'text*' },
    heading: {
      group: 'block',
      content: 'text*',
      attrs: {
        level: { default: 1 },
        dataTemplate: { default: 'layout' },
        dataBlockAttrs: { default: null },
      },
    },
  },
});

describe('SceneBlockExtension heading identity', () => {
  it('targets the correct canvas when headings have duplicate text or ids', () => {
    const first = schema.node('heading', { dataBlockAttrs: '#same' }, schema.text('Layout'));
    const second = schema.node('heading', { dataBlockAttrs: '#same' }, schema.text('Layout'));
    const secondPos = first.nodeSize;
    const doc = schema.node('doc', null, [first, second]);
    const editor = { state: { doc } } as unknown as Editor;
    const firstKey = getHeadingKey(doc, 0, 'layout');
    const secondKey = getHeadingKey(doc, secondPos, 'layout');
    expect(firstKey).toBe('same');
    expect(secondKey).toBe('same~2');
    expect(findSceneHeadingPos(editor, secondKey ?? '', 'layout')).toBe(secondPos);
  });

  it('keeps a heading’s key when text above it moves it', () => {
    const heading = (text: string, dataTemplate = 'layout') =>
      schema.node('heading', { dataTemplate }, schema.text(text));
    const before = schema.node('doc', null, [heading('Plan'), heading('Plan')]);
    const after = schema.node('doc', null, [
      schema.node('paragraph', null, schema.text('A new opening line.')),
      // Only same-template headings count toward the ordinal.
      heading('Plan', 'drawing'),
      heading('Plan'),
      heading('Plan'),
    ]);
    expect([...sceneHeadingKeys(after, 'layout').values()]).toEqual([
      ...sceneHeadingKeys(before, 'layout').values(),
    ]);
  });

  it('finds the text of a layout without a wait in a long document', () => {
    const heading = (level: number, dataTemplate: string) =>
      schema.node('heading', { level, dataTemplate });
    const line = schema.node('paragraph', null, schema.text('Line'));
    const doc = schema.node('doc', null, [
      heading(1, 'layout'),
      heading(2, 'text'),
      line,
      heading(2, 'rectangle'),
      ...Array.from({ length: 20_000 }, () => line),
    ]);
    const started = performance.now();
    expect([...textBoxBlocks(doc).keys()]).toEqual([4]);
    // It runs on every key press.
    expect(performance.now() - started).toBeLessThan(200);
  });
});
