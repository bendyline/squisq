import { afterEach, beforeEach, describe, it } from 'mocha';
import { expect } from 'chai';
import { mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeWholeFile } from '../util/wholeFile.js';

describe('writeWholeFile', () => {
  let dir: string;
  const encode = (path: string): Promise<void> => writeFile(path, 'new');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'squisq-whole-file-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('replaces an output that another program has open', async () => {
    const output = join(dir, 'talk.mp4');
    await writeFile(output, 'old');
    const reader = await open(output, 'r');
    try {
      await writeWholeFile(output, encode);
    } finally {
      await reader.close();
    }
    expect(await readFile(output, 'utf8')).to.equal('new');
    expect(await readdir(dir)).to.deep.equal(['talk.mp4']);
  });

  it('keeps a finished file that cannot get its name, and says where it is', async () => {
    const output = join(dir, 'talk.mp4');
    await mkdir(output);
    let message = '';
    await writeWholeFile(output, encode).catch((err: Error) => {
      message = err.message;
    });
    const kept = (await readdir(dir)).find((name) => name.includes('.partial-')) ?? '';
    expect(await readFile(join(dir, kept), 'utf8')).to.equal('new');
    expect(message).to.contain(join(dir, kept));
  });
});
