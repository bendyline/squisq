import { describe, expect, it } from 'vitest';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown, extractPlainText, stringifyMarkdown } from '@bendyline/squisq/markdown';
import { docToHtml, markdownDocToPlainHtml } from '../html/index.js';
import { htmlToMarkdown, htmlToMarkdownDocSync, htmlToPlainText } from '../html/import.js';

describe('htmlToMarkdown', () => {
  it('converts headings and paragraphs', () => {
    const md = htmlToMarkdown('<h1>Title</h1><p>Hello <strong>world</strong>.</p>');
    expect(md).toContain('# Title');
    expect(md).toContain('Hello **world**.');
  });

  it('converts links and inline code', () => {
    const md = htmlToMarkdown(
      '<p>See <a href="https://x.test">site</a> and <code>npm i</code></p>',
    );
    expect(md).toContain('[site](https://x.test)');
    expect(md).toContain('`npm i`');
  });

  it('converts unordered and ordered lists', () => {
    const md = htmlToMarkdown('<ul><li>a</li><li>b</li></ul><ol><li>one</li><li>two</li></ol>');
    expect(md).toMatch(/[-*]\s+a/);
    expect(md).toMatch(/[-*]\s+b/);
    expect(md).toMatch(/1\.\s+one/);
  });

  it('reads a checklist back, including one from our own export', () => {
    expect(
      htmlToMarkdown(
        '<ul><li><input type="checkbox"> Tent</li><li><input type="checkbox" checked> Map</li></ul>',
      ),
    ).toMatch(/[-*] \[ \] Tent\n+[-*] \[x\] Map/);
    const exported = markdownDocToPlainHtml(parseMarkdown('- [ ] Tent\n- [x] **Map**\n- Rope\n'));
    expect(htmlToMarkdown(exported)).toMatch(
      /[-*] \[ \] Tent\n+[-*] \[x\] \*\*Map\*\*\n+[-*] Rope/,
    );
  });

  it('converts blockquotes and tables', () => {
    const md = htmlToMarkdown(
      '<blockquote><p>quoted</p></blockquote>' +
        '<table><thead><tr><th>H</th></tr></thead><tbody><tr><td>cell</td></tr></tbody></table>',
    );
    expect(md).toContain('> quoted');
    expect(md).toContain('cell');
  });

  it('drops scripts and styles (sanitized by default)', () => {
    const md = htmlToMarkdown('<p>safe</p><script>alert(1)</script><style>.x{color:red}</style>');
    expect(md).toContain('safe');
    expect(md).not.toContain('alert(1)');
    expect(md).not.toContain('color:red');
  });

  it('strips javascript: links via sanitizer', () => {
    const md = htmlToMarkdown('<a href="javascript:alert(1)">click</a>');
    expect(md).not.toContain('javascript:alert(1)');
  });

  it('handles unwrapped div/span containers', () => {
    const md = htmlToMarkdown('<div><span>plain </span><em>text</em></div>');
    expect(md).toContain('plain *text*');
  });

  it('recovers the canonical Doc embedded by the Squisq HTML exporter', () => {
    const source =
      '# Ship Report\n\nOpening paragraph.\n\n## Findings {[quote]}\n\n> Preserve this quote.\n';
    const html = docToHtml(markdownToDoc(parseMarkdown(source)), {
      playerScript: 'var SquisqPlayer={mount:function(){}};',
    });

    const roundTripped = htmlToMarkdown(html);
    expect(roundTripped).toContain('# Ship Report');
    expect(roundTripped).toContain('Opening paragraph.');
    expect(roundTripped).toContain('## Findings {[quote]}');
    expect(roundTripped).toContain('> Preserve this quote.');
  });

  it('rejects a malformed explicit embedded Doc instead of returning page-script noise', () => {
    expect(() =>
      htmlToMarkdown('<script type="application/json" data-squisq-doc="1">{bad</script>'),
    ).toThrow('Invalid embedded Squisq Doc JSON');
  });
  describe('page head', () => {
    const page =
      '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n' +
      '<meta name="Description" content=" About  &amp; more ">\n' +
      '<title>\n  Docs &amp; Notes\n</title>\n</head>\n' +
      '<body><svg><title>icon</title></svg><h1>Docs &amp; Notes</h1><p>Body.</p></body></html>';

    it('keeps the title and description as frontmatter, never as body text', () => {
      const doc = htmlToMarkdownDocSync(page);
      expect(doc.frontmatter).toEqual({ title: 'Docs & Notes', description: 'About & more' });
      expect(doc.children.map((node) => node.type)).toEqual(['heading', 'paragraph']);
      const md = htmlToMarkdown(page);
      expect(md).toMatch(
        /^---\n[\s\S]*title: .*Docs & Notes[\s\S]*\n---\n\n# Docs & Notes\n\nBody\.\n$/,
      );
      // An SVG's <title> is a tooltip, not the page title.
      expect(md).not.toContain('icon');
    });

    it('drops head content without frontmatter when asked', () => {
      const doc = htmlToMarkdownDocSync(page, { headMetadata: false });
      expect(doc.frontmatter).toBeUndefined();
      expect(htmlToMarkdown(page, { headMetadata: false })).toBe('# Docs & Notes\n\nBody.\n');
    });

    it('never surfaces a title as body text, even without sanitizing', () => {
      const md = htmlToMarkdown('<title>Hello</title><h1>Hello</h1><p>x</p>', {
        sanitize: false,
        headMetadata: false,
      });
      expect(md).toBe('# Hello\n\nx\n');
    });

    it('bounds and cleans head metadata', () => {
      const doc = htmlToMarkdownDocSync(
        `<title>${'a'.repeat(5000)}</title><meta name="description" content="one\u0007two"><p>x</p>`,
      );
      expect((doc.frontmatter?.title as string).length).toBe(1024);
      expect(doc.frontmatter?.description).toBe('one two');
      expect(htmlToMarkdownDocSync('<title>   </title><p>x</p>').frontmatter).toBeUndefined();
    });
  });

  describe('whitespace', () => {
    it('lays out pretty-printed HTML the way a browser shows it', () => {
      expect(htmlToMarkdown('<p>\n  Hello  <b>world</b>\n</p>')).toBe('Hello **world**\n');
      expect(htmlToMarkdown('<h1>\n  Title\n</h1>')).toBe('# Title\n');
      expect(htmlToMarkdown('<ul>\n<li>\n  item one\n</li>\n</ul>')).toMatch(/^[-*] item one\n$/);
      expect(htmlToMarkdown('<div>a</div>\n  loose text\n  <div>b</div>')).toBe(
        'a\n\nloose text\n\nb\n',
      );
      expect(htmlToMarkdown('<p>one <span> </span> two</p>')).toBe('one two\n');
    });

    it('moves edge spaces outside emphasis and links', () => {
      expect(htmlToMarkdown('<p>x<strong> bold </strong>y</p>')).toBe('x **bold** y\n');
      expect(htmlToMarkdown('<p>a <em> b </em> c</p>')).toBe('a *b* c\n');
      expect(htmlToMarkdown('<p>see <a href="https://x.test"> link </a>.</p>')).toBe(
        'see [link](https://x.test) .\n',
      );
      // A link whose text was only whitespace falls back to its URL (an autolink).
      expect(htmlToMarkdown('<p><a href="https://x.test"> </a></p>')).toBe('<https://x.test>\n');
      expect(htmlToMarkdown('<p>a<strong> </strong>b</p>')).toBe('a b\n');
    });

    it('trims table cells and never emits escaped edge spaces', () => {
      const md = htmlToMarkdown(
        '<table><tr><th>\n H \n</th></tr><tr><td>\n c \n</td></tr></table><p> x <br>\n y </p>',
      );
      expect(md).toContain('| H |');
      expect(md).toContain('| c |');
      expect(md).not.toContain('&#x20;');
    });

    it('round-trips a plain HTML export without stray title text', () => {
      const source = '# Documents\n\n- [DocBlocks](aboutDocBlocks.md) — Write in plain Markdown.\n';
      const html = markdownDocToPlainHtml(parseMarkdown(source), { title: 'Documents' });
      const md = htmlToMarkdown(html);
      expect(md).not.toContain('&#x20;');
      expect(md).toContain('title: Documents');
      expect(md).toContain(
        '# Documents\n\n- [DocBlocks](aboutDocBlocks.md) — Write in plain Markdown.\n',
      );
    });
  });
});

