/**
 * Tests for the programmatic convert() entry point: normalization across the
 * three source shapes, byte sniffing, transform threading, round-trips, and
 * suggested-filename correctness.
 */

import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { isResourceUrlAllowed, parseMarkdown } from '@bendyline/squisq/markdown';
import {
  docToMarkdown,
  flattenRenderableBlocks,
  markdownToDoc,
  readableDoc,
} from '@bendyline/squisq/doc';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { createTransformStyleRegistry, resolveTransformStyle } from '@bendyline/squisq/transform';
import { convert, defaultRegistry, prepareConversion } from '../registry/index';
import type { BuiltinFormatOptions, NormalizedInput } from '../registry/index';
import { zipToContainer } from '../container/index';
import { markdownDocToPptx } from '../pptx/export';
import { buildThemedPptx } from './pptxInferFixtures';
import { zipText } from './zipFixtures';

const SAMPLE_MD = `# Round Trip

This is a paragraph that should survive a docx round trip.
`;

/** A registry with a format 'capture' that records the NormalizedInput it receives. */
function captureRegistry() {
  const seen: { input?: NormalizedInput } = {};
  const registry = defaultRegistry();
  registry.register({
    id: 'capture',
    label: 'Capture',
    mimeType: 'application/x-capture',
    extensions: ['.cap'],
    async exportDoc(input) {
      seen.input = input;
      return {
        bytes: new Uint8Array(),
        mimeType: 'application/x-capture',
        suggestedFilename: '',
        warnings: [],
      };
    },
  });
  return { registry, seen };
}

describe('convert error paths', () => {
  it('rejects raw input above the caller limit before format detection', async () => {
    await expect(
      convert({ kind: 'bytes', data: new Uint8Array([1, 2, 3, 4]), filename: 'large.md' }, 'md', {
        limits: { maxInputBytes: 3 },
      }),
    ).rejects.toThrow('3-byte safety limit');
  });

  it('throws unknown-format for an unregistered target', async () => {
    await expect(convert({ kind: 'markdown', markdown: '# hi' }, 'nope')).rejects.toMatchObject({
      name: 'ConversionError',
      code: 'unknown-format',
    });
  });

  it('throws unsupported-output when exporting to an import-only format', async () => {
    // Register a definition with only importDoc, then export to it.
    const registry = defaultRegistry();
    registry.register({
      id: 'importonly',
      label: 'Import Only',
      mimeType: 'application/x-import',
      extensions: ['.imp'],
      async importDoc() {
        return parseMarkdown('# x');
      },
    });
    await expect(
      convert({ kind: 'markdown', markdown: '# hi' }, 'importonly', { registry }),
    ).rejects.toMatchObject({ name: 'ConversionError', code: 'unsupported-output' });
  });

  it('normalizes importer failures to ConversionError', async () => {
    const promise = convert({ kind: 'bytes', data: new TextEncoder().encode('not a zip') }, 'md', {
      from: 'docx',
    });
    await expect(promise).rejects.toMatchObject({
      name: 'ConversionError',
      code: 'invalid-input',
      format: 'docx',
    });
  });

  it('threads cancellation to exporters and preserves the abort reason', async () => {
    const controller = new AbortController();
    const reason = new Error('caller cancelled conversion');
    reason.name = 'AbortError';
    const registry = defaultRegistry();
    registry.register({
      id: 'abortable',
      label: 'Abortable',
      mimeType: 'application/x-abortable',
      extensions: ['.abortable'],
      async exportDoc(_input, options) {
        expect(options.signal).toBe(controller.signal);
        controller.abort(reason);
        throw new Error('must not replace the abort reason');
      },
    });

    await expect(
      convert({ kind: 'markdown', markdown: '# Cancel me' }, 'abortable', {
        registry,
        signal: controller.signal,
      }),
    ).rejects.toBe(reason);
  });
});

