/**
 * Output folders the scripts fill, and clear again on the next run.
 *
 * `--out` is typed by hand. `.`, an empty value or the wrong name must not cost
 * anyone their files, so a folder is cleared only when it is empty or a script
 * made it, which it says with a marker file.
 */

import fs from 'node:fs';
import path from 'node:path';

const MARKER = '.squisq-generated';

/**
 * Create `dir`, or accept it when a script made it, and mark it as generated.
 * Throws when it holds anything else. `defaultDir` is a script's own output
 * folder: nothing else is ever put there, marked or not.
 */
export function claimOutputDir(dir: string, defaultDir?: string): void {
  const existing = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const own = defaultDir !== undefined && path.resolve(dir) === path.resolve(defaultDir);
  if (existing.length > 0 && !own && !existing.includes(MARKER)) {
    throw new Error(
      `Refusing to write to ${path.resolve(dir)}: it holds files this script did not make. ` +
        'Pick a new --out folder, or empty this one yourself.',
    );
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, MARKER), 'Made by a script. The next run clears this folder.\n');
}

/** Empty `dir` for a new run, under the same rule. */
export function clearOutputDir(dir: string, defaultDir?: string): void {
  claimOutputDir(dir, defaultDir);
  fs.rmSync(dir, { recursive: true, force: true });
  claimOutputDir(dir);
}
