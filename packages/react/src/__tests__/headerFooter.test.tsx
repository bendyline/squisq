/**
 * The document's header and footer (`squisq-header` / `squisq-footer`) in the
 * react renditions: slides through useDocPlayback, the page through
 * LinearDocView, numbered pages through PaginatedDocView.
 */

import { describe, it, expect } from 'vitest';
import { render, renderHook } from '@testing-library/react';
import { VIEWPORT_PRESETS } from '@bendyline/squisq/doc';
import type { Block, Doc, Layer, TextLayer } from '@bendyline/squisq/schemas';
import { useDocPlayback } from '../hooks/useDocPlayback';
import { LinearDocView } from '../LinearDocView';
import { PaginatedDocView } from '../PaginatedDocView';

const NOW = new Date(2026, 11, 12);
const FRONTMATTER = {
  'squisq-header': 'Acme | Q3 Review',
  'squisq-footer': '{[date]} | Page {[page]} of {[pages]}',
};

function rawBlock(id: string, startTime: number, extra: Partial<Block> = {}): Block {
  return {
    id,
    startTime,
    duration: 5,
    audioSegment: 0,
    layers: [
      {
        id: `${id}-shape`,
        type: 'shape',
        content: { shape: 'rect', fill: '#123456' },
        position: { x: 0, y: 0, width: 10, height: 10 },
      },
    ],
    ...extra,
  };
}

function templateBlock(id: string, startTime: number): Block {
  return {
    id,
    startTime,
    duration: 5,
    audioSegment: 0,
    template: 'content',
    title: `Slide ${id}`,
    contents: [{ type: 'paragraph', children: [{ type: 'text', value: 'Body' }] }],
  } as unknown as Block;
}

function chromeTexts(layers: Layer[] | undefined): string[] {
  return (layers ?? [])
    .filter((layer): layer is TextLayer => layer.id.startsWith('header-footer-'))
    .map((layer) => layer.content.text);
}

describe('useDocPlayback header and footer', () => {
  it('draws the band on every template slide, numbered', () => {
    const doc: Doc = {
      articleId: 'd',
      duration: 15,
      frontmatter: FRONTMATTER,
      blocks: [templateBlock('a', 0), templateBlock('b', 5), templateBlock('c', 10)],
      audio: { segments: [] },
    };
    const { result } = renderHook(() =>
      useDocPlayback(doc, 0, {
        viewport: VIEWPORT_PRESETS.landscape,
        headerFooter: { now: NOW },
      }),
    );
    expect(result.current.blocks.map((block) => chromeTexts(block.layers))).toEqual([
      ['Acme', 'Q3 Review', 'December 12, 2026', 'Page 1 of 3'],
      ['Acme', 'Q3 Review', 'December 12, 2026', 'Page 2 of 3'],
      ['Acme', 'Q3 Review', 'December 12, 2026', 'Page 3 of 3'],
    ]);
  });

  it('draws it on raw blocks, skipping a block that opts out', () => {
    const doc: Doc = {
      articleId: 'd',
      duration: 10,
      frontmatter: { 'squisq-footer': '{[page]}/{[pages]}' },
      blocks: [rawBlock('a', 0, { useHeaderFooter: false }), rawBlock('b', 5)],
      audio: { segments: [] },
    };
    const { result } = renderHook(() =>
      useDocPlayback(doc, 0, { viewport: VIEWPORT_PRESETS.landscape }),
    );
    expect(result.current.blocks.map((block) => chromeTexts(block.layers))).toEqual([[], ['2/2']]);
  });

  // DocPlayer passes `uncountedSlides: 1` when the cover is drawn as the
  // first block's slide, so the slide after the cover is slide 1.
  it('leaves uncounted leading slides out of the numbering', () => {
    const blocks = [templateBlock('a', 0), templateBlock('b', 5), templateBlock('c', 10)];
    const doc: Doc = {
      articleId: 'd',
      duration: 15,
      frontmatter: { 'squisq-footer': 'Page {[page]} of {[pages]}' },
      blocks: [{ ...blocks[0], useHeaderFooter: false }, blocks[1], blocks[2]],
      audio: { segments: [] },
    };
    const options = { viewport: VIEWPORT_PRESETS.landscape, headerFooter: { uncountedSlides: 1 } };
    const templated = renderHook(() => useDocPlayback(doc, 0, options));
    expect(templated.result.current.blocks.map((block) => chromeTexts(block.layers))).toEqual([
      [],
      ['Page 1 of 2'],
      ['Page 2 of 2'],
    ]);
    const raw: Doc = {
      ...doc,
      blocks: [rawBlock('a', 0, { useHeaderFooter: false }), rawBlock('b', 5), rawBlock('c', 10)],
    };
    const authored = renderHook(() => useDocPlayback(raw, 0, options));
    expect(authored.result.current.blocks.map((block) => chromeTexts(block.layers))).toEqual([
      [],
      ['Page 1 of 2'],
      ['Page 2 of 2'],
    ]);
  });

  it('draws nothing when the host turns it off or the document has none', () => {
    const doc: Doc = {
      articleId: 'd',
      duration: 5,
      frontmatter: FRONTMATTER,
      blocks: [templateBlock('a', 0)],
      audio: { segments: [] },
    };
    const off = renderHook(() => useDocPlayback(doc, 0, { headerFooter: false }));
    expect(chromeTexts(off.result.current.blocks[0].layers)).toEqual([]);
    const none = renderHook(() => useDocPlayback({ ...doc, frontmatter: {} }, 0));
    expect(chromeTexts(none.result.current.blocks[0].layers)).toEqual([]);
  });
});

