import { describe, it, expect } from 'vitest';
import {
  buildSlideChromeLayers,
  escapeHeaderFooterText,
  fillHeaderFooterText,
  formatHeaderFooterDate,
  formatHeaderFooterSource,
  hasHeaderFooterContent,
  headerFooterUsesPlaceholder,
  parseHeaderFooter,
  readHeaderFooterSource,
  resolveDocHeaderFooter,
  slideChromeMetrics,
  slideChromeNumbering,
  splitHeaderFooterPlaceholders,
  splitHeaderFooterZones,
  withSlideChrome,
  withoutHeaderFooterDirectives,
  type HeaderFooterContent,
} from '../doc/headerFooter/index';
import { materializeBlockLayers } from '../doc/materializeBlockLayers';
import { expandDocBlocks } from '../doc/templates/index';
import { parseMarkdown } from '../markdown/parse';
import { extractPlainText } from '../markdown/utils';
import { DEFAULT_THEME } from '../schemas/themeLibrary';
import { VIEWPORT_PRESETS } from '../schemas/Viewport';
import type { Block, Layer, TextLayer } from '../schemas/Doc';
import type { MarkdownInlineNode } from '../markdown/types';

const NOW = new Date(2026, 11, 12, 18, 30); // Dec 12 2026, local evening

function zoneText(nodes: MarkdownInlineNode[] | undefined): string {
  return (nodes ?? []).map((node) => extractPlainText(node)).join('');
}

function rowTexts(content: HeaderFooterContent) {
  return content.rows.map((row) => ({
    left: zoneText(row.left),
    center: zoneText(row.center),
    right: zoneText(row.right),
  }));
}

describe('readHeaderFooterSource', () => {
  it('reads both keys, trimming, and ignores blank values', () => {
    expect(readHeaderFooterSource({ 'squisq-header': '  Acme  ', 'squisq-footer': '   ' })).toEqual(
      { header: 'Acme' },
    );
  });

  it('keeps a footer that YAML typed as a number', () => {
    expect(readHeaderFooterSource({ 'squisq-footer': 2026 })).toEqual({ footer: '2026' });
  });

  it('returns nothing for a document without frontmatter', () => {
    expect(readHeaderFooterSource(undefined)).toEqual({});
  });
});

describe('splitHeaderFooterZones', () => {
  it('splits at a pipe with space on both sides', () => {
    expect(splitHeaderFooterZones('A | B | C')).toEqual(['A', 'B', 'C']);
  });

  it('keeps an escaped pipe, a pipe inside a word and a pipe in a code span', () => {
    expect(splitHeaderFooterZones('a\\|b | x|y | `p | q`')).toEqual(['a\\|b', 'x|y', '`p | q`']);
  });

  it('splits at a pipe on the line edge', () => {
    expect(splitHeaderFooterZones('| Right')).toEqual(['', 'Right']);
    expect(splitHeaderFooterZones('Left |')).toEqual(['Left', '']);
  });
});

