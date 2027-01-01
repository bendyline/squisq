/**
 * EditorContext
 *
 * Shared React context that synchronizes state across all three editor views
 * (Raw/Monaco, WYSIWYG/Tiptap, Preview/DocPlayer). When any view modifies the
 * markdown source, the context re-parses and regenerates the MarkdownDocument
 * and Doc so all views stay in sync.
 */

import { EditorInsertMenuProvider } from './InsertMenuItems';
import { DEFAULT_EDITING_TOOLS, type EditingTool } from './toolbar/editingTools';
import { StatusBarViewSlotProvider } from './statusBar/StatusBarViewSlot';
import { BackgroundMarkdownParser } from './backgroundMarkdownParser';
import {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useRef,
  useEffect,
  type ReactNode,
} from 'react';
import type { Doc, MediaProvider } from '@bendyline/squisq/schemas';
import type { FenceRendererMap } from '@bendyline/squisq/fence';
import { useVideoDurations, type CodeBlockCopyHandler } from '@bendyline/squisq-react';

export type { FenceRendererMap };
import type { MarkdownDocument } from '@bendyline/squisq/markdown';
import { parseMarkdown, stringifyMarkdown, type WikiLinkSupport } from '@bendyline/squisq/markdown';
import {
  applyVideoDurations,
  collectVideoDurationSources,
  markdownToDoc,
} from '@bendyline/squisq/doc';
import type { ContentContainer } from '@bendyline/squisq/storage';
import type { ProofingCapability, ProofingIgnoreStore } from './proofing/types';
import type {
  DictationControl,
  SpeechInputCapability,
  SpeechRecognizerAccess,
} from './speech/types';
import { DictationStateContext, useDictationController } from './speech/useDictationController';
import {
  DocumentVersionManager,
  type PrunePolicy,
  type SaveVersionOptions,
  type SaveVersionResult,
} from '@bendyline/squisq/versions';
import type { Editor as TiptapEditor } from '@tiptap/core';
import type { editor as MonacoEditorNs } from 'monaco-editor';
import { createDocument } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { markdownToTiptap } from './tiptapBridge';
import { replaceEditorSelection } from './tiptap/replaceSelection';
import { selectionMarkdown } from './selectionMarkdown';
import { getBlockSlices, sliceIndexAtOffset, type BlockSlice } from './blockRange';
import { tiptapBlockInsertion } from './blockInsertion';
import {
  applySourceEditsToText,
  blockInsertionPoint,
  joinBlockAt,
  minimalReplaceEdit,
  normalizeSourceEdits,
  type BlockInsertionContext,
  type BlockPlacement,
  type MarkdownSourceEdit,
} from './sourceEdits';
import { resolveFileKind } from './fileKind';
import { useBlockNavigator } from './useBlockNavigator';
import { embeddedMediaClips } from './mediaEdit/mediaEditTargets';
import type { FindRequest } from './find/findModel';
import type { MediaEditRenderManager } from '@bendyline/squisq-video-react/media-edit';
import {
  createSceneTextChannel,
  type SceneTextChannel,
  type SceneTextHandle,
} from './scene/text/sceneTextChannel';
import {
  readMonacoScrollRatio,
  readWysiwygScrollRatio,
  restoreMonacoScrollRatio,
  applyAsMonacoLayoutSettles,
  restoreWysiwygScrollRatio,
} from './editorScrollSync';
import { replacesWriteSurface } from './writeModes';
import { resolveReadableWikiLinks } from './wikiLinkEditing';

/** Monaco standalone code editor instance type */
type MonacoEditor = MonacoEditorNs.IStandaloneCodeEditor;

/**
 * One candidate returned by a {@link MentionProvider}. Shown in the editor's
 * `@` popover. `id` is the stable identifier (serialized into the mention
 * wire format); `label` is what the reader sees; `scheme` is the namespace
 * (e.g. `'user'`, `'issue'`) written into the markdown as `@[label](scheme:id)`;
 * `description` and `group` are optional hints for richer suggestion UIs.
 *
 * Different candidates in the same result set may carry different schemes —
 * a provider that returns both users and issues, for example, tags each
 * candidate with its own namespace and the editor emits mentions accordingly.
 */
export interface MentionCandidate {
  id: string;
  label: string;
  scheme: string;
  description?: string;
  group?: string;
}

/**
 * Looks up mention candidates matching a query. Called as the user types
 * after `@`. The provider is free to do server-side or client-side filtering;
 * the editor only cares that candidates come back in relevance order.
 */
export type MentionProvider = (query: string) => Promise<MentionCandidate[]>;

/**
 * A document that the link dialog's "Browse documents" picker can offer.
 * `path` is what lands in the markdown URL (typically relative to the
 * current document so `home.md → resume.md` round-trips through file-
 * system serializers). `label` is the human name shown in the list.
 * `description` is an optional secondary line (e.g. workspace folder,
 * last-modified date).
 */
export interface DocumentLinkCandidate {
  path: string;
  label: string;
  description?: string;
}

/**
 * Resolves sibling / workspace document candidates for the link dialog.
 * The editor itself has no notion of "neighbors" — hosts that organize
 * docs in a workspace (e.g. docblocks) implement this to power the
 * dialog's document picker. Pass `''` as the query for an initial list
 * (the dialog calls it once on open); subsequent calls narrow by user
 * input.
 */
export type DocumentLinkProvider = (query: string) => Promise<DocumentLinkCandidate[]>;

// ─── Types ───────────────────────────────────────────────

export type EditorView = 'raw' | 'wysiwyg' | 'preview';

/**
 * A view with an editing surface. While Preview is showing, the editing view
 * is the one kept mounted behind it.
 */
export type EditingView = Exclude<EditorView, 'preview'>;

/** Where the editor being switched to should open (see `setActiveView`). */
type PendingEditorScroll =
  | { view: EditingView; ratio: number }
  /** A 1-based Source line: the start of the block Write was showing. */
  | { view: 'raw'; line: number };

/** Options for {@link EditorActions.applySourceEdits}. */
export interface ApplySourceEditsOptions {
  /**
   * The source the edits were planned against. When the document no longer
   * matches it, nothing is applied and the action returns false.
   */
  baseSource?: string;
}

/**
 * Builds the markdown for {@link EditorActions.insertBlockAfterCursor} once the
 * insertion point is known, so a heading-based block can pick a depth that
 * fits there. Return null to cancel.
 */
export type BlockInsertionBuilder = (context: BlockInsertionContext) => string | null;

/** Options for {@link EditorActions.insertBlockAfterCursor}. */
export interface InsertBlockOptions {
  /** Defaults to `'afterBlock'`. Use `'sectionEnd'` for heading-based blocks. */
  placement?: BlockPlacement;
}

/** What is selected in the active editing surface. */
export interface EditorSelectionInfo {
  /** Which surface reported it. */
  view: EditorView;
  /** The selected text, empty when the selection is a bare cursor. */
  text: string;
  /** Selected Markdown, preserving formatting and block metadata when available. */
  markdown?: string;
  /** True when the selection is a bare cursor rather than a range. */
  empty: boolean;
}
/**
 * Light/dark chrome mode for the editor shell (toolbar, tabs, status bar,
 * side panes). This is the editor's *UI color scheme* — distinct from a
 * Squisq `Theme` object, which styles the rendered document.
 */
export type EditorColorScheme = 'light' | 'dark';
/**
 * Write layout mode. `'document'` shows the whole markdown document (the
 * historical behavior). `'block'` is the block-at-a-time view — one
 * heading-defined block on a card at a time, with Write scoped to just that
 * block. `'timeline'` is block mode plus a horizontal timeline track for
 * editing block durations and media slices. `'summary'` replaces the editing
 * surface with the Summarize view (and `'study'` with the Study cards view) — how slides and video summarize the
 * document — while the whole-document editor stays mounted behind it, as it
 * does behind Use, so its changes stay undoable. These are Write modes:
 * Source always shows and edits the whole file. See {@link useBlockNavigator}.
 */
export type LayoutMode = 'document' | 'block' | 'timeline' | 'summary' | 'study';
/**
 * How much of the active Squisq theme the WYSIWYG editing surface
 * mirrors. `'fonts'` is the historical default — body and heading
 * fonts only. `'fonts-colors'` also borrows the theme canvas / text
 * colors. `'none'` opts out completely.
 */
export type ThemeInheritance = 'none' | 'fonts' | 'fonts-colors';
/**
 * When inline block-template tags are shown in the WYSIWYG surface.
 * `'active'` shows tags for the cursor's block and the block under the pointer.
 */
export type BlockTagVisibility = 'none' | 'active' | 'always';
/**
 * Editor operating mode. `markdown` is the full experience (WYSIWYG +
 * Preview tabs, formatting toolbar). `code` is a Monaco-only view used
 * when the content represents a non-markdown file like `foo.ts`.
 */
export type EditorMode = 'markdown' | 'code' | 'image';

