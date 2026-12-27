import { describe, expect, it } from 'vitest';
import {
  collectMediaReferencesFromMarkdown,
  removeMediaReferencesFromMarkdown,
} from '../mediaReferences';

describe('collectMediaReferencesFromMarkdown', () => {
  it('collects markdown image/link and html media references', () => {
    const refs = collectMediaReferencesFromMarkdown(
      [
        '![One](attachments/one.png)',
        '[Two](attachments/two.pdf)',
        '<video src="video/clip.webm" poster="video/poster.png"></video>',
        '<a href="attachments/three.txt">Three</a>',
      ].join('\n'),
    );

    expect([...refs].sort()).toEqual([
      'attachments/one.png',
      'attachments/three.txt',
      'attachments/two.pdf',
      'video/clip.webm',
      'video/poster.png',
    ]);
  });

  it('collects media references from squiggly annotations', () => {
    const refs = collectMediaReferencesFromMarkdown(
      [
        '## Intro {[audio=audio/take.mp3]}',
        '{[video src="video/clip with spaces.webm"]}',
        '### Image {#hero} {[image src=images/hero.png alt="Hero"]}',
      ].join('\n'),
    );

    expect([...refs].sort()).toEqual([
      'audio/take.mp3',
      'images/hero.png',
      'video/clip with spaces.webm',
    ]);
  });

  it('ignores annotations and other reference-shaped text inside code fences', () => {
    const refs = collectMediaReferencesFromMarkdown(
      [
        '## Real {[image src=images/outside.png]}',
        '```markdown',
        '{[audio src=audio/inside.mp3]}',
        '![Example](images/inside.png)',
        '<video src="video/inside.webm"></video>',
        '```',
      ].join('\n'),
    );

    expect([...refs]).toEqual(['images/outside.png']);
  });

  it.each([
    [
      'an image inside a link',
      '[![Logo](logo.png)](https://example.com)',
      ['https://example.com', 'logo.png'],
    ],
    ['a file link around an image', '[![t](a.png)](b.pdf)', ['a.png', 'b.pdf']],
    [
      'a title with an angle bracket',
      '![A](a.png "Growth < 5%")\n\nText ![B](b.png).\n\n> Key\n\n1) First',
      ['a.png', 'b.png'],
    ],
    [
      'a title with a bracket',
      '![A](a.png "see (1") and ![B](b.png \'x ) y\')',
      ['a.png', 'b.png'],
    ],
    ['a reference image', '![Logo][brand]\n\n[brand]: logo.png "The logo"', ['logo.png']],
    ['an escaped destination', '![A](my\\_file.png)', ['my_file.png']],
    ['a quoted bracket in an annotation', '{[image alt="a [1]" src=a.png]}', ['a.png']],
    ['a quoted angle bracket in a tag', '<img alt="a > b" src="a.png">', ['a.png']],
  ])('collects %s', (_, source, expected) => {
    expect([...collectMediaReferencesFromMarkdown(source)].sort()).toEqual(expected);
  });

  it('does not take a lazy-loading attribute or an escaped bracket for a reference', () => {
    const source = '<img data-src="a.png" src="b.png">\n\n\\[Not a link](c.png)';
    expect([...collectMediaReferencesFromMarkdown(source)]).toEqual(['b.png']);
  });
});

