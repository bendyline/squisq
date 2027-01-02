import type { WikiLinkSupport } from '@bendyline/squisq/markdown';
/**
 * EditorShell
 *
 * Top-level shell component that composes the Toolbar, editor views, and
 * StatusBar into a complete editing experience. Wraps everything in an
 * EditorProvider for shared state.
 */

import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  EditorProvider,
  useEditorContext,
  type EditorView,
  type ImageDisplayMode,
  type MentionProvider,
  type FenceRendererMap,
  type DocumentLinkProvider,
  type ViewPreferences,
  type ThemeInheritance,
  type BlockTagVisibility,
  type CoverImageSaveOutput,
  type DashboardImageSaveOutput,
  type MediaEditSaveOutput,
} from './EditorContext';
import { Toolbar } from './Toolbar';
import { StatusBar } from './StatusBar';
import { RawEditor } from './RawEditor';
import { WysiwygEditor } from './WysiwygEditor';
import { InlinePreviewGutter } from './InlinePreviewGutter';
import { BlockPreviewPanel } from './BlockPreviewPanel';
import { OutlinePanel, OUTLINE_RESPONSIVE_WIDTH } from './OutlinePanel';
import { NavigationSheet } from './NavigationSheet';
import type { NavigationSheetPanel } from './useNavigationSheetSwipe';
import type { ProofingCapability, ProofingIgnoreStore } from './proofing/types';
import { ProofingRoot } from './proofing/ProofingContext';
import { useLinkSafety, type LinkDelegate, type LinkSafety } from './linkSafety/useLinkSafety';
import { useShellLinkDelegation } from './useShellLinkDelegation';
import { useShellKeyboardShortcuts } from './useShellKeyboardShortcuts';
import { ReviewRoot } from './review/ReviewContext';
import { ReviewPanel } from './review/ReviewPanel';
import type { ReviewCapability } from './review/types';
import type { SpeechInputCapability } from './speech/types';
import { ProofingPanel } from './proofing/ProofingPanel';
import { CodeContextZones } from './codeContext/CodeContextZones';
import type { CodeContext } from './codeContext/types';
import { BlockCardView } from './BlockCardView';
import { useStatusBarViewTarget } from './statusBar/statusBarViewTarget';
import { TimelineTrack } from './TimelineTrack';
import { TimelineVideoPanel } from './TimelineVideoPanel';
import { TimelineCompositionPanel } from './TimelineCompositionPanel';
import { TimelineToolbar } from './TimelineToolbar';
import { useTimelineClock } from './useTimelineClock';
import { usePreviewProjection } from './usePreviewProjection';
import { collectEmbeddedVideoSchedule } from './embeddedMedia';
import type { FlashcardStudyCallbacks } from './PreviewPanel';
import type { PaperPreviewOptions } from './paper/paperPages';
import { SummarizeView } from './summarize/SummarizeView';
import { StudyView, type StudyAssistant } from './study/StudyView';
import type { SummarizationAssistant } from './summarize/summarizationAssistant';
import { ImageEditModal } from './imageEditor/ImageEditModal';
import type { ImageWriteBack } from './imageEditor/ImageFileEditor';
import { ImageModeHeader, ImageModeSurface } from './imageEditor/ImageModeSurface';
import { PreviewSettingsProvider, ThemeDesignerDock } from './PreviewControls';
import { UseModeProviders, UseModeToolbarControls, UseView } from './UseMode';
import { CustomTemplateProvider, useDocCustomTemplates } from './customTemplates';
import { CustomThemeProvider, useDocCustomThemes } from './customThemes';
import { PageTemplateContext, type PageTemplateSettings } from './pageTemplates';
import { MediaBin } from './MediaBin';
import { RecorderEntry } from './RecorderEntry';
import { DropZoneOverlay } from './DropZoneOverlay';
import { TooltipLayer } from './Tooltip';
import { UnstoredFilesNotice } from './UnstoredFilesNotice';
import { EditorContextMenuProvider } from './EditorContextMenu';
import { MediaEditContextMenuItems } from './mediaEdit/MediaEditContextMenuItems';
import { MediaEditModal } from './mediaEdit/MediaEditModal';
import { useFileDrop, type DropTarget } from './hooks/useFileDrop';
import {
  classifyFile,
  partitionFiles,
  processDataFiles,
  processMediaFiles,
  processTextFile,
  processTextFiles,
  resolveDocBasename,
} from './utils/dropUtils';
import { dataSidecarPrefix } from '@bendyline/squisq/doc';
import {
  collectMediaReferencesFromMarkdown,
  removeMediaReferencesFromMarkdown,
} from './mediaReferences';
import { filterVisibleMediaEntries } from './mediaEntries';
import { fileReference } from './mediaDragMime';
import { useShellMediaProvider } from './shellMediaProvider';
import {
  insertDataReference,
  insertMediaReference,
  type MediaInsertionTarget,
} from './mediaInsertion';
import type { MediaProvider, Theme, ViewportPreset } from '@bendyline/squisq/schemas';
import { getDocPlaybackDuration, resolveMediaSchedule } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { MemoryContentContainer } from '@bendyline/squisq/storage';
import type { PrunePolicy, SaveVersionResult } from '@bendyline/squisq/versions';
import type { CSSProperties, DragEvent, ReactNode } from 'react';
import { MediaContext, useMediaClipDurations } from '@bendyline/squisq-react';
import {
  createMediaEditRenderManager,
  useProcessedAudio,
  type MediaEditRenderManager,
} from '@bendyline/squisq-video-react/media-edit';
import type { CodeBlockCopyHandler } from '@bendyline/squisq-react';
import { writeCanvasSettingsStyle, type WriteCanvasSettings } from './writeCanvasSettings';
import { usePortaledUxFont } from './usePortaledUxFont';
import type { ViewMenuToggleItem } from './ViewMenu';
import type { HostView } from './hostViews';
import type { EditingTool } from './toolbar/editingTools';
import type { EditorHostMode, EditorToolbarPosition } from './editorHostMode';
import type { FindRequest } from './find/findModel';

export type { EditorColorScheme } from './EditorContext';

const NO_HOST_VIEWS: readonly HostView[] = [];