export interface EditorState {
  /** Raw markdown source string */
  markdownSource: string;
  /** Parsed markdown document (JSON DOM) */
  markdownDoc: MarkdownDocument | null;
  /** Generated Doc (block hierarchy) */
  doc: Doc | null;
  /** Currently active editor view */
  activeView: EditorView;
  /** The active view, or while previewing, the editing view kept behind it. */
  editingView: EditingView;
  /** Parse error, if any */
  parseError: string | null;
  /** Whether a parse is pending */
  isParsing: boolean;
  /** Current light/dark chrome color scheme for the editor shell. */
  colorScheme: EditorColorScheme;
  /** Operating mode — 'markdown' for the full shell, 'code' for Monaco-only. */
  editorMode: EditorMode;
  /** Whether the host-triggered Find toolbar is active. */
  findMode: boolean;
  /** Host request for a particular query and match (see `EditorShellProps.findRequest`). */
  findRequest: FindRequest | null;
  /** Monaco language ID for the Raw editor. */
  language: string;
  /**
   * Whether the inline preview gutter (per-block card previews next to the
   * WYSIWYG surface) is currently visible. Initialized from the EditorShell
   * `inlinePreview` prop; the View menu in the toolbar can toggle it at
   * runtime.
   */
  inlinePreviewVisible: boolean;
  /**
   * Whether the bottom status bar is currently visible. Initialized from
   * the EditorShell `showStatusBar` prop (default true); the View menu in
   * the toolbar can toggle it at runtime.
   */
  statusBarVisible: boolean;
  /**
   * Whether the left-side outline pane is currently visible. Initialized
   * from the EditorShell `outline` prop (default false); the View menu in
   * the toolbar can toggle it at runtime.
   */
  outlineVisible: boolean;
  /** When inline block-template tags are shown in the WYSIWYG view. */
  blockTagVisibility: BlockTagVisibility;
  /**
   * Whether inline block-template tags can currently be visible.
   * Kept for compatibility; prefer {@link blockTagVisibility}.
   */
  blockTagsVisible: boolean;
  /**
   * How much of the active Squisq theme the WYSIWYG editing surface should
   * inherit. `'none'` shows the default editor styling, `'fonts'` (the
   * default) matches body and heading fonts only, and `'fonts-colors'`
   * also borrows the theme's canvas / text colors so authors get a
   * closer preview while editing.
   */
  themeInheritance: ThemeInheritance;
  /**
   * Relative path of an image the user requested to edit, or `null` when
   * no editor is open. Surfaced by `<ImageNodeView>`'s hover affordance
   * and consumed by `<EditorShell>` to render the modal `<ImageEditor>`.
   */
  imageEditTarget: string | null;
  /**
   * The media clip the edit panel is open on (by its authoring line), or
   * `null` when the panel is closed. Consumed by `<EditorShell>`.
   */
  mediaEditTarget: MediaEditTarget | null;
  /**
   * Monotonic counter bumped whenever a managed media asset is rewritten
   * (e.g. after the image-editor modal saves back). Image render paths
   * that cache resolved blob URLs should include this in their effect
   * deps so the new bytes get picked up.
   */
  mediaRevision: number;
  /**
   * The document cannot be edited. Controls that write to it check this; the
   * actions here do not, because a host still loads and replaces the text.
   */
  readOnly: boolean;
  /**
   * Whether the in-editor media recorder should be available. Defaults
   * to true when a `mediaProvider` is wired; hosts that explicitly
   * don't want the affordance (e.g. read-only embeds, surfaces where
   * camera/screen prompts would be jarring) can pass `false` on the
   * shell.
   */
  allowRecording: boolean;
  /**
   * Whether the Narrate (teleprompter) display mode is offered under the
   * Use tab. Orthogonal to `allowRecording`: the teleprompter is useful
   * without any capture (reading for external recording software), and a
   * host may allow the recorder modal but not want a prompter surface.
   */
  allowNarrate: boolean;
  /**
   * Whether Narrate's control rail offers Pop out (picture-in-picture or a
   * popup window). Hosts whose WebView can float nothing beyond the app
   * itself, such as native mobile apps, turn it off.
   */
  allowNarratePopOut: boolean;
  /**
   * Whether the editor offers what works on the document as blocks or slides.
   * See {@link EditorProviderProps.allowBlockTools}.
   */
  allowBlockTools: boolean;
  /** Whether the View menu lets the person show and hide the status bar. */
  allowStatusBarToggle: boolean;
  /** Whether the toolbar has Document settings and Header and footer. */
  allowDocumentSettings: boolean;
  /** The formatting buttons and Insert entries that are offered. */
  editingTools: readonly EditingTool[];
  /**
   * Whether the Write view transparently unwraps hard-wrapped paragraph
   * prose for editing and re-applies the document's detected wrap
   * convention when serializing (see `detectMarkdownWrapState`). Without
   * it, a hard-wrapped document renders as one choppy paragraph per
   * physical line in Write view — and the first edit persists that
   * chopped structure. Defaults to true; document layout mode only.
   */
  preserveSourceWrapping: boolean;
  /**
   * Write layout mode. `'document'` (default) edits the whole document; see
   * {@link LayoutMode} for the others. Initialized from the provider's
   * `layoutMode` or `viewPreferences`; the View menu changes it at runtime.
   * Source ignores it — see {@link blockScoped}.
   */
  layoutMode: LayoutMode;
  /**
   * True while the editing surface shows one block at a time: a `'block'` or
   * `'timeline'` layout with Write as the editing view. Source always shows
   * the whole file, so this is false whenever Source is the editing view.
   */
  blockScoped: boolean;
  /**
   * The markdown the active text editor should bind to: just the active
   * block's slice while {@link blockScoped}, otherwise the full source.
   * Editors read this instead of `markdownSource` so the same surfaces work
   * in every layout.
   */
  editorSource: string;
  /** Number of navigable blocks (cards) in the current document. */
  blockCount: number;
  /** Index of the block currently shown on the card (block mode). */
  activeBlockKey: number;
  /** 1-based source line where the active block begins, or null. */
  activeBlockStartLine: number | null;
  /** The active block's heading text (annotation dropped), or null for a heading-less block. */
  activeBlockTitle: string | null;
  /**
   * Bumped on every selection change in either surface.
   *
   * Exists so a host can gate on "is there a selection" without subscribing to
   * Tiptap or Monaco internals. It is part of the context value, so every bump
   * re-renders the context's consumers.
   */
  selectionVersion: number;
}

export interface EditorActions {
  /** Set markdown source and trigger re-parse */
  setMarkdownSource: (source: string) => void;
  /** The source as it is now, for work that outlives a render. Never changes identity. */
  getMarkdownSource: () => string;
  /**
   * Write through the active editor channel. While `blockScoped` it splices
   * the edited block back into the full document; otherwise it is
   * `setMarkdownSource`. Editors call this instead of `setMarkdownSource`.
   */
  setEditorSource: (source: string) => void;
  /** Switch the Write layout mode. */
  setLayoutMode: (mode: LayoutMode) => void;
  /** Show a block by index in block mode (clamped to range). */
  goToBlock: (key: number) => void;
  /**
   * Show the block that owns a given 1-based source line (used by the
   * outline). Called while Write is not block-scoped (Source is open), it
   * records the block, and Write opens on it when it is block-scoped again.
   */
  goToBlockByLine: (line: number) => void;
  /** Move the card to the previous block. */
  prevBlock: () => void;
  /** Move the card to the next block. */
  nextBlock: () => void;
  /** Insert a new heading block after the active one and move to it. */
  addBlock: () => void;
  /** Set markdown from a MarkdownDocument (e.g. from WYSIWYG) */
  setMarkdownDoc: (doc: MarkdownDocument) => void;
  /**
   * Switch the active view. `line` opens Source at that 1-based line instead of
   * where the view being left was.
   */
  setActiveView: (view: EditorView, options?: { line?: number }) => void;
  /** Enter or leave the host-triggered Find toolbar mode. */
  setFindMode: (active: boolean) => void;
  /** Register / unregister the Tiptap editor instance (called by WysiwygEditor) */
  setTiptapEditor: (editor: TiptapEditor | null) => void;
  /** Register / unregister the Monaco editor instance (called by RawEditor) */
  setMonacoEditor: (editor: MonacoEditor | null) => void;
  /** Set the light/dark chrome color scheme for the editor shell. */
  setColorScheme: (colorScheme: EditorColorScheme) => void;
  /** Show or hide the inline preview gutter at runtime (driven by the View menu). */
  setInlinePreviewVisible: (visible: boolean) => void;
  /** Show or hide the bottom status bar at runtime (driven by the View menu). */
  setStatusBarVisible: (visible: boolean) => void;
  /** Show or hide the left-side outline pane at runtime (driven by the View menu). */
  setOutlineVisible: (visible: boolean) => void;
  /** Show or hide inline block-template tags at runtime (driven by the View menu). */
  setBlockTagsVisible: (visible: boolean) => void;
  /** Choose when inline block-template tags are shown. */
  setBlockTagVisibility: (visibility: BlockTagVisibility) => void;
  /** Change how much of the active Squisq theme the WYSIWYG surface mirrors. */
  setThemeInheritance: (mode: ThemeInheritance) => void;
  /**
   * The current selection in the active surface, or null when the surface has
   * no selection to report (Preview, or an editor that has not mounted).
   */
  getSelection: () => EditorSelectionInfo | null;
  /**
   * Replace the current selection with markdown, as ONE undoable edit.
   *
   * Returns false when the active surface cannot be edited, so a caller can
   * offer to switch views rather than silently dropping the text. With an
   * empty selection this inserts at the cursor.
   */
  replaceSelection: (markdown: string) => boolean;
  /**
   * The block containing the cursor.
   *
   * Exact in Source view. Null in Write view, where there is no public mapping
   * from a ProseMirror position back to a markdown source offset — returning a
   * plausible-but-wrong block would be worse than returning nothing, since a
   * caller would edit the wrong paragraph.
   */
  getBlockAtCursor: () => BlockSlice | null;
  /** Insert text at the current cursor position in the active editor */
  insertAtCursor: (text: string) => void;
  /**
   * Replace all editor content with the given text. One undo step where
   * `applySourceEdits` can apply it; elsewhere it replaces the source directly.
   */
  replaceAll: (text: string) => void;
  /**
   * Apply `{ start, end, text }` edits to the full markdown source as ONE
   * undoable step. Offsets refer to `markdownSource` (frontmatter included).
   *
   * Source view edits Monaco's model in place, so the cursor, scroll and undo
   * history survive. Write view loads the result as a minimal change. In
   * Preview the editor mounted behind it takes the edit. Returns false,
   * applying nothing, while `blockScoped`, with no editor mounted, when the
   * edits overlap or fall outside the source, or when the source no longer
   * matches `options.baseSource`.
   */
  applySourceEdits: (
    edits: readonly MarkdownSourceEdit[],
    options?: ApplySourceEditsOptions,
  ) => boolean;
  /**
   * Insert a markdown block near the cursor as ONE undoable step, leaving the
   * selection where it is.
   *
   * `'afterBlock'` (default) puts it after the top-level block holding the
   * cursor; `'sectionEnd'` puts it just before the next heading. Neither ever
   * lands among a drawing's or layout's child headings. Pass a builder to
   * choose the markdown once the surrounding heading depths are known.
   * Returns false when the surface cannot be edited or the builder cancels.
   */
  insertBlockAfterCursor: (
    block: string | BlockInsertionBuilder,
    options?: InsertBlockOptions,
  ) => boolean;
  /**
   * Request the modal image editor open on the given relative media path.
   * The path must resolve through the active `mediaProvider`. No-op when
   * no provider is wired — callers should hide the affordance in that
   * case.
   */
  openImageEdit: (relativePath: string) => void;
  /** Close the image editor modal without saving. */
  closeImageEdit: () => void;
  /** Open the media-edit panel on a clip. */
  openMediaEdit: (target: MediaEditTarget) => void;
  /** Close the media-edit panel. */
  closeMediaEdit: () => void;
  /**
   * Bump `mediaRevision`. Called after the image editor writes back to
   * the original media path so dependent `<img>` nodes re-resolve their
   * blob URL.
   */
  bumpMediaRevision: () => void;
}

/**
 * Host-owned persistence for a rendered cover image. Return `false` when the
 * user cancels so the export modal stays open without reporting an error.
 */
export type CoverImageSaveOutput = (
  blob: Blob,
  filename: string,
) => boolean | void | Promise<boolean | void>;

/**
 * Host-owned persistence for a rendered dashboard image — the same contract
 * as {@link CoverImageSaveOutput} (`false` keeps the export dialog open).
 */
export type DashboardImageSaveOutput = CoverImageSaveOutput;

