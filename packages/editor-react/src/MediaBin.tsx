/**
 * MediaBin
 *
 * Toggleable side panel that displays files associated with the current
 * content. Shows image thumbnails, icons for other types, file sizes,
 * and provides an upload button to add new media.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import type { MediaProvider, MediaEntry } from '@bendyline/squisq/schemas';
import { dataSidecarPrefix } from '@bendyline/squisq/doc';
import { isSvgImageSource } from '@bendyline/squisq/markdown';
import { sanitizedSvgImageUrl } from '@bendyline/squisq-react';
import { useEditorContextOptional } from './EditorContext';
import { ownsContextMenuProps } from './EditorContextMenu';
import { MediaPreviewDialog } from './MediaPreviewDialog';
import {
  SQUISQ_MEDIA_MIME,
  buildSquisqMediaReference,
  fileReference,
  mediaMimeType,
  squisqMediaKind,
} from './mediaDragMime';
import { filterVisibleMediaEntries } from './mediaEntries';
import { addMediaUnderUnusedName } from './utils/addMediaUnderUnusedName';
import { classifyFile, dataMimeType, dataSidecarName, resolveDocBasename } from './utils/dropUtils';

export interface MediaBinProps {
  /** The active MediaProvider (null when no media context is available) */
  mediaProvider: MediaProvider | null;
  /** Whether the editor is in dark mode */
  isDark: boolean;
  /** Incremented externally to signal a re-scan of the media list */
  refreshKey?: number;
  /** Relative media paths currently referenced by the document. */
  usedMediaPaths?: ReadonlySet<string>;
  /**
   * Fired after a successful upload via the MediaBin's "+" (Add files)
   * button or media drop target. `relativePath` is what the provider returned (the same
   * value embedded in markdown refs, e.g. `attachments/xyz.png`);
   * `name` is the uploader-chosen filename before storage renamed
   * it. Consumers typically use this to insert a markdown image ref
   * at the editor's cursor so the file actually participates in the
   * outgoing message.
   */
  onMediaUploaded?: (relativePath: string, name: string, mimeType: string) => void | Promise<void>;
  /**
   * Fired after a file is removed through the MediaBin context menu.
   * Hosts use this to remove matching markdown refs from the document.
   */
  onMediaRemoved?: (relativePath: string, entry: MediaEntry) => void | Promise<void>;
  /** Fired whenever the panel scans media and knows the current entry count. */
  onCountChange?: (count: number) => void;
  /**
   * Opens the host's media recorder. When provided, the Attachments header shows a
   * compact Record button beside the "+" (Add files) button.
   */
  onRecord?: () => void;
  /** Whether the recorder dialog opened by `onRecord` is currently visible. */
  isRecorderOpen?: boolean;
  /**
   * Whether files expose a browser download action. Defaults to true. This
   * controls the built-in affordance only; it cannot prevent access to media
   * URLs that the host otherwise exposes to the browser.
   */
  allowBinaryDownloads?: boolean;
  /**
   * Relative path of an entry to highlight and scroll into view — how the
   * data card's "Show in Attachments" lands on the file it names.
   */
  highlightPath?: string | null;
  /**
   * Whether the document is read-only: files can be previewed, dragged and
   * downloaded, but not added, recorded or removed.
   */
  readOnly?: boolean;
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function iconForMime(mimeType: string): string {
  if (mimeType.startsWith('image/')) return '\u{1F5BC}';
  if (mimeType.startsWith('audio/')) return '\u{1F50A}';
  if (mimeType.startsWith('video/')) return '\u{1F3AC}';
  if (
    mimeType === 'text/csv' ||
    mimeType === 'text/tab-separated-values' ||
    mimeType.includes('spreadsheetml') ||
    mimeType === 'application/vnd.ms-excel' ||
    mimeType.includes('parquet')
  ) {
    return '\u{1F4CA}';
  }
  if (mimeType.includes('json')) return '{ }';
  if (mimeType.includes('xml') || mimeType.includes('ssml')) return '\u{2329}/\u{232A}';
  return '\u{1F4C4}';
}

function isImageMime(mimeType: string): boolean {
  return mimeType.startsWith('image/');
}

/** Images, video and audio — what a drag must hold for the panel to take it. */
function isMediaFile(file: Pick<File, 'name' | 'type'>): boolean {
  return squisqMediaKind(mediaMimeType(file)) !== 'file';
}