describe('parseHeaderFooter', () => {
  it('reads one zone as centered, two as left/right, three as left/center/right', () => {
    expect(rowTexts(parseHeaderFooter('Only'))).toEqual([{ left: '', center: 'Only', right: '' }]);
    expect(rowTexts(parseHeaderFooter('L | R'))).toEqual([{ left: 'L', center: '', right: 'R' }]);
    expect(rowTexts(parseHeaderFooter('L | C | R'))).toEqual([
      { left: 'L', center: 'C', right: 'R' },
    ]);
  });

  it('keeps empty zones empty', () => {
    expect(parseHeaderFooter('| Page {[page]}').rows[0]).toEqual({
      right: [{ type: 'text', value: 'Page {[page]}' }],
    });
    expect(parseHeaderFooter('| Center |').rows[0].center).toBeDefined();
  });

  it('keeps extra separators as literal pipes in the center', () => {
    expect(rowTexts(parseHeaderFooter('a | b | c | d'))).toEqual([
      { left: 'a', center: 'b | c', right: 'd' },
    ]);
  });

  it('reads an escaped pipe as a pipe, not a separator', () => {
    expect(rowTexts(parseHeaderFooter('Q3 \\| Q4'))).toEqual([
      { left: '', center: 'Q3 | Q4', right: '' },
    ]);
  });

  it('reads a zone that looks like a block as its text', () => {
    for (const source of ['- {[page]} -', '# Draft', '1. First', '> Quote', '---']) {
      const content = parseHeaderFooter(source);
      expect(zoneText(content.rows[0].center)).toBe(source);
    }
  });

  it('keeps a lone placeholder as text, never a block tag', () => {
    expect(parseHeaderFooter('{[date]}').rows[0].center).toEqual([
      { type: 'text', value: '{[date]}' },
    ]);
    expect(parseHeaderFooter('{[date:short]}').rows[0].center).toEqual([
      { type: 'text', value: '{[date:short]}' },
    ]);
  });

  it('keeps inline formatting, links and icons', () => {
    const [row] = parseHeaderFooter('**Acme** | [site](https://acme.test) {[fa-solid:star]}').rows;
    expect(row.left?.[0].type).toBe('strong');
    expect(row.right?.map((node) => node.type)).toEqual(['link', 'text', 'inlineIcon']);
  });

  it('reads one row per non-blank line', () => {
    expect(parseHeaderFooter('One\n\nTwo | 2').rows).toHaveLength(2);
  });

  it('carries no source positions', () => {
    expect(JSON.stringify(parseHeaderFooter('**A** | B'))).not.toContain('position');
  });
});

describe('placeholders', () => {
  it('splits text into literal runs and placeholders', () => {
    expect(splitHeaderFooterPlaceholders('Page {[page]} of {[PAGES]} · {[date:iso]}')).toEqual([
      'Page ',
      { kind: 'page', token: '{[page]}' },
      ' of ',
      { kind: 'pages', token: '{[PAGES]}' },
      ' · ',
      { kind: 'date', format: 'iso', token: '{[date:iso]}' },
    ]);
  });

  it('fills page, total and the three date forms', () => {
    const values = { page: 3, pages: 10, now: NOW };
    expect(fillHeaderFooterText('Page {[page]} of {[pages]}', values)).toBe('Page 3 of 10');
    expect(fillHeaderFooterText('{[date]}', values)).toBe('December 12, 2026');
    expect(fillHeaderFooterText('{[date:short]}', values)).toBe('12/12/2026');
    expect(fillHeaderFooterText('{[date:iso]}', values)).toBe('2026-12-12');
  });

  it('formats the ISO date from the local calendar day', () => {
    expect(formatHeaderFooterDate(new Date(2026, 0, 5, 23, 59), 'iso')).toBe('2026-01-05');
  });

  it('falls back to en-US for an unusable locale', () => {
    expect(formatHeaderFooterDate(NOW, 'long', 'not a locale!')).toBe('December 12, 2026');
  });

  it('reports which placeholders a header uses', () => {
    const content = parseHeaderFooter('**{[page]}** of {[pages]}');
    expect(headerFooterUsesPlaceholder(content, 'page')).toBe(true);
    expect(headerFooterUsesPlaceholder(content, 'date')).toBe(false);
  });
});

