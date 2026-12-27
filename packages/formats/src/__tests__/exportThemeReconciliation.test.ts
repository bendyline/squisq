/**
 * Export theme reconciliation.
 *
 * Every export format must honor the theme the document selects in its
 * frontmatter (`squisq-theme`) — including an inline custom theme stored in
 * `squisq-custom-themes` — without an explicit `themeId` option, and without
 * registering it globally. PDF is checked in pdfThemeContrast.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { compileTheme } from '@bendyline/squisq/schemas';
import { writeCustomThemesToFrontmatter } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownDocToPptx } from '../pptx/export';
import { markdownDocToDocx } from '../docx/export';
import { markdownDocToEpub } from '../epub/export';
import { markdownDocToPlainHtml } from '../html/plainHtml';
import { zipText } from './zipFixtures';

const brand = compileTheme({
  id: 'custom-brand',
  name: 'Brand',
  seedColors: { primary: '#ff0088', background: '#123456', text: '#abcdef' },
});

const withTheme = parseMarkdown(`---
title: Audit
squisq-theme: custom-brand
squisq-custom-themes: ${writeCustomThemesToFrontmatter([brand])}
---

# Heading One

Body with a [link](https://example.com).
`);

/** The text of every XML/CSS/HTML entry in a ZIP export, in lower case. */
const exportText = async (bytes: ArrayBuffer) =>
  (await zipText(bytes, /\.(xml|css|html|xhtml|rels)$/i)).toLowerCase();

describe('export theme reconciliation (frontmatter-only custom theme)', () => {
  it('HTML applies the frontmatter custom theme colors', () => {
    const html = markdownDocToPlainHtml(withTheme, {}).toLowerCase();
    expect(html).toContain('123456'); // background
    expect(html).toContain('abcdef'); // text
  });

  it('PPTX applies the frontmatter custom theme colors', async () => {
    const text = await exportText(await markdownDocToPptx(withTheme, {}));
    expect(text).toContain('123456');
  });

  it('DOCX applies the frontmatter custom theme colors', async () => {
    const text = await exportText(await markdownDocToDocx(withTheme, {}));
    expect(text).toContain('123456');
  });

  it('EPUB applies the frontmatter custom theme colors (frontmatter fallback)', async () => {
    const text = await exportText(await markdownDocToEpub(withTheme, {}));
    expect(text).toContain('123456');
  });

  it('an explicit themeId option still overrides the frontmatter theme', async () => {
    const bare = await exportText(await markdownDocToPptx(withTheme, { themeId: 'standard' }));
    // The custom background must NOT appear when the caller forces 'standard'.
    expect(bare).not.toContain('123456');
  });
});
