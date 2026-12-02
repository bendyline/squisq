/**
 * Copy the fonts the PDF writer falls back to for characters the 14 standard
 * PDF fonts cannot encode into packages/formats/src/assets/fonts:
 *
 * - DejaVu Sans, Bold and Mono — Greek, Cyrillic, Vietnamese, arrows, math,
 *   box drawing and common symbols;
 * - Noto Emoji (monochrome) — emoji, including ZWJ sequences, flags and
 *   keycaps;
 * - Noto Sans SC — Chinese, plus the kana and kanji Japanese needs;
 * - Noto Sans KR — Korean.
 *
 * The fonts come unmodified from pinned devDependencies, whose licenses the
 * formats build copies into THIRD_PARTY_LICENSES.txt. They ship as font files
 * beside the code that loads them (src/assets/fontFiles.ts), never as base64
 * in JavaScript: encoded font data is megabytes of random-looking text, which
 * credential scanners misread (a run that happens to read `AIza…` looks like
 * a Google API key) and which costs a third more bytes. The Font Awesome
 * faces in the same folder are checked in directly (see its README).
 *
 * Run from the repository root after changing a pinned font version.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import url from 'node:url';

const repoRoot = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const formatsDir = path.join(repoRoot, 'packages', 'formats');
const require = createRequire(path.join(formatsDir, 'package.json'));
const fontsDir = path.join(formatsDir, 'src', 'assets', 'fonts');

function packageDir(name) {
  return path.dirname(require.resolve(`${name}/package.json`));
}

/** [target file name, source package, path inside the package] */
const fonts = [
  ['DejaVuSans.ttf', 'dejavu-fonts-ttf', ['ttf', 'DejaVuSans.ttf']],
  ['DejaVuSans-Bold.ttf', 'dejavu-fonts-ttf', ['ttf', 'DejaVuSans-Bold.ttf']],
  ['DejaVuSansMono.ttf', 'dejavu-fonts-ttf', ['ttf', 'DejaVuSansMono.ttf']],
  [
    'NotoEmoji-Regular.ttf',
    '@expo-google-fonts/noto-emoji',
    ['400Regular', 'NotoEmoji_400Regular.ttf'],
  ],
  [
    'NotoSansSC-Regular.ttf',
    '@expo-google-fonts/noto-sans-sc',
    ['400Regular', 'NotoSansSC_400Regular.ttf'],
  ],
  [
    'NotoSansKR-Regular.ttf',
    '@expo-google-fonts/noto-sans-kr',
    ['400Regular', 'NotoSansKR_400Regular.ttf'],
  ],
];

for (const [target, packageName, source] of fonts) {
  const from = path.join(packageDir(packageName), ...source);
  const to = path.join(fontsDir, target);
  fs.copyFileSync(from, to);
  console.log(`Copied ${packageName}/${source.join('/')} -> ${path.relative(repoRoot, to)}`);
}
