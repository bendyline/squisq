/**
 * VersionHistoryPanel
 *
 * Toolbar-anchored popover that lists prior version snapshots and, unless the
 * document is read-only, lets the user revert to one. When a snapshot is
 * selected, a Monaco diff view appears to the left of the list comparing the snapshot (original,
 * left) with the current editor content (modified, right).
 *
 * Wraps the toolbar trigger button + popover surface. Versioning state
 * is read from the EditorContext — render this component anywhere inside
 * a provider that has `allowVersioning` and a `container`. In the toolbar it
 * is one of the document actions: when that group folds, its button hides
 * and the folded menu's "Version history" row opens the popover instead.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { DiffEditor } from '@monaco-editor/react';
import type { Version } from '@bendyline/squisq/versions';
import { useEditorContext } from './EditorContext';
import { useMonacoLoader } from './useMonacoLoader';
import { monacoLanguagesForDocument } from './monacoLanguageDetection';
import { Icon } from './Icon';
import { fitPopoverWithinClip } from './popoverFit';
import { useEscapeDismissal } from './useEscapeDismissal';
import { useToolbarDocumentAction } from './toolbar/DocumentActions';

interface LazyDiffEditorProps {
  original: string;
  modified: string;
  theme: 'vs' | 'vs-dark';
}

const lazyLoadingStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  width: '100%',
  height: '100%',
  color: 'var(--squisq-text-muted)',
  fontSize: 12,
};

/**
 * Defers the `<DiffEditor>` mount until the lazy monaco namespace +
 * `loader.config()` are in place. Without the gate, the
 * `@monaco-editor/react` singleton loader would fall back to its CDN
 * default for any consumer that hasn't already mounted `<RawEditor>`.
 *
 * This wrapper is what makes `useMonacoLoader` worth using here —
 * VersionHistoryPanel itself is always present in the toolbar, so
 * subscribing at its level would defeat the lazy-load. The hook only
 * fires when a snapshot is actually selected.
 */
function LazyDiffEditor({ original, modified, theme }: LazyDiffEditorProps) {
  const { ready, failed, retry } = useMonacoLoader(
    monacoLanguagesForDocument('markdown', `${original}\n${modified}`),
  );
  if (failed) {
    return (
      <div style={lazyLoadingStyle} role="status">
        The diff could not be loaded.
        <button type="button" className="squisq-version-history-link" onClick={retry}>
          Try again
        </button>
      </div>
    );
  }
  if (!ready) {
    return <div style={lazyLoadingStyle}>Loading diff…</div>;
  }
  return (
    <DiffEditor
      original={original}
      modified={modified}
      language="markdown"
      theme={theme}
      options={{
        readOnly: true,
        renderSideBySide: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        wordWrap: 'on',
        automaticLayout: true,
        fontSize: 12,
        lineNumbers: 'off',
        glyphMargin: false,
        folding: false,
        overviewRulerLanes: 0,
        renderOverviewRuler: false,
      }}
    />
  );
}

interface PanelState {
  loading: boolean;
  versions: Version[];
  /** The snapshot currently shown in the diff view, with its content. */
  selected: { version: Version; content: string } | null;
  pendingRevert: Version | null;
  error: string | null;
  /** Stamp captured each time the popover opens — labels the synthetic
   *  "Current" row so it reads as a moment in time alongside the
   *  snapshots. */
  currentStamp: Date;
  /** Cached content of the most recent snapshot, used to detect (and
   *  hide) a snapshot that's byte-identical to the current draft so the
   *  synthetic Current row alone represents that state. Compared against
   *  the live `markdownSource` on every render, so the suppressed row
   *  re-appears as soon as the user types. */
  latestSnapshotContent: string | null;
}

const initialState: PanelState = {
  loading: false,
  versions: [],
  selected: null,
  pendingRevert: null,
  error: null,
  currentStamp: new Date(),
  latestSnapshotContent: null,
};

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export interface VersionHistoryPanelProps {
  /** The document cannot be edited: versions are listed and compared, not reverted to. */
  readOnly?: boolean;
}

