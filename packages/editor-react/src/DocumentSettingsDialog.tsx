/**
 * DocumentSettingsDialog
 *
 * Modal editor for the frontmatter values that Squisq currently
 * understands: document title and cover subtitle plus the persisted preview keys
 * (`squisq-theme`, `squisq-transform`, `squisq-captions`), and — when the
 * host renders the document through page templates — its page template
 * (`squisq-output-template`). Writes back
 * to the same `setFrontmatterValues` channel that `PreviewControls`
 * uses, so any change made here is reflected in the play-mode controls
 * (and vice versa).
 *
 * Title behavior: the placeholder shows the title that
 * `inferDocumentTitle()` would derive from the headings alone. When the
 * user clears the title, or enters that one, the `title:` key is removed
 * from frontmatter — there's no point storing a redundant value. Subtitle
 * works the same way against the cover's inferred subtitle.
 *
 * Save starts from the source as it is then. A field the user did not touch
 * keeps what the source says, also when that is a value the field cannot show.
 *
 * Properties: the document's own frontmatter keys (`author`, `tags`,
 * `description`, …) are edited as name/value rows beneath the settings and
 * written in the same Save. Rows left untouched keep their exact text.
 *
 * Editor: when the host passes `onEditorStylingChange`, a last section sets
 * how much of the theme the Write view takes on. That is the person's own
 * editor preference, applied on Save and never written into the document.
 *
 * Layout: one column, until the dialog is wide enough for two (desktop
 * windows). Then Title, Subtitle and the sections keep the full width
 * (`--wide`, sections always), the short pickers pair up, and the two
 * proofing fields start a row together (`--row-start`).
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  inferDocumentTitle,
  parseMarkdown,
  readFrontmatterThemeId,
  setFrontmatterValues,
} from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import { getTransformStyleSummaries } from '@bendyline/squisq/transform';
import { ThemePicker } from './ThemePicker';
import { resolvePersistedTransformStyleId } from './transformStyleId';
import {
  FRONTMATTER_SETTING_DEFAULTS,
  FRONTMATTER_SETTING_KEYS,
  frontmatterText,
  omitFrontmatterDefault,
  themeFrontmatterValue,
} from './frontmatterSettings';
import { useModalDialog } from './modal/useModalDialog';
import type { ThemeInheritance } from './EditorContext';
import { FrontmatterPropertiesGrid } from './FrontmatterPropertiesGrid';
import {
  applyPropertyEdits,
  planPropertyEdits,
  readCustomProperties,
  rowsFromProperties,
  validatePropertyRows,
  type PropertyRow,
} from './frontmatterProperties';
import {
  PROOF_DIALECTS,
  PROOF_FRONTMATTER_KEYS,
  readProofingSettings,
} from '@bendyline/squisq/proof';
import { useProofingState } from './proofing/ProofingContext';
import { OUTSIDE_IN_OUTPUT_TEMPLATE_KEY } from '@bendyline/squisq-formats/outside-in-layout';
import {
  usePageTemplateSettings,
  type PageTemplateChoice,
  type PageTemplateSettings,
} from './pageTemplates';

function readFm(
  fm: Record<string, unknown> | undefined,
  canonical: string,
  legacy: string,
): string {
  if (!fm) return '';
  const v = Object.prototype.hasOwnProperty.call(fm, canonical) ? fm[canonical] : fm[legacy];
  return typeof v === 'string' ? v : '';
}

/** Whether any of a setting's keys has a value, readable or not. */
function isAuthored(
  fm: Record<string, unknown> | undefined,
  keys: { canonical: string; legacy: string | readonly string[] },
): boolean {
  return [keys.canonical, ...[keys.legacy].flat()].some((key) => {
    const value = fm?.[key];
    return value !== undefined && value !== null && value !== '';
  });
}

const EDITOR_STYLING_OPTIONS: readonly { value: ThemeInheritance; label: string }[] = [
  { value: 'none', label: "Don't inherit" },
  { value: 'fonts', label: 'Fonts only' },
  { value: 'fonts-colors', label: 'Fonts & colors' },
];

