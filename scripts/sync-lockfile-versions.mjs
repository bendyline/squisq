/**
 * Copy each workspace's version, and the versions it pins, from its package.json
 * into package-lock.json. The release job runs this, because a release writes
 * the manifests only and the next local install would then rewrite the lockfile
 * in an unrelated change.
 *
 * Not `npm install --package-lock-only`: that asks the registry, and could add
 * packages to a lockfile nobody reviews before it is pushed.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];

/** Update `lock` in place; `readManifest` gives a workspace folder's package.json. */
export function syncWorkspaceVersions(lock, readManifest) {
  for (const [folder, entry] of Object.entries(lock.packages)) {
    if (folder === '' || folder.includes('node_modules/')) continue;
    const manifest = readManifest(folder);
    if (entry.version) entry.version = manifest.version;
    for (const field of DEPENDENCY_FIELDS) {
      for (const name of Object.keys(entry[field] ?? {})) {
        const pinned = manifest[field]?.[name];
        if (pinned) entry[field][name] = pinned;
      }
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const lockPath = path.join(repoRoot, 'package-lock.json');
  const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const lock = readJson(lockPath);
  syncWorkspaceVersions(lock, (folder) => readJson(path.join(repoRoot, folder, 'package.json')));
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
}
