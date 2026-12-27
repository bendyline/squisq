/**
 * Installing squisq must not install KaTeX. `remark-math` and
 * `micromark-extension-math` ask for a range of it (`^0.16`) that has no fix
 * for GHSA-238p-pmpm-9mq7, so an app cannot get rid of the `npm audit` warning
 * itself. Core bundles the tokenizer instead: core/src/markdown/remarkMath.ts.
 *
 * Mermaid brings a fixed KaTeX of its own, which is fine.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPublicPackages } from './_packages';

const BRINGS_KATEX = ['katex', 'micromark-extension-math', 'remark-math', 'rehype-katex'];

describe('math without KaTeX', () => {
  const packages = loadPublicPackages();

  it.each(packages.map((pkg) => [pkg.name, pkg] as const))(
    '%s depends on nothing that brings it',
    (_name, { dir }) => {
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<
        string,
        Record<string, string> | undefined
      >;
      const installed = { ...manifest.dependencies, ...manifest.optionalDependencies };
      expect(BRINGS_KATEX.filter((name) => name in installed)).toEqual([]);
    },
  );

  it('core bundles the math tokenizer without it', () => {
    const { dist } = packages.find((pkg) => pkg.name === '@bendyline/squisq')!;
    const files = readdirSync(dist, { recursive: true, encoding: 'utf8' }).filter((file) =>
      /\.(?:js|d\.ts)$/.test(file),
    );
    expect(files.length).toBeGreaterThan(0);
    const referring = files.filter((file) =>
      /\bkatex\b|['"]micromark-extension-math['"]/i.test(readFileSync(join(dist, file), 'utf8')),
    );
    expect(referring).toEqual([]);
  });
});