describe('format option threading', () => {
  it('threads CSV tableIndex and delimiter through the conversion facade', async () => {
    const markdown =
      '| A | B |\n|---|---|\n| first | row |\n\n| C | D |\n|---|---|\n| second | row |\n';
    const result = await convert({ kind: 'markdown', markdown }, 'csv', {
      formatOptions: { csv: { tableIndex: 1, delimiter: ';' } },
    });
    expect(new TextDecoder().decode(result.bytes)).toBe('C;D\r\nsecond;row');
    expect(result.warnings).toEqual([]);
  });

  it('honors Markdown parse options for direct Markdown sources', async () => {
    const { registry, seen } = captureRegistry();

    await convert(
      { kind: 'markdown', markdown: '---\ntitle: Hidden metadata\n---\n\n# Body' },
      'capture',
      {
        registry,
        formatOptions: { md: { parse: { frontmatter: false } } },
      },
    );

    expect(seen.input?.markdownDoc).toBeDefined();
    expect(seen.input?.markdownDoc?.frontmatter).toBeUndefined();
  });

  it('threads archive safety limits into OOXML importers', async () => {
    const docx = await convert({ kind: 'markdown', markdown: '# Limited' }, 'docx');
    await expect(
      convert({ kind: 'bytes', data: docx.bytes }, 'md', {
        from: 'docx',
        formatOptions: { docx: { maxEntries: 1 } },
      }),
    ).rejects.toMatchObject({ code: 'invalid-input', format: 'docx' });
  });

  it('can emit DBK with STORE so strict import compression limits accept its own output', async () => {
    const result = await convert(
      { kind: 'markdown', markdown: `# Self-compatible DBK\n\n${'x'.repeat(16 * 1024)}` },
      'dbk',
      { formatOptions: { dbk: { compression: 'STORE' } } },
    );
    const restored = await zipToContainer(result.bytes, { maxCompressionRatio: 1.01 });
    expect(await restored.readDocument()).toContain('Self-compatible DBK');
  });
});

describe('md → docx → md round trip', () => {
  it('preserves paragraph text through a docx round trip', async () => {
    const toDocx = await convert(
      { kind: 'markdown', markdown: SAMPLE_MD, baseName: 'doc' },
      'docx',
    );
    expect(toDocx.mimeType).toContain('wordprocessingml');
    expect(toDocx.bytes.byteLength).toBeGreaterThan(0);

    // Feed the docx bytes back in with an explicit `from`.
    const backToMd = await convert(
      { kind: 'bytes', data: toDocx.bytes, filename: 'doc.docx' },
      'md',
      { from: 'docx' },
    );
    const text = new TextDecoder().decode(backToMd.bytes);
    expect(text).toContain('survive a docx round trip');
    expect(backToMd.suggestedFilename).toBe('doc.md');
  });
});

describe('byte sniffing', () => {
  it('honors the limits of the conversion when it writes a DBK', async () => {
    const markdown = `${'>'.repeat(140)} x`;
    const { bytes } = await convert({ kind: 'markdown', markdown }, 'dbk', { limits: false });
    const zip = await JSZip.loadAsync(bytes);
    expect(await zip.file('index.md')!.async('string')).toMatch(/^(?:> ?){140}x/);
  });

  it('sniffs a PDF by its %PDF magic', async () => {
    // Stub the pdf importer so the test exercises the sniff, not pdfjs (which
    // can't run under jsdom). Any %PDF-prefixed bytes must route to 'pdf'.
    const registry = defaultRegistry();
    registry.register({
      ...registry.get('pdf')!,
      importContainer: undefined, // force the importDoc path (skip pdfjs)
      async importDoc() {
        return parseMarkdown('# sniffed as pdf');
      },
    });
    const pdfBytes = new TextEncoder().encode('%PDF-1.4\n%mock pdf body\n');
    const back = await convert({ kind: 'bytes', data: pdfBytes }, 'md', { registry });
    expect(new TextDecoder().decode(back.bytes)).toContain('sniffed as pdf');
  });

  it('sniffs a squisq container (plain zip, no [Content_Types].xml) as dbk', async () => {
    // A dbk is a ZIP with a markdown doc and no OOXML content-types part.
    const dbk = await convert({ kind: 'markdown', markdown: '# In a container\n\nBody.' }, 'dbk');
    expect(dbk.mimeType).toBe('application/zip');

    const back = await convert({ kind: 'bytes', data: dbk.bytes }, 'md');
    const text = new TextDecoder().decode(back.bytes);
    expect(text).toContain('In a container');
  });

  it('DBK export snapshots the supplied source instead of stale container markdown', async () => {
    const container = new MemoryContentContainer();
    await container.writeDocument('# Old');
    await container.writeFile('asset.bin', new Uint8Array([1, 2, 3]));

    const result = await convert({ kind: 'markdown', markdown: '# New', container }, 'dbk');
    const restored = await zipToContainer(result.bytes);
    expect(await restored.readDocument()).toContain('# New');
    expect(new Uint8Array((await restored.readFile('asset.bin'))!)).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    // Snapshotting must not mutate the caller's container.
    expect(await container.readDocument()).toBe('# Old');
  });

  it('disambiguates a docx zip via its content-types part', async () => {
    const docx = await convert({ kind: 'markdown', markdown: '# Word doc' }, 'docx');
    // No filename, no `from` — must read [Content_Types].xml to pick docx.
    const back = await convert({ kind: 'bytes', data: docx.bytes }, 'md');
    const text = new TextDecoder().decode(back.bytes);
    expect(text).toContain('Word doc');
  });
});

