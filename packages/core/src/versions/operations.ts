/**
 * Pure-ish version operations against a {@link ContentContainer}.
 *
 * These functions are the canonical implementation. {@link DocumentVersionManager}
 * is a thin wrapper that captures a container reference for ergonomics.
 */

import type { ContentContainer } from '../storage/ContentContainer.js';
import { DOCUMENT_VERSION_PATHS, getDocBasename } from './paths.js';
import {
  coalesceSnapshots,
  listSnapshots,
  pruneSnapshots,
  readTextSnapshot,
  saveTextSnapshot,
} from './snapshotStore.js';
import type {
  CoalesceOptions,
  PrunePolicy,
  RevertOptions,
  RevertResult,
  SaveVersionOptions,
  SaveVersionResult,
  Version,
} from './types.js';

async function resolveBasename(
  container: ContentContainer,
  override: string | undefined,
): Promise<string | null> {
  if (override) return override;
  const docPath = await container.getDocumentPath();
  if (!docPath) return null;
  return getDocBasename(docPath);
}

/**
 * The document in the container that `basename` names: the primary document or
 * another Markdown file at the root. Null when there is none of that name.
 */
async function findNamedDocument(
  container: ContentContainer,
  basename: string,
): Promise<string | null> {
  const primary = await container.getDocumentPath();
  if (primary && getDocBasename(primary) === basename) return primary;
  const entries = await container.listFiles();
  const named = entries.find(
    ({ path }) => !path.includes('/') && /\.md$/i.test(path) && getDocBasename(path) === basename,
  );
  return named?.path ?? null;
}

/** The current text of the document `basename` names, else of the primary document. */
async function readCurrentDocument(
  container: ContentContainer,
  basename: string | undefined,
): Promise<string | null> {
  const named = basename ? await findNamedDocument(container, basename) : null;
  if (!named || named === (await container.getDocumentPath())) return container.readDocument();
  const data = await container.readFile(named);
  return data ? new TextDecoder().decode(data) : null;
}

/** The document a revert replaces; null when the caller keeps it outside the container. */
async function resolveRevertPath(
  container: ContentContainer,
  options: RevertOptions,
): Promise<string | null> {
  const { basename } = options;
  if (basename) {
    const named = await findNamedDocument(container, basename);
    if (named) return named;
    // No file has this name, and the caller holds the live text itself: the
    // primary document, if any, is some other file (an attached README.md).
    if (options.snapshotCurrent === false || options.content !== undefined) return null;
  }
  // Default to `index.md` when the container has no document yet — matches
  // `MemoryContentContainer.writeDocument`'s default.
  return (await container.getDocumentPath()) ?? 'index.md';
}

/**
 * List all snapshots in the container, newest-first.
 *
 * @param basename Optional filter: when set, only versions whose basename
 *   matches are returned.
 */
export async function listVersions(
  container: ContentContainer,
  basename?: string,
): Promise<Version[]> {
  return listSnapshots(container, DOCUMENT_VERSION_PATHS, basename);
}

/**
 * Read the markdown content of a snapshot. Returns null if the snapshot
 * doesn't exist.
 */
export async function readVersion(
  container: ContentContainer,
  version: Version | string,
): Promise<string | null> {
  return readTextSnapshot(container, version);
}

/**
 * Save a new snapshot of the document if its content differs from the
 * latest existing snapshot.
 */
export async function saveVersion(
  container: ContentContainer,
  options: SaveVersionOptions = {},
): Promise<SaveVersionResult> {
  const content = options.content ?? (await readCurrentDocument(container, options.basename));
  if (content === null || content === undefined) {
    return { saved: false, version: null, reason: 'no-document' };
  }
  const basename = await resolveBasename(container, options.basename);
  if (!basename) {
    return { saved: false, version: null, reason: 'no-document' };
  }

  return saveTextSnapshot(container, DOCUMENT_VERSION_PATHS, {
    content,
    basename,
    mimeType: 'text/markdown',
    now: options.now,
    force: options.force,
  });
}

/**
 * Revert the document to a prior snapshot. By default, the *current*
 * document is snapshotted first so the revert is itself recoverable.
 *
 * With a `basename`, the document of that name is replaced. When the container
 * holds none and the caller keeps the live text itself (`content`, or
 * `snapshotCurrent: false`), no file is written and the result names no
 * `documentPath`: the caller applies the snapshot's text to its own copy.
 *
 * When that snapshot cannot be written, the revert is ABANDONED rather
 * than performed unrecoverably — losing the current state is a worse
 * outcome than a revert that didn't happen. Callers that have already
 * preserved the current state themselves should pass
 * `snapshotCurrent: false`; callers whose live document lives outside the
 * container should pass `content` so the right bytes get snapshotted (see
 * {@link RevertOptions.content}).
 */
export async function revertToVersion(
  container: ContentContainer,
  version: Version | string,
  options: RevertOptions = {},
): Promise<RevertResult> {
  const content = await readVersion(container, version);
  if (content === null) {
    return { reverted: false, snapshotted: null, reason: 'missing-snapshot' };
  }

  let snapshotted: Version | null = null;
  if (options.snapshotCurrent !== false) {
    const saveOptions: SaveVersionOptions = {};
    if (options.content !== undefined) saveOptions.content = options.content;
    if (options.basename !== undefined) saveOptions.basename = options.basename;
    const result = await saveVersion(container, saveOptions);
    // `unchanged` means the current state already equals the newest
    // snapshot, so it remains recoverable — that counts as success.
    if (!result.saved && result.reason !== 'unchanged') {
      return { reverted: false, snapshotted: null, reason: 'snapshot-failed' };
    }
    snapshotted = result.version;
  }

  const documentPath = await resolveRevertPath(container, options);
  if (documentPath === null) return { reverted: true, snapshotted };
  await container.writeDocument(content, documentPath);
  return { reverted: true, snapshotted, documentPath };
}

/**
 * Delete snapshots that don't satisfy the policy. Returns the deleted
 * versions in their original (newest-first) order.
 */
export async function pruneVersions(
  container: ContentContainer,
  policy: PrunePolicy,
  basename?: string,
): Promise<Version[]> {
  return pruneSnapshots(container, DOCUMENT_VERSION_PATHS, policy, basename);
}

/**
 * Collapse adjacent snapshots that occurred close together — keeping the
 * newer one — to keep history readable across rapid edits.
 */
export async function coalesceVersions(
  container: ContentContainer,
  options: CoalesceOptions = {},
  basename?: string,
): Promise<Version[]> {
  return coalesceSnapshots(container, DOCUMENT_VERSION_PATHS, options, basename);
}
