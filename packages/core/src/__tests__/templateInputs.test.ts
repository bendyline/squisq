import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../markdown/parse.js';
import {
  autoTemplatePreservesContent,
  deriveTemplateInputs,
  extractBlockquote,
  extractEmbeddedVideos,
  extractImages,
  renderMarkdownBlocksHtml,
} from '../doc/templateInputs.js';

function statInputs(heading: string, body: string): Record<string, unknown> | null {
  return deriveTemplateInputs('statHighlight', heading, parseMarkdown(body).children);
}

function quoteInputs(heading: string, body: string): Record<string, unknown> | null {
  return deriveTemplateInputs('quote', heading, parseMarkdown(body).children);
}

describe('statHighlight template input derivation', () => {
  it('uses a leading bold metric as the hero stat', () => {
    expect(
      statInputs('The Big Number', '**42%** of teams prefer visual blocks over raw slides.'),
    ).toEqual({
      stat: '42%',
      description: 'of teams prefer visual blocks over raw slides.',
    });
  });

  it('accepts an explicitly bold small integer', () => {
    expect(statInputs('Answer Count', '**42** answers were submitted')).toEqual({
      stat: '42',
      description: 'answers were submitted',
    });
  });

  it('promotes only the metric when the bold run contains a longer phrase', () => {
    expect(statInputs('Revenue', '**Revenue grew 42%** year over year')).toEqual({
      stat: '42%',
      description: 'Revenue grew year over year',
    });
  });

  it('drops an inline separator between the metric and description', () => {
    expect(
      statInputs('The Big Number', '**42%** — The percentage of developers who prefer it.'),
    ).toEqual({
      stat: '42%',
      description: 'The percentage of developers who prefer it.',
    });
  });

  it('preserves a stat-looking heading for existing documents', () => {
    expect(statInputs('89%', 'of customers recommend it')).toEqual({
      stat: '89%',
      description: 'of customers recommend it',
    });
  });

  it('extracts an unformatted body metric for automatic templates', () => {
    expect(statInputs('Funding', '$2.3M raised')).toEqual({
      stat: '$2.3M',
      description: 'raised',
    });
  });

  it('does not let a year in a structural heading eclipse the body metric', () => {
    expect(statInputs('2024 Results', '42% of teams reached their goal')).toEqual({
      stat: '42%',
      description: 'of teams reached their goal',
    });
  });

  it('leaves players and drawings beside the metric out of the description', () => {
    const video = 'https://youtu.be/dQw4w9WgXcQ';
    for (const beside of ['```mermaid\ngraph TD\nA-->B\n```', video]) {
      const inputs = { stat: '42%', description: 'of teams' };
      expect(statInputs('A', `**42%** of teams\n\n${beside}`)).toEqual(inputs);
      expect(statInputs('A', `${beside}\n\n**42%** of teams`)).toEqual(inputs);
    }
  });

  it('retains the historical fallback when no metric can be found', () => {
    expect(statInputs('A Result', 'Supporting context')).toEqual({
      stat: 'A Result',
      description: 'Supporting context',
    });
  });
});

describe('quote template input derivation', () => {
  it('uses a heading-only block as the quote without duplicating it as a title', () => {
    expect(quoteInputs('Words worth quoting', '')).toEqual({ quote: 'Words worth quoting' });
  });

  it('keeps the heading as a title when the block has quote text', () => {
    expect(quoteInputs('Context', '> Words worth quoting')).toEqual({
      quote: 'Words worth quoting',
      title: 'Context',
    });
  });

  it('reads a closing dash line as who said it, not as more of the quote', () => {
    // Markdown has no attribution syntax, so authors write the convention.
    for (const body of [
      '> Make it obvious.\n>\n> — Ada Lovelace',
      '> Make it obvious.\n> — Ada Lovelace',
      '> Make it obvious. — Ada Lovelace',
      '> Make it obvious.\n>\n> -- Ada Lovelace',
    ]) {
      expect(quoteInputs('', body), body).toEqual({
        quote: 'Make it obvious.',
        attribution: 'Ada Lovelace',
      });
    }
    // The picture-backed quotes take the same split.
    expect(
      deriveTemplateInputs('pullQuote', '', parseMarkdown('> Go on. — A nurse').children),
    ).toEqual({ text: 'Go on.', attribution: 'A nurse' });
  });

  it('keeps a quote’s own dashes, and spaces its paragraphs', () => {
    // A dash inside a sentence is punctuation, not a signature.
    expect(quoteInputs('', '> I came — I saw — I left early.')).toEqual({
      quote: 'I came — I saw — I left early.',
    });
    // Two paragraphs used to run together: "…first.Second…".
    expect(quoteInputs('', '> The first thought.\n>\n> The second thought.')).toEqual({
      quote: 'The first thought. The second thought.',
    });
    // A lone dash line with nothing before it is the quote itself.
    expect(extractBlockquote(parseMarkdown('> — only a dash line').children)).toEqual({
      text: '— only a dash line',
    });
  });
});

