// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';

import { parseMarkdown } from '@bendyline/squisq/markdown';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { imageMarkdown } from '../documentImport';
import { buildQuickDownload } from '../quickDownload';
import type { DownloadFormat } from '../quickDownload';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const SOURCE = `# Harbor

![Pier](images/pier.png)

## Fees {[dataTable src=index_files/data/fees.csv]}

{[audio src=audio/lost.mp3 anchor=document]}
`;

const mediaProvider: MediaProvider = {
  resolveUrl: async (name) => (name === 'images/pier.png' ? `data:image/png;base64,${PNG}` : name),
  listMedia: async () => [{ name: 'images/pier.png', mimeType: 'image/png', size: 70 }],
  addMedia: async (name) => name,
  removeMedia: async () => undefined,
  dispose: () => undefined,
};

describe('buildQuickDownload', () => {
  const encode = (text: string) => new TextEncoder().encode(text);
  let workspace: MemoryContentContainer;
  let warnings: string[];

  beforeEach(async () => {
    warnings = [];
    workspace = new MemoryContentContainer();
    await workspace.writeDocument('# Stored copy');
    await workspace.writeFile('index_files/data/fees.csv', encode('Berth,Fee\nZebra pier,40\n'));
  });

  const build = async (format: DownloadFormat) =>
    (
      await buildQuickDownload(format, SOURCE, {
        mediaProvider,
        workspaceContainer: workspace,
        onWarning: (message) => warnings.push(message),
      })
    ).arrayBuffer();

  it.each(['docx', 'pptx'] as const)(
    'writes the data rows and pictures into %s',
    async (format) => {
      const zip = await JSZip.loadAsync(await build(format));
      const names = Object.keys(zip.files);
      const xml = await Promise.all(
        names
          .filter((name) => name.endsWith('.xml'))
          .map((name) => zip.file(name)!.async('string')),
      );
      expect(xml.join('')).toContain('Zebra pier');
      expect(names.some((name) => /\/media\/.*\.png$/.test(name))).toBe(true);
    },
  );

  it('draws the pictures of a PDF', async () => {
    const pdf = await PDFDocument.load(await build('pdf'));
    const pictures = pdf.context
      .enumerateIndirectObjects()
      .filter(
        ([, object]) =>
          object instanceof PDFRawStream &&
          object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
      );
    expect(pictures.length).toBeGreaterThan(0);
  });

  it('writes the data rows into HTML and names the sound it could not find', async () => {
    const html = new TextDecoder().decode(await build('html'));
    // Not toContain: a failure would print the whole player script.
    expect(html.includes('Zebra pier')).toBe(true);
    expect(warnings).toEqual(['Not found, so missing from the export: audio/lost.mp3.']);
  });

  it('puts everything in the workspace into a Content Zip, with the live text', async () => {
    await workspace.writeFile('guide/more.md', encode('# More'));
    await workspace.writeFile('.versions/index.20260101T000000Z.md', encode('# Older'));
    const zip = await JSZip.loadAsync(await build('zip'));
    const text = (name: string) => zip.file(name)?.async('string');
    expect(await text('index.md')).toBe(SOURCE);
    expect(await text('guide/more.md')).toBe('# More');
    expect(await text('.versions/index.20260101T000000Z.md')).toBe('# Older');
    expect(await text('index_files/data/fees.csv')).toContain('Zebra pier');
    expect(zip.file('images/pier.png')).not.toBeNull();
  });
});

describe('imageMarkdown', () => {
  it('keeps a file name with spaces and brackets one picture', () => {
    const name = 'my [old] pier (1).png';
    const [paragraph] = parseMarkdown(imageMarkdown(name, name)).children;
    expect(paragraph).toMatchObject({ children: [{ type: 'image', url: name, alt: name }] });
  });
});
