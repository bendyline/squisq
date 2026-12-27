/** Self-skipping native runs of the `video` command: what its options and the document's settings make. */
import { before, describe, it } from 'mocha';
import { expect } from 'chai';
import { Command } from 'commander';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { registerVideoCommand } from '../commands/video.js';
import { requireNativeTools, useTempDir } from './helpers.js';

describe('native video command', function () {
  this.timeout(180_000);
  let dir = '';

  before(async function () {
    await requireNativeTools(this, 'chromium', 'ffmpeg');
  });
  useTempDir('squisq-video-command-', (path) => (dir = path));

  /** Run `squisq video` in this process; returns what it printed. */
  async function video(markdown: string, output: string, ...flags: string[]): Promise<string> {
    const input = join(dir, 'story.md');
    await writeFile(input, markdown);
    const printed: string[] = [];
    const log = console.error;
    console.error = (...parts: unknown[]) => void printed.push(parts.join(' '));
    try {
      const program = new Command().exitOverride();
      registerVideoCommand(program);
      await program.parseAsync(
        ['video', input, join(dir, output), '--width', '160', '--height', '90', ...flags],
        { from: 'user' },
      );
    } finally {
      console.error = log;
    }
    const text = printed.join('\n');
    expect(process.exitCode, text).to.equal(undefined);
    return text;
  }

  const story = (frontmatter: string) =>
    `---\ntitle: Harbor\n${frontmatter}\n---\n\n` +
    '# Tides {[duration=10]}\n\nHigh water.\n\n# Boats {[duration=10]}\n\nLow water.\n';

  for (const [name, frontmatter, flags, seconds, boats] of [
    ['the usual cover', '', [], 22, '0:12'],
    ['a longer cover', 'squisq-cover-duration: 4', [], 24, '0:14'],
    ['a cover over the story', 'squisq-cover-playback: overlay', [], 20, '0:10'],
    ['no cover', 'squisq-cover-slide: false', [], 20, '0:10'],
    ['the flag', 'squisq-cover-duration: 4', ['--cover-preroll', '1'], 21, '0:11'],
  ] as const) {
    it(`times the story and its chapters behind ${name}`, async () => {
      const chaptersFile = join(dir, 'chapters.txt');
      const printed = await video(
        story(frontmatter),
        'story.mp4',
        '--fps',
        '1',
        '--chapters-file',
        chaptersFile,
        ...flags,
      );
      expect(printed).to.contain(`(${seconds.toFixed(1)}s, ${seconds} frames)`);
      expect(await readFile(chaptersFile, 'utf8')).to.equal(`0:00 Tides\n${boats} Boats\n`);
    });
  }

  it('leaves no half-written file when Ctrl+C stops it', async () => {
    // Mocha listens for the signal too, so only the command's own listener gets it.
    const others = new Set(process.listeners('SIGINT'));
    const input = join(dir, 'story.md');
    await writeFile(input, story(''));
    const printed: string[] = [];
    const log = console.error;
    console.error = (...parts: unknown[]) => void printed.push(parts.join(' '));
    try {
      const program = new Command().exitOverride();
      registerVideoCommand(program);
      const run = program.parseAsync(
        ['video', input, join(dir, 'story.mp4'), '--width', '160', '--height', '90'],
        { from: 'user' },
      );
      while (!(await readdir(dir)).some((name) => name.includes('.partial-'))) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      for (const listener of process.listeners('SIGINT'))
        if (!others.has(listener)) listener('SIGINT');
      await run;
      expect(process.exitCode).to.equal(130);
    } finally {
      console.error = log;
      process.exitCode = undefined;
    }
    expect(printed[printed.length - 1]).to.equal('Error: Cancelled; no video was written.');
    expect(await readdir(dir)).to.deep.equal(['story.md']);
    expect(process.listeners('SIGINT')).to.have.lengthOf(others.size);
  });

  it('warns about pictures and a data table it cannot draw', async () => {
    await writeFile(join(dir, 'sales.xlsx'), 'not a workbook');
    const printed = await video(
      '# Sales {[dataTable src=sales.xlsx duration=1]}\n\n![Chart](chrat.png) ![Map](https://tiles.example.test/map.png)\n',
      'sales.gif',
      '--fps',
      '1',
    );
    expect(printed).to.contain('chrat.png').and.to.contain('sales.xlsx');
    expect(printed).to.contain('left out: tiles.example.test');
  });
});
