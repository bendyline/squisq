import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { LinearDocView } from '../LinearDocView';
import { PAGE_BASE_CSS } from '@bendyline/squisq/doc';
import type { Doc, Block } from '@bendyline/squisq/schemas';
import {
  DARK_SURFACE,
  DEFAULT_THEME,
  LIGHT_SURFACE,
  resolveTheme,
} from '@bendyline/squisq/schemas';
import type {
  MarkdownBlockNode,
  MarkdownInlineNode,
  MarkdownHeading,
} from '@bendyline/squisq/markdown';

// ── Helpers ────────────────────────────────────────────────────────

function text(value: string): MarkdownInlineNode {
  return { type: 'text', value };
}

function paragraph(...children: MarkdownInlineNode[]): MarkdownBlockNode {
  return { type: 'paragraph', children };
}

function mkHeading(depth: 1 | 2 | 3, value: string): MarkdownHeading {
  return { type: 'heading', depth, children: [text(value)] };
}

function mkBlock(overrides: Partial<Block> = {}): Block {
  return {
    id: 'block-1',
    startTime: 0,
    duration: 3,
    audioSegment: 0,
    ...overrides,
  };
}

function mkDoc(blocks: Block[]): Doc {
  return {
    articleId: 'test-article',
    duration: 10,
    blocks,
    audio: { segments: [] },
  };
}

// ── Tests ──────────────────────────────────────────────────────────

