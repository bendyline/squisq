/**
 * GFM footnotes across the converters.
 *
 * Core parses `[^1]` / `[^1]: …` and DOCX has always mapped them to real Word
 * footnotes, but the HTML-family exporters rendered a reference as NOTHING and
 * left the definition as an unmarked stray paragraph (EPUB dropped both), so a
 * document's footnote markers vanished on the way out. Import had the mirror
 * gap: a page's footnote section came in as an unrelated trailing list.
 */

import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
import { markdownDocToPlainHtml } from '../html/plainHtml';
import { htmlToMarkdown, htmlToMarkdownDocSync } from '../html/import';
import { markdownDocToEpub } from '../epub/index';
import { markdownDocToDocx, docxToContainer, docxToMarkdownDoc } from '../docx/index';
import { markdownDocToPdf } from '../pdf/index';
import { zipText } from './zipFixtures';

const CITED_TWICE =
  'Fresh[^1] and juice[^2].\n\nProse citing[^1] again.\n\n[^1]: USDA, ARS.\n[^2]: Refrigerated juice.\n';

function body(html: string): string {
  return html.slice(html.indexOf('<body'), html.indexOf('</body>'));
}

describe('static HTML export', () => {
  const html = body(markdownDocToPlainHtml(parseMarkdown(CITED_TWICE)));

  it('numbers references by order of first citation', () => {
    expect(html).toContain('<a href="#fn-1" id="fnref-1">1</a>');
    expect(html).toContain('<a href="#fn-2" id="fnref-2">2</a>');
  });

  it('gives a repeat citation its own element id', () => {
    // Reusing `fnref-1` would emit duplicate ids — invalid HTML, and the
    // backlink would return to whichever copy the browser found first.
    expect(html).toContain('<a href="#fn-1" id="fnref-1-2">1</a>');
  });

  it('collects the definitions into a trailing section', () => {
    const section = html.slice(html.indexOf('<section class="squisq-footnotes"'));
    expect(section).toContain('<li id="fn-1">');
    expect(section).toContain('USDA, ARS.');
    // One backlink per citation.
    expect(section).toContain('href="#fnref-1"');
    expect(section).toContain('href="#fnref-1-2"');
  });

  it('does not leave the definition inline where it was written', () => {
    const beforeSection = html.slice(0, html.indexOf('<section class="squisq-footnotes"'));
    expect(beforeSection).not.toContain('USDA, ARS.');
  });

  it('emits nothing extra for a document with no footnotes', () => {
    expect(body(markdownDocToPlainHtml(parseMarkdown('Plain prose.')))).not.toContain(
      'squisq-footnotes',
    );
  });

  it('keeps a definition that nothing cites', () => {
    // GFM's renderer drops it; a CONVERTER must not, or content whose marker was
    // lost upstream disappears entirely.
    const orphan = markdownDocToPlainHtml(parseMarkdown('Prose.\n\n[^a]: Orphaned note.\n'));
    expect(orphan).toContain('Orphaned note.');
  });
});

describe('EPUB export', () => {
  it('renders references and a footnotes aside', async () => {
    const zip = await JSZip.loadAsync(
      await markdownDocToEpub(parseMarkdown(`# Ch\n\n${CITED_TWICE}`)),
    );
    const names = Object.keys(zip.files).filter((f) => f.endsWith('.xhtml'));
    let chapter = '';
    for (const name of names) {
      const text = await zip.file(name)!.async('string');
      if (text.includes('Fresh')) chapter = text;
    }
    expect(chapter).toContain('epub:type="noteref"');
    expect(chapter).toContain('epub:type="footnotes"');
    expect(chapter).toContain('USDA, ARS.');
    expect(chapter).toContain('id="fnref-1-2"');
  });
});