describe('sniffing an Office file that holds another', () => {
  const WORD_FILE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const DECK_FILE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

  it.each([
    ['pptx', WORD_FILE],
    ['xlsx', WORD_FILE],
    ['xlsx', DECK_FILE],
  ])('reads a %s with an embedded %s by its own parts', async (to, embedded) => {
    const markdown = '# Sheet\n\n| Item |\n| --- |\n| Kept |\n';
    const zip = await JSZip.loadAsync((await convert({ kind: 'markdown', markdown }, to)).bytes);
    const types = await zip.file('[Content_Types].xml')!.async('string');
    zip.file(
      '[Content_Types].xml',
      types.replace(/<Default /, `<Default Extension="bin" ContentType="${embedded}"/><Default `),
    );
    const data = await zip.generateAsync({ type: 'uint8array' });
    const { bytes } = await convert({ kind: 'bytes', data }, 'md');
    expect(new TextDecoder().decode(bytes)).toContain('Kept');
  });
});

describe('transform threading', () => {
  it('normalizes and transforms once before exporting multiple targets', async () => {
    let importCount = 0;
    let transformLookupCount = 0;
    const exportCounts = { first: 0, second: 0 };
    const markers: string[] = [];
    const exportSignals: Array<AbortSignal | undefined> = [];
    const formats = defaultRegistry();
    formats.register({
      id: 'counted-input',
      label: 'Counted input',
      mimeType: 'application/x-counted-input',
      extensions: ['.counted'],
      async importDoc() {
        importCount += 1;
        return parseMarkdown(SAMPLE_MD);
      },
    });
    for (const [id, key] of [
      ['prepared-first', 'first'],
      ['prepared-second', 'second'],
    ] as const) {
      formats.register({
        id,
        label: id,
        mimeType: `application/x-${id}`,
        extensions: [`.${key}`],
        async exportDoc(input, options) {
          exportCounts[key] += 1;
          exportSignals.push(options.signal);
          const targetOptions = options.formatOptions?.[id] as { marker?: string } | undefined;
          markers.push(targetOptions?.marker ?? 'missing');
          expect(input.doc.blocks.length).toBeGreaterThan(0);
          return {
            bytes: new TextEncoder().encode(key),
            mimeType: `application/x-${id}`,
            suggestedFilename: '',
            warnings: [`${key} warning`],
          };
        },
      });
    }

    const style = { ...resolveTransformStyle('magazine'), id: 'counted-transform' };
    const backingTransforms = createTransformStyleRegistry([style]);
    const transformRegistry = {
      register: (candidate: typeof style) => backingTransforms.register(candidate),
      unregister: (id: string) => backingTransforms.unregister(id),
      get: (id: string) => {
        transformLookupCount += 1;
        return backingTransforms.get(id);
      },
      list: () => backingTransforms.list(),
    };
    const overall = new AbortController();
    const prepared = await prepareConversion(
      {
        kind: 'bytes',
        data: new TextEncoder().encode('count me once'),
        filename: 'source.counted',
      },
      {
        registry: formats,
        from: 'counted-input',
        transformStyle: 'counted-transform',
        transformRegistry,
        signal: overall.signal,
      },
    );
    const first = await prepared.convert('prepared-first', {
      formatOptions: { 'prepared-first': { marker: 'one' } },
    });
    const target = new AbortController();
    const second = await prepared.convert('prepared-second', {
      signal: target.signal,
      formatOptions: { 'prepared-second': { marker: 'two' } },
    });

    expect(importCount).toBe(1);
    expect(transformLookupCount).toBe(1);
    expect(exportCounts).toEqual({ first: 1, second: 1 });
    expect(markers).toEqual(['one', 'two']);
    expect(exportSignals[0]).toBe(overall.signal);
    expect(exportSignals[1]?.aborted).toBe(false);
    expect(first.suggestedFilename).toBe('source.first');
    expect(second.suggestedFilename).toBe('source.second');
    expect(first.warnings).toContain('first warning');
    expect(second.warnings).toContain('second warning');

    await expect(prepared.convert('missing-target')).rejects.toMatchObject({
      name: 'ConversionError',
      code: 'unknown-format',
      format: 'missing-target',
    });
    const targetReason = new Error('cancel target export');
    target.abort(targetReason);
    expect(exportSignals[1]?.reason).toBe(targetReason);
    await expect(prepared.convert('prepared-first', { signal: target.signal })).rejects.toBe(
      targetReason,
    );
    const overallReason = new Error('cancel prepared conversion');
    overall.abort(overallReason);
    await expect(
      prepared.convert('prepared-first', { signal: new AbortController().signal }),
    ).rejects.toBe(overallReason);
    expect(exportCounts.first).toBe(1);
  });

  it('applies a transform style before handing off to the exporter', async () => {
    const { registry, seen } = captureRegistry();

    const markdown = '# Harbor\n\nFreight grew by 45% last year across every quay in the region.\n';
    await convert({ kind: 'markdown', markdown }, 'capture', {
      registry,
      transformStyle: 'magazine',
    });

    const { doc, markdownDoc } = seen.input!;
    // The statistic is a slide of its own, and the text says what the slides say.
    expect(doc.blocks).toContainEqual(expect.objectContaining({ stat: '45%' }));
    expect(markdownDoc).toEqual(docToMarkdown(readableDoc(doc)));
  });

  it('resolves transform ids only from the explicitly supplied registry', async () => {
    const { registry, seen } = captureRegistry();
    const custom = {
      ...resolveTransformStyle('minimal'),
      id: 'tenant-transform',
      suggestedThemeId: 'cinematic',
    };
    const transformRegistry = createTransformStyleRegistry([custom]);

    await convert({ kind: 'markdown', markdown: SAMPLE_MD }, 'capture', {
      registry,
      transformStyle: 'tenant-transform',
      transformRegistry,
    });

    expect(seen.input?.doc.themeId).toBe('cinematic');
  });
});

