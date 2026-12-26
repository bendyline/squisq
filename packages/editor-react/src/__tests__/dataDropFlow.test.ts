/**
 * Data-sidecar drop flow: dropped csv/tsv/xlsx/parquet files classify as
 * `'data'` (they used to be silently DISCARDED — `partitionFiles` had no
 * bucket for them), land under the doc's `_files/data/` prefix via
 * `processDataFiles`, and the reference snippet the shell inserts round-trips
 * through the tiptap bridge with its `{[dataTable src=…]}` annotation intact.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findNodesByType,
  parseMarkdown,
  type MarkdownDocument,
  type MarkdownImage,
} from '@bendyline/squisq/markdown';
import { dataSidecarPrefix } from '@bendyline/squisq/doc';
import {
  MemoryContentContainer,
  createMediaProviderFromContainer,
} from '@bendyline/squisq/storage';
import {
  classifyFile,
  processDataFiles,
  processMediaFiles,
  processTextFile,
} from '../utils/dropUtils';
import { markdownToTiptap, tiptapToMarkdown } from '../tiptapBridge';
import { fakeMediaProvider } from './fakeMediaRecorder';

const CSV = 'Region,Revenue\nNorth,1200\n';

function file(name: string, type = '', content = CSV): File {
  const created = new File([content], name, type ? { type } : undefined);
  // jsdom's File lacks arrayBuffer(); the browser path is exercised in e2e.
  if (typeof created.arrayBuffer !== 'function') {
    Object.defineProperty(created, 'arrayBuffer', {
      value: async () => new TextEncoder().encode(content).buffer,
    });
  }
  return created;
}

const PICTURE = 'data:image/png;base64,iVBORw0KGgo=';
const convertDocx = vi.fn();
vi.mock('@bendyline/squisq-formats/docx', () => ({
  docxToMarkdownDoc: (...args: unknown[]) => convertDocx(...args),
}));

/** What the importer answers: pictures only for a caller that asks for them. */
function wordFileWithPictures(...urls: string[]): void {
  convertDocx.mockImplementation(
    async (
      _data: ArrayBuffer,
      options?: { extractImages?: boolean },
    ): Promise<MarkdownDocument> => ({
      type: 'document',
      frontmatter: { 'squisq-header': `![Logo](${urls[0]})` },
      children: urls.map((url) => ({
        type: 'paragraph',
        children: [
          options?.extractImages
            ? { type: 'image', url, alt: 'A chart' }
            : { type: 'text', value: '[Image: A chart]' },
        ],
      })),
    }),
  );
}

const storingProvider = (store: Map<string, ArrayBuffer>) =>
  fakeMediaProvider({
    async addMedia(name, data) {
      store.set(name, data instanceof ArrayBuffer ? data : new Uint8Array(0).buffer);
      return name;
    },
    async listMedia() {
      return [...store.keys()].map((name) => ({ name, mimeType: 'text/csv', size: 1 }));
    },
  });

describe('classifyFile data category', () => {
  it('classifies by extension', () => {
    expect(classifyFile({ name: 'q3.csv', type: '' })).toBe('data');
    expect(classifyFile({ name: 'q3.TSV', type: '' })).toBe('data');
    expect(classifyFile({ name: 'book.xlsx', type: '' })).toBe('data');
    expect(classifyFile({ name: 'm.parquet', type: '' })).toBe('data');
  });

  it('takes only files a data reader opens, whatever their type says', () => {
    expect(classifyFile({ name: 'noext', type: 'text/csv' })).toBe('unknown');
    expect(classifyFile({ name: 'budget.xls', type: 'application/vnd.ms-excel' })).toBe('unknown');
    expect(classifyFile({ name: 'budget.csv', type: 'application/vnd.ms-excel' })).toBe('data');
  });

  it('keeps media and text classifications unchanged', () => {
    expect(classifyFile({ name: 'a.png', type: '' })).toBe('media');
    expect(classifyFile({ name: 'a.md', type: '' })).toBe('text');
    expect(classifyFile({ name: 'a.bin', type: '' })).toBe('unknown');
  });
});

describe('processDataFiles', () => {
  it('stores files under the sidecar prefix', async () => {
    const store = new Map<string, ArrayBuffer>();
    const provider = storingProvider(store);

    const paths = await processDataFiles(
      [file('q3.csv', 'text/csv')],
      provider,
      dataSidecarPrefix('report'),
    );

    expect(paths).toEqual(['report_files/data/q3.csv']);
    expect(store.has('report_files/data/q3.csv')).toBe(true);
  });

  it('suffixes on collision instead of overwriting an existing sidecar', async () => {
    const store = new Map<string, ArrayBuffer>();
    store.set('report_files/data/q3.csv', new Uint8Array([1]).buffer);
    const provider = storingProvider(store);

    const paths = await processDataFiles(
      [file('q3.csv', 'text/csv')],
      provider,
      'report_files/data/',
    );

    expect(paths).toEqual(['report_files/data/q3-1.csv']);
  });
});

