import { describe, it, expect } from 'vitest';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';

describe('Template annotation round-trip', () => {
  it('hides an empty annotation in Write view while preserving it on round-trip', () => {
    const original = '## Getting Started {[]}';
    const html = markdownToTiptap(original);

    expect(html).toContain('data-template-empty="true"');
    expect(html).not.toContain('{[]}');
    expect(tiptapToMarkdown(html).trim()).toBe(original);
  });

  it('extracts {[template]} into data-template on markdownToTiptap', () => {
    const html = markdownToTiptap('## Getting Started {[comparisonBar]}');
    expect(html).toContain('data-template="comparisonBar"');
    expect(html).toContain('Getting Started');
    expect(html).not.toContain('{[comparisonBar]}'); // raw text stripped
  });

  it('preserves a heading whose last word is also the template label', () => {
    const original = '### A Famous Quote {[quote]}';
    const html = markdownToTiptap(original);

    expect(tiptapToMarkdown(html).trim()).toBe(original);
  });

  it('ignores legacy text rendered inside a template badge', () => {
    const tiptapRendered =
      '<h3 data-template="quote">' +
      '<span class="squisq-heading-content">A Famous Quote</span>' +
      '<span class="squisq-template-badge" contenteditable="false">Quote</span>' +
      '</h3>';

    expect(tiptapToMarkdown(tiptapRendered).trim()).toBe('### A Famous Quote {[quote]}');
  });

  it('round-trips param-only squiggly annotations', () => {
    const original = '## Intro {[transition=fade]}';
    const html = markdownToTiptap(original);
    expect(html).not.toContain('data-template="transition=fade"');
    expect(html).toContain('data-template-params="transition=fade"');
    expect(tiptapToMarkdown(html).trim()).toBe(original);
  });

  it('does not leak the block-properties badge into markdown', () => {
    // The props badge is a button whose label CSS paints, beside the template
    // badge. Both must serialize to nothing: no text, no stray `*` from an `<i>`.
    const tiptapRendered =
      '<h2 data-block-attrs="transition=fade">' +
      '<span class="squisq-heading-content">Intro</span>' +
      '<button type="button" class="squisq-template-badge squisq-template-badge--empty" contenteditable="false">' +
      '<span class="squisq-template-badge-core" data-template-label="Block" aria-hidden="true"></span>' +
      '</button>' +
      '<button type="button" class="squisq-props-badge" contenteditable="false" data-props-summary="Fade · 1:30 start"></button>' +
      '</h2>';
    const md = tiptapToMarkdown(tiptapRendered).trim();
    expect(md).toBe('## Intro {transition=fade}');
    expect(md).not.toContain('squisq-props-badge');
    expect(md).not.toContain('*');
    // The CSS-painted summary lives in a data attribute; it must not bleed.
    expect(md).not.toContain('start');
  });

  it('serializes data-template-params without data-template as a squiggly annotation', () => {
    const tiptapRendered =
      '<h2 data-template-params="transition=fade">' +
      '<span class="squisq-heading-content">Intro</span>' +
      '<span class="squisq-props-badge" contenteditable="false" data-props-summary="Fade"></span>' +
      '</h2>';
    expect(tiptapToMarkdown(tiptapRendered).trim()).toBe('## Intro {[transition=fade]}');
  });
});