/**
 * Host-owned persistence for an edited copy of a clip ("Save edited copy" in
 * the media-edit dialog) — the same contract as {@link CoverImageSaveOutput}
 * (`false` means the user cancelled). Without one the copy is downloaded.
 */
export type MediaEditSaveOutput = CoverImageSaveOutput;

/** Identifies the clip the media-edit panel is open on. */
export interface MediaEditTarget {
  /** 1-based source line of the clip's annotation or standalone media tag, when known. */
  sourceLine?: number;
  src: string;
  kind: 'audio' | 'video';
}

export interface EditorContextValue extends EditorState, EditorActions {
  /** The live Tiptap editor instance (null when WYSIWYG is not mounted) */
  tiptapEditor: TiptapEditor | null;
  /** The live Monaco editor instance (null when Raw is not mounted) */
  monacoEditor: MonacoEditor | null;
  /**
   * The focused canvas textbox editor, if any — a small Tiptap instance for
   * a diagram/drawing/layout textbox being edited inline. Published via
   * `sceneTextChannel` (the canvas renders in a detached React root). The
   * top formatting toolbar retargets to this when set. `level` gates which
   * buttons apply (`inline` = marks only; `rich` = headings/lists too).
   */
  activeSceneText: SceneTextHandle | null;
  /** Instance-owned bridge used by detached scene widget roots. */
  sceneTextChannel: SceneTextChannel;
  /**
   * Workspace-scoped `ContentContainer` for this document — the folder
   * holding the doc, its `_files/` sidecar, sibling documents, and any
   * version snapshots. Drives audio mapping, version history, and
   * sibling-doc reads for the recursive HTML export.
   */
  workspaceContainer: ContentContainer | null;
  /**
   * Frontmatter keys the host edits with its own controls. Squisq's
   * Properties list leaves them out, so a key is never offered in two
   * places; the document still holds them, and nothing else changes.
   */
  hostFrontmatterKeys: ReadonlySet<string>;
  /**
   * Version manager — non-null only when the host opted into versioning
   * (`allowVersioning` + a `workspaceContainer`). Components can call
   * `saveVersion` directly, or render the version-history panel which
   * reads it from here.
   */
  versioning: DocumentVersionManager | null;
  /**
   * Whether versions are also saved automatically after an idle pause
   * (`versioningAutoSaveIdleMs` above zero), so the version-history panel
   * only promises automatic saves when the host has them on.
   */
  versioningAutoSaves: boolean;
  /**
   * Stamp a new snapshot of the current document. No-op (returns
   * `unchanged`) when content matches the latest version. Always safe
   * to call — when versioning is disabled, returns `no-document`
   * without writing.
   */
  saveVersion: (options?: SaveVersionOptions) => Promise<SaveVersionResult>;
  /** MediaProvider for resolving image URLs in the WYSIWYG editor */
  mediaProvider: MediaProvider | null;
  /**
   * Processed-audio renders for media-edit recipes (`fx`), or null when the
   * host disabled media edits or no media provider is wired.
   */
  mediaEditRenders: MediaEditRenderManager | null;
  /**
   * How pasted/inserted images should be displayed in the WYSIWYG view.
   * `'inline'` (default) lets them flow at natural size up to the editor
   * width; `'thumbnail'` constrains them to a 100×100 box so chat
   * composers and other dense surfaces don't get dominated by a single
   * pasted screenshot. The stored image bytes are unchanged — this is a
   * pure render-time decision.
   */
  imageDisplayMode: ImageDisplayMode;
  /**
   * Optional provider for `@`-mention suggestions. When set, both the
   * WYSIWYG (Tiptap) and Raw (Monaco) editors show a mention popover as
   * the user types `@<query>`. When unset, `@` is just a literal character.
   */
  mentionProvider: MentionProvider | null;
  /**
   * Grammar/spellcheck capability injected by the host — a provider (or
   * factory) from `@bendyline/squisq-editor-react/proofing`. `null`
   * means the feature is off everywhere (the `ffmpegWasm` semantics:
   * absent capability, absent feature).
   */
  proofing: ProofingCapability | null;
  /**
   * Host default for whether proofing checks documents when the
   * capability is present. Per-doc frontmatter and the session toggle
   * override it.
   */
  proofingDefaultEnabled: boolean;
  /** Whether spelling findings are surfaced (host preference). */
  proofingSpellingEnabled: boolean;
  /** Whether grammar/style findings are surfaced (host preference). */
  proofingGrammarEnabled: boolean;
  /**
   * Host-owned, per-document storage for dismissed findings. Ignores
   * are never written into the document; without a store they last only
   * for the session.
   */
  proofingIgnoreStore: ProofingIgnoreStore | null;
  /**
   * Imperative dictation control for the host-injected `speechInput`
   * capability — e.g. to drive dictation from a native menu command in a
   * component rendered inside the shell's slots. `null` when no capability
   * was injected. See docs/speech-input.md.
   */
  dictation: DictationControl | null;
  /**
   * The same capability's resolved recognizer, for transcribing recorded
   * audio (e.g. updating a document narration's timings). `null` when no
   * capability was injected.
   */
  speechRecognizer: SpeechRecognizerAccess | null;
  /** The document's article id — part of the proofing document ref. */
  articleId: string;
  /**
   * Optional provider for sibling-document suggestions in the link
   * dialog. When set, the dialog shows a "Browse documents" picker that
   * lets authors search neighbor docs by name and insert a relative-
   * path link. When unset, the dialog falls back to URL-only.
   */
  documentLinkProvider: DocumentLinkProvider | null;
  wikiLinks: WikiLinkSupport | null;
  /**
   * Extra link schemes the host intercepts itself (e.g. an app-internal
   * navigation protocol). The link dialog validates against core's
   * `sanitizeUrl` with these allowed, so authors aren't told a scheme the
   * host DOES resolve is unsupported. Executable schemes stay refused.
   */
  linkSchemes: readonly string[] | undefined;
  /**
   * Host fence-renderer registry (`@bendyline/squisq/fence`). Claimed
   * fence languages render as interactive host widgets in the WYSIWYG
   * editor (via `HostFenceExtension`) instead of Monaco code insets, and
   * flow into the preview panel's read path. Null disables.
   */
  fenceRenderers: FenceRendererMap | null;
  /**
   * Host clipboard adapter for code copy affordances. When omitted, the
   * copy button on a Write-view code snippet falls back to
   * `navigator.clipboard.writeText`. Supply this for Electron, native
   * shells, or hosts with their own clipboard permission handling.
   */
  onCopyCode: CodeBlockCopyHandler | undefined;
  /**
   * File name the host opened this document as (e.g. `Longview Plan.md`), if
   * any. Used as a display-title fallback — for example, the header of a
   * heading-less leading "preamble" block in the slideshow preview when the
   * document has no frontmatter `title:`.
   */
  fileName: string | undefined;
  /** Optional host save flow for cover-slide image exports. */
  saveCoverImageOutput: CoverImageSaveOutput | undefined;
  /** Optional host save flow for dashboard image exports. */
  saveDashboardImageOutput: DashboardImageSaveOutput | undefined;
  /** Optional host save flow for an edited copy of a clip. */
  saveMediaEditOutput: MediaEditSaveOutput | undefined;
}

export type ImageDisplayMode = 'inline' | 'thumbnail';

// ─── Context ─────────────────────────────────────────────

const EditorContext = createContext<EditorContextValue | null>(null);

/**
 * Hook to access the editor context. Must be used within an EditorProvider.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useEditorContext(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) {
    throw new Error('useEditorContext must be used within an <EditorProvider>');
  }
  return ctx;
}

/**
 * The editor context when inside an EditorProvider, else null — for
 * components (Tiptap node views) that also render in bare editors.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useEditorContextOptional(): EditorContextValue | null {
  return useContext(EditorContext);
}

/** Delay before the post-open media-render cleanup, so it never competes with loading. */
const MEDIA_EDIT_GC_DELAY_MS = 5000;

// ─── Provider ────────────────────────────────────────────

