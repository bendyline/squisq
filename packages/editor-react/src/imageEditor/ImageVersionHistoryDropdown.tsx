/**
 * ImageVersionHistoryDropdown
 *
 * Toolbar-anchored popover that lists image-edit version snapshots from
 * the sidecar and lets the user revert to any of them.
 *
 * For each snapshot we render a small thumbnail (rasterized via
 * `exportImageEditDoc` at a thumbnail-sized scale) plus a one-line diff
 * summary describing what changed relative to the *previous* (older)
 * snapshot — e.g. "Resized 4800×920 → 1200×920", "Added text layer",
 * "Removed Background". This makes it possible to identify the right
 * snapshot to revert to without having to revert blindly.
 *
 * Thumbnails and diffs are computed lazily and cached by version path.
 * Loads happen in the background after the popover opens.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  exportImageEditDoc,
  type ImageEditDoc,
  type ImageEditLayer,
  type ImageEditVersionManager,
} from '@bendyline/squisq/imageEdit';
import type { ContentContainer } from '@bendyline/squisq/storage';
import type { Version } from '@bendyline/squisq/versions';
import { useEscapeDismissal } from '../useEscapeDismissal';
import { imageEditSignature } from './writeBack';

interface Props {
  versioning: ImageEditVersionManager;
  /** The state in the editor: the newest version that matches it is current. */
  currentDoc: ImageEditDoc;
  /**
   * Sidecar container backing the snapshots — same one passed to the
   * `<ImageEditor>`. Required for thumbnail rendering since
   * `exportImageEditDoc` reads asset bytes from the container.
   */
  container: ContentContainer;
  /**
   * Called when the user picks a snapshot to load into the editor. A
   * rejection is shown in the popover, which then stays open.
   */
  onRevert: (version: Version) => void | Promise<void>;
  /**
   * Persistence revision counter. When the host saves a new snapshot
   * (e.g. on flush), bumping this triggers a re-list so the popover
   * stays in sync without polling.
   */
  refreshKey?: number;
}

interface VersionMeta {
  /** Null when the version cannot be read. */
  doc: ImageEditDoc | null;
  thumbUrl: string | null;
}

const THUMB_MAX_DIM = 96;

