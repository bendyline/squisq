/**
 * Alerts (`> [!NOTE]` quotes and `:::note` directives) in every format: drawn
 * as alerts on the way out, and read back as alerts where the file can say so.
 */
import JSZip from 'jszip';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  MARKDOWN_ALERT_KINDS,
  MARKDOWN_ALERT_LABELS,
  parseMarkdown,
  stringifyMarkdown,
} from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { ALERT_COLORS_LIGHT, alertAccents, resolveTheme } from '@bendyline/squisq/schemas';
import { convert } from '../registry/index';
import { docxToMarkdownDoc } from '../docx/import';
import { markdownDocToDocx } from '../docx/export';
import { markdownDocToEpub } from '../epub/export';
import { htmlToMarkdown } from '../html/import';
import { markdownDocToPlainHtml } from '../html/plainHtml';
import { markdownDocToPdf } from '../pdf/export';
import { docToPptx, markdownDocToPptx } from '../pptx/export';
import { pptxToMarkdownDoc } from '../pptx/import';
import { alertBlockquote, alertPanelColor } from '../shared/alerts';

const EVERY_KIND = MARKDOWN_ALERT_KINDS.map(
  (kind) => `> [!${kind.toUpperCase()}]\n> Words of a ${kind}.\n`,
).join('\n');

const RICH = `Before.

> [!WARNING] Back up first
> The **schema** changes:
>
> - Stop the workers
> - Take a snapshot

> [!TIP]
> A second alert right after.

> Only a quote.

After.
`;

/** Lists come back spaced out; the comparison is of what the blocks say. */
const compact = (markdown: string) => markdown.replace(/\n>?\s*(?=\n)/gu, '').trim();

async function part(bytes: ArrayBuffer | Uint8Array | Blob, name: string): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  return zip.file(name)!.async('string');
}

function xml(source: string): Document {
  const parsed = new DOMParser().parseFromString(source, 'application/xml');
  expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0);
  return parsed;
}

describe('alerts in HTML', () => {
  it('draws every kind, in both spellings, with its title and icon', () => {
    const quotes = markdownDocToPlainHtml(parseMarkdown(EVERY_KIND));
    for (const kind of MARKDOWN_ALERT_KINDS) {
      expect(quotes).toContain(
        `<div class="squisq-md-alert squisq-md-alert-${kind}" role="note"><p class="squisq-md-alert-title"><svg`,
      );
      expect(quotes).toContain(`</svg>${MARKDOWN_ALERT_LABELS[kind]}</p>`);
    }
    const directive = markdownDocToPlainHtml(parseMarkdown(':::note[Read me]\nWords.\n:::\n'));
    expect(directive).toContain('</svg>Read me</p><p>Words.</p></div>');
  });

  it('takes the colours from the theme, and brings no styles without an alert', () => {
    const theme = resolveTheme('tech-dark');
    const html = markdownDocToPlainHtml(parseMarkdown(EVERY_KIND), { themeId: 'tech-dark' });
    expect(html).toContain(
      `.squisq-md-alert-caution { --squisq-alert-color: ${alertAccents(theme).caution}; }`,
    );
    expect(markdownDocToPlainHtml(parseMarkdown('> A quote.\n'))).not.toContain('squisq-md-alert');
  });

  it('comes back from its own markup and from the markup GitHub writes', () => {
    const html = markdownDocToPlainHtml(parseMarkdown(RICH));
    // Import adds the page's title as frontmatter above it.
    expect(compact(htmlToMarkdown(html)).endsWith(compact(RICH))).toBe(true);
    expect(
      htmlToMarkdown(
        '<div class="markdown-alert markdown-alert-important" dir="auto">' +
          '<p class="markdown-alert-title" dir="auto"><svg class="octicon"><path d="M0 0"/></svg>Important</p>' +
          '<p dir="auto">Read <em>this</em>.</p></div>',
      ).trim(),
    ).toBe('> [!IMPORTANT]\n> Read *this*.');
  });
});

