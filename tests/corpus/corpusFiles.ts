/**
 * Shared access to the fetched corpus for the `tests/corpus/` tier.
 *
 * The committed artifact is `manifest.json` (URLs + SHA-256 + metadata);
 * the bytes live in the gitignored `.corpus/files/` populated by
 * `node scripts/corpus-fetch.mjs`. Absent files are tolerated (URL rot is
 * expected); a format with no file at all skips its tests with a warning
 * unless SQUISQ_CORPUS=required.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestContext } from 'vitest';

export interface CorpusEntry {
  id: string;
  url: string;
  sha256: string;
  bytes: number;
  format: 'xlsx' | 'csv';
  source: string;
  dataset: string;
  org: string;
  license: string;
  provenance: string;
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CORPUS_DIR = resolve(repoRoot, '.corpus', 'files');
export const REPORT_DIR = resolve(repoRoot, '.corpus', 'report');
const MANIFEST_PATH = resolve(repoRoot, 'tests', 'corpus', 'manifest.json');

function loadManifest(): CorpusEntry[] {
  if (!existsSync(MANIFEST_PATH)) return [];
  const parsed = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as { entries: CorpusEntry[] };
  return parsed.entries;
}

/**
 * Manifest entries of one format whose bytes are present locally. With none,
 * skips the test loudly, or fails it under SQUISQ_CORPUS=required.
 */
export function corpusEntries(format: CorpusEntry['format'], ctx: TestContext): CorpusEntry[] {
  const present = loadManifest().filter(
    (entry) => entry.format === format && existsSync(resolve(CORPUS_DIR, entry.id)),
  );
  if (present.length > 0) return present;
  const message =
    `[corpus] No ${format} files present — run \`node scripts/corpus-fetch.mjs\` first ` +
    '(or `--seed` to build a fresh manifest).';
  if (process.env.SQUISQ_CORPUS === 'required') {
    throw new Error(message);
  }
  console.warn(`${message} Skipping.`);
  return ctx.skip(message);
}

export function entryBytes(entry: CorpusEntry): ArrayBuffer {
  const buf = readFileSync(resolve(CORPUS_DIR, entry.id));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}
