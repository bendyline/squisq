/**
 * ExportConfigModal — Modal for configuring theme, transform, format,
 * and rendering mode before exporting a document.
 *
 * The host supplies its resolved color scheme so this portaled dialog stays
 * visually consistent with the page that opened it.
 */

import { useState, useEffect, useMemo, useRef, useId } from 'react';
import { useModalDialog } from '@bendyline/squisq-react';
import { createPortal } from 'react-dom';
import { stringifyMarkdown, inferDocumentTitle } from '@bendyline/squisq/markdown';
import { getThemeSummaries, resolveTheme } from '@bendyline/squisq/schemas';
import { getTransformStyleSummaries } from '@bendyline/squisq/transform';
import type { Doc, MediaProvider } from '@bendyline/squisq/schemas';
import type { MarkdownDocument } from '@bendyline/squisq/markdown';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { buildPreviewDoc, PlainHtmlPreview } from '@bendyline/squisq-editor-react';
import {
  collectAudioForHtmlExport,
  collectContentContainer,
  collectImagesForHtmlExport,
  collectMediaBytes,
} from './exportHelpers';
import { LazyVideoExportModal } from './LazyVideoExportModal';
import {
  attachmentImages,
  documentTheme,
  paperPictureOptions,
  pictureDiagrams,
  pictureSvgAttachments,
  prepareForPlainHtml,
  withDataPreviews,
  withDataTables,
} from './exportDiagrams';
import { DIALOG_PALETTES } from './dialogPalette';
import { downloadBlob, slugifyTitle } from './exportFilename';
import { SITE_FFMPEG_WASM_CONFIG } from './ffmpegWasmConfig';
import {
  prepareExportDoc,
  prepareExportMarkdown,
  prepareRenderedDoc,
  prepareVideoExportDoc,
} from './exportPreparation';
import { buildLinkedHtmlZip, buildPlainHtmlPage, buildPlainHtmlZip } from './plainHtmlExport';

// ── Types ──────────────────────────────────────────────────────────

export interface ExportConfigModalProps {
  currentSource: string;
  mediaProvider: MediaProvider | null;
  /** Resolved host color scheme. Defaults to light for standalone callers. */
  colorScheme?: 'light' | 'dark';
  /**
   * Optional workspace-scoped ContentContainer — when supplied, unlocks
   * the "Export linked documents" toggle for the plain-HTML+zip path.
   * The bundle exporter uses `workspaceContainer.readFile()` to load
   * sibling `.md` files and their image assets. Without it the toggle
   * stays hidden so authors don't see broken settings.
   */
  workspaceContainer?: ContentContainer | null;
  onClose: () => void;
}

type ExportFormat = 'docx' | 'pptx' | 'pdf' | 'html' | 'htmlzip' | 'zip' | 'video';
type RenderMode = 'document' | 'slideshow';
/** HTML output flavor: 'rendered' uses SquisqPlayer + SVG cards; 'plain'
 *  produces the semantic HTML of the Document preview. */
type HtmlStyle = 'rendered' | 'plain';

// ── Styles ─────────────────────────────────────────────────────────

const overlayStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 10000,
};

const modalStyle: React.CSSProperties = {
  borderRadius: 0,
  padding: '24px 28px',
  width: 'calc(100vw - 32px)',
  boxSizing: 'border-box',
  maxHeight: 'calc(100dvh - 32px)',
  overflowY: 'auto',
  maxWidth: 480,
  boxShadow: '0 8px 32px rgba(0,0,0,0.18)',
  fontFamily: 'system-ui, -apple-system, sans-serif',
};

/** Wider variant used when the plain-HTML preview pane is on. */
const modalStyleWide: React.CSSProperties = {
  ...modalStyle,
  maxWidth: 960,
};

const titleStyle: React.CSSProperties = {
  margin: '0 0 16px 0',
  fontSize: 18,
  fontWeight: 600,
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 500,
  marginBottom: 4,
};