describe('doc-kind source', () => {
  it('exports a Doc source', async () => {
    const doc = markdownToDoc(parseMarkdown('# From a Doc\n\nContent.'));
    const result = await convert({ kind: 'doc', doc, baseName: 'fromdoc' }, 'md');
    const text = new TextDecoder().decode(result.bytes);
    expect(text).toContain('From a Doc');
    expect(result.suggestedFilename).toBe('fromdoc.md');
  });
});

describe('the title of an exported book or page', () => {
  const text = async (
    to: string,
    title?: string,
    formatOptions?: Partial<BuiltinFormatOptions>,
    markdown = '---\ntitle: My Book\n---\n\n# One\n',
  ) => {
    const { bytes } = await convert({ kind: 'markdown', markdown, baseName: 'draft-3' }, to, {
      ...(title ? { title } : {}),
      formatOptions,
      resolvePlayerScript: async () => '/* player */',
    });
    if (to === 'epub') return /<dc:title>(.*)<\/dc:title>/.exec(await zipText(bytes, /\.opf$/))![1];
    const page = to === 'html' ? new TextDecoder().decode(bytes) : await zipText(bytes, /\.html$/);
    return /<title>(.*)<\/title>/.exec(page)![1];
  };

  it.each(['epub', 'html', 'htmlzip'] as const)(
    '%s: the caller’s, else the document’s, else the file name',
    async (to) => {
      expect(await text(to, 'Asked for')).toBe('Asked for');
      expect(await text(to, undefined, { [to]: { title: 'By format' } })).toBe('By format');
      expect(await text(to)).toBe('My Book');
      expect(await text(to, undefined, undefined, '# One\n')).toBe('draft-3');
    },
  );
});

