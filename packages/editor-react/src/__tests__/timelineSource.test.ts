import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import {
  formatSeconds,
  setBlockDurationInSource,
  setBlockStartTimeInSource,
  setBlockTransitionInSource,
  setMediaClipInSource,
  buildClipAnnotation,
  placeClipInBlock,
} from '../timelineSource';
import { collectEmbeddedMedia } from '../embeddedMedia';

/** Re-parse and read a block's duration to confirm the edit took effect. */
function durationOf(source: string, blockIndex: number): number {
  const doc = markdownToDoc(parseMarkdown(source), { articleId: 't' });
  return doc.blocks[blockIndex].duration;
}

describe('formatSeconds', () => {
  it('keeps integers bare and rounds fractions', () => {
    expect(formatSeconds(8)).toBe('8');
    expect(formatSeconds(8.5)).toBe('8.5');
    expect(formatSeconds(8.499)).toBe('8.5');
    expect(formatSeconds(-3)).toBe('0');
  });
});

describe('setBlockDurationInSource', () => {
  it('inserts the duration on a bare heading in the squiggly form', () => {
    const src = '# Intro\n\nBody.\n';
    const next = setBlockDurationInSource(src, 1, 12)!;
    expect(next).toContain('# Intro {[duration=12]}');
    expect(durationOf(next, 0)).toBe(12);
  });

  it('folds the duration into an existing template annotation', () => {
    const src = '# Title {[sectionHeader]}\n\nBody.\n';
    const next = setBlockDurationInSource(src, 1, 7)!;
    expect(next).toContain('{[sectionHeader duration=7]}');
    expect(durationOf(next, 0)).toBe(7);
  });

  it('updates an existing squiggly duration in place', () => {
    const src = '# Intro {[duration=5]}\n\nBody.\n';
    const next = setBlockDurationInSource(src, 1, 9)!;
    expect(next).toContain('{[duration=9]}');
    expect(next).not.toContain('duration=5');
    expect(durationOf(next, 0)).toBe(9);
  });

  it('migrates a legacy Pandoc duration to squiggly, preserving id/classes', () => {
    const src = '# Intro {#intro .hero duration=5}\n\nBody.\n';
    const next = setBlockDurationInSource(src, 1, 9)!;
    expect(next).toContain('#intro');
    expect(next).toContain('.hero');
    expect(next).toContain('{[duration=9]}');
    // The stale Pandoc duration is gone so the two forms can't disagree.
    expect(next).not.toMatch(/\{[^[]*duration=/);
    expect(durationOf(next, 0)).toBe(9);
  });

  it.each([
    ['a title', 'Title\n=====\n\nBody.\n', 'Title {[duration=9]}\n=====\n\nBody.\n'],
    ['a section', 'Part {#p}\n---\n\nBody.\n', 'Part {#p} {[duration=9]}\n---\n\nBody.\n'],
    [
      'Windows lines',
      ' A\r\n long title\r\n===\r\n',
      ' A\r\n long title {[duration=9]}\r\n===\r\n',
    ],
  ])('writes and clears the duration of an underlined heading: %s', (_name, source, expected) => {
    const next = setBlockDurationInSource(source, 1, 9)!;
    expect(next).toBe(expected);
    expect(durationOf(next, 0)).toBe(9);
    expect(setBlockDurationInSource(next, 1, null)).toBe(source);
  });

  it('keeps an underlined heading whole when its tag had a line of its own', () => {
    const source = 'Title\n{[duration=5]}\n===\n\nBody.\n';
    expect(setBlockDurationInSource(source, 1, null)).toBe('Title\n===\n\nBody.\n');
  });

  it('clears explicit duration to restore automatic timing', () => {
    const src = '# Intro {#intro duration=5} {[title duration=9 color=blue]}\n\nBody.\n';
    const next = setBlockDurationInSource(src, 1, null)!;
    expect(next).toBe('# Intro {#intro} {[title color=blue]}\n\nBody.\n');
    expect(durationOf(next, 0)).not.toBe(9);
  });

  it('returns null for a non-heading line', () => {
    expect(setBlockDurationInSource('not a heading\n', 1, 5)).toBeNull();
  });

  it.each([
    [
      'a tag written before the id',
      '## CEO {[factCard]} {#ceo}',
      '## CEO {[factCard duration=5]} {#ceo}',
    ],
    ['a closed heading', '## CEO ##', '## CEO {[duration=5]}'],
    [
      'other settings, quoted as written',
      "## CEO {[factCard fact='1' note duration=3 x=y]}",
      "## CEO {[factCard fact='1' note duration=5 x=y]}",
    ],
    ['Windows line endings', '## CEO\r', '## CEO {[duration=5]}\r'],
    [
      'Windows line endings after a tag',
      '## CEO {[factCard]}\r',
      '## CEO {[factCard duration=5]}\r',
    ],
  ])('keeps the rest of the line: %s', (_, heading, expected) => {
    const next = setBlockDurationInSource(`${heading}\n\nBody.\n`, 1, 5)!;
    expect(next).toBe(`${expected}\n\nBody.\n`);
    const [block] = markdownToDoc(parseMarkdown(next), { articleId: 't' }).blocks;
    expect(block.title).toBe('CEO');
    expect(block.duration).toBe(5);
  });

  it('leaves a heading with nothing to clear as written', () => {
    const src = '## CEO ##\r\n\r\nBody.\r\n';
    expect(setBlockDurationInSource(src, 1, null)).toBe(src);
  });
});

describe('other block properties in timeline source', () => {
  it('sets and clears an explicit start time', () => {
    const source = '# Intro {[title]}\n\nBody.\n';
    const set = setBlockStartTimeInSource(source, 1, 2.5)!;
    expect(set).toContain('{[title startTime=2.5]}');
    expect(setBlockStartTimeInSource(set, 1, null)).toBe(source);
  });

  it('sets a transition through the shared heading serializer', () => {
    const next = setBlockTransitionInSource('# Intro\n', 1, {
      type: 'fade',
      direction: '',
      duration: '0.7',
    });
    expect(next).toBe('# Intro {[transition=fade transitionDuration=0.7]}\n');
  });
});

it('sets the start time and the transition of an underlined heading', () => {
  expect(setBlockStartTimeInSource('Title\n===\n', 1, 4)).toBe('Title {[startTime=4]}\n===\n');
  expect(
    setBlockTransitionInSource('Title\n===\n', 1, { type: 'fade', direction: '', duration: '' }),
  ).toBe('Title {[transition=fade]}\n===\n');
});

describe('setMediaClipInSource', () => {
  const src = '# B {duration=20}\n\n{[audio src=a.mp3 startAt=2]}\n';

  it('patches startAt on a media annotation', () => {
    const next = setMediaClipInSource(src, 3, { startAt: 6 })!;
    expect(next).toContain('{[audio src=a.mp3 startAt=6]}');
    const doc = markdownToDoc(parseMarkdown(next), { articleId: 't' });
    expect(doc.blocks[0].media![0].startAt).toBe(6);
  });

  it('adds clipEnd and toggles spillover, keeping src', () => {
    const next = setMediaClipInSource(src, 3, { clipEnd: 30, spillover: true })!;
    expect(next).toContain('src=a.mp3');
    expect(next).toContain('clipEnd=30');
    expect(next).toContain('spillover=true');
  });

  it('removes a key when patched with null', () => {
    const withSpill = setMediaClipInSource(src, 3, { spillover: true })!;
    const removed = setMediaClipInSource(withSpill, 3, { spillover: null })!;
    expect(removed).not.toContain('spillover');
  });

  it('keeps Windows line endings and settings it does not know', () => {
    const source = "{[audio src=a.mp3 startAt=2 note='x y' loud]}\r\n\r\n# B\r\n";
    expect(setMediaClipInSource(source, 1, { startAt: 3 })).toBe(
      source.replace('startAt=2', 'startAt=3'),
    );
  });

  it('replaces a start time written as startTime', () => {
    expect(setMediaClipInSource('{[audio src=a.mp3 startTime=5]}', 1, { startAt: 3 })).toBe(
      '{[audio src=a.mp3 startAt=3]}',
    );
  });

  it('returns null for a non-media line', () => {
    expect(setMediaClipInSource(src, 1, { startAt: 1 })).toBeNull();
  });

  it('patches timing attributes on an unlocked toolbar-authored HTML video', () => {
    const html =
      '# B {duration=20}\n\n<video src="v.mp4" controls data-squisq-video-placement="overlay" data-squisq-video-lock-to-block="false"></video>\n';
    const next = setMediaClipInSource(html, 3, { startAt: 6, clipEnd: 14 })!;
    expect(next).toContain('data-squisq-video-start-at="6"');
    expect(next).toContain('data-squisq-video-clip-end="14"');
    expect(next).toContain('data-squisq-video-lock-to-block="false"');
    const doc = markdownToDoc(parseMarkdown(next), { articleId: 't' });
    expect(doc.documentMedia?.[0]).toMatchObject({ startAt: 6, clipEnd: 14 });
  });

  it('patches timing attributes on an inline HTML audio element', () => {
    const html = '# B {duration=20}\n\n<audio src="a.webm" controls></audio>\n';
    const next = setMediaClipInSource(html, 3, {
      startAt: 6,
      clipStart: 1,
      clipEnd: 14,
    })!;
    expect(next).toContain('<audio src="a.webm" controls');
    expect(next).toContain('data-squisq-audio-start-at="6"');
    expect(next).toContain('data-squisq-audio-clip-start="1"');
    expect(next).toContain('data-squisq-audio-clip-end="14"');
    expect(next).not.toContain('{[audio');
  });

  it('patches video composition properties on annotations', () => {
    const video = '# B {duration=20}\n\n{[video src=v.mp4 pip=true]}\n';
    const next = setMediaClipInSource(video, 3, {
      placement: 'picture-in-picture',
      lockToBlock: false,
      pipSize: 'large',
      pipShape: 'wide',
      pipPosition: 'top-left',
    })!;
    expect(next).not.toContain('pip=true');
    expect(next).toContain('placement=picture-in-picture');
    expect(next).toContain('lockToBlock=false');
    expect(next).toContain('pipSize=large');
    expect(next).toContain('pipShape=wide');
    expect(next).toContain('pipPosition=top-left');
    const doc = markdownToDoc(parseMarkdown(next), { articleId: 't' });
    expect(doc.documentMedia?.[0]).toMatchObject({
      placement: 'picture-in-picture',
      lockToBlock: false,
      pipSize: 'large',
      pipShape: 'wide',
      pipPosition: 'top-left',
    });
  });

  it('patches and clears video composition properties on HTML video', () => {
    const html = '# B\n\n<video src="v.mp4" controls></video>\n';
    const placed = setMediaClipInSource(html, 3, {
      placement: 'picture-in-picture',
      pipSize: 'large',
      pipShape: 'wide',
      pipPosition: 'top-right',
    })!;
    expect(placed).toContain('data-squisq-video-placement="picture-in-picture"');
    expect(placed).toContain('data-squisq-video-pip-size="large"');
    expect(placed).toContain('data-squisq-video-pip-shape="wide"');
    expect(placed).toContain('data-squisq-video-pip-position="top-right"');

    const content = setMediaClipInSource(placed, 3, {
      placement: 'content',
      lockToBlock: null,
      pipSize: null,
      pipShape: null,
      pipPosition: null,
    })!;
    expect(content).toBe(html);
  });
});

describe('buildClipAnnotation', () => {
  it('emits a minimal annotation', () => {
    expect(buildClipAnnotation({ kind: 'video', src: 'r.webm' }, 0)).toBe('{[video src=r.webm]}');
  });

  it('includes timing fields when set', () => {
    expect(
      buildClipAnnotation({ kind: 'audio', src: 'a.mp3', clipEnd: 8, spillover: true }, 5),
    ).toBe('{[audio src=a.mp3 startAt=5 clipEnd=8 spillover=true]}');
  });
});

describe('placeClipInBlock', () => {
  // Lines: 1 "# One {duration=10}", 2 "", 3 "<video src=r.webm></video>",
  //        4 "", 5 "# Two {duration=10}", 6 "", 7 "body"
  const src =
    '# One {duration=10}\n\n<video src="r.webm"></video>\n\n# Two {duration=10}\n\nbody\n';

  it('adds timing attributes to an inline video in place (same block)', () => {
    const next = placeClipInBlock(src, 3, 1, { kind: 'video', src: 'r.webm', clipEnd: 10 }, 0)!;
    expect(next).toContain('<video src="r.webm" data-squisq-video-clip-end="10"></video>');
    expect(next).not.toContain('{[video');
    // Still under block One (line 1), before block Two.
    expect(next.indexOf('<video')).toBeLessThan(next.indexOf('# Two'));
  });

  it('relocates an inline video without changing its representation', () => {
    // Move the embed (line 3, in block One) into block Two (heading line 5).
    const next = placeClipInBlock(src, 3, 5, { kind: 'video', src: 'r.webm', clipEnd: 4 }, 2)!;
    expect(next).not.toContain('{[video');
    // The video now sits after block Two's heading with timeline attributes.
    const twoIdx = next.indexOf('# Two');
    const clipIdx = next.indexOf('<video');
    expect(clipIdx).toBeGreaterThan(twoIdx);
    expect(next).toContain('data-squisq-video-start-at="2"');
    expect(next).toContain('data-squisq-video-clip-end="4"');
    // Re-parsing keeps it as block content rather than an opaque media tag.
    const doc = markdownToDoc(parseMarkdown(next), { articleId: 't' });
    expect(doc.blocks[1].media).toBeUndefined();
    expect(collectEmbeddedMedia(doc.blocks[1])[0]).toMatchObject({
      src: 'r.webm',
      startAt: 2,
      clipEnd: 4,
    });
    expect(doc.blocks[0].media).toBeUndefined();
  });

  it('relocates an inline audio element without converting it to an annotation', () => {
    const audio =
      '# One {duration=10}\n\n<audio src="a.webm" controls></audio>\n\n# Two {duration=10}\n\nbody\n';
    const next = placeClipInBlock(audio, 3, 5, { kind: 'audio', src: 'a.webm', clipEnd: 4 }, 2)!;

    expect(next).toContain('<audio src="a.webm" controls');
    expect(next).toContain('data-squisq-audio-start-at="2"');
    expect(next).toContain('data-squisq-audio-clip-end="4"');
    expect(next).not.toContain('{[audio');
    expect(next.indexOf('<audio')).toBeGreaterThan(next.indexOf('# Two'));
  });

  it('times a video written inside a sentence and keeps the sentence', () => {
    const inline = '# One\n\nLook: <video src="x.mp4"></video> now.\n\n# Two\n\nbody\n';
    const video = { kind: 'video' as const, src: 'x.mp4' };
    expect(placeClipInBlock(inline, 3, 1, video, 1)).toBe(
      '# One\n\nLook: <video src="x.mp4" data-squisq-video-start-at="1"></video> now.\n\n# Two\n\nbody\n',
    );
    expect(placeClipInBlock(inline, 3, 5, video, 0)).toBe(
      '# One\n\nLook:  now.\n\n# Two\n\n<video src="x.mp4"></video>\n\nbody\n',
    );
  });

  it('times the element the clip names when a line holds several', () => {
    const two = '# One\n\n<video src="a.mp4"></video> <video src="b.mp4"></video>\n';
    expect(placeClipInBlock(two, 3, 1, { kind: 'video', src: 'b.mp4' }, 1)).toBe(
      '# One\n\n<video src="a.mp4"></video> <video src="b.mp4" data-squisq-video-start-at="1"></video>\n',
    );
  });

  it.each([
    'See the [demo](demo.mp4) for the details.',
    '- [demo](demo.mp4)',
    '> [demo](demo.mp4)',
    '[demo](demo.mp4)\nMore text',
  ])('refuses to time a link among other text: %s', (line) => {
    const source = `# One\n\n${line}\n\n# Two\n\nbody\n`;
    const link = { kind: 'video' as const, src: 'demo.mp4', clipEnd: 3 };
    expect(placeClipInBlock(source, 3, 1, link, 1)).toBeNull();
    expect(placeClipInBlock(source, 3, line.includes('\n') ? 6 : 5, link, 1)).toBeNull();
  });

  it('turns a link on its own line into a clip tag that keeps the link text', () => {
    const source = '# One\n\n[Watch the keynote](demo.mp4)\n\nText.\n';
    const next = placeClipInBlock(source, 3, 1, { kind: 'video', src: 'demo.mp4' }, 1)!;
    expect(next).toBe(
      '# One\n\n{[video src=demo.mp4 startAt=1 title="Watch the keynote"]}\n\nText.\n',
    );
    const doc = markdownToDoc(parseMarkdown(next), { articleId: 't' });
    expect(doc.blocks[0].media).toHaveLength(1);
  });

  it('keeps a clip in place when a code sample above it has a # line', () => {
    const source =
      '# Setup\n\n```bash\n# install\n```\n\n<video src="a.mp4" controls></video>\n\n# Next\n';
    expect(placeClipInBlock(source, 7, 1, { kind: 'video', src: 'a.mp4', clipEnd: 5 }, 0)).toBe(
      source.replace(' controls>', ' controls data-squisq-video-clip-end="5">'),
    );
  });

  it('keeps a clip in place under a heading underlined with =', () => {
    const source = 'Setup\n=====\n\n<video src="a.mp4"></video>\n\nNext\n====\n\nbody\n';
    const video = { kind: 'video' as const, src: 'a.mp4' };
    expect(placeClipInBlock(source, 4, 1, { ...video, clipEnd: 5 }, 0)).toBe(
      source.replace('"a.mp4">', '"a.mp4" data-squisq-video-clip-end="5">'),
    );
    expect(placeClipInBlock(source, 4, 6, video, 0)).toBe(
      'Setup\n=====\n\n\nNext\n====\n\n<video src="a.mp4"></video>\n\nbody\n',
    );
  });

  it('moves a whole multi-line element to another block', () => {
    const element = '<video controls>\n  <source src="a.mp4">\n</video>';
    const source = `# One\n\n${element}\n\nText.\n\n# Two\n\nbody\n`;
    const next = placeClipInBlock(source, 3, 9, { kind: 'video', src: 'a.mp4' }, 2)!;
    expect(next).toBe(
      `# One\n\n\nText.\n\n# Two\n\n${element.replace('controls', 'controls data-squisq-video-start-at="2"')}\n\nbody\n`,
    );
  });

  it.each([
    ['annotation', '{[audio src=a.mp3 note="take 2"]}'],
    ['HTML element', '<audio src="a.mp3"></audio>'],
  ])('keeps the text under the target heading apart from a moved %s', (_, clip) => {
    const source = `# One\r\n\r\n${clip}\r\n\r\n# Two\r\nBody **text**\r\n`;
    const next = placeClipInBlock(source, 3, 5, { kind: 'audio', src: 'a.mp3' }, 0)!;
    expect(next).toBe(`# One\r\n\r\n\r\n# Two\r\n\r\n${clip}\r\n\r\nBody **text**\r\n`);
    const [, two] = markdownToDoc(parseMarkdown(next), { articleId: 't' }).blocks;
    expect((two.media?.length ?? 0) + collectEmbeddedMedia(two).length).toBe(1);
  });
});