describe('slide rich-text projection', () => {
  it('preserves GFM table alignment for content slides', () => {
    const nodes = parseMarkdown(
      '| Name | Score | Note |\n| :--- | ---: | :---: |\n| Alpha | 100 | Good |',
    ).children;

    const html = renderMarkdownBlocksHtml(nodes);

    expect(html).toContain(
      '<div data-squisq-table-scroll role="region" aria-label="Scrollable data table">',
    );
    expect(html).toContain('<th align="left">Name</th>');
    expect(html).toContain('<th align="right">Score</th>');
    expect(html).toContain('<th align="center">Note</th>');
    expect(html).toContain('<td align="right">100</td>');
  });

  it('renders a <br> in a table cell as a line break, not as text', () => {
    const nodes = parseMarkdown(
      '| Device | Speed |\n| --- | --- |\n| Mac<br>M5 Max<BR/>MLX | 28.0 |',
    ).children;

    const html = renderMarkdownBlocksHtml(nodes);

    expect(html).toContain('<td>Mac<br>M5 Max<br>MLX</td>');
    expect(html).not.toContain('&lt;br');
  });

  it('still escapes other raw inline HTML', () => {
    const html = renderMarkdownBlocksHtml(parseMarkdown('a <span>b</span> c').children);

    expect(html).toContain('&lt;span&gt;');
  });
});

describe('transcript template input derivation', () => {
  function transcriptInputs(heading: string, body: string): Record<string, unknown> | null {
    return deriveTemplateInputs('transcript', heading, parseMarkdown(body).children);
  }

  it('reads the speaker from the heading and the message from the body', () => {
    expect(
      transcriptInputs('Ada Lovelace', 'The engine can arrange numbers like letters.'),
    ).toEqual({
      speaker: 'Ada Lovelace',
      text: 'The engine can arrange numbers like letters.',
    });
  });

  it('prefers a blockquote body as the message', () => {
    expect(transcriptInputs('Ada', '> Quoted line.\n\nAside.')).toMatchObject({
      text: 'Quoted line.',
    });
  });

  it('leaves the message empty for a heading-only beat instead of echoing the heading', () => {
    expect(transcriptInputs('Ada', '')).toEqual({ speaker: 'Ada', text: '' });
  });

  it('returns null in strict mode when neither heading nor body exist', () => {
    expect(transcriptInputs('', '')).toBeNull();
    expect(
      deriveTemplateInputs('transcript', '', parseMarkdown('').children, { placeholders: true }),
    ).toEqual({ speaker: 'Speaker', text: 'Message' });
  });
});

describe('clips in a body', () => {
  const clips = (body: string) => extractEmbeddedVideos(parseMarkdown(body).children);

  it('keeps each part of a file that is cut twice, and one of an exact repeat', () => {
    const part = (start: number, end: number) =>
      `<video src="a.mp4" data-squisq-video-clip-start="${start}" data-squisq-video-clip-end="${end}"></video>`;
    expect(clips([part(0, 5), part(60, 120), part(0, 5)].join('\n\n'))).toEqual([
      { src: 'a.mp4', alt: '', clipStart: 0, clipEnd: 5 },
      { src: 'a.mp4', alt: '', clipStart: 60, clipEnd: 120 },
    ]);
  });

  it('finds the source of a video written on one line', () => {
    const oneLine = (src: string) => `<video controls><source src="${src}"></video>`;
    expect(clips(oneLine('a.webm')).map(({ src }) => src)).toEqual(['a.webm']);
    expect(clips(`Two: ${oneLine('a.webm')} ${oneLine('b.webm')}`).map(({ src }) => src)).toEqual([
      'a.webm',
      'b.webm',
    ]);
    expect(clips('<video controls></video> <source src="b.webm">')).toEqual([]);
  });

  it.each([
    ['[Guide](https://host/guide#intro.mp4)', 0, 0],
    ['![Chart](https://host/get?file=clip.mp4)', 0, 1],
    ['![Voice note](audio/note.webm)', 0, 0],
    ['![Tour](https://host/tour.mp4?v=2)', 1, 0],
  ])('reads what a reference plays from its path: %s', (body, videos, images) => {
    expect(clips(body)).toHaveLength(videos);
    expect(extractImages(parseMarkdown(body).children)).toHaveLength(images);
  });
});

