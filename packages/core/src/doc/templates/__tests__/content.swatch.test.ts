import { describe, expect, it } from 'vitest';
import { createTemplateContext } from '../../../schemas/BlockTemplates.js';
import type { ContentBlockInput, TemplateContext } from '../../../schemas/BlockTemplates.js';
import type { Block, Layer, TextLayer } from '../../../schemas/Doc.js';
import { THEMES } from '../../../schemas/themeLibrary.js';
import { VIEWPORT_PRESETS, type ViewportConfig } from '../../../schemas/Viewport.js';
import { estimateWrappedLineCount } from '../captionUtils.js';
import { contentBlock } from '../contentBlock.js';

// The swatch generator's long-title variant: it wraps to three lines at the
// 60px headline, which the old fixed 14% headline box held only two of.
const LONG_TITLE =
  'How the Harbor Waterfront Redesign Doubled Weekend Foot Traffic Without Slowing the Bypass or Cutting Evening Ferry Service';
const BODY =
  'The waterfront redesign opened to the public in June, and weekend foot traffic doubled within a month.';

/** Four times the short body: long enough to keep the body's top edge, not centre it. */
const LONG_BODY = [BODY, BODY, BODY, BODY].join(' ');

function render(
  title: string,
  theme: (typeof THEMES)[string],
  viewport: ViewportConfig,
  body = BODY,
): Layer[] {
  const block: Block = {
    id: 'c',
    title,
    startTime: 0,
    duration: 6,
    audioSegment: 0,
    contents: [{ type: 'paragraph', children: [{ type: 'text', value: body }] }],
  };
  const context: TemplateContext = {
    ...createTemplateContext(theme, 0, 1, viewport),
    block,
  };
  const input: ContentBlockInput = {
    template: 'content',
    id: 'c',
    duration: 6,
    audioSegment: 0,
    title,
  };
  return contentBlock(input, context);
}

const text = (layers: Layer[], id: string) =>
  layers.find((layer): layer is TextLayer => layer.type === 'text' && layer.id === id);
const px = (value: string | number | undefined, total: number) =>
  typeof value === 'number' ? value : (parseFloat(String(value)) / 100) * total;

describe('content headline and body', () => {
  for (const [themeId, theme] of Object.entries(THEMES)) {
    for (const orientation of ['landscape', 'portrait'] as const) {
      it(`starts the body below a long headline (${themeId}, ${orientation})`, () => {
        const viewport = VIEWPORT_PRESETS[orientation];
        const layers = render(LONG_TITLE, theme, viewport);
        const title = text(layers, 'title')!;
        const body = text(layers, 'body')!;
        const { fontSize, lineHeight = 1.15 } = title.content.style;
        const wrapWidth = px(title.position.width, viewport.width);
        // The renderer wraps at the same half-em estimate, so this is the
        // number of lines it paints.
        const lines = estimateWrappedLineCount(LONG_TITLE, fontSize, wrapWidth);
        const titleBottom = px(title.position.y, viewport.height) + lines * fontSize * lineHeight;
        expect(px(title.position.height, viewport.height)).toBeGreaterThanOrEqual(
          lines * fontSize * lineHeight,
        );
        expect(px(body.position.y, viewport.height)).toBeGreaterThan(titleBottom);
        // ...and stays above the bottom margin.
        expect(
          px(body.position.y, viewport.height) + px(body.position.height, viewport.height),
        ).toBeLessThanOrEqual(viewport.height * 0.92 + 1);
      });
    }
  }

  it('keeps the body at 24% beneath a one- or two-line headline', () => {
    const viewport = VIEWPORT_PRESETS.landscape;
    for (const title of ['Results', 'How the Harbor Waterfront Redesign Doubled Traffic']) {
      const body = text(render(title, THEMES.standard, viewport, LONG_BODY), 'body')!;
      expect(body.position.y).toBe('24%');
      expect(body.position.height).toBe('68%');
      expect(body.content.style.verticalAlign).toBeUndefined();
    }
  });

  // A sentence under the headline sat in the top corner of an empty slide.
  it('sets a short body in the middle of the room beneath the headline', () => {
    const viewport = VIEWPORT_PRESETS.landscape;
    const body = text(render('Results', THEMES.standard, viewport), 'body')!;
    expect(body.content.style.verticalAlign).toBe('middle');
    expect(body.position.y).toBe('24%');
    expect(body.position.height).toBe('60%');
  });

  it('keeps a monospace headline inside its column without scaling it', () => {
    const viewport = VIEWPORT_PRESETS.landscape;
    const title = text(render(LONG_TITLE, THEMES['tech-dark'], viewport), 'title')!;
    // A narrower wrap box carries the wider glyphs; no renderer scaling needed.
    expect(px(title.position.width, viewport.width)).toBeLessThan(viewport.width * 0.84);
    expect(title.content.style.shrinkToFit).toBeUndefined();
    const proportional = text(render(LONG_TITLE, THEMES.standard, viewport), 'title')!;
    expect(proportional.position.width).toBe('84%');
    expect(proportional.content.style.shrinkToFit).toBe(true);
  });
});
