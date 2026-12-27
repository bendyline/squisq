import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './_packages';
import { reachableFiles } from './_reachable';

function packageJson(packageDir: string): {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
} {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'packages', packageDir, 'package.json'), 'utf8'),
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
}

/** Every package the built root entry imports, its shared chunks included. */
function importedPackages(packageDir: string): string[] {
  const dir = resolve(REPO_ROOT, 'packages', packageDir);
  const { bare } = reachableFiles(resolve(dir, 'dist/index.js'), dir);
  return bare.map((edge) => edge.split(' → ')[1]!);
}

describe('legacy browser dependencies are isolated from consumers', () => {
  it('bundles mp4-muxer without publishing its conflicting DOM type dependencies', () => {
    const manifest = packageJson('video-react');

    expect(manifest.dependencies).not.toHaveProperty('mp4-muxer');
    expect(manifest.devDependencies).toHaveProperty('mp4-muxer');
    expect(importedPackages('video-react')).not.toContain('mp4-muxer');
  });

  it('bundles the Monaco React adapter without publishing its mandatory Monaco peer', () => {
    const manifest = packageJson('editor-react');
    const imported = importedPackages('editor-react');

    expect(manifest.dependencies).not.toHaveProperty('@monaco-editor/react');
    expect(manifest.devDependencies).toHaveProperty('@monaco-editor/react');
    expect(imported).not.toContain('@monaco-editor/react');
    expect(imported).not.toContain('@monaco-editor/loader');
  });
});
