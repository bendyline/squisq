/**
 * useFileDrop
 *
 * React hook that manages HTML5 drag-and-drop state for file uploads.
 * Tracks whether files are being dragged over the target element,
 * classifies dragged file types (media vs text), and dispatches
 * drop events to callers.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

// ─── File classification ────────────────────────────────

const MEDIA_EXTENSIONS = new Set([
  'png',
  'apng',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'avif',
  'bmp',
  'ico',
  'mp4',
  'm4v',
  'webm',
  'mov',
  'ogv',
  'mkv',
  'avi',
  'mp3',
  'wav',
  'ogg',
  'oga',
  'opus',
  'aac',
  'm4a',
  'flac',
  'weba',
]);

const TEXT_EXTENSIONS = new Set(['md', 'txt', 'docx']);

/** Sidecar data files: stored under `<docbasename>_files/data/` and inserted
 *  as `{[dataTable src=…]}` reference blocks rather than media or text. Only
 *  the extension counts, because the data readers go by it. */
const DATA_EXTENSIONS = new Set(['csv', 'tsv', 'xlsx', 'parquet']);

/** Types a dragged data file may report before its name is known. */
const DATA_MIME_TYPES = new Set([
  'text/csv',
  'text/tab-separated-values',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.apache.parquet',
]);

export type FileCategory = 'media' | 'text' | 'data' | 'unknown';
export type DragContentType = 'media' | 'text' | 'mixed' | null;
export type DropTarget = 'media' | 'insert' | 'replace';

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function classifyFile(file: { name: string; type: string }): FileCategory {
  const ext = extensionOf(file.name);
  if (MEDIA_EXTENSIONS.has(ext)) return 'media';
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  if (DATA_EXTENSIONS.has(ext)) return 'data';

  // Fallback to MIME type
  if (
    file.type.startsWith('image/') ||
    file.type.startsWith('video/') ||
    file.type.startsWith('audio/')
  ) {
    return 'media';
  }
  if (file.type === 'text/plain' || file.type === 'text/markdown') {
    return 'text';
  }
  return 'unknown';
}

/**
 * Classify dragged items from a DataTransfer during dragenter/dragover.
 * Browsers restrict full file access during drag — only MIME types are
 * available via DataTransferItem.type.
 */
function classifyDataTransferItems(items: DataTransferItemList): DragContentType {
  let hasMedia = false;
  let hasText = false;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== 'file') continue;

    const mime = item.type.toLowerCase();
    if (mime.startsWith('image/') || mime.startsWith('video/') || mime.startsWith('audio/')) {
      hasMedia = true;
    } else if (DATA_MIME_TYPES.has(mime)) {
      // Data files ride the media zone (they land in the container like
      // media does), so a typed csv/xlsx drag activates the drop zones.
      hasMedia = true;
    } else if (
      mime === 'text/plain' ||
      mime === 'text/markdown' ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      hasText = true;
    } else {
      // Unknown MIME — browsers often report '' for many file types during drag.
      // We can't classify, so assume mixed to show all drop zones.
      hasMedia = true;
      hasText = true;
    }
  }

  if (hasMedia && hasText) return 'mixed';
  if (hasMedia) return 'media';
  if (hasText) return 'text';
  return null;
}

// ─── Hook ────────────────────────────────────────────────

export interface UseFileDropOptions {
  /** Called when files are dropped on a specific target zone. */
  onDrop: (files: File[], target: DropTarget) => void;
  /** Whether drop is enabled (default: true) */
  enabled?: boolean;
}

export interface UseFileDropResult {
  /** Whether a drag-with-files is currently hovering over the container */
  isDragging: boolean;
  /** Classification of the dragged content */
  dragContentType: DragContentType;
  /** Attach these to the container element */
  containerProps: {
    onDragEnter: (e: React.DragEvent) => void;
    onDragOver: (e: React.DragEvent) => void;
    onDragLeave: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
  };
  /** Create props for an individual drop zone target */
  zoneProps: (target: DropTarget) => {
    onDragOver: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
  };
}

export function useFileDrop({ onDrop, enabled = true }: UseFileDropOptions): UseFileDropResult {
  const [isDragging, setIsDragging] = useState(false);
  const [dragContentType, setDragContentType] = useState<DragContentType>(null);

  // Counter-based tracking: dragenter/dragleave fire on child elements,
  // so we track a count rather than a boolean.
  const dragCounterRef = useRef(0);

  // True while a drag that originated *inside* this page is in flight.
  // Browsers expose draggable `<img>` elements as virtual files in
  // `dataTransfer.types` (so they can be dropped onto the desktop), so
  // checking for `'Files'` alone can't tell an OS file drop apart from
  // an in-app image reorder. We watch the document-level `dragstart`
  // event — only OS drags from outside the page lack a `dragstart` —
  // and bail out of the overlay logic when this flag is set.
  const inPageDragRef = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    const onStart = () => {
      inPageDragRef.current = true;
    };
    const onEnd = () => {
      inPageDragRef.current = false;
    };
    document.addEventListener('dragstart', onStart, true);
    document.addEventListener('dragend', onEnd, true);
    document.addEventListener('drop', onEnd, true);
    return () => {
      document.removeEventListener('dragstart', onStart, true);
      document.removeEventListener('dragend', onEnd, true);
      document.removeEventListener('drop', onEnd, true);
    };
  }, [enabled]);

  const handleDragEnter = useCallback(
    (e: React.DragEvent) => {
      if (!enabled) return;

      // Drag started inside the page (e.g. repositioning an `<img>`
      // already in the WYSIWYG document, or dragging a thumbnail out of
      // the MediaBin). Do NOT show the file-drop overlay — let
      // ProseMirror handle the in-document move with its dropcursor.
      if (inPageDragRef.current) return;

      // For OS-level drags, the browser sets the special `'Files'`
      // type. Bail out for anything else (text drags between apps,
      // etc.) so we don't flash the overlay on irrelevant gestures.
      const types = e.dataTransfer.types;
      const hasFiles = types && Array.from(types).includes('Files');
      if (!hasFiles) return;

      const classification = e.dataTransfer.items
        ? classifyDataTransferItems(e.dataTransfer.items)
        : 'mixed';
      if (!classification) return;

      e.preventDefault();
      dragCounterRef.current++;

      if (dragCounterRef.current === 1) {
        setIsDragging(true);
        setDragContentType(classification);
      }
    },
    [enabled],
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      if (!enabled) return;
      e.preventDefault();
      // Required to allow drop
      e.dataTransfer.dropEffect = 'copy';
    },
    [enabled],
  );

  const handleDragLeave = useCallback(
    (e: React.DragEvent) => {
      if (!enabled) return;
      e.preventDefault();
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);

      if (dragCounterRef.current === 0) {
        setIsDragging(false);
        setDragContentType(null);
      }
    },
    [enabled],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      if (!enabled) return;
      e.preventDefault();
      dragCounterRef.current = 0;
      setIsDragging(false);
      setDragContentType(null);
      // Actual file handling is done by zone-specific onDrop
    },
    [enabled],
  );

  const zoneProps = useCallback(
    (target: DropTarget) => ({
      onDragOver: (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current = 0;
        setIsDragging(false);
        setDragContentType(null);

        const files = Array.from(e.dataTransfer.files);
        if (files.length > 0) {
          onDrop(files, target);
        }
      },
    }),
    [onDrop],
  );

  return {
    isDragging,
    dragContentType,
    containerProps: {
      onDragEnter: handleDragEnter,
      onDragOver: handleDragOver,
      onDragLeave: handleDragLeave,
      onDrop: handleDrop,
    },
    zoneProps,
  };
}
