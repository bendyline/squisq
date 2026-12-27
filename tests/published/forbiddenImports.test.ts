/**
 * Guard against accidental top-level static imports of
 * "heavy" dependencies in a package's public barrel `dist/index.js`
 * and the chunks that load along with it.
 *
 * The exact bug class this catches: someone writes
 * `import * as monaco from 'monaco-editor'` in any source file that
 * the barrel re-exports, and now every consumer of the package —
 * even one that only imports a type — pays for monaco's resolution
 * and (in strict ESM resolvers like Vite's import-analysis) chokes
 * on its malformed `package.json`.
 *
 * The allowlist exists because a package may legitimately have a heavy
 * dep at the top (e.g., `squisq-video` re-exports `fetchFile` from
 * `@ffmpeg/util`).
 */

import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { loadPublicPackages } from './_packages';
import { reachableFiles } from './_reachable';

/**
 * Dependencies large enough that an accidental static import in a
 * "light" barrel would silently degrade every downstream consumer.
 * Add to this list when a new heavyweight peer enters the codebase.
 */
const HEAVY_DEPS = [
  'monaco-editor',
  '@ffmpeg/ffmpeg',
  '@ffmpeg/util',
  'pdfjs-dist',
  'html2canvas',
  // Optional peer for the proofing feature — reached only through a
  // dynamic import('harper.js') inside the /proofing entry.
  'harper.js',
] as const;

/**
 * The heavy deps a package's root entry loads statically; a package
 * that is not listed loads none.
 *
 * Keep this map tight — every entry here represents a deliberate
 * "yes, every consumer of this package pays this cost" decision.
 */
const ALLOWED_HEAVY: Record<string, readonly string[]> = {
  // The FFmpeg runtime is intentionally lazy: timeline/render helpers should
  // not pull the encoder into ordinary consumers. `fetchFile` remains a small
  // compatibility re-export from the video package.
  '@bendyline/squisq-video': ['@ffmpeg/util'],
};

it.each(loadPublicPackages())(
  '$name loads no heavy dependency but the allowed ones',
  ({ name, dir, dist }) => {
    const { bare } = reachableFiles(resolve(dist, 'index.js'), dir, { isStaticOnly: true });
    const importsOf = (dep: string) =>
      bare.filter((edge) => `${edge.split(' → ')[1]}/`.startsWith(`${dep}/`));

    expect(
      HEAVY_DEPS.filter((dep) => importsOf(dep).length > 0),
      `Lazy-load heavy deps (see useMonacoLoader for the pattern) or, if intentional, add them ` +
        `to ALLOWED_HEAVY['${name}'] in this file. Found:\n${HEAVY_DEPS.flatMap(importsOf).join('\n')}`,
    ).toEqual(ALLOWED_HEAVY[name] ?? []);
  },
);
