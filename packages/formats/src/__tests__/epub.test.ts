/**
 * Tests for EPUB export: markdownDocToEpub, docToEpub.
 *
 * Verifies EPUB 3 structure, chapter splitting, XHTML content,
 * image embedding, metadata, and stylesheet generation.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import JSZip from 'jszip';
import type { MarkdownDocument, MarkdownBlockNode } from '@bendyline/squisq/markdown';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { docToEpub, markdownDocToEpub } from '../epub/export';
import type { EpubExportOptions } from '../epub/export';

function makeDoc(
  children: MarkdownBlockNode[],
  frontmatter?: Record<string, unknown>,
): MarkdownDocument {
  return { type: 'document', children, frontmatter };
}

function heading(depth: 1 | 2 | 3, text: string): MarkdownBlockNode {
  return { type: 'heading', depth, children: [{ type: 'text', value: text }] };
}

function paragraph(text: string): MarkdownBlockNode {
  return { type: 'paragraph', children: [{ type: 'text', value: text }] };
}

function boldParagraph(text: string): MarkdownBlockNode {
  return {
    type: 'paragraph',
    children: [{ type: 'strong', children: [{ type: 'text', value: text }] }],
  };
}

function linkParagraph(text: string, url: string): MarkdownBlockNode {
  return {
    type: 'paragraph',
    children: [{ type: 'link', url, children: [{ type: 'text', value: text }] }],
  };
}

function imageParagraph(alt: string, url: string): MarkdownBlockNode {
  return {
    type: 'paragraph',
    children: [{ type: 'image', url, alt }],
  };
}

function codeBlock(code: string, lang?: string): MarkdownBlockNode {
  return { type: 'code', value: code, lang: lang ?? null };
}

async function exportAndUnzip(doc: MarkdownDocument, options?: EpubExportOptions): Promise<JSZip> {
  const buffer = await markdownDocToEpub(doc, options);
  return JSZip.loadAsync(buffer);
}

describe('markdownDocToEpub', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('EPUB structure', () => {
    it('mimetype contains "application/epub+zip"', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc);
      const mimetype = await zip.file('mimetype')!.async('string');
      expect(mimetype).toBe('application/epub+zip');
    });

    it('container.xml points to content.opf', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc);
      const containerXml = await zip.file('META-INF/container.xml')!.async('string');
      expect(containerXml).toContain('OEBPS/content.opf');
    });
  });

  describe('chapter splitting', () => {
    it('splits at H1 boundaries', async () => {
      const doc = makeDoc([
        heading(1, 'Chapter One'),
        paragraph('First chapter content'),
        heading(1, 'Chapter Two'),
        paragraph('Second chapter content'),
      ]);
      const zip = await exportAndUnzip(doc);

      expect(zip.file('OEBPS/chapters/chapter-001.xhtml')).toBeTruthy();
      expect(zip.file('OEBPS/chapters/chapter-002.xhtml')).toBeTruthy();

      const ch1 = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      const ch2 = await zip.file('OEBPS/chapters/chapter-002.xhtml')!.async('string');
      expect(ch1).toContain('Chapter One');
      expect(ch1).toContain('First chapter content');
      expect(ch2).toContain('Chapter Two');
      expect(ch2).toContain('Second chapter content');
    });

    it('splits at H2 boundaries', async () => {
      const doc = makeDoc([
        heading(2, 'Section A'),
        paragraph('A content'),
        heading(2, 'Section B'),
        paragraph('B content'),
      ]);
      const zip = await exportAndUnzip(doc);

      expect(zip.file('OEBPS/chapters/chapter-001.xhtml')).toBeTruthy();
      expect(zip.file('OEBPS/chapters/chapter-002.xhtml')).toBeTruthy();
    });

    it('keeps content before first heading in a single chapter', async () => {
      const doc = makeDoc([
        paragraph('Intro text'),
        heading(1, 'Chapter One'),
        paragraph('Chapter content'),
      ]);
      const zip = await exportAndUnzip(doc);

      // Should have 2 chapters: intro + chapter one
      expect(zip.file('OEBPS/chapters/chapter-001.xhtml')).toBeTruthy();
      expect(zip.file('OEBPS/chapters/chapter-002.xhtml')).toBeTruthy();

      const ch1 = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch1).toContain('Intro text');
    });

    it('handles a document with no headings', async () => {
      const doc = makeDoc([paragraph('Just a paragraph')]);
      const zip = await exportAndUnzip(doc);

      expect(zip.file('OEBPS/chapters/chapter-001.xhtml')).toBeTruthy();
      const ch1 = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch1).toContain('Just a paragraph');
    });
  });

  describe('XHTML content', () => {
    it('renders headings with correct tags', async () => {
      const doc = makeDoc([heading(1, 'H1'), heading(3, 'H3'), paragraph('text')]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('<h1>H1</h1>');
      expect(ch).toContain('<h3>H3</h3>');
    });

    it('renders bold text as <strong>', async () => {
      const doc = makeDoc([heading(1, 'Test'), boldParagraph('important')]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('<strong>important</strong>');
    });

    it('renders links as <a> elements', async () => {
      const doc = makeDoc([heading(1, 'Test'), linkParagraph('click', 'https://example.com')]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('<a href="https://example.com">click</a>');
    });

    it('strips executable link schemes while preserving link text', async () => {
      const doc = makeDoc([heading(1, 'Test'), linkParagraph('click', 'javascript:alert(1)')]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).not.toContain('javascript:');
      expect(ch).not.toContain('<a ');
      expect(ch).toContain('click');
    });

    it('renders code blocks with language class', async () => {
      const doc = makeDoc([heading(1, 'Test'), codeBlock('const x = 1;', 'javascript')]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('class="language-javascript"');
      expect(ch).toContain('const x = 1;');
    });

    it('escapes special XML characters in text', async () => {
      const doc = makeDoc([heading(1, 'Test'), paragraph('a < b & c > d')]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('a &lt; b &amp; c &gt; d');
    });

    it('renders tables', async () => {
      const table: MarkdownBlockNode = {
        type: 'table',
        align: ['left', 'right'],
        children: [
          {
            type: 'tableRow',
            children: [
              { type: 'tableCell', isHeader: true, children: [{ type: 'text', value: 'Name' }] },
              { type: 'tableCell', isHeader: true, children: [{ type: 'text', value: 'Age' }] },
            ],
          },
          {
            type: 'tableRow',
            children: [
              { type: 'tableCell', children: [{ type: 'text', value: 'Alice' }] },
              { type: 'tableCell', children: [{ type: 'text', value: '30' }] },
            ],
          },
        ],
      };
      const doc = makeDoc([heading(1, 'Test'), table]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('<table>');
      expect(ch).toContain('<th');
      expect(ch).toContain('Name');
      expect(ch).toContain('<td');
      expect(ch).toContain('Alice');
      expect(ch).toContain('text-align: right');
    });

    it('renders thematic breaks as <hr/>', async () => {
      const doc = makeDoc([heading(1, 'Test'), { type: 'thematicBreak' }, paragraph('after')]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('<hr/>');
    });

    it('renders blockquotes', async () => {
      const doc = makeDoc([
        heading(1, 'Test'),
        { type: 'blockquote', children: [paragraph('A quote')] },
      ]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('<blockquote>');
      expect(ch).toContain('A quote');
    });

    it('keeps the number a list starts at', async () => {
      const zip = await exportAndUnzip(parseMarkdown('0. zero\n1. one\n\nText\n\n3. three\n'));
      const xhtml = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(xhtml.match(/<ol[^>]*>/g)).toEqual(['<ol start="0">', '<ol start="3">']);
    });

    it('prints the text of raw HTML, not its entities, styles or comments', async () => {
      const zip = await exportAndUnzip(
        parseMarkdown(
          '<p>Fish &amp; chips</p>\n\n<style>p{color:red}</style>\n\n' +
            '<!-- note a > b -->\n\nInline<!-- c > d --> text\n',
        ),
      );
      const xhtml = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      const body = xhtml.slice(xhtml.indexOf('<body>') + 6, xhtml.indexOf('</body>')).trim();
      expect(body.replace(/\n+/g, '')).toBe('<p>Fish &amp; chips</p><p>Inline text</p>');
    });

    it('renders ordered and unordered lists', async () => {
      const doc = makeDoc([
        heading(1, 'Test'),
        {
          type: 'list',
          ordered: false,
          children: [{ type: 'listItem', children: [paragraph('Bullet')] }],
        },
        {
          type: 'list',
          ordered: true,
          children: [{ type: 'listItem', children: [paragraph('Numbered')] }],
        },
      ]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('<ul>');
      expect(ch).toContain('<ol>');
      expect(ch).toContain('Bullet');
      expect(ch).toContain('Numbered');
    });
  });

  describe('checklists', () => {
    it('lead each task with its box, inside the first paragraph', async () => {
      const zip = await exportAndUnzip(
        parseMarkdown('# Trip\n\n- [ ] Tent\n- [x] Map\n\n  Paper copy\n- Rope\n'),
      );
      const xhtml = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(xhtml.match(/<li class="task">/g)).toHaveLength(2);
      expect(xhtml).toContain('<span class="task-box">\u2610</span> Tent');
      expect(xhtml).toContain('<span class="task-box">\u2611</span> Map');
      expect(xhtml).toContain('Rope');
    });
  });

  describe('images', () => {
    it('references images with correct relative path in XHTML', async () => {
      const imgData = new Uint8Array([0xff, 0xd8]).buffer;
      const doc = makeDoc([heading(1, 'Test'), imageParagraph('Photo', 'photo.jpg')]);
      const zip = await exportAndUnzip(doc, {
        images: new Map([['photo.jpg', imgData]]),
      });

      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('src="../images/photo.jpg"');
      expect(ch).toContain('alt="Photo"');
    });

    it('keeps the size an image was given in the editor', async () => {
      const imgData = new Uint8Array([0xff, 0xd8]).buffer;
      const doc = makeDoc([
        heading(1, 'Test'),
        {
          type: 'paragraph',
          children: [{ type: 'image', url: 'photo.jpg', alt: 'Photo', width: 246, height: 280 }],
        },
      ]);
      const zip = await exportAndUnzip(doc, { images: new Map([['photo.jpg', imgData]]) });
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('<img src="../images/photo.jpg" alt="Photo" width="246" height="280"/>');
    });

    it('names a picture that was not supplied', async () => {
      const zip = await exportAndUnzip(
        makeDoc([heading(1, 'Test'), imageParagraph('A <pier>', 'gone.jpg')]),
      );
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('<em>[Image: A &lt;pier&gt;]</em>');
      expect(ch).not.toContain('gone.jpg');
    });

    it('lists images in the OPF manifest', async () => {
      const imgData = new Uint8Array([0x89]).buffer;
      const doc = makeDoc([heading(1, 'Test'), imageParagraph('Pic', 'pic.png')]);
      const zip = await exportAndUnzip(doc, {
        images: new Map([['pic.png', imgData]]),
      });

      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('images/pic.png');
      expect(opf).toContain('image/png');
    });

    it('flattens backslash-separated image paths to safe archive basenames', async () => {
      const source = '..\\private\\logo.png';
      const doc = makeDoc([heading(1, 'Test'), imageParagraph('Logo', source)]);
      const zip = await exportAndUnzip(doc, {
        images: new Map([[source, new Uint8Array([0x89]).buffer]]),
      });

      expect(zip.file('OEBPS/images/logo.png')).toBeTruthy();
      expect(Object.keys(zip.files).some((path) => path.includes('\\'))).toBe(false);
    });

    it('embeds cover image with cover-image property', async () => {
      const coverData = new Uint8Array([0xff, 0xd8]).buffer;
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc, { coverImage: coverData });

      expect(zip.file('OEBPS/images/cover.jpg')).toBeTruthy();
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('cover-image');
    });

    it('does not overwrite a document image whose basename collides with the cover', async () => {
      const documentImage = new Uint8Array([1, 2, 3]).buffer;
      const coverImage = new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer;
      const doc = makeDoc([heading(1, 'Test'), imageParagraph('Inline cover', 'cover.png')]);
      const zip = await exportAndUnzip(doc, {
        images: new Map([['cover.png', documentImage]]),
        coverImage,
      });

      expect(await zip.file('OEBPS/images/cover.png')!.async('uint8array')).toEqual(
        new Uint8Array(documentImage),
      );
      expect(zip.file('OEBPS/images/cover-2.png')).toBeTruthy();
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('href="images/cover-2.png"');
    });
  });

  describe('metadata', () => {
    it('includes title in OPF', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc, { title: 'My Book' });
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('<dc:title>My Book</dc:title>');
    });

    it('includes author in OPF', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc, { author: 'Jane Doe' });
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('<dc:creator>Jane Doe</dc:creator>');
    });

    it('includes language in OPF', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc, { language: 'fr' });
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('<dc:language>fr</dc:language>');
    });

    it('defaults language to "en"', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc);
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('<dc:language>en</dc:language>');
    });

    it('includes description and publisher when provided', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc, {
        description: 'A great book',
        publisher: 'Acme Publishing',
      });
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('<dc:description>A great book</dc:description>');
      expect(opf).toContain('<dc:publisher>Acme Publishing</dc:publisher>');
    });

    it('includes UUID identifier', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc);
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toMatch(
        /urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/,
      );
    });

    it('falls back to getRandomValues when randomUUID is unavailable', async () => {
      vi.stubGlobal('crypto', {
        getRandomValues<T extends ArrayBufferView>(array: T): T {
          new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(0xab);
          return array;
        },
      });
      const zip = await exportAndUnzip(makeDoc([heading(1, 'Test')]));
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toMatch(/urn:uuid:abababab-abab-4bab-abab-abababababab/);
    });

    it('uses frontmatter title as fallback', async () => {
      const doc = makeDoc([heading(1, 'Intro')], { title: 'Frontmatter Title' });
      const zip = await exportAndUnzip(doc);
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('<dc:title>Frontmatter Title</dc:title>');
    });
  });

  describe('table of contents', () => {
    it('toc.xhtml lists all chapters', async () => {
      const doc = makeDoc([
        heading(1, 'Introduction'),
        paragraph('Intro content'),
        heading(1, 'Main Body'),
        paragraph('Body content'),
      ]);
      const zip = await exportAndUnzip(doc);
      const toc = await zip.file('OEBPS/toc.xhtml')!.async('string');
      expect(toc).toContain('Introduction');
      expect(toc).toContain('Main Body');
      expect(toc).toContain('epub:type="toc"');
    });

    it('spine references all chapters in order', async () => {
      const doc = makeDoc([heading(1, 'Ch 1'), heading(1, 'Ch 2'), heading(1, 'Ch 3')]);
      const zip = await exportAndUnzip(doc);
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect([...opf.matchAll(/idref="(chapter-\d+)"/g)].map((match) => match[1])).toEqual([
        'chapter-001',
        'chapter-002',
        'chapter-003',
      ]);
    });
  });

  describe('stylesheet', () => {
    it('includes base CSS styles', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc);
      const css = await zip.file('OEBPS/styles.css')!.async('string');
      expect(css).toContain('body');
      expect(css).toContain('font-family');
      expect(css).toContain('blockquote');
    });

    it('uses only theme inks that read on a white page', async () => {
      // An e-book's page belongs to its reader. A dark theme's near-white
      // text on that page was invisible, so it falls back to the default ink.
      const css = async (theme: string) => {
        const zip = await exportAndUnzip(makeDoc([heading(1, 'Test'), paragraph('Body.')]), {
          themeId: theme,
        });
        return zip.file('OEBPS/styles.css')!.async('string');
      };
      const dark = await css('cinematic');
      expect(dark).not.toContain('--epub-text:');
      expect(dark).toContain('color: var(--epub-text, #1a1a1a)');
      const light = await css('standard');
      expect(light).toContain('--epub-text: #0f172a');
      expect(light).toContain('--epub-primary: #2563eb');
      // Neither paints the page.
      for (const sheet of [dark, light])
        expect(sheet).not.toMatch(/background(?:-color)?:\s*var\(--epub-bg/);
    });

    it('chapters reference the stylesheet', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc);
      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('href="../styles.css"');
    });
  });

  describe('empty document', () => {
    it('handles empty document gracefully', async () => {
      const doc = makeDoc([]);
      const zip = await exportAndUnzip(doc);

      expect(zip.file('mimetype')).toBeTruthy();
      expect(zip.file('OEBPS/content.opf')).toBeTruthy();
      expect(zip.file('OEBPS/chapters/chapter-001.xhtml')).toBeTruthy();
    });
  });

  describe('audio narration (Media Overlays)', () => {
    const audioData = new Uint8Array([0xff, 0xfb, 0x90, 0x00]).buffer; // fake MP3 header
    const audioSegments = [
      { src: 'audio/intro.mp3', name: 'intro', duration: 15, startTime: 0 },
      { src: 'audio/body.mp3', name: 'body', duration: 20, startTime: 15 },
    ];

    it('embeds audio files in the ZIP', async () => {
      const doc = makeDoc([
        heading(1, 'Intro'),
        paragraph('Hello'),
        heading(1, 'Body'),
        paragraph('World'),
      ]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([
          ['audio/intro.mp3', audioData],
          ['audio/body.mp3', audioData],
        ]),
        audioSegments,
        totalDuration: 35,
      });

      expect(zip.file('OEBPS/audio/intro.mp3')).toBeTruthy();
      expect(zip.file('OEBPS/audio/body.mp3')).toBeTruthy();
    });

    it('deduplicates colliding audio basenames without overwriting either segment', async () => {
      const doc = makeDoc([
        heading(1, 'One'),
        paragraph('First'),
        heading(1, 'Two'),
        paragraph('Second'),
      ]);
      const segments = [
        { src: 'a/narration.mp3', name: 'one', duration: 10, startTime: 0 },
        { src: 'b/narration.mp3', name: 'two', duration: 10, startTime: 10 },
      ];
      const zip = await exportAndUnzip(doc, {
        audio: new Map([
          ['a/narration.mp3', new Uint8Array([1]).buffer],
          ['b/narration.mp3', new Uint8Array([2]).buffer],
        ]),
        audioSegments: segments,
        totalDuration: 20,
      });

      expect(zip.file('OEBPS/audio/narration.mp3')).toBeTruthy();
      expect(zip.file('OEBPS/audio/narration-2.mp3')).toBeTruthy();
      const firstSmil = await zip.file('OEBPS/chapters/chapter-001.smil')!.async('string');
      const secondSmil = await zip.file('OEBPS/chapters/chapter-002.smil')!.async('string');
      expect(firstSmil).toContain('narration.mp3');
      expect(secondSmil).toContain('narration-2.mp3');
    });

    it('writes one manifest item when multiple segments reuse one audio source', async () => {
      const doc = makeDoc([
        heading(1, 'One'),
        paragraph('First'),
        heading(1, 'Two'),
        paragraph('Second'),
      ]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([['narration.mp3', new Uint8Array([1, 2, 3]).buffer]]),
        audioSegments: [
          { src: 'narration.mp3', name: 'one', duration: 10, startTime: 0 },
          { src: 'narration.mp3', name: 'two', duration: 10, startTime: 10 },
        ],
        totalDuration: 20,
      });
      const opf = await zip.file('OEBPS/content.opf')!.async('string');

      expect(opf.match(/href="audio\/narration\.mp3"/g)).toHaveLength(1);
    });

    it('SMIL files reference correct chapter and audio', async () => {
      const doc = makeDoc([heading(1, 'Intro'), paragraph('Content')]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([['audio/intro.mp3', audioData]]),
        audioSegments: [audioSegments[0]],
        totalDuration: 15,
      });

      const smil = await zip.file('OEBPS/chapters/chapter-001.smil')!.async('string');
      expect(smil).toContain('chapter-001.xhtml');
      expect(smil).toContain('intro.mp3');
      expect(smil).toContain('clipBegin');
      expect(smil).toContain('clipEnd');
      expect(smil).toContain('<par');
      expect(smil).toContain('<text');
      expect(smil).toContain('<audio');
    });

    it('OPF includes media-overlay references', async () => {
      const doc = makeDoc([heading(1, 'Intro'), paragraph('Content')]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([['audio/intro.mp3', audioData]]),
        audioSegments: [audioSegments[0]],
        totalDuration: 15,
      });

      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('media-overlay=');
      expect(opf).toContain('application/smil+xml');
      expect(opf).toContain('audio/intro.mp3');
    });

    it('OPF includes total duration metadata', async () => {
      const doc = makeDoc([heading(1, 'Intro'), paragraph('Content')]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([['audio/intro.mp3', audioData]]),
        audioSegments: [audioSegments[0]],
        totalDuration: 35,
      });

      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf).toContain('<meta property="media:duration">0:00:35</meta>');
      expect(opf).toContain('media:active-class');
    });

    it('OPF gives each overlay its duration, with the total and the active class', async () => {
      const doc = makeDoc([heading(1, 'Intro'), heading(1, 'Body')]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([
          ['audio/intro.mp3', audioData],
          ['audio/body.mp3', audioData],
        ]),
        audioSegments: [audioSegments[0]!, { ...audioSegments[1]!, duration: 20.25 }],
      });
      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      expect(opf.match(/<meta property="media:[^\n]*/g)).toEqual([
        '<meta property="media:duration" refines="#chapter-001-overlay">0:00:15</meta>',
        '<meta property="media:duration" refines="#chapter-002-overlay">0:00:20.250</meta>',
        '<meta property="media:duration">0:00:35.250</meta>',
        '<meta property="media:active-class">epub-media-overlay-active</meta>',
      ]);
    });

    it('writes a clock value whose seconds round up to a minute as the next minute', async () => {
      // 11 clips of 60/11 seconds end at 59.99999999999999.
      const doc = makeDoc([
        heading(1, 'Intro'),
        ...Array.from({ length: 10 }, (_, i) => paragraph(`P${i}`)),
      ]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([['audio/intro.mp3', audioData]]),
        audioSegments: [{ ...audioSegments[0]!, duration: 60 }],
      });
      const smil = await zip.file('OEBPS/chapters/chapter-001.smil')!.async('string');
      expect(smil.match(/clipEnd="[^"]*"/g)?.pop()).toBe('clipEnd="0:01:00.000"');
    });

    // ── Regression: dangling SMIL fragment references ──────────────
    //
    // blockToXhtml used to consume an ID before its switch, but nodes that
    // render to '' (footnoteDefinition, containerDirective, …) never emit it.
    // generateSmil counted those nodes anyway, so it produced <text src="…#pN"/>
    // pointing at IDs present nowhere in the XHTML — which fails epubcheck.

    /** Every `#fragment` a chapter's SMIL references. */
    async function smilFragments(zip: JSZip, chapter: string): Promise<string[]> {
      const smil = await zip.file(`OEBPS/chapters/${chapter}.smil`)!.async('string');
      const xml = new DOMParser().parseFromString(smil, 'application/xml');
      expect(xml.querySelector('parsererror')).toBeNull();
      return [...xml.getElementsByTagName('text')]
        .map((el) => el.getAttribute('src') ?? '')
        .map((src) => src.split('#')[1] ?? '');
    }

    /** Every element id present in a chapter's XHTML. */
    async function xhtmlIds(zip: JSZip, chapter: string): Promise<string[]> {
      const xhtml = await zip.file(`OEBPS/chapters/${chapter}.xhtml`)!.async('string');
      const dom = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
      expect(dom.querySelector('parsererror')).toBeNull();
      return [...dom.querySelectorAll('[id]')].map((el) => el.getAttribute('id')!);
    }

    it('emits no SMIL reference to a nonexistent id when a block renders nothing', async () => {
      // footnoteDefinition hits blockToXhtml's `default:` → renders ''.
      const doc = makeDoc([
        heading(1, 'Intro'),
        paragraph('Visible text'),
        {
          type: 'footnoteDefinition',
          identifier: 'fn1',
          label: 'fn1',
          children: [paragraph('A footnote body.')],
        },
        paragraph('More visible text'),
      ]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([['audio/intro.mp3', audioData]]),
        audioSegments: [audioSegments[0]],
        totalDuration: 15,
      });

      const ids = await xhtmlIds(zip, 'chapter-001');
      const fragments = await smilFragments(zip, 'chapter-001');

      expect(fragments.length).toBeGreaterThan(0);
      // EVERY fragment must resolve to a real element.
      for (const fragment of fragments) expect(ids).toContain(fragment);
    });

    it('keeps SMIL fragments resolvable for nested blockquote content', async () => {
      const doc = makeDoc([
        heading(1, 'Intro'),
        { type: 'blockquote', children: [paragraph('Quoted line')] },
        { type: 'footnoteDefinition', identifier: 'x', label: 'x', children: [paragraph('note')] },
        paragraph('Tail'),
      ]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([['audio/intro.mp3', audioData]]),
        audioSegments: [audioSegments[0]],
        totalDuration: 15,
      });

      const ids = await xhtmlIds(zip, 'chapter-001');
      const fragments = await smilFragments(zip, 'chapter-001');
      // The heading, the quote, the paragraph in it, and the tail.
      expect(fragments).toHaveLength(4);
      for (const fragment of fragments) expect(ids).toContain(fragment);
    });

    it('chapter XHTML has element IDs for SMIL references', async () => {
      const doc = makeDoc([heading(1, 'Title'), paragraph('First'), paragraph('Second')]);
      const zip = await exportAndUnzip(doc, {
        audio: new Map([['audio/intro.mp3', audioData]]),
        audioSegments: [audioSegments[0]],
        totalDuration: 15,
      });

      const ch = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
      expect(ch).toContain('id="p1"');
      expect(ch).toContain('id="p2"');
      expect(ch).toContain('id="p3"');
    });

    it('stylesheet includes media overlay active class', async () => {
      const doc = makeDoc([heading(1, 'Test')]);
      const zip = await exportAndUnzip(doc);
      const css = await zip.file('OEBPS/styles.css')!.async('string');
      expect(css).toContain('epub-media-overlay-active');
    });

    it('no SMIL files when audio is not provided', async () => {
      const doc = makeDoc([heading(1, 'Test'), paragraph('No audio')]);
      const zip = await exportAndUnzip(doc);

      const smilFiles = Object.keys(zip.files).filter((f) => f.endsWith('.smil'));
      expect(smilFiles).toHaveLength(0);

      const audioDir = Object.keys(zip.files).filter((f) => f.startsWith('OEBPS/audio/'));
      expect(audioDir).toHaveLength(0);
    });
  });

  // ── Regression: colliding OPF manifest ids ────────────────────────
  describe('manifest id uniqueness', () => {
    it('gives distinct manifest ids to filenames that sanitize identically', async () => {
      // `photo-1.png` and `photo 1.png` both squash to `img-photo-1-png`,
      // producing a duplicate xml:id and an invalid OPF.
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer;
      const doc = makeDoc([
        heading(1, 'Gallery'),
        imageParagraph('one', 'photo-1.png'),
        imageParagraph('two', 'photo 1.png'),
      ]);
      const zip = await exportAndUnzip(doc, {
        images: new Map([
          ['photo-1.png', png],
          ['photo 1.png', png],
        ]),
      });

      const opf = await zip.file('OEBPS/content.opf')!.async('string');
      const xml = new DOMParser().parseFromString(opf, 'application/xml');
      expect(xml.querySelector('parsererror')).toBeNull();

      const ids = [...xml.getElementsByTagName('item')].map((el) => el.getAttribute('id')!);
      // Both images must be manifested, under DISTINCT ids.
      expect(ids.filter((id) => id.startsWith('img-'))).toHaveLength(2);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });
});