describe('HTML literal text and mark boundaries', () => {
  it('collapses whitespace and places it outside emphasis, strong and strike markers', () => {
    expect(
      htmlToMarkdown(
        '<p>In <em>Miranda, </em>the court <strong> held </strong><s> otherwise </s>.</p>',
      ),
    ).toBe('In *Miranda,* the court **held** ~~otherwise~~ .\n');
  });

  it('does not turn imported dollars, OCR punctuation or words into Markdown extensions', () => {
    const html =
      '<p>In <em>Miranda, </em>:cferring to awards of $_ and $334.72. County <em>\\ </em>next. $$**$$$</p>';
    const original = htmlToMarkdownDocSync(html);
    const output = parseMarkdown(htmlToMarkdown(html));
    expect(extractPlainText(output)).toBe(extractPlainText(original));
  });
});

/** `html` imported, and the same after Markdown is read and written once more. */
function importedText(html: string): string {
  const md = htmlToMarkdown(html);
  expect(stringifyMarkdown(parseMarkdown(md))).toBe(md);
  return md;
}

const inTableCell = (cell: string): string => {
  const md = importedText(`<table><tr><th>H</th></tr><tr><td>${cell}</td></tr></table>`);
  return md.trimEnd().split('\n').pop()!.replace(/^\|/, '').replace(/\|$/, '').trim();
};