describe('onWarning of a format', () => {
  it.each([
    ['pdf', 'snow \u2603'],
    ['xlsx', '# S {[dataTable sheet=S anchor=!!]}\n\n| A |\n| - |\n| 1 |\n'],
  ] as const)('%s calls it for each warning it returns', async (to, markdown) => {
    const seen: string[] = [];
    const onWarning = (message: string) => seen.push(message);
    const { warnings } = await convert({ kind: 'markdown', markdown }, to, {
      formatOptions: { [to]: { unicodeFonts: false, onWarning } },
    });
    expect(seen).toHaveLength(1);
    expect(warnings).toContain(seen[0]);
  });
});

describe('suggestedFilename', () => {
  it('uses the primary extension per format', async () => {
    const docx = await convert({ kind: 'markdown', markdown: '# t', baseName: 'report' }, 'docx');
    expect(docx.suggestedFilename).toBe('report.docx');
  });

  it('htmlzip suggests <base>.html.zip', async () => {
    const zip = await convert(
      { kind: 'markdown', markdown: '# t', baseName: 'slides' },
      'htmlzip',
      {
        resolvePlayerScript: async () => '/* stub */',
      },
    );
    expect(zip.suggestedFilename).toBe('slides.html.zip');
    expect(zip.mimeType).toBe('application/zip');
  });

  it('defaults baseName to "document" when none is given', async () => {
    const out = await convert({ kind: 'markdown', markdown: '# t' }, 'md');
    expect(out.suggestedFilename).toBe('document.md');
  });

  it('uses only the basename for Windows-style input paths', async () => {
    const out = await convert(
      {
        kind: 'bytes',
        data: new TextEncoder().encode('# Windows'),
        filename: 'C:\\docs\\report.md',
      },
      'md',
    );
    expect(out.suggestedFilename).toBe('report.md');
  });
});

describe('pptx import inference threading (default ON)', () => {
  it('carries an inferred theme through convert() by default', async () => {
    const deck = await markdownDocToPptx(parseMarkdown('# Hi\n\nBody.\n'), {});
    const result = await convert({ kind: 'bytes', data: deck, filename: 'deck.pptx' }, 'md');
    const md = new TextDecoder().decode(result.bytes);
    expect(md).toContain('squisq-theme: custom-office-theme');
    expect(md).toContain('squisq-custom-themes');
  });

  it('omits inference with formatOptions.pptx.inferTheme=false', async () => {
    const deck = await markdownDocToPptx(parseMarkdown('# Hi\n\nBody.\n'), {});
    const result = await convert({ kind: 'bytes', data: deck, filename: 'deck.pptx' }, 'md', {
      formatOptions: { pptx: { inferTheme: false, inferLayouts: false } },
    });
    const md = new TextDecoder().decode(result.bytes);
    expect(md).not.toContain('squisq-theme');
    expect(md).not.toContain('squisq-custom-themes');
  });

  it('end-to-end: inferred theme colors reach a downstream docx export', async () => {
    // Distinctive fixture theme (bg #fdfdf8, text #1a1a2e) → pptx → docx.
    const result = await convert(
      { kind: 'bytes', data: await buildThemedPptx(), filename: 'deck.pptx' },
      'docx',
    );
    const text = await zipText(result.bytes, /\.(xml|rels)$/i);
    expect(text.toLowerCase()).toContain('1a1a2e');
  });
});

// ── pptx export renders templates (not semantic heading segmentation) ──