describe('docToEpub', () => {
  it('takes the narration and its duration from the Doc', async () => {
    const doc = markdownToDoc(parseMarkdown('# Intro\n\nHello'));
    doc.audio = { segments: [{ src: 'intro.mp3', name: 'intro', duration: 15, startTime: 0 }] };
    doc.duration = 35;
    const audio = new Map([['intro.mp3', new Uint8Array([1]).buffer]]);
    const zip = await JSZip.loadAsync(await docToEpub(doc, { audio }));
    const smil = await zip.file('OEBPS/chapters/chapter-001.smil')!.async('string');
    expect(smil).toContain('src="../audio/intro.mp3"');
    const opf = await zip.file('OEBPS/content.opf')!.async('string');
    expect(opf).toContain('<meta property="media:duration">0:00:35</meta>');
  });

  it('uses the theme of the Doc', async () => {
    const doc = markdownToDoc(parseMarkdown('# Intro\n\nHello'));
    const css = async (options?: EpubExportOptions, themeId?: string) => {
      const zip = await JSZip.loadAsync(await docToEpub({ ...doc, themeId }, options));
      return zip.file('OEBPS/styles.css')!.async('string');
    };
    expect(await css({}, 'documentary')).toBe(await css({ themeId: 'documentary' }));
    expect(await css({}, 'documentary')).not.toBe(await css({}));
  });
});