const selectStyle: React.CSSProperties = {
  width: '100%',
  padding: '6px 8px',
  fontSize: 13,
  fontFamily: 'inherit',
  borderRadius: 0,
  marginBottom: 12,
};

const btnPrimary: React.CSSProperties = {
  padding: '8px 20px',
  fontSize: 14,
  fontFamily: 'inherit',
  fontWeight: 500,
  cursor: 'pointer',
  color: '#fff',
  borderRadius: 0,
};

const btnSecondary: React.CSSProperties = {
  padding: '8px 20px',
  fontSize: 14,
  fontFamily: 'inherit',
  fontWeight: 500,
  cursor: 'pointer',
  borderRadius: 0,
};

const hintStyle: React.CSSProperties = {
  fontSize: 11,
  marginTop: -8,
  marginBottom: 12,
};

// ── Helpers ────────────────────────────────────────────────────────

const FORMAT_LABELS: Record<ExportFormat, string> = {
  docx: 'Word (.docx)',
  pptx: 'PowerPoint (.pptx)',
  pdf: 'PDF (.pdf)',
  html: 'Standalone HTML (.html)',
  htmlzip: 'HTML + Assets (.zip)',
  zip: 'Content Zip (.zip)',
  video: 'Video / Animated GIF',
};

/** Formats that support render mode (document vs slideshow) selection */
const VISUAL_FORMATS: ExportFormat[] = ['html', 'htmlzip'];

// ── Component ──────────────────────────────────────────────────────

