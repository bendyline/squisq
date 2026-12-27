/**
 * Encode beside the output and give it its name only once it is complete, so a
 * failed or cancelled render leaves neither a broken file nor a damaged older one.
 */

import { randomBytes } from 'node:crypto';
import { copyFile, rename, rm } from 'node:fs/promises';
import { join, parse } from 'node:path';

/** A free path beside `outputPath`. It keeps the extension, which tells FFmpeg the format. */
export function partialPathFor(outputPath: string): string {
  const { dir, name, ext } = parse(outputPath);
  return join(dir, `${name}.partial-${randomBytes(4).toString('hex')}${ext}`);
}

/** Give a finished partial file its name, over an older output if there is one. */
export async function moveIntoPlace(partialPath: string, outputPath: string): Promise<void> {
  try {
    await rename(partialPath, outputPath);
  } catch {
    // Windows does not replace a file that a player has open, but its content can still change.
    try {
      await copyFile(partialPath, outputPath);
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(
        `could not write ${outputPath} (${reason}). The finished file is ${partialPath}`,
      );
    }
    await rm(partialPath, { force: true }).catch(() => undefined);
  }
}

/** Run `write` on a partial path and move the result to `outputPath`. */
export async function writeWholeFile(
  outputPath: string,
  write: (partialPath: string) => Promise<void>,
): Promise<void> {
  const partialPath = partialPathFor(outputPath);
  try {
    await write(partialPath);
  } catch (err: unknown) {
    await rm(partialPath, { force: true }).catch(() => undefined);
    throw err;
  }
  await moveIntoPlace(partialPath, outputPath);
}
