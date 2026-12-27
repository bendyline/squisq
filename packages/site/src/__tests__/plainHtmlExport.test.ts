// @vitest-environment node
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';

import { parseMarkdown } from '@bendyline/squisq/markdown';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { plainHtmlIcons } from '@bendyline/squisq-formats/html-icons';
import { prepareMarkdownDocForPlainHtml } from '@bendyline/squisq-formats/html-prepare';
import type { PreparedPlainHtmlDocument } from '@bendyline/squisq-formats/html-prepare';
import {
  buildLinkedHtmlZip,
  buildPlainHtmlPage,
  buildPlainHtmlZip,
  collectMediaRefs,
} from '../plainHtmlExport';

const FILES: Record<string, [mimeType: string, text: string]> = {
  'images/my pier.png': ['image/png', 'pier'],
  'clips/tour.mp4': ['video/mp4', 'tour'],
  'clips/tour.jpg': ['image/jpeg', 'poster'],
  'audio/take.mp3': ['audio/mpeg', 'take'],
};

/** Serves FILES; a name it does not have comes back as itself, like the real one. */
const mediaProvider: MediaProvider = {
  resolveUrl: async (name) =>
    FILES[name] ? `data:${FILES[name][0]};base64,${btoa(FILES[name][1])}` : name,
  listMedia: async () =>
    Object.entries(FILES).map(([name, [mimeType, text]]) => ({
      name,
      mimeType,
      size: text.length,
    })),
  addMedia: async (name) => name,
  removeMedia: async () => undefined,
  dispose: () => undefined,
};

const SOURCE = `# Harbor

![Pier](./images/my%20pier.png)

<video src="clips/tour.mp4" poster="clips/tour.jpg" controls></video>

{[audio src=audio/take.mp3]}

![Gone](images/gone.png)
`;

async function preparedSource(): Promise<PreparedPlainHtmlDocument> {
  return prepareMarkdownDocForPlainHtml(parseMarkdown(SOURCE), {
    renderDiagram: async () => null,
  });
}

describe('plain HTML downloads', () => {
  it('puts pictures, clips and posters inside a single page and names what is missing', async () => {
    const warnings: string[] = [];
    const html = await buildPlainHtmlPage(await preparedSource(), {
      title: 'Harbor',
      mediaProvider,
      onWarning: (message) => warnings.push(message),
    });

    for (const [mimeType, text] of Object.values(FILES)) {
      expect(html).toContain(`data:${mimeType};base64,${btoa(text)}`);
    }
    expect(warnings).toEqual(['Not found, so missing from the export: images/gone.png.']);
  });

  it('puts the same files beside a zipped page, where its references point', async () => {
    const warnings: string[] = [];
    const blob = await buildPlainHtmlZip(await preparedSource(), {
      title: 'Harbor',
      mediaProvider,
      onWarning: (message) => warnings.push(message),
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());

    for (const [name, [, text]] of Object.entries(FILES)) {
      expect(await zip.file(name)?.async('string'), name).toBe(text);
    }
    const html = (await zip.file('index.html')?.async('string')) ?? '';
    expect(html).toContain('src="images/my%20pier.png"');
    expect(html).toContain('src="clips/tour.mp4"');
    expect(html).toContain('src="audio/take.mp3"');
    expect(warnings).toEqual(['Not found, so missing from the export: images/gone.png.']);
  });

  it('finds the file of a picture written as a reference', () => {
    const doc = parseMarkdown(
      '![Deck][deck] and [a page][page]\n\n[deck]: deck.png\n[page]: b.md\n',
    );
    expect([...collectMediaRefs(doc)]).toEqual(['deck.png']);
  });

  it('prepares every linked page: data rows in, diagrams and icons drawn', async () => {
    const container = new MemoryContentContainer();
    const encode = (text: string) => new TextEncoder().encode(text);
    await container.writeDocument('# Stored copy');
    await container.writeFile('guide/fees.csv', encode('Berth,Fee\nZebra pier,40\n'));
    await container.writeFile(
      'guide/more.md',
      encode(
        '# More\n\nA {[fa-solid:star]} pier.\n\n## Fees {[dataTable src=fees.csv]}\n\n```mermaid\ngraph TD; A-->B\n```\n\n' +
          '![Gone](gone.png)\n',
      ),
    );
    const warnings: string[] = [];
    const onWarning = (message: string) => void warnings.push(message);

    const blob = await buildLinkedHtmlZip(
      container,
      '# Live copy\n\n[More](guide/more.md)\n\n```mermaid\ngraph TD; C-->D\n```\n',
      (doc, folder) =>
        prepareMarkdownDocForPlainHtml(doc, {
          renderDiagram: async () => ({ data: encode('drawn'), width: 10, height: 10 }),
          outlineIcons: plainHtmlIcons,
          container: folder,
          onWarning,
        }),
      { title: 'Harbor', onWarning },
    );
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());

    const entry = (await zip.file('index.html')?.async('string')) ?? '';
    expect(entry).toContain('Live copy');
    expect(entry).toContain('href="guide/more.html"');
    const linked = (await zip.file('guide/more.html')?.async('string')) ?? '';
    expect(linked).toContain('Zebra pier');
    expect(linked).toContain('<svg class="squisq-icon"');
    const pictures = [
      [entry, ''],
      [linked, 'guide/'],
    ].map(
      ([html, folder]) => folder + (/<img[^>]*src="([^"]*page-\d[^"]*)"/.exec(html)?.[1] ?? ''),
    );
    expect(new Set(pictures).size).toBe(2);
    for (const picture of pictures) {
      expect(await zip.file(picture)?.async('string'), picture).toBe('drawn');
    }
    expect(warnings).toEqual(['Not found, so missing from the export: guide/gone.png.']);
  });
});