export interface EditorShellProps {
  /** Accessible name for the editing surface, separate from its empty placeholder. */
  ariaLabel?: string;
  /** Initial markdown content */
  initialMarkdown?: string;
  /** Initial active view (default: 'wysiwyg') */
  initialView?: EditorView;
  /**
   * Semantic mode for the surface embedding the editor. `'document'`
   * (default) exposes the normal multi-view authoring shell. `'chat'`
   * starts and stays in Write view through the shell's own controls, hides
   * the view tabs, hides formatting controls by default while retaining the
   * Insert menu, and removes document-level layout, transform, view, and
   * settings controls from the toolbar.
   */
  hostMode?: EditorHostMode;
  /**
   * Viewport preset used by slideshow/video preview when neither the document
   * nor the user has selected one. Defaults to landscape. Hosts may update it
   * responsively; explicit document and user choices remain authoritative.
   */
  defaultViewportPreset?: ViewportPreset;
  /** Article ID for Doc generation */
  articleId?: string;
  /** Base path for media URLs in preview */
  basePath?: string;
  /** Called when markdown source changes */
  onChange?: (source: string) => void;
  /**
   * Delegate link activation to the embedding host. The callback receives the
   * literal href as authored. Return `false` to allow the browser's default
   * navigation; any other return (or void) marks the link as handled.
   */
  onLinkClick?: (href: string) => boolean | undefined;
  /**
   * Ask the reader before a web (`http:`/`https:`) link opens, wherever it is
   * followed from. The dialog names the site the browser will contact, shows
   * the full address, and points out an address that is not what it looks
   * like. The host opens the address (`open`) and keeps the sites the reader
   * trusts (`isTrusted` / `trust`); squisq stores nothing. Other links still
   * go to `onLinkClick`.
   */
  linkSafety?: LinkSafety;
  /** Show a Copy button on ordinary fenced code blocks (default: false). */
  showCodeCopyButton?: boolean;
  /**
   * Optional host clipboard adapter. When omitted, enabled controls use the
   * browser Clipboard API. Electron/native hosts can bridge copying here.
   */
  onCopyCode?: CodeBlockCopyHandler;
  /**
   * Light/dark chrome color scheme for the editor shell — toolbar, tabs,
   * status bar, and side panes (default: `'light'`). This is the editor's
   * UI mode, **not** a Squisq `Theme` object; the rendered document's
   * styling is controlled separately via `themeOverride` / `Doc.themeId`.
   */
  colorScheme?: 'light' | 'dark';
  /** Additional class name */
  className?: string;
  /** CSS height for the shell container (default: '100vh') */
  height?: string;
  /**
   * Minimum CSS height for the shell. When either `minHeight` or
   * `maxHeight` is set, the shell switches to **auto-grow mode**:
   * `height` is ignored, the root becomes `height: auto` between the
   * bounds, and the content area scrolls internally when content
   * exceeds `maxHeight`. Useful for chat composers that should grow
   * with content up to some cap.
   */
  minHeight?: string;
  /** See `minHeight`. Upper bound of the auto-grow range. */
  maxHeight?: string;
  /** Optional MediaProvider for the Attachments panel. When set (even to null), an Attachments toggle appears in the toolbar. */
  mediaProvider?: MediaProvider | null;
  /**
   * Processed-audio render manager for media-edit recipes (denoise,
   * de-breath, loudness — see docs/media-edits.md). Omitted: the shell creates
   * one for its media provider. Pass a host-owned manager to share renders
   * with the host's export flow; pass `null` to disable media edits.
   */
  mediaEditRenders?: MediaEditRenderManager | null;
  /**
   * The workspace-scoped `ContentContainer` for this document — the
   * folder that contains the doc, its `_files/` sidecar, sibling
   * documents, and any version snapshots. Used for:
   *  - audio mapping (MP3 discovery + timing.json reading);
   *  - version history snapshots (when `allowVersioning` is true);
   *  - reading sibling `.md` files for the recursive HTML export;
   *  - resolving per-document scoped views (e.g. the image-edit
   *    sidecar derived via `scopeContainer`).
   * Doc-scoped concerns (per-doc media URLs, per-doc asset writes)
   * flow through `mediaProvider` instead — typically derived from
   * this container via `createMediaProviderFromContainer`.
   */
  workspaceContainer?: ContentContainer | null;
  /**
   * Enable version history. Snapshots are stored at
   * `.versions/<basename>.<timestamp>.md` inside the same
   * `workspaceContainer`, so they ride along with the document when
   * the host serializes.
   *
   * Snapshots fire on idle (controlled by `versioningAutoSaveIdleMs`)
   * and can also be triggered host-side via the manager exposed in the
   * context (`useEditorContext().versioning`). Has no effect without a
   * `workspaceContainer` — a `console.warn` flags the misconfiguration
   * in dev.
   */
  allowVersioning?: boolean;
  /**
   * Override the document basename used in version filenames. Defaults
   * to the basename of the container's primary document path.
   */
  versionBasename?: string;
  /**
   * Prune policy applied after each successful save. Defaults to
   * `{ type: 'keep-last-n', n: 50 }` so the snapshot count stays bounded.
   */
  versioningPrunePolicy?: PrunePolicy;
  /**
   * Idle delay (ms) before the editor auto-saves a version. `0` disables
   * auto-save entirely (snapshots are then only saved when the host
   * calls `versioning.saveVersion()` from the context). Default: 5000.
   */
  versioningAutoSaveIdleMs?: number;
  /**
   * Notified after each `saveVersion` attempt. Fires for both successful
   * saves (`reason: 'saved'`) and skips (`'unchanged'`, `'no-document'`,
   * `'empty'`). Useful for hosts that want a "Last saved" indicator.
   */
  onSaveVersion?: (result: SaveVersionResult) => void;
  /**
   * Show the Files toggle in the toolbar. Defaults to true when a
   * `mediaProvider` or `workspaceContainer` is passed.
   */
  showFilesToggle?: boolean;
  /**
   * Open the Attachments panel when its accessory bin becomes non-empty. The user
   * can still close it normally; it opens again only when the visible count
   * changes. Defaults to false.
   */
  showFilesWhenNotEmpty?: boolean;
  /**
   * Show the toolbar's built-in text, block, and contextual formatting
   * controls. The toolbar, Insert menu, and host-provided slots remain
   * visible when false. `'inline'` is for one line of inline Markdown (a
   * header, a footer): inline marks, links and emoji only — no headings,
   * lists, quotes, code blocks or block inserts. Defaults to true in document
   * mode and false in chat mode.
   */
  showFormattingControls?: boolean | 'inline';
  /**
   * Show the toolbar's built-in Insert button and menu independently of the
   * formatting controls. Defaults to true.
   */
  showInsertControls?: boolean;
  /**
   * Whether the Attachments panel offers browser downloads for its binary entries.
   * Defaults to true. Pass false to remove the built-in download affordance.
   */
  allowBinaryDownloads?: boolean;
  /** Content rendered at the left edge of the toolbar, before the view tabs. */
  toolbarSlotLeft?: ReactNode;
  /** Content rendered after the formatting controls (in the middle area of the toolbar). */
  toolbarSlotAfterActions?: ReactNode;
  /**
   * Host quick tools: controls that stay on the toolbar row however narrow
   * it gets (Find, say). They follow the built-in dictation button.
   */
  toolbarSlotQuickTools?: ReactNode;
  /**
   * Host document actions (AI, read aloud, export…). They join Document
   * settings, Custom layouts and Version history behind a divider at the
   * toolbar's end, and fold with them into one Document actions menu when
   * the row runs short. Each control takes part through
   * `useToolbarDocumentAction`, which tells it when to hide its own button
   * and where to render its menu items inside the folded menu.
   */
  toolbarSlotDocumentActions?: ReactNode;
  /** Content rendered at the rightmost end of the toolbar, after all other elements. */
  toolbarSlotRight?: ReactNode;
  /**
   * Where the toolbar sits relative to the editing surface (default: `'top'`).
   * `'bottom'` renders it after the content, above the status bar, the way a
   * chat composer carries its attach and send keys under the draft. The
   * toolbar follows the content in DOM order too, so keyboard focus moves
   * from the draft to the keys in the order they are seen.
   */
  toolbarPosition?: EditorToolbarPosition;
  /**
   * AI for the Custom summary designer in Edit › Summaries: its "Suggest with
   * AI" words and lays out the slides one at a time. The host makes the model
   * calls; Squisq owns the prompts, the checks on each reply, and the designer.
   * Without one the designer works fully, without AI.
   */
  summarizationAssistant?: SummarizationAssistant;
  /**
   * Replaces the built-in Custom summary designer in Edit › Summaries. It is
   * shown inline, in a mode the author can leave at any time, so it should
   * save as it goes. Most hosts want `summarizationAssistant` instead.
   */
  summarizationDesigner?: ReactNode;
  /** Told how each card went in Use › Flashcards, so a host can keep progress (`FlashcardView`). */
  flashcardStudy?: FlashcardStudyCallbacks;
  /** The `paper` and `fonts` the host's exports get, for Use › Document to show the same pages. */
  paperPreview?: PaperPreviewOptions;
  /** AI for Edit › Study cards' Generate (the host makes the calls); the view works without it. */
  studyAssistant?: StudyAssistant;
  /** Host-supplied content rendered at the right edge of the bottom status bar. */
  statusBarSlotRight?: ReactNode;
  /** What the status bar says of the document, in place of its word, char, line and block counts. */
  statusBarSlotDocument?: ReactNode;
  /**
   * Host-supplied panel docked beside the editor, as a flex sibling of the
   * preview — so opening it reflows the editor narrower rather than covering
   * it. Renders nothing when absent.
   *
   * The built-in panels (Files, proofing, the theme designer) are fixed
   * siblings here. This is the seam for a host's own: a review drawer, an
   * assistant, an inspector. Without it a host has to portal into a DOM node
   * it owns and give up the editor context in the process.
   *
   * Markdown modes only: the image and JSON surfaces have no panel row.
   */
  sidePanelSlot?: ReactNode;
  /**
   * Host-supplied row between the toolbar and the document, shown while
   * writing (the Markdown views, not the preview). For a strip that edits the
   * document's own details, such as its frontmatter, in place: children get
   * the editor context, so they can read and change the source through it.
   */
  documentHeaderSlot?: ReactNode;
  /**
   * Frontmatter keys the host edits with its own controls (in
   * `documentHeaderSlot`, say). Squisq's Properties list leaves them out, so
   * no key is offered in two places. The document still holds them.
   */
  hostFrontmatterKeys?: readonly string[];
  /**
   * Review providers, each scheduled independently.
   *
   * A list rather than one capability because the providers are independent: a
   * spellchecker and a document reviewer disagree about latency, about what a
   * suggestion is, and about which hue they draw in, and a host should be able
   * to run either without the other. Absent or empty means no review at all —
   * nothing is scheduled and no provider is constructed.
   */
  reviewProviders?: readonly ReviewCapability[];
  /**
   * Whether to show the "Play" (preview) tab in the toolbar. When false, the
   * tab and its preview panel are hidden, and Ctrl/Cmd+Shift+3 does nothing. Use this
   * when embedding the editor somewhere the slideshow preview doesn't make
   * sense (e.g. editing free-form prompt documents). Defaults to true.
   * The host's own {@link hostViews} stay.
   */
  showPlayTab?: boolean;
  /**
   * Whether to show the view button (named after the active view) and list
   * the views in the View menu it opens, where Write, Source, Blocks and the
   * Use modes are chosen. Defaults to true. When false the editor stays in
   * `initialView` — the Ctrl/Cmd+Shift+1/2/3 view shortcuts reach only the
   * views the menu offers, so they do nothing either — while the formatting
   * and Insert controls remain. Use it
   * for a small field inside a form, where switching views is not a choice
   * the person should face. `hostMode="chat"` already hides the button.
   */
  showViewTabs?: boolean;
  /**
   * The host's own navigation panes — a file sidebar, a workspace tree —
   * listed under **Navigation** in the View menu's left column, before the
   * editor's Outline (they sit outside the editor, so further left), so the
   * person shows and hides them where they show and hide the editor's panes.
   * Each item is a checkbox row: pass the pane's current state as `checked`
   * and flip it in `onToggle`. Omit it and the column holds only the Outline.
   */
  viewMenuNavigation?: readonly ViewMenuToggleItem[];
  /**
   * Views of the host's own, listed under **Use** in the View menu after
   * squisq's, or alone when `showPlayTab` is false. `initialView="preview"`
   * then opens the first one. Keep the array stable between renders.
   */
  hostViews?: readonly HostView[];
  /**
   * Whether Use mode may open its audience view in a separate browser window.
   * Defaults to true. Disable this in embedded hosts that block popups.
   */
  allowPresentationWindow?: boolean;
  /**
   * Whether Use mode may enter native full screen. Defaults to true. Disable
   * this in embedded hosts whose webview does not support the Fullscreen API.
   */
  allowPresentationFullscreen?: boolean;
  /** Whether to offer print preview and browser printing. Defaults to true. */
  allowPrint?: boolean;
  /**
   * Optional "submit on Enter" callback. When provided, a plain Enter
   * keypress fires this callback instead of inserting a newline, and
   * Cmd/Ctrl+Enter inserts a newline instead. Matches chat-composer UX
   * (Slack, Discord). When omitted, the editor behaves normally.
   */
  submitOnEnter?: () => void;
  /**
   * Calc backend for the data card's XLSX formula sessions (default: the
   * in-house tier from `@bendyline/squisq-calc`). Hosts inject e.g.
   * IronCalc: `(config) => import('@bendyline/squisq-calc/ironcalc')
   * .then((m) => m.createIronCalcEngine({ ...config, wasmSource }))`.
   */
  calcEngineFactory?: import('./dataCard/formulaSupport').CalcEngineFactory;
  /**
   * Host-supplied context dictionary rendered inside the Monaco (raw / code)
   * surface: collapsible markdown sections injected above anchor lines, plus
   * an optional file-top summary. See {@link CodeContext}. Ignored in
   * WYSIWYG / preview / image surfaces.
   */
  codeContext?: CodeContext;
  /**
   * Let the WYSIWYG editing surface fill its container instead of rendering
   * as a centered 800px "page" column. Useful when embedding in chat
   * composers, side panels, or any layout where the page metaphor doesn't
   * fit. Defaults to false (page mode).
   */
  fullWidth?: boolean;
  /**
   * Font-family stack applied to the editor **chrome** — toolbar buttons,
   * tabs, status bar, menus, tooltips and dialogs. Those last three hang from
   * `<body>`, which gets the stack as `--squisq-ux-font`. The actual editing areas
   * (Tiptap / Monaco) keep their own fonts so document editing isn't
   * affected. Use this when the editor is embedded in a larger product
   * that has its own UX type system and you want the controls to blend in.
   *
   * @example
   * ```tsx
   * <EditorShell uxFont="'Hanken Grotesk', system-ui, sans-serif" ... />
   * ```
   */
  uxFont?: string;
  /**
   * Drop the editor's generous page-style padding in favor of a tight
   * layout that hugs its container. The default WYSIWYG surface uses
   * 16×24px padding suitable for editing long-form documents; chat
   * composers want much less. Applies to the editing area only — the
   * toolbar, tabs, and status bar keep their normal sizing.
   */
  thinMargins?: boolean;
  /**
   * Host-controlled typography for the markdown Write canvas. `textSize` is
   * measured in CSS pixels and `lineSpacing` is a unitless line-height
   * multiplier. This is presentation-only and does not modify the markdown.
   */
  writeCanvasSettings?: WriteCanvasSettings;
  /**
   * Render the bottom status bar (word / character / line / block counts,
   * parse errors, and optional host status). Defaults to `true`. Set to `false` in
   * embedded surfaces — chat composers and other short-form inputs —
   * where the stats are noise.
   */
  showStatusBar?: boolean;
  /**
   * How images should be displayed in the WYSIWYG view. `'inline'`
   * (default) flows them at natural size up to the container width;
   * `'thumbnail'` constrains each image to a 100×100 box with
   * aspect-preserving containment — useful for chat composers and other
   * dense surfaces where a full-resolution paste would dominate the
   * layout. Storage bytes are unchanged either way.
   */
  imageDisplayMode?: ImageDisplayMode;
  /**
   * File name (e.g. `foo.ts`) or bare extension that the content
   * represents. When set to a non-markdown/text extension, the shell
   * enters **code mode**: Monaco picks the right language based on the
   * extension, the WYSIWYG and Preview tabs disappear, and the toolbar
   * drops its markdown-specific formatting buttons. Markdown-ish
   * extensions (`.md`, `.markdown`, `.mdown`, `.txt`) keep the full
   * experience. Omit to get today's markdown behavior unchanged.
   */
  fileName?: string;
  /**
   * Optional host save flow for cover-slide image exports. When omitted, the
   * editor uses the browser File System Access picker or download fallback.
   */
  saveCoverImageOutput?: CoverImageSaveOutput;
  /**
   * Optional host save flow for dashboard image exports. When omitted, the
   * editor uses the browser File System Access picker or download fallback.
   */
  saveDashboardImageOutput?: DashboardImageSaveOutput;
  /**
   * Host save flow for "Save edited copy" in the media-edit dialog (a clip
   * with its edits baked into one file). Without one the copy is downloaded.
   */
  saveMediaEditOutput?: MediaEditSaveOutput;
  /**
   * Explicit Monaco language ID override (e.g. `'typescript'`,
   * `'python'`, `'json'`). Wins over the language derived from
   * `fileName`. Anything other than `'markdown'` or `'plaintext'`
   * switches the shell into code mode.
   */
  language?: string;
  /**
   * Controlled Find-mode state. Find has no built-in trigger button; hosts
   * opt in by setting this prop (or by calling `setFindMode` from a toolbar
   * slot rendered inside the editor context).
   */
  findMode?: boolean;
  /** Called when Find mode requests a state change, including its X button. */
  onFindModeChange?: (active: boolean) => void;
  /**
   * Show particular results in Find mode: the query, its Match case / Whole
   * word options, and which match (`occurrence`, 0-based in document order)
   * to select. Applied when Find opens and whenever a new request object is
   * passed, so a host can open a document straight at a search hit.
   */
  findRequest?: FindRequest | null;
  /**
   * Bind Ctrl/Cmd+F (find) and Ctrl+H / Cmd+Option+F (replace) while focus is
   * inside this editor. Off by default so hosts with their own shortcut keep
   * control; when on, the shortcuts replace Monaco's built-in find widget.
   */
  findShortcut?: boolean;
  /**
   * Optional async provider for `@`-mention suggestions. When supplied,
   * typing `@` inside the editor opens a popover of candidates; selecting
   * one inserts a `@[Label](scheme:id)` mention token. Used by chat
   * composers and any other surface that wants to address named entities
   * inline. Omit to disable mentions entirely.
   */
  mentionProvider?: MentionProvider | null;
  /**
   * Grammar/spellcheck capability — a `ProofingProvider` (or factory)
   * from `@bendyline/squisq-editor-react/proofing`, typically backed by
   * harper.js. Same semantics as `ffmpegWasm` in video export: omit and
   * the feature is completely off — no engine bytes are ever fetched,
   * and no proofing UI renders. Pass an *instance* to own its lifetime
   * yourself (it survives shell remounts); pass a *factory* and the
   * shell creates the provider on first use and disposes it on unmount.
   */
  proofing?: ProofingCapability | null;
  /**
   * Whether proofing checks documents by default when the capability is
   * present (default `true`). Per-doc frontmatter (`squisq-proofing`)
   * and the user's session toggle in the View menu override this.
   */
  proofingDefaultEnabled?: boolean;
  /**
   * Whether spelling findings (red squiggles) are shown (default `true`).
   * A host-level preference, deliberately independent of the enable
   * layers above: turning both this and `proofingGrammarEnabled` off is
   * equivalent to turning proofing off, and loads no engine.
   */
  proofingSpellingEnabled?: boolean;
  /**
   * Whether grammar and style findings (green/blue squiggles) are shown
   * (default `true`). See {@link EditorShellProps.proofingSpellingEnabled}.
   */
  proofingGrammarEnabled?: boolean;
  /**
   * Host-owned storage for findings the user dismissed with "Ignore",
   * scoped per document (`load`/`save` receive a
   * `ProofingDocumentRef` carrying `articleId` + `fileName`, so a host
   * can key by file path). Ignores are deliberately NEVER written into
   * the document — they are one person's editing preference, not
   * content that should travel through git to everyone else. Omit the
   * store and Ignore still works, lasting for the session only.
   */
  proofingIgnoreStore?: ProofingIgnoreStore | null;
  /**
   * Dictation capability — a `SpeechInputProvider` (or factory) from
   * `@bendyline/squisq-editor-react/speech`. Omit and the feature is off:
   * no microphone button, no capture code loaded. With it, the toolbar
   * gains a microphone in the Write and Source views that inserts
   * recognized phrases as literal text at the caret; hosts can also drive
   * it via `useEditorContext().dictation`. Instance = host-owned; factory =
   * created on mount, disposed on unmount. Ignored when `readOnly`. Host
   * guide: docs/speech-input.md.
   */
  speechInput?: SpeechInputCapability | null;
  /**
   * Optional async provider for sibling-document suggestions in the
   * link insert dialog. When supplied, the dialog gains a "Browse
   * documents" picker so authors can pick a neighbor `.md` by name and
   * insert a relative-path link without typing the URL by hand. Hosts
   * that organize docs in a workspace (file-system, IndexedDB slot,
   * remote API, …) implement this; the editor stays agnostic.
   */
  documentLinkProvider?: DocumentLinkProvider | null;
  /** Optional workspace article access. Separate from the media/history container.
   * Hosts must validate paths, exclusively create files, and flush before opening. */
  wikiLinks?: WikiLinkSupport | null;
  /**
   * Host fence-renderer registry (`@bendyline/squisq/fence`). Claimed
   * fence languages mount as interactive host widgets in the WYSIWYG
   * view (via `HostFenceExtension`) instead of Monaco code insets. The
   * *set* of claimed languages is read at editor configure time;
   * renderer implementations stay live behind a getter. Omit to leave
   * every fence to the built-in families.
   */
  fenceRenderers?: FenceRendererMap | null;
  /**
   * Extra link schemes this host resolves itself (e.g. an app-internal
   * navigation protocol). The link dialog validates typed URLs against
   * core's `sanitizeUrl` with these allowed, so an author isn't told a
   * scheme the host DOES handle is unsupported. Executable schemes
   * (`javascript:`, `vbscript:`, `data:`) are refused regardless.
   */
  linkSchemes?: readonly string[];
  /**
   * Whether the in-editor media recorder is offered: the Insert menu's
   * Record media and Document narration, the Attachments panel's Record
   * button, and recording in Narrate. Defaults to true. Pass `false` where
   * camera/screen permission prompts would be jarring. Without a media
   * provider none of them show.
   */
  allowRecording?: boolean;
  /**
   * Whether the Narrate (teleprompter) display mode is offered under the
   * Use tab. Defaults to true. Orthogonal to `allowRecording` — the
   * prompter is useful without capture (reading for external recording
   * software), and the in-mode Record affordance additionally requires
   * `allowRecording` + a `mediaProvider`.
   */
  allowNarrate?: boolean;
  /**
   * Whether Narrate offers Pop out, which floats the prompter in a
   * picture-in-picture or popup window so it can sit beside a camera or
   * other app. Defaults to true. Disable it in hosts where no float can
   * outlive the app's own screen, such as native mobile WebViews: they open
   * no popups, and the prompter stops drawing once the app is backgrounded.
   */
  allowNarratePopOut?: boolean;
  /**
   * Whether the editor offers what works on a document as blocks or slides.
   * Defaults to true. When false, the View menu lists only Write and Source
   * for editing, without block previews and block tags; Custom layouts, the
   * block type and transition pickers and the block count are left out too.
   * For a host whose documents are only ever read as text. A document that
   * already has block tags keeps them.
   */
  allowBlockTools?: boolean;
  /** Whether the View menu can show and hide the status bar, or only `showStatusBar`. Default true. */
  allowStatusBarToggle?: boolean;
  /** Whether the toolbar has Document settings and Header and footer. Defaults to true. */
  allowDocumentSettings?: boolean;
  /** The formatting buttons and Insert entries to offer; see `EditorProviderProps`. */
  editingTools?: readonly EditingTool[];
  /**
   * Whether the Write view transparently unwraps hard-wrapped paragraph
   * prose for editing and re-applies the document's detected wrap
   * convention when serializing. Defaults to true — without it, a
   * hard-wrapped document renders one choppy paragraph per physical line
   * in Write view and the first edit persists that chopped structure.
   * Pass `false` for literal behavior. Document layout mode only.
   */
  preserveSourceWrapping?: boolean;
  /**
   * Placeholder text shown in the WYSIWYG editor while the document is
   * empty. When omitted, the editor rotates through its own generic
   * "start typing…" prompts; pass a value here to override with copy
   * that fits the embedding surface (e.g. a chat composer knows who
   * the message is going to and can say so).
   */
  placeholder?: string;
  /**
   * When true, both editing surfaces become non-editable: Monaco runs in
   * `readOnly` mode and Tiptap is set to `editable: false`. The toolbar
   * still renders, without the commands that change the document — hide it
   * from the host side if you want a pure preview. Attachments are listed only.
   * Useful for reference panels that show file content without inviting
   * accidental edits.
   */
  readOnly?: boolean;
  /**
   * Image source URL used when the resolved file mode is `image` (PNG,
   * JPEG, GIF, WebP, BMP, ICO, AVIF). When this prop is set, the shell
   * replaces its text-editing surfaces with a dedicated `ImageViewer`.
   *
   * Lifecycle of the URL is the caller's responsibility — when fed a
   * `blob:` URL, the host should `URL.revokeObjectURL` on unmount or
   * src change.
   */
  imageSrc?: string;
  /** Alt text passed through to the underlying ImageViewer. */
  imageAlt?: string;
  /**
   * Whether the image surface should render as a read-only viewer
   * (`'view'`, default) or as the editable {@link ImageEditor}
   * (`'edit'`). Editing requires {@link EditorShellProps.imageEditorContainer}
   * — without it the shell falls back to view mode.
   */
  imageMode?: 'view' | 'edit';
  /**
   * Sidecar `ContentContainer` for the image being edited. Conventionally
   * scoped to `<basename>_files/` via
   * `scopeContainer(parentContainer, basename + '_files')`. The image
   * editor persists `state.json`, layer assets in `assets/`, and (when
   * `allowVersioning` is true) snapshots in `.versions/` inside it. Naming
   * it after the whole file name (`photo.png_files/`) keeps `photo.png`
   * and `photo.jpg` in one folder from sharing layers.
   */
  imageEditorContainer?: ContentContainer;
  /**
   * Called after the user clicks Export in the image editor and the
   * raster blob is produced. When omitted, the editor triggers a
   * default browser download. Ignored when {@link onImageWriteBack} is set.
   */
  onImageExport?: (blob: Blob, format: 'png' | 'jpeg' | 'webp') => void;
  /**
   * Outside-in image editing: the image file stays the file people see,
   * its layers live in {@link imageEditorContainer}, and this callback
   * writes the flattened picture back over the file in its own format
   * (PNG, JPEG, or WebP, from {@link fileName}). Save calls it, and so does
   * leaving the image with edits the file lacks. Requires `imageMode:
   * 'edit'` and `imageEditorContainer`. Animated images and other formats
   * open in the viewer. On `reason: 'save'` a rejection shows in the editor
   * as a failed save; on `reason: 'leave'` no editor is left to show it, so
   * report that failure from here.
   */
  onImageWriteBack?: ImageWriteBack;
  /**
   * Show an inline preview gutter to the right of the WYSIWYG editor.
   * The gutter renders one small SVG card per block, including blocks without
   * template tags, letting authors see their rendered output without
   * leaving Edit mode. Auto-hidden via container query when the editor
   * body is narrower than ~720px. Defaults to `false`.
   */
  inlinePreview?: boolean;
  /**
   * Width in pixels for the inline preview gutter. Defaults to 320.
   * Only takes effect when {@link EditorShellProps.inlinePreview} is true.
   */
  inlinePreviewWidth?: number;
  /**
   * Show an outline pane on the left of the WYSIWYG editor — a
   * hierarchical tree of the document's headings (h1 → h2 → h3) with
   * click-to-scroll. Auto-hidden via container query on narrow editors.
   * Defaults to `false`. The toolbar's View menu can toggle this at
   * runtime regardless of the initial value.
   */
  outline?: boolean;
  /**
   * Fixed width in pixels for the outline pane. When omitted, the pane sizes
   * responsively — never narrower than 260px, growing with the window and
   * capped at 460px — so it stretches out when there's horizontal space to
   * spare. Only takes effect when {@link EditorShellProps.outline} is true (or
   * the View menu has toggled it on).
   */
  outlineWidth?: number;
  /**
   * The navigation sheet that stands in for the outline and preview panes
   * once the editor body is too narrow for them (~720px): a popover from the
   * right edge holding the outline or a scrolling list of block previews.
   * On touch, swiping in from the right edge opens the outline and turning
   * the swipe downward opens previews; tapping outside it, Escape, swiping it
   * back, or choosing a section closes it.
   *
   * Leave unset for the shell to manage it. Hosts that need to close it
   * themselves (from a hardware Back button, say) pass the open panel, or
   * `null` while closed, together with {@link onNavigationSheetChange}.
   */
  navigationSheet?: NavigationSheetPanel | null;
  /** Called when the navigation sheet opens, changes panel, or closes. */
  onNavigationSheetChange?: (panel: NavigationSheetPanel | null) => void;
  /**
   * Legacy initial visibility of inline block-template tags on headings.
   * `true` maps to always visible and `false` maps to hidden. When omitted,
   * {@link blockTagVisibility} defaults to `'active'`.
   */
  blockTags?: boolean;
  /**
   * Initial block-tag visibility mode. Takes precedence over `blockTags`.
   * Defaults to `'active'` (selected/hovered block only).
   */
  blockTagVisibility?: BlockTagVisibility;
  /**
   * How much of the active Squisq theme the WYSIWYG editing surface
   * mirrors. Defaults to `'fonts'` — the historical behavior of
   * inheriting body / heading fonts only. Document settings can change it
   * at runtime.
   */
  themeInheritance?: ThemeInheritance;
  /**
   * Bundled view preferences — a serializable JSON blob covering the
   * runtime-toggleable view options. When provided, fields here override the
   * corresponding individual props (`outline`, `inlinePreview`,
   * `showStatusBar`, `blockTagVisibility`, `blockTags`, `themeInheritance`);
   * `layoutMode` can be set only here. Pair with
   * {@link onViewPreferencesChange} to externalize storage of these
   * preferences in the host.
   */
  viewPreferences?: ViewPreferences;
  /**
   * Notified after each user-driven toggle in the View menu. The
   * argument is a full snapshot of all view preferences — hosts can
   * persist it as-is. Not called when {@link viewPreferences} is
   * changed externally.
   */
  onViewPreferencesChange?: (prefs: ViewPreferences) => void;
  /**
   * Override the preview theme with an explicit `Theme` object. When set,
   * `Doc.themeId` and the user's theme dropdown selection are ignored for
   * the preview surface. Used by the theme customizer to live-preview an
   * in-progress theme without mutating the document.
   */
  themeOverride?: Theme | null;
  /**
   * Host default document theme — a FALLBACK for documents whose frontmatter
   * names no theme (`squisq-theme`, legacy `themeId` / `theme`). A document's
   * own theme always wins; built-in and custom-theme ids are accepted. Every
   * surface (Use/Play, inline and block previews, the Write view's
   * `themeInheritance` mirroring) renders the same resolved theme.
   *
   * While set, the theme pickers offer a "Default (<theme name>)" entry that
   * removes the document's theme key, and choosing any concrete theme —
   * `standard` included — writes it explicitly so the document stays pinned.
   * Unlike {@link themeOverride}, this never overrides the document.
   */
  defaultThemeId?: string;
  /**
   * Label for the picker entry that follows {@link defaultThemeId}, rendered
   * as `"<label> (<theme name>)"` — e.g. `'Workspace default'`. Defaults to
   * `'Default'`.
   */
  defaultThemeLabel?: string;
  /**
   * Set when the document renders through a page template the author can
   * choose (`squisq-output-template`). Document settings then offers a Page
   * template field listing the host's templates. Keep the value stable
   * across renders.
   */
  pageTemplates?: PageTemplateSettings | null;
}

