/**
 * Tests for markdownDocToPlainHtml — the player-free, semantic HTML export.
 */

import { describe, it, expect } from 'vitest';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import {
  compileTheme,
  createThemeRegistry,
  resolveTheme,
  validateTheme,
} from '@bendyline/squisq/schemas';
import { markdownDocToPlainHtml } from '../html/plainHtml';

function render(md: string, options?: Parameters<typeof markdownDocToPlainHtml>[1]): string {
  return markdownDocToPlainHtml(parseMarkdown(md), options);
}

describe('markdownDocToPlainHtml', () => {
  it('wraps output in a complete HTML document', () => {
    const html = render('# Hello\n\nWorld');
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<head>');
    expect(html).toContain('<body>');
    expect(html.trim().endsWith('</html>')).toBe(true);
  });

  it('paints the background its text colour was chosen against', () => {
    // Text colour without a background is WCAG failure F24: embedded in a
    // dark host (or a dark default canvas) the unthemed page went dark-on-dark.
    const unthemed = render('# Hello');
    const body = /\n\s*body \{[^}]*\}/.exec(unthemed)?.[0] ?? '';
    expect(body).toContain('color: #1f2937');
    expect(body).toContain('background: #fff');
    expect(unthemed).toContain(':root { color-scheme: light; }');

    const themed = render('# Hello', { themeId: 'warm-earth' });
    expect(themed).toMatch(
      /body \{[^}]*color: var\(--plain-text\);[^}]*background: var\(--plain-bg\);/,
    );
  });

  it('draws a box for each task, ticked when done, with no bullet', () => {
    const html = render('- [ ] Book the **venue**\n- [x] Pay the deposit\n');
    const boxes = html.match(/<input\b[^>]*>/g) ?? [];
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).not.toContain(' checked');
    expect(boxes[1]).toContain(' checked');
    // A reader cannot tick a saved page, and a screen reader needs a name.
    for (const box of boxes) {
      expect(box).toContain('type="checkbox"');
      expect(box).toContain('disabled');
      expect(box).toContain('aria-label="Done"');
    }
    expect(html).toContain('Book the <strong>venue</strong>');
    expect(html).toMatch(/\.squisq-md-task \{[^}]*list-style: none/);
    // A page without tasks does not carry their styles.
    expect(render('- Plain\n')).not.toContain('squisq-md-task');
  });

  it('uses the title option and escapes it', () => {
    const html = render('# x', { title: 'A <script> & more' });
    expect(html).toContain('<title>A &lt;script&gt; &amp; more</title>');
  });

  it('resolves custom themes only through an explicit caller-owned registry', () => {
    const custom = compileTheme({
      id: 'tenant-theme',
      name: 'Tenant Theme',
      seedColors: { primary: '#123456' },
    });
    const registry = createThemeRegistry([custom]);
    const withoutRegistry = render('# Title', { themeId: 'tenant-theme' });
    const withRegistry = render('# Title', { themeId: 'tenant-theme', themeRegistry: registry });

    expect(withoutRegistry).not.toContain('--plain-primary: #123456');
    expect(withRegistry).toContain('--plain-primary: #123456');
  });

  it('renders headings at the correct depth', () => {
    const html = render('# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six');
    expect(html).toContain('<h1>One</h1>');
    expect(html).toContain('<h2>Two</h2>');
    expect(html).toContain('<h3>Three</h3>');
    expect(html).toContain('<h4>Four</h4>');
    expect(html).toContain('<h5>Five</h5>');
    expect(html).toContain('<h6>Six</h6>');
  });

  it('renders paragraphs, emphasis, strong, and links', () => {
    const html = render('A *b* **c** [link](https://example.com).');
    expect(html).toContain(
      '<p>A <em>b</em> <strong>c</strong> <a href="https://example.com">link</a>.</p>',
    );
  });

  it('renders unsafe markdown links as inert text by default', () => {
    const html = render('[x](javascript:alert(1))');
    expect(html).toContain('<p>x</p>');
    expect(html).not.toContain('javascript:');
  });

  it('renders ordered and unordered lists', () => {
    const html = render('- one\n- two\n\n1. first\n2. second');
    expect(html).toContain('<ul>');
    expect(html).toContain('<li>');
    expect(html).toContain('<ol>');
  });

  it('emits start attribute on ordered lists with non-default start', () => {
    const html = render('3. third\n4. fourth');
    expect(html).toContain('<ol start="3">');
  });

  it('renders fenced code blocks with a language class', () => {
    const html = render('```ts\nconst x = 1;\n```');
    expect(html).toContain(
      '<pre class="squisq-code-block"><code class="language-ts">const x = 1;</code></pre>',
    );
  });

  it('escapes HTML characters inside code blocks', () => {
    const html = render('```\n<script>alert(1)</script>\n```');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('renders blockquotes and thematic breaks', () => {
    const html = render('> quoted\n\n---\n\nafter');
    expect(html).toContain('<blockquote>');
    expect(html).toContain('<hr />');
  });

  it('renders GFM tables', () => {
    const html = render('| H1 | H2 |\n| --- | --- |\n| a | b |\n| c | d |');
    expect(html).toContain('<table>');
    expect(html).toContain('<thead>');
    expect(html).toContain('<th>H1</th>');
    expect(html).toContain('<tbody>');
    expect(html).toContain('<td>a</td>');
  });

  it('renders markdown images with src and alt', () => {
    const html = render('![cat](cat.jpg)');
    expect(html).toContain('<img src="cat.jpg" alt="cat" />');
  });

  it('substitutes image URLs through the images map', () => {
    const html = render('![cat](cat.jpg)', {
      images: new Map([['cat.jpg', 'blob:http://x/abcd']]),
    });
    expect(html).toContain('src="blob:http://x/abcd"');
    expect(html).not.toContain('src="cat.jpg"');
  });

  it('passes URLs not in the images map through unchanged', () => {
    const html = render('![ext](https://example.com/x.jpg)', {
      images: new Map([['cat.jpg', 'unused']]),
    });
    expect(html).toContain('src="https://example.com/x.jpg"');
  });

  it('plays an audio or video file written with image syntax', () => {
    const html = render('![Launch clip](clip.mp4)\n\n![Bell](media/bell.mp3)', {
      images: new Map([['clip.mp4', 'Report_files/clip.mp4']]),
    });
    expect(html).toContain(
      '<video class="squisq-media" src="Report_files/clip.mp4" controls preload="metadata" aria-label="Launch clip"></video>',
    );
    expect(html).toContain('<audio class="squisq-media" src="media/bell.mp3"');
    expect(html).not.toContain('<img');
    expect(html).toContain('video.squisq-media {');
    expect(render('![cat](cat.jpg)')).not.toContain('video.squisq-media {');
  });

  it('gives a standalone audio or video tag its own player', () => {
    // On the player's timeline these schedule a clip; a script-free page has
    // no timeline, and printing the tag would show markup as prose.
    const html = render(
      [
        '# Talk',
        '',
        '{[audio src=audio/narration.webm anchor=document]}',
        '',
        '{[video src=demo.mp4 clipStart=2 clipEnd=7.5]}',
        '',
        '{[audio]}',
      ].join('\n'),
      { images: new Map([['audio/narration.webm', 'Talk_files/audio/narration.webm']]) },
    );
    expect(html).toContain(
      '<figure class="squisq-media-clip"><audio class="squisq-media" src="Talk_files/audio/narration.webm" controls preload="metadata"></audio></figure>',
    );
    expect(html).toContain('<video class="squisq-media" src="demo.mp4#t=2,7.5"');
    expect(html).not.toContain('{[');
  });

  it('drops a standalone template tag but keeps unknown and nested ones as text', () => {
    const html = render(
      [
        '## Notes',
        '',
        '{[quote]}',
        '',
        'Body text.',
        '',
        '{[notATemplate size=2]}',
        '',
        '- {[quote]}',
      ].join('\n'),
    );
    expect(html).toContain('<h2>Notes</h2>\n<p>Body text.</p>');
    expect(html).toContain('<p>{[notATemplate size=2]}</p>');
    expect(html).toContain('<li><p>{[quote]}</p></li>');
  });

  it('drops the tag glued to the end of a section, as the player promotes it', () => {
    const html = render(
      [
        '## Growth',
        '',
        'Revenue grew 40% this year {[statHighlight]}',
        '',
        '## Typed {[quote]}',
        '',
        'Kept as written {[statHighlight]}',
        '',
        '## Two tags',
        '',
        '{[quote]}',
        '',
        'Still printed {[statHighlight]}',
      ].join('\n'),
    );
    expect(html).toContain('<p>Revenue grew 40% this year</p>');
    // Only an unannotated section's single trailing tag is promoted.
    expect(html).toContain('<p>Kept as written {[statHighlight]}</p>');
    expect(html).toContain('<p>Still printed {[statHighlight]}</p>');
  });

  it('draws an icon with an outline as inline SVG, without Font Awesome', () => {
    const doc = parseMarkdown('Rated {[fa-solid:star]} and {[fa-solid:heart]}.');
    const html = markdownDocToPlainHtml(doc, {
      icons: new Map([['solid:star', { width: 576, height: 512, path: 'M0 0L576 512Z' }]]),
      externalResources: 'allow',
    });
    expect(html).toContain(
      '<svg class="squisq-icon" viewBox="0 0 576 512" width="1.125em" height="1em" fill="currentColor" aria-hidden="true" focusable="false" data-icon="fa-solid:star"><path d="M0 0L576 512Z"/></svg>',
    );
    expect(html).toContain('.squisq-icon {');
    // An icon with no outline keeps its Font Awesome markup and stylesheet.
    expect(html).toContain('<i class="fa-solid fa-heart"');
    expect(html).toContain('font-awesome');

    const allSvg = markdownDocToPlainHtml(parseMarkdown('Rated {[fa-solid:star]}.'), {
      icons: new Map([['solid:star', { width: 576, height: 512, path: 'M0 0Z' }]]),
      externalResources: 'allow',
    });
    expect(allSvg).not.toContain('font-awesome');
  });

  it('rewrites raw HTML <img src> through the images map (resize round-trip)', () => {
    // The WYSIWYG editor serializes resized images as raw HTML because
    // markdown shorthand has no width syntax. The renderer must walk
    // the parsed htmlChildren so those images preview correctly.
    const html = render('<img alt="resized" src="resized.png" width="194">', {
      images: new Map([['resized.png', 'blob:http://x/resized']]),
    });
    expect(html).toContain('src="blob:http://x/resized"');
    expect(html).toContain('width="194"');
    expect(html).not.toContain('src="resized.png"');
  });

  it('sanitizes raw HTML by default', () => {
    const html = render(
      '<div><img src="x.jpg" onerror="alert(1)"><script>alert(1)</script><span onclick="alert(1)">ok</span></div>',
    );
    expect(html).toContain('<img src="x.jpg" />');
    expect(html).toContain('<span>ok</span>');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
  });

  it('strips raw HTML when requested', () => {
    const html = render('<div><span>hidden</span></div>', { htmlPolicy: 'strip' });
    expect(html).not.toContain('<span>hidden</span>');
    expect(html).not.toContain('hidden');
  });

  it('preserves raw HTML only with the trusted opt-in', () => {
    const html = render('<div><span onclick="alert(1)">ok</span></div>', {
      htmlPolicy: 'trusted',
    });
    expect(html).toContain('<div><span onclick="alert(1)">ok</span></div>');
  });

  it('escapes quotes in href and src attributes', () => {
    const html = render('![a](a"b.jpg)\n\n[c](d"e)');
    expect(html).toContain('&quot;');
    expect(html).not.toContain('src="a"b.jpg"');
  });

  describe('feature template annotations', () => {
    it('renders {[leftFeature]} headings as a two-column section with image left', () => {
      const md = [
        '# Mike Ammerlaan {[leftFeature]}',
        '',
        '![mike](mike.jpg)',
        '',
        'Builder of platforms.',
        '',
        '## Other section',
        '',
        'Unrelated.',
      ].join('\n');
      const html = render(md);
      expect(html).toContain('<section class="squisq-feature squisq-feature--left">');
      expect(html).toContain('<div class="squisq-feature__media"><img src="mike.jpg"');
      expect(html).toContain('<h1>Mike Ammerlaan</h1>');
      expect(html).toContain('<p>Builder of platforms.</p>');
      // Closing section before the next heading
      expect(html).toContain('</section>');
      // Next heading lives OUTSIDE the section
      const sectionClose = html.indexOf('</section>');
      const otherHeading = html.indexOf('<h2>Other section');
      expect(sectionClose).toBeLessThan(otherHeading);
    });

    it('renders {[rightFeature]} with image on the right (row-reverse class)', () => {
      const html = render('## Projects {[rightFeature]}\n\n![p](p.png)\n\nList of stuff.');
      expect(html).toContain('squisq-feature--right');
      expect(html).toContain('<img src="p.png"');
    });

    it('keeps the image out of the body column to avoid double-rendering', () => {
      const html = render('# Hello {[leftFeature]}\n\n![h](h.jpg)\n\nText body.');
      // Exactly one <img>
      expect(html.match(/<img /g)?.length).toBe(1);
    });

    it('still emits feature CSS when no feature blocks are present', () => {
      // The CSS is part of the doc shell so themes pick up the rules
      // when authored content adds a feature later; presence is fine.
      const html = render('# Plain doc');
      expect(html).toContain('.squisq-feature {');
    });

    it('handles raw HTML <img> as the feature image (resized round-trip)', () => {
      const md = [
        '# Mike {[rightFeature]}',
        '',
        '<img alt="m" src="m.jpg" width="194">',
        '',
        'Body.',
      ].join('\n');
      const html = render(md);
      expect(html).toContain('squisq-feature--right');
      expect(html).toContain('<img src="m.jpg"');
    });

    it('forwards explicit width/height on the feature image so CSS can center it', () => {
      const md =
        '# Mike {[leftFeature]}\n\n<img alt="m" src="m.jpg" width="194" height="220">\n\nBody.';
      const html = render(md);
      // The media wrapper gets a "sized" modifier class that the CSS
      // uses to switch from stretch-to-fill to center-with-padding.
      expect(html).toContain('squisq-feature__media--sized');
      // And the image element carries the original dimensions.
      expect(html).toContain('width="194"');
      expect(html).toContain('height="220"');
    });

    it('omits the sized modifier on the media div when the image has no explicit dims', () => {
      // The `--sized` class lives in the embedded stylesheet regardless
      // (so future feature blocks get styled correctly). What we care
      // about here is that no `<div class="squisq-feature__media …--sized">`
      // is emitted for an un-resized image.
      const html = render('# Mike {[leftFeature]}\n\n![m](m.jpg)\n\nBody.');
      expect(html).toMatch(/<div class="squisq-feature__media"><img /);
      expect(html).not.toMatch(/<div class="squisq-feature__media[^"]*--sized/);
      expect(html).not.toMatch(/<img [^>]*width=/);
    });

    it('substitutes feature image src through the images map', () => {
      const md = '# Mike {[leftFeature]}\n\n![m](mike.jpg)\n\nText.';
      const html = render(md, { images: new Map([['mike.jpg', 'data:image/png;base64,AAA']]) });
      expect(html).toContain('src="data:image/png;base64,AAA"');
      expect(html).not.toContain('src="mike.jpg"');
    });

    it('falls back gracefully when a feature heading has no image', () => {
      const html = render('# Just Words {[leftFeature]}\n\nNo image here.');
      expect(html).toContain('squisq-feature--left');
      expect(html).toContain('squisq-feature__media--empty');
      expect(html).toContain('<p>No image here.</p>');
    });

    it('section ends at the next heading of any depth', () => {
      // A feature is intentionally short — first body chunk only. Any
      // following heading (even a deeper H3) closes the section so
      // headings don't end up inside the side-by-side layout where
      // they'd render awkwardly.
      const md = [
        '## Mike {[leftFeature]}',
        '',
        '![m](m.jpg)',
        '',
        'first paragraph',
        '',
        '### Sub',
        '',
        'outside section',
      ].join('\n');
      const html = render(md);
      const sectionClose = html.indexOf('</section>');
      const subHeading = html.indexOf('<h3>Sub');
      expect(sectionClose).toBeLessThan(subHeading);
    });
  });

  describe('link rewriting via `links` option', () => {
    it('rewrites <a href> through the supplied map', () => {
      const html = render('See [my CV](resume.md) for details.', {
        links: new Map([['resume.md', 'resume.html']]),
      });
      expect(html).toContain('href="resume.html"');
      expect(html).not.toContain('href="resume.md"');
    });

    it('leaves URLs not in the map unchanged', () => {
      const html = render('[external](https://example.com)', {
        links: new Map([['resume.md', 'resume.html']]),
      });
      expect(html).toContain('href="https://example.com"');
    });

    it('preserves the original behavior when no map is supplied', () => {
      const html = render('[my CV](resume.md)');
      expect(html).toContain('href="resume.md"');
    });
  });

  describe('inline FontAwesome icons', () => {
    it('renders an inline icon as <i class="fa-brands fa-github">', () => {
      const html = render('Built with {[github]}');
      expect(html).toContain('<i class="fa-brands fa-github"');
      expect(html).toContain('data-icon="github"');
    });

    it('does not add a FontAwesome CDN dependency by default', () => {
      const html = render('Hello {[github]} world');
      expect(html).not.toContain('cdnjs.cloudflare.com');
    });

    it('emits the matching FontAwesome CDN release after explicit opt-in', () => {
      const html = render('Hello {[github]} world', { externalResources: 'allow' });
      expect(html).toContain('href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/');
      expect(html).toContain('/font-awesome/7.3.1/css/all.min.css');
    });

    it('prefers caller-supplied inline icon CSS without external resources', () => {
      const html = render('Hello {[github]} world', { iconsCss: '.fa-github{display:inline}' });
      expect(html).toContain('<style data-fa-inline>');
      expect(html).toContain('.fa-github{display:inline}');
      expect(html).not.toContain('cdnjs.cloudflare.com');
    });

    it('omits the FontAwesome <link> when no icons appear', () => {
      const html = render('# Just text\n\nNo icons here.');
      expect(html).not.toContain('font-awesome');
    });

    it('renders qualified tokens with the correct family', () => {
      const html = render('{[fa-solid:user]}');
      expect(html).toContain('<i class="fa-solid fa-user"');
      expect(html).toContain('data-icon="fa-solid:user"');
    });
  });

  describe('with a theme', () => {
    it('rejects unsafe custom font names and cannot close the style element', () => {
      const theme = structuredClone(resolveTheme('standard'));
      const payload = 'x;}</style><script>globalThis.PWNED=1</script><style>';
      theme.typography.bodyFont = { custom: { name: payload, fallback: 'sans-serif' } };

      expect(validateTheme(theme).valid).toBe(false);
      const html = render('# Hello', { theme });
      expect(html).not.toContain('</style><script>globalThis.PWNED=1</script><style>');
      expect(html.match(/<script>/g)).toBeNull();
      expect(html).toContain('\\3c /style>');
    });

    it('embeds the theme colors as CSS custom properties', () => {
      const theme = resolveTheme('warm-earth');
      const html = render('# Hello', { theme });
      expect(html).toContain(`--plain-bg: ${theme.colors.background};`);
      expect(html).toContain(`--plain-text: ${theme.colors.text};`);
      expect(html).toContain(`--plain-primary: ${theme.colors.primary};`);
    });

    it('resolves the theme typography to CSS family strings', () => {
      const theme = resolveTheme('documentary');
      const html = render('# Hello', { theme });
      // documentary uses playfair (title) + inter (body)
      expect(html).toContain('--plain-title-font: "Playfair Display"');
      expect(html).toContain('--plain-body-font: "Inter"');
    });

    it('does not emit Google Fonts for a self-contained export by default', () => {
      const theme = resolveTheme('documentary');
      const html = render('# Hello', { theme });
      expect(html).not.toContain('fonts.googleapis.com');
    });

    it('emits Google Fonts after explicit external-resource opt-in', () => {
      const theme = resolveTheme('documentary');
      const html = render('# Hello', { theme, externalResources: 'allow' });
      expect(html).toContain('<link rel="preconnect" href="https://fonts.googleapis.com">');
      expect(html).toContain('https://fonts.googleapis.com/css2?');
      expect(html).toContain('family=Playfair+Display:wght@400;700');
      expect(html).toContain('family=Inter:wght@400;700');
      expect(html).toContain('display=swap');
    });

    it('omits the Google Fonts <link> for themes that use only system stacks', () => {
      const theme = resolveTheme('standard');
      const html = render('# Hello', { theme });
      expect(html).not.toContain('fonts.googleapis.com');
    });

    it('uses default styles when no theme is provided', () => {
      const html = render('# Hello');
      expect(html).not.toContain('--plain-bg');
      expect(html).not.toContain('fonts.googleapis.com');
      expect(html).toContain('system-ui');
    });

    it('auto-resolves theme from frontmatter when no explicit theme is passed', () => {
      // Without a theme option, the doc's themeId in frontmatter should
      // pick up the theme automatically — callers like docblocks that
      // render plain HTML straight from a parsed doc get themed output
      // without having to wire theme resolution themselves.
      const html = render('---\ntitle: x\nthemeId: warm-earth\n---\n\n# Hello');
      const warm = resolveTheme('warm-earth');
      expect(html).toContain(`--plain-bg: ${warm.colors.background};`);
      expect(html).toContain(`--plain-text: ${warm.colors.text};`);
    });

    it('explicit theme option still wins over frontmatter themeId', () => {
      // The site's export dialog lets the user override the doc's theme
      // at export time — the option must take precedence over what the
      // frontmatter encodes.
      const cinematic = resolveTheme('cinematic');
      const html = render('---\nthemeId: warm-earth\n---\n\n# Hello', { theme: cinematic });
      expect(html).toContain(`--plain-bg: ${cinematic.colors.background};`);
    });
  });

  describe('image sizing', () => {
    it('writes an image resized in the editor at the size it was given', () => {
      const html = render('Before <img alt="Shot" src="shot.png" width="246" height="280"> after.');
      expect(html).toMatch(/<img src="shot\.png" alt="Shot" width="246" height="280" \/>/);
    });

    it('lets explicit width/height attributes survive without CSS overriding them', () => {
      // The WYSIWYG editor writes width/height after a resize. The CSS
      // must not force `width: auto` or `height: auto` on imgs that
      // carry explicit dims — otherwise the user's sizing is silently
      // discarded.
      const html = render('<img src="x.png" width="300" height="200">');
      // No rule forcing height:auto unconditionally — the constrained
      // variant only kicks in when neither attribute is present.
      expect(html).toContain('img:not([width]):not([height])');
      expect(html).not.toMatch(/^\s*img\s*\{[^}]*height:\s*auto/m);
    });

    it('feature media keeps width/height attrs untouched on resized images', () => {
      const md = '# Hi {[leftFeature]}\n\n<img src="m.jpg" width="300" height="200">\n\nBody.';
      const html = render(md);
      // The image still carries its dimensions in the markup…
      expect(html).toContain('width="300"');
      expect(html).toContain('height="200"');
      // …and the sized-media CSS rule no longer forces width:auto /
      // height:auto, which would have overridden them.
      expect(html).not.toMatch(/\.squisq-feature__media--sized\s+img\s*\{[^}]*width:\s*auto/);
      expect(html).not.toMatch(/\.squisq-feature__media--sized\s+img\s*\{[^}]*height:\s*auto/);
    });
  });
});