describe('pptx export through convert()', () => {
  const DEEP_DECK = [
    '# Deck {[title]}',
    '',
    'Opening prose.',
    '',
    '## Sampler {[sectionHeader]}',
    '',
    'Intro to the sampler.',
    '',
    '### Stat {[statHighlight stat="42%"]}',
    '',
    'A measured thing.',
    '',
    '### Quote {[quote]}',
    '',
    '> Something quotable.',
    '',
    '### Definition {[definitionCard]}',
    '',
    'A defined thing.',
  ].join('\n');

  async function slideCount(bytes: Uint8Array): Promise<number> {
    const zip = await JSZip.loadAsync(bytes);
    return Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .length;
  }

  it('emits one slide per authored block, including headings below H2', async () => {
    // Regression: the pptx format ran `markdownDocToPptx`, whose segmentation
    // starts a slide only at H1/H2 — so a deck built from `###` slides came out
    // with whole sections collapsed into their parent. This format declares
    // `templateAnnotationHandling: 'rendered'`, which only the Doc path honors.
    const result = await convert({ kind: 'markdown', markdown: DEEP_DECK }, 'pptx');
    const authored = flattenRenderableBlocks(markdownToDoc(parseMarkdown(DEEP_DECK)).blocks);
    expect(authored.length).toBe(5);
    // Every authored block plus the managed cover slide.
    expect(await slideCount(result.bytes)).toBe(authored.length + 1);
  });

  it('materializes template layers rather than plain title/body text', async () => {
    const result = await convert({ kind: 'markdown', markdown: DEEP_DECK }, 'pptx');
    const xml = await zipText(result.bytes, /^ppt\/slides\/slide\d+\.xml$/);
    // `statHighlight` draws the stat as its own oversized text layer; the
    // semantic path only ever emitted a title placeholder plus body bullets.
    expect(xml).toContain('42%');
    expect(xml).toContain('Something quotable.');
  });
});