/**
 * Complete markdown editor shell with toolbar, view switcher, and three
 * editing modes: Raw (Monaco), WYSIWYG (Tiptap), and Preview.
 */
export function EditorShell({
  ariaLabel,
  initialMarkdown = '',
  initialView = 'wysiwyg',
  hostMode = 'document',
  defaultViewportPreset = 'landscape',
  articleId = 'untitled',
  basePath = '/',
  onChange,
  onLinkClick: hostOnLinkClick,
  linkSafety,
  showCodeCopyButton = false,
  onCopyCode,
  colorScheme = 'light',
  className,
  height = '100vh',
  minHeight,
  maxHeight,
  mediaProvider,
  mediaEditRenders,
  workspaceContainer,
  allowVersioning = false,
  versionBasename,
  versioningPrunePolicy,
  versioningAutoSaveIdleMs,
  onSaveVersion,
  showFilesToggle,
  showFilesWhenNotEmpty = false,
  showFormattingControls = hostMode !== 'chat',
  showInsertControls = true,
  allowBinaryDownloads = true,
  toolbarSlotLeft,
  toolbarSlotAfterActions,
  toolbarSlotQuickTools,
  toolbarSlotDocumentActions,
  toolbarSlotRight,
  toolbarPosition = 'top',
  summarizationAssistant,
  summarizationDesigner,
  flashcardStudy,
  paperPreview,
  studyAssistant,
  statusBarSlotRight,
  statusBarSlotDocument,
  sidePanelSlot,
  documentHeaderSlot,
  hostFrontmatterKeys,
  reviewProviders,
  showPlayTab = true,
  showViewTabs = true,
  viewMenuNavigation,
  hostViews = NO_HOST_VIEWS,
  allowPresentationWindow = true,
  allowPresentationFullscreen = true,
  allowPrint = true,
  submitOnEnter,
  calcEngineFactory,
  codeContext,
  fullWidth = false,
  uxFont,
  thinMargins = false,
  writeCanvasSettings,
  showStatusBar = true,
  imageDisplayMode = 'inline',
  fileName,
  saveCoverImageOutput,
  saveDashboardImageOutput,
  saveMediaEditOutput,
  language,
  findMode,
  onFindModeChange,
  findRequest,
  findShortcut = false,
  mentionProvider,
  proofing = null,
  proofingDefaultEnabled = true,
  proofingSpellingEnabled = true,
  proofingGrammarEnabled = true,
  proofingIgnoreStore = null,
  speechInput = null,
  documentLinkProvider,
  wikiLinks,
  fenceRenderers,
  linkSchemes,
  allowRecording = true,
  allowNarrate = true,
  allowNarratePopOut = true,
  allowBlockTools = true,
  allowStatusBarToggle = true,
  allowDocumentSettings = true,
  editingTools,
  preserveSourceWrapping = true,
  placeholder,
  readOnly = false,
  imageSrc,
  imageAlt,
  imageMode = 'view',
  imageEditorContainer,
  onImageExport,
  onImageWriteBack,
  inlinePreview = false,
  inlinePreviewWidth = 320,
  outline = false,
  outlineWidth,
  navigationSheet,
  onNavigationSheetChange,
  blockTags,
  blockTagVisibility,
  themeInheritance = 'fonts',
  viewPreferences,
  onViewPreferencesChange,
  themeOverride = null,
  defaultThemeId,
  defaultThemeLabel,
  pageTemplates = null,
}: EditorShellProps) {
  const effectiveContainer = workspaceContainer ?? null;
  const { onLinkClick, dialog: linkSafetyDialog } = useLinkSafety(
    linkSafety,
    hostOnLinkClick,
    colorScheme,
  );

  const effectiveMediaProvider = useShellMediaProvider(mediaProvider, effectiveContainer, readOnly);

  // Media edits: a host-owned manager, or one this shell owns for its provider.
  // Made in the effect that disposes it: under StrictMode a memoized manager
  // stays in use after the first cleanup.
  const [ownedMediaEditRenders, setOwnedMediaEditRenders] = useState<MediaEditRenderManager | null>(
    null,
  );
  useEffect(() => {
    if (mediaEditRenders !== undefined || !effectiveMediaProvider) return;
    const manager = createMediaEditRenderManager({ mediaProvider: effectiveMediaProvider });
    setOwnedMediaEditRenders(manager);
    return () => {
      manager.dispose();
      setOwnedMediaEditRenders(null);
    };
  }, [mediaEditRenders, effectiveMediaProvider]);
  const effectiveMediaEditRenders =
    mediaEditRenders === undefined ? ownedMediaEditRenders : mediaEditRenders;

  const filesToggleEnabled = showFilesToggle ?? effectiveMediaProvider !== undefined;

  // Chat is a single-surface composer: always boot into Write. Otherwise,
  // if the host offers no Use view but asked for one as the initial view,
  // fall back to Write so we don't boot into a tab the user can't leave.
  const offersUse = showPlayTab || hostViews.length > 0;
  const effectiveInitialView: EditorView =
    hostMode === 'chat' || (!offersUse && initialView === 'preview') ? 'wysiwyg' : initialView;

  // Built here so the image props need not thread through EditorShellInner.
  const imageSurface = imageSrc ? (
    <ImageModeSurface
      src={imageSrc}
      alt={imageAlt}
      mode={imageMode}
      container={imageEditorContainer}
      fileName={fileName}
      onExport={onImageExport}
      onWriteBack={onImageWriteBack}
      allowVersioning={allowVersioning}
      versioningAutoSaveIdleMs={versioningAutoSaveIdleMs}
      colorScheme={colorScheme}
    />
  ) : null;

  return (
    <MediaContext.Provider value={effectiveMediaProvider ?? null}>
      <EditorProvider
        initialMarkdown={initialMarkdown}
        initialView={effectiveInitialView}
        articleId={articleId}
        colorScheme={colorScheme}
        workspaceContainer={effectiveContainer}
        hostFrontmatterKeys={hostFrontmatterKeys}
        allowVersioning={allowVersioning}
        versionBasename={versionBasename}
        versioningPrunePolicy={versioningPrunePolicy}
        versioningAutoSaveIdleMs={versioningAutoSaveIdleMs}
        onSaveVersion={onSaveVersion}
        mediaProvider={effectiveMediaProvider}
        mediaBasePath={basePath}
        mediaEditRenders={effectiveMediaEditRenders}
        imageDisplayMode={imageDisplayMode}
        mentionProvider={mentionProvider}
        proofing={proofing}
        proofingDefaultEnabled={proofingDefaultEnabled}
        proofingSpellingEnabled={proofingSpellingEnabled}
        proofingGrammarEnabled={proofingGrammarEnabled}
        proofingIgnoreStore={proofingIgnoreStore}
        speechInput={readOnly ? null : speechInput}
        documentLinkProvider={documentLinkProvider}
        wikiLinks={wikiLinks}
        fenceRenderers={fenceRenderers}
        onCopyCode={onCopyCode}
        linkSchemes={linkSchemes}
        readOnly={readOnly}
        allowRecording={allowRecording && !readOnly}
        allowNarrate={allowNarrate}
        allowNarratePopOut={allowNarratePopOut}
        allowBlockTools={allowBlockTools}
        allowStatusBarToggle={allowStatusBarToggle}
        allowDocumentSettings={allowDocumentSettings}
        editingTools={editingTools}
        preserveSourceWrapping={preserveSourceWrapping}
        fileName={fileName}
        saveCoverImageOutput={saveCoverImageOutput}
        saveDashboardImageOutput={saveDashboardImageOutput}
        saveMediaEditOutput={saveMediaEditOutput}
        language={language}
        findMode={findMode}
        onFindModeChange={onFindModeChange}
        findRequest={findRequest}
        inlinePreview={inlinePreview}
        showStatusBar={showStatusBar}
        outline={outline}
        blockTags={blockTags}
        blockTagVisibility={blockTagVisibility}
        themeInheritance={themeInheritance}
        viewPreferences={viewPreferences}
        onViewPreferencesChange={onViewPreferencesChange}
      >
        <ProofingRoot onLinkClick={onLinkClick}>
          <ReviewRoot providers={reviewProviders}>
            <PageTemplateContext.Provider value={pageTemplates}>
              <EditorShellInner
                ariaLabel={
                  ariaLabel ??
                  (hostMode === 'chat'
                    ? 'Message'
                    : fileName
                      ? `Edit ${fileName}`
                      : 'Document editor')
                }
                basePath={basePath}
                defaultViewportPreset={defaultViewportPreset}
                onChange={onChange}
                onLinkClick={onLinkClick}
                showCodeCopyButton={showCodeCopyButton}
                onCopyCode={onCopyCode}
                className={className}
                height={height}
                minHeight={minHeight}
                maxHeight={maxHeight}
                placeholder={placeholder}
                mediaProvider={effectiveMediaProvider ?? null}
                workspaceContainer={effectiveContainer}
                filesToggleEnabled={filesToggleEnabled}
                showFilesWhenNotEmpty={showFilesWhenNotEmpty}
                showFormattingControls={showFormattingControls}
                showInsertControls={showInsertControls}
                allowBinaryDownloads={allowBinaryDownloads}
                toolbarSlotLeft={toolbarSlotLeft}
                toolbarSlotAfterActions={toolbarSlotAfterActions}
                toolbarSlotQuickTools={toolbarSlotQuickTools}
                toolbarSlotDocumentActions={toolbarSlotDocumentActions}
                toolbarSlotRight={toolbarSlotRight}
                toolbarPosition={toolbarPosition}
                summarizationAssistant={summarizationAssistant}
                summarizationDesigner={summarizationDesigner}
                flashcardStudy={flashcardStudy}
                paperPreview={paperPreview}
                studyAssistant={studyAssistant}
                statusBarSlotRight={statusBarSlotRight}
                statusBarSlotDocument={statusBarSlotDocument}
                sidePanelSlot={sidePanelSlot}
                documentHeaderSlot={documentHeaderSlot}
                showPlayTab={showPlayTab}
                showViewTabs={showViewTabs}
                viewMenuNavigation={viewMenuNavigation}
                hostViews={hostViews}
                hostMode={hostMode}
                allowPresentationWindow={allowPresentationWindow}
                allowPresentationFullscreen={allowPresentationFullscreen}
                allowPrint={allowPrint}
                submitOnEnter={submitOnEnter}
                calcEngineFactory={calcEngineFactory}
                codeContext={codeContext}
                fullWidth={fullWidth}
                uxFont={uxFont}
                thinMargins={thinMargins}
                writeCanvasSettings={writeCanvasSettings}
                readOnly={readOnly}
                findShortcut={findShortcut}
                imageSurface={imageSurface}
                allowVersioning={allowVersioning}
                versioningAutoSaveIdleMs={versioningAutoSaveIdleMs}
                inlinePreviewWidth={inlinePreviewWidth}
                outlineWidth={outlineWidth}
                navigationSheet={navigationSheet}
                onNavigationSheetChange={onNavigationSheetChange}
                themeOverride={themeOverride}
                defaultThemeId={defaultThemeId}
                defaultThemeLabel={defaultThemeLabel}
              />
            </PageTemplateContext.Provider>
          </ReviewRoot>
          {linkSafetyDialog}
        </ProofingRoot>
      </EditorProvider>
    </MediaContext.Provider>
  );
}