describe('footnote anchors', () => {
  const documents: [string, string][] = [
    ['labels outside ASCII', 'A[^注] and B[^释].\n\n[^注]: One.\n\n[^释]: Two.\n'],
    ['labels that differ in punctuation', 'A[^a.b] and B[^a-b].\n\n[^a.b]: One.\n\n[^a-b]: Two.\n'],
    [
      'a repeat of one label that reads as another',
      'A[^a] B[^a] C[^a-2].\n\n[^a]: One.\n\n[^a-2]: Two.\n',
    ],
  ];

  it.each(documents)('are unique for %s', async (_, markdown) => {
    const zip = await JSZip.loadAsync(await markdownDocToEpub(parseMarkdown(markdown)));
    const chapter = await zip.file('OEBPS/chapters/chapter-001.xhtml')!.async('string');
    for (const page of [body(markdownDocToPlainHtml(parseMarkdown(markdown))), chapter]) {
      const ids = [...page.matchAll(/ id="((?:fn|fnref)-[^"]*)"/g)].map((match) => match[1]);
      expect(ids.length).toBeGreaterThanOrEqual(4);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe('a label defined twice', () => {
  it('keeps its first definition, as GitHub does', () => {
    const page = markdownDocToPlainHtml(
      parseMarkdown('Text[^a]\n\n[^a]: First.\n\n[^a]: Second.\n'),
    );
    expect(page).toContain('First.');
    expect(page).not.toContain('Second.');
  });
});

describe('HTML import', () => {
  it('recovers GitHub-shaped footnotes', () => {
    const html =
      '<p>Fresh<sup class="footnote-ref"><a href="#user-content-fn-1" data-footnote-ref>1</a></sup>.</p>' +
      '<section data-footnotes class="footnotes"><ol>' +
      '<li id="user-content-fn-1"><p>USDA, ARS. <a href="#user-content-fnref-1" data-footnote-backref>↩</a></p></li>' +
      '</ol></section>';
    // Identifiers are shortened from the generator's boilerplate, the backlink
    // is dropped, and no trailing `&#x20;` is left where it was.
    expect(htmlToMarkdown(html).trim()).toBe('Fresh[^1].\n\n[^1]: USDA, ARS.');
  });

  it('recovers a plain `class="footnotes"` section', () => {
    const html =
      '<p>Price<sup><a href="#fn1">1</a></sup>.</p>' +
      '<section class="footnotes"><ol><li id="fn1">Retail average. <a href="#fnref1">↩</a></li></ol></section>';
    expect(htmlToMarkdown(html).trim()).toBe('Price[^1].\n\n[^1]: Retail average.');
  });

  it('leaves a superscript link alone when the page marks no footnotes section', () => {
    // A superscript link is far more often a cross-reference than a note, so
    // the marked container is the trigger — never the marker shape alone.
    const html = '<p>See<sup><a href="#x">1</a></sup>.</p><p id="x">Elsewhere</p>';
    expect(htmlToMarkdown(html)).toContain('<sup>[1](#x)</sup>');
  });

  it('leaves an ordinary prose link to a footnote as a link', () => {
    const html =
      '<p>As noted <a href="#fn1">in the methodology note</a>.</p>' +
      '<section class="footnotes"><ol><li id="fn1">Method.</li></ol></section>';
    const md = htmlToMarkdown(html);
    expect(md).toContain('[in the methodology note](#fn1)');
    // The definition is still lifted out — its content must not be lost. What
    // must NOT happen is the prose link itself becoming a marker.
    expect(md.split('\n')[0]).not.toContain('[^');
  });

  const CITED = '<p>Body<sup><a href="#fn1">1</a></sup></p>';

  it.each([
    [
      'text and notes without an id',
      '<p>Lead text</p><ol><li id="fn1">First note</li><li>Second note without id</li></ol>',
      'Body[^1]\n\nLead text\n\n1. Second note without id\n\n[^1]: First note\n',
    ],
    [
      'a section of its own below the notes',
      '<hr><ol><li id="fn1">First note</li></ol><h3>References</h3><ul><li>One</li></ul>',
      'Body[^1]\n\n### References\n\n- One\n\n[^1]: First note\n',
    ],
    [
      'a second note with an id already used',
      '<ol><li id="fn1">First note</li><li id="fn1">Other note</li></ol>',
      'Body[^1]\n\n1. Other note\n\n[^1]: First note\n',
    ],
    [
      'nothing more than the generated rule and heading',
      '<hr><h2 id="footnote-label">Fußnoten</h2><ol><li id="fn1">First note</li></ol>',
      'Body[^1]\n\n[^1]: First note\n',
    ],
  ])('keeps what else the footnotes section holds: %s', (_name, section, expected) => {
    const html = `${CITED}<section class="footnotes">${section}</section>`;
    expect(htmlToMarkdown(html)).toBe(expected);
  });

  it('removes scripts and script URLs from the part of the section it keeps', () => {
    const md = htmlToMarkdown(
      `${CITED}<section class="footnotes"><p onclick="steal()">Lead <a href="javascript:steal()">text</a>` +
        '<script>steal()</script></p><ol><li id="fn1">First note</li></ol></section>',
    );
    expect(md).toBe('Body[^1]\n\nLead text\n\n[^1]: First note\n');
  });

  it('recovers the notes of every article on a page', () => {
    const article = (name: string, id: string) =>
      `<article><p>${name}<sup><a href="#${id}">1</a></sup></p>` +
      `<section class="footnotes"><ol><li id="${id}">Note ${name}</li></ol></section></article>`;
    expect(htmlToMarkdown(article('One', 'a1') + article('Two', 'b1'))).toBe(
      'One[^a1]\n\nTwo[^b1]\n\n[^a1]: Note One\n\n[^b1]: Note Two\n',
    );
  });

  it('gives every note a name of its own when the shortened ids meet', () => {
    const ids = ['fn-fn1', 'fn-1', 'fn1'];
    const md = htmlToMarkdown(
      `<p>x${ids.map((id) => `<sup><a href="#${id}">1</a></sup>`).join('')}</p>` +
        `<ol class="footnotes">${ids.map((id) => `<li id="${id}">Note ${id}</li>`).join('')}</ol>`,
    );
    for (const id of ids) expect(md).toContain(`: Note ${id}\n`);
    expect(new Set(md.match(/^\[\^[^\]]+\]/gm)).size).toBe(3);
  });

  it('keeps a linked picture in a note, whose text is only white space', () => {
    const md = htmlToMarkdown(
      `${CITED}<section class="footnotes"><ol><li id="fn1">See <a href="https://e.test">\n` +
        '  <img src="https://e.test/a.png" alt="chart">\n</a> <a href="#fnref1">↩</a></li></ol></section>',
    );
    expect(md).toContain('[^1]: See [![chart](https://e.test/a.png)](https://e.test)\n');
    expect(md).not.toContain('↩');
  });
});

describe('HTML → DOCX', () => {
  it('turns a page’s footnotes into real Word footnotes', async () => {
    const html =
      '<p>Fresh<sup><a href="#fn1">1</a></sup>.</p>' +
      '<section class="footnotes"><ol><li id="fn1">USDA, ARS.</li></ol></section>';
    const zip = await JSZip.loadAsync(await markdownDocToDocx(htmlToMarkdownDocSync(html)));
    const document = await zip.file('word/document.xml')!.async('string');
    const footnotes = await zip.file('word/footnotes.xml')?.async('string');
    expect(document).toContain('w:footnoteReference');
    expect(footnotes).toContain('USDA, ARS.');
  });
});

describe('round-trip', () => {
  it('survives markdown → HTML → markdown', () => {
    // Our own exported section must be recognized by our own importer — it
    // carries `data-footnotes` for exactly that reason.
    const html = markdownDocToPlainHtml(parseMarkdown('Fresh[^1].\n\n[^1]: USDA, ARS.\n'));
    const back = stringifyMarkdown(htmlToMarkdownDocSync(html));
    expect(back).toContain('Fresh[^1].');
    expect(back).toContain('[^1]: USDA, ARS.');
  });
});

describe('document round-trips (footnotes stay footnotes)', () => {
  const SOURCE =
    'Fresh[^1] and juice[^2].\n\nCiting[^1] again.\n\n[^1]: USDA, ARS.\n\n[^2]: Refrigerated.\n';

  it('markdown → DOCX → markdown keeps the labels the author typed', async () => {
    // Word numbers its notes and has no labels, so the importer used to invent
    // `fn1`/`endnote2` and leak them into the markdown. Renumbering by
    // reference order lands back on exactly what went in.
    const back = await docxToMarkdownDoc(await markdownDocToDocx(parseMarkdown(SOURCE)));
    expect(stringifyMarkdown(back)).toBe(SOURCE);
  });

  it('is a fixpoint after the first pass', async () => {
    let doc = parseMarkdown(SOURCE);
    for (let i = 0; i < 3; i++) doc = await docxToMarkdownDoc(await markdownDocToDocx(doc));
    expect(stringifyMarkdown(doc)).toBe(SOURCE);
  });

  it('markdown → DOCX → markdown keeps notes that only other notes cite, or nothing does', async () => {
    const source =
      'Fresh[^1].\n\n[^1]: See[^2] and[^1].\n\n[^2]: Note B.\n\n[^3]: Cited nowhere.\n';
    const back = await docxToMarkdownDoc(await markdownDocToDocx(parseMarkdown(source)));
    expect(stringifyMarkdown(back)).toBe(source);
  });

  it('reads the cross-references of a file Word has saved, which splits a field over runs', async () => {
    const zip = await JSZip.loadAsync(await markdownDocToDocx(parseMarkdown(SOURCE)));
    const path = 'word/document.xml';
    const run = (content: string) => `<w:r>${content}</w:r>`;
    const saved = (await zip.file(path)!.async('string')).replace(
      /<w:fldSimple w:instr="([^"]+)">(.*?)<\/w:fldSimple>/,
      (_match, instruction: string, result: string) =>
        run('<w:fldChar w:fldCharType="begin"/>') +
        run(`<w:instrText xml:space="preserve">${instruction}</w:instrText>`) +
        run('<w:fldChar w:fldCharType="separate"/>') +
        result +
        run('<w:fldChar w:fldCharType="end"/>'),
    );
    expect(saved).toContain('fldChar');
    zip.file(path, saved);
    const back = await docxToMarkdownDoc(await zip.generateAsync({ type: 'arraybuffer' }));
    expect(stringifyMarkdown(back)).toBe(SOURCE);
  });

  it('renumbers source labels that Word cannot carry', async () => {
    // A named `[^note]` has nowhere to live in a DOCX, so it comes back as a
    // number rather than as a mangled invention.
    const bytes = await markdownDocToDocx(parseMarkdown('A[^note].\n\n[^note]: Body.\n'));
    const numbered = 'A[^1].\n\n[^1]: Body.\n';
    expect(stringifyMarkdown(await docxToMarkdownDoc(bytes))).toBe(numbered);
    expect(await (await docxToContainer(bytes)).readDocument()).toBe(numbered);
  });

  it('carries DOCX footnotes on to HTML', async () => {
    const viaDocx = await docxToMarkdownDoc(await markdownDocToDocx(parseMarkdown(SOURCE)));
    const html = markdownDocToPlainHtml(viaDocx);
    expect(html).toContain('<section class="squisq-footnotes"');
    expect(html).toContain('USDA, ARS.');
    expect(html).toContain('id="fnref-1-2"');
  });

  it('carries DOCX footnotes on to EPUB', async () => {
    const viaDocx = await docxToMarkdownDoc(await markdownDocToDocx(parseMarkdown(SOURCE)));
    const xhtml = await zipText(await markdownDocToEpub(viaDocx), /\.xhtml$/);
    expect(xhtml).toContain('epub:type="footnotes"');
  });
});

describe('PDF export', () => {
  it('numbers markers rather than printing the raw identifier', async () => {
    // Identifiers may be arbitrary labels; the reader must see 1, 2, 3.
    const bytes = await markdownDocToPdf(
      parseMarkdown('A[^alpha] B[^beta].\n\n[^alpha]: One.\n\n[^beta]: Two.\n'),
    );
    const text = new TextDecoder('latin1').decode(new Uint8Array(bytes));
    expect(text).not.toContain('[alpha]');
    expect(bytes.byteLength).toBeGreaterThan(0);
  });
});

describe('notes that cite or hold other notes', () => {
  async function epubChapters(markdown: string): Promise<string[]> {
    const zip = await JSZip.loadAsync(await markdownDocToEpub(parseMarkdown(markdown)));
    const names = Object.keys(zip.files).filter((name) => /chapter-\d+\.xhtml$/.test(name));
    return Promise.all(names.sort().map((name) => zip.file(name)!.async('string')));
  }

  /** Every `#…` link of a chapter must land on an id of the same chapter. */
  function deadLinks(chapter: string): string[] {
    const ids = new Set([...chapter.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]));
    return [...chapter.matchAll(/href="#([^"]+)"/g)]
      .map((match) => match[1]!)
      .filter((id) => !ids.has(id));
  }

  it('EPUB carries a note cited only from another note, in each chapter that needs it', async () => {
    const chapters = await epubChapters(
      '# One\n\nText[^a]\n\n# Two\n\nMore[^a]\n\n[^a]: See[^b]\n\n[^b]: And[^c]\n\n[^c]: Note C.\n',
    );
    expect(chapters).toHaveLength(2);
    for (const chapter of chapters) {
      expect(chapter).toContain('Note C.');
      expect(deadLinks(chapter)).toEqual([]);
    }
  });

  it('EPUB shows each note under its number in the book, and no other', async () => {
    const chapters = await epubChapters(
      '# One\n\nA[^a] B[^b]\n\n# Two\n\nC[^c]\n\n[^a]: Note A\n\n[^b]: Note B\n\n[^c]: Note C\n',
    );
    expect(chapters.map((chapter) => chapter.match(/<li[^>]*>.*<\/li>/g))).toEqual([
      [
        '<li value="1" id="fn-a" epub:type="footnote"><p>Note A</p></li>',
        '<li value="2" id="fn-b" epub:type="footnote"><p>Note B</p></li>',
      ],
      ['<li value="3" id="fn-c" epub:type="footnote"><p>Note C</p></li>'],
    ]);
  });

  it('EPUB carries notes that only cite each other, once', async () => {
    const [first, last] = await epubChapters(
      '# One\n\nText.\n\n# Two\n\nMore.\n\n[^a]: Note A[^b]\n\n[^b]: Note B[^a]\n',
    );
    expect(first).not.toContain('Note A');
    expect(last!.match(/Note [AB]/g)).toEqual(['Note A', 'Note B']);
    expect(deadLinks(last!)).toEqual([]);
  });

  it('keeps the text of a definition indented under another', async () => {
    const source = 'One[^a] and two[^b].\n\n[^a]: Note A.\n\n    [^b]: Note B nested.\n';
    expect((await epubChapters(source))[0]).toMatch(/id="fn-b"[^]*Note B nested\./);
    expect(markdownDocToPlainHtml(parseMarkdown(source))).toMatch(/id="fn-b"[^]*Note B nested\./);
  });
});