function isMediaMime(mimeType: string): boolean {
  return squisqMediaKind(mimeType) !== 'file';
}

/** During drag-over browsers expose item MIME types but often not filenames. */
function dataTransferMayContainMedia(dataTransfer: DataTransfer): boolean {
  if (dataTransfer.items.length > 0) {
    return Array.from(dataTransfer.items).some(
      (item) => item.kind === 'file' && (item.type === '' || isMediaMime(item.type)),
    );
  }
  return Array.from(dataTransfer.files).some(isMediaFile);
}

/**
 * A thumbnail URL for an image entry. An SVG shows as core's sanitized
 * re-serialization of the file, like everywhere else it renders; a file that
 * is not a usable SVG gets no thumbnail.
 */
async function resolveThumbnailUrl(provider: MediaProvider, name: string): Promise<string> {
  const url = await provider.resolveUrl(name);
  return isSvgImageSource(name) ? sanitizedSvgImageUrl(url) : url;
}

function sortMediaEntries(entries: MediaEntry[]): MediaEntry[] {
  return entries.sort((a, b) => {
    const aImg = isImageMime(a.mimeType) ? 0 : 1;
    const bImg = isImageMime(b.mimeType) ? 0 : 1;
    if (aImg !== bImg) return aImg - bImg;
    return a.name.localeCompare(b.name);
  });
}