describe('line breaks at the edge of a mark', () => {
  it.each([
    ['<p><strong>Name<br></strong>Address</p>', '**Name**\\\nAddress\n'],
    ['<p><b>Name<br></b></p>', '**Name**\n'],
    ['<p><em>From:<br></em>Ann</p>', '*From:*\\\nAnn\n'],
    ['<h2><b>Title<br></b></h2>', '## **Title**\n'],
    ['<p>x<b><br></b>y</p>', 'x\\\ny\n'],
    ['<p><b>Hello<br></b><b>World<br></b></p>', '**Hello**\\\n**World**\n'],
    ['<p><b><i>a<br></i></b>c</p>', '***a***\\\nc\n'],
    ['<p><a href="u">Top<br></a>next</p>', '[Top](u)\\\nnext\n'],
    ['<p>Name<br></p><p><br></p>', 'Name\n'],
  ])('reads %s', (html, expected) => {
    expect(importedText(html)).toBe(expected);
  });
});

describe('inline elements outside a paragraph', () => {
  it.each([
    ['<ul><li>E = mc<sup>2</sup> holds</li></ul>', '- E = mc<sup>2</sup> holds\n'],
    ['<div>H<sub>2</sub>O is water</div>', 'H<sub>2</sub>O is water\n'],
    [
      '<blockquote>By <cite>Ann</cite>, <q>so</q> <time>now</time>, <var>x</var> <dfn>y</dfn> <data value="1">z</data></blockquote>',
      '> By Ann, so now, x y z\n',
    ],
  ])('keeps %s in one sentence', (html, expected) => {
    expect(importedText(html)).toBe(expected);
  });

  it('keeps every inline element inline without the sanitizer too', () => {
    const html = '<div>a <tt>b</tt> <ins>c</ins> <big>d</big> <bdi>e</bdi> f<wbr>g</div>';
    expect(htmlToMarkdown(html, { sanitize: false })).toBe('a `b` c d e fg\n');
  });
});

describe('content written directly inside a list', () => {
  it.each([
    ['<ul><li>A</li><ul><li>B</li></ul><li>C</li></ul>', '- A\n  - B\n- C\n'],
    ['<ol><li>A</li><ol><li>B</li></ol><li>C</li></ol>', '1. A\n   1. B\n2. C\n'],
    ['<ul><ul><li>B</li></ul></ul>', '- - B\n'],
    ['<ul>Intro <b>text</b><li>A</li></ul>', '- Intro **text**\n\n- A\n'],
  ])('keeps %s', (html, expected) => {
    expect(importedText(html)).toBe(expected);
  });
});

describe('space between the items of a list', () => {
  it.each([
    ['<ul><li>A</li><li>B<ul><li>C</li></ul></li></ul>', '- A\n- B\n  - C\n'],
    ['<ol start="3"><li>A</li>\n<li><b>B</b><br>more</li></ol>', '3. A\n4. **B**\\\n   more\n'],
    ['<ul><li><p>A</p></li><li><p>B</p></li></ul>', '- A\n\n- B\n'],
    ['<ul><li>A</li><li>B<pre>c</pre></li></ul>', '- A\n\n- B\n\n  ```\n  c\n  ```\n'],
  ])('keeps %s as written', (html, expected) => {
    expect(importedText(html)).toBe(expected);
  });
});

