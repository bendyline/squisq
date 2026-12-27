import { describe, it, expect } from 'vitest';
import { parseMarkdown, stringifyMarkdown } from '../markdown/index.js';
import { resolveIcon } from '../icons/resolve.js';

describe('inline icon parsing', () => {
  it('detects a unique bare {[name]} as an inlineIcon node', () => {
    const doc = parseMarkdown('Hello {[github]} world');
    const para = doc.children[0] as unknown as { children: Array<Record<string, unknown>> };
    expect(para.children.length).toBe(3);
    expect(para.children[0]).toMatchObject({ type: 'text', value: 'Hello ' });
    expect(para.children[1]).toMatchObject({
      type: 'inlineIcon',
      token: 'github',
      family: 'brands',
      name: 'github',
    });
    expect(para.children[2]).toMatchObject({ type: 'text', value: ' world' });
  });

  it('resolves qualified tokens', () => {
    const doc = parseMarkdown('Q: {[fa-solid:user]}');
    const para = doc.children[0] as unknown as { children: Array<Record<string, unknown>> };
    const icon = para.children.find((c) => c.type === 'inlineIcon');
    expect(icon).toMatchObject({
      type: 'inlineIcon',
      token: 'fa-solid:user',
      family: 'solid',
      name: 'user',
    });
  });

  it('leaves unknown / ambiguous tokens as literal text', () => {
    // `user` is ambiguous (multiple families), `notathing` is unknown —
    // both should round-trip as plain text so authors can write them.
    const doc = parseMarkdown('a {[user]} b {[notathing]} c');
    const para = doc.children[0] as unknown as { children: Array<Record<string, unknown>> };
    expect(para.children).toHaveLength(1);
    expect(para.children[0]).toMatchObject({
      type: 'text',
      value: 'a {[user]} b {[notathing]} c',
    });
  });

  it('round-trips icons byte-stable through stringify', () => {
    const src = 'Built with {[github]}, {[fa-solid:user]} and {[face-smile]}.';
    expect(stringifyMarkdown(parseMarkdown(src)).trim()).toBe(src);
  });
});

describe('inline icons inside headings', () => {
  it('parses the trailing template annotation as the template, body icon as inlineIcon', () => {
    const doc = parseMarkdown('# Repo {[github]} status {[sectionHeader]}\n');
    const heading = doc.children[0] as unknown as {
      type: string;
      templateAnnotation?: { template?: string };
      children: Array<Record<string, unknown>>;
    };
    expect(heading.type).toBe('heading');
    expect(heading.templateAnnotation?.template).toBe('sectionHeader');
    // Children should be: text('Repo '), inlineIcon(github), text(' status')
    const icon = heading.children.find((c) => c.type === 'inlineIcon');
    expect(icon).toMatchObject({ type: 'inlineIcon', name: 'github' });
  });

  it('round-trips heading template + inline icon', () => {
    const src = '# Repo {[github]} status {[sectionHeader]}\n';
    expect(stringifyMarkdown(parseMarkdown(src))).toBe(src);
  });

  it('reads the tag at the end of a heading as a template, even when it names an icon', () => {
    const src = '# Foo {[github]}\n';
    const doc = parseMarkdown(src);
    expect(doc.children[0]).toMatchObject({ templateAnnotation: { template: 'github' } });
    expect(stringifyMarkdown(doc)).toBe(src);
  });
});

describe('block-type tags win over inline icons', () => {
  it('leaves a bare {[list]} literal even though `list` is a FontAwesome icon', () => {
    // The collision is real: `list` resolves to an icon...
    expect(resolveIcon('list')).not.toBeNull();
    // ...but a bare `{[list]}` is a block-type tag name, so it is NOT an icon.
    const doc = parseMarkdown('See {[list]} here');
    const para = doc.children[0] as unknown as { children: Array<Record<string, unknown>> };
    expect(para.children).toHaveLength(1);
    expect(para.children[0]).toMatchObject({ type: 'text', value: 'See {[list]} here' });
  });

  it('reserves other template ids that collide with icons ({[map]}, {[tree]})', () => {
    const doc = parseMarkdown('a {[map]} b {[tree]} c');
    const para = doc.children[0] as unknown as { children: Array<Record<string, unknown>> };
    expect(para.children).toHaveLength(1);
    expect(para.children[0]).toMatchObject({ type: 'text', value: 'a {[map]} b {[tree]} c' });
  });

  it('still resolves the qualified icon form as an escape hatch', () => {
    const doc = parseMarkdown('See {[fa-solid:list]} here');
    const para = doc.children[0] as unknown as { children: Array<Record<string, unknown>> };
    const icon = para.children.find((c) => c.type === 'inlineIcon');
    expect(icon).toMatchObject({ type: 'inlineIcon', name: 'list', family: 'solid' });
  });
});