export interface EditorProviderProps {
  /** Initial markdown content */
  initialMarkdown?: string;
  /** Initial active view */
  initialView?: EditorView;
  /** Article ID used when generating the Doc */
  articleId?: string;
  /** Light/dark chrome color scheme for the editor shell. */
  colorScheme?: EditorColorScheme;
  /**
   * Workspace-scoped `ContentContainer` for this document — the folder
   * holding the doc, its `_files/` sidecar, sibling documents, and any
   * version snapshots. Required for `allowVersioning` to take effect.
   */
  workspaceContainer?: ContentContainer | null;
  /** Frontmatter keys the host edits itself; see `EditorContextValue.hostFrontmatterKeys`. */
  hostFrontmatterKeys?: readonly string[];
  /**
   * Enable version history. Snapshots are stored at
   * `.versions/<basename>.<timestamp>.md` inside `workspaceContainer`.
   * Auto-save fires after `versioningAutoSaveIdleMs` of idle; hosts can
   * also call `saveVersion()` from the context. Without a
   * `workspaceContainer`, this prop is ignored (and a `console.warn` is
   * emitted).
   */
  allowVersioning?: boolean;
  /** Override the basename used in version filenames. Defaults to the
   * basename of the container's primary document path. */
  versionBasename?: string;
  /**
   * Prune policy applied after each saved version. Defaults to
   * keeping the last 50 snapshots so the count doesn't grow unbounded.
   */
  versioningPrunePolicy?: PrunePolicy;
  /**
   * Idle delay (ms) before auto-saving a version. `0` disables auto-save
   * entirely (versions are saved only via host-driven `saveVersion`
   * calls). Default: 5000.
   */
  versioningAutoSaveIdleMs?: number;
  /**
   * Notified after each `saveVersion` attempt — both successful saves
   * (`reason: 'saved'`) and skips (`'unchanged'`, `'no-document'`,
   * `'empty'`). Useful for hosts that want a "Last saved" indicator.
   */
  onSaveVersion?: (result: SaveVersionResult) => void;
  /** MediaProvider for resolving image URLs */
  mediaProvider?: MediaProvider | null;
  /**
   * Base for relative media paths when there is no `mediaProvider` (the
   * player's `basePath`). Used to measure the videos that hold a block open
   * for their length. Default `/`.
   */
  mediaBasePath?: string;
  /** Processed-audio render manager for media-edit recipes; null disables. */
  mediaEditRenders?: MediaEditRenderManager | null;
  /** Display mode for images in the WYSIWYG view. Defaults to `'inline'`. */
  imageDisplayMode?: ImageDisplayMode;
  /**
   * Async provider for `@`-mention suggestions. Omit to disable mentions
   * entirely — typing `@` becomes just a literal character again.
   */
  mentionProvider?: MentionProvider | null;
  /**
   * Grammar/spellcheck capability. Omit for no proofing; see
   * `EditorShellProps.proofing`.
   */
  proofing?: ProofingCapability | null;
  /** Host default enable state for proofing (default true). */
  proofingDefaultEnabled?: boolean;
  /** Whether spelling findings are surfaced (default true). */
  proofingSpellingEnabled?: boolean;
  /** Whether grammar/style findings are surfaced (default true). */
  proofingGrammarEnabled?: boolean;
  /** Host-owned per-document storage for dismissed proofing findings. */
  proofingIgnoreStore?: ProofingIgnoreStore | null;
  /**
   * Speech-input (dictation) capability. Omit for no dictation; see
   * `EditorShellProps.speechInput`.
   */
  speechInput?: SpeechInputCapability | null;
  /**
   * Async provider for sibling-document suggestions in the link dialog.
   * Omit to fall back to URL-only link insertion.
   */
  documentLinkProvider?: DocumentLinkProvider | null;
  wikiLinks?: WikiLinkSupport | null;
  /**
   * Host fence-renderer registry (`@bendyline/squisq/fence`). Omit to
   * leave every explicit-language fence to the built-in families.
   */
  fenceRenderers?: FenceRendererMap | null;
  /**
   * Host clipboard adapter shared by every code copy affordance. Omit to
   * use `navigator.clipboard`.
   */
  onCopyCode?: CodeBlockCopyHandler;
  /**
   * Extra link schemes this host resolves itself. Threaded into the link
   * dialog's `sanitizeUrl` check so a host-custom protocol is accepted;
   * executable schemes are refused regardless.
   */
  linkSchemes?: readonly string[];
  /**
   * The document cannot be edited: controls that write to it are left out or
   * disabled. `setMarkdownSource` and `replaceAll` still work for the host.
   */
  readOnly?: boolean;
  /**
   * Whether the in-editor media recorder is available.
   * Defaults to true. Set to false to suppress the recorder affordance
   * even when a `mediaProvider` is wired (e.g. read-only embeds,
   * surfaces where camera/screen prompts would be jarring).
   */
  allowRecording?: boolean;
  /**
   * Whether the Narrate (teleprompter) display mode is offered under the
   * Use tab. Defaults to true. When false the mode button is hidden and a
   * frontmatter-forced `display-mode: narrate` clamps back to video.
   */
  allowNarrate?: boolean;
  /**
   * Whether Narrate offers Pop out (picture-in-picture or a popup window).
   * Defaults to true. When false the button is hidden.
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
  /**
   * Whether the View menu lets the person show and hide the status bar.
   * Defaults to true. When false it stays as `showStatusBar` sets it.
   */
  allowStatusBarToggle?: boolean;
  /**
   * Whether the toolbar has Document settings and Header and footer.
   * Defaults to true. Turn it off in a host that sets the page, the theme and
   * what stands above and below the text itself.
   */
  allowDocumentSettings?: boolean;
  /**
   * The formatting buttons and Insert entries to offer, for a host whose
   * documents need only some. Defaults to `DEFAULT_EDITING_TOOLS`: all of
   * them but `footnote` and `pageBreak`, which a host asks for by name. What
   * a document already has stays as it is, and so do keyboard shortcuts.
   * Keep the array stable between renders.
   */
  editingTools?: readonly EditingTool[];
  /**
   * Whether the Write view transparently unwraps hard-wrapped prose and
   * re-applies the detected wrap convention on save. Defaults to true;
   * pass false for literal behavior (Tiptap sees the wrapped source).
   */
  preserveSourceWrapping?: boolean;
  /**
   * File name (e.g. `foo.ts`) or bare extension — used to pick a Monaco
   * language and decide between markdown vs. code mode.
   */
  fileName?: string;
  /** Optional host save flow for cover-slide image exports. */
  saveCoverImageOutput?: CoverImageSaveOutput;
  /** Optional host save flow for dashboard image exports. */
  saveDashboardImageOutput?: DashboardImageSaveOutput;
  /** Optional host save flow for an edited copy of a clip; default is a download. */
  saveMediaEditOutput?: MediaEditSaveOutput;
  /** Explicit Monaco language ID — wins over the fileName-derived one. */
  language?: string;
  /**
   * Controlled Find-mode state. No trigger button is rendered by default;
   * hosts can set this prop or call `setFindMode` from editor context.
   */
  findMode?: boolean;
  /** Notified when Find mode requests a state change (for example, its X button). */
  onFindModeChange?: (active: boolean) => void;
  /** Query, options, and match to show when Find mode opens or the request changes. */
  findRequest?: FindRequest | null;
  /**
   * Initial visibility of the inline preview gutter. Defaults to false.
   * The toolbar's View menu can toggle it at runtime.
   */
  inlinePreview?: boolean;
  /**
   * Initial visibility of the bottom status bar. Defaults to true.
   * The toolbar's View menu can toggle it at runtime.
   */
  showStatusBar?: boolean;
  /**
   * Initial visibility of the left-side outline pane. Defaults to false.
   * The toolbar's View menu can toggle it at runtime.
   */
  outline?: boolean;
  /**
   * Legacy initial visibility of inline block-template tags on headings.
   * `true` maps to always visible and `false` maps to hidden. When omitted,
   * {@link blockTagVisibility} defaults to `'active'`.
   */
  blockTags?: boolean;
  /**
   * Initial block-tag visibility mode. When set, this takes precedence over
   * the legacy boolean {@link blockTags} prop. Defaults to `'active'`.
   */
  blockTagVisibility?: BlockTagVisibility;
  /**
   * Initial value for how much of the active Squisq theme the WYSIWYG
   * editing surface should mirror. Defaults to `'fonts'` — the
   * historical behavior of inheriting body / heading fonts only.
   * Document settings can change it at runtime.
   */
  themeInheritance?: ThemeInheritance;
  /**
   * Initial layout mode. Defaults to `'document'` (whole-document editing).
   * `'block'` boots into the block-at-a-time card view. The toolbar's View
   * menu can toggle it at runtime.
   */
  layoutMode?: LayoutMode;
  /**
   * Bundled view preferences — a serializable JSON blob covering all
   * runtime-toggleable view options. When provided, individual values
   * here override the matching individual props (`inlinePreview`,
   * `showStatusBar`, `outline`, `blockTagVisibility`, `blockTags`,
   * `themeInheritance`, `layoutMode`). Hosts wiring this up typically load the
   * blob from their own preferences storage and pair it with
   * {@link onViewPreferencesChange}.
   */
  viewPreferences?: ViewPreferences;
  /**
   * Notified after each user-driven toggle in the View menu (or any
   * programmatic call to the corresponding context setters). The
   * argument is a full snapshot — hosts can persist it as-is.
   * Not called when {@link viewPreferences} is changed externally.
   */
  onViewPreferencesChange?: (prefs: ViewPreferences) => void;
  children: ReactNode;
}

/**
 * Serializable bundle of all runtime-toggleable view preferences for
 * the editor shell. Hosts can persist this verbatim (e.g. to
 * localStorage) and pass it back via {@link EditorProviderProps.viewPreferences}
 * to restore the user's last view configuration.
 */
export interface ViewPreferences {
  /** Whether the left-side outline pane is visible. */
  outline?: boolean;
  /** Whether the inline preview gutter (per-block cards) is visible. */
  inlinePreview?: boolean;
  /** Whether the bottom status bar is visible. */
  showStatusBar?: boolean;
  /** Whether inline block-template tags on headings are visible. */
  blockTags?: boolean;
  /** When inline block-template tags are shown. Takes precedence over `blockTags`. */
  blockTagVisibility?: BlockTagVisibility;
  /** How much of the active Squisq theme the WYSIWYG surface mirrors. */
  themeInheritance?: ThemeInheritance;
  /** Write layout mode. */
  layoutMode?: LayoutMode;
}

const DEFAULT_PRUNE_POLICY: PrunePolicy = { type: 'keep-last-n', n: 50 };
const DEFAULT_AUTOSAVE_IDLE_MS = 5_000;

function normalizeBlockTagVisibility(
  value: BlockTagVisibility | boolean | undefined,
): BlockTagVisibility {
  if (value === false || value === 'none') return 'none';
  if (value === undefined || value === 'active') return 'active';
  return 'always';
}

/**
 * Provides shared editor state to all child components.
 * Automatically parses markdown and generates a Doc whenever the source changes.
 */