function basenameForPath(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function triggerBrowserDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function MediaBin({
  mediaProvider,
  isDark,
  refreshKey,
  usedMediaPaths,
  onMediaUploaded,
  onMediaRemoved,
  onCountChange,
  onRecord,
  isRecorderOpen = false,
  allowBinaryDownloads = true,
  highlightPath = null,
  readOnly = false,
}: MediaBinProps) {
  const workspaceContainer = useEditorContextOptional()?.workspaceContainer ?? null;
  const [entries, setEntries] = useState<MediaEntry[]>([]);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Scroll the highlighted entry into view once it exists in the list.
  useEffect(() => {
    if (!highlightPath || !listRef.current) return;
    const item = listRef.current.querySelector(`[data-media-path="${CSS.escape(highlightPath)}"]`);
    if (item instanceof HTMLElement) {
      item.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightPath, entries]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  /** What went wrong with the last upload or removal, one line per file. */
  const [problems, setProblems] = useState<string[]>([]);
  const [isDropActive, setIsDropActive] = useState(false);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    entry: MediaEntry;
    x: number;
    y: number;
  } | null>(null);
  const [preview, setPreview] = useState<{
    entry: MediaEntry;
    src: string | null;
    failed: boolean;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const dropDepthRef = useRef(0);

  /** Show each problem in the panel and leave the detail on the console. */
  const reportProblems = useCallback((failed: { what: string; error: unknown }[]) => {
    setProblems(failed.map(({ what, error }) => `${what}: ${reasonOf(error)}`));
    for (const { what, error } of failed) console.warn(`[squisq-editor] ${what}:`, error);
  }, []);

  const providerRef = useRef(mediaProvider);
  providerRef.current = mediaProvider;

  const updateEntries = useCallback(
    async (provider: MediaProvider) => {
      const list = sortMediaEntries(filterVisibleMediaEntries(await provider.listMedia()));
      // Another document may have opened while the file was stored or removed.
      if (providerRef.current !== provider) return;
      setEntries(list);
      onCountChange?.(list.length);

      const urls: Record<string, string> = {};
      for (const entry of list) {
        if (isImageMime(entry.mimeType)) {
          try {
            urls[entry.name] = await resolveThumbnailUrl(provider, entry.name);
          } catch {
            // skip failed resolve
          }
        }
      }
      if (providerRef.current === provider) setThumbUrls(urls);
    },
    [onCountChange],
  );

  useEffect(() => {
    if (!contextMenu) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (contextMenuRef.current?.contains(event.target as Node)) return;
      setContextMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    const close = () => setContextMenu(null);

    // Capture: drawings, diagrams and code snippets keep their presses to themselves.
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [contextMenu]);

  // Scan media entries whenever the provider changes or refreshKey bumps
  useEffect(() => {
    if (!mediaProvider) {
      setEntries([]);
      setThumbUrls({});
      onCountChange?.(0);
      return;
    }

    let cancelled = false;

    async function scan() {
      setLoading(true);
      try {
        const list = filterVisibleMediaEntries(await mediaProvider!.listMedia());
        if (cancelled) return;

        sortMediaEntries(list);
        setEntries(list);
        onCountChange?.(list.length);

        const urls: Record<string, string> = {};
        for (const entry of list) {
          if (isImageMime(entry.mimeType)) {
            try {
              urls[entry.name] = await resolveThumbnailUrl(mediaProvider!, entry.name);
            } catch {
              // skip failed resolve
            }
          }
        }
        if (!cancelled) setThumbUrls(urls);
      } catch (error: unknown) {
        if (!cancelled) reportProblems([{ what: 'The files could not be listed', error }]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    scan();
    return () => {
      cancelled = true;
    };
  }, [mediaProvider, refreshKey, onCountChange, reportProblems]);

  const canAdd = mediaProvider !== null && !readOnly;

  const handleUploadClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const uploadFiles = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0 || !mediaProvider) return;
      setLoading(true);
      const failed: { what: string; error: unknown }[] = [];
      const stored: [relativePath: string, name: string, mimeType: string][] = [];
      try {
        for (const file of files) {
          try {
            const isData = classifyFile(file) === 'data';
            const mimeType = isData ? dataMimeType(file) : mediaMimeType(file);
            const name = isData
              ? dataSidecarName(
                  file.name,
                  dataSidecarPrefix(await resolveDocBasename(workspaceContainer)),
                )
              : file.name;
            const relativePath = await addMediaUnderUnusedName(
              mediaProvider,
              name,
              await file.arrayBuffer(),
              mimeType,
            );
            stored.push([relativePath, file.name, mimeType]);
          } catch (error: unknown) {
            failed.push({ what: `${file.name} was not added`, error });
          }
        }
        // Reported in one go: a render between two reports can move the caret
        // the host inserts at, which would turn their order around.
        for (const upload of stored) {
          try {
            const inserting = onMediaUploaded?.(...upload);
            if (inserting) await inserting;
          } catch {
            /* callback is a nice-to-have; don't abort the upload batch */
          }
        }
        try {
          await updateEntries(mediaProvider);
        } catch (error: unknown) {
          failed.push({ what: 'The files could not be listed', error });
        }
      } finally {
        reportProblems(failed);
        setLoading(false);
      }
    },
    [mediaProvider, onMediaUploaded, reportProblems, updateEntries, workspaceContainer],
  );

  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      try {
        await uploadFiles(Array.from(e.target.files ?? []));
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    },
    [uploadFiles],
  );

  const handleDragEnter = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (!canAdd || loading || !dataTransferMayContainMedia(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      dropDepthRef.current += 1;
      setIsDropActive(true);
    },
    [canAdd, loading],
  );

  const handleDragOver = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (!canAdd || loading || !dataTransferMayContainMedia(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'copy';
    },
    [canAdd, loading],
  );

  const handleDragLeave = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (!isDropActive) return;
      event.preventDefault();
      event.stopPropagation();
      dropDepthRef.current = Math.max(0, dropDepthRef.current - 1);
      if (dropDepthRef.current === 0) setIsDropActive(false);
    },
    [isDropActive],
  );

  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      const files = Array.from(event.dataTransfer.files);
      if (!canAdd || (!isDropActive && !files.some(isMediaFile))) return;
      event.preventDefault();
      event.stopPropagation();
      dropDepthRef.current = 0;
      setIsDropActive(false);
      // The drop is taken from the editor below, so none of its files may be left out.
      void uploadFiles(files);
    },
    [canAdd, isDropActive, uploadFiles],
  );

  const handleRemoveEntry = useCallback(
    async (entry: MediaEntry) => {
      if (!mediaProvider || readOnly) return;
      setContextMenu(null);
      setProblems([]);
      setLoading(true);
      try {
        await mediaProvider.removeMedia(entry.name);
        if (onMediaRemoved) {
          try {
            await onMediaRemoved(entry.name, entry);
          } catch (err: unknown) {
            console.warn(
              '[squisq-editor] Failed to remove media reference from document:',
              err instanceof Error ? err.message : err,
            );
          }
        }
        await updateEntries(mediaProvider);
      } catch (error: unknown) {
        reportProblems([{ what: `${basenameForPath(entry.name)} was not removed`, error }]);
      } finally {
        setLoading(false);
      }
    },
    [mediaProvider, onMediaRemoved, readOnly, reportProblems, updateEntries],
  );

  const handleDownloadEntry = useCallback(
    async (entry: MediaEntry) => {
      if (!mediaProvider || downloadingPath !== null) return;
      setDownloadingPath(entry.name);
      try {
        const url = await mediaProvider.resolveUrl(entry.name);
        triggerBrowserDownload(url, basenameForPath(entry.name));
      } catch (err: unknown) {
        console.warn(
          '[squisq-editor] Failed to download media file:',
          err instanceof Error ? err.message : err,
        );
      } finally {
        setDownloadingPath(null);
      }
    },
    [downloadingPath, mediaProvider],
  );

  const openContextMenu = useCallback(
    (entry: MediaEntry, x: number, y: number) => {
      // Remove is the menu's only item.
      if (!readOnly) setContextMenu({ entry, x, y });
    },
    [readOnly],
  );

  // A preview belongs to the provider that resolved its URL, and a problem to
  // the one that had it.
  useEffect(() => {
    setPreview(null);
    setProblems([]);
  }, [mediaProvider]);

  const openPreview = useCallback(
    async (entry: MediaEntry) => {
      if (!mediaProvider || squisqMediaKind(entry.mimeType) === 'file') return;
      const thumb = thumbUrls[entry.name];
      setPreview({ entry, src: thumb ?? null, failed: false });
      if (thumb !== undefined) return;
      let src: string | null = null;
      try {
        src = isImageMime(entry.mimeType)
          ? await resolveThumbnailUrl(mediaProvider, entry.name)
          : await mediaProvider.resolveUrl(entry.name);
      } catch {
        // shown as an unpreviewable file
      }
      setPreview((current) =>
        current?.entry.name === entry.name ? { entry, src, failed: src === null } : current,
      );
    },
    [mediaProvider, thumbUrls],
  );

  const closePreview = useCallback(() => setPreview(null), []);

  const removeLabel = contextMenu
    ? isImageMime(contextMenu.entry.mimeType)
      ? 'Remove image'
      : 'Remove file'
    : 'Remove file';

  const menuLeft = contextMenu ? Math.min(contextMenu.x, Math.max(8, window.innerWidth - 168)) : 0;
  const menuTop = contextMenu ? Math.min(contextMenu.y, Math.max(8, window.innerHeight - 48)) : 0;

  const contextMenuStyle = {
    left: menuLeft,
    top: menuTop,
  };

  const handleItemKeyDown = useCallback(
    (entry: MediaEntry, event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        // Enter on the row's own Download button belongs to that button.
        if (event.target !== event.currentTarget) return;
        if (squisqMediaKind(entry.mimeType) === 'file') return;
        event.preventDefault();
        void openPreview(entry);
        return;
      }
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      openContextMenu(entry, rect.left + 16, rect.top + 16);
    },
    [openContextMenu, openPreview],
  );

  const previewKind = preview ? squisqMediaKind(preview.entry.mimeType) : 'file';

  return (
    <>
      <div
        className={[
          'squisq-media-bin',
          isDark ? 'squisq-media-bin--dark' : '',
          isDropActive ? 'squisq-media-bin--drop-active' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        aria-busy={loading}
        {...ownsContextMenuProps}
      >
        <div className="squisq-media-bin-header">
          <span className="squisq-media-bin-title">
            Attachments {entries.length > 0 && `(${entries.length})`}
          </span>

          <div className="squisq-media-bin-actions">
            {onRecord && !readOnly && (
              <button
                type="button"
                className="squisq-media-bin-record"
                onClick={onRecord}
                disabled={!mediaProvider}
                title={
                  mediaProvider
                    ? 'Record media'
                    : 'Load a content zip or select a storage slot first'
                }
                aria-label="Record media"
                aria-haspopup="dialog"
                aria-expanded={isRecorderOpen}
              >
                <span className="squisq-media-bin-action-icon" aria-hidden="true">
                  <span className="squisq-media-bin-record-dot" />
                </span>
                <span>Record</span>
              </button>
            )}

            {!readOnly && (
              <button
                type="button"
                className="squisq-media-bin-upload"
                onClick={handleUploadClick}
                disabled={!mediaProvider || loading}
                title={
                  mediaProvider ? 'Add files' : 'Load a content zip or select a storage slot first'
                }
                aria-label="Add files"
              >
                <svg
                  className="squisq-media-bin-add-icon"
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M8 3v10M3 8h10" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {problems.length > 0 && (
          <div className="squisq-media-bin-problems" role="alert">
            <div>
              {problems.map((problem, index) => (
                <div key={index}>{problem}</div>
              ))}
            </div>
            <button type="button" aria-label="Dismiss" onClick={() => setProblems([])}>
              ×
            </button>
          </div>
        )}

        <div className="squisq-media-bin-list" ref={listRef}>
          {!mediaProvider && (
            <div className="squisq-media-bin-empty">
              No media context.
              <br />
              Load a content zip or select a storage slot.
            </div>
          )}

          {mediaProvider && entries.length === 0 && !loading && problems.length === 0 && (
            <div className="squisq-media-bin-empty">No files yet.</div>
          )}

          {entries.map((entry) => {
            const thumb = thumbUrls[entry.name];
            const basename = basenameForPath(entry.name);
            const isUnused = !!usedMediaPaths && !usedMediaPaths.has(entry.name);
            const isPreviewable = squisqMediaKind(entry.mimeType) !== 'file';

            const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
              const payload = fileReference(entry.name, basename, entry.mimeType);
              e.dataTransfer.setData(SQUISQ_MEDIA_MIME, JSON.stringify(payload));
              e.dataTransfer.setData('text/plain', buildSquisqMediaReference(payload));
              e.dataTransfer.effectAllowed = 'copy';
            };

            return (
              <div
                key={entry.name}
                data-media-path={entry.name}
                className={[
                  'squisq-media-bin-item',
                  isPreviewable ? 'squisq-media-bin-item--previewable' : '',
                  entry.name === highlightPath ? 'squisq-media-bin-item--highlight' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                title={`${entry.name}\n${entry.mimeType}\n${formatSize(entry.size)}`}
                draggable
                tabIndex={0}
                onClick={isPreviewable ? () => void openPreview(entry) : undefined}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openContextMenu(entry, e.clientX, e.clientY);
                }}
                onDragStart={handleDragStart}
                onKeyDown={(e) => handleItemKeyDown(entry, e)}
              >
                {thumb ? (
                  <img
                    src={thumb}
                    alt={basename}
                    className="squisq-media-bin-thumb"
                    draggable={false}
                  />
                ) : (
                  <span className="squisq-media-bin-icon">{iconForMime(entry.mimeType)}</span>
                )}

                <div className="squisq-media-bin-meta">
                  <div className="squisq-media-bin-name">{basename}</div>
                  <div className="squisq-media-bin-detail-row">
                    <span className="squisq-media-bin-size">{formatSize(entry.size)}</span>
                    {isUnused && (
                      <span className="squisq-media-bin-unused-badge" title="Not used in document">
                        Unused
                      </span>
                    )}
                  </div>
                </div>

                {allowBinaryDownloads && (
                  <button
                    type="button"
                    className="squisq-media-bin-download"
                    title={`Download ${basename}`}
                    aria-label={`Download ${basename}`}
                    disabled={!mediaProvider || downloadingPath !== null}
                    draggable={false}
                    onClick={(event) => {
                      event.stopPropagation();
                      void handleDownloadEntry(entry);
                    }}
                    onDragStart={(event) => event.preventDefault()}
                  >
                    <span aria-hidden="true">{downloadingPath === entry.name ? '…' : '↓'}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {isDropActive && (
          <div className="squisq-media-bin-drop-target" aria-hidden="true">
            <span className="squisq-media-bin-drop-target-icon">+</span>
            <strong>Drop media here</strong>
            <span>Attach to this document</span>
          </div>
        )}

        {contextMenu && !readOnly && (
          <div
            ref={contextMenuRef}
            className="squisq-media-bin-context-menu"
            role="menu"
            aria-label={`${contextMenu.entry.name} actions`}
            style={contextMenuStyle}
          >
            <button
              type="button"
              role="menuitem"
              className="squisq-media-bin-context-menu-item squisq-media-bin-context-menu-item--danger"
              onClick={() => handleRemoveEntry(contextMenu.entry)}
              disabled={!mediaProvider || loading}
            >
              {removeLabel}
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />
      </div>

      {preview && previewKind !== 'file' && (
        <MediaPreviewDialog
          kind={previewKind}
          name={basenameForPath(preview.entry.name)}
          detail={`${formatSize(preview.entry.size)} · ${preview.entry.mimeType}`}
          src={preview.src}
          failed={preview.failed}
          isDark={isDark}
          onClose={closePreview}
        />
      )}
    </>
  );
}
