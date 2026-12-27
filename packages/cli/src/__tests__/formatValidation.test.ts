/**
 * Regression: `--formats` typos were warn-and-continue with exit 0.
 *
 * `squisq convert doc.md -f docx,pfd` warned about `pfd`, produced only the
 * DOCX, and exited 0. In CI that is indistinguishable from success — the
 * missing PDF goes unnoticed until someone looks for the artifact.
 */

import { describe, it } from 'mocha';
import { expect } from 'chai';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { suggestId } from '../util/suggestId.js';
import { FIXTURE_MD, runCliAllowError, useTempDir } from './helpers.js';

describe('--formats validation', () => {
  let tempDir: string;

  useTempDir('squisq-fmt-', (path) => (tempDir = path));

  it('fails hard on a typo instead of warning and exiting 0', async () => {
    const result = await runCliAllowError('convert', FIXTURE_MD, '-d', tempDir, '-f', 'docx,pfd');

    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('Unknown format');
    expect(result.stderr).to.contain('pfd');
  });

  it('suggests the intended format for a near-miss typo', async () => {
    const result = await runCliAllowError('convert', FIXTURE_MD, '-d', tempDir, '-f', 'docx,pfd');
    expect(result.stderr).to.contain('did you mean "pdf"');
  });

  it('produces nothing at all when one id is bad', async () => {
    await runCliAllowError('convert', FIXTURE_MD, '-d', tempDir, '-f', 'docx,pfd');
    // The bug: the DOCX was produced and the run "succeeded" without the PDF.
    expect(existsSync(join(tempDir, 'test.docx'))).to.equal(false);
  });

  it('lists the valid ids', async () => {
    const result = await runCliAllowError('convert', FIXTURE_MD, '-d', tempDir, '-f', 'pfd');
    expect(result.stderr).to.contain('Valid:');
    expect(result.stderr).to.contain('docx');
    expect(result.stderr).to.contain('pdf');
  });

  it('reports every unknown id at once', async () => {
    const result = await runCliAllowError(
      'convert',
      FIXTURE_MD,
      '-d',
      tempDir,
      '-f',
      'docx,pfd,epubb',
    );
    expect(result.stderr).to.contain('Unknown formats');
    expect(result.stderr).to.contain('pfd');
    expect(result.stderr).to.contain('epubb');
  });

  it('errors when --formats is entirely unknown', async () => {
    const result = await runCliAllowError('convert', FIXTURE_MD, '--formats', 'bogus');
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('Unknown format');
  });

  it('errors on an empty --formats value', async () => {
    const result = await runCliAllowError('convert', FIXTURE_MD, '-d', tempDir, '-f', ',');
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('No formats specified');
  });

  it('still accepts a list of valid ids', async () => {
    const result = await runCliAllowError('convert', FIXTURE_MD, '-d', tempDir, '-f', 'docx');
    expect(result.exitCode).to.equal(0);
    expect(existsSync(join(tempDir, 'test.docx'))).to.equal(true);
  });
});

describe('suggestId', () => {
  const formats = [
    'md',
    'docx',
    'pptx',
    'pdf',
    'html',
    'htmlzip',
    'epub',
    'dbk',
    'mp4',
    'gif',
    'png',
  ];

  it('catches a transposition', () => {
    expect(suggestId('pfd', formats)).to.equal('pdf');
  });

  it('catches a doubled character', () => {
    expect(suggestId('epubb', formats)).to.equal('epub');
  });

  it('catches a missing character', () => {
    expect(suggestId('docs', formats)).to.equal('docx');
  });

  it('declines to guess for wholly unrelated input', () => {
    expect(suggestId('quicktime', formats)).to.equal(null);
  });
});