export function ImageVersionHistoryDropdown({
  versioning,
  currentDoc,
  container,
  onRevert,
  refreshKey,
}: Props) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Per-version metadata (doc + thumbnail). Keyed by version.path.
  const [meta, setMeta] = useState<Record<string, VersionMeta>>({});
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // Track object URLs so we can revoke them on unmount / cache reset.
  const urlsRef = useRef<Set<string>>(new Set());

  // Re-load the list when the popover opens or when the host bumps refreshKey.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setProblem(null);
    versioning
      .listVersions()
      .then((list) => {
        if (cancelled) return;
        // Newest first.
        const sorted = [...list].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
        setVersions(sorted);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        console.warn('[squisq-editor] image-edit versions could not be listed:', message);
        setVersions([]);
        setProblem(`Couldn’t list the versions: ${message}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, versioning, refreshKey]);

  // Lazily load doc + thumbnail for any version we don't have cached yet.
  // We do this sequentially to avoid hammering the canvas pipeline.
  useEffect(() => {
    if (!open) return;
    if (versions.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const v of versions) {
        if (cancelled) return;
        if (metaRef.current[v.path]) continue;
        let doc: ImageEditDoc | null = null;
        let thumbUrl: string | null = null;
        try {
          doc = await versioning.readVersion(v);
          if (cancelled) return;
          if (doc) {
            const scale = computeThumbScale(doc.canvas.width, doc.canvas.height);
            const blob = await exportImageEditDoc(doc, container, { format: 'png', scale });
            if (cancelled) return;
            thumbUrl = URL.createObjectURL(blob);
            urlsRef.current.add(thumbUrl);
          }
        } catch {
          // The row says that it cannot be read, or goes without a thumbnail.
        }
        if (cancelled) return;
        setMeta((m) => ({ ...m, [v.path]: { doc, thumbUrl } }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, versions, versioning, container]);

  // Revoke object URLs on unmount.
  useEffect(() => {
    const urls = urlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  // When refreshKey changes, blow away the cache so newly-saved
  // snapshots are re-thumbnailed (and old thumbs aren't stale).
  useEffect(() => {
    for (const url of urlsRef.current) URL.revokeObjectURL(url);
    urlsRef.current.clear();
    setMeta({});
  }, [refreshKey]);

  useEscapeDismissal(open, () => setOpen(false), triggerRef);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      const t = e.target as Node | null;
      if (!t) return;
      if (popoverRef.current?.contains(t)) return;
      if (triggerRef.current?.contains(t)) return;
      setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const handleRevert = useCallback(
    async (v: Version) => {
      setBusyPath(v.path);
      setProblem(null);
      try {
        await onRevert(v);
        setOpen(false);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn('[squisq-editor] image-edit revert failed:', message);
        setProblem(`Couldn’t revert: ${message}`);
      } finally {
        setBusyPath(null);
      }
    },
    [onRevert],
  );

  // A revert restores an older state without adding a version for it, and
  // unsaved edits match none, so "current" cannot be read off the order.
  const currentPath = useMemo(() => {
    if (!open) return null;
    const signature = imageEditSignature(currentDoc);
    const match = versions.find((v) => {
      const doc = meta[v.path]?.doc;
      return doc != null && imageEditSignature(doc) === signature;
    });
    return match?.path ?? null;
  }, [open, currentDoc, versions, meta]);

  return (
    <div className="squisq-image-editor-version-dropdown">
      <button
        ref={triggerRef}
        type="button"
        className="squisq-image-editor-tool-button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="Version history"
        data-testid="image-editor-history-trigger"
      >
        <span>History</span>
        <span aria-hidden="true" style={{ fontSize: '0.8em' }}>
          ▾
        </span>
      </button>
      {open && (
        <div
          ref={popoverRef}
          className="squisq-image-editor-version-popover"
          role="menu"
          data-testid="image-editor-history-popover"
        >
          <div className="squisq-image-editor-version-popover__title">Version history</div>
          {problem && (
            <div className="squisq-image-editor-version-popover__error" role="alert">
              {problem}
            </div>
          )}
          {loading && <div className="squisq-image-editor-version-popover__empty">Loading…</div>}
          {!loading && !problem && versions.length === 0 && (
            <div className="squisq-image-editor-version-popover__empty">No snapshots yet</div>
          )}
          {!loading && versions.length > 0 && (
            <ul className="squisq-image-editor-version-popover__list">
              {versions.map((v, i) => {
                const m = meta[v.path];
                const isCurrent = v.path === currentPath;
                const summary = m ? describeVersion(versions, meta, i) : 'Loading…';
                return (
                  <li
                    key={v.path}
                    className={
                      'squisq-image-editor-version-popover__row' +
                      (isCurrent ? ' squisq-image-editor-version-popover__row--current' : '')
                    }
                  >
                    <div className="squisq-image-editor-version-popover__thumb">
                      {m?.thumbUrl ? (
                        <img
                          src={m.thumbUrl}
                          alt=""
                          className="squisq-image-editor-version-popover__thumb-img"
                        />
                      ) : (
                        <div
                          className="squisq-image-editor-version-popover__thumb-placeholder"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <div className="squisq-image-editor-version-popover__info">
                      <div className="squisq-image-editor-version-popover__when">
                        {isCurrent && (
                          <span className="squisq-image-editor-version-popover__badge">
                            Current
                          </span>
                        )}
                        {formatTimestamp(v.timestamp)}
                      </div>
                      <div className="squisq-image-editor-version-popover__summary" title={summary}>
                        {summary}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="squisq-image-editor-tool-button"
                      onClick={() => handleRevert(v)}
                      disabled={isCurrent || busyPath !== null}
                      title={isCurrent ? 'This is the current version' : 'Revert to this version'}
                    >
                      {busyPath === v.path ? 'Loading…' : 'Revert'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * What version `index` of the newest-first list changed from the next older
 * one that can be read; empty while that one is loading.
 */
function describeVersion(
  versions: readonly Version[],
  meta: Readonly<Record<string, VersionMeta>>,
  index: number,
): string {
  const doc = meta[versions[index]!.path]?.doc;
  if (!doc) return 'This version can’t be read';
  if (index === versions.length - 1) return 'Original';
  for (const { path } of versions.slice(index + 1)) {
    const older = meta[path];
    if (!older) return '';
    if (older.doc) return summarizeDiff(older.doc, doc);
  }
  return '';
}

/**
 * Pick a `scale` factor for `exportImageEditDoc` so the rendered
 * thumbnail's longest side is at most `THUMB_MAX_DIM` pixels. Always
 * ≤1 to avoid up-rendering small canvases.
 */
function computeThumbScale(width: number, height: number): number {
  const longest = Math.max(width, height);
  if (longest <= THUMB_MAX_DIM) return 1;
  return THUMB_MAX_DIM / longest;
}

/**
 * Convert a Date to a human-readable local time.
 */
function formatTimestamp(stamp: Date): string {
  if (Number.isNaN(stamp.getTime())) return String(stamp);
  return stamp.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * Build a one-line, human-readable summary of what changed between
 * two snapshots. Reports (in priority order):
 *
 *   1. Canvas size change      — "Resized 4800×920 → 1200×920"
 *   2. Layer additions/removals — "Added text", "Removed Background"
 *   3. The first change of each kept layer — "Hid Text", "Resized Image"
 *   4. Layer order             — "Reordered layers"
 *
 * Returns "No changes" if the two docs are byte-equivalent in the
 * fields we compare.
 */
function summarizeDiff(prev: ImageEditDoc, next: ImageEditDoc): string {
  const parts: string[] = [];

  // 1. Canvas size.
  if (prev.canvas.width !== next.canvas.width || prev.canvas.height !== next.canvas.height) {
    parts.push(
      `Resized ${prev.canvas.width}×${prev.canvas.height} → ${next.canvas.width}×${next.canvas.height}`,
    );
  } else if (prev.canvas.background !== next.canvas.background) {
    parts.push('Changed background');
  }

  // 2. Layer add / remove (by id).
  const prevIds = new Set(prev.layers.map((l) => l.id));
  const nextIds = new Set(next.layers.map((l) => l.id));
  const added = next.layers.filter((l) => !prevIds.has(l.id));
  const removed = prev.layers.filter((l) => !nextIds.has(l.id));
  for (const l of added) parts.push(`Added ${describeLayer(l)}`);
  for (const l of removed) parts.push(`Removed ${describeLayer(l)}`);

  // 3. Per-layer changes for layers present in both.
  for (const n of next.layers) {
    const p = prev.layers.find((l) => l.id === n.id);
    if (!p) continue;
    const change = describeLayerChange(p, n);
    if (change) parts.push(change);
  }

  // 4. Stacking order of the layers present in both.
  const order = (layers: ImageEditLayer[], kept: Set<string>) =>
    layers.flatMap((l) => (kept.has(l.id) ? [l.id] : [])).join(' ');
  if (order(prev.layers, nextIds) !== order(next.layers, prevIds)) parts.push('Reordered layers');

  if (parts.length === 0) return 'No changes';
  // Cap to a sane length — the popover row is one line.
  return parts.slice(0, 3).join(' · ') + (parts.length > 3 ? ` (+${parts.length - 3})` : '');
}

function describeLayer(layer: ImageEditLayer): string {
  const name = layer.name?.trim();
  return name && name.length > 0 ? `“${name}”` : layer.type;
}

function describeLayerChange(p: ImageEditLayer, n: ImageEditLayer): string | null {
  const label = describeLayer(n);
  const posChanged =
    p.position.x !== n.position.x ||
    p.position.y !== n.position.y ||
    p.position.width !== n.position.width ||
    p.position.height !== n.position.height;
  const sizeChanged =
    p.position.width !== n.position.width || p.position.height !== n.position.height;
  const isHidden = n.visible === false;

  if ((p.visible === false) !== isHidden) return `${isHidden ? 'Hid' : 'Showed'} ${label}`;
  // Treat content + style as a single "edited" bucket.
  if (JSON.stringify(drawnContent(p)) !== JSON.stringify(drawnContent(n))) return `Edited ${label}`;
  if (sizeChanged) return `Resized ${label}`;
  if (posChanged) return `Moved ${label}`;
  if ((p.opacity ?? 1) !== (n.opacity ?? 1)) return `Changed the opacity of ${label}`;
  if (p.blendMode !== n.blendMode) return `Changed the blending of ${label}`;
  if (describeLayer(p) !== label) return `Renamed ${describeLayer(p)} to ${label}`;
  if (!p.locked !== !n.locked) return `${n.locked ? 'Locked' : 'Unlocked'} ${label}`;
  return null;
}

/** A layer's content without where it is: a plain path keeps that in `d` too. */
function drawnContent(layer: ImageEditLayer): unknown {
  if (layer.type !== 'path' || layer.content.shapeKind) return layer.content;
  return { ...layer.content, d: '' };
}
