/**
 * Tests for markdownDocToPlainHtml — the player-free, semantic HTML export.
 */

import { describe, it, expect } from 'vitest';
import {
  parseMarkdown,
  type MarkdownDocument,
  type MarkdownParagraph,
} from '@bendyline/squisq/markdown';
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

  it('rewrites raw HTML <img src> through the images map', () => {
    // The class keeps this raw HTML: without it, it parses as an image node.
    const html = render('<img class="x" alt="resized" src="resized.png" width="194">', {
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
  });

  it.each(['', ' {[leftFeature]}'])('keeps the shape of a picture wider than the page%s', (tag) => {
    const shape = 'style="aspect-ratio: 1200 / 600; height: auto"';
    for (const img of [
      '<img src="a.png" width="1200" height="600">',
      'Text <img src="a.png" width="1200" height="600"> text.',
      '<div align="center"><img src="a.png" width="1200" height="600"></div>',
    ]) {
      expect(render(`# Hi${tag}\n\n${img}`)).toContain(shape);
    }
    expect(render('<div><img src="a.png" width="50%" height="600"></div>')).not.toContain('style=');
  });

  it('writes thousands of tags without a partner in no time to speak of', () => {
    const tags = parseMarkdown('<b></i>x ').children[0] as MarkdownParagraph;
    const children = Array.from({ length: 30_000 }, () => tags.children).flat();
    const doc: MarkdownDocument = {
      type: 'document',
      children: [{ type: 'paragraph', children }],
    };
    expect(markdownDocToPlainHtml(doc).split('<b>')).toHaveLength(30_001);
  });

  describe('Markdown between two HTML tags', () => {
    it('stays inside the element', () => {
      const html = render(
        '<details>\n<summary>More</summary>\n\nSome **bold** text.\n\n- one\n\n</details>\n\nAfter.',
      );
      expect(html).toMatch(
        /<details>\s*<summary>More<\/summary>\s*<p>Some <strong>bold<\/strong> text\.<\/p>\s*<ul>[\s\S]*one[\s\S]*<\/ul>\s*<\/details>\s*<p>After\.<\/p>/,
      );
    });

    it('stays inside it in a quote and in a list too', () => {
      for (const start of ['> ', '- ']) {
        const inner = start === '> ' ? '> ' : '  ';
        const lines = ['<div class="c">', '', 'Text.', '', '</div>'];
        const html = render(lines.map((line, i) => (i ? inner : start) + line).join('\n'));
        expect(html).toMatch(/<div class="c">\s*<p>Text\.<\/p>\s*<\/div>/);
      }
    });

    it('is drawn like the rest of the page: players, sections and pictures of features', () => {
      const html = render(
        '<div>\n\nhttps://youtu.be/dQw4w9WgXcQ\n\n## F {[leftFeature]}\n\n![P](p.png)\n\nWords.\n\n</div>',
      );
      expect(html).toContain('<iframe');
      expect(html).toMatch(/<div class="squisq-feature__media"><img src="p\.png"/);
      const feature = render(
        '# F {[leftFeature]}\n\n<div>\n\n![P](p.png)\n\nWords.\n\n</div>\n\n<div>\n<img class="x" src="q.png">\n\nMore.\n\n</div>',
      );
      expect(feature).toMatch(/<div class="squisq-feature__media"><img src="p\.png"/);
      expect(feature.match(/p\.png/g)).toHaveLength(1);
      expect(feature).toMatch(/<div>\s*<p>Words\.<\/p>\s*<\/div>/);
    });

    it('keeps the words when a feature takes its picture out of such an element', () => {
      const html = render(
        '# F {[leftFeature]}\n\n<div>\n<img class="x" src="q.png">\n<i>Caption</i>\n\nMore.\n\n</div>',
      );
      expect(html.match(/q\.png/g)).toHaveLength(1);
      expect(html).toContain('Caption');
      expect(html).toContain('<p>More.</p>');
    });

    it('stays when HTML is left out', () => {
      const html = render('<div>\n\nText.\n\n</div>', { htmlPolicy: 'strip' });
      expect(html).toContain('<p>Text.</p>');
    });
  });

  it('strips raw HTML when requested', () => {
    const html = render('<div><span>hidden</span></div>', { htmlPolicy: 'strip' });
    expect(html).not.toContain('hidden');
  });

  it('preserves raw HTML only with the trusted opt-in', () => {
    const html = render('<div><span onclick="alert(1)">ok</span></div>', {
      htmlPolicy: 'trusted',
    });
    expect(html).toContain('<div><span onclick="alert(1)">ok</span></div>');
  });

  it('keeps escaped text escaped, and script and style text raw, in trusted HTML', () => {
    const trusted = (md: string) => render(md, { htmlPolicy: 'trusted' });
    expect(trusted('<div>Type &lt;script&gt;alert(1)&lt;/script&gt; &amp;amp; go</div>')).toContain(
      '<div>Type &lt;script&gt;alert(1)&lt;/script&gt; &amp;amp; go</div>',
    );
    expect(trusted('<div><script>if (a < b && c) go();</script></div>')).toContain(
      '<script>if (a < b && c) go();</script>',
    );
    expect(trusted('Go <script>if (a > b && c) go();</script> now')).toContain(
      '<p>Go <script>if (a > b && c) go();</script> now</p>',
    );
    expect(trusted('Never closed <script> then &lt;b&gt;')).toContain('</script> then &lt;b&gt;');
  });

  it('escapes quotes in href and src attributes', () => {
    const html = render('![a](a"b.jpg)\n\n[c](d"e)');
    expect(html).toContain('src="a&quot;b.jpg"');
    expect(html).toContain('href="d&quot;e"');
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
      expect(html).toContain('.squisq-feature {');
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

    it('handles raw HTML <img> as the feature image', () => {
      const md = [
        '# Mike {[rightFeature]}',
        '',
        '<img class="x" alt="m" src="m.jpg" width="194">',
        '',
        'Body.',
      ].join('\n');
      const html = render(md);
      expect(html).toContain('squisq-feature--right');
      expect(html).toContain('<img src="m.jpg" alt="m" width="194"');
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
      expect(sectionClose).toBeGreaterThan(-1);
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

    it('rewrites links written as raw HTML too', () => {
      const links = new Map([['resume.md', 'resume.html']]);
      const html = render(
        '<div>\n<a href="resume.md">Block</a>\n</div>\n\nSee <a href="resume.md">inline</a>.\n\n' +
          '# Me {[leftFeature]}\n\n<a href="resume.md"><img src="me.jpg"></a>\n\nBio.',
        { links },
      );
      expect(html).toContain('<a href="resume.html">Block</a>');
      expect(html).toContain('<a href="resume.html">inline</a>');
      expect(html).toContain('<a href="resume.html"><img src="me.jpg"');
      expect(html).not.toContain('resume.md');
    });

    it('leaves URLs not in the map unchanged', () => {
      const html = render('[external](https://example.com)', {
        links: new Map([['resume.md', 'resume.html']]),
      });
      expect(html).toContain('href="https://example.com"');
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
      const html = render('# Just text\n\nNo icons here.', { externalResources: 'allow' });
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
      const html = render('# Hello', { theme, externalResources: 'allow' });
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
      expect(html).toContain('<img src="shot.png" alt="Shot" width="246" height="280" ');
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

      // No rule that fills the column may reach the image either.
      const page = new DOMParser().parseFromString(html, 'text/html');
      const img = page.querySelector('.squisq-feature__media--sized img')!;
      const filling = [...html.matchAll(/([^{}]+)\{[^{}]*[\s;]width:\s*100%[^{}]*\}/g)].map(
        (rule) => rule[1]!.replace(/\/\*[^]*?\*\//g, '').trim(),
      );
      expect(filling.length).toBeGreaterThan(0);
      expect(filling.filter((selector) => img.matches(selector))).toEqual([]);
    });

    it('keeps the proportions of a resized feature image that is wider than its column', () => {
      const html = render('# Hi {[leftFeature]}\n\n<img src="m.jpg" width="900" height="600">');
      expect(html).toContain(
        'width="900" height="600" style="aspect-ratio: 900 / 600; height: auto"',
      );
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

describe('markdownDocToPlainHtml — content it must not lose', () => {
  const bodyOf = (md: string, options?: Parameters<typeof render>[1]): string => {
    const html = render(md, options);
    return html.slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('</body>')).trim();
  };
  const media = (html: string): string =>
    /<div class="squisq-feature__media[^]*?<\/div>/.exec(html)![0];
  const text = (html: string): string => /<div class="squisq-feature__body">[^]*/.exec(html)![0];

  it.each([
    ['12 Harbour Rd\\\nBristol', '<p>12 Harbour Rd<br />Bristol</p>'],
    ['12 Harbour Rd  \nBristol', '<p>12 Harbour Rd<br />Bristol</p>'],
    ['- a\\\n  b', '<ul><li><p>a<br />b</p></li></ul>'],
  ])('writes a hard line break: %j', (md, expected) => {
    expect(bodyOf(md)).toBe(expected);
  });

  it('gives a heading the id its attribute block sets, so links to it work', () => {
    expect(bodyOf('# Install {#install}\n\nSee [install](#install).\n\n## Plain')).toBe(
      '<h1 id="install">Install</h1>\n<p>See <a href="#install">install</a>.</p>\n<h2>Plain</h2>',
    );
    expect(text(bodyOf('## Team {#team} {[leftFeature]}\n\nUs.'))).toContain(
      '<h2 id="team">Team</h2>',
    );
  });

  it('draws the text between a pair of inline HTML tags inside the element', () => {
    expect(bodyOf('See <a href="https://example.com/">the **full** report</a>.')).toBe(
      '<p>See <a href="https://example.com/">the <strong>full</strong> report</a>.</p>',
    );
    expect(bodyOf('Press <kbd>Ctrl</kbd> + <kbd class="k">C</kbd>, <mark><u>now</u></mark>')).toBe(
      '<p>Press <kbd>Ctrl</kbd> + <kbd class="k">C</kbd>, <mark><u>now</u></mark></p>',
    );
    // Tags that do not pair up lose no text.
    expect(bodyOf('A <mark>b <u>c</mark> d')).toBe('<p>A <mark>b <u></u>c</mark> d</p>');
    expect(bodyOf('A <mark>b')).toBe('<p>A <mark></mark>b</p>');
  });

  it('sanitizes a pair of inline HTML tags', () => {
    expect(
      bodyOf('Go <a href="javascript:steal()" onclick="steal()">here</a> <button>now</button>'),
    ).toBe('<p>Go <a>here</a> now</p>');
  });

  it('aligns the cells of a column as the Markdown says', () => {
    expect(bodyOf('| a | b | c |\n| - | :-: | --: |\n| 1 | 2 | 3 |')).toBe(
      '<table><thead><tr><th>a</th><th style="text-align: center">b</th>' +
        '<th style="text-align: right">c</th></tr></thead>' +
        '<tbody><tr><td>1</td><td style="text-align: center">2</td>' +
        '<td style="text-align: right">3</td></tr></tbody></table>',
    );
  });

  it('shows math as its source in a code style', () => {
    expect(bodyOf('$$\na < b\nc = d\n$$\n\nAfter $x^2$ end.')).toBe(
      '<pre class="squisq-md-math-block"><code>a &lt; b\nc = d</code></pre>\n' +
        '<p>After <code class="squisq-md-inline-math">x^2</code> end.</p>',
    );
  });

  it('writes the name of a mention', () => {
    expect(bodyOf('Thanks @[Jane Doe](user:42) for this')).toBe('<p>Thanks @Jane Doe for this</p>');
    expect(bodyOf('Hi @[<img src=x onerror=alert(1)>](user:42)')).not.toContain('<img');
  });

  it('draws reference-style images and links from their definitions', () => {
    const md = 'See ![Logo][l] or [the site][s].\n\n[l]: logo.png\n[s]: https://example.com/\n';
    expect(bodyOf(md, { images: new Map([['logo.png', 'data:image/png;base64,AAA']]) })).toBe(
      '<p>See <img src="data:image/png;base64,AAA" alt="Logo" /> or <a href="https://example.com/">the site</a>.</p>',
    );
    expect(bodyOf('[x][j] ![y][j]\n\n[j]: javascript:alert(1)\n')).toBe('<p>x y</p>');
  });

  it('writes the label of a container', () => {
    expect(bodyOf(':::aside[Watch out]\nThe tide is fast.\n:::')).toBe(
      '<p><strong>Watch out</strong></p><p>The tide is fast.</p>',
    );
  });

  describe('SVG pictures inlined by the host', () => {
    const SVG =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><script>alert(1)</script><rect width="8" height="8" onclick="alert(1)"/></svg>';
    const images = new Map([['logo.svg', `data:image/svg+xml,${encodeURIComponent(SVG)}`]]);

    it.each([
      ['a feature image', '# Plan {[leftFeature]}\n\n![Logo](logo.svg)\n\nText'],
      ['a raw feature image', '# Plan {[leftFeature]}\n\n<img src="logo.svg" alt="Logo">\n\nText'],
      ['a raw image', '<div><img src="logo.svg" alt="Logo"></div>'],
    ])('draws the sanitized picture as %s', (_name, md) => {
      const body = bodyOf(md, { images });
      const encoded = /<img src="data:image\/svg\+xml;base64,([^"]*)" alt="Logo"/.exec(body)?.[1];
      expect(encoded).toBeDefined();
      const drawn = atob(encoded!);
      expect(drawn).toContain('<rect');
      expect(drawn).not.toMatch(/script|onclick|alert/);
    });

    it('still refuses an SVG data URL written in the raw HTML itself', () => {
      const url = images.get('logo.svg')!;
      expect(bodyOf(`<div><img src="${url}" alt="Logo"></div>`)).toBe(
        '<div><img alt="Logo" /></div>',
      );
      expect(
        bodyOf(`# T {[leftFeature]}\n\n<div><img src="${url}" alt="Logo"></div>`),
      ).not.toContain('data:image/svg+xml');
    });

    it('keeps the alt text of a feature image it cannot draw', () => {
      const body = bodyOf('# Plan {[leftFeature]}\n\n![Logo](javascript:alert(1))\n\nText');
      expect(body).toContain('squisq-feature__media--empty');
      expect(text(body)).toContain('<p>Logo</p>');
      expect(body).not.toContain('javascript:');
    });
  });

  describe('what surrounds a feature image', () => {
    it('keeps the caption and text of the raw HTML block the image comes from', () => {
      const figure = bodyOf(
        '# Team {[leftFeature]}\n\n<figure><img src="team.jpg"><figcaption>Our team</figcaption></figure>',
      );
      expect(media(figure)).toContain('<img src="team.jpg"');
      expect(text(figure)).toContain('<figure><figcaption>Our team</figcaption></figure>');
      expect(figure.match(/<img /g)).toHaveLength(1);

      const linked = bodyOf(
        '# T {[leftFeature]}\n\n<div class="card"><a href="https://example.com/"><img src="a.jpg"></a><p>Bio text.</p></div>',
      );
      expect(media(linked)).toContain('<a href="https://example.com/"><img src="a.jpg"');
      expect(text(linked)).toContain('<div class="card"><p>Bio text.</p></div>');
    });

    it('leaves nothing behind when the block held only the image', () => {
      const body = bodyOf(
        '# T {[leftFeature]}\n\n<div class="x">\n<img src="a.jpg">\n</div>\n\nText',
      );
      expect(text(body)).toBe(
        '<div class="squisq-feature__body">\n<h1>T</h1>\n<p>Text</p>\n</div>\n</section>',
      );
    });

    it('keeps the words around an image in a paragraph apart', () => {
      const body = bodyOf('# T {[leftFeature]}\n\n![a](a.jpg) **Bold** *words*\\\nhere');
      expect(text(body)).toContain('<p><strong>Bold</strong> <em>words</em><br />here</p>');
    });

    it('plays a clip in the text rather than drawing it as the picture', () => {
      const body = bodyOf('# T {[leftFeature]}\n\n![Clip](clip.mp4)\n\n![Still](still.jpg)');
      expect(media(body)).toContain('<img src="still.jpg"');
      expect(text(body)).toMatch(/<video [^>]*src="clip\.mp4"/);
    });

    it('removes scripts, event handlers and script URLs from what it keeps', () => {
      const body = bodyOf(
        '# T {[leftFeature]}\n\n<div onclick="steal()"><a href="javascript:steal()"><img src="a.jpg" onerror="steal()"></a>' +
          '<script>steal()</script><a href="javascript:steal()">Read on</a></div>',
      );
      expect(text(body)).toContain('Read on');
      expect(body).not.toMatch(/steal|javascript|onclick|onerror|<script/i);
    });

    it('takes no image from raw HTML the host strips', () => {
      const body = bodyOf(
        '# T {[leftFeature]}\n\n<div class="x"><img src="https://example.com/a.png"></div>',
        { htmlPolicy: 'strip' },
      );
      expect(body).not.toContain('<img');
    });
  });
});