interface EditorShellInnerProps {
  ariaLabel: string;
  basePath: string;
  defaultViewportPreset: ViewportPreset;
  onChange?: (source: string) => void;
  onLinkClick?: LinkDelegate;
  showCodeCopyButton: boolean;
  onCopyCode?: CodeBlockCopyHandler;
  className?: string;
  height: string;
  minHeight?: string;
  maxHeight?: string;
  placeholder?: string;
  mediaProvider: MediaProvider | null;
  workspaceContainer?: ContentContainer | null;
  filesToggleEnabled: boolean;
  showFilesWhenNotEmpty: boolean;
  showFormattingControls: boolean | 'inline';
  showInsertControls: boolean;
  allowBinaryDownloads: boolean;
  toolbarSlotLeft?: ReactNode;
  toolbarSlotAfterActions?: ReactNode;
  toolbarSlotQuickTools?: ReactNode;
  toolbarSlotDocumentActions?: ReactNode;
  toolbarSlotRight?: ReactNode;
  toolbarPosition: EditorToolbarPosition;
  summarizationAssistant?: SummarizationAssistant;
  summarizationDesigner?: ReactNode;
  flashcardStudy?: FlashcardStudyCallbacks;
  paperPreview?: PaperPreviewOptions;
  studyAssistant?: StudyAssistant;
  statusBarSlotRight?: ReactNode;
  statusBarSlotDocument?: ReactNode;
  sidePanelSlot?: ReactNode;
  documentHeaderSlot?: ReactNode;
  showPlayTab: boolean;
  showViewTabs: boolean;
  viewMenuNavigation?: readonly ViewMenuToggleItem[];
  hostViews: readonly HostView[];
  hostMode: EditorHostMode;
  allowPresentationWindow: boolean;
  allowPresentationFullscreen: boolean;
  allowPrint: boolean;
  submitOnEnter?: () => void;
  calcEngineFactory?: import('./dataCard/formulaSupport').CalcEngineFactory;
  codeContext?: CodeContext;
  fullWidth: boolean;
  uxFont?: string;
  thinMargins: boolean;
  writeCanvasSettings?: WriteCanvasSettings;
  readOnly: boolean;
  findShortcut: boolean;
  /** The image file's viewer or editor, shown in image mode. */
  imageSurface: ReactNode;
  allowVersioning: boolean;
  versioningAutoSaveIdleMs?: number;
  inlinePreviewWidth: number;
  outlineWidth?: number;
  navigationSheet?: NavigationSheetPanel | null;
  onNavigationSheetChange?: (panel: NavigationSheetPanel | null) => void;
  themeOverride: Theme | null;
  defaultThemeId?: string;
  defaultThemeLabel?: string;
}