describe('markdownDocToPlainHtml — header and footer', () => {
  const NOW = new Date(2026, 11, 12);

  it('draws the frontmatter header above the body and footer below it', () => {
    const doc = parseMarkdown(
      '---\nsquisq-header: "**Acme** | Q3"\nsquisq-footer: "{[date]} | Page {[page]} of {[pages]}"\n---\n\n# Report\n\nBody.\n',
    );
    const html = markdownDocToPlainHtml(doc, { headerFooter: { now: NOW } });
    const header = html.indexOf('<header class="squisq-running squisq-running--header">');
    const body = html.indexOf('Body.');
    const footer = html.indexOf('<footer class="squisq-running squisq-running--footer">');
    expect(header).toBeGreaterThan(-1);
    expect(header).toBeLessThan(body);
    expect(footer).toBeGreaterThan(body);
    expect(html).toContain(
      '<div class="squisq-running-zone squisq-running-zone--left"><strong>Acme</strong></div>',
    );
    expect(html).toContain('December 12, 2026');
    expect(html).toContain('Page 1 of 1');
    expect(html).toContain('.squisq-running-row');
  });

  it('draws a legacy docx footer once, as the footer, not as body text', () => {
    const doc = parseMarkdown('Body.\n\n:::docx-footer\nConfidential\n:::\n');
    const html = markdownDocToPlainHtml(doc);
    expect(html.match(/Confidential/g)).toHaveLength(1);
    expect(html).toContain('squisq-running--footer');
  });

  it('leaves them out when asked, and ships no running CSS without them', () => {
    const doc = parseMarkdown('---\nsquisq-footer: Acme\n---\n\nBody.\n');
    const off = markdownDocToPlainHtml(doc, { headerFooter: false });
    expect(off).not.toContain('squisq-running--footer');
    expect(markdownDocToPlainHtml(parseMarkdown('Body.\n'))).not.toContain('.squisq-running');
  });
});