describe('where a page keeps a picture', () => {
  const pixel = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  it.each([
    [`<img src="${pixel}" data-src="/real.jpg" alt="x">`, '/real.jpg'],
    ['<img data-lazy-src="/real.jpg" alt="x">', '/real.jpg'],
    ['<img srcset="/small.jpg 400w, /wide.jpg 1600w, /huge.jpg 4000w" alt="x">', '/wide.jpg'],
    ['<img srcset="/small.jpg 400w, /wide.jpg 800w" alt="x">', '/wide.jpg'],
    ['<img srcset="/twice.jpg 2x, /once.jpg" alt="x">', '/once.jpg'],
    [
      '<img srcset="/w_400,h_300/a.jpg 400w,/w_1300,h_900/a.jpg 1300w" alt="x">',
      '/w_1300,h_900/a.jpg',
    ],
    [`<picture><source srcset="/one.webp"><img src="${pixel}" alt="x"></picture>`, '/one.webp'],
    ['<img src="/shown.jpg" data-src="/other.jpg" srcset="/wide.jpg 2x" alt="x">', '/shown.jpg'],
    [`<img src="${pixel}" alt="x">`, pixel],
  ])('finds the picture of %s', (html, url) => {
    expect(importedText(html)).toBe(`![x](${url})\n`);
  });

  it('gives an executable address no way in', () => {
    expect(importedText('<p>a<img data-src="javascript:x" alt="x"></p>')).not.toContain('script');
  });

  it('shows a resolver the address it found', () => {
    const seen: string[] = [];
    htmlToMarkdown('<img data-src="a.jpg" alt="x">', {
      baseUrl: 'https://site.test/p/',
      images: ({ src }) => {
        seen.push(src);
        return { action: 'drop' };
      },
    });
    expect(seen).toEqual(['https://site.test/p/a.jpg']);
  });
});

describe('links to a place in the page', () => {
  it.each([
    ['<h2>Setup<a href="#setup" aria-label="Permalink"></a></h2>', '## Setup\n'],
    ['<h2><a href="#setup">#</a> Setup <a href="#setup">\u00b6</a></h2>', '## Setup\n'],
    ['<h2>Setup<a href="#setup"><svg></svg></a></h2>', '## Setup\n'],
    ['<h2><a href="#setup">Setup</a></h2>', '## [Setup](#setup)\n'],
    ['<p>One<a href="#one"></a> two</p>', 'One two\n'],
    ['<p>See <a href="#one">\u2191</a></p>', 'See [\u2191](#one)\n'],
  ])('reads %s', (html, expected) => {
    expect(importedText(html)).toBe(expected);
  });
});