export function ExportConfigModal({
  currentSource,
  mediaProvider,
  colorScheme = 'light',
  workspaceContainer,
  onClose,
}: ExportConfigModalProps) {
  const [format, setFormat] = useState<ExportFormat>('html');
  const [renderMode, setRenderMode] = useState<RenderMode>('document');
  const [htmlStyle, setHtmlStyle] = useState<HtmlStyle>('rendered');
  const [followLinks, setFollowLinks] = useState<boolean>(false);
  // Whether the workspace actually holds documents this one could link TO.
  // Every workspace has a container, even an empty one, so its presence proves nothing.
  const [hasLinkableDocuments, setHasLinkableDocuments] = useState(false);
  const [themeId, setThemeId] = useState<string>('');
  const [transformStyle, setTransformStyle] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What the file just saved leaves out. */
  const [warnings, setWarnings] = useState<readonly string[]>([]);
  const [showVideoModal, setShowVideoModal] = useState(false);
  const [videoExportDoc, setVideoExportDoc] = useState<Doc | null>(null);

  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const id = useId();
  useModalDialog({ rootRef: overlayRef, dialogRef, onClose, closeOnEscape: !busy });

  useEffect(() => {
    let cancelled = false;
    if (!workspaceContainer) {
      setHasLinkableDocuments(false);
      return;
    }
    workspaceContainer
      .listFiles()
      .then((entries) => {
        if (cancelled) return;
        setHasLinkableDocuments(entries.some((entry) => entry.path.toLowerCase().endsWith('.md')));
      })
      .catch(() => {
        if (!cancelled) setHasLinkableDocuments(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceContainer]);

  const themes = getThemeSummaries();
  const transforms = getTransformStyleSummaries();
  const palette = DIALOG_PALETTES[colorScheme];
  const modalColorStyle: React.CSSProperties = {
    background: palette.surface,
    border: `1px solid ${palette.border}`,
    color: palette.text,
    colorScheme,
  };
  const themedTitleStyle: React.CSSProperties = { ...titleStyle, color: palette.heading };
  const themedLabelStyle: React.CSSProperties = { ...labelStyle, color: palette.label };
  const themedSelectStyle: React.CSSProperties = {
    ...selectStyle,
    border: `1px solid ${palette.border}`,
    background: palette.control,
    color: palette.text,
    colorScheme,
  };
  const themedHintStyle: React.CSSProperties = { ...hintStyle, color: palette.muted };
  const themedPrimaryButtonStyle: React.CSSProperties = {
    ...btnPrimary,
    background: palette.primary,
    border: `1px solid ${palette.primaryBorder}`,
  };
  const themedSecondaryButtonStyle: React.CSSProperties = {
    ...btnSecondary,
    background: palette.secondary,
    color: palette.text,
    border: `1px solid ${palette.border}`,
  };

  const isHtmlFormat = VISUAL_FORMATS.includes(format);
  // Plain HTML doesn't need the rendered-vs-slideshow Mode selector
  // (it's always a flowing document). Hiding it when style=plain keeps
  // the dialog from offering settings that won't apply.
  const showModeSelector = isHtmlFormat && htmlStyle !== 'plain';
  const showStyleSelector = isHtmlFormat;
  const showPreview = isHtmlFormat && htmlStyle === 'plain';
  /** Apply transform and return final MarkdownDocument */
  const prepareMarkdown = (): MarkdownDocument =>
    prepareExportMarkdown(currentSource, {
      transformStyle,
      themeId,
      applyTransform: !(isHtmlFormat && htmlStyle === 'plain'),
    });

  // As the plain export themes the page: the chosen theme, or the document's own.
  const previewTheme = useMemo(
    () =>
      showPreview
        ? documentTheme(prepareExportMarkdown(currentSource, { themeId, applyTransform: false }))
        : undefined,
    [showPreview, currentSource, themeId],
  );

  const handleExport = async () => {
    // Video format delegates to VideoExportModal
    if (format === 'video') {
      setBusy(true);
      setError(null);
      try {
        setVideoExportDoc(
          await prepareVideoExportDoc(
            currentSource,
            { transformStyle, themeId },
            workspaceContainer,
            mediaProvider,
          ),
        );
        setShowVideoModal(true);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    setError(null);
    setWarnings([]);
    const found = new Set<string>();
    const onWarning = (message: string) => void found.add(message);
    try {
      const mdDoc = prepareMarkdown();
      const ts = new Date().toISOString().slice(0, 10);
      // The title slug (or "document") plus the ISO date; each format adds its extension.
      const filenameStem = `${slugifyTitle(inferDocumentTitle(mdDoc) ?? 'document')}-${ts}`;
      const exportThemeId = themeId || undefined;

      switch (format) {
        case 'docx': {
          const { markdownDocToDocx } = await import('@bendyline/squisq-formats/docx');
          const dataDoc = await withDataTables(mdDoc, workspaceContainer, onWarning);
          const look = paperPictureOptions(mdDoc, 'docx');
          const pictured = await pictureDiagrams(dataDoc, undefined, onWarning, look);
          // SVG islands and attached SVGs go in as vector art; their pictures
          // are only the PNG fallback Word stores beside it.
          const { svg } = await pictureDiagrams(dataDoc, ['svg'], onWarning, look);
          const attachments = await collectMediaBytes(mediaProvider, onWarning);
          const svgAttachments = await pictureSvgAttachments(attachments, onWarning);
          const buf = await markdownDocToDocx(pictured.markdownDoc, {
            themeId: exportThemeId,
            images: new Map([...(await attachmentImages(attachments)), ...pictured.images]),
            svgIslandFallbacks: new Map([...svg, ...svgAttachments]),
          });
          downloadBlob(
            new Blob([buf], {
              type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            }),
            `${filenameStem}.docx`,
          );
          break;
        }
        case 'pptx': {
          // A .pptx is the slideshow rendition, so export the Doc rather than
          // the markdown: `docToPptx` runs the same projection the preview
          // player does, one authored block per slide plus the cover. The
          // markdown path segmented on H1/H2 headings only, so `###` slides
          // were folded into their parent section.
          const { docToPptx } = await import('@bendyline/squisq-formats/pptx');
          const images = await collectMediaBytes(mediaProvider, onWarning);
          const exportDoc = await withDataPreviews(
            prepareExportDoc(currentSource, { transformStyle, themeId }),
            workspaceContainer,
            onWarning,
          );
          // Drawings, timelines and ASCII diagrams export as native shapes;
          // Mermaid needs a picture, and an SVG island's picture is the PNG
          // fallback stored beside its vector art.
          const { mermaid, svg } = await pictureDiagrams(mdDoc, ['mermaid', 'svg'], onWarning);
          const svgAttachments = await pictureSvgAttachments(images, onWarning);
          const buf = await docToPptx(exportDoc, {
            themeId: exportThemeId,
            images,
            diagramImages: new Map([...mermaid, ...svg, ...svgAttachments]),
            onWarning,
          });
          downloadBlob(
            new Blob([buf], {
              type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            }),
            `${filenameStem}.pptx`,
          );
          break;
        }
        case 'pdf': {
          const { markdownDocToPdf } = await import('@bendyline/squisq-formats/pdf');
          // PDF has no vector picture of its own: SVG islands are pictured
          // too, and attached SVGs are replaced by their PNG.
          const pictured = await pictureDiagrams(
            await withDataTables(mdDoc, workspaceContainer, onWarning),
            'all',
            onWarning,
            paperPictureOptions(mdDoc, 'pdf'),
          );
          const attachments = await collectMediaBytes(mediaProvider, onWarning);
          const pdfAttachments = await attachmentImages(
            attachments,
            await pictureSvgAttachments(attachments, onWarning),
          );
          const buf = await markdownDocToPdf(pictured.markdownDoc, {
            themeId: exportThemeId,
            images: new Map([...pdfAttachments, ...pictured.images]),
            onWarning,
          });
          downloadBlob(new Blob([buf], { type: 'application/pdf' }), `${filenameStem}.pdf`);
          break;
        }
        case 'html':
        case 'htmlzip': {
          if (htmlStyle === 'plain') {
            // Plain semantic HTML — no SquisqPlayer, no SVG cards — from
            // `markdownDocToPlainHtml`, which the Document preview uses too.
            const plainOptions = {
              title: inferDocumentTitle(mdDoc) ?? 'Document',
              theme: exportThemeId ? resolveTheme(exportThemeId) : undefined,
              mediaProvider,
              onWarning,
            };
            // No script runs in the page: fill data tables and picture the
            // diagrams and charts the player would draw.
            const prepare = (doc: MarkdownDocument, container = workspaceContainer) =>
              prepareForPlainHtml(doc, container, onWarning, plainOptions.theme);
            if (format === 'html') {
              const html = await buildPlainHtmlPage(await prepare(mdDoc), plainOptions);
              downloadBlob(
                new Blob([html], { type: 'text/html;charset=utf-8' }),
                `${filenameStem}.html`,
              );
            } else {
              // With linked documents: every sibling / child .md file the
              // document links to becomes a page, and links between them
              // point at the pages.
              const zip =
                followLinks && workspaceContainer
                  ? await buildLinkedHtmlZip(
                      workspaceContainer,
                      stringifyMarkdown(mdDoc),
                      prepare,
                      plainOptions,
                    )
                  : await buildPlainHtmlZip(await prepare(mdDoc), plainOptions);
              downloadBlob(zip, `${filenameStem}.html.zip`);
            }
            break;
          }

          const [{ docToHtml, docToHtmlZip }, { PLAYER_BUNDLE }] = await Promise.all([
            import('@bendyline/squisq-formats/html'),
            import('@bendyline/squisq-react/standalone-source'),
          ]);
          const rawDoc = await prepareRenderedDoc(mdDoc, {
            workspaceContainer,
            mediaProvider,
            onWarning,
          });
          const doc = renderMode === 'slideshow' ? buildPreviewDoc(rawDoc) : rawDoc;
          const invalid = doc.diagnostics?.find((item) => item.code === 'presentation-invalid');
          if (invalid) onWarning(`The slides show the sections as written. ${invalid.message}`);
          const images = await collectImagesForHtmlExport(doc, mediaProvider, onWarning);
          const audio = await collectAudioForHtmlExport(doc, workspaceContainer, onWarning);
          const options = {
            playerScript: PLAYER_BUNDLE,
            images,
            ...(audio ? { audio } : {}),
            mode: renderMode === 'slideshow' ? ('slideshow' as const) : ('static' as const),
            themeId: exportThemeId,
            title: inferDocumentTitle(mdDoc),
          };
          if (format === 'html') {
            const html = docToHtml(doc, options);
            downloadBlob(
              new Blob([html], { type: 'text/html;charset=utf-8' }),
              `${filenameStem}.html`,
            );
          } else {
            const blob = await docToHtmlZip(doc, options);
            downloadBlob(blob, `${filenameStem}.html.zip`);
          }
          break;
        }
        case 'zip': {
          const { containerToZip } = await import('@bendyline/squisq-formats/container');
          const blob = await containerToZip(
            await collectContentContainer(
              stringifyMarkdown(mdDoc),
              workspaceContainer,
              mediaProvider,
              onWarning,
            ),
          );
          downloadBlob(blob, `${filenameStem}.zip`);
          break;
        }
      }

      // Stay open when something was left out, so the author reads what.
      if (found.size > 0) setWarnings([...found]);
      else onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div
        ref={overlayRef}
        style={{ ...overlayStyle, background: palette.overlay }}
        data-color-scheme={colorScheme}
        onClick={(e) => {
          if (!busy && e.target === e.currentTarget) onClose();
        }}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          tabIndex={-1}
          style={{ ...(showPreview ? modalStyleWide : modalStyle), ...modalColorStyle }}
        >
          <h2 id={`${id}-title`} style={themedTitleStyle}>
            Export with Options
          </h2>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 20,
              alignItems: 'stretch',
            }}
          >
            <div style={{ flex: showPreview ? '1 1 280px' : '1 1 auto', minWidth: 0 }}>
              <label htmlFor={`${id}-format`} style={themedLabelStyle}>
                Format
              </label>
              <select
                id={`${id}-format`}
                style={themedSelectStyle}
                value={format}
                onChange={(e) => setFormat(e.target.value as ExportFormat)}
                disabled={busy}
              >
                {(Object.keys(FORMAT_LABELS) as ExportFormat[]).map((f) => (
                  <option key={f} value={f}>
                    {FORMAT_LABELS[f]}
                  </option>
                ))}
              </select>

              {/* HTML style — Plain vs Rendered */}
              {showStyleSelector && (
                <>
                  <label style={themedLabelStyle}>Style</label>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                    {(['rendered', 'plain'] as const).map((s) => {
                      const active = htmlStyle === s;
                      return (
                        <button
                          key={s}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setHtmlStyle(s)}
                          disabled={busy}
                          style={{
                            flex: 1,
                            padding: '6px 10px',
                            fontSize: 13,
                            fontFamily: 'inherit',
                            cursor: busy ? 'default' : 'pointer',
                            background: active ? palette.primary : palette.secondary,
                            color: active ? '#fff' : palette.text,
                            border: `1px solid ${active ? palette.primaryBorder : palette.border}`,
                            borderRadius: 0,
                          }}
                        >
                          {s === 'rendered' ? 'Rendered' : 'Plain'}
                        </button>
                      );
                    })}
                  </div>
                  <div style={themedHintStyle}>
                    {htmlStyle === 'rendered'
                      ? 'Uses SquisqPlayer with SVG block cards, themes, and animations.'
                      : 'Plain semantic HTML — no JS, no SVG cards. Matches the Document preview.'}
                  </div>
                </>
              )}

              {/* Export linked documents — only meaningful for plain
                  HTML+zip when the workspace holds other markdown files to
                  follow. We hide the toggle entirely otherwise so authors
                  don't see a setting that can't do anything. */}
              {format === 'htmlzip' && htmlStyle === 'plain' && hasLinkableDocuments && (
                <>
                  <label
                    style={{
                      ...themedLabelStyle,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      marginTop: 4,
                      marginBottom: 4,
                      cursor: busy ? 'default' : 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={followLinks}
                      onChange={(e) => setFollowLinks(e.target.checked)}
                      disabled={busy}
                    />
                    <span>Export linked documents</span>
                  </label>
                  <div style={themedHintStyle}>
                    Recursively bundles every `.md` file the entry document links to (within its
                    folder or any subfolder). Cross-doc links are rewritten from `.md` to `.html` so
                    the result browses as a static site.
                  </div>
                </>
              )}

              {/* Render Mode — for rendered HTML only */}
              {showModeSelector && (
                <>
                  <label htmlFor={`${id}-mode`} style={themedLabelStyle}>
                    Mode
                  </label>
                  <select
                    id={`${id}-mode`}
                    style={themedSelectStyle}
                    value={renderMode}
                    onChange={(e) => setRenderMode(e.target.value as RenderMode)}
                    disabled={busy}
                  >
                    <option value="document">Document (scrollable page)</option>
                    <option value="slideshow">Slideshow (interactive player)</option>
                  </select>
                  <div style={themedHintStyle}>
                    {renderMode === 'document'
                      ? 'Renders as a readable flowing document with embedded images.'
                      : 'Renders as an interactive slideshow with animated block transitions.'}
                  </div>
                </>
              )}

              {/* Theme — applied to both rendered and plain HTML output */}
              <label htmlFor={`${id}-theme`} style={themedLabelStyle}>
                Theme
              </label>
              <select
                id={`${id}-theme`}
                style={themedSelectStyle}
                value={themeId}
                onChange={(e) => setThemeId(e.target.value)}
                disabled={busy}
              >
                <option value="">Default (no theme)</option>
                {themes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>

              {/* Transform — plain HTML preserves markdown as-is, no transform */}
              {htmlStyle !== 'plain' || !isHtmlFormat ? (
                <>
                  <label htmlFor={`${id}-transform`} style={themedLabelStyle}>
                    Transform
                  </label>
                  <select
                    id={`${id}-transform`}
                    style={themedSelectStyle}
                    value={transformStyle}
                    onChange={(e) => setTransformStyle(e.target.value)}
                    disabled={busy}
                  >
                    <option value="">None</option>
                    {transforms.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}

              {error && (
                <div role="alert" style={{ color: palette.danger, fontSize: 13, marginBottom: 12 }}>
                  Export failed: {error}
                </div>
              )}

              {/* What the saved file leaves out */}
              {warnings.length > 0 && (
                <div role="status" style={{ fontSize: 13, marginBottom: 12 }}>
                  The file was saved, with something to check:
                  <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
                    {warnings.map((warning) => (
                      <li key={warning} style={{ overflowWrap: 'anywhere' }}>
                        {warning}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
                <button style={themedSecondaryButtonStyle} onClick={onClose} disabled={busy}>
                  {warnings.length > 0 ? 'Close' : 'Cancel'}
                </button>
                <button style={themedPrimaryButtonStyle} onClick={handleExport} disabled={busy}>
                  {busy ? 'Exporting...' : 'Export'}
                </button>
              </div>
            </div>

            {showPreview && (
              <div
                style={{
                  flex: '1 1 360px',
                  minWidth: 0,
                  border: `1px solid ${palette.border}`,
                  background: palette.control,
                  display: 'flex',
                  flexDirection: 'column',
                  minHeight: 480,
                }}
              >
                <div
                  style={{
                    padding: '6px 10px',
                    borderBottom: `1px solid ${palette.border}`,
                    fontSize: 12,
                    color: palette.muted,
                    background: palette.surface,
                  }}
                >
                  Preview
                </div>
                <div style={{ flex: 1, minHeight: 0 }}>
                  <PlainHtmlPreview
                    markdown={currentSource}
                    mediaProvider={mediaProvider}
                    container={workspaceContainer}
                    theme={previewTheme}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Video export modal — opened when format is 'video' */}
      {showVideoModal &&
        videoExportDoc &&
        createPortal(
          <LazyVideoExportModal
            doc={videoExportDoc}
            mediaProvider={mediaProvider ?? undefined}
            defaultConfig={{ ffmpegWasm: SITE_FFMPEG_WASM_CONFIG }}
            colorScheme={colorScheme}
            onClose={() => {
              setShowVideoModal(false);
              setVideoExportDoc(null);
              onClose();
            }}
          />,
          document.body,
        )}
    </>
  );
}