describe('<br> in a table cell', () => {
  it('keeps the line break', async () => {
    const zip = await exportAndUnzip(
      parseMarkdown('# Notes\n\n| Notes |\n| --- |\n| second row<br>continued |\n'),
    );
    const chapter = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
    expect(chapter).toContain('second row<br/>continued');
  });
});

describe('archive names and URLs', () => {
  const BYTES = new Uint8Array([1, 2, 3]).buffer;

  /** Every image URL in the manifest and the first chapter, resolved as a reader resolves it. */
  async function imageTargets(zip: JSZip): Promise<string[]> {
    const opf = await zip.file('OEBPS/content.opf')!.async('string');
    const chapter = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
    const urls = [
      ...[...opf.matchAll(/href="(images\/[^"]*)"/g)].map((m) => `OEBPS/${m[1]}`),
      ...[...chapter.matchAll(/src="\.\.\/(images\/[^"]*)"/g)].map((m) => `OEBPS/${m[1]}`),
    ];
    return urls.map((url) => decodeURIComponent(new URL(url, 'epub://book/').pathname.slice(1)));
  }

  it.each([
    ['images/my%20photo.png', 'my photo.png'],
    ['images/a%23b.png', 'a#b.png'],
    ['images/50%.png', '50%.png'],
    ['images/a%3Ab%2Fc.png', 'a_b_c.png'],
  ])('%s is found in the archive as %s', async (url, name) => {
    const doc = makeDoc([heading(1, 'T'), imageParagraph('p', url)]);
    const zip = await exportAndUnzip(doc, { images: new Map([[url, BYTES]]) });
    expect(zip.file(`OEBPS/images/${name}`)).toBeTruthy();
    expect(await imageTargets(zip)).toEqual([`OEBPS/images/${name}`, `OEBPS/images/${name}`]);
  });

  it('encodes the name of a narration file', async () => {
    const zip = await exportAndUnzip(makeDoc([heading(1, 'T'), paragraph('Hello')]), {
      audio: new Map([['audio/take 1.mp3', BYTES]]),
      audioSegments: [{ src: 'audio/take 1.mp3', name: 'take 1', duration: 5, startTime: 0 }],
    });
    expect(zip.file('OEBPS/audio/take 1.mp3')).toBeTruthy();
    expect(await zip.file('OEBPS/content.opf')!.async('string')).toContain(
      'href="audio/take%201.mp3"',
    );
    expect(await zip.file('OEBPS/chapters/chapter-001.smil')!.async('string')).toContain(
      'src="../audio/take%201.mp3"',
    );
  });

  it('packs the pictures and drawings of a footnote', async () => {
    const zip = await exportAndUnzip(
      parseMarkdown(
        'Text[^a]\n\n[^a]: ![pic](a.png)\n\n    ```svg\n' +
          '    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path d="M0 0h4v4z"/></svg>\n' +
          '    ```\n',
      ),
      { images: new Map([['a.png', BYTES]]) },
    );
    const targets = await imageTargets(zip);
    expect(targets).toHaveLength(4);
    for (const target of targets) expect(zip.file(target), target).toBeTruthy();
  });
});

