/**
 * convert command integration tests
 *
 * Exercises the full convert pipeline: input → all formats → output validation.
 */

import { describe, it, before, after } from 'mocha';
import { expect } from 'chai';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { readFile, mkdir, rm, stat, writeFile as fsWriteFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import JSZip from 'jszip';
import { containerToZip } from '@bendyline/squisq-formats/container';
import { markdownDocToDocx } from '@bendyline/squisq-formats/docx';
import { markdownDocToPptx } from '@bendyline/squisq-formats/pptx';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import { zipToContainer } from '@bendyline/squisq-formats/container';

import { conversionSource } from '../commands/convert.js';
import { readInput } from '../util/readInput.js';
import { CLI_PATH, FIXTURE_MD, runCliAllowError, useTempDir } from './helpers.js';

const exec = promisify(execFile);

/**
 * Run the CLI with the given args and return stdout/stderr.
 */
async function runCli(...args: string[]): Promise<{ stdout: string; stderr: string }> {
  return exec('node', [CLI_PATH, ...args], { timeout: 30_000 });
}

describe('convert command', () => {
  let tempDir: string;

  useTempDir('squisq-convert-', (path) => (tempDir = path));

  it('gives rendered formats the narration and data tables beside the document', async () => {
    await fsWriteFile(
      join(tempDir, 'story.md'),
      '# Story\n\n## Intro {[audio=intro.mp3]}\n\nHello.\n\n## Fees {[dataTable src=story_files/data/fees.csv]}\n',
    );
    await fsWriteFile(join(tempDir, 'intro.mp3'), new Uint8Array([1]));
    await mkdir(join(tempDir, 'story_files', 'data'), { recursive: true });
    await fsWriteFile(join(tempDir, 'story_files', 'data', 'fees.csv'), 'Berth,Fee\nA1,40\n');
    const input = await readInput(tempDir);

    for (const format of ['mp4', 'gif', 'png']) {
      for (const autoTemplates of [true, false]) {
        const source = await conversionSource(format, input, { autoTemplates }, 'story');
        if (source.kind !== 'doc') throw new Error(`${format} was given ${source.kind}`);
        expect(source.doc.audio.segments.map((segment) => segment.src)).to.deep.equal([
          'intro.mp3',
        ]);
        expect(JSON.stringify(source.doc.blocks)).to.contain('"rows":[["A1","40"]]');
      }
    }
    expect((await conversionSource('docx', input, {}, 'story')).kind).to.equal('markdown');
  });

  it('titles an export with the document title and falls back to the file name', async () => {
    const titled = join(tempDir, 'survey-2024.md');
    await fsWriteFile(titled, '---\ntitle: Harbor Survey\n---\n\n# Tides\n\nHigh water.\n');
    await fsWriteFile(join(tempDir, 'plain.md'), '# Tides\n\nHigh water.\n');
    await runCli('convert', titled, '-f', 'epub,docx,html');
    await runCli('convert', join(tempDir, 'plain.md'), '-f', 'docx');

    const part = async (file: string, path: string) =>
      (await JSZip.loadAsync(await readFile(join(tempDir, file)))).file(path)!.async('string');
    const own = '<dc:title>Harbor Survey</dc:title>';
    expect(await part('survey-2024.epub', 'OEBPS/content.opf')).to.contain(own);
    expect(await part('survey-2024.docx', 'docProps/core.xml')).to.contain(own);
    expect(await readFile(join(tempDir, 'survey-2024.html'), 'utf8')).to.contain(
      '<title>Harbor Survey</title>',
    );
    expect(await part('plain.docx', 'docProps/core.xml')).to.contain('<dc:title>plain</dc:title>');
  });

  it('names the output after a folder with a dot, and warns about a missing picture', async () => {
    const folder = join(tempDir, 'release-1.2');
    await mkdir(folder);
    await fsWriteFile(join(folder, 'index.md'), '# Notes\n\n![Chart](images/chrat.png)\n');
    const { stderr } = await runCli('convert', folder, '-f', 'docx');
    expect(existsSync(join(tempDir, 'release-1.2.docx'))).to.equal(true);
    expect(stderr).to.contain('images/chrat.png');
  });

  it('does not produce rendered media for a bare default convert', async () => {
    await runCli('convert', FIXTURE_MD, '-d', tempDir);
    for (const ext of ['mp4', 'gif', 'png']) {
      expect(existsSync(join(tempDir, `test.${ext}`)), ext).to.equal(false);
    }
  });

  it('respects --formats to produce only selected formats', async () => {
    await runCli('convert', FIXTURE_MD, '-d', tempDir, '-f', 'docx,pdf');

    // These should exist
    const docxStat = await stat(join(tempDir, 'test.docx'));
    expect(docxStat.size).to.be.greaterThan(0);
    const pdfStat = await stat(join(tempDir, 'test.pdf'));
    expect(pdfStat.size).to.be.greaterThan(0);

    // These should NOT exist
    for (const ext of ['html', 'dbk']) {
      expect(existsSync(join(tempDir, `test.${ext}`)), ext).to.equal(false);
    }
  });

  it('converts a .dbk container to all formats', async () => {
    // Create a minimal .dbk container
    const container = new MemoryContentContainer();
    await container.writeDocument('# Container Doc\n\nSome content here.');
    const blob = await containerToZip(container);
    const buf = Buffer.from(await blob.arrayBuffer());
    const dbkPath = join(tempDir, 'input.dbk');
    await fsWriteFile(dbkPath, buf);

    // Convert to a separate output dir to avoid overwriting the input .dbk
    const outDir = join(tempDir, 'out');
    const { stderr } = await runCli('convert', dbkPath, '-d', outDir);
    expect(stderr).to.include('Done.');

    for (const ext of ['docx', 'pdf', 'html', 'dbk']) {
      const info = await stat(join(outDir, `input.${ext}`));
      expect(info.size).to.be.greaterThan(0);
    }
  });

  it('exits with error for nonexistent input', async () => {
    try {
      await runCli('convert', '/nonexistent/file.md', '-d', tempDir);
      expect.fail('Expected a non-zero exit');
    } catch (err: unknown) {
      // execFile rejects on non-zero exit
      expect((err as { stderr: string }).stderr).to.include('Error');
    }
  });

  it('infers the format from -o output extension', async () => {
    const outFile = join(tempDir, 'greeting.html');
    const { stderr } = await runCli('convert', FIXTURE_MD, '-o', outFile);
    expect(stderr).to.include('Done.');
    const html = await readFile(outFile, 'utf-8');
    expect(html).to.include('SquisqPlayer');
  });

  it('round-trips its generated HTML back to meaningful Markdown', async () => {
    const htmlPath = join(tempDir, 'exported.html');
    const markdownPath = join(tempDir, 'reimported.md');

    await runCli('convert', FIXTURE_MD, '-o', htmlPath);
    await runCli('convert', htmlPath, '-o', markdownPath);

    const markdown = await readFile(markdownPath, 'utf8');
    expect(markdown).to.include('# Test Document');
    expect(markdown).to.include('This is a simple test document for the Squisq CLI.');
    expect(markdown).to.include('## Introduction');
    expect(markdown).to.include('- First item');
    expect(markdown).to.include('> A blockquote to finish things off.');
  });

  it('errors when -o is combined with --formats', async () => {
    const result = await runCliAllowError(
      'convert',
      FIXTURE_MD,
      '-o',
      join(tempDir, 'out.docx'),
      '-f',
      'pdf',
    );
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.include('cannot be used with option');
  });

  it('rejects duplicate formats before producing output', async () => {
    const result = await runCliAllowError(
      'convert',
      FIXTURE_MD,
      '--output-dir',
      tempDir,
      '--formats',
      'pdf,pdf',
    );
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.include('Duplicate format: "pdf"');
    expect(existsSync(join(tempDir, 'test.pdf'))).to.equal(false);
  });

  it('rejects --output with --output-dir instead of silently ignoring the directory', async () => {
    const result = await runCliAllowError(
      'convert',
      FIXTURE_MD,
      '--output',
      join(tempDir, 'chosen.md'),
      '--output-dir',
      join(tempDir, 'ignored'),
    );
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.include('cannot be used with option');
  });

  it('errors when the removed singular --format flag is used', async () => {
    const result = await runCliAllowError('convert', FIXTURE_MD, '--format', 'pdf');
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.include("unknown option '--format'");
  });

  it('dispatches .pptx input to a text export format', async () => {
    // Build a small PPTX to use as input, then convert it back to markdown.
    const buf = await markdownDocToPptx(parseMarkdown('# Deck Title\n\nSlide body.'));
    const deckPath = join(tempDir, 'deck.pptx');
    await fsWriteFile(deckPath, Buffer.from(buf));

    const outFile = join(tempDir, 'deck.md');
    const { stderr } = await runCli('convert', deckPath, '-o', outFile);
    expect(stderr).to.include('Done.');
    const md = await readFile(outFile, 'utf-8');
    expect(md).to.include('Deck Title');
    expect(md).to.include('Slide body.');
  });

  it('sets a document in the styles of a Word file, and reads them back', async () => {
    const house = join(tempDir, 'house.docx');
    const letter = join(tempDir, 'letter.md');
    await fsWriteFile(
      house,
      new Uint8Array(
        await markdownDocToDocx(
          parseMarkdown(
            '---\nsquisq-page-setup: { size: a5 }\nsquisq-paper-styles: { body: { size: 13pt } }\n---\n\nOld.\n',
          ),
        ),
      ),
    );
    await fsWriteFile(letter, '# Contents\n\n::toc\n\n# Scope\n\nNew words.\n');
    await runCli('convert', letter, '-f', 'docx,pdf', '--template', house);

    const zip = await JSZip.loadAsync(await readFile(join(tempDir, 'letter.docx')));
    const body = await zip.file('word/document.xml')!.async('string');
    expect(body).to.contain('New words.').and.to.contain('w:w="8391"');
    expect(body).not.to.contain('Old.');
    const pdf = (await readFile(join(tempDir, 'letter.pdf'))).toString('latin1');
    expect(pdf.startsWith('%PDF-')).to.equal(true);

    const back = join(tempDir, 'back.md');
    await runCli('convert', join(tempDir, 'letter.docx'), '-o', back, '--keep-paper');
    const text = await readFile(back, 'utf8');
    expect(text).to.contain('size: a5').and.to.contain('::toc');
  });

  it('says what reading a Word file did with its tracked changes', async () => {
    const zip = await JSZip.loadAsync(await markdownDocToDocx(parseMarkdown('Kept text.\n')));
    const body = await zip.file('word/document.xml')!.async('string');
    const added =
      '<w:ins w:id="9" w:author="A" w:date="2026-01-02T03:04:05Z"><w:r><w:t>Added.</w:t></w:r></w:ins>';
    zip.file('word/document.xml', body.replace('</w:p>', `${added}</w:p>`));
    const draft = join(tempDir, 'draft.docx');
    await fsWriteFile(draft, await zip.generateAsync({ type: 'uint8array' }));

    const accepted = await runCli('convert', draft, '-o', join(tempDir, 'accepted.md'));
    expect(accepted.stderr).to.match(/1 tracked change/);
    expect(await readFile(join(tempDir, 'accepted.md'), 'utf8')).to.equal('Kept text.Added.\n');

    const rejected = join(tempDir, 'rejected.md');
    await runCli('convert', draft, '-o', rejected, '--tracked-changes', 'reject');
    expect(await readFile(rejected, 'utf8')).to.equal('Kept text.\n');

    const { exitCode, stderr } = await runCliAllowError(
      'convert',
      draft,
      '-o',
      join(tempDir, 'x.md'),
      '--tracked-changes',
      'maybe',
    );
    expect(exitCode).to.equal(1);
    expect(stderr).to.contain('accept, reject, mark');
  });

  describe('output validation', () => {
    let validationDir: string;

    before(async () => {
      validationDir = join(
        tmpdir(),
        `squisq-validate-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      );
      await mkdir(validationDir, { recursive: true });
      await runCli('convert', FIXTURE_MD, '-d', validationDir);
    });

    after(async () => {
      await rm(validationDir, { recursive: true, force: true });
    });

    it('DOCX is a valid ZIP with WordprocessingML content', async () => {
      const data = await readFile(join(validationDir, 'test.docx'));
      // ZIP files start with PK (0x50 0x4B)
      expect(data[0]).to.equal(0x50);
      expect(data[1]).to.equal(0x4b);
      // Should contain Content_Types and document.xml inside
      const asString = data.toString('latin1');
      expect(asString).to.include('[Content_Types].xml');
      expect(asString).to.include('word/document.xml');
    });

    it('PDF starts with %PDF- magic bytes', async () => {
      const data = await readFile(join(validationDir, 'test.pdf'));
      const header = data.subarray(0, 5).toString('ascii');
      expect(header).to.equal('%PDF-');
    });

    it('HTML contains SquisqPlayer and root element', async () => {
      const html = await readFile(join(validationDir, 'test.html'), 'utf-8');
      expect(html).to.include('SquisqPlayer');
      expect(html).to.include('squisq-root');
    });

    it('DBK container round-trips through zipToContainer', async () => {
      const data = await readFile(join(validationDir, 'test.dbk'));
      const container = await zipToContainer(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
      );
      const md = await container.readDocument();
      expect(md).to.be.a('string').that.includes('# Test Document');
    });
  });
});
