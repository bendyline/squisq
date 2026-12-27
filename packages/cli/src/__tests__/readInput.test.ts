/**
 * readInput unit tests
 */

import { describe, it } from 'mocha';
import { expect } from 'chai';
import { fileWarnings } from '../util/inputDiagnostics.js';
import { docForRender, readInput } from '../util/readInput.js';
import { writeFile, mkdir, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import { containerToZip } from '@bendyline/squisq-formats/container';
import { markdownDocToDocx } from '@bendyline/squisq-formats/docx';
import { writeCustomThemesToFrontmatter } from '@bendyline/squisq/doc';
import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
import { DEFAULT_THEME, type Theme } from '@bendyline/squisq/schemas';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { FIXTURE_MD, useTempDir } from './helpers.js';

describe('readInput', () => {
  let tempDir: string;

  useTempDir('squisq-test-', (path) => (tempDir = path));

  it('reads a .md file into a container, MarkdownDocument, and Doc', async () => {
    const result = await readInput(FIXTURE_MD);

    expect(result.sourceFormat).to.equal('md');
    expect(result.markdownDoc).to.not.equal(undefined);
    expect(result.markdownDoc).to.have.property('type', 'document');
    expect(result.markdownDoc!.children).to.be.an('array');
    expect(result.markdownDoc!.children.length).to.be.greaterThan(0);

    // Doc is always resolved now.
    expect(result.doc).to.be.an('object');
    expect(result.doc.blocks).to.be.an('array');

    const docContent = await result.container.readDocument();
    expect(docContent).to.be.a('string').that.includes('# Test Document');
  });

  it('hydrates referenced sibling image, audio, font, and timing assets without escaping the source directory', async () => {
    const sourceDir = join(tempDir, 'bare-source');
    await mkdir(join(sourceDir, 'assets'), { recursive: true });
    await mkdir(join(sourceDir, 'fonts'), { recursive: true });
    await writeFile(join(sourceDir, 'assets', 'hero.svg'), '<svg></svg>');
    await writeFile(join(sourceDir, 'fonts', 'report.woff2'), Buffer.from([1, 2, 3]));
    await writeFile(join(sourceDir, 'narration.mp3'), Buffer.from([4, 5, 6]));
    await writeFile(
      join(sourceDir, 'narration.mp3.timing.json'),
      JSON.stringify({ sourceText: '', bookmarks: [], duration: 1 }),
    );
    await writeFile(join(tempDir, 'outside.svg'), '<svg id="secret"></svg>');

    const markdown = [
      '<style>@font-face { font-family: Report; src: url("fonts/report.woff2"); }</style>',
      '',
      '# Bare assets',
      '',
      '![Hero](assets/hero.svg)',
      '',
      '[Narration](narration.mp3)',
      '',
      '![Must stay confined](../outside.svg)',
    ].join('\n');
    const markdownPath = join(sourceDir, 'article.md');
    await writeFile(markdownPath, markdown);

    const result = await readInput(markdownPath);
    expect(await result.container.readFile('assets/hero.svg')).to.not.equal(null);
    expect(await result.container.readFile('fonts/report.woff2')).to.not.equal(null);
    expect(await result.container.readFile('narration.mp3')).to.not.equal(null);
    expect(await result.container.readFile('narration.mp3.timing.json')).to.not.equal(null);
    expect(await result.container.readFile('../outside.svg')).to.equal(null);
    expect((await result.container.listFiles()).map((entry) => entry.path)).to.not.include(
      '../outside.svg',
    );
  });

  it('hydrates generated WebM/MP4 narration sidecars beside document media', async () => {
    await mkdir(join(tempDir, 'story_files', 'audio'), { recursive: true });
    for (const extension of ['webm', 'mp4']) {
      const media = `story_files/audio/take.${extension}`;
      await writeFile(join(tempDir, media), Buffer.from([1]));
      await writeFile(
        join(tempDir, `${media}.timing.json`),
        JSON.stringify({
          version: 3,
          sourceText: 'Narrated',
          duration: 1,
          blocks: [],
          bookmarks: [],
        }),
      );
      const source = join(tempDir, 'story.md');
      await writeFile(source, `{[audio src=${media} anchor=document]}\n\n# Narrated`);
      const result = await readInput(source);
      expect(await result.container.readFile(`${media}.timing.json`)).not.to.equal(null);
      expect(result.doc.presentationNarration?.duration).to.equal(1);
    }
  });

  it('brings along pictures that only the frontmatter names', async () => {
    const source = join(tempDir, 'branded.md');
    const theme: Theme = {
      ...DEFAULT_THEME,
      id: 'harbor',
      persistentLayers: {
        topLayers: [
          {
            template: 'cornerBranding',
            config: {
              type: 'cornerBranding',
              content: 'badge.png',
              isImage: true,
              position: 'top-right',
            },
          },
        ],
      },
    };
    const frontmatter = {
      'squisq-header': { left: '![Logo](brand/logo.png)' },
      'squisq-custom-themes': writeCustomThemesToFrontmatter([theme]),
    };
    const markdown = stringifyMarkdown({
      ...parseMarkdown('# Branded\n\nText.\n'),
      frontmatter,
    });
    await mkdir(join(tempDir, 'brand'));
    await writeFile(join(tempDir, 'brand', 'logo.png'), Buffer.from([1]));
    await writeFile(join(tempDir, 'badge.png'), Buffer.from([1]));
    await writeFile(source, markdown);
    const files = (await (await readInput(source)).container.listFiles()).map((f) => f.path);
    expect(files).to.include.members(['brand/logo.png', 'badge.png']);
  });

  it('reads a large file the document names and skips one that only sits beside it', async () => {
    const source = join(tempDir, 'notes.md');
    await writeFile(source, '# Notes\n\n[The tour](tour.mp4)\n');
    const blank = async (name: string, megabytes: number) => {
      await writeFile(join(tempDir, name), '');
      await truncate(join(tempDir, name), megabytes * 1024 * 1024);
    };
    await blank('tour.mp4', 70);
    await blank('old-interview.wav', 260);
    await writeFile(join(tempDir, 'intro.opus'), Buffer.from([1]));

    const { container, diagnostics } = await readInput(source);
    const files = (await container.listFiles()).map((file) => file.path);
    expect(files).to.include.members(['tour.mp4', 'intro.opus']);
    expect(files).to.not.include('old-interview.wav');
    expect(diagnostics.map(({ severity }) => severity)).to.deep.equal(['info']);
    expect(diagnostics[0].message).to.contain('old-interview.wav');
  });

  it('brings along a recording with a # in its name, and its timing', async () => {
    const source = join(tempDir, 'notes.md');
    await writeFile(source, '# Notes\n');
    await writeFile(join(tempDir, 'take #1.mp3'), Buffer.from([1]));
    await writeFile(join(tempDir, 'take #1.mp3.timing.json'), '{}');
    const files = (await (await readInput(source)).container.listFiles()).map((f) => f.path);
    expect(files).to.include.members(['take #1.mp3', 'take #1.mp3.timing.json']);
  });

  it('names a missing recording, an unreadable timing file and a missing picture once each', async () => {
    const source = join(tempDir, 'tour.md');
    await writeFile(
      source,
      '{[audio src=take.mp3 anchor=document]}\n\n# Tour\n\n![Map](map.png)\n\n![Map](map.png)\n\n' +
        '## Pier {[audio=pier.mp3]}\n\nGulls circle.\n',
    );
    await writeFile(join(tempDir, 'take.mp3'), Buffer.from([1]));
    await writeFile(join(tempDir, 'take.mp3.timing.json'), 'not json');
    const input = await readInput(source);
    const named = async (data: boolean) =>
      (await fileWarnings(input, { data })).map(
        (text) => /[a-z]+\.(?:png|mp3)[a-z.]*/.exec(text)?.[0],
      );
    expect(await named(true)).to.have.members(['map.png', 'pier.mp3', 'take.mp3.timing.json']);
    expect(await named(false)).to.have.members(['map.png', 'pier.mp3']);
  });

  it('keeps the file-name cover when automatic templates are off', async () => {
    const source = join(tempDir, 'weekly-notes.md');
    await writeFile(source, 'Just a paragraph of notes.\n');
    const doc = await docForRender(await readInput(source), { autoTemplates: false });
    expect(doc.startBlock?.title).to.equal('Weekly notes');
  });

  it('preserves the exact reason of a pre-aborted read', async () => {
    const controller = new AbortController();
    const reason = new Error('caller cancelled input read');
    controller.abort(reason);

    let caught: unknown;
    try {
      await readInput(FIXTURE_MD, { signal: controller.signal });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).to.equal(reason);
  });

  it('stops a folder file read and preserves the exact abort reason', async () => {
    const folderPath = join(tempDir, 'cancelled-folder');
    const nestedPath = join(folderPath, 'nested');
    await mkdir(nestedPath, { recursive: true });
    await writeFile(join(nestedPath, 'index.md'), '# Must not be read');

    const controller = new AbortController();
    const reason = new Error('folder traversal cancelled');
    // Node's own readFile is the only code that asks `'aborted' in signal`, so
    // this cancels once the read has the signal and before it has the bytes.
    let readStarted = false;
    const signal: AbortSignal = new Proxy(controller.signal, {
      has(target, property) {
        if (property === 'aborted' && !readStarted) {
          readStarted = true;
          queueMicrotask(() => controller.abort(reason));
        }
        return Reflect.has(target, property);
      },
      get(target, property) {
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    let caught: unknown;
    try {
      await readInput(folderPath, { signal });
    } catch (error: unknown) {
      caught = error;
    }

    expect(readStarted, 'readFile got no signal').to.equal(true);
    expect(caught).to.equal(reason);
  });

  it('reads a .zip container', async () => {
    // Build a minimal container ZIP
    const container = new MemoryContentContainer();
    await container.writeDocument('# From ZIP\n\nHello from a ZIP container.');
    const blob = await containerToZip(container);
    const buf = Buffer.from(await blob.arrayBuffer());

    const zipPath = join(tempDir, 'test.zip');
    await writeFile(zipPath, buf);

    const result = await readInput(zipPath);
    expect(result.sourceFormat).to.equal('dbk');
    expect(result.markdownDoc).to.not.equal(undefined);
    expect(result.markdownDoc!.type).to.equal('document');
    const doc = await result.container.readDocument();
    expect(doc).to.include('# From ZIP');
  });

  it('reads a .dbk container (same as .zip)', async () => {
    const container = new MemoryContentContainer();
    await container.writeDocument('# From DBK\n\nHello from a DBK container.');
    const blob = await containerToZip(container);
    const buf = Buffer.from(await blob.arrayBuffer());

    const dbkPath = join(tempDir, 'test.dbk');
    await writeFile(dbkPath, buf);

    const result = await readInput(dbkPath);
    expect(result.sourceFormat).to.equal('dbk');
    expect(result.markdownDoc).to.not.equal(undefined);
    expect(result.markdownDoc!.type).to.equal('document');
    const doc = await result.container.readDocument();
    expect(doc).to.include('# From DBK');
  });

  it('reads a folder with markdown and media', async () => {
    const folderPath = join(tempDir, 'mydoc');
    await mkdir(folderPath, { recursive: true });
    await writeFile(join(folderPath, 'index.md'), '# Folder Doc\n\nContent here.');
    await writeFile(join(folderPath, 'image.txt'), 'placeholder');

    const result = await readInput(folderPath);
    expect(result.sourceFormat).to.equal('folder');
    expect(result.markdownDoc).to.not.equal(undefined);
    expect(result.markdownDoc!.type).to.equal('document');

    const doc = await result.container.readDocument();
    expect(doc).to.include('# Folder Doc');

    // Media files are also in the container
    const files = await result.container.listFiles();
    const paths = files.map((f) => f.path);
    expect(paths).to.include('image.txt');
  });

  it('throws on folder with no markdown file', async () => {
    const folderPath = join(tempDir, 'empty');
    await mkdir(folderPath, { recursive: true });
    await writeFile(join(folderPath, 'image.png'), Buffer.from([0x89, 0x50]));

    try {
      await readInput(folderPath);
      expect.fail('Expected an error');
    } catch (err: unknown) {
      expect(err).to.be.instanceOf(Error);
      expect((err as Error).message).to.include('No markdown document');
    }
  });

  it('reads a .json file as Doc JSON', async () => {
    const doc = {
      articleId: 'test-article',
      duration: 30,
      blocks: [{ id: 'b1', startTime: 0, duration: 30, audioSegment: 0 }],
      audio: { segments: [] },
    };
    const jsonPath = join(tempDir, 'doc.json');
    // Some editors save UTF-8 with a byte-order mark.
    await writeFile(jsonPath, `\uFEFF${JSON.stringify(doc)}`);

    const result = await readInput(jsonPath);
    expect(result.sourceFormat).to.equal('json');
    expect(result.markdownDoc).to.equal(undefined);
    expect(result.doc).to.deep.include({ articleId: 'test-article', duration: 30 });
    expect(result.doc.blocks).to.have.length(1);
  });

  it('reads a folder with doc.json instead of markdown', async () => {
    const folderPath = join(tempDir, 'jsondoc');
    await mkdir(folderPath, { recursive: true });
    const doc = {
      articleId: 'folder-doc',
      duration: 20,
      blocks: [],
      audio: { segments: [] },
    };
    await writeFile(join(folderPath, 'doc.json'), JSON.stringify(doc));
    await writeFile(join(folderPath, 'image.txt'), 'placeholder');

    const result = await readInput(folderPath);
    expect(result.sourceFormat).to.equal('folder');
    expect(result.markdownDoc).to.equal(undefined);
    expect(result.doc).to.deep.include({ articleId: 'folder-doc' });

    // Media files are still in the container
    const files = await result.container.listFiles();
    const paths = files.map((f) => f.path);
    expect(paths).to.include('image.txt');
  });

  it('routes a .docx file through the docx importer', async () => {
    const buf = await markdownDocToDocx(parseMarkdown('# Docx Heading\n\nSome body text.'));
    const docxPath = join(tempDir, 'report.docx');
    await writeFile(docxPath, Buffer.from(buf));

    const result = await readInput(docxPath);
    expect(result.sourceFormat).to.equal('docx');
    expect(result.markdownDoc).to.not.equal(undefined);
    expect(result.markdownDoc!.type).to.equal('document');
    expect(result.doc.blocks).to.be.an('array');
  });

  it('routes a .csv file through the csv importer', async () => {
    const csvPath = join(tempDir, 'data.csv');
    await writeFile(csvPath, 'Name,Score\nAda,10\nGrace,9\n', 'utf-8');

    const result = await readInput(csvPath);
    expect(result.sourceFormat).to.equal('csv');
    expect(result.markdownDoc).to.not.equal(undefined);
    // CSV import yields a table node in the markdown document.
    expect(result.markdownDoc!.children.some((n) => n.type === 'table')).to.equal(true);
  });

  it('routes a .html file through the html importer', async () => {
    const htmlPath = join(tempDir, 'page.html');
    await writeFile(
      htmlPath,
      '<html><body><h1>HTML Heading</h1><p>Hello html.</p></body></html>',
      'utf-8',
    );

    const result = await readInput(htmlPath);
    expect(result.sourceFormat).to.equal('html');
    expect(result.markdownDoc).to.not.equal(undefined);
    expect(result.doc.blocks).to.be.an('array');
  });
});
