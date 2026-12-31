import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TextLayer as TextLayerType } from '@bendyline/squisq/schemas';
import { TextLayer } from '../layers/TextLayer';
import { iconMarker } from '@bendyline/squisq/icon-marker';
import { ALERT_COLORS_DARK, validateCustomTemplateDefinition } from '@bendyline/squisq/schemas';

const viewport = { width: 1920, height: 1080 };

function renderText(layer: TextLayerType) {
  return render(
    <svg>
      <TextLayer layer={layer} viewport={viewport} blockTime={0} />
    </svg>,
  );
}

describe('TextLayer', () => {
  it('sets the foreground directly on foreignObject content for export', () => {
    const layer: TextLayerType = {
      id: 'formatted-list-item',
      type: 'text',
      content: {
        text: 'Raw -- the Markdown source',
        html: '<strong>Raw</strong> -- the Markdown source',
        style: {
          fontSize: 34,
          color: '#0f172a',
        },
      },
      position: { x: 100, y: 200, width: 900, height: 80 },
    };

    const { container } = renderText(layer);

    const richContent = container.querySelector<HTMLElement>(
      'foreignObject [data-squisq-text-content="true"]',
    );
    const foreignObject = container.querySelector<SVGForeignObjectElement>('foreignObject');

    expect(richContent).not.toBeNull();
    // The native rich-text descendants supply their own accessible content.
    // A generic div cannot be named with aria-label.
    expect(richContent!.hasAttribute('aria-label')).toBe(false);
    expect(richContent!.style.color).toBe('rgb(15, 23, 42)');
    expect(foreignObject?.getAttribute('color')).toBe('#0f172a');
    expect(foreignObject?.style.color).toBe('rgb(15, 23, 42)');
    expect(richContent!.querySelector('strong')?.textContent).toBe('Raw');
  });

  it('exposes icon text through native text while keeping decorative glyphs hidden', () => {
    const layer: TextLayerType = {
      id: 'icon-text',
      type: 'text',
      content: {
        text: `${iconMarker('solid', 'rocket')} Ready to launch`,
        style: { fontSize: 28, color: '#fff' },
      },
      position: { x: 100, y: 200, width: 900, height: 80 },
    };
    const { container } = renderText(layer);
    const content = container.querySelector('[data-squisq-text-content]');
    expect(content?.textContent).toBe(' Ready to launch');
    expect(content?.hasAttribute('aria-label')).toBe(false);
    expect(content?.querySelector('i')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders authored lists as semantic lists with space before following prose', () => {
    const layer: TextLayerType = {
      id: 'content-body',
      type: 'text',
      content: {
        text: '• First\n• Second\n\nImplication: change is happening',
        html: '<ul><li><p>First</p></li><li><p>Second</p></li></ul><p>Implication: change is happening</p>',
        style: { fontSize: 28, color: '#fff' },
      },
      position: { x: 100, y: 200, width: 900, height: 400 },
    };

    const { container } = renderText(layer);

    expect(container.querySelectorAll('ul > li')).toHaveLength(2);
    expect(container.querySelector('ul + p')?.textContent).toBe('Implication: change is happening');
    expect(container.querySelector('style')?.textContent).toContain('margin:0 0 .7em');
    expect(container.querySelector('style')?.textContent).toContain('list-style-position:outside');
  });

  it('shows a task item’s box without a bullet beside it', () => {
    const layer: TextLayerType = {
      id: 'content-body',
      type: 'text',
      content: {
        text: '☐ Book the venue',
        html: '<ul><li data-squisq-task><span aria-hidden="true">☐ </span><p>Book the venue</p></li></ul>',
        style: { fontSize: 28, color: '#000' },
      },
      position: { x: 100, y: 200, width: 900, height: 400 },
    };
    const { container } = renderText(layer);
    // The marker attribute survives sanitizing (inline styles do not), and
    // the slide stylesheet hides that item's bullet.
    expect(container.querySelector('li[data-squisq-task]')).not.toBeNull();
    expect(container.querySelector('style')?.textContent).toContain(
      'li[data-squisq-task]{list-style:none}',
    );
  });

  it('keeps source-gap lines in sanitized rich text', () => {
    const layer: TextLayerType = {
      id: 'content-body',
      type: 'text',
      content: {
        text: 'Before\n\n\n\nAfter',
        html: '<p>Before</p><div data-squisq-source-gap aria-hidden="true"><br></div><div data-squisq-source-gap aria-hidden="true"><br></div><p>After</p>',
        style: { fontSize: 28, color: '#fff' },
      },
      position: { x: 100, y: 200, width: 900, height: 400 },
    };

    const { container } = renderText(layer);

    const gaps = container.querySelectorAll('div[data-squisq-source-gap]');
    expect(gaps).toHaveLength(2);
    expect([...gaps].every((gap) => gap.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('styles Markdown tables embedded alongside slide prose', () => {
    const layer: TextLayerType = {
      id: 'content-body',
      type: 'text',
      content: {
        text: 'Summary\n\nName Value\nAlpha 100',
        html: '<p>Summary</p><div data-squisq-table-scroll role="region" aria-label="Scrollable data table"><table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>Alpha</td><td>100</td></tr></tbody></table></div>',
        style: { fontSize: 28, color: '#e2e8f0' },
      },
      position: { x: 100, y: 200, width: 900, height: 400 },
    };

    const { container } = renderText(layer);

    expect(container.querySelectorAll('table th')).toHaveLength(2);
    expect(container.querySelectorAll('table td')).toHaveLength(2);
    expect(container.querySelector('[data-squisq-table-scroll]')?.getAttribute('role')).toBe(
      'region',
    );

    const scopedCss = container.querySelector('style')?.textContent ?? '';
    expect(scopedCss).toContain('[data-squisq-table-scroll]{width:100%;max-height:20em');
    expect(scopedCss).toContain('table{width:100%;min-width:48em');
    expect(scopedCss).toContain('border-collapse:separate');
    expect(scopedCss).toContain('border:1px solid rgba(127,127,127,.55)');
    expect(scopedCss).toContain('th{position:sticky;top:0;z-index:1');
    expect(scopedCss).toContain('overflow-wrap:anywhere');
  });

  it('gives a narrow table a narrow minimum width, so its slide can grow it', () => {
    // 48em held a three-column budget at its base size: growing would have
    // scrolled it sideways, so it stayed in the top third of an empty slide.
    const layer: TextLayerType = {
      id: 'content-body',
      type: 'text',
      content: {
        text: 'Item Cost Notes\nVenue 1200 Deposit paid',
        html: '<div data-squisq-table-scroll><table data-squisq-table-columns="3"><thead><tr><th>Item</th><th>Cost</th><th>Notes</th></tr></thead><tbody><tr><td>Venue</td><td>1200</td><td>Deposit paid</td></tr></tbody></table></div>',
        style: { fontSize: 28, color: '#e2e8f0' },
      },
      position: { x: 100, y: 200, width: 900, height: 400 },
    };
    const { container } = renderText(layer);
    // The column count survives sanitizing, and the rule for it outranks 48em.
    expect(container.querySelector('table')?.getAttribute('data-squisq-table-columns')).toBe('3');
    const scopedCss = container.querySelector('style')?.textContent ?? '';
    expect(scopedCss).toContain('table[data-squisq-table-columns="3"]{min-width:27em}');
    expect(scopedCss).not.toContain('table[data-squisq-table-columns="6"]');
  });

  it('applies the slide-wide scale to rich text', () => {
    const layer: TextLayerType = {
      id: 'content-body',
      type: 'text',
      content: {
        text: 'Short body',
        html: '<p>Short body</p>',
        style: { fontSize: 28, color: '#fff' },
      },
      position: { x: 100, y: 200, width: 900, height: 400 },
    };

    const { container } = render(
      <svg>
        <TextLayer layer={layer} viewport={viewport} blockTime={0} textScale={1.5} />
      </svg>,
    );
    const fitBox = container.querySelector<HTMLElement>('[data-squisq-text-fit="html"]');
    expect(fitBox?.style.fontSize).toBe('42px');
    expect(fitBox?.dataset.squisqBaseFontSize).toBe('28');
  });

  it('applies that same scale around a plain text layer pivot', () => {
    const layer: TextLayerType = {
      id: 'title',
      type: 'text',
      content: {
        text: 'Slide title',
        style: { fontSize: 46, color: '#fff' },
      },
      position: { x: 100, y: 200, width: 900, height: 100 },
    };

    const { container } = render(
      <svg>
        <TextLayer layer={layer} viewport={viewport} blockTime={0} textScale={1.5} />
      </svg>,
    );
    const fitGroup = container.querySelector<SVGGElement>('[data-squisq-text-fit="svg"]');
    expect(fitGroup?.style.transform).toBe('scale(1.5)');
    expect(fitGroup?.style.transformOrigin).toBe('100px 200px');
  });

  // A shrunk headline used to scale around its own centre, so left-aligned
  // text drifted right of the body copy beneath it.
  it('shrinks oversized text toward its alignment edge', () => {
    const shrunk = (textAlign: 'left' | 'center'): string | null => {
      const layer: TextLayerType = {
        id: 'fact',
        type: 'text',
        content: {
          text: 'A long display headline that is wider than its box',
          style: { fontSize: 40, color: '#fff', textAlign, shrinkToFit: true },
        },
        position: { x: 490, y: 400, width: 700, height: 150, anchor: 'center' },
      };
      const { container, unmount } = renderText(layer);
      const transform = container.querySelector('text')!.getAttribute('transform');
      unmount();
      return transform;
    };
    const prototype = SVGElement.prototype as SVGElement & { getBBox?: () => DOMRect };
    const original = prototype.getBBox;
    prototype.getBBox = () => DOMRect.fromRect({ x: 140, y: 350, width: 1400, height: 100 });
    try {
      // The box spans 140–840, so left-aligned text keeps its 140 edge.
      expect(shrunk('left')).toBe('translate(140 400) scale(0.5) translate(-140 -400)');
      expect(shrunk('center')).toBe('translate(490 400) scale(0.5) translate(-490 -400)');
    } finally {
      if (original) prototype.getBBox = original;
      else delete prototype.getBBox;
    }
  });

  // Centred text aligns its lowercase middle on the anchor, so a caption's
  // capitals sat high on its band; baselineShift drops the drawn text, in em.
  it('shifts plain text down by baselineShift em without moving its anchor', () => {
    const caption = (baselineShift?: number): TextLayerType => ({
      id: 'caption',
      type: 'text',
      content: {
        text: 'An American territory',
        style: {
          fontSize: 50,
          color: '#fff',
          lineHeight: 1.18,
          ...(baselineShift ? { baselineShift } : {}),
        },
      },
      position: { x: '50%', y: '74%', anchor: 'center', width: '78%' },
    });
    const firstDy = (layer: TextLayerType): number => {
      const { container } = renderText(layer);
      const text = container.querySelector('text')!;
      expect(text.getAttribute('y')).toBe(String(1080 * 0.74));
      return Number(container.querySelector('tspan')!.getAttribute('dy'));
    };
    expect(firstDy(caption())).toBe(0);
    expect(firstDy(caption(0.07))).toBeCloseTo(3.5, 5);
  });

  it('keeps words apart across line breaks without widening any line', () => {
    const layer: TextLayerType = {
      id: 'title',
      type: 'text',
      content: { text: '125 feet\nat their highest', style: { fontSize: 60, color: '#fff' } },
      position: { x: '50%', y: '50%', anchor: 'center', width: '60%' },
    };
    const { container } = renderText(layer);
    // Copy and screen readers get "feet at", not "feetat".
    expect(container.querySelector('text')!.textContent).toBe('125 feet at their highest');
    const lines = [...container.querySelectorAll('text > tspan')];
    expect(lines).toHaveLength(2);
    // The separator has no advance, so centred lines stay centred.
    expect(lines[0].firstChild!.textContent).toBe('125 feet');
    const separator = lines[0].querySelector('tspan') as SVGTSpanElement;
    expect(separator.textContent).toBe(' ');
    expect(separator.style.fontSize).toMatch(/^0(px)?$/);
    expect(lines[1].querySelector('tspan')).toBeNull();
  });

  it('repeats the baseline on every line tspan, which WebKit does not inherit', () => {
    // Safari / iOS web views ignore a dominant-baseline set only on <text>
    // for text inside a <tspan>, so a top-anchored list marker or plain item
    // drew one ascent above the foreignObject rich-text item beside it.
    const layer: TextLayerType = {
      id: 'item-0',
      type: 'text',
      content: { text: 'First line\nsecond line', style: { fontSize: 51, color: '#fff' } },
      position: { x: 100, y: 200, width: 900 },
    };
    const { container } = renderText(layer);
    expect(container.querySelector('text')!.getAttribute('dominant-baseline')).toBe(
      'text-before-edge',
    );
    const lines = [...container.querySelectorAll('text > tspan')];
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.getAttribute('dominant-baseline')).toBe('text-before-edge');
    }
    // WebKit otherwise lays small scaled-down labels out ~10% wider.
    expect(container.querySelector('text')!.getAttribute('text-rendering')).toBe(
      'geometricPrecision',
    );
  });

  it('shifts rich text down by baselineShift em of its own size', () => {
    const layer: TextLayerType = {
      id: 'rich',
      type: 'text',
      content: {
        text: 'Raw',
        html: '<strong>Raw</strong>',
        style: { fontSize: 34, color: '#fff', baselineShift: 0.07 },
      },
      position: { x: 100, y: 200, width: 900, height: 80 },
    };
    const { container } = renderText(layer);
    const content = container.querySelector<HTMLElement>('[data-squisq-text-content="true"]')!;
    expect(content.style.position).toBe('relative');
    expect(content.style.top).toBe('0.07em');
  });
});

describe('TextLayer with an inline icon', () => {
  it('starts where the same text without the icon does', () => {
    const justify = (style: Partial<TextLayerType['content']['style']>, anchor?: 'center') => {
      const { container } = renderText({
        id: 'with-icon',
        type: 'text',
        content: {
          text: `${iconMarker('solid', 'rocket')} Launch`,
          style: { fontSize: 40, color: '#fff', ...style },
        },
        position: { x: 0, y: 0, width: 800, height: 500, anchor },
      });
      return container.querySelector<HTMLElement>('[data-squisq-text-fit="html"]')!.style
        .justifyContent;
    };
    expect(justify({})).toBe('flex-start');
    expect(justify({}, 'center')).toBe('center');
    expect(justify({ verticalAlign: 'middle' })).toBe('center');
    expect(justify({ verticalAlign: 'bottom' })).toBe('flex-end');
  });
});

describe('TextLayer rich text styles', () => {
  it('keeps one slide’s alert colours out of another with the same layer id', () => {
    const alert = (note: string): TextLayerType => ({
      id: 'body',
      type: 'text',
      content: {
        text: 'Note',
        html: '<div data-squisq-alert="note"><p data-squisq-alert-title>Note</p></div>',
        style: { fontSize: 40, color: '#fff' },
        alertColors: { note } as TextLayerType['content']['alertColors'],
      },
      position: { x: 0, y: 0, width: 800, height: 500 },
    });
    const { container } = render(
      <svg>
        <TextLayer layer={alert('#2563eb')} viewport={viewport} blockTime={0} />
        <TextLayer layer={alert('#40c4ff')} viewport={viewport} blockTime={0} />
      </svg>,
    );
    const boxes = Array.from(container.querySelectorAll<HTMLElement>('[data-squisq-text-content]'));
    expect(boxes).toHaveLength(2);
    expect(boxes[0].className).not.toBe(boxes[1].className);
    for (const box of boxes) {
      expect(box.className).toMatch(/^[\w-]+$/);
      expect(box.previousElementSibling!.textContent).toContain(`.${box.className} `);
    }
  });
});

describe('TextLayer with text from an untrusted document', () => {
  it('lets no alert colour write rules of its own into the page', () => {
    const attack = 'red}body{background:url(https://evil.example/x)}a{color:red';
    const alertColors = { note: attack, tip: '#abcdef' };
    // A template in a document's frontmatter reaches the layer as it was written.
    const { template } = validateCustomTemplateDefinition({
      name: 'mine',
      label: 'Mine',
      viewport,
      layers: [
        {
          id: 'body',
          type: 'text',
          content: {
            text: 'Note',
            html: '<div data-squisq-alert="note"><p data-squisq-alert-title>Note</p></div>',
            style: { fontSize: 40, color: '#fff' },
            alertColors,
          },
          position: { x: 0, y: 0, width: 800, height: 500 },
        },
      ],
    });
    const layer = template!.layers[0] as TextLayerType;
    expect(layer.content.alertColors).toEqual(alertColors);

    const { container } = renderText(layer);
    const css = container.querySelector('style')!.textContent!;
    expect(css).not.toContain('evil.example');
    expect(css).toContain(`[data-squisq-alert="note"]{border-color:${ALERT_COLORS_DARK.note}`);
    expect(css).toContain('[data-squisq-alert="tip"]{border-color:#abcdef');
  });

  it('draws a box around text with very many lines', () => {
    const layer: TextLayerType = {
      id: 'long',
      type: 'text',
      content: {
        text: 'a\n'.repeat(130_000),
        style: { fontSize: 20, color: '#000', background: '#fff' },
      },
      position: { x: 0, y: 0 },
    };
    const markup = renderToStaticMarkup(
      <svg>
        <TextLayer layer={layer} viewport={viewport} blockTime={0} />
      </svg>,
    );
    expect(markup).toContain('<rect');
  }, 30_000);
});

describe('TextLayer motion', () => {
  const plain = (
    animation: TextLayerType['animation'],
    text = 'Hello wide world',
  ): TextLayerType => ({
    id: 'motion-text',
    type: 'text',
    content: { text, style: { fontSize: 40, color: '#ffffff' } },
    position: { x: 100, y: 100, width: 800, height: 100 },
    animation,
  });

  it('puts the timing variables on the same element as the animation class', () => {
    const { container } = render(
      <svg>
        <TextLayer
          layer={plain({ type: 'fadeIn', duration: 2, delay: 0.75 })}
          viewport={viewport}
          blockTime={0}
        />
      </svg>,
    );
    const group = container.querySelector<SVGGElement>('.block-layer--text')!;
    expect(group.classList.contains('anim-fadeIn')).toBe(true);
    expect(group.style.getPropertyValue('--anim-delay')).toBe('0.75s');
    expect(group.style.getPropertyValue('--anim-duration')).toBe('2s');
  });

  it('keeps the timing variables on the group for rich text too', () => {
    const layer: TextLayerType = {
      ...plain({ type: 'fadeIn', delay: 0.4 }),
      content: {
        text: 'Rich',
        html: '<strong>Rich</strong>',
        style: { fontSize: 40, color: '#ffffff' },
      },
    };
    const { container } = renderText(layer);
    const group = container.querySelector<SVGGElement>('.block-layer--text')!;
    expect(group.classList.contains('anim-fadeIn')).toBe(true);
    expect(group.style.getPropertyValue('--anim-delay')).toBe('0.4s');
  });

  it('counts a statistic up on the block clock and lands on the authored text', () => {
    const animation = { type: 'countUp' as const, duration: 2, delay: 0.5 };
    const textAt = (blockTime: number): string => {
      const { container } = render(
        <svg>
          <TextLayer layer={plain(animation, '73%')} viewport={viewport} blockTime={blockTime} />
        </svg>,
      );
      return container.querySelector('text')!.textContent!.trim();
    };
    expect(textAt(0)).toBe('0%');
    const mid = Number(textAt(1.5).replace('%', ''));
    expect(mid).toBeGreaterThan(30);
    expect(mid).toBeLessThan(73);
    expect(textAt(3)).toBe('73%');
  });

  describe('a statistic long enough to wrap', () => {
    const linesAt = (text: string, blockTime: number, width = 400): string[] => {
      const layer = plain({ type: 'countUp', duration: 2 }, text);
      layer.position = { ...layer.position, width };
      const { container } = render(
        <svg>
          <TextLayer layer={layer} viewport={viewport} blockTime={blockTime} />
        </svg>,
      );
      return Array.from(container.querySelector('text')!.children, (line) =>
        line.textContent!.trim(),
      );
    };

    it('breaks its lines where the final text does for the whole count', () => {
      expect(linesAt('12,000 active customers', 2)).toEqual(['12,000 active', 'customers']);
      expect(linesAt('12,000 active customers', 0)).toEqual(['0 active', 'customers']);
      expect(linesAt('12,000 active customers', 0.2)[1]).toBe('customers');
    });

    it('fills the pieces of a number that is broken across lines in order', () => {
      expect(linesAt('$1,234,567,890', 2, 160)).toEqual(['$1,234,5', '67,890']);
      const early = linesAt('$1,234,567,890', 0, 160);
      expect(early).toEqual(['$0', '']);
      const late = linesAt('$1,234,567,890', 1.2, 160);
      expect(late).toHaveLength(2);
      expect(late[0]).toHaveLength(8);
      expect(late.join('')).toMatch(/^\$1,\d{3},\d{3},\d{3}$/);
    });

    it('measures the final text, so the size does not step while counting', () => {
      // Every character is 30 wide, as `getBBox` would report a wide face.
      const getBBox = function (this: SVGElement) {
        const widest = Math.max(
          ...Array.from(this.children, (line) => line.textContent!.trim().length),
        );
        return { x: 0, y: 0, width: widest * 30, height: 40 } as DOMRect;
      };
      const proto = SVGElement.prototype as unknown as { getBBox?: typeof getBBox };
      proto.getBBox = getBBox;
      try {
        const transformAt = (blockTime: number) => {
          const layer = plain({ type: 'countUp', duration: 2 }, '1,234,567 km');
          layer.content.style = { ...layer.content.style, shrinkToFit: true };
          layer.position = { ...layer.position, width: 300 };
          const { container } = render(
            <svg>
              <TextLayer layer={layer} viewport={viewport} blockTime={blockTime} />
            </svg>,
          );
          return container.querySelector('text')!.getAttribute('transform');
        };
        const settled = transformAt(2);
        expect(settled).toContain('scale(0.83');
        expect(transformAt(0)).toBe(settled);
        expect(transformAt(0.4)).toBe(settled);
      } finally {
        delete proto.getBBox;
      }
    });
  });

  it('renders one staggered tspan per word for wordReveal', () => {
    const { container } = render(
      <svg>
        <TextLayer
          layer={plain({ type: 'wordReveal', delay: 0.2, stagger: 0.1 })}
          viewport={viewport}
          blockTime={0}
        />
      </svg>,
    );
    const group = container.querySelector<SVGGElement>('.block-layer--text')!;
    expect(group.classList.contains('anim-wordReveal')).toBe(true);
    const words = Array.from(container.querySelectorAll<SVGTSpanElement>('tspan.anim-word'));
    expect(words.map((w) => w.textContent)).toEqual(['Hello', 'wide', 'world']);
    const delays = words.map((w) => w.style.getPropertyValue('--anim-delay'));
    expect(delays.every((delay) => /^[\d.]+s$/.test(delay))).toBe(true);
    [0.2, 0.3, 0.4].forEach((delay, i) => expect(parseFloat(delays[i])).toBeCloseTo(delay, 5));
    // Each word's tspan is its glyphs' direct parent, so it needs the baseline too.
    const baseline = container.querySelector('text')!.getAttribute('dominant-baseline');
    expect(words.every((w) => w.getAttribute('dominant-baseline') === baseline)).toBe(true);
    expect(container.querySelector('text')!.textContent).toContain('Hello wide world');
  });

  it('keeps the size of text that keeps its size, in every text form', () => {
    const plain: TextLayerType = {
      id: 'chart-label',
      type: 'text',
      content: { text: 'North', style: { fontSize: 18, color: '#000', keepSize: true } },
      position: { x: 10, y: 10, width: 200, height: 30 },
    };
    const rich: TextLayerType = {
      ...plain,
      id: 'chart-title',
      content: { ...plain.content, html: '<strong>By region</strong>' },
    };
    const { container } = render(
      <svg>
        <TextLayer layer={plain} viewport={viewport} blockTime={0} textScale={2} />
        <TextLayer layer={rich} viewport={viewport} blockTime={0} textScale={2} />
      </svg>,
    );
    // Not a fit target, so the slide's shared scale never reaches it…
    expect(container.querySelectorAll('[data-squisq-text-fit]')).toHaveLength(0);
    // …and the scale passed in is ignored.
    const richBox = container.querySelector<HTMLElement>('[data-squisq-base-font-size]');
    expect(richBox?.style.fontSize).toBe('18px');
  });
});