describe('container files in an export', () => {
  const SCRIPT = { resolvePlayerScript: async () => '/* player */' };
  const RED = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 1, 1]);
  const BLUE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 2, 2, 2]);

  async function containerWith(files: Record<string, Uint8Array>): Promise<MemoryContentContainer> {
    const container = new MemoryContentContainer();
    for (const [path, data] of Object.entries(files)) await container.writeFile(path, data);
    return container;
  }

  /** The bytes of every picture in an exported ZIP package. */
  async function pictures(bytes: Uint8Array): Promise<Uint8Array[]> {
    const zip = await JSZip.loadAsync(bytes);
    const names = Object.keys(zip.files).filter((name) => /\.png$/.test(name));
    return Promise.all(names.map((name) => zip.file(name)!.async('uint8array')));
  }

  it.each(['docx', 'epub', 'pptx'])(
    '%s finds a picture however its path is written',
    async (to) => {
      const container = await containerWith({ 'images/my a.png': RED });
      for (const url of ['./images/my%20a.png', 'images/my%20a.png', './my%20a.png?v=2']) {
        const markdown = `# T\n\nText.\n\n![dot](${url})\n`;
        const result = await convert({ kind: 'markdown', markdown, container }, to);
        // A deck can hold the picture twice: its cover shows it too.
        expect((await pictures(result.bytes))[0], url).toEqual(RED);
      }
    },
  );

  it('pdf finds a picture however its path is written, and by reference', async () => {
    const png = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      ),
      (character) => character.charCodeAt(0),
    );
    const container = await containerWith({ 'images/my a.png': png });
    for (const markdown of ['![d](./images/my%20a.png)', '![d][p]\n\n[p]: images/my%20a.png']) {
      const { bytes } = await convert({ kind: 'markdown', markdown, container }, 'pdf');
      expect(new TextDecoder('latin1').decode(bytes), markdown).toContain('/Subtype /Image');
    }
  });

  it.each(['emf', 'wmf', 'tiff', 'tif', 'ico'])(
    'Word and PowerPoint keep a .%s picture, and other formats name what they leave out',
    async (extension) => {
      const path = `images/chart.${extension}`;
      const container = await containerWith({ [path]: RED });
      const source = {
        kind: 'markdown',
        markdown: `# T\n\n![Chart](${path})\n`,
        container,
      } as const;
      for (const to of ['docx', 'pptx']) {
        const { bytes, warnings } = await convert(source, to);
        const zip = await JSZip.loadAsync(bytes);
        const [name] = Object.keys(zip.files).filter((entry) => /\/media\/.+/.test(entry));
        expect(name, to).toMatch(/\.(?:emf|wmf|tiff?|ico)$/);
        expect(await zip.file(name!)!.async('uint8array')).toEqual(RED);
        expect(warnings).toEqual([]);
      }
      for (const to of ['pdf', 'epub', 'html', 'htmlzip']) {
        const { warnings } = await convert(source, to, SCRIPT);
        const shown = extension === 'ico' && to !== 'pdf';
        expect(warnings, to).toEqual(shown ? [] : [expect.stringContaining(path)]);
      }
    },
  );

  it('does not name a picture the PDF draws from bytes the caller gave for it', async () => {
    const container = await containerWith({ 'logo.svg': RED });
    const source = { kind: 'markdown', markdown: '![Logo](logo.svg)', container } as const;
    const images = new Map([['logo.svg', { data: RED.slice(), contentType: 'image/png' }]]);
    expect((await convert(source, 'pdf')).warnings).toEqual([expect.stringContaining('logo.svg')]);
    expect((await convert(source, 'pdf', { formatOptions: { pdf: { images } } })).warnings).toEqual(
      [],
    );
  });

  it('prefers the file a path names over a nested file with the same name', async () => {
    const container = await containerWith({ 'logo.png': RED, 'old/logo.png': BLUE });
    const markdown = '# T\n\n![Logo](logo.png)\n';
    const docx = await convert({ kind: 'markdown', markdown, container }, 'docx');
    expect(await pictures(docx.bytes)).toEqual([RED]);
    const zip = await JSZip.loadAsync(
      (await convert({ kind: 'markdown', markdown, container }, 'htmlzip', SCRIPT)).bytes,
    );
    expect(await zip.file('logo.png')!.async('uint8array')).toEqual(RED);
    expect(await zip.file('old/logo.png')!.async('uint8array')).toEqual(BLUE);
  });

  it('carries every media type the player plays into an HTML export', async () => {
    const extensions = 'mp3 wav ogg oga opus m4a aac flac mp4 m4v webm ogv mov'.split(' ');
    for (const extension of extensions) {
      const path = `n/clip.${extension}`;
      const container = await containerWith({ [path]: RED });
      const markdown = `# T\n\n![v](${path})\n`;
      const zip = await convert({ kind: 'markdown', markdown, container }, 'htmlzip', SCRIPT);
      expect((await JSZip.loadAsync(zip.bytes)).file(path), extension).toBeTruthy();
      const html = await convert({ kind: 'markdown', markdown, container }, 'html', SCRIPT);
      const [url] = /data:[^"\\]*;base64,[A-Za-z0-9+/=]*/.exec(
        new TextDecoder().decode(html.bytes),
      )!;
      expect(isResourceUrlAllowed(url), url).toBe(true);
    }
  });
});

describe('the images option of the html format', () => {
  const data = new TextEncoder().encode('<h1>T</h1><p>Text <img src="a.png" alt="Alt"></p>');
  const source = { kind: 'bytes', data, filename: 'a.html' } as const;
  const text = async (images: NonNullable<BuiltinFormatOptions['html']['images']>, to = 'html') =>
    new TextDecoder().decode(
      (
        await convert(source, to, {
          resolvePlayerScript: async () => '/* player */',
          formatOptions: { html: { images } },
        })
      ).bytes,
    );

  it('is an import policy when reading and image bytes when writing', async () => {
    expect(await text('drop')).not.toContain('a.png');
    expect(await text(() => ({ action: 'drop' }))).not.toContain('a.png');
    expect(await text(new Map([['a.png', new Uint8Array([7]).buffer]]))).toContain(
      'data:image/png;base64,Bw==',
    );
    expect(await text(new Map(), 'md')).toContain('![Alt](a.png)');
  });
});
