/**
 * LinkDialog — modal for inserting or editing a markdown link.
 *
 * Used by both the WYSIWYG and Raw markdown toolbars so the link-editing
 * UX is identical regardless of view. Shows separate fields for the link
 * text (caption) and the URL target so the user can see and edit both.
 *
 * When a `documentLinkProvider` is supplied, the dialog also exposes a
 * second tab — "Browse documents" — that lists neighbor docs from the
 * host's workspace. Selecting one fills the URL with the candidate
 * path (and the caption, if it was still empty), so authors can link
 * `home.md → resume.md` without typing the relative path by hand.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { sanitizeUrl, wikiLinkPath, parseWikiLink } from '@bendyline/squisq/markdown';
import type { DocumentLinkProvider, DocumentLinkCandidate } from './EditorContext';
import { useModalDialog } from './modal/useModalDialog';

/**
 * Display-only: name the offending scheme in the error message. The
 * ALLOW/REJECT decision is always core's `sanitizeUrl` — this regex never
 * gates anything, so it cannot drift into a second policy.
 */
function schemeForMessage(raw: string): string | null {
  const match = /^\s*([a-z][a-z0-9+.-]*)\s*:/i.exec(raw);
  return match ? match[1]!.toLowerCase() : null;
}

export interface LinkDialogProps {
  /** Whether this is a brand-new link (Insert) or an existing one (Update). */
  mode: 'insert' | 'update';
  /** Wiki articles retain their target and optional friendly name. */
  kind?: 'url' | 'wiki';
  /** Initial value for the caption field. */
  initialText: string;
  /** Initial value for the URL field. */
  initialUrl: string;
  /**
   * Confirm — `text` may be empty if the caller wants to fall back to URL
   * as the visible text. Empty `url` means the user cleared it; callers
   * should treat that as "remove link" when in update mode.
   */
  onConfirm: (text: string, url: string) => void;
  /** Dismiss without applying changes. */
  onClose: () => void;
  /**
   * Optional sibling-document picker. When provided, the dialog shows
   * a "Browse documents" tab that queries the provider as the author
   * types and offers click-to-pick suggestions.
   */
  documentLinkProvider?: DocumentLinkProvider | null;
  /**
   * Extra link schemes the host intercepts itself (e.g. an app-internal
   * navigation protocol). Threaded straight into core's `sanitizeUrl` so
   * the dialog accepts exactly what the renderer will later accept —
   * executable schemes stay refused regardless of what's listed here.
   */
  linkSchemes?: readonly string[];
}

/**
 * Centered modal with Text and URL inputs. Submits on Enter, dismisses
 * on Escape or backdrop click. Auto-focuses URL when the text field is
 * already populated; otherwise focuses Text.
 *
 * The URL is validated against core's `sanitizeUrl` — the SAME function
 * `MarkdownRenderer` re-runs on every href at render time. A rejected
 * scheme (`javascript:`, `data:`, `ftp:`, …) is already inert in the
 * player and in exported HTML, so this is not a security boundary; it
 * exists so the author is told immediately instead of silently
 * authoring a link that will never resolve anywhere.
 */