export function VersionHistoryPanel({ readOnly = false }: VersionHistoryPanelProps) {
  const { versioning, versioningAutoSaves, saveVersion, replaceAll, markdownSource, colorScheme } =
    useEditorContext();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<PanelState>(initialState);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const { folded, menuTrigger } = useToolbarDocumentAction(
    versioning
      ? {
          id: 'history',
          label: 'Version history',
          icon: <Icon icon="fa-solid fa-clock-rotate-left" />,
          onSelect: () => setOpen(true),
        }
      : null,
    containerRef,
  );
  // Folded, the trigger is hidden: Escape returns focus to the menu's.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  returnFocusRef.current = folded ? menuTrigger : triggerRef.current;

  useEscapeDismissal(open, close, returnFocusRef);

  const refresh = useCallback(async () => {
    if (!versioning) return;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const versions = await versioning.listVersions();
      // Cache the latest snapshot's content so we can hide it when it
      // matches the live draft (the Current row already represents it).
      const latest = versions[0];
      const latestSnapshotContent = latest ? await versioning.readVersion(latest) : null;
      setState((s) => ({ ...s, loading: false, versions, latestSnapshotContent }));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to list versions';
      setState((s) => ({ ...s, loading: false, error: message }));
    }
  }, [versioning]);

  // Refresh the list whenever the popover opens.
  useEffect(() => {
    if (open) {
      setState((s) => ({ ...s, currentStamp: new Date() }));
      void refresh();
    } else {
      // Reset transient UI when closing so the next open is clean.
      setState((s) => ({ ...s, selected: null, pendingRevert: null }));
    }
  }, [open, refresh]);

  // Click-outside to close (see the toolbar overflow menu for the event).
  useEffect(() => {
    if (!open) return;
    const handler = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handler, true);
    return () => document.removeEventListener('pointerdown', handler, true);
  }, [open]);

  const handleSelect = useCallback(
    async (version: Version) => {
      if (!versioning) return;
      // Toggle off if this version is already selected.
      if (state.selected?.version.path === version.path) {
        setState((s) => ({ ...s, selected: null }));
        return;
      }
      try {
        const content = await versioning.readVersion(version);
        if (content === null) {
          setState((s) => ({ ...s, error: 'Snapshot is no longer available.' }));
          return;
        }
        setState((s) => ({ ...s, selected: { version, content }, error: null }));
      } catch (err: unknown) {
        // The caller invokes this as `void handleSelect(v)`, so a rejection
        // would go unhandled and leave the popover dead.
        const message = err instanceof Error ? err.message : 'Failed to read snapshot';
        setState((s) => ({ ...s, error: message, selected: null }));
      }
    },
    [versioning, state.selected],
  );

  const handleRevertConfirm = useCallback(
    async (version: Version) => {
      if (!versioning || readOnly) return;
      try {
        // Read before the draft is saved: with a full history, that save prunes
        // the oldest snapshot, which may be this one.
        const content = await versioning.readVersion(version);
        if (content === null) {
          setState((s) => ({ ...s, error: 'Revert failed — snapshot missing.' }));
          return;
        }
        // Snapshot the LIVE draft first, as the confirm dialog promises. Core's
        // `snapshotCurrent` would save `container.readDocument()`, which is stale
        // until the host's autosave flushes and empty when the markdown lives
        // outside the container. Only the context's `saveVersion` also fires the
        // host's `onSaveVersion` hook and prune policy.
        const snapshot = await saveVersion({ content: markdownSource });
        // `unchanged` means the draft already matches the newest snapshot,
        // so it is safely recoverable — that's a pass, not a failure.
        if (!snapshot.saved && snapshot.reason !== 'unchanged') {
          setState((s) => ({
            ...s,
            error:
              `Could not save your current draft as a snapshot (${snapshot.reason}). ` +
              'Revert cancelled so your unsaved edits are not lost.',
          }));
          return;
        }

        let result = await versioning.revertToVersion(version, { snapshotCurrent: false });
        if (!result.reverted) {
          // Pruned meanwhile: file its text again, so the history keeps it.
          const kept = await versioning.saveVersion({ content });
          if (kept.version) {
            result = await versioning.revertToVersion(kept.version, { snapshotCurrent: false });
          }
        }
        if (!result.reverted) {
          setState((s) => ({ ...s, error: 'Revert failed — snapshot missing.' }));
          return;
        }
        replaceAll(content);
        setState((s) => ({ ...s, pendingRevert: null, selected: null }));
        await refresh();
      } catch (err: unknown) {
        // Includes a throwing snapshot step — in that case the revert has
        // not run and the draft is still intact, which is the point: never
        // destroy the draft because the safety step failed.
        const message = err instanceof Error ? err.message : 'Revert failed';
        setState((s) => ({ ...s, error: message }));
      }
    },
    [versioning, readOnly, saveVersion, markdownSource, replaceAll, refresh],
  );

  // Hide the most recent snapshot when its content is byte-identical to
  // the live draft — the Current row already represents that state, and
  // the diff against it would be empty anyway.
  const latestMatchesCurrent =
    state.latestSnapshotContent !== null && state.latestSnapshotContent === markdownSource;
  const visibleVersions = useMemo(
    () => (latestMatchesCurrent ? state.versions.slice(1) : state.versions),
    [state.versions, latestMatchesCurrent],
  );
  const currentSize = useMemo(
    () => new TextEncoder().encode(markdownSource).byteLength,
    [markdownSource],
  );
  const hasDiff = state.selected !== null;
  const diffTheme = colorScheme === 'dark' ? 'vs-dark' : 'vs';

  // The popover hangs from the trigger's right edge; on a phone that ran it
  // off the left of the screen, and the diff view is wider still.
  useLayoutEffect(() => {
    if (open && popoverRef.current) fitPopoverWithinClip(popoverRef.current);
  }, [open, hasDiff]);

  if (!versioning) return null;

  return (
    <div className="squisq-version-history" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`squisq-toolbar-button squisq-version-history-trigger${
          open ? ' squisq-toolbar-button--active' : ''
        }${folded ? ' squisq-toolbar-button--overflowed' : ''}`}
        data-tooltip="Version history"
        aria-label="Version history"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon icon="fa-solid fa-clock-rotate-left" />
      </button>
      {open && (
        <div
          ref={popoverRef}
          className={`squisq-version-history-popover${
            hasDiff ? ' squisq-version-history-popover--with-diff' : ''
          }`}
          role="dialog"
          aria-label="Version history"
        >
          {hasDiff && state.selected && (
            <div className="squisq-version-history-diff">
              <div className="squisq-version-history-diff-header">
                <span className="squisq-version-history-diff-label">
                  <strong>Snapshot</strong> {dateFormatter.format(state.selected.version.timestamp)}
                </span>
                <span className="squisq-version-history-diff-label">
                  <strong>Current</strong>
                </span>
              </div>
              <div className="squisq-version-history-diff-body">
                <LazyDiffEditor
                  original={state.selected.content}
                  modified={markdownSource}
                  theme={diffTheme}
                />
              </div>
            </div>
          )}
          <div className="squisq-version-history-list-pane">
            <div className="squisq-version-history-header">
              <span className="squisq-version-history-title">Version history</span>
            </div>
            {state.error && <div className="squisq-version-history-error">{state.error}</div>}
            {state.loading ? (
              <div className="squisq-version-history-empty">Loading…</div>
            ) : state.versions.length === 0 ? (
              <div className="squisq-version-history-empty">
                {versioningAutoSaves
                  ? 'No versions yet. One is saved automatically a few seconds after you stop typing.'
                  : 'No versions yet.'}
              </div>
            ) : (
              <ul className="squisq-version-history-list">
                <li
                  className={`squisq-version-history-row squisq-version-history-row--current${
                    state.selected === null ? ' squisq-version-history-row--selected' : ''
                  }`}
                >
                  <button
                    type="button"
                    className="squisq-version-history-row-select"
                    onClick={() => setState((s) => ({ ...s, selected: null }))}
                  >
                    <span className="squisq-version-history-row__time">
                      <strong>Current</strong> &middot; {dateFormatter.format(state.currentStamp)}
                    </span>
                    <span className="squisq-version-history-row__size">
                      {formatBytes(currentSize)}
                    </span>
                  </button>
                </li>
                {visibleVersions.map((v) => {
                  const pending =
                    state.pendingRevert !== null && state.pendingRevert.path === v.path;
                  const selected = state.selected?.version.path === v.path;
                  return (
                    <li
                      key={v.path}
                      className={`squisq-version-history-row${
                        selected ? ' squisq-version-history-row--selected' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="squisq-version-history-row-select"
                        onClick={() => void handleSelect(v)}
                      >
                        <span className="squisq-version-history-row__time">
                          {dateFormatter.format(v.timestamp)}
                        </span>
                        <span className="squisq-version-history-row__size">
                          {formatBytes(v.size)}
                        </span>
                      </button>
                      {!readOnly && (
                        <span className="squisq-version-history-row__actions">
                          <button
                            type="button"
                            className="squisq-version-history-link"
                            onClick={() => setState((s) => ({ ...s, pendingRevert: v }))}
                          >
                            Revert
                          </button>
                        </span>
                      )}
                      {pending && (
                        <div className="squisq-version-history-confirm">
                          <span>
                            Revert to this version? Your current draft will be saved as a new
                            snapshot first. Reverting will reset your editor undo state.
                          </span>
                          <span className="squisq-version-history-confirm-actions">
                            <button
                              type="button"
                              className="squisq-version-history-link"
                              onClick={() => setState((s) => ({ ...s, pendingRevert: null }))}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="squisq-version-history-link squisq-version-history-link--primary"
                              onClick={() => void handleRevertConfirm(v)}
                            >
                              Revert
                            </button>
                          </span>
                        </div>
                      )}
                    </li>
                  );
                })}
                {/* The only snapshot is the draft itself, hidden behind the
                    Current row, so "No versions yet" would be wrong here. */}
                {visibleVersions.length === 0 && (
                  <li className="squisq-version-history-note">
                    Your current draft is saved as a version. Earlier versions will appear here as
                    you keep editing.
                  </li>
                )}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
