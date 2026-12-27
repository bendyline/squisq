/**
 * transform command integration tests
 *
 * Exercises `squisq transform` against the built CLI: stdout piping,
 * ordered --ops application, --width, -o with the overwrite guard,
 * --in-place, and exit codes for bad input/ops.
 */

import { describe, it } from 'mocha';
import { expect } from 'chai';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { runTransform } from '../commands/transform.js';
import { runCliAllowError as runCli, useTempDir } from './helpers.js';

const WRAPPED_DOC = '# Title\n\nHello wrapped\nworld of text.\n';
const UNWRAPPED_BODY = 'Hello wrapped world of text.';

describe('transform command', () => {
  let tempDir: string;

  useTempDir('squisq-transform-', (path) => (tempDir = path));

  async function writeDoc(content: string, name = 'doc.md'): Promise<string> {
    const p = join(tempDir, name);
    await writeFile(p, content, 'utf-8');
    return p;
  }

  it('writes the transformed markdown to stdout by default', async () => {
    const mdPath = await writeDoc(WRAPPED_DOC);
    const result = await runCli('transform', mdPath, '--ops', 'unwrap');
    expect(result.exitCode).to.equal(0);
    expect(result.stdout).to.equal(`# Title\n\n${UNWRAPPED_BODY}\n`);
    expect(result.stderr).to.contain('✓ unwrap');
  });

  it('condenses imported tables through the CLI without changing their data', async () => {
    const mdPath = await writeDoc(
      '| Header             |\n| ------------------ |\n| A fact[^n]         |\n\n[^n]: Source attribution.\n',
    );
    const result = await runCli('transform', mdPath, '--ops', 'cleanup,condense');
    expect(result.exitCode).to.equal(0);
    expect(result.stdout).to.equal(
      '| Header |\n| --- |\n| A fact[^n] |\n\n[^n]: Source attribution.\n',
    );
    expect(result.stderr).to.contain('condense');
  });

  it('applies ops in order and reports per-op status', async () => {
    const mdPath = await writeDoc('* item one\n* item two\n');
    const result = await runCli('transform', mdPath, '--ops', 'unwrap,cleanup');
    expect(result.exitCode).to.equal(0);
    expect(result.stdout).to.equal('- item one\n- item two\n');
    expect(result.stderr).to.contain('unwrap (no changes)');
    expect(result.stderr).to.contain('cleanup');
  });

  it('wraps at the requested --width', async () => {
    const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    const mdPath = await writeDoc(`${words}\n`);
    const result = await runCli('transform', mdPath, '--ops', 'wrap', '--width', '40');
    expect(result.exitCode).to.equal(0);
    const lines = result.stdout.trimEnd().split('\n');
    expect(lines.length).to.be.greaterThan(1);
    for (const line of lines) expect(line.length).to.be.at.most(40);
  });

  it('rejects partially numeric, fractional, and out-of-range widths', async () => {
    const mdPath = await writeDoc(WRAPPED_DOC);
    for (const width of ['40junk', '40.5', '19', '501', '-40']) {
      const result = await runCli('transform', mdPath, '--ops', 'wrap', '--width', width);
      expect(result.exitCode, width).to.equal(1);
      expect(result.stderr, width).to.contain('--width must be an integer between 20 and 500');
      expect(result.stdout, width).to.equal('');
    }
  });

  it('rejects unknown ops with a helpful error', async () => {
    const mdPath = await writeDoc(WRAPPED_DOC);
    const result = await runCli('transform', mdPath, '--ops', 'unwrap,frobnicate');
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('unknown transform "frobnicate"');
    expect(result.stderr).to.contain('unwrap, wrap, cleanup');
    expect(result.stdout).to.equal('');
  });

  it('exits 2 for an unreadable input file', async () => {
    const result = await runCli('transform', join(tempDir, 'missing.md'), '--ops', 'unwrap');
    expect(result.exitCode).to.equal(2);
    expect(result.stderr).to.contain('could not read input');
  });

  it('writes to -o and refuses to overwrite without --overwrite', async () => {
    const mdPath = await writeDoc(WRAPPED_DOC);
    const outPath = join(tempDir, 'out.md');

    const first = await runCli('transform', mdPath, '--ops', 'unwrap', '-o', outPath);
    expect(first.exitCode).to.equal(0);
    expect(await readFile(outPath, 'utf-8')).to.equal(`# Title\n\n${UNWRAPPED_BODY}\n`);
    expect(first.stdout).to.equal('');

    const second = await runCli('transform', mdPath, '--ops', 'unwrap', '-o', outPath);
    expect(second.exitCode).to.equal(1);
    expect(second.stderr).to.contain('already exist');

    const third = await runCli(
      'transform',
      mdPath,
      '--ops',
      'unwrap',
      '-o',
      outPath,
      '--overwrite',
    );
    expect(third.exitCode).to.equal(0);
  });

  it('rewrites the input with --in-place', async () => {
    const mdPath = await writeDoc(WRAPPED_DOC);
    const result = await runCli('transform', mdPath, '--ops', 'unwrap', '--in-place');
    expect(result.exitCode).to.equal(0);
    expect(await readFile(mdPath, 'utf-8')).to.equal(`# Title\n\n${UNWRAPPED_BODY}\n`);
    expect(result.stdout).to.equal('');
  });

  it('leaves a file that is not UTF-8 text untouched with --in-place', async () => {
    const opts = { ops: 'cleanup', width: '80', inPlace: true };
    const latin1 = Buffer.from('# Caf\u00e9\n\nR\u00e9sum\u00e9\n', 'latin1');
    const zip = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(16), Buffer.from('word')]);
    for (const bytes of [latin1, zip]) {
      const file = join(tempDir, 'not-utf8.md');
      await writeFile(file, bytes);
      expect(await runTransform(file, opts)).to.equal(2);
      expect((await readFile(file)).equals(bytes)).to.equal(true);
    }

    const marked = join(tempDir, 'marked.md');
    await writeFile(marked, '\uFEFF---\ntitle: A\n---\n\n* one\n');
    expect(await runTransform(marked, opts)).to.equal(0);
    expect(await readFile(marked, 'utf8')).to.equal('\uFEFF---\ntitle: A\n---\n\n- one\n');
  });

  it('refuses -o together with --in-place', async () => {
    const mdPath = await writeDoc(WRAPPED_DOC);
    const result = await runCli(
      'transform',
      mdPath,
      '--ops',
      'unwrap',
      '-o',
      join(tempDir, 'x.md'),
      '--in-place',
    );
    expect(result.exitCode).to.not.equal(0);
    expect(result.stderr.toLowerCase()).to.contain('cannot be used with');
  });

  it('preserves frontmatter and code fences through cleanup', async () => {
    const doc = '---\n# note\ntitle: T\n---\n\n```\ncode  stays\n```\n\n* item\n';
    const mdPath = await writeDoc(doc);
    const result = await runCli('transform', mdPath, '--ops', 'cleanup');
    expect(result.exitCode).to.equal(0);
    expect(result.stdout).to.contain('---\n# note\ntitle: T\n---\n');
    expect(result.stdout).to.contain('```\ncode  stays\n```');
    expect(result.stdout).to.contain('- item');
  });
});