export function LinkDialog({
  mode,
  kind = 'url',
  initialText,
  initialUrl,
  onConfirm,
  onClose,
  documentLinkProvider,
  linkSchemes,
}: LinkDialogProps) {
  const [text, setText] = useState(initialText);
  const [url, setUrl] = useState(initialUrl);
  const [tab, setTab] = useState<'url' | 'documents'>('url');
  const [docQuery, setDocQuery] = useState('');
  const [docResults, setDocResults] = useState<DocumentLinkCandidate[]>([]);
  const [docLoading, setDocLoading] = useState(false);
  const [docFailed, setDocFailed] = useState(false);
  const textRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const docSearchRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLFormElement>(null);
  const headingId = useId();
  const urlErrorId = useId();
  const textErrorId = useId();
  const textLabelId = useId();
  const urlLabelId = useId();
  const initialFocusRef = kind === 'wiki' ? textRef : initialText ? urlRef : textRef;
  useModalDialog({ rootRef: overlayRef, dialogRef, initialFocusRef, onClose });

  // Refresh the document candidate list whenever the user types into
  // the picker or first opens it. Empty query = initial list.
  useEffect(() => {
    if (!documentLinkProvider || tab !== 'documents') return;
    let cancelled = false;
    setDocLoading(true);
    documentLinkProvider(docQuery)
      .then((results) => {
        if (!cancelled) {
          setDocResults(results);
          setDocFailed(false);
          setDocLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDocResults([]);
          setDocFailed(true);
          setDocLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [docQuery, documentLinkProvider, tab]);

  // Auto-focus the search field when the documents tab opens.
  useEffect(() => {
    if (tab === 'documents') {
      const t = setTimeout(() => docSearchRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [tab]);

  // An empty URL is legitimate — callers read it as "remove link" (update)
  // or "do nothing" (insert), so it is never an error here. Anything else
  // must survive the renderer's own sanitizer.
  const urlError = useMemo<string | null>(() => {
    const trimmed = url.trim();
    if (!trimmed) return null;
    if (kind === 'wiki')
      return wikiLinkPath(trimmed)
        ? null
        : 'Use an article name or subfolder/name within this workspace.';
    const allowed = sanitizeUrl(
      trimmed,
      'link',
      linkSchemes ? { extraLinkSchemes: linkSchemes } : undefined,
    );
    if (allowed !== null) return null;
    const scheme = schemeForMessage(trimmed);
    return scheme
      ? `“${scheme}:” links aren’t supported — they won’t open when the document is viewed or exported. Use https:, mailto:, tel:, an anchor like #section, or a relative path.`
      : 'That URL isn’t supported. Use https:, mailto:, tel:, an anchor like #section, or a relative path.';
  }, [url, linkSchemes, kind]);
  const textError =
    kind === 'wiki' && text.trim() && !parseWikiLink(`article|${text.trim()}`)
      ? 'Use a friendly name without brackets, pipes, or line breaks.'
      : null;

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (textError) {
        textRef.current?.focus();
        return;
      }
      if (urlError) {
        urlRef.current?.focus();
        return;
      }
      onConfirm(text, url);
    },
    [text, url, onConfirm, urlError, textError],
  );

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  const isUpdate = mode === 'update';
  const submitLabel = isUpdate ? 'Update' : 'Insert';
  const heading = kind === 'wiki' ? 'Edit wiki link' : isUpdate ? 'Edit link' : 'Insert link';

  const handlePickCandidate = useCallback((candidate: DocumentLinkCandidate) => {
    // Picking a document fills the URL and the caption (when the
    // caption is still empty — preserve any caption the user already
    // typed). Switch back to the URL tab so the result is immediately
    // visible and editable, and so Enter submits the form.
    setUrl(candidate.path);
    setText((existing) => existing || candidate.label);
    setTab('url');
    setTimeout(() => urlRef.current?.focus(), 0);
  }, []);

  return (
    <div ref={overlayRef} className="squisq-link-dialog-overlay" onMouseDown={handleBackdropClick}>
      <form
        ref={dialogRef}
        className="squisq-link-dialog"
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className="squisq-link-dialog-header">
          <h2 id={headingId} className="squisq-link-dialog-title">
            {heading}
          </h2>
          <button
            type="button"
            className="squisq-link-dialog-close"
            onClick={onClose}
            aria-label="Close"
          >
            &times;
          </button>
        </div>
        <div className="squisq-link-dialog-body">
          {documentLinkProvider && kind !== 'wiki' && (
            <div className="squisq-link-dialog-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'url'}
                className={`squisq-link-dialog-tab${tab === 'url' ? ' squisq-link-dialog-tab--active' : ''}`}
                onClick={() => setTab('url')}
              >
                URL
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'documents'}
                className={`squisq-link-dialog-tab${tab === 'documents' ? ' squisq-link-dialog-tab--active' : ''}`}
                onClick={() => setTab('documents')}
              >
                Browse documents
              </button>
            </div>
          )}
          {kind === 'wiki' && (
            <p>Internal article link. Leave the friendly name empty to show the article name.</p>
          )}
          <label className="squisq-link-dialog-field">
            <span id={textLabelId} className="squisq-link-dialog-label">
              {kind === 'wiki' ? 'Friendly name' : 'Text'}
            </span>
            <input
              ref={textRef}
              aria-labelledby={textLabelId}
              type="text"
              className="squisq-link-dialog-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={kind === 'wiki' ? url || 'Use article name' : 'Link caption'}
              aria-invalid={textError ? true : undefined}
              aria-describedby={textError ? textErrorId : undefined}
            />
            {textError && (
              <span id={textErrorId} className="squisq-link-dialog-error" role="alert">
                {textError}
              </span>
            )}
          </label>
          {tab === 'url' ? (
            <label className="squisq-link-dialog-field">
              <span id={urlLabelId} className="squisq-link-dialog-label">
                {kind === 'wiki' ? 'Article target' : 'URL'}
              </span>
              <input
                ref={urlRef}
                aria-labelledby={urlLabelId}
                type="text"
                className={`squisq-link-dialog-input${urlError ? ' squisq-link-dialog-input--invalid' : ''}`}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={kind === 'wiki' ? 'reference/article' : 'https://example.com'}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={urlError ? true : undefined}
                aria-describedby={urlError ? urlErrorId : undefined}
              />
              {urlError ? (
                <span id={urlErrorId} className="squisq-link-dialog-error" role="alert">
                  {urlError}
                </span>
              ) : null}
            </label>
          ) : (
            <div className="squisq-link-dialog-doc-picker">
              <label className="squisq-link-dialog-field">
                <span className="squisq-link-dialog-label">Search</span>
                <input
                  ref={docSearchRef}
                  type="text"
                  className="squisq-link-dialog-input"
                  value={docQuery}
                  onChange={(e) => setDocQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                    // Enter picks the best match; it does not submit the form.
                    e.preventDefault();
                    if (docQuery.trim() && !docLoading && docResults[0]) {
                      handlePickCandidate(docResults[0]);
                    }
                  }}
                  placeholder="Type to filter…"
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>
              <div
                className="squisq-link-dialog-doc-list"
                role="listbox"
                aria-label="Document candidates"
                aria-busy={docLoading}
              >
                {docLoading && docResults.length === 0 ? (
                  <div className="squisq-link-dialog-doc-empty">Loading…</div>
                ) : docFailed ? (
                  <div className="squisq-link-dialog-doc-empty" role="alert">
                    The documents could not be searched.
                  </div>
                ) : docResults.length === 0 ? (
                  <div className="squisq-link-dialog-doc-empty">
                    {docQuery.trim() ? `No matches for "${docQuery.trim()}"` : 'No documents'}
                  </div>
                ) : (
                  docResults.map((c) => (
                    <button
                      key={c.path}
                      type="button"
                      role="option"
                      aria-selected={url === c.path}
                      className={`squisq-link-dialog-doc-item${url === c.path ? ' squisq-link-dialog-doc-item--selected' : ''}`}
                      onClick={() => handlePickCandidate(c)}
                    >
                      <span className="squisq-link-dialog-doc-item-label">{c.label}</span>
                      <span className="squisq-link-dialog-doc-item-path">{c.path}</span>
                      {c.description && (
                        <span className="squisq-link-dialog-doc-item-desc">{c.description}</span>
                      )}
                    </button>
                  ))
                )}
              </div>
              {url && (
                <div className="squisq-link-dialog-doc-current">
                  Selected: <code>{url}</code>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="squisq-link-dialog-footer">
          <button
            type="button"
            className="squisq-link-dialog-btn squisq-link-dialog-btn--secondary"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="squisq-link-dialog-btn squisq-link-dialog-btn--primary"
            disabled={urlError !== null || textError !== null}
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