const CAPTION_OPTIONS: readonly { key: string; label: string }[] = [
  { key: '', label: 'Default (Standard)' },
  { key: 'standard', label: 'Standard' },
  { key: 'social', label: 'Social' },
];

// ── Props ─────────────────────────────────────────────────────────

export interface DocumentSettingsDialogProps {
  /** Current markdown source string (frontmatter + body). */
  markdownSource: string;
  /** Called with the rewritten source after the user clicks Save. */
  onSave: (nextSource: string) => void;
  /** Called when the dialog is dismissed (Cancel, Escape, backdrop click). */
  onClose: () => void;
  /**
   * Host default theme a document without its own theme inherits (see
   * `EditorShell`'s `defaultThemeId`). When set, the Theme picker's default
   * entry names it, and choosing any concrete theme — the built-in default
   * included — is saved explicitly; only the default entry removes the key.
   * Omitted: choosing the built-in default removes the key, as before.
   */
  defaultThemeId?: string;
  /** Label for the Theme picker's default entry. Defaults to `'Default'`. */
  defaultThemeLabel?: string;
  /**
   * Page template capability. Defaults to the one `EditorShell` received as
   * `pageTemplates`; the Page template field appears only when one is set.
   */
  pageTemplates?: PageTemplateSettings | null;
  /** How much of the theme the Write view takes on now (`EditorShell`'s `themeInheritance`). */
  editorStyling?: ThemeInheritance;
  /**
   * Applies a new Write-view styling on Save. The Editor section — a personal
   * preference, not part of the document — appears only when this is set.
   */
  onEditorStylingChange?: (styling: ThemeInheritance) => void;
}

/** The authored template choice: a path, `'none'`, or `''` for the default. */
function readPageTemplate(fm: Record<string, unknown> | undefined): string {
  const value = fm?.[OUTSIDE_IN_OUTPUT_TEMPLATE_KEY];
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.toLowerCase() === 'none' ? 'none' : trimmed;
}

// ── Component ─────────────────────────────────────────────────────

