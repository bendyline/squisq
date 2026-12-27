import { describe, it, expect } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { LinearDocView } from '../LinearDocView';
import type { Doc, Block } from '@bendyline/squisq/schemas';
import { THEMES } from '@bendyline/squisq/schemas';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';

function mkBlock(overrides: Partial<Block> = {}): Block {
  return {
    id: 'block-1',
    startTime: 0,
    duration: 3,
    audioSegment: 0,
    ...overrides,
  } as Block;
}

function mkDoc(blocks: Block[], extra: Partial<Doc> = {}): Doc {
  return {
    articleId: 'test-article',
    duration: 10,
    blocks,
    audio: { segments: [] },
    ...extra,
  };
}

function tmpl(template: string, id: string, extra: Record<string, unknown> = {}): Block {
  return mkBlock({ id, template, ...extra } as Partial<Block>);
}

describe('page section rendering', () => {
  it('stamps page-style token data attributes from the theme', () => {
    const doc = mkDoc([tmpl('quote', 'q1', { quote: 'hello' })]);
    const { container } = render(<LinearDocView doc={doc} theme={THEMES.magazine} />);
    const page = container.querySelector('.squisq-page') as HTMLElement;
    expect(page.getAttribute('data-family')).toBe('editorial');
    expect(page.getAttribute('data-divider')).toBe('double-rule');
    expect(page.getAttribute('data-eyebrow')).toBe('kicker');
  });

  it('shows a checklist with its boxes instead of numbers', () => {
    const doc = markdownToDoc(
      parseMarkdown('# Trip\n\nPack.\n\n## List\n\n- [ ] Tent\n- [x] Map\n'),
    );
    const { container } = render(<LinearDocView doc={doc} />);
    const boxes = Array.from(container.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
    expect(boxes.map((box) => box.checked)).toEqual([false, true]);
    expect(boxes.map((box) => box.getAttribute('aria-label'))).toEqual(['Done', 'Done']);
    expect(boxes[0]?.closest('ol')).toBeNull();
    expect(container.textContent).toContain('Tent');
  });

  it('says the title once when the first section is a list', () => {
    const doc = markdownToDoc(parseMarkdown('# Garden Club\n\n- Tulips\n- Daffodils\n'));
    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.textContent?.match(/Garden Club/g)).toHaveLength(1);
    expect(container.textContent).toContain('Daffodils');
  });

  it('two themes produce different token attributes and CSS vars', () => {
    const doc = mkDoc([tmpl('quote', 'q1', { quote: 'hello' })]);
    const a = render(<LinearDocView doc={doc} theme={THEMES['tech-dark']} />).container;
    const b = render(<LinearDocView doc={doc} theme={THEMES.gezellig} />).container;
    const pageA = a.querySelector('.squisq-page') as HTMLElement;
    const pageB = b.querySelector('.squisq-page') as HTMLElement;
    expect(pageA.getAttribute('data-family')).not.toBe(pageB.getAttribute('data-family'));
    expect(pageA.style.getPropertyValue('--squisq-page-radius')).not.toBe(
      pageB.style.getPropertyValue('--squisq-page-radius'),
    );
  });

  it('renders a cover hero from doc.startBlock and honors showCover=false', () => {
    const doc = mkDoc([tmpl('quote', 'q1', { quote: 'body quote' })], {
      startBlock: { title: 'Cover Title', subtitle: 'The subtitle', heroSrc: 'hero.jpg' },
    });
    const withCover = render(<LinearDocView doc={doc} />).container;
    const hero = withCover.querySelector('[data-section-kind="hero"]');
    expect(hero).toBeTruthy();
    expect(hero!.querySelector('h1')?.textContent).toBe('Cover Title');
    expect(hero!.querySelector('img')?.getAttribute('src')).toContain('hero.jpg');

    const withoutCover = render(<LinearDocView doc={doc} showCover={false} />).container;
    expect(withoutCover.querySelector('[data-section-kind="hero"]')).toBeNull();
  });

  it('renders stat bands with values, comparison bars, and unit meta', () => {
    const doc = mkDoc([
      tmpl('comparisonBar', 'cmp', {
        leftLabel: 'North',
        leftValue: 30,
        rightLabel: 'South',
        rightValue: 60,
        unit: 'km',
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const section = container.querySelector('[data-section-kind="stat-band"]')!;
    expect(section.textContent).toContain('North');
    expect(section.textContent).toContain('km');
    const bars = section.querySelectorAll<HTMLElement>('.squisq-page-stat-bar');
    expect(bars).toHaveLength(2);
    expect(bars[0].style.width).toBe('50%');
    expect(bars[1].style.width).toBe('100%');
  });

  it('renders feature splits with media side variants', () => {
    const doc = mkDoc([
      tmpl('leftFeature', 'f1', { imageSrc: 'l.png', title: 'Left', body: 'lb' }),
      tmpl('rightFeature', 'f2', { imageSrc: 'r.png', title: 'Right', body: 'rb' }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const features = container.querySelectorAll('.squisq-page-feature');
    expect(features).toHaveLength(2);
    expect(features[0].classList.contains('squisq-page-feature--media-right')).toBe(false);
    expect(features[1].classList.contains('squisq-page-feature--media-right')).toBe(true);
  });

  it('lazy-loads section images with decoding=async', () => {
    const doc = mkDoc([
      tmpl('photoGrid', 'grid', {
        images: [
          { src: 'a.png', alt: 'a' },
          { src: 'b.png', alt: 'b' },
        ],
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const imgs = container.querySelectorAll('img');
    expect(imgs.length).toBe(2);
    for (const img of imgs) {
      expect(img.getAttribute('loading')).toBe('lazy');
      expect(img.getAttribute('decoding')).toBe('async');
    }
  });

  it('renders dataTable with alignment and item lists with entries', () => {
    const doc = mkDoc([
      tmpl('dataTable', 'tbl', {
        title: 'Numbers',
        headers: ['Name', 'Score'],
        rows: [['Ada', '99']],
        align: [null, 'right'],
      }),
      tmpl('list', 'lst', {
        title: 'Steps',
        items: ['One', 'Two', 'Three'],
        contents: parseMarkdown('- [One](../one.md)\n- Two\n- Three').children,
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const table = container.querySelector('.squisq-page-table')!;
    expect(table.querySelectorAll('th')[1].style.textAlign).toBe('right');
    expect(table.textContent).toContain('Ada');
    const items = container.querySelectorAll('.squisq-page-items li');
    expect(items).toHaveLength(3);
    expect(items[0].querySelector('a')?.getAttribute('href')).toBe('../one.md');
    expect(items[2].textContent).toBe('Three');
  });

  it('renders timeline milestones and consecutive rails as sibling sections', () => {
    const doc = mkDoc([
      tmpl('dateEvent', 'd1', { date: '1969', description: 'Moon landing' }),
      tmpl('dateEvent', 'd2', { date: '1970', description: 'Apollo 13' }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const rails = container.querySelectorAll('[data-section-kind="timeline-rail"]');
    expect(rails).toHaveLength(2);
    expect(rails[0].textContent).toContain('1969');
    expect(rails[1].textContent).toContain('Apollo 13');
  });

  it('applies per-section accent scheme custom properties', () => {
    const doc = mkDoc([tmpl('sectionHeader', 's1', { title: 'Banner', colorScheme: 'teal' })]);
    const { container } = render(<LinearDocView doc={doc} theme={THEMES.standard} />);
    const section = container.querySelector<HTMLElement>('[data-section-kind="banner"]')!;
    expect(section.style.getPropertyValue('--squisq-page-accent')).toBe(
      THEMES.standard.colorSchemes.teal.accent,
    );
  });

  it('gives tech-dark canvas embeds the terminal frame hint', () => {
    const doc = mkDoc([
      tmpl('diagram', 'dg', {
        templateData: { nodes: [{ id: 'a', label: 'A', x: 0, y: 0 }], edges: [] },
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} theme={THEMES['tech-dark']} />);
    expect(container.querySelector('.squisq-page-canvas--terminal')).toBeTruthy();
  });

  it('renders video figures through the inline video player', () => {
    const doc = mkDoc([
      tmpl('videoWithCaption', 'v1', {
        videoSrc: 'clip.mp4',
        videoAlt: 'clip',
        clipStart: 0,
        clipEnd: 5,
        caption: 'A clip',
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const figure = container.querySelector('[data-section-kind="media-figure"]')!;
    expect(figure.querySelector('video')).toBeTruthy();
    expect(figure.textContent).toContain('A clip');
  });

  it('quote bands over media render a backdrop and attribution', () => {
    const doc = mkDoc([
      tmpl('pullQuote', 'pq', {
        text: 'To the stars',
        attribution: 'A. Author',
        backgroundImage: { src: 'stars.jpg', alt: 'stars' },
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const section = container.querySelector('[data-section-kind="quote-band"]')!;
    expect(section.classList.contains('squisq-page-section--bg-media')).toBe(true);
    expect(section.querySelector('.squisq-page-quote-backdrop img')).toBeTruthy();
    expect(section.textContent).toContain('To the stars');
    expect(section.textContent).toContain('A. Author');
  });

  it.each([
    ['statHighlight', { stat: '42%', description: 'up' }],
    ['quote', { quote: 'Hello', attribution: 'A. Author' }],
    ['list', { title: 'Steps', items: ['One', 'Two'] }],
    ['dateEvent', { date: '1969', description: 'Moon landing' }],
    ['factCard', { fact: 'Water', explanation: 'Wet' }],
  ])('draws the accent image and its credit in a %s section', (template, input) => {
    const accentImage = {
      src: 'a.jpg',
      alt: 'Harbor',
      position: 'left-strip',
      credit: 'P. Photo',
      license: 'CC BY',
    };
    const doc = mkDoc([tmpl(template, 'b1', { ...input, accentImage })]);
    const { container } = render(<LinearDocView doc={doc} />);
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('/a.jpg');
    expect(img?.alt).toBe('Harbor');
    expect(container.textContent).toContain('P. Photo · CC BY');
    for (const words of Object.values(input).flat()) expect(container.textContent).toContain(words);
  });

  it.each(['standard', 'magazine'] as const)('credits a cover picture under %s', (theme) => {
    const doc = mkDoc([], {
      startBlock: { title: 'T', heroSrc: 'h.jpg', heroCredit: 'P. Photo', heroLicense: 'CC BY' },
    });
    const { container } = render(<LinearDocView doc={doc} theme={THEMES[theme]} />);
    expect(container.querySelector('img')).toBeTruthy();
    expect(container.textContent).toContain('P. Photo · CC BY');
  });

  it.each([
    ['photoGrid', { images: [{ src: 'h.jpg', alt: '', credit: 'P. Photo' }] }],
    ['pullQuote', { text: 'Q', backgroundImage: { src: 'h.jpg', alt: '', credit: 'P. Photo' } }],
  ])('credits the pictures of a %s section', (template, input) => {
    const doc = mkDoc([tmpl(template, 'b1', input)]);
    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.querySelector('.squisq-page-media-credit')?.textContent).toBe('P. Photo');
  });

  it('draws comparison bars in proportion, however small the values', () => {
    const widths = (leftValue: number, rightValue: number) => {
      const doc = mkDoc([tmpl('comparisonBar', 'cmp', { leftValue, rightValue })]);
      const { container } = render(<LinearDocView doc={doc} />);
      return [...container.querySelectorAll<HTMLElement>('.squisq-page-stat-bar')].map((bar) =>
        Math.round(parseFloat(bar.style.width)),
      );
    };
    expect(widths(0.03, 0.01)).toEqual([100, 33]);
    expect(widths(0, 0)).toEqual([0, 0]);
    expect(widths(-5, 10)).toEqual([0, 100]);
  });

  describe('a trimmed video', () => {
    /** @param reach - How far into the file the browser can move. */
    const play = (block: Block, reach = 600) => {
      const { container } = render(<LinearDocView doc={mkDoc([block])} />);
      const video = container.querySelector('video')!;
      let paused = false;
      Object.defineProperties(video, {
        currentTime: { value: 0, writable: true },
        paused: { get: () => paused },
        pause: { value: () => (paused = true) },
        seekable: { value: { length: 1, start: () => 0, end: () => reach } },
      });
      return {
        video,
        at(type: 'loadedMetadata' | 'play' | 'timeUpdate', time = video.currentTime) {
          video.currentTime = time;
          fireEvent[type](video);
          return [video.currentTime, paused];
        },
      };
    };

    it('plays from its in-point to its out-point, with its name', () => {
      const { video, at } = play(
        tmpl('videoWithCaption', 'v1', {
          videoSrc: 'v.mp4',
          clipStart: 10,
          clipEnd: 20,
          videoAlt: 'Demo',
        }),
      );
      expect(video.getAttribute('aria-label')).toBe('Demo');
      expect(at('loadedMetadata')).toEqual([10, false]);
      expect(at('timeUpdate', 15)).toEqual([15, false]);
      expect(at('timeUpdate', 20.1)).toEqual([20.1, true]);
      expect(at('play')).toEqual([10, true]);
    });

    it('loops inside its clip behind a quote', () => {
      const { at } = play(
        tmpl('videoPullQuote', 'v2', {
          text: 'Q',
          backgroundVideo: { src: 'v.mp4', alt: '', clipStart: 42, clipEnd: 51 },
        }),
      );
      expect(at('loadedMetadata')).toEqual([42, false]);
      expect(at('timeUpdate', 51.2)).toEqual([42, false]);
    });

    it.each([
      ['past the end of the file', 8],
      ['in a stream that cannot seek', 0],
    ])('plays from the start when its in-point is %s', (_, reach) => {
      const clip = { src: 'v.mp4', alt: '', clipStart: 10, clipEnd: 20 };
      const { at } = play(
        tmpl('videoPullQuote', 'v4', { text: 'Q', backgroundVideo: clip }),
        reach,
      );
      expect(at('loadedMetadata')).toEqual([0, false]);
      expect(at('timeUpdate', 3)).toEqual([3, false]);
      expect(at('timeUpdate', 20.1)).toEqual([0, false]);
    });

    it('plays whole when it has no clip range', () => {
      const { at } = play(tmpl('videoWithCaption', 'v3', { videoSrc: 'v.mp4', videoAlt: '' }));
      expect(at('timeUpdate', 500)).toEqual([500, false]);
    });
  });

  it('resolves media in the body, header and footer against basePath', () => {
    const doc = markdownToDoc(
      parseMarkdown(
        '---\nsquisq-header: "![](head.png)"\n---\n\n# T\n\nLead.\n\n## Part\n\nText ![](body.png) text\n\n<div><img src="raw.png" class="x"></div>\n\n<video src="clip.mp4" controls></video>\n\n## List\n\nIntro.\n\n- a ![](item.png)\n- b\n- c\n',
      ),
    );
    const sources = (basePath?: string) => {
      const { container } = render(
        <LinearDocView doc={doc} basePath={basePath} showCover={false} />,
      );
      return [...container.querySelectorAll('img, video')].map((el) => el.getAttribute('src'));
    };
    const files = ['head.png', 'body.png', 'raw.png', 'clip.mp4', 'item.png'];
    expect(sources('/media/')).toEqual(files.map((file) => `/media/${file}`));
    // A host that sets none keeps them beside the page.
    expect(sources()).toEqual(files.map((file) => `./${file}`));
  });

  it('gives a section the id its heading sets, on the heading or on the section', () => {
    const doc = markdownToDoc(
      parseMarkdown(
        '# T\n\nIntro.\n\n## Notes {#notes}\n\nText here.\n\n## 42% {#growth} {[statHighlight stat="42%" description="up"]}\n',
      ),
    );
    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.querySelectorAll('[id="notes"]')).toHaveLength(1);
    expect(container.querySelector('#notes')?.textContent).toBe('Notes');
    expect(container.querySelectorAll('[id="growth"]')).toHaveLength(1);
    expect(container.querySelector('#growth')?.getAttribute('data-section-kind')).toBe('stat-band');
  });
});

describe('document variant', () => {
  const report = markdownToDoc(
    parseMarkdown(
      '# Review\n\nStep: `review`. Reviewer: ayza.\n\n## Results\n\n### Parity\n\n- one\n- two\n',
    ),
  );

  it('marks the page and uses a 15px base so em sizes scale from one value', () => {
    const { container } = render(<LinearDocView doc={report} variant="document" />);
    const page = container.querySelector('.squisq-page') as HTMLElement;
    expect(page.classList.contains('squisq-page--document')).toBe(true);
    expect(page.style.fontSize).toBe('15px');
    expect(page.getAttribute('data-rhythm')).toBe('flat');

    const plain = render(<LinearDocView doc={report} />).container;
    const pagePlain = plain.querySelector('.squisq-page') as HTMLElement;
    expect(pagePlain.classList.contains('squisq-page--document')).toBe(false);
    expect(pagePlain.style.fontSize).toBe('16px');
  });

  it('renders a title-only masthead and keeps the lead paragraph formatted in the body', () => {
    const { container } = render(<LinearDocView doc={report} variant="document" />);
    const hero = container.querySelector('[data-section-kind="hero"]')!;
    expect(hero.querySelector('h1')?.textContent).toBe('Review');
    expect(hero.querySelector('.squisq-page-hero-subtitle')).toBeNull();
    const lead = container.querySelector('[data-block-index="1"]')!;
    expect(lead.querySelector('code')?.textContent).toBe('review');
  });

  it('stamps each titled section with its markdown heading level', () => {
    const { container } = render(<LinearDocView doc={report} variant="document" />);
    const levels = Array.from(container.querySelectorAll('section[data-heading-level]')).map(
      (section) => section.getAttribute('data-heading-level'),
    );
    expect(levels).toEqual(['2', '3']);
    // The list under "Parity" stays a list rather than a numbered item band.
    expect(container.querySelector('[data-section-kind="item-list"]')).toBeNull();
    expect(container.querySelectorAll('li')).toHaveLength(2);
  });
});