describe('LinearDocView', () => {
  it('renders a scrollable container', () => {
    const doc = mkDoc([
      mkBlock({
        id: 'preamble',
        contents: [paragraph(text('Introduction text'))],
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const el = container.querySelector('.squisq-linear');
    expect(el).toBeTruthy();
    expect((el as HTMLElement).style.overflowY).toBe('auto');
  });

  it('globally scrolls with up and down arrows when enabled', () => {
    const doc = mkDoc([mkBlock({ contents: [paragraph(text('Scrollable body'))] })]);
    const { container } = render(<LinearDocView doc={doc} globalKeyboardShortcuts />);
    const scroller = container.querySelector<HTMLElement>('.squisq-linear')!;
    const scrollBy = vi.fn();
    Object.defineProperty(scroller, 'scrollBy', { configurable: true, value: scrollBy });

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    fireEvent.keyDown(document, { key: 'ArrowUp' });

    expect(scrollBy).toHaveBeenNthCalledWith(1, { top: 64, behavior: 'smooth' });
    expect(scrollBy).toHaveBeenNthCalledWith(2, { top: -64, behavior: 'smooth' });
  });

  it('renders preamble content (no heading)', () => {
    const doc = mkDoc([
      mkBlock({
        id: 'preamble',
        contents: [paragraph(text('Preamble body'))],
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    // Should render paragraph but no heading
    expect(container.textContent).toContain('Preamble body');
    const headings = container.querySelectorAll('h1, h2, h3');
    expect(headings.length).toBe(0);
  });

  it('renders non-annotated block with heading + content', () => {
    const doc = mkDoc([
      mkBlock({
        id: 'section-1',
        sourceHeading: mkHeading(2, 'My Section'),
        contents: [paragraph(text('Section body text'))],
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.querySelector('h2')?.textContent).toBe('My Section');
    expect(container.textContent).toContain('Section body text');
  });

  it('feeds imageWithCaption blocks the first body image as imageSrc', () => {
    // Regression: without auto-extracting imageSrc from contents, the
    // section renders an <img> with `src=undefined` — a broken figure in
    // Page (linear) mode.
    const doc = mkDoc([
      mkBlock({
        id: 'img-1',
        sourceHeading: {
          type: 'heading',
          depth: 1,
          children: [text('Mike Ammerlaan')],
          templateAnnotation: { template: 'imageWithCaption' },
        },
        contents: [paragraph({ type: 'image', url: 'mikehome_files/profile.png', alt: 'Mike' })],
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const section = container.querySelector('section[data-template="imageWithCaption"]');
    expect(section).toBeTruthy();
    const img = section!.querySelector('img');
    expect(img).toBeTruthy();
    expect(img!.getAttribute('src')).toContain('mikehome_files/profile.png');
  });

  it('extracts imageSrc from raw HTML <img> (resized image)', () => {
    // The WYSIWYG editor emits `<img src width>` for resized images
    // because markdown shorthand has no width syntax. The linear view
    // must read that form too, or every resized imageWithCaption block
    // renders as a broken card.
    const doc = mkDoc([
      mkBlock({
        id: 'img-2',
        sourceHeading: {
          type: 'heading',
          depth: 1,
          children: [text('Resized')],
          templateAnnotation: { template: 'imageWithCaption' },
        },
        contents: [
          {
            type: 'htmlBlock',
            rawHtml: '<img alt="resized" src="resized.png" width="194">',
            htmlChildren: [
              {
                type: 'htmlElement',
                tagName: 'img',
                attributes: { src: 'resized.png', alt: 'resized', width: '194' },
                children: [],
                selfClosing: true,
              },
            ],
          } as unknown as MarkdownBlockNode,
        ],
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const section = container.querySelector('section[data-template="imageWithCaption"]');
    expect(section).toBeTruthy();
    const img = section!.querySelector('img');
    expect(img?.getAttribute('src')).toContain('resized.png');
  });

  it('renders annotated sectionHeader as an HTML banner section (no SVG)', () => {
    const doc = mkDoc([
      mkBlock({
        id: 'annotated-1',
        template: 'sectionHeader',
        sourceHeading: {
          type: 'heading',
          depth: 2,
          children: [text('Visual Block')],
          templateAnnotation: {
            template: 'sectionHeader',
          },
        },
        contents: [paragraph(text('Body'))],
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const section = container.querySelector('[data-section-kind="banner"]');
    expect(section).toBeTruthy();
    expect(section!.textContent).toContain('Visual Block');
    // Text-first templates render reflowable HTML, not slide SVG.
    expect(section!.querySelector('svg')).toBeNull();
  });

  it('renders spatial templates as SVG inside a responsive canvas section', () => {
    const doc = mkDoc([
      mkBlock({
        id: 'diagram-1',
        template: 'diagram',
        templateData: {
          nodes: [
            { id: 'a', label: 'A', x: 0, y: 0 },
            { id: 'b', label: 'B', x: 40, y: 0 },
          ],
          edges: [{ source: 'a', target: 'b' }],
        },
      } as Partial<Block>),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    const section = container.querySelector('[data-section-kind="canvas-embed"]');
    expect(section).toBeTruthy();
    const canvas = section!.querySelector('.squisq-page-canvas');
    expect(canvas).toBeTruthy();
    expect(canvas!.querySelector('svg')).toBeTruthy();
  });

  it('renders transform-generated template blocks without authoring nodes', () => {
    const doc = mkDoc([
      mkBlock({
        id: 'transform-stat',
        template: 'statHighlight',
        stat: '42%',
        description: 'Year-over-year growth',
      } as Partial<Block>),
    ]);

    const { container } = render(<LinearDocView doc={doc} />);
    const section = container.querySelector('[data-block-id="transform-stat"]');
    expect(section?.getAttribute('data-template')).toBe('statHighlight');
    expect(section?.getAttribute('data-section-kind')).toBe('stat-band');
    expect(section?.textContent).toContain('42%');
    expect(section?.textContent).toContain('Year-over-year growth');
  });

  it('renders children recursively', () => {
    const doc = mkDoc([
      mkBlock({
        id: 'parent',
        sourceHeading: mkHeading(1, 'Parent'),
        contents: [paragraph(text('Parent body'))],
        children: [
          mkBlock({
            id: 'child',
            sourceHeading: mkHeading(2, 'Child'),
            contents: [paragraph(text('Child body'))],
          }),
        ],
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.querySelector('h1')?.textContent).toBe('Parent');
    expect(container.querySelector('h2')?.textContent).toBe('Child');
    expect(container.textContent).toContain('Parent body');
    expect(container.textContent).toContain('Child body');
  });

  it('assigns unique pre-order indices across nested and top-level blocks', () => {
    const doc = mkDoc([
      mkBlock({
        id: 'parent',
        children: [mkBlock({ id: 'child' })],
      }),
      mkBlock({ id: 'sibling' }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    expect(
      Array.from(container.querySelectorAll('.squisq-linear-section')).map((node) =>
        node.getAttribute('data-block-index'),
      ),
    ).toEqual(['0', '1', '2']);
  });

  it('shows the final number of a canvas section, for a page has no clock', () => {
    const position = { x: 100, y: 100, width: 600, height: 100 };
    const style = { fontSize: 40, color: '#fff' };
    const animation = { type: 'countUp' as const, duration: 1 };
    const stat = { id: 's', type: 'text' as const, position, content: { text: '73%', style } };
    const doc = mkDoc([mkBlock({ layers: [{ ...stat, animation }] })]);
    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.querySelector('svg text')?.textContent?.trim()).toBe('73%');
  });

  it('does not render SVG for non-annotated blocks', () => {
    const doc = mkDoc([
      mkBlock({
        id: 'plain',
        sourceHeading: mkHeading(2, 'Plain Section'),
        contents: [paragraph(text('Just text'))],
      }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('applies custom className', () => {
    const doc = mkDoc([mkBlock({ id: 'x', contents: [] })]);
    const { container } = render(<LinearDocView doc={doc} className="my-class" />);
    expect(container.querySelector('.squisq-linear.my-class')).toBeTruthy();
  });

  it('sets data-block-id on each section', () => {
    const doc = mkDoc([
      mkBlock({ id: 'alpha', contents: [] }),
      mkBlock({ id: 'beta', contents: [] }),
    ]);
    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.querySelector('[data-block-id="alpha"]')).toBeTruthy();
    expect(container.querySelector('[data-block-id="beta"]')).toBeTruthy();
  });

  it("falls back to the document's own theme, like the player", () => {
    const blocks = [mkBlock({ id: 'b', contents: [paragraph(text('hi'))] })];
    const standard = render(<LinearDocView doc={mkDoc(blocks)} />).container;
    const magazine = render(
      <LinearDocView doc={{ ...mkDoc(blocks), themeId: 'magazine' }} />,
    ).container;
    const background = (root: HTMLElement) =>
      (root.querySelector('.squisq-linear') as HTMLElement).style.background;
    const probe = document.createElement('div');
    probe.style.background = resolveTheme('magazine').colors.background;
    expect(background(magazine)).toBe(probe.style.background);
    expect(background(standard)).toBe('rgb(255, 255, 255)');
    expect(background(magazine)).not.toBe(background(standard));
  });

  it('light surface overlays the theme background', () => {
    const doc = mkDoc([mkBlock({ id: 'b', contents: [paragraph(text('hi'))] })]);
    const { container } = render(
      <LinearDocView doc={doc} theme={resolveTheme('magazine')} surface={LIGHT_SURFACE} />,
    );
    const el = container.querySelector('.squisq-linear') as HTMLElement;
    // React inline style background may round-trip as hex or rgb; compare the
    // colour-normalized value by mounting a plain div with the expected.
    const probe = document.createElement('div');
    probe.style.background = LIGHT_SURFACE.background;
    expect(el.style.background).toBe(probe.style.background);
  });

  it('dark surface overlays the theme background', () => {
    const doc = mkDoc([mkBlock({ id: 'b', contents: [paragraph(text('hi'))] })]);
    const { container } = render(
      <LinearDocView doc={doc} theme={DEFAULT_THEME} surface={DARK_SURFACE} />,
    );
    const el = container.querySelector('.squisq-linear') as HTMLElement;
    const probe = document.createElement('div');
    probe.style.background = DARK_SURFACE.background;
    expect(el.style.background).toBe(probe.style.background);
  });
});

describe('LinearDocView markdown prop', () => {
  it('renders from the markdown prop when no doc is given', () => {
    const { container } = render(<LinearDocView markdown={'# From Markdown\n\nParagraph body.'} />);
    expect(container.textContent).toContain('From Markdown');
    expect(container.textContent).toContain('Paragraph body.');
  });

  it('threads opt-in fenced-code copying through the page renderer', () => {
    const code = '$ node packages/tooling/dist/cli.mjs components';
    const onCopyCode = vi.fn();
    const { getByRole } = render(
      <LinearDocView
        markdown={`# Commands\n\n\`\`\`shell\n${code}\n\`\`\``}
        showCodeCopyButton
        onCopyCode={onCopyCode}
      />,
    );

    fireEvent.click(getByRole('button', { name: 'Copy code to clipboard' }));
    expect(onCopyCode).toHaveBeenCalledWith(code, { language: 'shell' });
  });

  it('adds extra spacing between blank-line-separated paragraphs', () => {
    const { container } = render(
      <LinearDocView markdown={'First paragraph.\n\nSecond paragraph.'} />,
    );
    const paragraphs = container.querySelectorAll('.squisq-md-p');
    const styles = container.querySelector('style[data-squisq-page]')?.textContent;

    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]?.nextElementSibling).toBe(paragraphs[1]);
    expect(styles).toContain('.squisq-page-prose p + p');
    expect(styles).toContain('margin-top: 1.25em');
  });

  it('doc wins over markdown when both are provided', () => {
    const doc = mkDoc([mkBlock({ id: 'b', contents: [paragraph(text('Doc body wins'))] })]);
    const { container } = render(<LinearDocView doc={doc} markdown="# Markdown Loses" />);
    expect(container.textContent).toContain('Doc body wins');
    expect(container.textContent).not.toContain('Markdown Loses');
  });

  it('renders an empty container when neither doc nor markdown is given', () => {
    const { container } = render(<LinearDocView />);
    expect(container.querySelector('.squisq-linear--empty')).toBeTruthy();
  });
});

describe('LinearDocView unknown template annotations', () => {
  it('renders the canonical visible fallback without hidden console output', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const doc = mkDoc([
      mkBlock({
        id: 'unknown-1',
        sourceHeading: {
          type: 'heading',
          depth: 2,
          children: [text('Mystery Section')],
          templateAnnotation: { template: 'no-such-template-xyz' },
        },
        contents: [paragraph(text('Fallback body content'))],
      }),
    ]);

    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.textContent).toContain('Mystery Section');
    expect(container.textContent).toContain('Fallback body content');
    expect(container.textContent).toContain('Unknown template "no-such-template-xyz"');
    expect(container.querySelector('[data-section-kind="callout"]')).not.toBeNull();
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

describe('LinearDocView custom template materialization', () => {
  it('renders document-scoped templates through the canonical API', () => {
    const doc: Doc = {
      ...mkDoc([
        mkBlock({
          id: 'custom-1',
          sourceHeading: {
            type: 'heading',
            depth: 2,
            children: [text('Custom Hero')],
            templateAnnotation: { template: 'hero' },
          },
          contents: [paragraph(text('Custom body'))],
        }),
      ]),
      customTemplates: [
        {
          name: 'hero',
          label: 'Hero',
          viewport: { width: 1920, height: 1080 },
          layers: [
            {
              id: 'hero-title',
              type: 'text',
              position: { x: '5%', y: '10%', width: '90%' },
              content: { text: '{title}: {content}', style: { fontSize: 48, color: '#000000' } },
            },
          ],
        },
      ],
    };

    const { container } = render(<LinearDocView doc={doc} />);
    expect(container.textContent).toContain('Custom Hero: Custom body');
    expect(container.textContent).not.toContain('Unknown template');
  });
});

describe('LinearDocView on a server', () => {
  it('writes its stylesheet so that a browser reads every rule', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToString(<LinearDocView doc={mkDoc([])} />);
    expect(host.querySelector('style[data-squisq-page]')?.textContent).toBe(PAGE_BASE_CSS);
  });
});
