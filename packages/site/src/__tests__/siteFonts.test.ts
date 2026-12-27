import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AVAILABLE_FONT_STACKS } from '@bendyline/squisq/schemas';
import { describe, expect, it } from 'vitest';

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('self-hosted fonts', () => {
  const css = readFileSync(path.join(siteDir, 'public/fonts/fonts.css'), 'utf8');
  const hosted = new Set([...css.matchAll(/font-family: '([^']+)'/g)].map((match) => match[1]));

  it('hosts a face for every curated font stack', () => {
    const curated = AVAILABLE_FONT_STACKS.flatMap((stack) => stack.googleFontFamily ?? []);
    expect(curated.filter((family) => !hosted.has(family))).toEqual([]);
  });

  it('ships every file it names and credits every family', () => {
    const files = [...css.matchAll(/url\('([^']+)'\)/g)].map((match) => match[1]);
    expect(files.filter((file) => !existsSync(path.join(siteDir, 'public', file)))).toEqual([]);

    const notice = readFileSync(path.join(siteDir, '../../NOTICE.md'), 'utf8');
    expect([...hosted].filter((family) => !notice.includes(`\n| ${family} `))).toEqual([]);
  });
});