describe('formatHeaderFooterSource', () => {
  it('writes zones back in the form parseHeaderFooter reads', () => {
    const rows = [
      { center: 'Only' },
      { left: 'L', right: 'R' },
      { left: 'L', center: 'C', right: 'R' },
      { right: 'R' },
      { left: 'L' },
      { center: 'C', right: 'R' },
    ];
    const source = formatHeaderFooterSource(rows);
    expect(source).toBe('Only\nL | R\nL | C | R\n| R\nL |\n| C | R');
    expect(rowTexts(parseHeaderFooter(source))).toEqual(
      rows.map((row) => ({
        left: row.left ?? '',
        center: row.center ?? '',
        right: row.right ?? '',
      })),
    );
  });

  it('escapes text so it reads back verbatim, placeholders kept', () => {
    const text = 'a | *b* [c] {[page]}';
    const escaped = escapeHeaderFooterText(text);
    expect(escaped).toBe('a \\| \\*b\\* \\[c\\] {[page]}');
    expect(rowTexts(parseHeaderFooter(escaped))[0].center).toBe(text);
  });

  it.each([
    '~~Draft~~',
    '~Draft~',
    'AT&amp;T',
    '&copy; 2026 Acme',
    'Smith & Sons',
    'Status:Draft',
    'état:été',
    ':::note',
    'From 9:30, $x$ or $5',
    'https://example.com/~ann/a_b_c?x=1',
  ])('keeps %s as the text it is', (text) => {
    expect(rowTexts(parseHeaderFooter(escapeHeaderFooterText(text)))).toEqual([
      { left: '', center: text, right: '' },
    ]);
  });
});

describe('resolveDocHeaderFooter', () => {
  it('reads the frontmatter keys', () => {
    const doc = parseMarkdown('---\nsquisq-header: Acme | Q3\n---\n\n# Body\n');
    const resolved = resolveDocHeaderFooter(doc);
    expect(rowTexts(resolved.header!)).toEqual([{ left: 'Acme', center: '', right: 'Q3' }]);
    expect(resolved.footer).toBeUndefined();
  });

  it('falls back to the legacy docx directives, default story first', () => {
    const doc = parseMarkdown(
      '# Body\n\n:::docx-footer{type="first"}\nFirst page\n:::\n\n:::docx-footer{type="default"}\nEvery page\n:::\n',
    );
    expect(rowTexts(resolveDocHeaderFooter(doc).footer!)).toEqual([
      { left: '', center: 'Every page', right: '' },
    ]);
    expect(withoutHeaderFooterDirectives(doc.children).map((node) => node.type)).toEqual([
      'heading',
    ]);
  });

  it('prefers the frontmatter key over a legacy directive', () => {
    const doc = parseMarkdown('---\nsquisq-footer: New\n---\n\n:::docx-footer\nOld\n:::\n');
    expect(rowTexts(resolveDocHeaderFooter(doc).footer!)[0].center).toBe('New');
  });
});

describe('buildSlideChromeLayers', () => {
  const viewport = VIEWPORT_PRESETS.landscape;
  const headerFooter = {
    header: parseHeaderFooter('**Acme** | Q3 Review'),
    footer: parseHeaderFooter('Confidential | {[date]} | Page {[page]} of {[pages]}'),
    now: NOW,
  };

  it('draws one keep-size text layer per zone, header above footer', () => {
    const layers = buildSlideChromeLayers(headerFooter, {
      theme: DEFAULT_THEME,
      viewport,
      page: 3,
      pages: 10,
    });
    expect(layers.map((layer) => layer.id)).toEqual([
      'header-footer-header-0-left',
      'header-footer-header-0-right',
      'header-footer-footer-0-left',
      'header-footer-footer-0-center',
      'header-footer-footer-0-right',
    ]);
    for (const layer of layers) {
      expect(layer.content.style.keepSize).toBe(true);
      expect(layer.content.html).toBeTruthy();
    }
    const [headerLeft, , , footerCenter, footerRight] = layers;
    expect(headerLeft.content.html).toBe('<strong>Acme</strong>');
    expect(footerCenter.content.text).toBe('December 12, 2026');
    expect(footerRight.content.text).toBe('Page 3 of 10');
    expect(footerRight.content.style.textAlign).toBe('right');
    const { edge } = slideChromeMetrics(viewport);
    expect(headerLeft.position.y).toBe(edge);
    expect(Number(footerRight.position.y) + Number(footerRight.position.height)).toBe(
      viewport.height - edge,
    );
  });

  it('marks where each live value sits in the text', () => {
    const layers = buildSlideChromeLayers(headerFooter, {
      theme: DEFAULT_THEME,
      viewport,
      page: 3,
      pages: 10,
    });
    const right = layers.find((layer) => layer.id === 'header-footer-footer-0-right')!;
    expect(right.content.paragraphs).toEqual([
      {
        text: 'Page 3 of 10',
        fields: [
          { start: 5, end: 6, kind: 'page' },
          { start: 10, end: 12, kind: 'pages' },
        ],
      },
    ]);
    const plain = layers.find((layer) => layer.id === 'header-footer-header-0-left')!;
    expect(plain.content.paragraphs).toBeUndefined();
  });

  it('switches to light text with a shadow over a full-bleed picture', () => {
    const picture: Layer = {
      id: 'bg',
      type: 'image',
      content: { src: 'a.jpg', alt: '' },
      position: { x: 0, y: 0, width: '100%', height: '100%' },
    };
    const [layer] = buildSlideChromeLayers(
      { footer: parseHeaderFooter('Acme'), now: NOW },
      { theme: DEFAULT_THEME, viewport, page: 1, pages: 1, content: [picture] },
    );
    expect(layer.content.style.color).toBe('#ffffff');
    expect(layer.content.style.shadow).toBe(true);
  });
});