describe('links to a heading with an id of its own', () => {
  const markdown =
    '# Start\n\nSee [setup](#install), [results](#2024) and [a note](#p2).\n\n' +
    '# Install {#install}\n\nText\n\n## Results {#2024}\n\n> ### Quoted {#p2}\n';

  it.each([
    ['without narration', {}],
    [
      'with narration',
      {
        audio: new Map([['a.mp3', new Uint8Array([1]).buffer]]),
        audioSegments: [{ src: 'a.mp3', name: 'a', duration: 4, startTime: 0 }],
      },
    ],
  ])('open the chapter that holds it, %s', async (_, options) => {
    const zip = await exportAndUnzip(parseMarkdown(markdown), options);
    const read = (name: string) => zip.file(`OEBPS/chapters/${name}`)!.async('string');
    const idsOf = async (name: string) =>
      [...(await read(name)).matchAll(/ id="([^"]+)"/g)].map((match) => match[1]!);

    const links = [...(await read('chapter-001.xhtml')).matchAll(/href="(chapter-[^"]+)"/g)].map(
      (match) => match[1]!.split('#') as [string, string],
    );
    expect(links.map(([file]) => file)).toEqual([
      'chapter-002.xhtml',
      'chapter-003.xhtml',
      'chapter-003.xhtml',
    ]);
    for (const [file, id] of links) expect(await idsOf(file)).toContain(id);
    // As the author wrote it, unless it is no XML name or could be a narration id.
    expect(links.map(([, id]) => id)).toEqual(['install', 'h-2024', 'h-p2']);

    for (const name of ['chapter-001', 'chapter-002', 'chapter-003']) {
      const ids = await idsOf(`${name}.xhtml`);
      expect(new Set(ids).size).toBe(ids.length);
      // An XML name cannot start with a digit.
      for (const id of ids) expect(id).toMatch(/^[A-Za-z_][\w.-]*$/);
      if (!('audio' in options)) continue;
      const targets = [...(await read(`${name}.smil`)).matchAll(/<text src="[^#]*#([^"]+)"/g)];
      expect(targets.map((match) => match[1])).toEqual(ids);
    }
  });
});