describe('alerts in EPUB', () => {
  it('are well-formed XHTML whose icons the manifest declares', async () => {
    const epub = await markdownDocToEpub(parseMarkdown(`# One\n\n${EVERY_KIND}`));
    const zip = await JSZip.loadAsync(epub);
    const names = Object.keys(zip.files);
    const opf = xml(await zip.file(names.find((name) => name.endsWith('.opf'))!)!.async('string'));
    const items = Array.from(opf.getElementsByTagName('item'));
    let alerts = 0;
    for (const name of names.filter((candidate) => candidate.endsWith('.xhtml'))) {
      const chapter = xml(await zip.file(name)!.async('string'));
      const drawn = chapter.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'svg').length;
      alerts += chapter.querySelectorAll('.squisq-md-alert').length;
      const item = items.find((candidate) => name.endsWith(candidate.getAttribute('href')!));
      expect(item?.getAttribute('properties')?.split(' ').includes('svg') ?? false).toBe(drawn > 0);
    }
    expect(alerts).toBe(MARKDOWN_ALERT_KINDS.length);
    const css = await zip.file(names.find((name) => name.endsWith('.css'))!)!.async('string');
    expect(css).toContain('.squisq-md-alert-note');
  });
});

describe('alerts in Word', () => {
  it('stand in a tinted one-cell table under a title in their own style', async () => {
    const bytes = await markdownDocToDocx(parseMarkdown('> [!NOTE]\n> Words.\n'));
    const document = await part(bytes, 'word/document.xml');
    const color = ALERT_COLORS_LIGHT.note.slice(1).toUpperCase();
    const fill = alertPanelColor(ALERT_COLORS_LIGHT.note).slice(1).toUpperCase();
    expect(document.toUpperCase()).toContain(`W:FILL="${fill}"`);
    expect(document.toUpperCase()).toContain(`W:COLOR="${color}"`);
    expect(document).toContain('<w:pStyle w:val="AlertNote"/>');
    const styles = await part(bytes, 'word/styles.xml');
    expect(styles).toContain('w:styleId="AlertNote"');
    // Only the kinds the document uses.
    expect(styles).not.toContain('AlertTip');
  });

  it('come back with their kind, title and body, and stay apart', async () => {
    for (const source of [RICH, EVERY_KIND]) {
      const back = await docxToMarkdownDoc(await markdownDocToDocx(parseMarkdown(source)));
      expect(compact(stringifyMarkdown(back))).toBe(compact(source));
    }
  });

  it('may hold a table, code or another alert', async () => {
    const source =
      '> [!NOTE]\n> | A | B |\n> | - | - |\n> | 1 | 2 |\n\n> [!TIP] Outer\n> > [!CAUTION] Inner\n> > Words.\n';
    const bytes = await markdownDocToDocx(parseMarkdown(source));
    const cells = Array.from(
      xml(await part(bytes, 'word/document.xml')).getElementsByTagName('w:tc'),
    );
    // Word repairs a file with a cell that does not end in a paragraph.
    for (const cell of cells) expect(cell.lastElementChild?.localName).toBe('p');
    const back = await docxToMarkdownDoc(bytes);
    expect(back.children.map((node) => ('alert' in node ? node.alert : node.type))).toEqual([
      'note',
      'tip',
    ]);
    expect(stringifyMarkdown(back)).toContain('> > [!CAUTION] Inner');
  });
});