describe('removeMediaReferencesFromMarkdown', () => {
  it('removes standalone image references to the media path', () => {
    const source = ['Before', '', '![Screenshot](attachments/pasted.png)', '', 'After'].join('\n');

    expect(removeMediaReferencesFromMarkdown(source, 'attachments/pasted.png')).toBe(
      ['Before', '', '', 'After'].join('\n'),
    );
  });

  it('removes inline image and link references without touching similar paths', () => {
    const source = [
      'Keep ![Other](attachments/pasted.png.backup).',
      'Drop ![Screenshot](attachments/pasted.png) and [file](attachments/pasted.png).',
    ].join('\n');

    expect(removeMediaReferencesFromMarkdown(source, 'attachments/pasted.png')).toBe(
      ['Keep ![Other](attachments/pasted.png.backup).', 'Drop  and .'].join('\n'),
    );
  });

  it('supports angle-wrapped destinations and markdown titles', () => {
    const source =
      'Drop ![A](<attachments/my pasted image.png>) and [A](attachments/simple.png "title").';

    expect(removeMediaReferencesFromMarkdown(source, 'attachments/my pasted image.png')).toBe(
      'Drop  and [A](attachments/simple.png "title").',
    );
    expect(removeMediaReferencesFromMarkdown(source, 'attachments/simple.png')).toBe(
      'Drop ![A](<attachments/my pasted image.png>) and .',
    );
  });

  it('removes resized raw HTML image tags and raw HTML anchors', () => {
    const source =
      '<img alt="Screenshot" src="attachments/pasted.png" width="320">\n<a href="attachments/pasted.png">Screenshot</a>';

    expect(removeMediaReferencesFromMarkdown(source, 'attachments/pasted.png')).toBe('');
  });

  it.each([
    ['a video player', '<video src="f.mp4" controls width="480"></video>', ''],
    ['an audio player', '<audio src="f.mp4" controls></audio>', ''],
    [
      'a player whose only source it is',
      '<video controls>\n  <source src="f.mp4" type="video/mp4">\n</video>',
      '',
    ],
    [
      'one of two sources',
      '<video controls>\n  <source src="f.mp4">\n  <source src="g.webm">\n</video>\n',
      '<video controls>\n  <source src="g.webm">\n</video>\n',
    ],
    [
      'only the poster of a player',
      '<video src="g.webm" poster="f.mp4" controls></video>',
      '<video src="g.webm" controls></video>',
    ],
    ['a tag around another picture', '<a href="f.mp4"><img src="g.png"></a>', '<img src="g.png">'],
    [
      'the picture inside a tag',
      '<a href="https://example.com"><img src="f.mp4" alt="Logo"></a>',
      '<a href="https://example.com">Logo</a>',
    ],
    ['a standalone clip annotation', '{[audio src=f.mp4 anchor=document]}', ''],
    ['the data of a data block', '## q3 {#q3} {[dataTable src=f.mp4]}', '## q3 {#q3}'],
    ['a narration shorthand', '# A {[audio=f.mp4]}', '# A'],
    [
      'one parameter of a template',
      '## A {[titleBlock image="f.mp4" color=red]}',
      '## A {[titleBlock color=red]}',
    ],
    [
      'the poster of a clip annotation',
      '{[video src=g.webm poster=f.mp4]}',
      '{[video src=g.webm]}',
    ],
    ['a link around another picture', '[![T](g.png)](f.mp4)', '![T](g.png)'],
    [
      'the picture inside a link',
      '[![Logo](f.mp4)](https://example.com)',
      '[Logo](https://example.com)',
    ],
    ['a reference image', '![A][x] and text\n\n[x]: f.mp4 "T"\n', ' and text\n\n'],
  ])('removes %s', (_, source, expected) => {
    const around = (inner: string) => `Before\n\n${inner}\n\nAfter\n`;
    const removed = removeMediaReferencesFromMarkdown(around(source), 'f.mp4');
    // A line left empty goes with its reference.
    expect(removed).toBe(expected === '' ? 'Before\n\n\nAfter\n' : around(expected));
  });

  it('leaves the following text alone when a title contains an angle bracket', () => {
    const rest = '\n\nSummary ![B](b.png).\n\n> Key points:\n\n1) First\n2) Second';
    expect(
      removeMediaReferencesFromMarkdown(`Intro ![C](c.png "Growth < 5%")${rest}`, 'c.png'),
    ).toBe(`Intro ${rest}`);
  });

  it('leaves code samples as they are', () => {
    const samples = [
      '---\ntitle: Samples\n---',
      '```md\n![x](a.png)\n```',
      '- item\n\n  ```html\n  <img src="a.png">\n  ```',
      '> ~~~\n> {[audio src=a.png]}\n> ~~~',
      '    ![x](a.png)',
      'Write `![x](a.png)` or ``<img src="a.png">``.',
      '<!-- ![x](a.png) <img src="a.png"> -->',
    ].join('\n\n');
    expect(removeMediaReferencesFromMarkdown(`${samples}\n\n![x](a.png)`, 'a.png')).toBe(
      `${samples}\n\n`,
    );
  });
});
