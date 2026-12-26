import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimOutputDir, clearOutputDir } from '../scripts/outputDir';

describe('script output folders', () => {
  let root: string;
  const file = (...parts: string[]) => path.join(root, ...parts);
  const write = (name: string) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), 'x');
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'squisq-output-dir-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('never clears a folder it did not make', () => {
    write('docs/guide.md');
    for (const dir of [root, file('docs')]) {
      expect(() => clearOutputDir(dir)).toThrow(/Refusing to write/);
      expect(() => claimOutputDir(dir)).toThrow(/Refusing to write/);
    }
    expect(fs.readdirSync(root)).toEqual(['docs']);
    expect(fs.readdirSync(file('docs'))).toEqual(['guide.md']);
  });

  it('makes a new folder, and clears it on the next run', () => {
    clearOutputDir(file('out', 'latest'));
    write('out/latest/old.png');
    clearOutputDir(file('out', 'latest'));
    expect(fs.existsSync(file('out', 'latest', 'old.png'))).toBe(false);
  });

  it("clears a script's own default folder from before it was marked", () => {
    write('latest/old.png');
    clearOutputDir(file('latest'), file('latest'));
    expect(fs.existsSync(file('latest', 'old.png'))).toBe(false);
  });
});