describe('alerts in PDF', () => {
  /** Each page's drawing operators, in page order. */
  async function pages(markdown: string): Promise<string[]> {
    const pdf = await PDFDocument.load(await markdownDocToPdf(parseMarkdown(markdown)));
    return pdf.getPages().map((page) => {
      const contents = page.node.Contents();
      const streams =
        contents instanceof PDFArray
          ? contents.asArray().map((ref) => pdf.context.lookup(ref))
          : [contents];
      return streams
        .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
        .map((stream) => new TextDecoder().decode(decodePDFRawStream(stream).decode()))
        .join('\n');
    });
  }
  const fill = (hex: string) =>
    [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);
  const paints = (page: string, hex: string) =>
    [...page.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) rg/gu)].some((match) =>
      fill(hex).every((channel, index) => Math.abs(channel - Number(match[index + 1])) < 0.002),
    );

  it('draws a panel and a bar in the colour of the kind', async () => {
    const [page] = await pages(':::caution\nWords.\n:::\n');
    expect(paints(page!, ALERT_COLORS_LIGHT.caution)).toBe(true);
    expect(paints(page!, alertPanelColor(ALERT_COLORS_LIGHT.caution))).toBe(true);
  });

  it('draws them on every page an alert runs over, and no other', async () => {
    const long = Array.from({ length: 70 }, (_, index) => `> Paragraph ${index}.`).join('\n>\n');
    const all = await pages(`> [!TIP]\n${long}\n\n${'After.\n\n'.repeat(60)}`);
    const painted = all.map((page) => paints(page, alertPanelColor(ALERT_COLORS_LIGHT.tip)));
    expect(painted.indexOf(false)).toBeGreaterThan(1);
    expect(painted.lastIndexOf(true)).toBe(painted.indexOf(false) - 1);
  });

  it('keeps the title with the first line of the alert', async () => {
    // Whatever the text above leaves on the page, no title is left at its foot.
    for (let lines = 24; lines < 32; lines++) {
      const all = await pages(`${'Line.\n\n'.repeat(lines)}> [!NOTE]\n> Words.\n`);
      const title = all.findIndex((page) => paints(page, ALERT_COLORS_LIGHT.note));
      expect(title).toBe(all.length - 1);
    }
  });
});

