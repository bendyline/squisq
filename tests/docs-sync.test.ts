import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

/**
 * AGENTS.md is the canonical agent-guidance file, at the repo root and in every
 * package; the CLAUDE.md beside it must be a byte-for-byte compatibility copy
 * for tools that read that filename. This test fails on drift so the two can't
 * silently diverge — they have before. To update: edit AGENTS.md, then
 * `cp AGENTS.md CLAUDE.md` in the same folder.
 *
 * The root file is only an index to the package and topic files, so it must
 * also link every one of them: an unlisted file is one no session opens.
 */
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string) => readFileSync(resolve(repoRoot, path), 'utf8');

const packageDirs = readdirSync(resolve(repoRoot, 'packages'))
  .map((name) => `packages/${name}`)
  .filter((dir) => existsSync(resolve(repoRoot, dir, 'package.json')));
const topicFiles = readdirSync(resolve(repoRoot, 'docs/agents'))
  .filter((name) => name.endsWith('.md'))
  .map((name) => `docs/agents/${name}`);

describe('agent-guidance docs stay in sync', () => {
  it.each(['.', ...packageDirs])('%s: CLAUDE.md is identical to AGENTS.md', (dir) => {
    expect(
      read(`${dir}/CLAUDE.md`),
      `${dir}/CLAUDE.md has drifted from AGENTS.md — run \`cp AGENTS.md CLAUDE.md\` in ${dir}`,
    ).toBe(read(`${dir}/AGENTS.md`));
  });

  it('the root AGENTS.md links every package and topic file', () => {
    const root = read('AGENTS.md');
    const files = [...packageDirs.map((dir) => `${dir}/AGENTS.md`), ...topicFiles];
    expect(files.filter((file) => !root.includes(`](${file})`))).toEqual([]);
  });

  it('relative links in the guidance files resolve', () => {
    const broken: string[] = [];
    for (const file of [
      'AGENTS.md',
      ...packageDirs.map((dir) => `${dir}/AGENTS.md`),
      ...topicFiles,
    ]) {
      // Code spans hold Markdown examples, not links.
      const text = read(file)
        .replace(/^```[\s\S]*?^```/gm, '')
        .replace(/(?<!\[)(`+)(?!`).*?\1/g, '');
      for (const [, target] of text.matchAll(/\]\(([^)#\s]+)[^)]*\)/g)) {
        if (/^[a-z]+:/i.test(target)) continue;
        if (!existsSync(resolve(repoRoot, dirname(file), target)))
          broken.push(`${file}: ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });
});