export function DocumentSettingsDialog({
  markdownSource,
  onSave,
  onClose,
  defaultThemeId,
  defaultThemeLabel,
  pageTemplates: pageTemplatesProp,
  editorStyling: currentEditorStyling = 'fonts',
  onEditorStylingChange,
}: DocumentSettingsDialogProps) {
  const hostDefaultThemeId = defaultThemeId?.trim() || undefined;
  const contextPageTemplates = usePageTemplateSettings();
  const pageTemplates = pageTemplatesProp === undefined ? contextPageTemplates : pageTemplatesProp;
  // Parse once at open; further edits flow through local form state and
  // are committed in a single `setFrontmatterValues` call on Save.
  const parsed = useMemo(() => parseMarkdown(markdownSource), [markdownSource]);
  const frontmatter = parsed.frontmatter;
  // What the document would be titled without an explicit title.
  const inferredTitle = useMemo(
    () => inferDocumentTitle({ ...parsed, frontmatter: { ...parsed.frontmatter, title: null } }),
    [parsed],
  );
  const inferredSubtitle = useMemo(
    () =>
      markdownToDoc({
        ...parsed,
        // Ignore an explicit subtitle while calculating the value the cover
        // would otherwise inherit from document content.
        frontmatter: { ...parsed.frontmatter, subtitle: null },
      }).startBlock?.subtitle,
    [parsed],
  );

  const currentTitle = frontmatterText(frontmatter?.title) ?? '';
  const currentSubtitle = frontmatterText(frontmatter?.subtitle) ?? '';
  const currentTheme = readFrontmatterThemeId(frontmatter) ?? '';
  const currentTransform =
    resolvePersistedTransformStyleId(
      readFm(
        frontmatter,
        FRONTMATTER_SETTING_KEYS.transform.canonical,
        FRONTMATTER_SETTING_KEYS.transform.legacy,
      ),
    ) ?? '';
  const currentCaptions = readFm(
    frontmatter,
    FRONTMATTER_SETTING_KEYS.captions.canonical,
    FRONTMATTER_SETTING_KEYS.captions.legacy,
  );

  const [title, setTitle] = useState(currentTitle);
  const [subtitle, setSubtitle] = useState(currentSubtitle);
  const [theme, setTheme] = useState(currentTheme);
  const [transform, setTransform] = useState(currentTransform);
  const [captions, setCaptions] = useState(currentCaptions);
  const [editorStyling, setEditorStyling] = useState<ThemeInheritance>(currentEditorStyling);
  const proofingState = useProofingState();
  const proofing = readProofingSettings(frontmatter);
  const currentProofing = proofing.enabled === undefined ? '' : String(proofing.enabled);
  const currentProofDialect = proofing.dialect ?? '';
  const [proofingEnabled, setProofingEnabled] = useState(currentProofing);
  const [proofDialect, setProofDialect] = useState<string>(currentProofDialect);
  const currentPageTemplate = readPageTemplate(frontmatter);
  const [pageTemplate, setPageTemplate] = useState(currentPageTemplate);
  // The values the fields opened with. The source can change while the dialog
  // is open, so a field counts as edited against these.
  const [loaded] = useState({
    title,
    subtitle,
    theme,
    transform,
    captions,
    proofingEnabled,
    proofDialect,
    pageTemplate,
    properties: readCustomProperties(markdownSource),
  });
  const [templateChoices, setTemplateChoices] = useState<{
    status: 'loading' | 'ready' | 'error';
    choices: readonly PageTemplateChoice[];
    message?: string;
  }>({ status: 'loading', choices: [] });
  useEffect(() => {
    if (!pageTemplates) return;
    let current = true;
    pageTemplates.listTemplates().then(
      (choices) => {
        if (current) setTemplateChoices({ status: 'ready', choices });
      },
      (error: unknown) => {
        if (current) {
          setTemplateChoices({
            status: 'error',
            choices: [],
            message: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [pageTemplates]);

  const [propertyRows, setPropertyRows] = useState<PropertyRow[]>(() =>
    rowsFromProperties(loaded.properties),
  );
  // Until Save is tried, only names actually typed are checked: a row just
  // added shouldn't open with "Give this property a name".
  const [propertiesSubmitted, setPropertiesSubmitted] = useState(false);
  const propertyErrors = useMemo(() => validatePropertyRows(propertyRows), [propertyRows]);
  const shownPropertyErrors = useMemo(
    () =>
      propertiesSubmitted
        ? propertyErrors
        : new Map(
            [...propertyErrors].filter(([id]) =>
              propertyRows.some((row) => row.id === id && row.key.trim() !== ''),
            ),
          ),
    [propertiesSubmitted, propertyErrors, propertyRows],
  );

  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const propertiesHeadingId = useId();
  const editorHeadingId = useId();
  useModalDialog({ rootRef: overlayRef, dialogRef, initialFocusRef: titleRef, onClose });

  const handleBackdrop = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  // Dropdown options — built once per render; cheap.
  const transformOptions = useMemo(
    () => [
      { key: '', label: 'None' },
      ...getTransformStyleSummaries().map((s) => ({ key: s.id, label: s.name })),
    ],
    [],
  );

  const handleSave = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();

      const firstInvalid = propertyRows.find((row) => propertyErrors.has(row.id));
      if (firstInvalid) {
        setPropertiesSubmitted(true);
        dialogRef.current
          ?.querySelector<HTMLInputElement>(
            `[data-row-id="${firstInvalid.id}"] .squisq-fm-props-name`,
          )
          ?.focus();
        return;
      }

      const edits: Record<string, string | boolean | null> = {};
      const trimmedTitle = title.trim();
      const titleMatchesInferred = !!inferredTitle && trimmedTitle === inferredTitle;
      // Empty input OR matches the value we'd infer otherwise → no
      // explicit title needed in frontmatter.
      if (title !== loaded.title) {
        edits.title = !trimmedTitle || titleMatchesInferred ? null : trimmedTitle;
      }
      const trimmedSubtitle = subtitle.trim();
      const subtitleMatchesInferred =
        !!inferredSubtitle && trimmedSubtitle === inferredSubtitle.trim();
      if (subtitle !== loaded.subtitle) {
        edits.subtitle = !trimmedSubtitle || subtitleMatchesInferred ? null : trimmedSubtitle;
      }

      // `shown` is what the source has now, as the field shows it: '' for
      // nothing, or for a value the field does not know, which is kept.
      const setSetting = (
        keys: { canonical: string; legacy: string | readonly string[] },
        edited: boolean,
        shown: string,
        value: string | boolean | null,
      ) => {
        if (!edited && !shown && isAuthored(frontmatter, keys)) return;
        edits[keys.canonical] = value;
        // Saving settings canonicalizes all older spellings.
        for (const key of [keys.legacy].flat()) edits[key] = null;
      };

      const themeEdited = theme !== loaded.theme;
      setSetting(
        FRONTMATTER_SETTING_KEYS.theme,
        themeEdited,
        currentTheme,
        themeFrontmatterValue(themeEdited ? theme : currentTheme, hostDefaultThemeId !== undefined),
      );
      const transformEdited = transform !== loaded.transform;
      if (transformEdited) edits['squisq-presentation'] = null;
      setSetting(
        FRONTMATTER_SETTING_KEYS.transform,
        transformEdited,
        currentTransform,
        omitFrontmatterDefault<string>(
          transformEdited ? transform : currentTransform,
          FRONTMATTER_SETTING_DEFAULTS.transform,
        ),
      );
      const captionsEdited = captions !== loaded.captions;
      setSetting(
        FRONTMATTER_SETTING_KEYS.captions,
        captionsEdited,
        currentCaptions,
        omitFrontmatterDefault<string>(
          (captionsEdited ? captions : currentCaptions) || FRONTMATTER_SETTING_DEFAULTS.captions,
          FRONTMATTER_SETTING_DEFAULTS.captions,
        ),
      );
      // Proofing keys only when a capability exists — a doc edited in a
      // host with no proofing shouldn't have its keys churned. An untouched
      // field is rewritten only to move it off the older key.
      const proofingEdited = proofingEnabled !== loaded.proofingEnabled;
      if (
        proofingState &&
        (proofingEdited || frontmatter?.[PROOF_FRONTMATTER_KEYS.enabled.legacy] !== undefined)
      ) {
        const enabled = proofingEdited ? proofingEnabled : currentProofing;
        setSetting(
          PROOF_FRONTMATTER_KEYS.enabled,
          proofingEdited,
          currentProofing,
          enabled === '' ? null : enabled === 'true',
        );
      }
      const dialectEdited = proofDialect !== loaded.proofDialect;
      if (
        proofingState &&
        (dialectEdited || frontmatter?.[PROOF_FRONTMATTER_KEYS.dialect.legacy] !== undefined)
      ) {
        setSetting(
          PROOF_FRONTMATTER_KEYS.dialect,
          dialectEdited,
          currentProofDialect,
          (dialectEdited ? proofDialect : currentProofDialect) || null,
        );
      }

      // Only a host that renders through page templates owns this key.
      if (pageTemplates && pageTemplate !== loaded.pageTemplate) {
        edits[OUTSIDE_IN_OUTPUT_TEMPLATE_KEY] = pageTemplate || null;
      }

      // Settings and properties never share a key, so the property edits
      // still apply to the source with the settings written.
      const nextSource = applyPropertyEdits(
        setFrontmatterValues(markdownSource, edits),
        planPropertyEdits(loaded.properties, propertyRows),
      );
      if (onEditorStylingChange && editorStyling !== currentEditorStyling) {
        onEditorStylingChange(editorStyling);
      }
      onSave(nextSource);
    },
    [
      propertyRows,
      propertyErrors,
      loaded,
      frontmatter,
      title,
      subtitle,
      theme,
      currentTheme,
      transform,
      currentTransform,
      captions,
      currentCaptions,
      proofingState,
      proofingEnabled,
      currentProofing,
      proofDialect,
      currentProofDialect,
      pageTemplates,
      pageTemplate,
      inferredTitle,
      inferredSubtitle,
      hostDefaultThemeId,
      markdownSource,
      onEditorStylingChange,
      editorStyling,
      currentEditorStyling,
      onSave,
    ],
  );

  return (
    <div ref={overlayRef} className="squisq-doc-settings-overlay" onMouseDown={handleBackdrop}>
      <form
        ref={dialogRef}
        className="squisq-doc-settings-dialog"
        onSubmit={handleSave}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
      >
        <div className="squisq-doc-settings-header">
          <h2 id={headingId} className="squisq-doc-settings-title">
            Document settings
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
          <div className="squisq-doc-settings-field squisq-doc-settings-field--wide">
            <label className="squisq-doc-settings-label" htmlFor="squisq-doc-settings-title">
              Title
            </label>
            <input
              ref={titleRef}
              id="squisq-doc-settings-title"
              type="text"
              className="squisq-doc-settings-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={inferredTitle ?? 'Document title'}
              spellCheck
            />
            {inferredTitle ? (
              <span className="squisq-doc-settings-hint">
                Defaults to <strong>{inferredTitle}</strong> — leave blank to use it.
              </span>
            ) : (
              <span className="squisq-doc-settings-hint">
                No title heading found — set one here or add an H1 to the document.
              </span>
            )}
          </div>

          <div className="squisq-doc-settings-field squisq-doc-settings-field--wide">
            <label className="squisq-doc-settings-label" htmlFor="squisq-doc-settings-subtitle">
              Subtitle
            </label>
            <input
              id="squisq-doc-settings-subtitle"
              type="text"
              className="squisq-doc-settings-input"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder={inferredSubtitle ?? 'Cover subtitle'}
              spellCheck
            />
            {inferredSubtitle ? (
              <span className="squisq-doc-settings-hint">
                Defaults to <strong>{inferredSubtitle}</strong> — leave blank to use it.
              </span>
            ) : (
              <span className="squisq-doc-settings-hint">
                Optional supporting text shown on the document cover.
              </span>
            )}
          </div>

          <div className="squisq-doc-settings-field">
            <span className="squisq-doc-settings-label">Theme</span>
            <ThemePicker
              value={theme}
              onChange={setTheme}
              includeDefault
              defaultThemeId={hostDefaultThemeId}
              defaultLabel={defaultThemeLabel}
              variant="full"
              ariaLabel="Theme"
            />
          </div>

          {pageTemplates && (
            <div className="squisq-doc-settings-field">
              <label
                className="squisq-doc-settings-label"
                htmlFor="squisq-doc-settings-page-template"
              >
                Page template
              </label>
              <select
                id="squisq-doc-settings-page-template"
                className="squisq-doc-settings-input"
                value={pageTemplate}
                onChange={(e) => setPageTemplate(e.target.value)}
                aria-describedby="squisq-doc-settings-page-template-hint"
              >
                <option value="">{pageTemplates.defaultLabel ?? 'None'}</option>
                {pageTemplates.defaultLabel && <option value="none">None</option>}
                {templateChoices.choices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
                {pageTemplate &&
                  pageTemplate !== 'none' &&
                  !templateChoices.choices.some((choice) => choice.value === pageTemplate) && (
                    <option value={pageTemplate}>{pageTemplate}</option>
                  )}
              </select>
              <span
                id="squisq-doc-settings-page-template-hint"
                className="squisq-doc-settings-hint"
                role={templateChoices.status === 'error' ? 'alert' : undefined}
              >
                {templateChoices.status === 'loading'
                  ? 'Looking for page templates…'
                  : templateChoices.status === 'error'
                    ? `Page templates couldn’t be listed: ${templateChoices.message}`
                    : templateChoices.choices.length === 0
                      ? 'No page templates found. A page template is an HTML file with a <slot> where the content goes.'
                      : 'The page this document is generated inside. Its <slot> receives the content.'}
              </span>
            </div>
          )}

          <div className="squisq-doc-settings-field">
            <label className="squisq-doc-settings-label" htmlFor="squisq-doc-settings-transform">
              Transform
            </label>
            <select
              id="squisq-doc-settings-transform"
              className="squisq-doc-settings-input"
              value={transform}
              onChange={(e) => setTransform(e.target.value)}
            >
              {transformOptions.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div className="squisq-doc-settings-field">
            <label className="squisq-doc-settings-label" htmlFor="squisq-doc-settings-captions">
              Captions
            </label>
            <select
              id="squisq-doc-settings-captions"
              className="squisq-doc-settings-input"
              value={captions}
              onChange={(e) => setCaptions(e.target.value)}
            >
              {CAPTION_OPTIONS.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {proofingState && (
            <>
              <div className="squisq-doc-settings-field squisq-doc-settings-field--row-start">
                <label className="squisq-doc-settings-label" htmlFor="squisq-doc-settings-proofing">
                  Proofing
                </label>
                <select
                  id="squisq-doc-settings-proofing"
                  className="squisq-doc-settings-input"
                  value={proofingEnabled}
                  onChange={(e) => setProofingEnabled(e.target.value)}
                >
                  <option value="">Default</option>
                  <option value="true">On</option>
                  <option value="false">Off</option>
                </select>
              </div>

              <div className="squisq-doc-settings-field">
                <label
                  className="squisq-doc-settings-label"
                  htmlFor="squisq-doc-settings-proof-dialect"
                >
                  Proofing dialect
                </label>
                <select
                  id="squisq-doc-settings-proof-dialect"
                  className="squisq-doc-settings-input"
                  value={proofDialect}
                  onChange={(e) => setProofDialect(e.target.value)}
                >
                  <option value="">Default (American)</option>
                  {PROOF_DIALECTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div className="squisq-doc-settings-section">
            <h3 id={propertiesHeadingId} className="squisq-doc-settings-section-title">
              Properties
            </h3>
            <span className="squisq-doc-settings-hint">
              Your own keys, such as author or tags. They stay in the document for other tools to
              read.
            </span>
            <FrontmatterPropertiesGrid
              rows={propertyRows}
              onRowsChange={setPropertyRows}
              errors={shownPropertyErrors}
              idPrefix={`${propertiesHeadingId}-properties`}
              ariaLabel="Properties"
            />
          </div>

          {onEditorStylingChange && (
            <div
              className="squisq-doc-settings-section"
              role="group"
              aria-labelledby={editorHeadingId}
            >
              <h3 id={editorHeadingId} className="squisq-doc-settings-section-title">
                Editor
              </h3>
              <span className="squisq-doc-settings-hint">
                Your own preference for this editor. It isn’t saved in the document.
              </span>
              <div className="squisq-doc-settings-field">
                <label
                  className="squisq-doc-settings-label"
                  htmlFor="squisq-doc-settings-editor-styling"
                >
                  Editor styling from theme
                </label>
                <select
                  id="squisq-doc-settings-editor-styling"
                  className="squisq-doc-settings-input"
                  value={editorStyling}
                  onChange={(e) => setEditorStyling(e.target.value as ThemeInheritance)}
                  aria-describedby="squisq-doc-settings-editor-styling-hint"
                >
                  {EDITOR_STYLING_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <span
                  id="squisq-doc-settings-editor-styling-hint"
                  className="squisq-doc-settings-hint"
                >
                  How much the Write view looks like the document’s theme.
                </span>
              </div>
            </div>
          )}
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
            type="submit"
            className="squisq-doc-settings-btn squisq-doc-settings-btn--primary"
          >
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