export function EditorProvider({
  initialMarkdown = '',
  initialView = 'raw',
  articleId = 'untitled',
  colorScheme: initialColorScheme = 'light',
  workspaceContainer = null,
  hostFrontmatterKeys,
  allowVersioning = false,
  versionBasename,
  versioningPrunePolicy = DEFAULT_PRUNE_POLICY,
  versioningAutoSaveIdleMs = DEFAULT_AUTOSAVE_IDLE_MS,
  onSaveVersion,
  mediaProvider = null,
  mediaBasePath = '/',
  mediaEditRenders = null,
  imageDisplayMode = 'inline',
  mentionProvider = null,
  proofing = null,
  proofingDefaultEnabled = true,
  proofingSpellingEnabled = true,
  proofingGrammarEnabled = true,
  proofingIgnoreStore = null,
  speechInput = null,
  documentLinkProvider = null,
  wikiLinks = null,
  fenceRenderers = null,
  onCopyCode,
  linkSchemes,
  readOnly = false,
  allowRecording = true,
  allowNarrate = true,
  allowNarratePopOut = true,
  allowBlockTools = true,
  allowStatusBarToggle = true,
  allowDocumentSettings = true,
  editingTools = DEFAULT_EDITING_TOOLS,
  preserveSourceWrapping = true,
  fileName,
  saveCoverImageOutput,
  saveDashboardImageOutput,
  saveMediaEditOutput,
  language,
  findMode: controlledFindMode,
  onFindModeChange,
  findRequest = null,
  inlinePreview = false,
  showStatusBar = true,
  outline = false,
  blockTags,
  blockTagVisibility: initialBlockTagVisibility,
  themeInheritance = 'fonts',
  layoutMode = 'document',
  viewPreferences,
  onViewPreferencesChange,
  children,
}: EditorProviderProps) {
  // A stable set while the keys stay the same, whatever array the host passes.
  const hostKeysSignature = (hostFrontmatterKeys ?? []).join('\u0000');
  const hostKeySet = useMemo(
    () => new Set(hostKeysSignature ? hostKeysSignature.split('\u0000') : []),
    [hostKeysSignature],
  );
  // Resolve effective initial values: bundled `viewPreferences` wins over
  // individual props when both are passed. Individual props remain valid
  // for hosts that haven't migrated to the bundled API.
  const effectiveInlinePreview = viewPreferences?.inlinePreview ?? inlinePreview;
  const effectiveShowStatusBar = viewPreferences?.showStatusBar ?? showStatusBar;
  const effectiveOutline = viewPreferences?.outline ?? outline;
  const effectiveBlockTagVisibility = normalizeBlockTagVisibility(
    viewPreferences?.blockTagVisibility ??
      viewPreferences?.blockTags ??
      initialBlockTagVisibility ??
      blockTags,
  );
  const effectiveThemeInheritance = viewPreferences?.themeInheritance ?? themeInheritance;
  const effectiveLayoutMode = viewPreferences?.layoutMode ?? layoutMode;
  const { mode: fileMode, language: resolvedLanguage } = useMemo(
    () => resolveFileKind(fileName, language),
    [fileName, language],
  );
  // A 'data' file (csv/tsv/parquet) that reaches the editor UNHANDLED opens
  // as a plaintext Monaco view — the sidecar-document synthesis for data
  // files happens at the host boundary (see resolveFileKind), never here.
  const editorMode: EditorMode = fileMode === 'data' ? 'code' : fileMode;
  const [markdownSource, setMarkdownSourceRaw] = useState(initialMarkdown);
  // Latest committed source, for actions that must not act on a stale closure.
  const markdownSourceRef = useRef(markdownSource);
  markdownSourceRef.current = markdownSource;
  const getMarkdownSource = useCallback(() => markdownSourceRef.current, []);
  const [markdownDoc, setMarkdownDocState] = useState<MarkdownDocument | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  // In code mode, WYSIWYG and Preview aren't rendered — force the starting
  // view to 'raw' so we don't boot into an unmounted surface. Image mode
  // has no text-editing surface at all; keep the same fallback so that any
  // host that switches into image mode doesn't end up in a stale view id.
  // Derived, so a file renamed to another kind while it is open follows.
  const rawOnly = editorMode !== 'markdown';
  const [chosenView, setActiveViewRaw] = useState<EditorView>(rawOnly ? 'raw' : initialView);
  const activeView = rawOnly ? 'raw' : chosenView;
  const [chosenEditingView, setEditingView] = useState<EditingView>(
    activeView === 'raw' ? 'raw' : 'wysiwyg',
  );
  const editingView = rawOnly ? 'raw' : chosenEditingView;
  const [uncontrolledFindMode, setUncontrolledFindMode] = useState(false);
  const findMode = editorMode !== 'image' && (controlledFindMode ?? uncontrolledFindMode);
  const setFindMode = useCallback(
    (active: boolean) => {
      if (editorMode === 'image') return;
      if (controlledFindMode === undefined) setUncontrolledFindMode(active);
      onFindModeChange?.(active);
    },
    [controlledFindMode, editorMode, onFindModeChange],
  );
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const tiptapEditorRef = useRef<TiptapEditor | null>(null);
  const monacoEditorRef = useRef<MonacoEditor | null>(null);
  const pendingEditorScrollRef = useRef<PendingEditorScroll | null>(null);
  // What a Write ⇄ Source switch carries in a block layout. Filled in below,
  // once the block navigator exists; read only when the view switches.
  const blockHandoffRef = useRef({
    blockLayout: false,
    activeBlockStartLine: null as number | null,
    goToBlockByLine: (() => undefined) as (line: number) => void,
  });
  const setActiveView = useCallback(
    (view: EditorView, options?: { line?: number }) => {
      // In code mode only the raw view is valid. In image mode no text view
      // is valid at all — ignore any switch attempt.
      if (editorMode === 'code' && view !== 'raw') return;
      if (editorMode === 'image') return;

      const currentView = activeViewRef.current;
      if (view === currentView) return;

      // Write and Source are separate editor instances and are unmounted as
      // their tabs are hidden. Capture a document position before the current
      // instance disappears, then restore it after the destination has
      // mounted and completed layout. In Document layout both show the whole
      // file, so a proportional scroll position carries over. Block layouts
      // scope Write to one block while Source shows the whole file, so the
      // block carries over instead: Source opens at the block Write showed,
      // and Write opens on the block holding the Source caret.
      const handoff = blockHandoffRef.current;
      let pending: PendingEditorScroll | null = null;
      const monaco = monacoEditorRef.current;
      const tiptap = tiptapEditorRef.current;
      if (currentView === 'raw' && view === 'wysiwyg' && monaco) {
        if (handoff.blockLayout) {
          const line = monaco.getPosition()?.lineNumber;
          if (line !== undefined) handoff.goToBlockByLine(line);
        } else {
          pending = { view: 'wysiwyg', ratio: readMonacoScrollRatio(monaco) };
        }
      } else if (currentView === 'wysiwyg' && view === 'raw') {
        if (handoff.blockLayout) {
          if (handoff.activeBlockStartLine !== null) {
            pending = { view: 'raw', line: handoff.activeBlockStartLine };
          }
        } else if (tiptap) {
          const ratio = readWysiwygScrollRatio(tiptap);
          if (ratio !== null) pending = { view: 'raw', ratio };
        }
      }
      if (view === 'raw' && options?.line !== undefined) {
        pending = { view: 'raw', line: options.line };
      }
      pendingEditorScrollRef.current = pending;
      if (view !== 'preview') setEditingView(view);
      setActiveViewRaw(view);
    },
    [editorMode],
  );
  const [parseError, setParseError] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [colorScheme, setColorScheme] = useState<EditorColorScheme>(initialColorScheme);
  const [inlinePreviewChosen, setInlinePreviewVisibleRaw] =
    useState<boolean>(effectiveInlinePreview);
  // Without block tools the document is one text, whatever a stored preference
  // says. The preference is kept, for a host that shares it with another editor.
  const inlinePreviewVisible = allowBlockTools && inlinePreviewChosen;
  // Sync visibility when the host changes the prop (e.g., toggle from outside).
  useEffect(() => {
    if (viewPreferences?.inlinePreview === undefined) setInlinePreviewVisibleRaw(inlinePreview);
  }, [inlinePreview, viewPreferences?.inlinePreview]);
  const [statusBarVisible, setStatusBarVisibleRaw] = useState<boolean>(effectiveShowStatusBar);
  useEffect(() => {
    if (viewPreferences?.showStatusBar === undefined) setStatusBarVisibleRaw(showStatusBar);
  }, [showStatusBar, viewPreferences?.showStatusBar]);
  const [outlineVisible, setOutlineVisibleRaw] = useState<boolean>(effectiveOutline);
  useEffect(() => {
    if (viewPreferences?.outline === undefined) setOutlineVisibleRaw(outline);
  }, [outline, viewPreferences?.outline]);
  const [blockTagVisibilityChosen, setBlockTagVisibilityRaw] = useState<BlockTagVisibility>(
    effectiveBlockTagVisibility,
  );
  const blockTagVisibilityState = allowBlockTools ? blockTagVisibilityChosen : 'none';
  const blockTagsVisible = blockTagVisibilityState !== 'none';
  useEffect(() => {
    if (
      viewPreferences?.blockTagVisibility === undefined &&
      viewPreferences?.blockTags === undefined
    ) {
      setBlockTagVisibilityRaw(normalizeBlockTagVisibility(initialBlockTagVisibility ?? blockTags));
    }
  }, [
    blockTags,
    initialBlockTagVisibility,
    viewPreferences?.blockTagVisibility,
    viewPreferences?.blockTags,
  ]);
  const [themeInheritanceState, setThemeInheritanceRaw] =
    useState<ThemeInheritance>(effectiveThemeInheritance);
  useEffect(() => {
    if (viewPreferences?.themeInheritance === undefined) {
      setThemeInheritanceRaw(themeInheritance);
    }
  }, [themeInheritance, viewPreferences?.themeInheritance]);
  const [layoutModeChosen, setLayoutModeRaw] = useState<LayoutMode>(effectiveLayoutMode);
  const layoutModeState = allowBlockTools ? layoutModeChosen : 'document';
  useEffect(() => {
    if (viewPreferences?.layoutMode === undefined) setLayoutModeRaw(layoutMode);
  }, [layoutMode, viewPreferences?.layoutMode]);
  const [imageEditTarget, setImageEditTarget] = useState<string | null>(null);
  const [mediaRevision, setMediaRevision] = useState(0);
  const openImageEdit = useCallback((relativePath: string) => {
    setImageEditTarget(relativePath);
  }, []);
  const closeImageEdit = useCallback(() => {
    setImageEditTarget(null);
  }, []);
  const [mediaEditTarget, setMediaEditTarget] = useState<MediaEditTarget | null>(null);
  const openMediaEdit = useCallback((target: MediaEditTarget) => {
    setMediaEditTarget(target);
  }, []);
  const closeMediaEdit = useCallback(() => {
    setMediaEditTarget(null);
  }, []);
  const bumpMediaRevision = useCallback(() => {
    setMediaRevision((n) => n + 1);
  }, []);

  // Sync from the bundled `viewPreferences` prop. Runs in addition to the
  // individual prop syncs above. When both APIs are present, the bundled
  // values are applied here last, keeping `viewPreferences` authoritative.
  useEffect(() => {
    if (!viewPreferences) return;
    if (viewPreferences.inlinePreview !== undefined) {
      setInlinePreviewVisibleRaw(viewPreferences.inlinePreview);
    }
    if (viewPreferences.showStatusBar !== undefined) {
      setStatusBarVisibleRaw(viewPreferences.showStatusBar);
    }
    if (viewPreferences.outline !== undefined) {
      setOutlineVisibleRaw(viewPreferences.outline);
    }
    if (viewPreferences.blockTagVisibility !== undefined) {
      setBlockTagVisibilityRaw(normalizeBlockTagVisibility(viewPreferences.blockTagVisibility));
    } else if (viewPreferences.blockTags !== undefined) {
      setBlockTagVisibilityRaw(normalizeBlockTagVisibility(viewPreferences.blockTags));
    }
    if (viewPreferences.themeInheritance !== undefined) {
      setThemeInheritanceRaw(viewPreferences.themeInheritance);
    }
    if (viewPreferences.layoutMode !== undefined) {
      setLayoutModeRaw(viewPreferences.layoutMode);
    }
  }, [viewPreferences]);

  // Wrap the view setters so user-driven changes emit a snapshot via
  // `onViewPreferencesChange`. Refs hold the latest values + callback, so the
  // setters stay referentially stable for the context value's memoization, and
  // the second of two calls in one handler reports the first change too.
  const onViewPreferencesChangeRef = useRef(onViewPreferencesChange);
  onViewPreferencesChangeRef.current = onViewPreferencesChange;
  const viewState = {
    inlinePreview: inlinePreviewChosen,
    showStatusBar: statusBarVisible,
    outline: outlineVisible,
    blockTagVisibility: blockTagVisibilityChosen,
    themeInheritance: themeInheritanceState,
    layoutMode: layoutModeChosen,
  };
  const viewStateRef = useRef(viewState);
  viewStateRef.current = viewState;
  const reportView = useCallback((change: ViewPreferences) => {
    const view = { ...viewStateRef.current, ...change };
    viewStateRef.current = view;
    onViewPreferencesChangeRef.current?.({
      ...view,
      blockTags: view.blockTagVisibility !== 'none',
    });
  }, []);
  const setInlinePreviewVisible = useCallback(
    (visible: boolean) => {
      setInlinePreviewVisibleRaw(visible);
      reportView({ inlinePreview: visible });
    },
    [reportView],
  );
  const setStatusBarVisible = useCallback(
    (visible: boolean) => {
      setStatusBarVisibleRaw(visible);
      reportView({ showStatusBar: visible });
    },
    [reportView],
  );
  const setOutlineVisible = useCallback(
    (visible: boolean) => {
      setOutlineVisibleRaw(visible);
      reportView({ outline: visible });
    },
    [reportView],
  );
  const setBlockTagVisibility = useCallback(
    (visibility: BlockTagVisibility) => {
      setBlockTagVisibilityRaw(visibility);
      reportView({ blockTagVisibility: visibility });
    },
    [reportView],
  );
  const setBlockTagsVisible = useCallback(
    (visible: boolean) => setBlockTagVisibility(visible ? 'always' : 'none'),
    [setBlockTagVisibility],
  );
  const setThemeInheritance = useCallback(
    (mode: ThemeInheritance) => {
      setThemeInheritanceRaw(mode);
      reportView({ themeInheritance: mode });
    },
    [reportView],
  );
  const setLayoutMode = useCallback(
    (mode: LayoutMode) => {
      setLayoutModeRaw(mode);
      reportView({ layoutMode: mode });
    },
    [reportView],
  );
  const [tiptapEditor, setTiptapEditorRaw] = useState<TiptapEditor | null>(null);
  const [monacoEditor, setMonacoEditorRaw] = useState<MonacoEditor | null>(null);
  const setTiptapEditor = useCallback((editor: TiptapEditor | null) => {
    tiptapEditorRef.current = editor;
    setTiptapEditorRaw(editor);
  }, []);
  const setMonacoEditor = useCallback((editor: MonacoEditor | null) => {
    monacoEditorRef.current = editor;
    setMonacoEditorRaw(editor);
  }, []);

  useEffect(() => {
    const pending = pendingEditorScrollRef.current;
    if (!pending || pending.view !== activeView) return;

    // Each restore may return a function that stops it settling (Source).
    let restore: (() => (() => void) | void) | null = null;
    if (activeView === 'raw' && monacoEditor) {
      const toPending =
        'line' in pending
          ? () => {
              // Caret at the block's heading, its line near the top.
              monacoEditor.setPosition({ lineNumber: pending.line, column: 1 });
              monacoEditor.revealLineNearTop(pending.line);
            }
          : () => restoreMonacoScrollRatio(monacoEditor, pending.ratio);
      restore = () => applyAsMonacoLayoutSettles(monacoEditor, toPending);
    } else if (activeView === 'wysiwyg' && tiptapEditor && 'ratio' in pending) {
      restore = () => {
        restoreWysiwygScrollRatio(tiptapEditor, pending.ratio);
      };
    }
    if (!restore) return;
    const run = restore;

    let cancelled = false;
    let stopSettling: (() => void) | undefined;
    const apply = () => {
      if (cancelled) return;
      stopSettling = run() ?? undefined;
      if (pendingEditorScrollRef.current === pending) pendingEditorScrollRef.current = null;
    };

    if (typeof requestAnimationFrame === 'function') {
      const frame = requestAnimationFrame(apply);
      return () => {
        cancelled = true;
        cancelAnimationFrame(frame);
        stopSettling?.();
      };
    }

    const timeout = setTimeout(apply, 0);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      stopSettling?.();
    };
  }, [activeView, monacoEditor, tiptapEditor]);
  // Mirror the focused canvas textbox editor (published by the inline
  // SceneTextOverlay through this provider's channel, since the canvas renders
  // in a detached React root outside it) so the toolbar can target it.
  const [activeSceneText, setActiveSceneText] = useState<SceneTextHandle | null>(null);
  const sceneTextChannel = useMemo(createSceneTextChannel, []);
  useEffect(() => sceneTextChannel.subscribe(setActiveSceneText), [sceneTextChannel]);

  const articleIdRef = useRef(articleId);
  articleIdRef.current = articleId;

  // Last-resort cover title for documents with no frontmatter title and no
  // headings. Ref-read inside the stable parse callbacks.
  const fileNameRef = useRef(fileName);
  fileNameRef.current = fileName;

  useEffect(() => {
    setColorScheme(initialColorScheme);
  }, [initialColorScheme]);

  const parseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipInitialDebouncedParseRef = useRef(Boolean(initialMarkdown));
  const backgroundParserRef = useRef<BackgroundMarkdownParser | null>(null);
  useEffect(
    () => () => {
      backgroundParserRef.current?.dispose();
      backgroundParserRef.current = null;
    },
    [],
  );

  const doParse = useCallback((source: string, background = false) => {
    setIsParsing(true);
    const applyParsed = (parsed: MarkdownDocument) => {
      setMarkdownDocState(parsed);
      setParseError(null);

      // Generate Doc from parsed markdown
      try {
        const generatedDoc = markdownToDoc(parsed, {
          articleId: articleIdRef.current,
          fileName: fileNameRef.current,
        });
        setDoc(generatedDoc);
      } catch (docErr: unknown) {
        // Doc generation can fail but markdown parse succeeded
        setDoc(null);
        console.warn('Doc generation failed:', docErr instanceof Error ? docErr.message : docErr);
      }
      setIsParsing(false);
    };
    const applyError = (error: string) => {
      setParseError(error);
      setMarkdownDocState(null);
      setDoc(null);
      setIsParsing(false);
    };
    const synchronous = () => {
      try {
        applyParsed(parseMarkdown(source));
      } catch (error) {
        applyError(error instanceof Error ? error.message : 'Parse error');
      }
    };
    // Initial rendering and small documents keep the existing synchronous path.
    // Large-document background parses must not monopolize the UI thread when
    // the next key arrives. Saving still uses markdownSource synchronously.
    if (background && source.length >= 32_768 && typeof Worker !== 'undefined') {
      backgroundParserRef.current ??= new BackgroundMarkdownParser();
      backgroundParserRef.current.parse(source, (result) => {
        if (result === null) synchronous();
        else if (result.markdown) applyParsed(result.markdown);
        else applyError(result.error);
      });
    } else {
      synchronous();
    }
  }, []);

  // Keep existence out of the authored model. A new source or provider
  // immediately falls back to the unresolved document until lookup completes.
  const [wikiProjection, setWikiProjection] = useState<{
    source: MarkdownDocument;
    support: WikiLinkSupport;
    doc: Doc;
  } | null>(null);
  const presentationDoc =
    wikiProjection?.source === markdownDoc && wikiProjection?.support === wikiLinks
      ? wikiProjection.doc
      : doc;
  useEffect(() => {
    if (!markdownDoc || !wikiLinks) return;
    let cancelled = false;
    void resolveReadableWikiLinks(markdownDoc, wikiLinks).then(
      (resolved) => {
        if (!cancelled && resolved !== markdownDoc)
          setWikiProjection({
            source: markdownDoc,
            support: wikiLinks,
            doc: markdownToDoc(resolved, {
              articleId: articleIdRef.current,
              fileName: fileNameRef.current,
            }),
          });
      },
      () => {
        /* Every wiki link remains plain text. */
      },
    );
    return () => {
      cancelled = true;
    };
  }, [markdownDoc, wikiLinks]);

  // A block plays its videos to their end, so a video holds its block open
  // for its length. `markdownToDoc` already applies authored out-points; a
  // file's own length can only be read here, in the browser. Measure the
  // videos that need it and re-lay the timeline once lengths arrive — the
  // preview, timeline, recorder deck and every other `doc` consumer then
  // agree. Until then (or for a file that cannot be read) blocks keep their
  // text estimate. Like the wiki projection, this never reaches the source.
  const videoDurationSources = useMemo(
    () => (presentationDoc ? collectVideoDurationSources(presentationDoc) : []),
    [presentationDoc],
  );
  const videoDurations = useVideoDurations(videoDurationSources, mediaBasePath, mediaProvider);
  const timedDoc = useMemo(
    () =>
      presentationDoc && videoDurations.size > 0
        ? applyVideoDurations(presentationDoc, (src) => videoDurations.get(src))
        : presentationDoc,
    [presentationDoc, videoDurations],
  );

  // Parse on source changes with debounce. Skipped in code/image mode —
  // the WYSIWYG/Preview surfaces that consume markdownDoc/doc aren't
  // mounted, so there's nothing to feed and no reason to run the markdown
  // parser on TypeScript / JSON / a binary image asset.
  useEffect(() => {
    if (editorMode !== 'markdown') return;
    if (skipInitialDebouncedParseRef.current) {
      skipInitialDebouncedParseRef.current = false;
      return;
    }
    if (parseTimeoutRef.current) {
      clearTimeout(parseTimeoutRef.current);
    }
    setIsParsing(true);
    parseTimeoutRef.current = setTimeout(() => {
      doParse(markdownSource, true);
    }, 150);
    return () => {
      if (parseTimeoutRef.current) {
        clearTimeout(parseTimeoutRef.current);
      }
      backgroundParserRef.current?.cancel();
    };
  }, [markdownSource, doParse, editorMode, articleId, fileName]);

  useEffect(() => {
    if (editorMode !== 'markdown') return;
    if (initialMarkdown) {
      doParse(initialMarkdown);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setMarkdownSource = useCallback((source: string) => {
    setMarkdownSourceRaw(source);
  }, []);

  // Block-at-a-time navigation. In a block layout with Write as the editing
  // view, `editorSource` is the active block's slice and `setEditorSource`
  // splices edits back in. Everywhere else the channel passes through to the
  // full source: Document layout, and Source in every layout, because Source
  // is the file itself — a Source view showing one block read as a document
  // that had lost everything else. Gated to markdown mode — code/image
  // surfaces always edit the whole file.
  const blockLayout =
    editorMode === 'markdown' && (layoutModeState === 'block' || layoutModeState === 'timeline');
  const blockScoped = blockLayout && editingView === 'wysiwyg';
  const blockNav = useBlockNavigator(markdownSource, setMarkdownSource, {
    enabled: blockScoped,
  });
  const {
    editorSource,
    setEditorSource,
    blockCount,
    activeBlockKey,
    activeBlockStartLine,
    activeBlockTitle,
    goToBlock,
    goToBlockByLine,
    prevBlock,
    nextBlock,
    addBlock,
  } = blockNav;
  blockHandoffRef.current = { blockLayout, activeBlockStartLine, goToBlockByLine };

  const [selectionVersion, setSelectionVersion] = useState(0);
  useEffect(() => {
    const bump = () => setSelectionVersion((version) => version + 1);
    const disposers: Array<() => void> = [];
    // Both subscriptions are feature-detected. This counter is an enhancement
    // a host may ignore entirely, so a partial editor — a test double, or an
    // instance from a version that predates the event — must degrade to "no
    // selection updates" rather than take the whole editor down on mount.
    if (typeof tiptapEditor?.on === 'function' && typeof tiptapEditor.off === 'function') {
      tiptapEditor.on('selectionUpdate', bump);
      disposers.push(() => tiptapEditor.off('selectionUpdate', bump));
    }
    if (typeof monacoEditor?.onDidChangeCursorSelection === 'function') {
      const subscription = monacoEditor.onDidChangeCursorSelection(bump);
      if (typeof subscription?.dispose === 'function') {
        disposers.push(() => subscription.dispose());
      }
    }
    return () => {
      for (const dispose of disposers) dispose();
    };
  }, [tiptapEditor, monacoEditor]);

  // Summarize hides the Write editor, as Use does: it has no caret or
  // selection to act on. Whole-document writes still reach it (see
  // `applySourceEdits`), which is what makes them undoable there.
  const writeEditorShown = activeView === 'wysiwyg' && !replacesWriteSurface(layoutModeState);
  const getSelection = useCallback((): EditorSelectionInfo | null => {
    if (writeEditorShown && tiptapEditor) {
      const { from, to, empty } = tiptapEditor.state.selection;
      return {
        view: 'wysiwyg',
        text: empty ? '' : tiptapEditor.state.doc.textBetween(from, to, '\n', ' '),
        markdown: selectionMarkdown(tiptapEditor.state),
        empty,
      };
    }
    if (activeView === 'raw' && monacoEditor) {
      const selection = monacoEditor.getSelection();
      const model = monacoEditor.getModel();
      if (!selection || !model) return null;
      const text = model.getValueInRange(selection);
      return { view: 'raw', text, empty: text.length === 0 };
    }
    return null;
  }, [activeView, writeEditorShown, tiptapEditor, monacoEditor]);

  const replaceSelection = useCallback(
    (markdown: string): boolean => {
      if (writeEditorShown && tiptapEditor) {
        const html = markdownToTiptap(markdown);
        // A selection is replaced as an edit to its text, so a one-paragraph
        // rewrite stays inside its paragraph. At an empty caret, insertContent
        // inserts the blocks. Either way it is one transaction, so one undo
        // takes the whole edit back.
        if (!replaceEditorSelection(tiptapEditor, html)) {
          tiptapEditor.chain().focus().insertContent(html).run();
        }
        return true;
      }
      if (activeView === 'raw' && monacoEditor) {
        const selection = monacoEditor.getSelection();
        if (!selection) return false;
        // Undo stops either side make this one entry in Monaco's history,
        // rather than merging with whatever the user typed before it.
        monacoEditor.pushUndoStop();
        monacoEditor.executeEdits('replace-selection', [{ range: selection, text: markdown }]);
        monacoEditor.pushUndoStop();
        monacoEditor.focus();
        return true;
      }
      return false;
    },
    [activeView, writeEditorShown, tiptapEditor, monacoEditor],
  );

  const getBlockAtCursor = useCallback((): BlockSlice | null => {
    // Source view only: see the note on the action's declaration.
    if (activeView !== 'raw' || !monacoEditor) return null;
    const model = monacoEditor.getModel();
    const position = monacoEditor.getPosition();
    if (!model || !position) return null;
    const slices = getBlockSlices(model.getValue());
    if (slices.length === 0) return null;
    return slices[sliceIndexAtOffset(slices, model.getOffsetAt(position))] ?? null;
  }, [activeView, monacoEditor]);

  const insertAtCursor = useCallback(
    (text: string) => {
      if (writeEditorShown && tiptapEditor) {
        // Insert as HTML so formatting is preserved
        const html = markdownToTiptap(text);
        tiptapEditor.chain().focus().insertContent(html).run();
      } else if (activeView === 'raw' && monacoEditor) {
        const position = monacoEditor.getPosition();
        if (position) {
          const model = monacoEditor.getModel();
          if (model) {
            const range = {
              startLineNumber: position.lineNumber,
              startColumn: position.column,
              endLineNumber: position.lineNumber,
              endColumn: position.column,
            };
            monacoEditor.executeEdits('drop', [{ range, text }]);
          }
        } else {
          // No cursor — append
          setMarkdownSourceRaw((prev) => prev + '\n\n' + text);
        }
      } else {
        // Preview, Summarize, or no editor — append to end
        setMarkdownSourceRaw((prev) => prev + '\n\n' + text);
      }
    },
    [activeView, writeEditorShown, tiptapEditor, monacoEditor],
  );

  const applySourceEdits = useCallback(
    (edits: readonly MarkdownSourceEdit[], options?: ApplySourceEditsOptions): boolean => {
      // Offsets address the full document. Source always binds it; Write
      // binds only one block while block-scoped.
      if (editorMode !== 'markdown' || blockScoped) return false;
      if ((activeView === 'raw' || activeView === 'preview') && monacoEditor) {
        const model = monacoEditor.getModel();
        if (!model) return false;
        const base = model.getValue();
        if (options?.baseSource !== undefined && options.baseSource !== base) return false;
        const sorted = normalizeSourceEdits(base, edits);
        if (!sorted) return false;
        if (sorted.length === 0) return true;
        const ops = sorted.map((edit) => {
          const start = model.getPositionAt(edit.start);
          const end = model.getPositionAt(edit.end);
          return {
            range: {
              startLineNumber: start.lineNumber,
              startColumn: start.column,
              endLineNumber: end.lineNumber,
              endColumn: end.column,
            },
            text: edit.text,
          };
        });
        // Edit the model in place between undo stops — never setValue, which
        // would clear Monaco's undo stack and reset the cursor.
        monacoEditor.pushUndoStop();
        const applied = monacoEditor.executeEdits('squisq-source-edits', ops);
        monacoEditor.pushUndoStop();
        return applied !== false; // A read-only editor refuses.
      }
      if ((activeView === 'wysiwyg' || activeView === 'preview') && tiptapEditor) {
        const base = markdownSourceRef.current;
        if (options?.baseSource !== undefined && options.baseSource !== base) return false;
        const sorted = normalizeSourceEdits(base, edits);
        if (!sorted) return false;
        if (sorted.length === 0) return true;
        // WysiwygEditor syncs this as one minimal, undoable change.
        setMarkdownSourceRaw(applySourceEditsToText(base, sorted));
        return true;
      }
      return false;
    },
    [activeView, blockScoped, editorMode, monacoEditor, tiptapEditor],
  );

  /**
   * Replace the whole document (file drop, version revert, host reset).
   *
   * With a live editing surface bound to the whole document (Source, or Write
   * while not block-scoped) this goes through `applySourceEdits` as the smallest
   * edit that produces `text`, so it is one undo step that keeps the caret:
   * Monaco is edited in place (a `setValue` would wipe its undo history) and
   * the Write view loads a minimal change.
   *
   * Otherwise it only writes `markdownSource`: both editing surfaces sync
   * themselves from `editorSource`, each applying the transform its view
   * needs — Tiptap strips frontmatter and holds it aside, Monaco keeps the raw
   * text, and a block-scoped Write view loads the active block's slice. Never
   * push `text` straight into an editor: without its transform, YAML shows as
   * an `<hr>` plus literal paragraphs.
   */
  const replaceAll = useCallback(
    (text: string) => {
      const base =
        activeView === 'raw' && monacoEditor
          ? (monacoEditor.getModel()?.getValue() ?? null)
          : markdownSourceRef.current;
      const edit = base === null ? null : minimalReplaceEdit(base, text);
      // In Preview, Monaco may still hold the text as it normalizes it (one line
      // ending, no byte order mark), where these offsets mean other characters.
      if (base !== null && edit && applySourceEdits([edit], { baseSource: base })) return;
      setMarkdownSourceRaw(text);
    },
    [activeView, monacoEditor, applySourceEdits],
  );

  const insertBlockAfterCursor = useCallback(
    (block: string | BlockInsertionBuilder, options?: InsertBlockOptions): boolean => {
      if (editorMode !== 'markdown') return false;
      const placement = options?.placement ?? 'afterBlock';
      const build = (context: BlockInsertionContext): string | null => {
        const markdown = typeof block === 'function' ? block(context) : block;
        return markdown && markdown.trim() ? markdown : null;
      };
      if (writeEditorShown && tiptapEditor) {
        const { pos, ...context } = tiptapBlockInsertion(tiptapEditor.state, placement);
        const markdown = build(context);
        if (markdown === null) return false;
        let content;
        try {
          content = createDocument(markdownToTiptap(markdown), tiptapEditor.schema).content;
        } catch {
          return false;
        }
        if (content.size === 0) return false;
        // Insert the parsed blocks as top-level nodes in one transaction of
        // its own: one undo step, never merged with typing just before it.
        // The selection maps through the insert and stays where it was.
        const inserted = tiptapEditor
          .chain()
          .command(({ tr, dispatch }) => {
            if (dispatch) {
              closeHistory(tr);
              tr.insert(pos, content);
            }
            return true;
          })
          .run();
        if (inserted) {
          const dom = tiptapEditor.view.nodeDOM(pos);
          if (dom instanceof HTMLElement && typeof dom.scrollIntoView === 'function') {
            dom.scrollIntoView({ block: 'nearest' });
          }
        }
        return inserted;
      }
      if (activeView === 'raw' && monacoEditor) {
        const model = monacoEditor.getModel();
        const selection = monacoEditor.getSelection();
        if (!model || !selection) return false;
        const source = model.getValue();
        const cursorOffset = model.getOffsetAt(selection.getEndPosition());
        const { offset, ...context } = blockInsertionPoint(source, cursorOffset, placement);
        const markdown = build(context);
        if (markdown === null) return false;
        const edit = joinBlockAt(source, offset, markdown);
        const start = model.getPositionAt(edit.start);
        const end = model.getPositionAt(edit.end);
        monacoEditor.pushUndoStop();
        const inserted = monacoEditor.executeEdits('squisq-insert-block', [
          {
            range: {
              startLineNumber: start.lineNumber,
              startColumn: start.column,
              endLineNumber: end.lineNumber,
              endColumn: end.column,
            },
            text: edit.text,
          },
        ]);
        monacoEditor.pushUndoStop();
        if (inserted === false) return false; // A read-only editor refuses.
        const firstLine = model.getPositionAt(Math.min(edit.start + 1, model.getValueLength()));
        monacoEditor.revealLineInCenterIfOutsideViewport?.(firstLine.lineNumber);
        return true;
      }
      return false;
    },
    [activeView, writeEditorShown, editorMode, monacoEditor, tiptapEditor],
  );

  // ── Versioning ─────────────────────────────────────────
  // Build a manager only when versioning is opted in *and* a workspace
  // container exists. A versioning request without one is a misconfiguration
  // — warn once so it surfaces in dev without breaking the editor. An image
  // file has no text to snapshot: in image mode `allowVersioning` belongs to
  // the image editor, which keeps its own history in the image's sidecar.
  const textVersioning = allowVersioning && editorMode !== 'image';
  const versioningWarnedRef = useRef(false);
  useEffect(() => {
    if (textVersioning && !workspaceContainer && !versioningWarnedRef.current) {
      console.warn(
        '[squisq-editor] allowVersioning requires a `workspaceContainer` prop; versioning is disabled.',
      );
      versioningWarnedRef.current = true;
    }
  }, [textVersioning, workspaceContainer]);

  const versioning = useMemo<DocumentVersionManager | null>(() => {
    if (!textVersioning || !workspaceContainer) return null;
    return new DocumentVersionManager(workspaceContainer, { basename: versionBasename });
  }, [textVersioning, workspaceContainer, versionBasename]);

  const onSaveVersionRef = useRef(onSaveVersion);
  onSaveVersionRef.current = onSaveVersion;
  const prunePolicyRef = useRef(versioningPrunePolicy);
  prunePolicyRef.current = versioningPrunePolicy;

  const saveVersion = useCallback(
    async (options?: SaveVersionOptions): Promise<SaveVersionResult> => {
      if (!versioning) {
        const skipped: SaveVersionResult = { saved: false, version: null, reason: 'no-document' };
        onSaveVersionRef.current?.(skipped);
        return skipped;
      }
      const result = await versioning.saveVersion(options);
      onSaveVersionRef.current?.(result);
      if (result.saved) {
        // Fire-and-forget prune. Failures here shouldn't block the save.
        versioning.pruneVersions(prunePolicyRef.current).catch((err: unknown) => {
          console.warn(
            '[squisq-editor] pruneVersions failed:',
            err instanceof Error ? err.message : err,
          );
        });
      }
      return result;
    },
    [versioning],
  );

  // Auto-save a snapshot after `versioningAutoSaveIdleMs` of idle; 0 disables
  // it. `saveVersion` skips content equal to the last snapshot.
  //
  // Pass the live `markdownSource`: `container.readDocument()` fails when the
  // document lives outside the container (which may be scoped to
  // `<basename>_files/`) and can lag the editor.
  //
  // Arming on mount is deliberate: that tick captures the document as opened,
  // the baseline a user reverts to.
  const autoSaveRef = useRef<{ source: string; since: number; done: boolean } | null>(null);
  useEffect(() => {
    if (!versioning) return;
    if (versioningAutoSaveIdleMs <= 0) return;
    const previous = autoSaveRef.current;
    const entry =
      previous?.source === markdownSource
        ? previous
        : { source: markdownSource, since: Date.now(), done: false };
    autoSaveRef.current = entry;
    // The effect also re-runs for a non-edit reason (container/prop identity).
    // The idle clock then goes on from where it was, or stays stopped.
    if (entry.done) return;
    const wait = entry.since + versioningAutoSaveIdleMs - Date.now();
    const timer = setTimeout(() => {
      entry.done = true;
      saveVersion({ content: markdownSource }).catch((err: unknown) => {
        console.warn(
          '[squisq-editor] auto-save version failed:',
          err instanceof Error ? err.message : err,
        );
      });
    }, wait);
    return () => clearTimeout(timer);
  }, [markdownSource, versioning, versioningAutoSaveIdleMs, saveVersion]);

  const setMarkdownDoc = useCallback((newDoc: MarkdownDocument) => {
    setMarkdownDocState(newDoc);
    try {
      const newSource = stringifyMarkdown(newDoc);
      setMarkdownSourceRaw(newSource);
      setParseError(null);

      // Generate Doc
      try {
        const generatedDoc = markdownToDoc(newDoc, {
          articleId: articleIdRef.current,
          fileName: fileNameRef.current,
        });
        setDoc(generatedDoc);
      } catch (docErr: unknown) {
        setDoc(null);
        console.warn('Doc generation failed:', docErr instanceof Error ? docErr.message : docErr);
      }
    } catch (err: unknown) {
      setParseError(err instanceof Error ? err.message : 'Stringify error');
    }
  }, []);

  // Keep processed-audio renders in step with the document's media-edit
  // recipes. Readers subscribe to the manager themselves (useMediaEditRenders),
  // so render progress never re-renders every context consumer.
  useEffect(() => {
    if (mediaEditRenders && doc) mediaEditRenders.sync(doc, embeddedMediaClips(doc));
  }, [mediaEditRenders, doc]);
  // Once per manager, shortly after the document opens, drop renders of its
  // media that no current recipe uses (older than a week — undo stays cheap).
  const latestDocRef = useRef(doc);
  latestDocRef.current = doc;
  useEffect(() => {
    if (!mediaEditRenders) return;
    const timer = setTimeout(() => {
      const current = latestDocRef.current;
      if (current) void mediaEditRenders.collectGarbage(current).catch(() => {});
    }, MEDIA_EDIT_GC_DELAY_MS);
    return () => clearTimeout(timer);
  }, [mediaEditRenders]);

  const dictationController = useDictationController({
    capability: speechInput,
    activeView,
    layoutMode: layoutModeState,
    editorMode,
    tiptapEditor,
    monacoEditor,
  });
  const dictation = dictationController.control;
  const speechRecognizer = dictationController.recognizer;

  const value = useMemo<EditorContextValue>(
    () => ({
      markdownSource,
      markdownDoc,
      doc: timedDoc,
      activeView,
      editingView,
      parseError,
      isParsing,
      colorScheme,
      editorMode,
      findMode,
      findRequest,
      language: resolvedLanguage,
      inlinePreviewVisible,
      statusBarVisible,
      outlineVisible,
      blockTagVisibility: blockTagVisibilityState,
      blockTagsVisible,
      themeInheritance: themeInheritanceState,
      layoutMode: layoutModeState,
      blockScoped,
      editorSource,
      blockCount,
      activeBlockKey,
      activeBlockStartLine,
      activeBlockTitle,
      selectionVersion,
      imageEditTarget,
      mediaEditTarget,
      mediaRevision,
      readOnly,
      allowRecording,
      allowNarrate,
      allowNarratePopOut,
      allowBlockTools,
      allowStatusBarToggle,
      allowDocumentSettings,
      editingTools,
      preserveSourceWrapping,
      tiptapEditor,
      monacoEditor,
      activeSceneText,
      sceneTextChannel,
      workspaceContainer,
      hostFrontmatterKeys: hostKeySet,
      versioning,
      versioningAutoSaves: versioningAutoSaveIdleMs > 0,
      saveVersion,
      mediaProvider,
      mediaEditRenders,
      imageDisplayMode,
      mentionProvider,
      proofing,
      proofingDefaultEnabled,
      proofingSpellingEnabled,
      proofingGrammarEnabled,
      proofingIgnoreStore,
      dictation,
      speechRecognizer,
      articleId,
      documentLinkProvider,
      wikiLinks,
      fenceRenderers,
      onCopyCode,
      linkSchemes,
      fileName,
      saveCoverImageOutput,
      saveDashboardImageOutput,
      saveMediaEditOutput,
      setMarkdownSource,
      getMarkdownSource,
      setEditorSource,
      setLayoutMode,
      goToBlock,
      goToBlockByLine,
      prevBlock,
      nextBlock,
      addBlock,
      setMarkdownDoc,
      setActiveView,
      setFindMode,
      setTiptapEditor,
      setMonacoEditor,
      setColorScheme,
      setInlinePreviewVisible,
      setStatusBarVisible,
      setOutlineVisible,
      setBlockTagVisibility,
      setBlockTagsVisible,
      setThemeInheritance,
      getSelection,
      replaceSelection,
      getBlockAtCursor,
      insertAtCursor,
      replaceAll,
      applySourceEdits,
      insertBlockAfterCursor,
      openImageEdit,
      closeImageEdit,
      openMediaEdit,
      closeMediaEdit,
      bumpMediaRevision,
    }),
    [
      markdownSource,
      markdownDoc,
      timedDoc,
      activeView,
      editingView,
      parseError,
      isParsing,
      colorScheme,
      editorMode,
      findMode,
      findRequest,
      resolvedLanguage,
      inlinePreviewVisible,
      statusBarVisible,
      outlineVisible,
      blockTagVisibilityState,
      blockTagsVisible,
      themeInheritanceState,
      layoutModeState,
      blockScoped,
      editorSource,
      blockCount,
      activeBlockKey,
      activeBlockStartLine,
      activeBlockTitle,
      selectionVersion,
      tiptapEditor,
      monacoEditor,
      activeSceneText,
      sceneTextChannel,
      workspaceContainer,
      hostKeySet,
      versioning,
      versioningAutoSaveIdleMs,
      saveVersion,
      mediaProvider,
      mediaEditRenders,
      imageDisplayMode,
      mentionProvider,
      proofing,
      proofingDefaultEnabled,
      proofingSpellingEnabled,
      proofingGrammarEnabled,
      proofingIgnoreStore,
      dictation,
      speechRecognizer,
      articleId,
      documentLinkProvider,
      wikiLinks,
      fenceRenderers,
      onCopyCode,
      linkSchemes,
      fileName,
      saveCoverImageOutput,
      saveDashboardImageOutput,
      saveMediaEditOutput,
      setMarkdownSource,
      getMarkdownSource,
      setEditorSource,
      setLayoutMode,
      goToBlock,
      goToBlockByLine,
      prevBlock,
      nextBlock,
      addBlock,
      setMarkdownDoc,
      setActiveView,
      setFindMode,
      setTiptapEditor,
      setMonacoEditor,
      setColorScheme,
      setInlinePreviewVisible,
      setStatusBarVisible,
      setOutlineVisible,
      setBlockTagVisibility,
      setBlockTagsVisible,
      setThemeInheritance,
      getSelection,
      replaceSelection,
      getBlockAtCursor,
      insertAtCursor,
      replaceAll,
      applySourceEdits,
      insertBlockAfterCursor,
      imageEditTarget,
      mediaEditTarget,
      mediaRevision,
      readOnly,
      allowRecording,
      allowNarrate,
      allowNarratePopOut,
      allowBlockTools,
      allowStatusBarToggle,
      allowDocumentSettings,
      editingTools,
      preserveSourceWrapping,
      openImageEdit,
      closeImageEdit,
      openMediaEdit,
      closeMediaEdit,
      bumpMediaRevision,
    ],
  );

  return (
    <EditorContext.Provider value={value}>
      <DictationStateContext.Provider value={dictationController.state}>
        <EditorInsertMenuProvider>
          <StatusBarViewSlotProvider>{children}</StatusBarViewSlotProvider>
        </EditorInsertMenuProvider>
      </DictationStateContext.Provider>
    </EditorContext.Provider>
  );
}