describe('alerts in PowerPoint', () => {
  const slide = async (markdown: string, themeId?: string) => {
    const doc = markdownToDoc(parseMarkdown(markdown));
    return docToPptx(doc, { includeCoverSlide: false, themeId });
  };

  it('are a group of panel, bar, icon and words on the slide', async () => {
    const bytes = await slide(`## Release\n\n${RICH}`);
    const parsed = xml(await part(bytes, 'ppt/slides/slide1.xml'));
    const groups = Array.from(parsed.getElementsByTagName('p:grpSp'));
    const names = groups.map((group) =>
      Array.from(group.getElementsByTagName('p:cNvPr')).map((node) => node.getAttribute('name')),
    );
    expect(names.map(([name]) => name)).toEqual(['Alert: Warning', 'Alert: Tip']);
    expect(names[0]!.slice(1, 4)).toEqual(['Warning panel', 'Warning bar', 'Warning icon']);
    expect(groups[0]!.textContent).toBe(
      'Back up firstThe schema changes:Stop the workersTake a snapshot',
    );
    const ids = Array.from(parsed.getElementsByTagName('p:cNvPr')).map((node) =>
      node.getAttribute('id'),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps every shape of a crowded slide on the slide', async () => {
    const bytes = await slide(`## All of them\n\n${EVERY_KIND}`);
    const parsed = xml(await part(bytes, 'ppt/slides/slide1.xml'));
    expect(parsed.getElementsByTagName('p:grpSp')).toHaveLength(MARKDOWN_ALERT_KINDS.length);
    for (const transform of Array.from(parsed.getElementsByTagName('a:xfrm'))) {
      const y = Number(transform.getElementsByTagName('a:off')[0]!.getAttribute('y'));
      const height = Number(transform.getElementsByTagName('a:ext')[0]!.getAttribute('cy'));
      expect(y + height).toBeLessThanOrEqual(6858000);
    }
  });

  it('puts a table inside an alert over its panel, outside the group', async () => {
    const bytes = await slide(
      '## Table {[content]}\n\n> [!NOTE]\n> See {[rocket]} below.\n>\n> | A | B |\n> | - | - |\n> | 1 | 2 |\n',
    );
    const parsed = xml(await part(bytes, 'ppt/slides/slide1.xml'));
    const [frame] = Array.from(parsed.getElementsByTagName('p:graphicFrame'));
    expect(frame?.parentElement?.localName).toBe('spTree');
    expect(parsed.getElementsByTagName('p:grpSp')).toHaveLength(1);
  });

  it('come back as alerts between the words around them', async () => {
    const back = await pptxToMarkdownDoc(await slide(`## Release\n\n${RICH}`), {
      inferTheme: false,
      inferLayouts: false,
    });
    // A slide has no quotes, and import reads no bold.
    const expected = RICH.replace('> Only a quote.', 'Only a quote.').replace(/\*\*/gu, '');
    expect(compact(stringifyMarkdown(back))).toBe(compact(`## Release\n\n${expected}`));
  });

  it('have a bold title in their colour in a deck of plain text', async () => {
    const bytes = await markdownDocToPptx(
      parseMarkdown('## Slide\n\n:::tip[Try this]\nWords.\n:::\n'),
    );
    const source = await part(bytes, 'ppt/slides/slide1.xml');
    expect(source).toMatch(/<a:rPr[^>]* b="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>Try this<\/a:t>/u);
    expect(source).toContain('Words.');
  });

  it('writes each of the body templates as native shapes', async () => {
    // Each body, and how many shapes of its own geometry (icon, ticks, crosses) it needs.
    const slides: [template: string, body: string, drawn: number][] = [
      ['callout', '> [!CAUTION] This deletes data\n> There is no way back.', 2],
      ['compare', '**Do**\n\n- Say it\n- Mean it\n\n**Don’t**\n\n- Shout\n- Repeat', 4],
      ['groups', '**A**\n\n- One\n- Two\n\n**B**\n\n- Three\n- Four\n\n**C**\n\n- Five\n- Six', 0],
      ['pairs', '**Why now?**\n\nThe contract ends.\n\n**Who?**\n\nTwo people.', 0],
      ['insight', 'Churn fell by a third.\n\n- Setup takes a day\n- Tickets halved', 0],
      ['keyPoint', 'We ship every week.', 0],
    ];
    for (const [template, body, drawn] of slides) {
      const bytes = await slide(`## Heading {[${template}]}\n\n${body}\n`);
      const source = await part(bytes, 'ppt/slides/slide1.xml');
      const text = xml(source).documentElement.textContent ?? '';
      for (const word of body.match(/\p{L}{4,}/gu) ?? []) {
        if (word !== 'CAUTION') expect(text).toContain(word);
      }
      expect(source.split('<a:custGeom>')).toHaveLength(drawn + 1);
      expect(source).not.toMatch(/NaN|undefined|Infinity/u);
      expect(source).not.toContain('[Image:');
    }
  });
});

describe('alerts and the fidelity report', () => {
  it('reports no loss for an alert, and still names another directive', async () => {
    const losses = async (markdown: string) =>
      (
        await convert({ kind: 'markdown', markdown: parseMarkdown(markdown) }, 'docx')
      ).warnings.filter((warning) => /unsupported Markdown node/iu.test(warning));
    expect(await losses(`${EVERY_KIND}\n:::warning\nWords.\n:::\n`)).toEqual([]);
    expect(await losses(':::spoiler\nWords.\n:::\n')).toEqual([
      expect.stringContaining('containerDirective (1)'),
    ]);
  });
});

describe('alertBlockquote', () => {
  it('writes a title only when it says more than the kind, and never a sentence', () => {
    const words = parseMarkdown('Words.').children;
    const written = (title: string) =>
      stringifyMarkdown({ type: 'document', children: [alertBlockquote('note', title, words)] });
    expect(written(' NOTE ').trim()).toBe('> [!NOTE]\n> Words.');
    expect(written('Read  this').trim()).toBe('> [!NOTE] Read this\n> Words.');
    const sentence = 'A title so long that Markdown would read it as the first line of the text';
    expect(written(sentence)).toContain(`> [!NOTE]\n> **${sentence}**`);
  });
});