describe('blocks inside a cell, a heading or an inline element', () => {
  it.each([
    ['<p>First</p><p>Second</p>', 'First<br>Second'],
    ['<div>12 Main St</div>\n<div>Springfield</div>', '12 Main St<br>Springfield'],
    ['<ul><li>x</li><li>y</li></ul>', 'x<br>y'],
    ['a<br>b', 'a<br>b'],
    ['a <b><div>x</div></b> z<br>', 'a<br>**x**<br>z'],
    ['<pre>one\ntwo</pre>', '`one`<br>`two`'],
    ['plain <b>text</b>', 'plain **text**'],
  ])('keeps the lines of the cell %s', (cell, expected) => {
    expect(inTableCell(cell)).toBe(expected);
  });

  it.each([
    ['<h1><div>One</div><div>Two</div></h1>', 'One\\\nTwo\n===\n'],
    ['<a href="u"><h3>Title</h3><p>Desc</p></a>', '### [Title](u)\n\n[Desc](u)\n'],
    ['<b><p>One</p><p>Two</p></b>', '**One**\n\n**Two**\n'],
    ['<b><a href="u"><p>One</p></a><strong><p>Two</p></strong></b>', '**[One](u)**\n\n**Two**\n'],
    ['<span><ul><li>x</li></ul></span>', '- x\n'],
    ['<a href="u"><div><img src="i.png" alt="x"></div></a>', '[![x](i.png)](u)\n'],
    ['<a href="u"><div></div></a>', '[u](u)\n'],
    ['<section>One</section><section>Two</section>', 'One\n\nTwo\n'],
  ])('keeps the blocks of %s apart', (html, expected) => {
    expect(importedText(html)).toBe(expected);
  });

  it('reads the whole document Google Docs puts on the clipboard', () => {
    const html =
      '<b style="font-weight:normal;" id="docs-internal-guid-1"><h1>Trip plan</h1>' +
      '<p>We leave at nine.</p><p>Bring a coat.</p><ul><li><p>Map</p></li><li><p>Water</p></li></ul></b>';
    expect(importedText(html)).toBe(
      '# Trip plan\n\nWe leave at nine.\n\nBring a coat.\n\n- Map\n\n- Water\n',
    );
  });

  it('keeps an embedded player in a paragraph or a cell', () => {
    const player = '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" title="Talk"></iframe>';
    const link = '[Talk](https://www.youtube.com/watch?v=dQw4w9WgXcQ)';
    expect(importedText(`<p>${player}</p>`)).toBe(`${link}\n`);
    expect(inTableCell(player)).toBe(link);
  });

  it.each([
    [
      'a titled video, without the text for old browsers',
      '<p>One</p><video src="media/tour.mp4#t=3,8" title="The  tour" controls>No video here.</video><p>Two</p>',
      'One\n\n[The tour](media/tour.mp4#t=3,8)\n\nTwo\n',
    ],
    [
      'the first file a player can load',
      '<audio controls><source type="audio/ogg"><source src="a/my%20song.ogg?v=2"><source src="b.mp3"></audio>',
      '[my song.ogg](a/my%20song.ogg?v=2)\n',
    ],
    [
      'a recording inside a sentence',
      '<p>Say <b>cwm</b><audio src="cwm.mp3" aria-label="listen"></audio>out loud.</p>',
      'Say **cwm** [listen](cwm.mp3) out loud.\n',
    ],
    [
      'the address of a link around a clip',
      '<a href="/watch/1"><video src="preview.webm" muted></video></a>',
      '[preview.webm](/watch/1)\n',
    ],
    [
      'only the text of a player without a usable file',
      '<video><p>Get a newer browser.</p></video><audio src="data:audio/mpeg;base64,AAAA"></audio>',
      'Get a newer browser.\n',
    ],
  ])('keeps %s', (_name, html, expected) => {
    expect(importedText(html)).toBe(expected);
  });

  it('gives a clip in a cell a link, and never one that runs a script', () => {
    expect(inTableCell('<video src="clip.mp4"></video>')).toBe('[clip.mp4](clip.mp4)');
    expect(
      htmlToMarkdown('<video src="javascript:steal()">Text</video>', { sanitize: false }).trim(),
    ).toBe('Text');
  });

  it('keeps the caption of a data table as a paragraph before it', () => {
    const md = importedText(
      '<table><caption>Results</caption><tr><th>a</th></tr><tr><td>1</td></tr></table>',
    );
    expect(md).toBe('Results\n\n| a |\n| - |\n| 1 |\n');
  });

  it('puts each block on its own line of plain text', () => {
    const html =
      '<table><tr><td><p>First</p><p>Second</p></td></tr></table><b><p>One</p><p>Two</p></b>';
    expect(htmlToPlainText(html)).toBe('First\nSecond\n\nOne\n\nTwo');
  });

  it('still removes scripts, event handlers and script URLs from the blocks it keeps', () => {
    const hostile =
      '<p onclick="steal()">Hi <a href="javascript:steal()">there</a><script>steal()</script></p>' +
      '<p><img src="javascript:steal()" onerror="steal()"></p>' +
      '<form action="javascript:steal()"><button onclick="steal()">Send</button></form>' +
      '<iframe src="https://evil.test/steal()"></iframe>';
    for (const html of [
      `<b>${hostile}</b>`,
      `<a href="javascript:steal()">${hostile}</a>`,
      `<section>${hostile}</section>`,
      `<ul>${hostile}<li>x</li></ul>`,
      `<table><caption>${hostile}</caption><tr><td>${hostile}</td></tr></table>`,
    ]) {
      const md = htmlToMarkdown(html);
      expect(md).toContain('Hi there');
      expect(md).not.toMatch(/steal|javascript|onclick|onerror/i);
    }
  });
});

describe('anchors without an address', () => {
  it.each([
    ['<h2><a id="intro"></a>Introduction</h2>', '## Introduction\n'],
    ['<p><a name="x">Body</a> text</p>', 'Body text\n'],
    ['<p><a href=" ">Body</a></p>', 'Body\n'],
  ])('reads %s as its text', (html, expected) => {
    expect(importedText(html)).toBe(expected);
  });
});

