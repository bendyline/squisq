/**
 * The fonts squisq-formats embeds in exports travel as font files, which its
 * code loads by `new URL('./fonts/…', import.meta.url)`; every such URL must
 * name a file the package publishes.
 *
 * They used to travel as base64 in JavaScript, where runs of random-looking
 * text read to credential scanners as leaked keys: the Visual Studio
 * Marketplace refused an extension that bundled them (an AWS access key and
 * a Google API key, both really font data). No published JavaScript may carry
 * text of those shapes.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { loadPublicPackages } from './_packages';

function javaScriptFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return javaScriptFiles(path);
    return /\.(?:js|mjs|cjs)$/.test(entry.name) ? [path] : [];
  });
}

const FONT_URL = /new URL\(\s*["'](\.\/fonts\/[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g;

/** The longest run of base64 characters (a loop: a regex overflows on megabytes of it). */
function longestBase64Run(source: string): number {
  let longest = 0;
  let run = 0;
  for (let index = 0; index < source.length; index++) {
    const code = source.charCodeAt(index);
    const base64 =
      (code >= 65 && code <= 90) || // A-Z
      (code >= 97 && code <= 122) || // a-z
      (code >= 48 && code <= 57) || // 0-9
      code === 43 || // +
      code === 47; // /
    run = base64 ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  return longest;
}

/** Shapes that common credential scanners flag. */
const CREDENTIAL_SHAPES: [string, RegExp][] = [
  ['AWS access key ID', /(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}/],
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
];

describe('@bendyline/squisq-formats bundled fonts', () => {
  const formats = loadPublicPackages().find((p) => p.name === '@bendyline/squisq-formats')!;

  it('publishes every font its built code loads', () => {
    const named: string[] = [];
    const missing: string[] = [];
    for (const file of javaScriptFiles(formats.dist)) {
      for (const [, path] of readFileSync(file, 'utf8').matchAll(FONT_URL)) {
        const font = resolve(dirname(file), path!);
        named.push(relative(formats.dist, font));
        if (!existsSync(font)) missing.push(`${relative(formats.dist, file)} → ${path}`);
      }
    }
    expect(named.length, 'no built code loads a font — run `npm run build` first').toBeGreaterThan(
      0,
    );
    expect(missing).toEqual([]);
  });

  it('ships the fonts as files, not as encoded text', () => {
    for (const file of javaScriptFiles(formats.dist)) {
      const run = longestBase64Run(readFileSync(file, 'utf8'));
      expect(run, relative(formats.dist, file)).toBeLessThan(100_000);
    }
  });
});

describe('published JavaScript', () => {
  for (const pkg of loadPublicPackages()) {
    it(`${pkg.name} carries no text a credential scanner reads as a secret`, () => {
      const found: string[] = [];
      for (const file of javaScriptFiles(pkg.dist)) {
        const source = readFileSync(file, 'utf8');
        for (const [shape, pattern] of CREDENTIAL_SHAPES) {
          if (pattern.test(source)) found.push(`${relative(pkg.dist, file)}: ${shape}`);
        }
      }
      expect(found).toEqual([]);
    });
  }
});