describe('materializeBlockLayers with a header and footer', () => {
  const headerFooter = {
    footer: parseHeaderFooter('Page {[page]} of {[pages]}'),
    now: NOW,
  };
  const block: Block = {
    id: 'b1',
    startTime: 0,
    duration: 5,
    audioSegment: 0,
    layers: [
      {
        id: 'raw',
        type: 'shape',
        content: { shape: 'rect', fill: '#123456' },
        position: { x: 0, y: 0, width: 10, height: 10 },
      },
    ],
  };
  const chromeText = (layers: Layer[]) =>
    layers
      .filter((layer): layer is TextLayer => layer.id.startsWith('header-footer-'))
      .map((layer) => layer.content.text);

  it('is off unless asked for', () => {
    expect(chromeText(materializeBlockLayers(block, { persistentLayers: false }).layers)).toEqual(
      [],
    );
  });

  it('numbers the slide from blockIndex and totalBlocks', () => {
    const { layers } = materializeBlockLayers(block, {
      persistentLayers: false,
      headerFooter,
      blockIndex: 2,
      totalBlocks: 7,
    });
    expect(chromeText(layers)).toEqual(['Page 3 of 7']);
  });

  it('draws on template blocks, including one that falls back to content', () => {
    for (const template of ['content', 'twoColumn'] as const) {
      const { layers } = materializeBlockLayers(
        {
          id: 't',
          template,
          title: 'Hello',
          startTime: 0,
          duration: 5,
          audioSegment: 0,
          contents: [{ type: 'paragraph', children: [{ type: 'text', value: 'Body' }] }],
        } as unknown as Block,
        { persistentLayers: false, headerFooter },
      );
      expect(chromeText(layers)).toEqual(['Page 1 of 1']);
    }
  });

  it('sits between the content and the theme top layers', () => {
    const paint = (id: string): Layer => ({
      id,
      type: 'shape',
      content: { shape: 'rect', fill: '#000000' },
      position: { x: 0, y: 0, width: '100%', height: '100%' },
    });
    const { layers } = materializeBlockLayers(block, {
      headerFooter,
      persistentLayers: { bottomLayers: [paint('bottom')], topLayers: [paint('top')] },
    });
    expect(layers.map((layer) => layer.id)).toEqual([
      'bottom',
      'raw',
      'header-footer-footer-0-center',
      'top',
    ]);
  });

  it('skips a block that opts out', () => {
    const { layers } = materializeBlockLayers({ ...block, useHeaderFooter: false } as Block, {
      persistentLayers: false,
      headerFooter,
    });
    expect(chromeText(layers)).toEqual([]);
  });

  it('numbers every slide expandDocBlocks schedules', () => {
    const blocks = [0, 1, 2].map((i) => ({ ...block, id: `b${i}` }));
    const expanded = expandDocBlocks(blocks, { persistentLayers: false, headerFooter });
    expect(expanded.map((b) => chromeText(b.layers ?? []))).toEqual([
      ['Page 1 of 3'],
      ['Page 2 of 3'],
      ['Page 3 of 3'],
    ]);
  });

  it('reports no content for an empty header', () => {
    expect(hasHeaderFooterContent(parseHeaderFooter('  \n '))).toBe(false);
  });

  // The cover drawn as the first block's slide is not counted, as a cover of
  // its own is not: the slide after it is slide 1.
  it('leaves uncounted leading slides unnumbered and without a band', () => {
    const blocks = [0, 1, 2].map((i) => ({ ...block, id: `b${i}` }));
    const expanded = expandDocBlocks(blocks, {
      persistentLayers: false,
      headerFooter: { ...headerFooter, uncountedSlides: 1 },
    });
    expect(expanded.map((b) => chromeText(b.layers ?? []))).toEqual([
      [],
      ['Page 1 of 2'],
      ['Page 2 of 2'],
    ]);
  });
});