describe('what an automatic template keeps', () => {
  it.each([
    ['photoGrid', '![Front](a.jpg) ![Back](b.jpg)', true],
    ['photoGrid', '![Front](a.jpg) Front\n\n![Back](b.jpg) Back', false],
    ['photoGrid', '![Front](a.jpg) ![Back](b.jpg)\n\n![Clip](c.mp4)', false],
    ['photoGrid', '![Front](a.jpg) ![Back](b.jpg)\n\n![Talk](c.mp3)', false],
    ['photoGrid', '![Front](a.jpg) ![Back](b.jpg)\n\n<audio src="c.mp3"></audio>', false],
    ['videoWithCaption', '<video src="c.mp4"></video>', true],
    ['videoWithCaption', '![Front](a.jpg)\n\n<video src="c.mp4"></video>', false],
    ['videoWithCaption', '<video src="c.mp4"></video>\n\n<audio src="c.mp3"></audio>', false],
  ])('%s over %j: %s', (template, body, keeps) => {
    expect(autoTemplatePreservesContent(template, parseMarkdown(body).children)).toBe(keeps);
  });
});

describe('markdown-authored quote, list, column and card derivation', () => {
  it('carries the trim of a captioned clip', () => {
    const body =
      '<video src="a.mp4" data-squisq-video-clip-start="2" data-squisq-video-clip-end="5"></video>';
    expect(
      deriveTemplateInputs('videoWithCaption', 'Clip', parseMarkdown(body).children),
    ).toMatchObject({ videoSrc: 'a.mp4', clipStart: 2, clipEnd: 5 });
  });

  it('makes no card of a video link among paragraphs', () => {
    const body = 'First: one\n\nSecond: two\n\nhttps://youtu.be/dQw4w9WgXcQ';
    expect(deriveTemplateInputs('cards', 'A', parseMarkdown(body).children)).toMatchObject({
      items: ['First: one', 'Second: two'],
    });
  });

  const derive = (template: string, heading: string, body: string) =>
    deriveTemplateInputs(template, heading, parseMarkdown(body).children);

  it('gives pullQuote its backdrop from the first body image and the quote from the prose', () => {
    expect(
      derive('pullQuote', 'Pull Quote', '![Harbor](/media/harbor.svg)\n\nMake it visible.'),
    ).toEqual({
      text: 'Make it visible.',
      backgroundImage: { src: '/media/harbor.svg', alt: 'Harbor' },
    });
    expect(derive('pullQuote', 'Pull Quote', 'No image here.')).toEqual({ text: 'No image here.' });
  });

  it('gives videoPullQuote its clip from a body video tag', () => {
    expect(
      derive(
        'videoPullQuote',
        'Motion',
        '<video src="/media/clip.mp4" poster="/media/poster.svg" aria-label="Poster"></video>\n\nStill frame first.',
      ),
    ).toEqual({
      text: 'Still frame first.',
      backgroundVideo: { src: '/media/clip.mp4', posterSrc: '/media/poster.svg', alt: 'Poster' },
    });
  });

  it('keeps bullets as bullets and numbers only ordered lists', () => {
    expect(derive('list', 'Steps', '- one\n- two')).toMatchObject({ ordered: false });
    expect(derive('list', 'Steps', '1. one\n2. two')).toMatchObject({ ordered: true });
  });

  it('turns the heading into the twoColumn header band', () => {
    expect(derive('twoColumn', 'Two Approaches', '')).toEqual({ header: 'Two Approaches' });
    expect(derive('twoColumn', '', '')).toBeNull();
  });

  it('reads the two columns from a body list of two items', () => {
    expect(
      derive('twoColumn', 'Two Approaches', '- Markdown: portable\n- Visual editors: immediate'),
    ).toEqual({
      header: 'Two Approaches',
      left: { label: 'Markdown', sublabel: 'portable' },
      right: { label: 'Visual editors', sublabel: 'immediate' },
    });
    // A short item is its own label.
    expect(derive('twoColumn', '', '- Before\n- After')).toEqual({
      left: { label: 'Before' },
      right: { label: 'After' },
    });
    // Three items, or an item that is a sentence, are not two columns.
    expect(derive('twoColumn', 'Options', '- One\n- Two\n- Three')).toEqual({ header: 'Options' });
    expect(
      derive(
        'twoColumn',
        'Options',
        '- Fast\n- A much longer item that reads as a sentence, not as a label',
      ),
    ).toEqual({ header: 'Options' });
  });

  it('does not echo the heading into an empty explanation, definition or description', () => {
    expect(derive('factCard', 'Reusable blocks', '')).toEqual({
      fact: 'Reusable blocks',
      explanation: '',
    });
    expect(derive('definitionCard', 'Gezellig', '')).toEqual({ term: 'Gezellig', definition: '' });
    expect(derive('dateEvent', 'July 14', '')).toEqual({ date: 'July 14', description: '' });
  });
});