describe('lines and language of code', () => {
  it.each([
    ['<pre>line one<br>line two</pre>', '```\nline one\nline two\n```\n'],
    ['<pre><code>npm i<br>npm test</code></pre>', '```\nnpm i\nnpm test\n```\n'],
    ['<pre><div>a</div><div>  b</div></pre>', '```\na\n  b\n```\n'],
    ['<pre><div>a</div>\n<div>b</div></pre>', '```\na\nb\n```\n'],
    ['<pre><div>a</div><div><br></div><div>b</div></pre>', '```\na\n\nb\n```\n'],
    ['<p><code>a<br>b</code></p>', '`a`\\\n`b`\n'],
    ['<pre><code class="hljs language-ts">const a = 1;</code></pre>', '```ts\nconst a = 1;\n```\n'],
    ['<pre class="lang-c++"><code>int a;</code></pre>', '```c++\nint a;\n```\n'],
  ])('reads %s', (html, expected) => {
    expect(importedText(html)).toBe(expected);
  });

  it.each([
    ['<pre class="brush: js notranslate"><code>x</code></pre>', 'js'],
    ['<pre data-language="ts"><code>x</code></pre>', 'ts'],
    ['<pre><code data-lang="go">x</code></pre>', 'go'],
    ['<pre><code class="hljs python">x</code></pre>', 'python'],
    ['<pre class="sourceCode bash"><code>x</code></pre>', 'bash'],
    ['<div class="highlight highlight-source-shell"><pre>x</pre></div>', 'shell'],
    ['<div class="highlight-text-html-basic"><pre>x</pre></div>', 'html'],
    [
      '<div class="highlight-python3 notranslate"><div class="highlight"><pre>x</pre></div></div>',
      'python3',
    ],
    [
      '<div class="language-rb highlighter-rouge"><div><pre class="highlight"><code>x</code></pre></div></div>',
      'rb',
    ],
  ])('finds the language of %s', (html, language) => {
    expect(importedText(html)).toBe(`\`\`\`${language}\nx\n\`\`\`\n`);
  });

  it.each([
    '<div class="lang-en"><p>A page in English that has only one example, and a lot to say about it.</p><pre>x</pre></div>',
    '<div class="lang-en"><pre>x</pre><pre>x</pre></div>',
    '<pre><code class="hljs nohighlight">x</code></pre>',
    '<pre class="highlight code-block"><code>x</code></pre>',
    '<div class="highlight-default notranslate"><pre>x</pre></div>',
  ])('takes no language from %s', (html) => {
    expect(importedText(html)).toMatch(/^```\nx\n```$/mu);
  });

  it('is quick with a language on many elements around a long page', () => {
    const page = '<p>words</p>'.repeat(20_000);
    const began = performance.now();
    htmlToMarkdown(`${'<div class="lang-x">'.repeat(200)}${page}${'</div>'.repeat(200)}`);
    const plain = performance.now();
    htmlToMarkdown(`${'<div>'.repeat(200)}${page}${'</div>'.repeat(200)}`);
    expect(plain - began).toBeLessThan((performance.now() - plain) * 3 + 200);
  });

  it('reads the language of a fence back from our own export', () => {
    const source = '```mermaid\nflowchart LR\n  A --> B\n```\n';
    expect(htmlToMarkdown(markdownDocToPlainHtml(parseMarkdown(source)))).toContain(source);
  });
});

describe('the checklist of a rendered slide', () => {
  it('reads its boxes, and drops the marker each item draws', () => {
    expect(
      importedText(
        '<ul><li data-squisq-task><span aria-hidden="true">☑ </span><p>Map</p></li>' +
          '<li data-squisq-task><span aria-hidden="true">☐ </span><p>Tent</p></li></ul>',
      ),
    ).toBe('- [x] Map\n\n- [ ] Tent\n');
    const row = (marker: string) =>
      `<li data-squisq-build-item><div data-squisq-build-step="1" data-squisq-build-row>` +
      `<span aria-hidden="true">${marker}</span><div><p>Map</p></div></div></li>`;
    expect(importedText(`<ul>${row('☑')}</ul>`)).toBe('- [x] Map\n');
    expect(importedText(`<ol>${row('1.')}</ol>`)).toBe('1. Map\n');
  });

  it('takes no state from an attribute the page wrote itself', () => {
    expect(
      importedText(
        '<ul><li data-squisq-task="yes">x</li><li data-squisq-task-state="true">y</li></ul>',
      ),
    ).toBe('- x\n- y\n');
  });
});