describe('an SVG file that cannot be used', () => {
  it('is left out with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const images = new Map([['logo.svg', new TextEncoder().encode('not a drawing').buffer]]);
    const zip = await exportAndUnzip(parseMarkdown('![Logo](logo.svg)'), { images });
    expect(Object.keys(zip.files).filter((name) => name.endsWith('.svg'))).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/left out "logo\.svg".*alt text/));
    warn.mockRestore();
  });
});

describe('text only some renderers draw', () => {
  async function chapter(markdown: string): Promise<string> {
    const zip = await exportAndUnzip(parseMarkdown(markdown));
    return zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
  }

  it('links a reference-style link to its definition', async () => {
    const xhtml = await chapter(
      'See [the *guide*][g] and [short].\n\n[g]: https://x.test/g\n[short]: https://x.test/s\n',
    );
    expect(xhtml).toContain('<a href="https://x.test/g">the <em>guide</em></a>');
    expect(xhtml).toContain('<a href="https://x.test/s">short</a>');
  });

  it('names the person a mention points at', async () => {
    expect(await chapter('Thanks @[Jane Doe](user:42)!\n')).toContain('Thanks @Jane Doe!');
  });

  it('keeps the content of a directive container, but not Word’s running header', async () => {
    const xhtml = await chapter(
      ':::docx-header\nLetterhead\n:::\n\n:::details[Packing list]\nGate code.\n:::\n',
    );
    expect(xhtml).toContain('<strong>Packing list</strong>');
    expect(xhtml).toContain('<p>Gate code.</p>');
    expect(xhtml).not.toContain('Letterhead');
  });

  it('gives the blocks of a directive container their own narration targets', async () => {
    const zip = await exportAndUnzip(parseMarkdown('# T\n\n:::details\nInside.\n:::\n'), {
      audio: new Map([['a.mp3', new Uint8Array([1]).buffer]]),
      audioSegments: [{ src: 'a.mp3', name: 'a', duration: 4, startTime: 0 }],
    });
    expect(await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string')).toContain(
      '<p id="p2">Inside.</p>',
    );
  });
});
