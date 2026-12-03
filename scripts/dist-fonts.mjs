/**
 * The fonts `@bendyline/squisq-formats` loads at run time
 * (src/assets/fontFiles.ts) are font files, which tsup does not copy: its code
 * names them as `new URL('./fonts/…', import.meta.url)`, relative to whichever
 * chunk that code lands in.
 *
 * `copyDistFonts` copies src/assets/fonts into dist/fonts; the formats tsup
 * config runs it after every build, watch rebuilds included.
 *
 * `node scripts/dist-fonts.mjs <packageDir> --check`, run at the end of the
 * formats build, fails unless every `new URL('./fonts/…')` in the built code
 * names a file that exists beside it, and every copied font is named by one.
 * A chunk that moved into a subfolder, or a renamed font, would otherwise
 * ship a package whose fonts 404 only when someone exports CJK text or icons.
 */

import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const FONT_FILE = /\.(?:ttf|otf)$/;
const FONT_URL = /new URL\(\s*["'](\.\/fonts\/[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g;

export async function copyDistFonts(packageDir) {
  const from = path.join(packageDir, 'src', 'assets', 'fonts');
  const to = path.join(packageDir, 'dist', 'fonts');
  await mkdir(to, { recursive: true });
  const fonts = (await readdir(from)).filter((name) => FONT_FILE.test(name));
  await Promise.all(fonts.map((name) => copyFile(path.join(from, name), path.join(to, name))));
  return fonts;
}

async function javaScriptFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await javaScriptFiles(file)));
    else if (entry.name.endsWith('.js')) files.push(file);
  }
  return files;
}

export async function checkDistFonts(packageDir) {
  const dist = path.join(packageDir, 'dist');
  const problems = [];
  const named = new Set();
  for (const file of await javaScriptFiles(dist)) {
    const source = await readFile(file, 'utf8');
    for (const [, relative] of source.matchAll(FONT_URL)) {
      const font = path.resolve(path.dirname(file), relative);
      named.add(font);
      if (!existsSync(font)) {
        problems.push(`${path.relative(dist, file)} names ${relative}, which is not in dist.`);
      }
    }
  }
  if (named.size === 0) {
    problems.push('No built code names a font as new URL("./fonts/…", import.meta.url).');
  }
  const fontsDir = path.join(dist, 'fonts');
  const copied = existsSync(fontsDir) ? await readdir(fontsDir) : [];
  for (const name of copied.filter((n) => FONT_FILE.test(n))) {
    if (!named.has(path.join(fontsDir, name))) {
      problems.push(`dist/fonts/${name} is copied but no built code loads it.`);
    }
  }
  return problems;
}

if (process.argv[1] && url.pathToFileURL(process.argv[1]).href === import.meta.url) {
  const packageDir = path.resolve(process.argv[2] ?? '.');
  if (process.argv.includes('--check')) {
    const problems = await checkDistFonts(packageDir);
    if (problems.length > 0) {
      console.error(`Bundled fonts are broken in ${packageDir}:\n  ${problems.join('\n  ')}`);
      process.exit(1);
    }
  } else {
    await copyDistFonts(packageDir);
  }
}