describe('LinearDocView header and footer', () => {
  const doc: Doc = {
    articleId: 'd',
    duration: 3,
    frontmatter: FRONTMATTER,
    blocks: [
      {
        id: 'b1',
        startTime: 0,
        duration: 3,
        audioSegment: 0,
        contents: [{ type: 'paragraph', children: [{ type: 'text', value: 'Body text' }] }],
      },
    ],
    audio: { segments: [] },
  };

  it('renders a header above the sections and a footer below them', () => {
    const { container } = render(
      <LinearDocView doc={doc} showCover={false} headerFooter={{ now: NOW }} />,
    );
    const page = container.querySelector('.squisq-page')!;
    const header = page.querySelector('header.squisq-page-running--header')!;
    const footer = page.querySelector('footer.squisq-page-running--footer')!;
    expect(header.textContent).toBe('AcmeQ3 Review');
    expect(footer.querySelector('.squisq-page-running-zone--left')!.textContent).toBe(
      'December 12, 2026',
    );
    expect(footer.querySelector('.squisq-page-running-zone--right')!.textContent).toBe(
      'Page 1 of 1',
    );
    const children = [...page.children].map((el) => el.tagName.toLowerCase());
    expect(children.indexOf('header')).toBeLessThan(children.indexOf('section'));
    expect(children.lastIndexOf('section')).toBeLessThan(children.indexOf('footer'));
  });

  it('hides them when asked', () => {
    const { container } = render(<LinearDocView doc={doc} headerFooter={false} />);
    expect(container.querySelector('.squisq-page-running')).toBeNull();
  });

  it('numbers each page of a paginated view', () => {
    const twoPages: Doc = {
      ...doc,
      blocks: [doc.blocks[0], { ...doc.blocks[0], id: 'b2' }],
    };
    const { container } = render(
      <PaginatedDocView
        doc={twoPages}
        focusOnMount={false}
        linearViewProps={{ headerFooter: { now: NOW } }}
      />,
    );
    const rights = [...container.querySelectorAll('footer .squisq-page-running-zone--right')].map(
      (el) => el.textContent,
    );
    expect(rights).toEqual(['Page 1 of 2', 'Page 2 of 2']);
  });
});
