/**
 * Regression: no even-dimension validation anywhere in the H.264 pipeline.
 *
 * `squisq video doc.md --width 851` used to launch a browser, capture every
 * frame — minutes of work — and only then die inside libx264 with "width not
 * divisible by 2", wrapped as an opaque "ffmpeg failed: …".
 *
 * Policy: reject, never round. Width/height are explicit user intent; silently
 * shipping 850 when 851 was asked for corrupts aspect-ratio-sensitive pipelines
 * invisibly. The rejection now happens before the document is even read.
 */

import { describe, it } from 'mocha';
import { expect } from 'chai';
import { join } from 'node:path';
import { FIXTURE_MD, runCliAllowError, useTempDir } from './helpers.js';

describe('video dimension validation', () => {
  let tempDir: string;

  useTempDir('squisq-dims-', (path) => (tempDir = path));

  it('rejects an odd --width for MP4', async () => {
    const result = await runCliAllowError(
      'video',
      FIXTURE_MD,
      '-o',
      join(tempDir, 'out.mp4'),
      '--width',
      '851',
    );
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('Video width must be an even number of pixels');
    expect(result.stderr).to.contain('851');
    expect(result.stderr).to.contain('Use 850 or 852');
    // Refused before the document is read: failing after a long capture was the bug.
    expect(result.stderr).to.not.contain('Reading:');
  });

  it('rejects an odd --height for MP4', async () => {
    const result = await runCliAllowError(
      'video',
      FIXTURE_MD,
      '-o',
      join(tempDir, 'out.mp4'),
      '--height',
      '1081',
    );
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('Video height must be an even number of pixels');
  });

  it('rejects a non-numeric --width as a positive-integer problem', async () => {
    const result = await runCliAllowError(
      'video',
      FIXTURE_MD,
      '-o',
      join(tempDir, 'out.mp4'),
      '--width',
      'wide',
    );
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('Video width must be a positive integer');
  });

  it('rejects fractional and partially numeric dimensions before reading input', async () => {
    for (const value of ['320.9', '320px']) {
      const result = await runCliAllowError(
        'video',
        FIXTURE_MD,
        '-o',
        join(tempDir, `out-${value.replace('.', '-')}.mp4`),
        '--width',
        value,
      );
      expect(result.exitCode).to.equal(1);
      expect(result.stderr).to.contain('Video width must be a positive integer');
      expect(result.stderr).to.not.contain('Reading:');
    }
  });

  it('rejects a zero --width', async () => {
    const result = await runCliAllowError(
      'video',
      FIXTURE_MD,
      '-o',
      join(tempDir, 'out.mp4'),
      '--width',
      '0',
    );
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('Video width must be a positive integer');
  });

  /**
   * One rule for both formats. Native GIF could technically encode odd sizes,
   * but browser GIF export muxes an H.264 intermediate and cannot — a dimension
   * rule that silently depends on output format and runtime is worse than one
   * the user learns once.
   */
  it('applies the same even rule to GIF output', async () => {
    const result = await runCliAllowError(
      'video',
      FIXTURE_MD,
      '-o',
      join(tempDir, 'out.gif'),
      '--width',
      '851',
    );
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('even number of pixels');
    expect(result.stderr).to.not.contain('Reading:');
  });

  it('rejects a nonsensical GIF dimension', async () => {
    const result = await runCliAllowError(
      'video',
      FIXTURE_MD,
      '-o',
      join(tempDir, 'out.gif'),
      '--width',
      '-4',
    );
    expect(result.exitCode).to.equal(1);
    expect(result.stderr).to.contain('Video width must be a positive integer');
  });

  // The accepting case is covered as a unit test in
  // packages/video/src/__tests__/types.test.ts — exercising it here would mean a
  // real Playwright capture + FFmpeg encode for every run.
});