describe('storing under an unused name', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function storage(files: Record<string, string>) {
    const container = new MemoryContentContainer();
    for (const [path, text] of Object.entries(files)) {
      await container.writeFile(path, new TextEncoder().encode(text), 'application/octet-stream');
    }
    const read = async (path: string) => {
      const data = await container.readFile(path);
      return data ? new TextDecoder().decode(data) : null;
    };
    return { provider: createMediaProviderFromContainer(container), read };
  }

  it.each([
    ['photo.png', 'photo.png', 'photo-1.png'],
    ['photo.png', 'PHOTO.png', 'PHOTO-1.png'],
    ['attachments/photo.png', 'photo.png', 'photo-1.png'],
  ])('keeps the stored %s when %s arrives', async (stored, dropped, expected) => {
    const { provider, read } = await storage({ [stored]: 'first' });
    const paths = await processMediaFiles([file(dropped, 'image/png', 'second')], provider);
    expect(paths).toEqual([expected]);
    expect(await read(stored)).toBe('first');
    expect(await read(expected)).toBe('second');
  });

  it('gives same-named files their own names, also across overlapping drops', async () => {
    const { provider, read } = await storage({});
    const drops = await Promise.all([
      processMediaFiles([file('a.png', '', 'one'), file('a.png', '', 'two')], provider),
      processMediaFiles([file('a.png', '', 'three')], provider),
    ]);
    const paths = drops.flat() as string[];
    expect(new Set(paths)).toEqual(new Set(['a.png', 'a-1.png', 'a-2.png']));
    expect(await Promise.all(paths.map(read))).toEqual(['one', 'two', 'three']);
  });

  it('never replaces the document with an attached Markdown file', async () => {
    const { provider, read } = await storage({ 'index.md': '# Mine' });
    const paths = await processMediaFiles([file('index.md', '', '# Other')], provider);
    expect(paths).toEqual(['index-1.md']);
    expect(await read('index.md')).toBe('# Mine');
  });

  it.each([
    ['data', 'report_files/data/q3.csv', processDataFiles],
    ['media', 'q3.csv', processMediaFiles],
  ] as const)('reports a %s file as failed when names cannot be listed', async (_, path, store) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { provider, read } = await storage({ [path]: 'first' });
    provider.listMedia = async () => {
      throw new Error('offline');
    };
    expect(await store([file('q3.csv')], provider, 'report_files/data/')).toEqual([null]);
    expect(await read(path)).toBe('first');
    expect(warn).toHaveBeenCalled();
  });

  it('stores the pictures of a Word file and points the text at them', async () => {
    const other = 'data:image/jpeg;base64,/9j/';
    wordFileWithPictures(PICTURE, other, PICTURE);
    const { provider, read } = await storage({ 'Q3-report-image1.png': 'first' });
    const markdown = await processTextFile(file('Q3 report.docx'), provider);

    expect(markdown).toContain('![A chart](Q3-report-image1-1.png)');
    expect(markdown).toContain('![A chart](Q3-report-image2.jpg)');
    expect(markdown).toContain('![Logo](Q3-report-image1-1.png)');
    expect(markdown).not.toContain('data:');
    expect(await read('Q3-report-image1.png')).toBe('first');
    expect(await read('Q3-report-image2.jpg')).not.toBeNull();
    expect(await provider.listMedia()).toHaveLength(3);
  });

  it('keeps a picture of a Word file in the text when it cannot be stored', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    wordFileWithPictures(PICTURE);
    const { provider } = await storage({});
    provider.addMedia = async () => {
      throw new Error('storage is full');
    };
    for (const target of [provider, undefined]) {
      const doc = parseMarkdown(await processTextFile(file('a.docx'), target));
      expect(findNodesByType<MarkdownImage>(doc, 'image').map((image) => image.url)).toEqual([
        PICTURE,
      ]);
    }
  });
});

describe('data reference snippet round-trip', () => {
  it('survives the tiptap bridge with annotation and link intact', () => {
    // The exact snippet EditorShell.insertDataRef emits in raw/preview mode.
    const snippet =
      '## q3 {[dataTable src=report_files/data/q3.csv]}\n\n[q3.csv](report_files/data/q3.csv)';

    const roundTripped = tiptapToMarkdown(markdownToTiptap(snippet));

    expect(roundTripped).toContain('{[dataTable src=report_files/data/q3.csv]}');
    expect(roundTripped).toContain('[q3.csv](report_files/data/q3.csv)');
  });
});