describe('slideChromeNumbering', () => {
  it('numbers from the first counted slide', () => {
    expect(slideChromeNumbering({}, 0, 3)).toEqual({ page: 1, pages: 3 });
    expect(slideChromeNumbering({ uncountedSlides: 1 }, 0, 3)).toBeNull();
    expect(slideChromeNumbering({ uncountedSlides: 1 }, 1, 3)).toEqual({ page: 1, pages: 2 });
    // Never a total below the slide's own number.
    expect(slideChromeNumbering({}, 4, 2)).toEqual({ page: 5, pages: 5 });
  });
});

describe('withSlideChrome under a header', () => {
  const viewport = VIEWPORT_PRESETS.landscape;
  const placement = { theme: DEFAULT_THEME, viewport, index: 1, total: 3 };
  const markdown = (source: string) =>
    expandDocBlocks(
      [
        {
          id: 's',
          template: 'content',
          title: 'Highlights',
          startTime: 0,
          duration: 5,
          audioSegment: 0,
          contents: parseMarkdown(source).children,
        } as unknown as Block,
      ],
      { persistentLayers: false },
    )[0]!.layers!;
  const top = (layer: Layer | undefined) => {
    const y = layer!.position.y;
    return typeof y === 'number' ? y : (parseFloat(y) / 100) * viewport.height;
  };

  it('keeps the accent rule with its headline, away from the band', () => {
    const slide = markdown('- One\n- Two\n');
    const rule = slide.find((layer) => layer.id === 'accent-rule');
    const title = slide.find((layer) => layer.id === 'title');
    expect(rule && title).toBeTruthy();

    const header = { header: parseHeaderFooter('**Acme** | Q3'), now: NOW };
    const drawn = withSlideChrome(slide, header, placement);
    const movedRule = drawn.find((layer) => layer.id === 'accent-rule')!;
    const band = drawn.find((layer) => layer.id === 'header-footer-header-0-left')!;
    const bandBottom = top(band) + Number(band.position.height);
    const ruleTop = top(movedRule);
    const ruleBottom =
      ruleTop + (parseFloat(String(movedRule.position.height)) / 100) * viewport.height;

    // Moved down, never up, and now nearer its headline than the band.
    expect(ruleTop).toBeGreaterThan(top(rule));
    expect(top(title) - ruleBottom).toBeLessThan(ruleTop - bandBottom);
    expect(ruleBottom).toBeLessThanOrEqual(top(title));
    // Nothing else moves.
    expect(drawn.find((layer) => layer.id === 'title')).toEqual(title);
  });

  it('leaves the slide alone under a footer alone', () => {
    const slide = markdown('Body.\n');
    const footer = { footer: parseHeaderFooter('Page {[page]}'), now: NOW };
    const drawn = withSlideChrome(slide, footer, placement);
    expect(drawn.slice(0, slide.length)).toEqual(slide);
    expect(drawn.slice(slide.length).map((layer) => layer.id)).toEqual([
      'header-footer-footer-0-center',
    ]);
  });
});
