/**
 * Header and footer — the dialog behind the toolbar's document action.
 *
 * Two small Squisq editors (the Write view in its compact `chat` host mode,
 * inline formatting and Insert only: a band is one line of inline Markdown,
 * so no headings, lists or block inserts) edit the document's `squisq-header` and
 * `squisq-footer`. Each carries Page number / Page count / Date buttons and a
 * live preview of the band as it renders. Save writes both keys in one
 * frontmatter edit; Cancel and Escape discard.
 */

import {
  Suspense,
  lazy,
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  HEADER_FOOTER_ALIGNS,
  fillHeaderFooterPlaceholders,
  hasHeaderFooterContent,
  parseHeaderFooter,
  type HeaderFooterKind,
} from '@bendyline/squisq/doc';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { MarkdownRenderer } from '@bendyline/squisq-react';
import { useModalDialog } from '../modal/useModalDialog';
import type { EditorColorScheme } from '../EditorContext';
import { HeaderFooterInsertButtons } from './HeaderFooterInsertButtons';
import {
  applyHeaderFooterToSource,
  normalizeHeaderFooterValue,
  readHeaderFooterFromSource,
} from './headerFooterSource';

// Lazy: EditorShell renders the toolbar that opens this dialog.
const EditorShell = lazy(() =>
  import('../EditorShell').then((module) => ({ default: module.EditorShell })),
);

export interface HeaderFooterDialogProps {
  markdownSource: string;
  /** Receives the whole source with the keys written; not called when nothing changed. */
  onSave: (nextSource: string) => void;
  onClose: () => void;
  colorScheme?: EditorColorScheme;
  mediaProvider?: MediaProvider | null;
  linkSchemes?: readonly string[];
}

const SAMPLE_PAGE = 3;
const SAMPLE_PAGES = 12;

function BandPreview({ kind, value, now }: { kind: HeaderFooterKind; value: string; now: Date }) {
  const content = useMemo(() => parseHeaderFooter(normalizeHeaderFooterValue(value)), [value]);
  if (!hasHeaderFooterContent(content)) {
    return (
      <div className="squisq-header-footer-preview squisq-header-footer-preview--empty">
        No {kind}
      </div>
    );
  }
  const values = { page: SAMPLE_PAGE, pages: SAMPLE_PAGES, now };
  return (
    <div
      className="squisq-header-footer-preview"
      aria-label={`${kind === 'header' ? 'Header' : 'Footer'} preview`}
    >
      {content.rows.map((row, rowIndex) => (
        <div className="squisq-header-footer-preview-row" key={rowIndex}>
          {HEADER_FOOTER_ALIGNS.map((align) => (
            <div
              key={align}
              className={`squisq-header-footer-preview-zone squisq-header-footer-preview-zone--${align}`}
            >
              {row[align] && (
                <MarkdownRenderer
                  nodes={[
                    {
                      type: 'paragraph',
                      children: fillHeaderFooterPlaceholders(row[align]!, values),
                    },
                  ]}
                />
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

interface FieldProps {
  kind: HeaderFooterKind;
  initialValue: string;
  onChange: (value: string) => void;
  value: string;
  now: Date;
  colorScheme?: EditorColorScheme;
  mediaProvider?: MediaProvider | null;
  linkSchemes?: readonly string[];
}

function HeaderFooterField({
  kind,
  initialValue,
  onChange,
  value,
  now,
  colorScheme,
  mediaProvider,
  linkSchemes,
}: FieldProps) {
  const labelId = useId();
  const label = kind === 'header' ? 'Header' : 'Footer';
  const loading: ReactNode = (
    <div className="squisq-header-footer-loading" role="status">
      Loading editor…
    </div>
  );
  return (
    <section className="squisq-header-footer-field" aria-labelledby={labelId}>
      <h3 id={labelId} className="squisq-doc-settings-label">
        {label}
      </h3>
      <div className="squisq-header-footer-editor" data-kind={kind}>
        <Suspense fallback={loading}>
          <EditorShell
            ariaLabel={label}
            initialMarkdown={initialValue}
            onChange={onChange}
            hostMode="chat"
            showFormattingControls="inline"
            showStatusBar={false}
            showFilesToggle={false}
            allowRecording={false}
            allowVersioning={false}
            colorScheme={colorScheme}
            mediaProvider={mediaProvider ?? null}
            linkSchemes={linkSchemes}
            height="100%"
            placeholder={
              kind === 'header' ? 'Acme Corp | Quarterly review' : 'Page {[page]} of {[pages]}'
            }
            toolbarSlotAfterActions={<HeaderFooterInsertButtons />}
          />
        </Suspense>
      </div>
      <BandPreview kind={kind} value={value} now={now} />
    </section>
  );
}

export function HeaderFooterDialog({
  markdownSource,
  onSave,
  onClose,
  colorScheme,
  mediaProvider,
  linkSchemes,
}: HeaderFooterDialogProps) {
  // Read once: the dialog edits a snapshot, and the editors are uncontrolled.
  const [initial] = useState(() => readHeaderFooterFromSource(markdownSource));
  const [header, setHeader] = useState(initial.header);
  const [footer, setFooter] = useState(initial.footer);
  const [now] = useState(() => new Date());

  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const hintId = useId();
  useModalDialog({ rootRef: overlayRef, dialogRef, onClose });

  const handleBackdrop = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  const handleSave = useCallback(() => {
    // Unchanged values leave the source alone, however they were written.
    const changed =
      normalizeHeaderFooterValue(header) !== normalizeHeaderFooterValue(initial.header) ||
      normalizeHeaderFooterValue(footer) !== normalizeHeaderFooterValue(initial.footer);
    if (changed) {
      const next = applyHeaderFooterToSource(markdownSource, header, footer);
      if (next !== markdownSource) onSave(next);
    }
    onClose();
  }, [markdownSource, header, footer, initial, onSave, onClose]);

  const fieldProps = { now, colorScheme, mediaProvider, linkSchemes };
  return (
    <div
      ref={overlayRef}
      className="squisq-doc-settings-overlay squisq-header-footer-overlay"
      onMouseDown={handleBackdrop}
    >
      {/* Not a <form>: the editors' toolbar buttons have no type, so inside a
          form every one of them (Bold, Insert, Undo…) submitted it — saving
          and closing the dialog mid-edit. Save is the only way to save. */}
      <div
        ref={dialogRef}
        className="squisq-doc-settings-dialog squisq-header-footer-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={hintId}
        tabIndex={-1}
      >
        <div className="squisq-doc-settings-header">
          <h2 id={headingId} className="squisq-doc-settings-title">
            Header and footer
          </h2>
          <button
            type="button"
            className="squisq-doc-settings-close"
            onClick={onClose}
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        <div className="squisq-doc-settings-body">
          <p id={hintId} className="squisq-doc-settings-hint squisq-header-footer-hint">
            Shown at the top and bottom of every slide and page. Separate text with <code>|</code>{' '}
            to place it left and right, or left, center and right.
          </p>
          <HeaderFooterField
            kind="header"
            initialValue={initial.header}
            value={header}
            onChange={setHeader}
            {...fieldProps}
          />
          <HeaderFooterField
            kind="footer"
            initialValue={initial.footer}
            value={footer}
            onChange={setFooter}
            {...fieldProps}
          />
        </div>

        <div className="squisq-doc-settings-footer">
          <button
            type="button"
            className="squisq-doc-settings-btn squisq-doc-settings-btn--secondary"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="squisq-doc-settings-btn squisq-doc-settings-btn--primary"
            onClick={handleSave}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
