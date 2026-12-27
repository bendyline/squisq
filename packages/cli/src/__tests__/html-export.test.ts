/**
 * HTML export integration tests
 *
 * Validates that standalone HTML and HTML ZIP exports correctly embed images.
 */

import { describe, it, before, after } from 'mocha';
import { expect } from 'chai';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { containerToZip } from '@bendyline/squisq-formats/container';
import { MemoryContentContainer } from '@bendyline/squisq/storage';

const exec = promisify(execFile);
const CLI_PATH = join(import.meta.dirname, '..', '..', 'dist', 'index.js');

/** A PNG signature and an IHDR chunk header: nothing here decodes the image. */
const TEST_PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

/**
 * Run the CLI with the given args.
 */
async function runCli(...args: string[]): Promise<{ stdout: string; stderr: string }> {
  return exec('node', [CLI_PATH, ...args], { timeout: 60_000 });
}

describe('HTML export with images', () => {
  let tempDir: string;
  let containerPath: string;

  before(async () => {
    tempDir = join(tmpdir(), `squisq-html-export-${Date.now()}`);
    await mkdir(tempDir, { recursive: true });

    // Create a container with markdown + image
    const container = new MemoryContentContainer();
    const md = [
      '# Image Test',
      '',
      'A document with images.',
      '',
      '## Hero Section {[imageWithCaption]}',
      '',
      '![Test Image](test-image.png)',
      '',
      'Some text after the image.',
      '',
      '## Second Section {[sectionHeader]}',
      '',
      'More content.',
      '',
    ].join('\n');

    await container.writeDocument(md);
    await container.writeFile('test-image.png', TEST_PNG, 'image/png');

    const blob = await containerToZip(container);
    const buf = Buffer.from(await blob.arrayBuffer());
    containerPath = join(tempDir, 'test-doc.dbk');
    await writeFile(containerPath, buf);
  });

  after(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('standalone HTML embeds image as base64 data URI', async () => {
    const outDir = join(tempDir, 'html-out');
    await mkdir(outDir, { recursive: true });

    const { stderr } = await runCli('convert', containerPath, '-d', outDir, '-f', 'html');
    expect(stderr).to.include('Done.');

    const htmlPath = join(outDir, 'test-doc.html');
    const info = await stat(htmlPath);
    expect(info.size).to.be.greaterThan(0);

    const html = await readFile(htmlPath, 'utf-8');

    // Verify the HTML contains the SquisqPlayer
    expect(html).to.include('SquisqPlayer');
    expect(html).to.include('squisq-root');

    // The default html export is the static Page rendition — the bundled
    // player must carry the page section renderer.
    expect(html).to.include('"static"');
    expect(html).to.include('squisq-page');

    // Verify the image is embedded as base64
    expect(html).to.include('data:image/png;base64,');

    // Verify the image map contains a reference to our image
    expect(html).to.include('test-image.png');
  });

  it('HTML ZIP contains image file and references it', async () => {
    const outDir = join(tempDir, 'htmlzip-out');
    await mkdir(outDir, { recursive: true });

    const { stderr } = await runCli('convert', containerPath, '-d', outDir, '-f', 'htmlzip');
    expect(stderr).to.include('Done.');

    const zipPath = join(outDir, 'test-doc.html.zip');
    const info = await stat(zipPath);
    expect(info.size).to.be.greaterThan(0);

    // Verify ZIP structure by checking it's a valid ZIP
    const data = await readFile(zipPath);
    expect(data[0]).to.equal(0x50); // PK magic
    expect(data[1]).to.equal(0x4b);

    // The ZIP should contain our image and the player JS
    const content = data.toString('latin1');
    expect(content).to.include('squisq-player.js');
    expect(content).to.include('test-image.png');
  });

  it('standalone HTML with plain .md file also embeds images from container', async () => {
    const sourceDir = join(tempDir, 'bare-input');
    await mkdir(sourceDir, { recursive: true });

    const md = ['# Folder Test', '', '![My Image](test-image.png)', '', 'Text content.'].join('\n');

    const markdownPath = join(sourceDir, 'article.md');
    await writeFile(markdownPath, md);
    await writeFile(join(sourceDir, 'test-image.png'), TEST_PNG);

    const outDir = join(tempDir, 'folder-html-out');
    await mkdir(outDir, { recursive: true });

    const { stderr } = await runCli('convert', markdownPath, '-d', outDir, '-f', 'html');
    expect(stderr).to.include('Done.');

    const htmlPath = join(outDir, 'article.html');
    const html = await readFile(htmlPath, 'utf-8');

    // Image should be embedded
    expect(html).to.include('data:image/png;base64,');
    expect(html).to.include('test-image.png');
  });
});