function EditorShellInner({
  ariaLabel,
  basePath,
  defaultViewportPreset,
  onChange,
  onLinkClick,
  showCodeCopyButton,
  onCopyCode,
  className,
  height,
  minHeight,
  maxHeight,
  placeholder,
  mediaProvider,
  workspaceContainer,
  filesToggleEnabled,
  showFilesWhenNotEmpty,
  showFormattingControls,
  showInsertControls,
  allowBinaryDownloads,
  toolbarSlotLeft,
  toolbarSlotAfterActions,
  toolbarSlotQuickTools,
  toolbarSlotDocumentActions,
  toolbarSlotRight,
  toolbarPosition,
  summarizationAssistant,
  summarizationDesigner,
  flashcardStudy,
  paperPreview,
  studyAssistant,
  statusBarSlotRight,
  statusBarSlotDocument,
  sidePanelSlot,
  documentHeaderSlot,
  showPlayTab,
  showViewTabs,
  viewMenuNavigation,
  hostViews,
  hostMode,
  allowPresentationWindow,
  allowPresentationFullscreen,
  allowPrint,
  submitOnEnter,
  calcEngineFactory,
  codeContext,
  fullWidth,
  uxFont,
  thinMargins,
  writeCanvasSettings,
  readOnly,
  findShortcut,
  imageSurface,
  allowVersioning,
  versioningAutoSaveIdleMs,
  inlinePreviewWidth,
  outlineWidth,
  navigationSheet,
  onNavigationSheetChange,
  themeOverride,
  defaultThemeId,
  defaultThemeLabel,
}: EditorShellInnerProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const [uncontrolledNavigationSheet, setUncontrolledNavigationSheet] =
    useState<NavigationSheetPanel | null>(null);
  const navigationSheetPanel =
    navigationSheet === undefined ? uncontrolledNavigationSheet : navigationSheet;
  const handleNavigationSheetChange = useCallback(
    (panel: NavigationSheetPanel | null) => {
      if (navigationSheet === undefined) setUncontrolledNavigationSheet(panel);
      onNavigationSheetChange?.(panel);
    },
    [navigationSheet, onNavigationSheetChange],
  );
  const {
    activeView,
    setActiveView,
    markdownSource,
    doc,
    colorScheme,
    editorMode,
    insertAtCursor,
    replaceAll,
    tiptapEditor,
    monacoEditor,
    inlinePreviewVisible,
    statusBarVisible,
    outlineVisible,
    layoutMode,
    blockScoped,
    editingView,
    blockCount,
    activeBlockKey,
    activeBlockTitle,
    prevBlock,
    nextBlock,
    addBlock,
    imageEditTarget,
    closeImageEdit,
    bumpMediaRevision,
    mediaRevision,
    allowRecording,
    mediaEditRenders,
    mediaEditTarget,
    closeMediaEdit,
  } = useEditorContext();
  const processedAudio = useProcessedAudio(mediaEditRenders);
  // The block navigation moves into the status bar while one is showing.
  const statusBarViewTarget = useStatusBarViewTarget();
  // Dual-catalog custom themes (doc + browser library), mirroring how
  // CustomTemplateProvider is fed. Wraps the preview subtree so the theme
  // picker + designer can read/write both pools.
  const { docThemes, onDocThemesChange } = useDocCustomThemes();
  const { docTemplates, onDocTemplatesChange } = useDocCustomTemplates();
  // `editingView` (from context) is the last editing surface; it stays mounted
  // behind preview. Besides preserving selection and undo, preview settings
  // can then make one undoable source edit.
  const isPreview = activeView === 'preview';
  const isCodeMode = editorMode === 'code';
  const isImageMode = editorMode === 'image';
  const isMarkdownMode = editorMode === 'markdown';
  // The block card (one block at a time) applies to Write in markdown mode —
  // never to Source, preview, code, or image. Both the block-at-a-time and
  // timeline layouts are Write modes that scope Write to a single block;
  // Source always shows the whole file (`blockScoped` is false there).
  const isCardMode = blockScoped && !isPreview;
  // Timeline mode additionally shows the horizontal timeline track below.
  const isTimelineMode = isCardMode && layoutMode === 'timeline';
  // Summarize replaces the Write surface, which stays mounted behind it.
  const isSummarizing = isMarkdownMode && editingView === 'wysiwyg' && layoutMode === 'summary';
  const isStudying = isMarkdownMode && editingView === 'wysiwyg' && layoutMode === 'study';
  const wysiwygHidden = isPreview || isSummarizing || isStudying;
  // The timeline mirrors the *played* document, not the raw parse: block bars,
  // the playhead, and the clock use the same narration-timed projection the
  // Video composition renders, so an unpinned slide occupies its recorded-voice
  // length rather than a reading-time estimate and scrubbing lands on the slide
  // that actually plays. Transform-agnostic (the timeline edits source blocks,
  // which the projection preserves — sourceHeading intact — with no transform);
  // gated to timeline mode and falling back to the raw `doc` until the async
  // projection resolves (or when there's no container to time against).
  const timelineProjection = usePreviewProjection(
    isTimelineMode ? doc : null,
    '',
    workspaceContainer,
  );
  const timelineDoc = timelineProjection?.contentDoc ?? doc;
  // Probe unlocked videos' intrinsic lengths so the timeline caps them there:
  // the video goes inactive at its end instead of holding its last frame. With
  // no known duration a clip fills to the end of the document.
  const timelineRawSchedule = useMemo(
    () => (timelineDoc ? resolveMediaSchedule(timelineDoc) : []),
    [timelineDoc],
  );
  const timelineClipDurations = useMediaClipDurations(
    timelineRawSchedule,
    basePath,
    mediaProvider ?? null,
  );
  const timelineDuration = useMemo(
    () =>
      timelineDoc
        ? getDocPlaybackDuration(timelineDoc, {
            intrinsicDuration: (clip) => timelineClipDurations.get(clip.src),
          })
        : 0,
    [timelineDoc, timelineClipDurations],
  );
  const timelineSchedule = useMemo(
    () =>
      timelineDoc
        ? resolveMediaSchedule(timelineDoc, {
            intrinsicDuration: (clip) => timelineClipDurations.get(clip.src),
            processedAudio,
          })
        : [],
    [timelineDoc, timelineClipDurations, processedAudio],
  );
  const timelineVideoSchedule = useMemo(
    () =>
      timelineDoc
        ? [
            ...timelineSchedule.filter((clip) => clip.kind === 'video'),
            ...collectEmbeddedVideoSchedule(timelineDoc),
          ]
        : [],
    [timelineDoc, timelineSchedule],
  );
  const timelineClock = useTimelineClock(isTimelineMode ? timelineDuration : 0);
  const hasTimelineVideo = timelineVideoSchedule.length > 0;
  const [timelineVideoVisible, setTimelineVideoVisible] = useState(false);
  const [timelineCompositionVisible, setTimelineCompositionVisible] = useState(false);
  const timelinePreviewCount = Number(timelineVideoVisible) + Number(timelineCompositionVisible);
  const [showFiles, setShowFiles] = useState(false);
  /** Sidecar path the Attachments panel should highlight (data card "Show in Attachments"). */
  const [filesFocusPath, setFilesFocusPath] = useState<string | null>(null);
  const [mediaCount, setMediaCount] = useState(0);
  const [mediaBinRecorderOpen, setMediaBinRecorderOpen] = useState(false);
  const usedMediaPaths = useMemo(
    () => collectMediaReferencesFromMarkdown(markdownSource),
    [markdownSource],
  );
  // Persistent fallback container for image-edit sidecars when the host
  // didn't supply one. Lifted to shell scope so opening the same image
  // multiple times sees the same `.imageEdits/<sanitized>/.versions/...`
  // snapshots — otherwise each modal mount would start from an empty
  // in-memory container and history would vanish on close.
  const imageEditFallbackContainerRef = useRef<MemoryContentContainer | null>(null);
  if (imageEditFallbackContainerRef.current === null) {
    imageEditFallbackContainerRef.current = new MemoryContentContainer();
  }
  const imageEditFallbackContainer = imageEditFallbackContainerRef.current;
  const isDark = colorScheme === 'dark';

  useEffect(() => {
    if (!isTimelineMode || !hasTimelineVideo) setTimelineVideoVisible(false);
  }, [isTimelineMode, hasTimelineVideo]);

  useEffect(() => {
    if (!isTimelineMode || !doc?.blocks.length) setTimelineCompositionVisible(false);
  }, [isTimelineMode, doc]);

  useEffect(() => {
    if (!mediaProvider) {
      setMediaCount(0);
      return;
    }

    let cancelled = false;
    mediaProvider.listMedia().then(
      (entries) => {
        if (!cancelled) setMediaCount(filterVisibleMediaEntries(entries).length);
      },
      (err: unknown) => {
        if (!cancelled) {
          setMediaCount(0);
          console.warn(
            '[squisq-editor] Failed to read media list:',
            err instanceof Error ? err.message : err,
          );
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [mediaProvider, mediaRevision]);

  useEffect(() => {
    if (showFilesWhenNotEmpty && mediaCount > 0) setShowFiles(true);
  }, [mediaCount, showFilesWhenNotEmpty]);

  const handleToggleFiles = useCallback(() => {
    setShowFiles((prev) => !prev);
  }, []);

  const handleOpenMediaBinRecorder = useCallback(() => {
    setMediaBinRecorderOpen(true);
  }, []);

  // Where drops and Files-panel uploads land: the active editor's caret, or —
  // with no interactive editor (the Use tab) — appended to the source so the
  // reference is still in the buffer. `insertAtCursor` appends with a
  // functional update, so a multi-file drop keeps every reference.
  const insertionTarget = useMemo<MediaInsertionTarget>(
    () => ({ activeView, tiptapEditor, monacoEditor, appendMarkdown: insertAtCursor }),
    [activeView, tiptapEditor, monacoEditor, insertAtCursor],
  );

  /**
   * Insert a file uploaded through the Attachments panel at the editor's
   * cursor: a data file as its reference block, an image as an image,
   * video/audio as an inline player, anything else as a link to the file.
   * Storing it alone would leave the document without the upload.
   */
  const handleMediaUploaded = useCallback(
    (relativePath: string, name: string, mimeType: string) => {
      if (classifyFile({ name, type: mimeType }) === 'data') {
        insertDataReference(insertionTarget, relativePath, name);
      } else {
        // A file the OS could not type arrives as application/octet-stream;
        // its extension still says what it is.
        insertMediaReference(insertionTarget, fileReference(relativePath, name, mimeType));
      }
      bumpMediaRevision();
    },
    [bumpMediaRevision, insertionTarget],
  );

  const liveDocumentRef = useRef({ markdownSource, replaceAll });
  liveDocumentRef.current = { markdownSource, replaceAll };
  const handleMediaRemoved = useCallback(
    (relativePath: string) => {
      // The panel calls the handler it had when Remove was chosen, once the
      // file is gone: edit the document as it is by then.
      const live = liveDocumentRef.current;
      const nextSource = removeMediaReferencesFromMarkdown(live.markdownSource, relativePath);
      if (nextSource !== live.markdownSource) live.replaceAll(nextSource);
      bumpMediaRevision();
    },
    [bumpMediaRevision],
  );

  const handleFileDrop = useCallback(
    async (files: File[], target: DropTarget) => {
      try {
        const { media, text, data, other } = partitionFiles(files);

        // Only a text replaces the document. Files dropped with it keep their
        // references, which follow the new text.
        const replacement =
          target === 'replace' && text[0] ? await processTextFile(text[0], mediaProvider) : null;
        const appended: string[] = [];
        const place: MediaInsertionTarget =
          replacement === null
            ? insertionTarget
            : {
                activeView: 'preview',
                tiptapEditor: null,
                monacoEditor: null,
                appendMarkdown: (snippet) => appended.push(snippet),
              };

        // Process data files (csv/tsv/xlsx/parquet): store under the doc's
        // `_files/data/` sidecar and insert a reference block.
        if (data.length > 0 && mediaProvider) {
          const prefix = dataSidecarPrefix(await resolveDocBasename(workspaceContainer));
          const paths = await processDataFiles(data, mediaProvider, prefix);
          bumpMediaRevision();
          if (!showFiles) setShowFiles(true);
          for (const [i, file] of data.entries()) {
            const path = paths[i];
            if (path) insertDataReference(place, path, file.name);
          }
        }

        // Process media files — and any other file (a .zip, a .dat), which
        // is stored the same way and inserted as a link to it.
        const attachments = [...media, ...other];
        if (attachments.length > 0 && mediaProvider) {
          const paths = await processMediaFiles(attachments, mediaProvider);
          bumpMediaRevision();
          // Auto-open the media bin so the user sees the new files
          if (!showFiles) setShowFiles(true);
          // Insert each uploaded file as a markdown ref at the cursor so
          // the body actually contains the attachment. Without this the
          // bin holds the file but the serialized markdown stays empty,
          // and anything downstream (chat send, document save) sees no
          // reference to the upload.
          for (const [i, file] of attachments.entries()) {
            const path = paths[i];
            if (path) insertMediaReference(place, fileReference(path, file.name, file.type));
          }
        }

        if (replacement !== null) {
          replaceAll(
            appended.length > 0
              ? `${[replacement.trimEnd(), ...appended].join('\n\n')}\n`
              : replacement,
          );
        } else if (text.length > 0) {
          insertAtCursor(await processTextFiles(text, mediaProvider));
        }
        // A Word file brings pictures, stored as attachments.
        if (text.length > 0) bumpMediaRevision();
      } catch (err: unknown) {
        console.error('Failed to process dropped files:', err instanceof Error ? err.message : err);
      }
    },
    [
      mediaProvider,
      workspaceContainer,
      showFiles,
      replaceAll,
      insertAtCursor,
      insertionTarget,
      bumpMediaRevision,
    ],
  );

  const { isDragging, dragContentType, containerProps, zoneProps } = useFileDrop({
    onDrop: handleFileDrop,
    enabled: !readOnly,
  });

  // The Write view has no overlay for these files: Tiptap places the pictures
  // and players where they were dropped, and any other file goes to the caret,
  // which the drop has moved there too.
  const tiptapTakesDrop = activeView === 'wysiwyg' && dragContentType === 'media';
  const handleShellDrop = (event: DragEvent) => {
    containerProps.onDrop(event);
    if (readOnly || !tiptapTakesDrop || showFormattingControls === 'inline') return;
    // React also reports drops on a dialog of this shell, which hangs from <body>.
    if ((event.target as Element).closest('.squisq-editor-shell') !== event.currentTarget) return;
    const { data, other } = partitionFiles(Array.from(event.dataTransfer.files));
    if (data.length + other.length > 0) void handleFileDrop([...data, ...other], 'insert');
  };

  useEffect(() => {
    onChange?.(markdownSource);
  }, [markdownSource, onChange]);

  const shellKeyHandlers = useShellKeyboardShortcuts({
    editorMode,
    hostMode,
    showPlayTab,
    hasHostViews: hostViews.length > 0,
    showViewTabs,
    setActiveView,
  });
  const shellLinkHandlers = useShellLinkDelegation(onLinkClick);

  const autoGrow = minHeight !== undefined || maxHeight !== undefined;

  // In image mode the full markdown/code Toolbar gives way to the host's slots.
  const header = isImageMode ? (
    <ImageModeHeader
      left={toolbarSlotLeft}
      quickTools={toolbarSlotQuickTools}
      documentActions={toolbarSlotDocumentActions}
      right={toolbarSlotRight}
      colorScheme={colorScheme}
    />
  ) : (
    <div className="squisq-editor-header">
      <Toolbar
        showFiles={showFiles}
        fileCount={mediaCount}
        onToggleFiles={!isCodeMode && filesToggleEnabled ? handleToggleFiles : undefined}
        slotLeft={toolbarSlotLeft}
        slotAfterTabs={
          !isCodeMode && isPreview && <UseModeToolbarControls allowPrint={allowPrint} />
        }
        slotAfterActions={toolbarSlotAfterActions}
        slotQuickTools={toolbarSlotQuickTools}
        slotDocumentActions={toolbarSlotDocumentActions}
        slotRight={toolbarSlotRight}
        showPlayTab={showPlayTab}
        showViewTabs={showViewTabs}
        viewMenuNavigation={viewMenuNavigation}
        showFormattingControls={showFormattingControls}
        showInsertControls={showInsertControls}
        hostMode={hostMode}
        readOnly={readOnly}
        findShortcut={findShortcut}
      />
    </div>
  );

  usePortaledUxFont(uxFont);

  const shell = (
    <div
      ref={shellRef}
      {...shellKeyHandlers}
      {...shellLinkHandlers}
      className={`squisq-editor-shell ${className || ''}`}
      data-theme={colorScheme}
      data-host-mode={hostMode}
      data-toolbar-position={toolbarPosition === 'bottom' ? 'bottom' : undefined}
      data-link-handler={onLinkClick ? 'true' : undefined}
      data-full-width={fullWidth ? 'true' : undefined}
      data-thin-margins={thinMargins ? 'true' : undefined}
      data-auto-grow={autoGrow ? 'true' : undefined}
      data-outline-visible={isMarkdownMode && outlineVisible ? 'true' : undefined}
      style={{
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        ...(autoGrow ? { minHeight, maxHeight } : { height }),
        // When a consumer supplies a UX font stack, expose it to the
        // editor CSS via this custom property. Chrome elements (toolbar,
        // tabs, status bar) consume `--squisq-ux-font` as their
        // `font-family`, falling back to the system stack when unset.
        ...(uxFont ? ({ '--squisq-ux-font': uxFont } as CSSProperties) : {}),
        ...writeCanvasSettingsStyle(writeCanvasSettings),
        // Exposed so the toolbar's view-tabs section AND the outline pane read
        // one shared width, lining up the view-tabs' right-edge separator with
        // the outline's right edge. A fixed `outlineWidth` pins it to px;
        // otherwise it's the responsive clamp so the pane stretches when
        // there's room. The `data-outline-visible` gate above keeps the
        // toolbar override scoped to the case where alignment matters.
        ...({
          '--squisq-outline-width':
            outlineWidth != null ? `${outlineWidth}px` : OUTLINE_RESPONSIVE_WIDTH,
        } as CSSProperties),
      }}
      {...containerProps}
      onDrop={handleShellDrop}
    >
      <CustomThemeProvider docThemes={docThemes} onDocThemesChange={onDocThemesChange}>
        <PreviewSettingsProvider
          doc={doc}
          defaultViewportPreset={defaultViewportPreset}
          themeOverride={themeOverride}
          defaultThemeId={defaultThemeId}
          defaultThemeLabel={defaultThemeLabel}
          hostViews={hostViews}
          showBuiltInViews={showPlayTab}
        >
          <UseModeProviders
            rootRef={shellRef}
            allowPresentationWindow={allowPresentationWindow}
            allowPresentationFullscreen={allowPresentationFullscreen}
          >
            {toolbarPosition === 'top' && header}
            <UnstoredFilesNotice />
            {isMarkdownMode && !isPreview && documentHeaderSlot && (
              <div className="squisq-editor-document-header">{documentHeaderSlot}</div>
            )}

            <div
              className="squisq-editor-content"
              data-timeline-preview-count={isTimelineMode ? timelinePreviewCount : undefined}
              style={{
                flex: autoGrow ? '1 1 auto' : 1,
                overflowY: autoGrow ? 'auto' : 'hidden',
                overflowX: 'hidden',
                minHeight: 0,
                position: 'relative',
                display: 'flex',
              }}
            >
              <div
                className="squisq-editor-primary"
                style={{
                  flex: autoGrow ? '1 1 auto' : 1,
                  overflow: autoGrow ? 'visible' : 'hidden',
                  minHeight: 0,
                  position: 'relative',
                }}
              >
                {isImageMode && imageSurface}
                {/* Raw (Monaco) view. Always wrapped in `.squisq-editor-with-gutter`
                so toggling a pane on/off doesn't change the editor's tree
                position — Monaco stays mounted and `monacoEditor` in
                context stays stable, which is what `useHeadingLayout` needs
                to compute positions. */}
                {!isImageMode && editingView === 'raw' && (
                  <div
                    className="squisq-editor-with-gutter"
                    key="raw-shell"
                    hidden={isPreview}
                    style={isPreview ? { display: 'none' } : undefined}
                  >
                    {isMarkdownMode && outlineVisible && (
                      <OutlinePanel key="outline" width={outlineWidth} readOnly={readOnly} />
                    )}
                    {/* Source is the whole file in every layout, so its frame
                    never shows card chrome; the neutral frame keeps its
                    layout identical to Write's. */}
                    <BlockCardView
                      key="raw-frame"
                      active={false}
                      blockCount={blockCount}
                      activeBlockKey={activeBlockKey}
                      onPrev={prevBlock}
                      onNext={nextBlock}
                    >
                      <div key="raw-editor" className="squisq-raw-editor-container">
                        <RawEditor
                          ariaLabel={`${ariaLabel} — source`}
                          monacoTheme={colorScheme === 'dark' ? 'vs-dark' : 'vs'}
                          submitOnEnter={submitOnEnter}
                          readOnly={readOnly}
                        />
                      </div>
                    </BlockCardView>
                    {/* Renders nothing in normal flow — portals context
                    sections into Monaco view zones via the context's
                    monacoEditor. Code mode only. */}
                    {isCodeMode && codeContext && (
                      <CodeContextZones key="code-context" options={codeContext} />
                    )}
                    {isMarkdownMode && inlinePreviewVisible && (
                      <InlinePreviewGutter
                        key="inline"
                        width={inlinePreviewWidth}
                        basePath={basePath}
                        mediaProvider={mediaProvider}
                      />
                    )}
                    {isMarkdownMode && (
                      <NavigationSheet
                        key="navigation-sheet"
                        panel={navigationSheetPanel}
                        onPanelChange={handleNavigationSheetChange}
                        readOnly={readOnly}
                        basePath={basePath}
                        mediaProvider={mediaProvider}
                      />
                    )}
                  </div>
                )}
                {/* WYSIWYG + Preview are markdown-only surfaces — skip them
                entirely in code or image mode so Tiptap never initializes
                and the preview pipeline stays idle. Same always-wrapped
                pattern as the Raw branch above so pane toggles don't
                remount Tiptap. */}
                {isMarkdownMode && editingView === 'wysiwyg' && (
                  <div
                    className="squisq-editor-with-gutter"
                    key="wysiwyg-shell"
                    hidden={wysiwygHidden}
                    style={wysiwygHidden ? { display: 'none' } : undefined}
                  >
                    {outlineVisible && (
                      <OutlinePanel key="outline" width={outlineWidth} readOnly={readOnly} />
                    )}
                    <BlockCardView
                      key="wysiwyg-frame"
                      active={isCardMode}
                      blockCount={blockCount}
                      activeBlockKey={activeBlockKey}
                      onPrev={prevBlock}
                      onNext={nextBlock}
                      onAdd={addBlock}
                      title={activeBlockTitle}
                      navTarget={statusBarViewTarget}
                    >
                      <WysiwygEditor
                        ariaLabel={ariaLabel}
                        key="wysiwyg-editor"
                        submitOnEnter={submitOnEnter}
                        placeholder={placeholder}
                        readOnly={readOnly}
                        calcEngineFactory={calcEngineFactory}
                        onOpenFilesPanel={
                          mediaProvider
                            ? (relativePath) => {
                                setFilesFocusPath(relativePath ?? null);
                                setShowFiles(true);
                              }
                            : undefined
                        }
                      />
                    </BlockCardView>
                    {isCardMode && inlinePreviewVisible && (
                      <BlockPreviewPanel key="block-preview" basePath={basePath} />
                    )}
                    {!isCardMode && inlinePreviewVisible && (
                      <InlinePreviewGutter
                        key="inline"
                        width={inlinePreviewWidth}
                        basePath={basePath}
                        mediaProvider={mediaProvider}
                      />
                    )}
                    <NavigationSheet
                      key="navigation-sheet"
                      panel={navigationSheetPanel}
                      onPanelChange={handleNavigationSheetChange}
                      readOnly={readOnly}
                      basePath={basePath}
                      mediaProvider={mediaProvider}
                    />
                  </div>
                )}
                {isSummarizing && (
                  <SummarizeView
                    designer={summarizationDesigner}
                    assistant={summarizationAssistant}
                    basePath={basePath}
                    workspaceContainer={workspaceContainer}
                    readOnly={readOnly}
                    hidden={isPreview}
                  />
                )}
                {isStudying && (
                  <StudyView assistant={studyAssistant} readOnly={readOnly} hidden={isPreview} />
                )}
                {isMarkdownMode && isPreview && (
                  <UseView
                    basePath={basePath}
                    workspaceContainer={workspaceContainer}
                    onLinkClick={onLinkClick}
                    showCodeCopyButton={showCodeCopyButton}
                    onCopyCode={onCopyCode}
                    flashcardStudy={flashcardStudy}
                    paperPreview={paperPreview}
                  />
                )}
              </div>

              {isTimelineMode && timelineVideoVisible && (
                <TimelineVideoPanel
                  schedule={timelineVideoSchedule}
                  currentTime={timelineClock.currentTime}
                  isPlaying={timelineClock.isPlaying}
                  basePath={basePath}
                  onClose={() => setTimelineVideoVisible(false)}
                />
              )}

              {isTimelineMode && timelineCompositionVisible && (
                <TimelineCompositionPanel
                  doc={doc}
                  clock={timelineClock}
                  basePath={basePath}
                  workspaceContainer={workspaceContainer}
                  onClose={() => setTimelineCompositionVisible(false)}
                />
              )}

              {isMarkdownMode && showFiles && (
                <MediaBin
                  mediaProvider={mediaProvider}
                  isDark={isDark}
                  refreshKey={mediaRevision}
                  usedMediaPaths={usedMediaPaths}
                  onMediaUploaded={handleMediaUploaded}
                  onMediaRemoved={handleMediaRemoved}
                  readOnly={readOnly}
                  onCountChange={setMediaCount}
                  allowBinaryDownloads={allowBinaryDownloads}
                  onRecord={allowRecording ? handleOpenMediaBinRecorder : undefined}
                  isRecorderOpen={mediaBinRecorderOpen}
                  highlightPath={filesFocusPath}
                />
              )}

              {isMarkdownMode && <ProofingPanel />}

              {isMarkdownMode && <ReviewPanel />}

              {isMarkdownMode && sidePanelSlot}

              {/* A flex sibling of the preview, so opening it reflows the
              preview narrower. Renders nothing while closed. */}
              {isMarkdownMode && <ThemeDesignerDock />}

              {/* Drop zone overlay — image / text drop UX is markdown-specific.
              In WYSIWYG, image drops are handled directly by Tiptap's
              `handleDrop` (uploads to the MediaProvider and inserts an
              image node at the mouse position). The overlay would sit on
              top with z-index: 50 and intercept the drop, so we skip it
              when the dragged content is media-only on the WYSIWYG view —
              the user gets a one-step "drop where you want it" flow
              instead of a two-step "drop in bin, then insert" flow. */}
              {isMarkdownMode && isDragging && !tiptapTakesDrop && (
                <DropZoneOverlay
                  dragContentType={dragContentType}
                  zoneProps={zoneProps}
                  hasMediaProvider={mediaProvider !== null}
                />
              )}
            </div>

            {/* Timeline track — horizontal strip of block + media bars shown
            below the editor in Timeline view. The card editor above (driven by
            the block navigator) shows whichever block is selected here. */}
            {isTimelineMode && (
              <TimelineToolbar
                literalVideoVisible={timelineVideoVisible}
                compositionVisible={timelineCompositionVisible}
                videoAvailable={hasTimelineVideo}
                compositionAvailable={Boolean(doc?.blocks.length)}
                onToggleLiteralVideo={() => setTimelineVideoVisible((visible) => !visible)}
                onToggleComposition={() => setTimelineCompositionVisible((visible) => !visible)}
              />
            )}

            {isTimelineMode && (
              <TimelineTrack
                doc={timelineDoc}
                clock={timelineClock}
                schedule={timelineSchedule}
                basePath={basePath}
              />
            )}

            {/* A bottom toolbar sits under the editing surface (and the
            timeline, when shown) but above the status bar. */}
            {toolbarPosition === 'bottom' && header}

            {/* Status bar — word / char / line / block counts. Host can
            suppress via `showStatusBar={false}` for embedded chat-style
            composers where the stats are noise. The image viewer has its
            own dimension/zoom status row, so suppress here too. */}
            {statusBarVisible && !isImageMode && (
              <StatusBar slotRight={statusBarSlotRight} slotDocument={statusBarSlotDocument} />
            )}

            {/* Media-bin-triggered recorder. Mounted INSIDE the preview
            settings provider so narration mode picks up the live activeTheme
            (RecorderEntry falls back to plain doc-scoped resolution without
            one). The modal itself portals to document.body. */}
            {isMarkdownMode && allowRecording && mediaProvider && (
              <RecorderEntry open={mediaBinRecorderOpen} onOpenChange={setMediaBinRecorderOpen} />
            )}
          </UseModeProviders>
        </PreviewSettingsProvider>
      </CustomThemeProvider>
      <TooltipLayer />
      {imageEditTarget !== null && mediaProvider && (
        <ImageEditModal
          relativePath={imageEditTarget}
          container={workspaceContainer ?? imageEditFallbackContainer}
          mediaProvider={mediaProvider}
          onClose={closeImageEdit}
          onSaved={() => {
            bumpMediaRevision();
            closeImageEdit();
          }}
          allowVersioning={allowVersioning}
          versioningAutoSaveIdleMs={versioningAutoSaveIdleMs}
          shellTheme={colorScheme}
        />
      )}
      {mediaEditTarget !== null && (
        <MediaEditModal target={mediaEditTarget} onClose={closeMediaEdit} />
      )}
    </div>
  );
  return (
    <EditorContextMenuProvider rootRef={shellRef} readOnly={readOnly}>
      <MediaEditContextMenuItems />
      <CustomTemplateProvider
        docTemplates={docTemplates}
        onDocTemplatesChange={onDocTemplatesChange}
      >
        {shell}
      </CustomTemplateProvider>
    </EditorContextMenuProvider>
  );
}
