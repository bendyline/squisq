/**
 * FileToolbar — Download and Upload controls for the dev site.
 *
 * Download: Saves the document in one of the `DownloadFormat`s, or opens the
 *           export dialog or the video / animated GIF one.
 * Upload:   Ingests markdown/text directly, or converts a document
 *           (`IMPORTABLE_DOCUMENT_EXTENSIONS`) to markdown and replaces the
 *           editor content. Conversion runs behind an `ImportProgressModal`,
 *           since an office import is slow enough to look like a hang.
 *           When a storage slot is active, also accepts images
 *           (`IMAGE_EXTENSIONS`), stored in the slot and inserted as markdown.
 */

import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { Doc } from '@bendyline/squisq/schemas';
import { ExportConfigModal } from './ExportConfigModal';
import { LazyVideoExportModal } from './LazyVideoExportModal';
import { SITE_FFMPEG_WASM_CONFIG } from './ffmpegWasmConfig';
import { prepareVideoExportDoc } from './exportPreparation';
import { buildQuickDownload } from './quickDownload';
import type { DownloadFormat } from './quickDownload';
import type { ContentContainer } from '@bendyline/squisq/storage';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { addSlotMedia } from './slotStorage';
import { buildExportFilename, downloadBlob } from './exportFilename';
import {
  IMPORTABLE_DOCUMENT_EXTENSIONS,
  describeImportError,
  extensionOf,
  imageMarkdown,
  importDocumentFile,
  isImportableDocument,
} from './documentImport';
import { ImportProgressModal, type ImportProgressState } from './ImportProgressModal';

// ============================================
// Types
// ============================================

interface FileToolbarProps {
  /** Current markdown source from the editor */
  currentSource: string;
  /** Called when an uploaded file is ingested */
  onImport: (markdown: string) => void;
  /** Called when a zip file is uploaded — provides the container for the caller to create a MediaProvider */
  onZipImport: (markdown: string, container: ContentContainer) => void;
  /** Active MediaProvider (used to include media when downloading as zip) */
  mediaProvider: MediaProvider | null;
  /**
   * Active workspace-scoped ContentContainer — the folder holding the
   * doc, its sibling docs, and asset sidecars. When supplied, the
   * export dialog unlocks the recursive "Export linked documents"
   * option. Without it, only single-doc plain-HTML export is offered.
   */
  workspaceContainer?: ContentContainer | null;
  /** Whether the site is in dark mode */
  isDark: boolean;
  /** Currently active storage slot (null = none). Images require a slot. */
  activeSlot: number | null;
}

/** File extensions treated as images (stored in slot media, not imported as docs) */
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg']);

/** Text formats the editor loads verbatim, with no conversion pass. */
const TEXT_EXTENSIONS: readonly string[] = ['md', 'markdown', 'txt'];

/** Every extension the upload input offers, derived so the three lists can't drift. */
const UPLOAD_EXTENSIONS: readonly string[] = [
  ...TEXT_EXTENSIONS,
  ...IMPORTABLE_DOCUMENT_EXTENSIONS,
  ...IMAGE_EXTENSIONS,
];

const UPLOAD_ACCEPT = UPLOAD_EXTENSIONS.map((ext) => `.${ext}`).join(',');
const UPLOAD_SUPPORTED_SUMMARY = UPLOAD_EXTENSIONS.map((ext) => `.${ext}`).join(', ');

// ============================================
// Styles (inline, matching the existing top bar)
// ============================================

function buttonStyle(active = false): React.CSSProperties {
  return {
    fontSize: 13,
    fontFamily: 'system-ui, -apple-system, sans-serif',
    padding: '4px 12px',
    cursor: 'pointer',
    background: active ? '#8B6914' : '#E8DFC6',
    color: active ? '#fff' : '#4a3c1f',
    border: `1px solid ${active ? '#7a5c10' : '#c9b98a'}`,
    borderRadius: 0,
    position: 'relative' as const,
  };
}

const dropdownStyle: React.CSSProperties = {
  position: 'absolute',
  top: '100%',
  left: 0,
  marginTop: 4,
  minWidth: 160,
  background: '#FFFDF7',
  border: '1px solid #c9b98a',
  borderRadius: 0,
  boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
  zIndex: 100,
  overflow: 'hidden',
};

const dropdownItemStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '8px 14px',
  fontSize: 13,
  fontFamily: 'system-ui, -apple-system, sans-serif',
  textAlign: 'left',
  background: 'transparent',
  color: '#4a3c1f',
  border: 'none',
  cursor: 'pointer',
};

// ============================================
// Helpers
// ============================================

function filenameForFormat(format: DownloadFormat, currentSource: string): string {
  const ext = format === 'htmlzip' ? 'html.zip' : format;
  return buildExportFilename(currentSource, ext);
}

// ============================================
// Component
// ============================================

export function FileToolbar({
  currentSource,
  onImport,
  onZipImport,
  mediaProvider,
  workspaceContainer,
  isDark,
  activeSlot,
}: FileToolbarProps) {
  const [showDownload, setShowDownload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showVideoModal, setShowVideoModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  /** Non-null while a document conversion is running, or after one failed. */
  const [importState, setImportState] = useState<ImportProgressState | null>(null);
  const [videoExportDoc, setVideoExportDoc] = useState<Doc | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // The slides the video exporter plays. Their files (narration, video lengths,
  // data tables) are read asynchronously.
  useEffect(() => {
    if (!showVideoModal) {
      setVideoExportDoc(null);
      return;
    }
    let cancelled = false;
    prepareVideoExportDoc(currentSource, {}, workspaceContainer, mediaProvider).then(
      (doc) => {
        if (!cancelled) setVideoExportDoc(doc);
      },
      (err: unknown) => {
        if (cancelled) return;
        console.error('Video export failed:', err);
        setShowVideoModal(false);
        alert(`Video export failed: ${err instanceof Error ? err.message : String(err)}`);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [showVideoModal, currentSource, workspaceContainer, mediaProvider]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!showDownload) return;
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDownload(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [showDownload]);

  const handleDownload = async (format: DownloadFormat) => {
    setShowDownload(false);
    setBusy(true);
    try {
      const warnings = new Set<string>();
      const blob = await buildQuickDownload(format, currentSource, {
        mediaProvider,
        workspaceContainer,
        onWarning: (message) => warnings.add(message),
      });
      downloadBlob(blob, filenameForFormat(format, currentSource));
      if (warnings.size > 0) {
        alert(`Saved, with something to check:\n\n${[...warnings].join('\n')}`);
      }
    } catch (err: unknown) {
      console.error('Download failed:', err);
      alert('Download failed — see console for details.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadClick = () => fileInputRef.current?.click();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setBusy(true);
    try {
      const ext = extensionOf(file.name);

      if (TEXT_EXTENSIONS.includes(ext)) {
        const text = await file.text();
        onImport(text);
      } else if (isImportableDocument(file.name)) {
        // Every non-markdown document format converts through one pipeline.
        // The dialog goes up before the first await so a slow converter never
        // leaves the page silently frozen.
        setImportState({
          phase: 'working',
          progress: { stage: 'reading', fileName: file.name, formatLabel: ext.toUpperCase() },
        });
        try {
          const result = await importDocumentFile(file, (progress) =>
            setImportState({ phase: 'working', progress }),
          );
          setImportState(null);
          // A container-backed import (DOCX/PPTX/PDF/zip) also carries the
          // document's extracted media, so it becomes the workspace.
          if (result.container) {
            onZipImport(result.markdown, result.container);
          } else {
            onImport(result.markdown);
          }
          if (!result.markdown.trim()) {
            // Scanned PDFs and image-only decks are the common cause, and an
            // empty editor with no explanation reads as a failed upload.
            alert(
              `${file.name} imported, but no text could be extracted from it. ` +
                'It may be image-only (a scan) rather than text.',
            );
          }
        } catch (err: unknown) {
          console.error('Import failed:', err);
          setImportState({
            phase: 'error',
            fileName: file.name,
            message: describeImportError(err, file.name),
          });
        }
      } else if (IMAGE_EXTENSIONS.has(ext)) {
        if (activeSlot === null) {
          alert('Select a storage slot first to upload images.');
          return;
        }
        const buffer = await file.arrayBuffer();
        const mimeType = file.type || `image/${ext === 'jpg' ? 'jpeg' : ext}`;
        const relativePath = await addSlotMedia(activeSlot, file.name, buffer, mimeType);
        // Insert markdown image reference at the end of the current source
        onImport(`${currentSource}\n${imageMarkdown(file.name, relativePath)}`);
      } else {
        alert(`Unsupported file type: .${ext}\nSupported: ${UPLOAD_SUPPORTED_SUMMARY}`);
      }
    } catch (err: unknown) {
      console.error('Import failed:', err);
      alert('Import failed — see console for details.');
    } finally {
      setBusy(false);
      // Reset so re-uploading the same file triggers onChange
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <>
      {/* Direct debug entry point for exercising the full export experience. */}
      <button
        type="button"
        onClick={() => setShowExportModal(true)}
        disabled={busy}
        aria-haspopup="dialog"
        aria-expanded={showExportModal}
        data-testid="open-export-dialog"
        style={buttonStyle(showExportModal)}
        title="Open export options"
      >
        Export…
      </button>

      <div ref={dropdownRef} style={{ position: 'relative', display: 'inline-block' }}>
        <button
          onClick={() => setShowDownload((v) => !v)}
          disabled={busy}
          style={buttonStyle(showDownload)}
          title="Download current document"
        >
          {busy ? '…' : '↓ Download'}
        </button>
        {showDownload && (
          <div style={dropdownStyle}>
            <button
              style={{ ...dropdownItemStyle, fontWeight: 500 }}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => {
                setShowDownload(false);
                setShowExportModal(true);
              }}
            >
              Export with options...
            </button>
            <div style={{ height: 1, background: '#c9b98a', margin: '4px 0' }} />
            <button
              style={dropdownItemStyle}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => handleDownload('md')}
            >
              Markdown (.md)
            </button>
            <button
              style={dropdownItemStyle}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => handleDownload('docx')}
            >
              Word (.docx)
            </button>
            <button
              style={dropdownItemStyle}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => handleDownload('pptx')}
            >
              PowerPoint (.pptx)
            </button>
            <button
              style={dropdownItemStyle}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => handleDownload('pdf')}
            >
              PDF (.pdf)
            </button>
            <button
              style={dropdownItemStyle}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => handleDownload('txt')}
            >
              Plain Text (.txt)
            </button>
            <button
              style={dropdownItemStyle}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => handleDownload('zip')}
            >
              Content Zip (.zip)
            </button>
            <div style={{ height: 1, background: '#c9b98a', margin: '4px 0' }} />
            <button
              style={dropdownItemStyle}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => handleDownload('html')}
            >
              Standalone HTML (.html)
            </button>
            <button
              style={dropdownItemStyle}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => handleDownload('htmlzip')}
            >
              HTML Zip (.zip)
            </button>
            <div style={{ height: 1, background: '#c9b98a', margin: '4px 0' }} />
            <button
              style={dropdownItemStyle}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#F3EBD6')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              onClick={() => {
                setShowDownload(false);
                setShowVideoModal(true);
              }}
            >
              Video / Animated GIF
            </button>
          </div>
        )}
      </div>

      <button
        onClick={handleUploadClick}
        disabled={busy}
        style={buttonStyle()}
        title={`Upload a document or image (${UPLOAD_SUPPORTED_SUMMARY})`}
      >
        ↑ Upload
      </button>

      <input
        ref={fileInputRef}
        type="file"
        data-testid="site-upload-input"
        accept={UPLOAD_ACCEPT}
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      {importState &&
        createPortal(
          <ImportProgressModal
            state={importState}
            colorScheme={isDark ? 'dark' : 'light'}
            onClose={() => setImportState(null)}
          />,
          document.body,
        )}

      {showVideoModal &&
        videoExportDoc &&
        createPortal(
          <LazyVideoExportModal
            doc={videoExportDoc}
            mediaProvider={mediaProvider ?? undefined}
            defaultConfig={{ ffmpegWasm: SITE_FFMPEG_WASM_CONFIG }}
            colorScheme={isDark ? 'dark' : 'light'}
            onClose={() => setShowVideoModal(false)}
          />,
          document.body,
        )}

      {showExportModal &&
        createPortal(
          <ExportConfigModal
            currentSource={currentSource}
            mediaProvider={mediaProvider}
            colorScheme={isDark ? 'dark' : 'light'}
            workspaceContainer={workspaceContainer}
            onClose={() => setShowExportModal(false)}
          />,
          document.body,
        )}
    </>
  );
}
