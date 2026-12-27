import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, workspaceSourceAliases } from '../scripts/harness-server';

/** Every specifier a package's or folder's source files import, statically or on demand. */
function importedSpecifiers(dir: string): string[] {
  return readdirSync(path.join(REPO_ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
    .flatMap((file) => {
      const source = readFileSync(path.join(REPO_ROOT, dir, file), 'utf8');
      return [
        ...source.matchAll(/(?:^(?:import|export|\} from).*?|import\()'(@bendyline\/[^']+)'/gm),
      ];
    })
    .map((match) => match[1]);
}

describe('visual-review harness aliases', () => {
  it('draw core, graph, react and the editor from source, never from a stale build', () => {
    const aliases = workspaceSourceAliases();
    const specifiers = [
      ...importedSpecifiers('packages/site/src/crossBrowser'),
      ...importedSpecifiers('packages/editor-react/src'),
      ...importedSpecifiers('packages/react/src'),
    ];
    const built = [...new Set(specifiers)].filter(
      (specifier) =>
        /^@bendyline\/squisq(?:-graph|-react|-editor-react)?(?:\/|$)/.test(specifier) &&
        !aliases.some(({ find }) => find.test(specifier)),
    );
    expect(built).toEqual([]);
    expect(aliases.filter(({ replacement }) => !existsSync(replacement))).toEqual([]);
  });
});
