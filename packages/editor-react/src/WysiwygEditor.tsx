/**
 * WysiwygEditor
 *
 * Tiptap-based rich text editor that provides a WYSIWYG editing experience
 * for markdown content. Uses squisq's parseMarkdown/stringifyMarkdown for
 * conversion rather than Tiptap's built-in HTML serialization, ensuring
 * perfect fidelity with the markdown format.
 *
 * Includes extensions for GFM features: tables, task lists, strikethrough,
 * and code blocks.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import { Selection, type Transaction } from '@tiptap/pm/state';
import { Extension } from '@tiptap/core';
import type { EditorView as ProseMirrorView } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import { AlignedTableCell, AlignedTableHeader } from './tiptap/alignedTableCells';
import { AlertExtension } from './alerts/AlertExtension';
import { CodeFenceSource } from './tiptap/codeFenceSource';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Link from '@tiptap/extension-link';
import { WikiLink } from './WikiLink';
import Placeholder from '@tiptap/extension-placeholder';
import {
  alertAccents,
  resolveFontFamily,
  FONT_FALLBACKS,
  VIEWPORT_PRESETS,
} from '@bendyline/squisq/schemas';
import { DEFAULT_THEME, flattenBlocks, markdownToDoc } from '@bendyline/squisq/doc';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import type { MarkdownWrapState } from '@bendyline/squisq/markdown';
import { HeadingWithTemplate } from './TemplateAnnotation';
import { Superscript, Subscript } from './VerticalAlign';
import { MarkdownEscape } from './MarkdownEscape';
import { PlainTextClipboard } from './PlainTextClipboard';
import { MediaClipboard, pasteCopiedMedia } from './mediaClipboard';
import { AsciiDiagramExtension } from './asciiDiagram/AsciiDiagramExtension';
import { RepairableDiagramExtension } from './asciiDiagram/RepairableDiagramExtension';
import { applyRepairCommand } from './asciiDiagram/asciiDiagramCommands';
import { shouldPasteAsAsciiFence } from './asciiDiagram/asciiPaste';
import { MermaidDiagramExtension } from './mermaid/MermaidDiagramExtension';
import { SvgIslandExtension } from './svgIsland/SvgIslandExtension';
import { shouldPasteAsSvgFence } from './svgIsland/svgPaste';
import { createMermaidThemeStore, type MermaidThemeStore } from './mermaid/mermaidThemeStore';
import { CodeSnippetExtension } from './codeSnippet/CodeSnippetExtension';
import { HostFenceExtension } from './fenceWidgets/HostFenceExtension';
import { DataCardExtension } from './dataCard/DataCardExtension';
import { FillAvailableExtension } from './fillAvailable/FillAvailableExtension';
import { VideoEmbedExtension } from './videoEmbed/VideoEmbedExtension';
import { pasteVideoEmbedCode } from './videoEmbed/videoEmbedPaste';
import { fenceRendererLangs } from '@bendyline/squisq/fence';
import { TreeViewExtension } from './treeview/TreeViewExtension';
import { shouldPasteAsTreeFence } from './treeview/treePaste';
import { TimelineViewExtension } from './timeline/TimelineViewExtension';
import { shouldPasteAsTimelineFence } from './timeline/timelinePaste';
import { BlockTagActivityExtension } from './blockTagActivity';
import { SceneBlockExtension } from './scene/SceneBlockExtension';
import { InlineIcon } from './InlineIcon';
import { ImageWithMediaProvider } from './ImageNodeView';
import { TiptapVideo } from './tiptap/TiptapVideo';
import { TiptapAudio } from './tiptap/TiptapAudio';
import { DocumentTray } from './documentTray/DocumentTray';
import {
  DocumentTrayExtension,
  DOCUMENT_TRAY_KEY,
  syncDocumentTray,
} from './documentTray/DocumentTrayExtension';
import { AccessoryBlocksExtension } from './accessoryBlocks/AccessoryBlocksExtension';
import { blockShowsDocumentTray } from './documentTray/documentTrayScope';
import { TemplateBadgePopover, TEMPLATE_NAMES } from './TemplatePicker';
import { BlockPropertiesPopover } from './BlockPropertiesPopover';
import {
  CustomTemplateProvider,
  TemplateDesigner,
  type DesignerSaveTarget,
} from './customTemplates';
import { saveLibraryTemplate } from './customTemplates/library';
import { useDocCustomTemplates } from './customTemplates/useDocCustomTemplates';
import type { CustomTemplateDefinition, MediaProvider } from '@bendyline/squisq/schemas';
import { findBlockSliceByHeadingIndex, recommendTemplatesForSlice } from './blockSlice';
import { frontmatterEndOffset, stripFrontmatter } from './frontmatter';
import { lineToOffset } from './blockRange';
import { ingestForWrite, persistFromWrite } from './wrapPolicy';
import { createSourceBaseline, preserveSource } from './sourcePreservation';
import { createDocumentHtmlSerializer } from './documentHtml';
import type { SourceBaseline } from './sourcePreservation';
import { useEditorContext } from './EditorContext';
import { buildMentionExtension } from './MentionExtension';
import { markdownToTiptap, tiptapToMarkdown } from './tiptapBridge';
import { looksLikeMarkdown } from './detectMarkdown';
import {
  SQUISQ_MEDIA_MIME,
  parseSquisqMediaPayload,
  squisqMediaNode,
  type SquisqMediaDragPayload,
} from './mediaDragMime';
import { usePreviewSettingsOptional } from './PreviewControls';
import {
  insertTopLevelNodes,
  isPlayableMediaFile,
  uploadAndInsertImages,
  uploadAndInsertMediaPlayers,
} from './wysiwygImageUpload';
import { isAllowedLinkHref } from './tiptap/linkHrefPolicy';
import { autolinkAttribute } from './tiptap/autolinkAttribute';
import { writeCanvasSettingsStyle, type WriteCanvasSettings } from './writeCanvasSettings';
import { FindHighlightExtension } from './find/FindHighlightExtension';
import { ProofingExtension } from './proofing/ProofingExtension';
import { ReviewExtension } from './review/ReviewExtension';
import { DictationExtension } from './speech/DictationExtension';
import { TrailingParagraphExtension, withoutTrailingParagraph } from './trailingParagraph';
import { FootnoteSyntaxExtension } from './footnotes/FootnoteSyntaxExtension';
import { syncAccessoryFileLinkPlaceholders } from './accessoryFileLinks';
import { replaceDocumentMinimal } from './wysiwygMinimalSync';
import { resetUndoHistory } from './tiptap/undoHistory';
import { replacesWriteSurface } from './writeModes';

type MediaMutationView = Pick<ProseMirrorView, 'state' | 'dispatch'>;

/**
 * Rotating placeholder prompts shown when the editor is empty. One is
 * picked at random per editor mount. Hosts can override by passing the
 * `placeholder` prop with a fixed string.
 */

/**
 * `@tiptap/extension-link`'s default attributes are href/target/rel/class —
 * a markdown link title (`[a](url "T")`) has nowhere to live and is dropped
 * on the way through the editor, so an author's title silently disappears the
 * first time a document is opened in WYSIWYG. `tiptapBridge` round-trips the
 * title on both sides; this is the node-schema half of that contract.
 */
export const LinkWithTitle = Link.extend({
  addOptions() {
    return {
      // `?.` — Tiptap first evaluates this during `extend()`, before the
      // parent is attached.
      ...this.parent?.(),
      // Tiptap's own href check refuses relative paths like `media/a.pdf`
      // (see linkHrefPolicy). WysiwygEditor re-configures this with the
      // host's link schemes.
      isAllowedUri: (url, ctx) => isAllowedLinkHref(url, ctx.defaultValidate),
    };
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      title: { default: null },
      ...autolinkAttribute,
    };
  },
});

const EMPTY_PROMPTS = [
  'Start typing your content, or drop files on top of me...',
  'Write anything -- paste markdown, drag in media, or just start typing...',
  'Type away. Markdown syntax works too...',
  'Chapter 1 begins here...',
  'Once upon a time...',
  "A blank page. Exciting, isn't it?",
  'The first word is always the hardest...',
  'Plot twist: this is where it all starts...',
];

const BLOCK_TAG_DATA_VALUES = {
  none: 'hidden',
  active: 'active',
  always: 'visible',
} as const;

function pickEmptyPrompt(): string {
  return EMPTY_PROMPTS[Math.floor(Math.random() * EMPTY_PROMPTS.length)];
}

// Keep hidden source metadata in the document so ProseMirror history can
// undo a metadata-only edit together with any accompanying body change.
const SourceFrontmatter = Extension.create<{ initial: string }>({
  name: 'sourceFrontmatter',
  addOptions() {
    return { initial: '' };
  },
  addGlobalAttributes() {
    return [
      {
        types: ['doc'],
        attributes: {
          sourceFrontmatter: {
            default: this.options.initial,
            rendered: false,
          },
        },
      },
    ];
  },
});

export interface WysiwygEditorProps {
  /** Accessible name of this multiline text input. */
  ariaLabel?: string;
  /**
   * Placeholder text when the editor is empty. If omitted, one of several
   * rotating prompts is picked at random on mount. Pass a fixed string to
   * override with a host-specific call to action.
   */
  placeholder?: string;
  /** Additional class name for the container */
  className?: string;
  /**
   * If set, a plain Enter keypress fires this callback instead of inserting
   * a newline, and Cmd/Ctrl+Enter inserts a soft break. Chat-composer UX.
   */
  submitOnEnter?: () => void;
  /** Disable Tiptap editing — renders content but blocks input. */
  readOnly?: boolean;
  /** Host-controlled base text size and line spacing for the Write canvas. */
  writeCanvasSettings?: WriteCanvasSettings;
  /**
   * Open the shell's Files panel — the data card's "Show in Files" button.
   * Receives the sidecar path so hosts with a focusable file list can jump
   * to it. Omitted (e.g. no media provider host) hides the affordance.
   */
  onOpenFilesPanel?: (relativePath?: string) => void;
  /**
   * Calc backend for the data card's formula sessions. Default: the
   * in-house tier. A host may inject another `CalcEngine` implementation
   * (e.g. IronCalc via `@bendyline/squisq-calc/ironcalc`).
   */
  calcEngineFactory?: import('./dataCard/formulaSupport').CalcEngineFactory;
}

const HEADING_ACTION = 'button.squisq-template-badge, button.squisq-props-badge';

// WebKit blurs the editor before focusing its descendant. Keep that button
// rendered through the transfer; :focus-within owns its visibility afterwards.
function revealHeadingAction(button: HTMLElement) {
  const heading = button.parentElement;
  heading?.classList.add('squisq-block-tags--receiving-focus');
  requestAnimationFrame(() => heading?.classList.remove('squisq-block-tags--receiving-focus'));
}

/**
 * Rich WYSIWYG markdown editor built on Tiptap (ProseMirror).
 * Binds to the shared EditorContext for source synchronization.
 */
export function WysiwygEditor({
  ariaLabel = 'Document editor',
  placeholder,
  className,
  submitOnEnter,
  readOnly = false,
  writeCanvasSettings,
  onOpenFilesPanel,
  calcEngineFactory,
}: WysiwygEditorProps) {
  const {
    editorSource,
    setEditorSource,
    setTiptapEditor,
    mediaProvider,
    mentionProvider,
    wikiLinks,
    fenceRenderers,
    onCopyCode,
    blockTagVisibility,
    themeInheritance,
    colorScheme,
    bumpMediaRevision,
    mediaRevision,
    workspaceContainer,
    sceneTextChannel,
    preserveSourceWrapping,
    layoutMode: selectedLayout,
    activeBlockKey,
    activeBlockStartLine,
    blockCount,
    markdownSource,
    linkSchemes,
  } = useEditorContext();
  // The Summarize view hides this editor rather than unmounting it, so the
  // frontmatter it writes lands here as undoable steps. Behind it the editor
  // still holds the whole document, exactly as in the Write layout.
  const layoutMode = replacesWriteSurface(selectedLayout) ? 'document' : selectedLayout;
  // Read by the Link extension's href check, which is created once at mount.
  const wikiLinksRef = useRef(wikiLinks);
  wikiLinksRef.current = wikiLinks;
  const linkSchemesRef = useRef(linkSchemes);
  linkSchemesRef.current = linkSchemes;
  // The wrap policy only makes sense over the whole document: block/timeline
  // slices are fragments whose "convention" is the document's, not their own.
  const wrapPolicyEnabled = preserveSourceWrapping && layoutMode === 'document';
  const previewSettings = usePreviewSettingsOptional();
  // Tiptap creates its `onUpdate` callback once. Layout changes replace the
  // editor source channel (whole-document passthrough vs active-block splice),
  // so read the current writer through a ref instead of retaining the channel
  // that happened to exist when this editor instance mounted.
  const setEditorSourceRef = useRef(setEditorSource);
  setEditorSourceRef.current = setEditorSource;
  const activeTheme = previewSettings?.activeTheme;
  const mermaidThemeStoreRef = useRef<MermaidThemeStore | null>(null);
  if (mermaidThemeStoreRef.current === null) {
    mermaidThemeStoreRef.current = createMermaidThemeStore(activeTheme ?? DEFAULT_THEME);
  }
  const mermaidThemeStore = mermaidThemeStoreRef.current;
  useEffect(() => {
    mermaidThemeStore.setTheme(activeTheme ?? DEFAULT_THEME);
  }, [activeTheme, mermaidThemeStore]);
  // Custom templates inlined in the active doc's frontmatter + the
  // persist callback that writes a new list back into the source.
  const { docTemplates, onDocTemplatesChange } = useDocCustomTemplates();
  // Designer modal visibility. `null` when closed; `{ initial }` when
  // open. `initial` is undefined for a "+ New" flow or set to an
  // existing template to edit it.
  const [designerState, setDesignerState] = useState<{ initial?: CustomTemplateDefinition } | null>(
    null,
  );
  const handleDesignerSave = useCallback(
    (def: CustomTemplateDefinition, target: DesignerSaveTarget) => {
      if (target === 'doc') {
        const existingIdx = docTemplates.findIndex((t) => t.name === def.name);
        const next =
          existingIdx >= 0
            ? docTemplates.map((t, i) => (i === existingIdx ? def : t))
            : [...docTemplates, def];
        onDocTemplatesChange(next);
      } else {
        saveLibraryTemplate(def);
      }
    },
    [docTemplates, onDocTemplatesChange],
  );
  // Keep a ref so the mention extension — created once at editor mount —
  // always sees the latest provider. Swapping projects changes
  // the provider without remounting the editor.
  const mentionProviderRef = useRef(mentionProvider);
  useEffect(() => {
    mentionProviderRef.current = mentionProvider;
  }, [mentionProvider]);
  // Same getter-ref pattern for the host fence registry: renderer
  // implementations stay live without an editor remount. The *set* of
  // claimed languages (CodeSnippet's reserved list) is captured at
  // creation — see EditorShellProps.fenceRenderers.
  const fenceRenderersRef = useRef(fenceRenderers);
  useEffect(() => {
    fenceRenderersRef.current = fenceRenderers;
  }, [fenceRenderers]);
  // The host clipboard adapter rides the same getter-ref: swapping it must
  // not force an editor remount, and a code snippet's Copy button reads it
  // only at click time.
  const onCopyCodeRef = useRef(onCopyCode);
  useEffect(() => {
    onCopyCodeRef.current = onCopyCode;
  }, [onCopyCode]);
  const activeThemeRef = useRef(activeTheme);
  useEffect(() => {
    activeThemeRef.current = activeTheme;
  }, [activeTheme]);
  // Stable per mount: either the host-supplied string, or a random pick
  // from EMPTY_PROMPTS. Re-renders don't reshuffle.
  const resolvedPlaceholder = useMemo(() => placeholder ?? pickEmptyPrompt(), [placeholder]);
  const isExternalUpdate = useRef(false);
  /** An external source is queued for Tiptap but not yet applied. */
  const externalApplyPendingRef = useRef(false);
  /**
   * The last external source failed to load into Tiptap. Tiptap then still
   * holds the previous source while the channel points at the new one (the
   * next block, in block layouts), so serializing an edit would write the old
   * content over it. Editing stays paused, and says so, until a later source
   * loads; the ref guards writes, the state drives the notice.
   */
  const syncFailedRef = useRef(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const lastSourceRef = useRef(editorSource);
  const serializeHtml = useMemo(createDocumentHtmlSerializer, []);
  const sourceLayoutRef = useRef(layoutMode);
  // What the editor's text is: the whole document, or one block's slice. Undo
  // history is only meaningful for the text it was recorded on, and undoing a
  // step recorded on other text writes that text over this one — after moving
  // from block 1 to block 2, ⌘Z put block 1's text in block 2's place. A merge
  // or split keeps the index but slides another block under it, so the block
  // count is part of the binding. An empty document shows as one block.
  const binding =
    layoutMode === 'document' ? 'document' : `${activeBlockKey}/${Math.max(blockCount, 1)}`;
  const boundRef = useRef(binding);
  // React may commit several rapid editor updates one at a time. Remember
  // every locally emitted value so an intermediate commit is not mistaken
  // for an external replacement and fed back through setContent(), which
  // resets the selection (most visibly in Firefox during fast typing).
  const pendingLocalSourcesRef = useRef<string[]>([]);
  // Keep a ref so the editor's drop/paste handlers (created once) always
  // see the current MediaProvider without needing to recreate the editor.
  const mediaProviderRef = useRef(mediaProvider);
  const mediaRevisionRef = useRef(mediaRevision);
  useEffect(() => {
    mediaRevisionRef.current = mediaRevision;
  }, [mediaRevision]);
  const onOpenFilesPanelRef = useRef(onOpenFilesPanel);
  useEffect(() => {
    onOpenFilesPanelRef.current = onOpenFilesPanel;
  }, [onOpenFilesPanel]);
  const calcEngineFactoryRef = useRef(calcEngineFactory);
  useEffect(() => {
    calcEngineFactoryRef.current = calcEngineFactory;
  }, [calcEngineFactory]);
  const workspaceContainerRef = useRef(workspaceContainer);
  useEffect(() => {
    workspaceContainerRef.current = workspaceContainer;
  }, [workspaceContainer]);
  const bumpMediaRevisionRef = useRef(bumpMediaRevision);
  useEffect(() => {
    bumpMediaRevisionRef.current = bumpMediaRevision;
  }, [bumpMediaRevision]);
  useEffect(() => {
    mediaProviderRef.current = mediaProvider;
  }, [mediaProvider]);
  const [accessoryPaths, setAccessoryPaths] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!mediaProvider) {
      setAccessoryPaths(new Set());
      return;
    }

    let cancelled = false;
    mediaProvider.listMedia().then(
      (entries) => {
        if (!cancelled) setAccessoryPaths(new Set(entries.map((entry) => entry.name)));
      },
      () => {
        if (!cancelled) setAccessoryPaths(new Set());
      },
    );
    return () => {
      cancelled = true;
    };
  }, [mediaProvider, mediaRevision]);
  // Frontmatter for the bound source channel. Block slices normally carry
  // none; their source writer preserves the full document's metadata.
  const frontmatterRef = useRef(stripFrontmatter(editorSource).frontmatter);
  // The document's detected wrap convention — the wrapping sibling of
  // frontmatterRef. When set, Tiptap edits the UNWRAPPED body and every
  // serialize re-applies the convention (`persistFromWrite`); when null the
  // policy is a pass-through. Refreshed on every EXTERNAL source ingest.
  const wrapStateRef = useRef<MarkdownWrapState | null>(null);
  // Lazily ingest the mount-time body exactly once (same pattern as the
  // mermaid theme store above): the initial Tiptap content must already be
  // the display form or the first render shows chopped per-line paragraphs.
  const initialDisplayBodyRef = useRef<string | undefined>(undefined);
  if (initialDisplayBodyRef.current === undefined) {
    const body = stripFrontmatter(editorSource).body;
    if (wrapPolicyEnabled) {
      const ingest = ingestForWrite(body);
      wrapStateRef.current = ingest.state;
      initialDisplayBodyRef.current = ingest.displayBody;
    } else {
      initialDisplayBodyRef.current = body;
    }
  }
  // The bound body exactly as last loaded into Tiptap (frontmatter stripped,
  // wrapping intact). Saves write its original bytes back for every region an
  // edit did not touch (sourcePreservation.ts) instead of re-serializing the
  // whole document. The alignment is built at the first edit after each load,
  // so documents that are only opened never pay for it.
  const loadedSourceRef = useRef<{ body: string; baseline: SourceBaseline | null } | null>(null);
  if (loadedSourceRef.current === null) {
    loadedSourceRef.current = { body: stripFrontmatter(editorSource).body, baseline: null };
  }
  // Tiptap reads `content` only when it creates the editor, but the options
  // object passed to useEditor is rebuilt on every render. Converting the body
  // inline re-ran markdownToTiptap over the whole mount-time document on every
  // keystroke (~17 ms per key on a 12,000-word document), so convert it once.
  const initialContentRef = useRef<string | undefined>(undefined);
  if (initialContentRef.current === undefined) {
    initialContentRef.current = markdownToTiptap(initialDisplayBodyRef.current);
  }
  // Stash the latest submit callback so the editor's handleKeyDown (bound
  // once at creation) always sees the current value.
  const submitOnEnterRef = useRef(submitOnEnter);
  useEffect(() => {
    submitOnEnterRef.current = submitOnEnter;
  }, [submitOnEnter]);
  const editor = useEditor({
    // Nothing this component renders reads editor state; the toolbar, outline
    // and context subscribe to editor events themselves. Re-rendering on every
    // transaction also re-applied the freshly built options (setOptions +
    // updateState) after each one, and a host that sent a message hit React's
    // maximum update depth inside that per-transaction subscriber.
    shouldRerenderOnTransaction: false,
    editable: !readOnly,
    extensions: [
      SourceFrontmatter.configure({ initial: frontmatterRef.current }),
      StarterKit.configure({
        // Disable built-in heading; we use HeadingWithTemplate instead
        heading: false,
        codeBlock: {
          HTMLAttributes: { class: 'squisq-code-block' },
        },
      }),
      HeadingWithTemplate.configure({ levels: [1, 2, 3, 4, 5, 6] }),
      CodeFenceSource,
      AlertExtension,
      Superscript,
      Subscript,
      MarkdownEscape,
      PlainTextClipboard,
      MediaClipboard.configure({ mediaProvider: () => mediaProviderRef.current }),
      BlockTagActivityExtension,
      AsciiDiagramExtension.configure({ textChannel: sceneTextChannel }),
      MermaidDiagramExtension.configure({ themeStore: mermaidThemeStore }),
      SvgIslandExtension.configure({ renderers: () => fenceRenderersRef.current ?? undefined }),
      CodeSnippetExtension.configure({
        reservedLanguages: fenceRendererLangs(fenceRenderers ?? undefined),
        onCopyCode: () => onCopyCodeRef.current,
      }),
      HostFenceExtension.configure({
        renderers: () => fenceRenderersRef.current ?? undefined,
        theme: () => activeThemeRef.current ?? undefined,
      }),
      DataCardExtension.configure({
        mediaProvider: () => mediaProviderRef.current,
        mediaRevision: () => mediaRevisionRef.current ?? 0,
        container: () => workspaceContainerRef.current,
        onOpenFiles: (relativePath) => onOpenFilesPanelRef.current?.(relativePath),
        onMediaSaved: () => bumpMediaRevisionRef.current?.(),
        calcEngineFactory: () => calcEngineFactoryRef.current,
      }),
      VideoEmbedExtension,
      RepairableDiagramExtension.configure({ onRepair: applyRepairCommand }),
      TimelineViewExtension,
      TreeViewExtension,
      SceneBlockExtension.configure({ textChannel: sceneTextChannel }),
      FillAvailableExtension,
      Table.configure({ resizable: true }),
      TableRow,
      AlignedTableCell,
      AlignedTableHeader,
      TaskList,
      TaskItem.configure({ nested: true }),
      LinkWithTitle.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
        isAllowedUri: (url, ctx) =>
          isAllowedLinkHref(url, ctx.defaultValidate, linkSchemesRef.current),
      }),
      ImageWithMediaProvider.configure({ inline: false }),
      TiptapVideo,
      TiptapAudio,
      // Initial setting only; `documentTrayEnabled` below keeps it current.
      DocumentTrayExtension.configure({
        enabled: layoutMode === 'document' || activeBlockKey === 0,
        placeholder: resolvedPlaceholder,
      }),
      // A section's slide summaries fold into one row; see accessoryBlocks/.
      AccessoryBlocksExtension,
      Placeholder.configure({ placeholder: resolvedPlaceholder }),
      buildMentionExtension(() => mentionProviderRef.current),
      InlineIcon,
      WikiLink.configure({ getSupport: () => wikiLinksRef.current }),
      // `[^note]` and `[^note]: …` read as footnotes; the Markdown is unchanged.
      FootnoteSyntaxExtension,
      FindHighlightExtension,
      ProofingExtension,
      ReviewExtension,
      DictationExtension,
      // Somewhere to type after a diagram, code snippet, table or drawing
      // that ends the document; see trailingParagraph.ts.
      TrailingParagraphExtension,
    ],
    content: initialContentRef.current,
    onUpdate: ({ editor: ed, transaction }) => {
      // `setEditable()`, which the read-only sync below calls on mount, emits
      // `update` with an empty transaction. Serializing then reported the
      // editor's normalized Markdown as an edit, and hosts saved a file that
      // was only opened. Only a changed document is a change to report.
      if (!transaction.docChanged) return;
      // While an external source waits to be applied, Tiptap still holds the
      // previous one, and the source channel already points at the incoming
      // source's range (the next block, in block layouts). Serializing now
      // would splice the old content into the wrong range.
      if (isExternalUpdate.current || externalApplyPendingRef.current || syncFailedRef.current) {
        return;
      }
      // Keep the source channel synchronous with Tiptap. Structural actions
      // such as block navigation/addition may run in the very next browser
      // event; deferring this write lets a stale callback serialize the newly
      // selected block into the previous block's range. The expensive full-doc
      // parse remains debounced in EditorContext, so correctness here does not
      // reintroduce parse-on-every-keystroke work.
      const serialize = (html: string): string =>
        persistFromWrite(tiptapToMarkdown(html), wrapStateRef.current);
      // Without the empty line kept after a trailing diagram or table: it is a
      // place to type, not a blank line in the file.
      let bodyMd = serialize(serializeHtml(withoutTrailingParagraph(ed.state.doc)));
      const loaded = loadedSourceRef.current;
      if (loaded) {
        // The first change after a load starts from the document as loaded,
        // so its `before` is what that load serializes to.
        loaded.baseline ??= createSourceBaseline(
          loaded.body,
          serialize(serializeHtml(withoutTrailingParagraph(transaction.before))),
        );
        bodyMd = preserveSource(loaded.baseline, bodyMd);
      }
      const frontmatter =
        sourceLayoutRef.current === 'document'
          ? String(ed.state.doc.attrs.sourceFrontmatter ?? '')
          : frontmatterRef.current;
      const newSource = frontmatter + bodyMd;
      pendingLocalSourcesRef.current.push(newSource);
      lastSourceRef.current = newSource;
      setEditorSourceRef.current(newSource);
    },
    editorProps: {
      attributes: {
        class: 'squisq-wysiwyg-editor',
        'data-testid': 'wysiwyg-editor',
        role: 'textbox',
        'aria-label': ariaLabel,
        'aria-multiline': 'true',
        'aria-readonly': String(readOnly),
      },
      // Chat-composer mode: Enter commits via submitOnEnter(), Cmd/Ctrl+Enter
      // inserts a soft break. When no callback is set, fall through to Tiptap's
      // normal behavior (Enter = paragraph break, Shift+Enter = soft break).
      handleKeyDown: (view, event) => {
        if (event.key !== 'Enter' || !submitOnEnterRef.current) return false;
        if (
          view.dom.hasAttribute('aria-activedescendant') &&
          view.dom.getAttribute('aria-controls')?.startsWith('squisq-wiki-options-')
        )
          return false;
        // Defer Enter to an open mention/suggestion popover so the user
        // can pick the highlighted candidate. ProseMirror plugins fire
        // AFTER editorProps.handleKeyDown, so without this short-circuit
        // plain Enter submits the message and the popover closes
        // without inserting the mention. The MentionExtension marks
        // its container with `display: block` while items are showing
        // and `display: none` when empty — only short-circuit when
        // there's actually a candidate to pick.
        const popover = view.dom
          .closest('.squisq-editor-shell')
          ?.querySelector<HTMLElement>('.squisq-mention-popover');
        if (popover && popover.style.display !== 'none') {
          return false;
        }
        if (event.metaKey || event.ctrlKey) {
          // User wants a newline. Insert a hard-break and stop propagation so
          // we don't also create a new paragraph.
          event.preventDefault();
          view.dispatch(
            view.state.tr.replaceSelectionWith(view.state.schema.nodes.hardBreak.create()),
          );
          return true;
        }
        if (event.shiftKey) {
          // Preserve the conventional Shift+Enter soft break.
          return false;
        }
        // Plain Enter — submit.
        event.preventDefault();
        submitOnEnterRef.current();
        return true;
      },
      // When the clipboard's plain-text payload looks like markdown source,
      // convert it via tiptapBridge before pasting. This applies even when
      // the clipboard also contains HTML (most rich-text sources do), since
      // the markdown-looking text is usually what the user actually wants.
      // Without this, pasted markdown shows up as literal "# Heading" text
      // instead of becoming a real heading.
      handlePaste: (view, event) => {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;

        // An image, video or audio clip copied in Squisq: in its own document
        // the same reference, elsewhere a stored copy of its file. Before the
        // image-file rule, which would store the copy's PNG a second time.
        if (pasteCopiedMedia(view, clipboard, mediaProviderRef.current, bumpMediaRevision)) {
          event.preventDefault();
          return true;
        }

        // Image files in the clipboard → upload via MediaProvider and insert
        const imageFiles = filesFromClipboard(clipboard);
        if (imageFiles.length > 0 && mediaProviderRef.current) {
          event.preventDefault();
          uploadAndInsertImages(view, imageFiles, mediaProviderRef.current, bumpMediaRevision);
          return true;
        }

        const text = clipboard.getData('text/plain');
        if (!text) return false;

        // A provider's embed code (`<iframe src="…youtube.com/embed/…">`) →
        // the link paragraph VideoEmbedExtension plays, not literal HTML.
        if (pasteVideoEmbedCode(view, text)) {
          event.preventDefault();
          return true;
        }

        // Raw SVG markup → a ```svg fence (an SVG island), not a paragraph
        // of literal tags. Inside a code block, a paste stays text.
        if (!view.state.selection.$from.parent.type.spec.code && shouldPasteAsSvgFence(text)) {
          const codeBlockType = view.state.schema.nodes.codeBlock;
          if (codeBlockType) {
            event.preventDefault();
            view.dispatch(
              view.state.tr.replaceSelectionWith(
                codeBlockType.create({ language: 'svg' }, view.state.schema.text(text.trim())),
              ),
            );
            return true;
          }
        }

        // Bare (unfenced) ASCII diagram art → verbatim into a fresh code
        // block, which AsciiDiagramExtension turns into an interactive
        // canvas. Must run BEFORE the markdown branch: `| x |` art rows
        // false-positive as GFM table rows and would be mangled.
        if (shouldPasteAsAsciiFence(text)) {
          const codeBlockType = view.state.schema.nodes.codeBlock;
          if (codeBlockType) {
            event.preventDefault();
            // Tag the fence `diagram` so its identity survives a later
            // flatten → markdown → re-import round-trip (the language class
            // round-trips; fence meta does not).
            view.dispatch(
              view.state.tr.replaceSelectionWith(
                codeBlockType.create({ language: 'diagram' }, view.state.schema.text(text)),
              ),
            );
            return true;
          }
        }

        // Bare (unfenced) marker rails → an explicit timeline code block.
        // Run before the tree gate because timeline callout elbows can look
        // like nested tree connectors to a deliberately lenient parser.
        if (shouldPasteAsTimelineFence(text)) {
          const codeBlockType = view.state.schema.nodes.codeBlock;
          if (codeBlockType) {
            event.preventDefault();
            view.dispatch(
              view.state.tr.replaceSelectionWith(
                codeBlockType.create({ language: 'timeline' }, view.state.schema.text(text)),
              ),
            );
            return true;
          }
        }

        // Bare (unfenced) ASCII tree art → a fresh code block that the
        // TreeViewExtension turns into an outline. After the diagram gate,
        // before markdown (the `├──` lines must not be mangled as prose).
        if (shouldPasteAsTreeFence(text)) {
          const codeBlockType = view.state.schema.nodes.codeBlock;
          if (codeBlockType) {
            event.preventDefault();
            // Tag the fence `tree` so its identity survives round-trips.
            view.dispatch(
              view.state.tr.replaceSelectionWith(
                codeBlockType.create({ language: 'tree' }, view.state.schema.text(text)),
              ),
            );
            return true;
          }
        }

        // A copy out of a ProseMirror editor, this one included, carries its
        // exact structure in the HTML flavor. Its plain text marks list items
        // ("- item"), which would read as markdown and drop the copied marks.
        if (clipboard.getData('text/html').includes('data-pm-slice')) return false;
        if (!looksLikeMarkdown(text)) return false;
        const html = markdownToTiptap(text);
        if (!html) return false;
        event.preventDefault();
        view.pasteHTML(html);
        return true;
      },
      // When image, video or audio files are dropped onto the editor, upload
      // them via the MediaProvider and insert image nodes / players
      // referencing the relative paths. Drags from the MediaBin can also
      // insert existing image, video, audio, or generic-file references
      // without uploading them again. Falls through to default handling for
      // other drops or when no MediaProvider is available.
      handleDrop: (view, event, _slice, moved) => {
        const dt = event.dataTransfer;
        if (!dt) return false;

        // Internal node move (the user dragged an existing node within
        // the document). ProseMirror's `moved` flag is true in this
        // case; let it handle the reposition natively so width/height
        // attributes are preserved and the source node is removed.
        // Without this short-circuit, the browser also exposes the
        // dragged `<img>` as a virtual file in `dataTransfer`, so the
        // upload-and-insert path below would fire — producing a
        // dimension-less duplicate next to the original.
        if (moved) return false;

        return insertDroppedMedia(
          view,
          event,
          { left: event.clientX, top: event.clientY },
          mediaProviderRef.current,
          bumpMediaRevision,
        );
      },
    },
  });

  // The tray holds the document's opening media. Block and timeline layouts
  // show one block at a time, so only the block that media lives in gets the
  // tray — elsewhere, and before this, a narration annotation read as raw
  // `{[audio …]}` text on the first card.
  const leadingMarkdown =
    layoutMode !== 'document' && activeBlockKey === 1 && activeBlockStartLine !== null
      ? markdownSource.slice(
          frontmatterEndOffset(markdownSource),
          lineToOffset(markdownSource, activeBlockStartLine),
        )
      : '';
  const schema = editor?.schema;
  const documentTrayEnabled = useMemo(() => {
    if (layoutMode === 'document') return true;
    return schema
      ? blockShowsDocumentTray(activeBlockKey, leadingMarkdown, schema)
      : activeBlockKey === 0;
  }, [layoutMode, activeBlockKey, leadingMarkdown, schema]);
  // Read when a queued source apply runs, so the setting lands in the same
  // transaction as the block it belongs to.
  const documentTrayEnabledRef = useRef(documentTrayEnabled);
  documentTrayEnabledRef.current = documentTrayEnabled;

  // Index updates can finish after the caret's first lookup. Notify the
  // suggestion plugin even when the document and selection have not changed.
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled && editor && !editor.isDestroyed)
        editor.view.dispatch(editor.state.tr.setMeta('wikiSupportChanged', true));
    });
    return () => {
      cancelled = true;
    };
  }, [editor, wikiLinks]);

  // Register / unregister the Tiptap editor instance with the shared context
  useEffect(() => {
    if (editor) {
      setTiptapEditor(editor);
    }
    return () => setTiptapEditor(null);
  }, [editor, setTiptapEditor]);

  useEffect(() => {
    if (!editor) return;
    const syncPlaceholders = () => {
      syncAccessoryFileLinkPlaceholders(editor.view.dom, accessoryPaths);
    };
    syncPlaceholders();
    editor.on('update', syncPlaceholders);
    return () => {
      editor.off('update', syncPlaceholders);
    };
  }, [accessoryPaths, editor]);

  // Tiptap reads `editable` only at creation; mirror later changes via
  // setEditable so flipping readOnly from the host takes effect without
  // remounting the editor. A failed source load pauses editing the same way.
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(!readOnly && !syncFailed);
  }, [editor, readOnly, syncFailed]);

  // ── Template badge → popover ─────────────────────────────────────
  // The HeadingWithTemplate extension renders an inert `.squisq-template-badge`
  // span inside templated headings. We delegate clicks at the container
  // level so we can locate the heading position and open the gallery
  // anchored at that badge.
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [badgeMenu, setBadgeMenu] = useState<{
    rect: DOMRect;
    template: string;
    headingPos: number;
    headingIndex: number;
  } | null>(null);
  const [propsMenu, setPropsMenu] = useState<{
    rect: DOMRect;
    headingPos: number;
    blockAttrs: string | null;
    templateParams: string | null;
  } | null>(null);

  const keyboardBadge = useRef<{ headingPos: number; selector: string } | null>(null);
  const closeBadgeMenu = useCallback(() => {
    setBadgeMenu(null);
    setPropsMenu(null);
    const opener = keyboardBadge.current;
    keyboardBadge.current = null;
    // The portaled gallery moves focus into its search field. Restore the
    // document's preserved ProseMirror selection after React has unmounted the
    // dialog, so the caret resumes blinking where the author left it.
    requestAnimationFrame(() => {
      if (!editor || editor.isDestroyed) return;
      // Changing a block type or property can replace the entire heading.
      const heading = opener && editor.view.nodeDOM(opener.headingPos);
      const button =
        heading instanceof HTMLElement && opener
          ? heading.querySelector<HTMLElement>(opener.selector)
          : null;
      if (button) {
        revealHeadingAction(button);
        button.focus({ preventScroll: true });
      } else {
        editor.commands.focus();
      }
    });
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const root = containerRef.current;
    if (!root) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const propsBadge = target.closest('.squisq-props-badge') as HTMLElement | null;
      const templateBadge = target.closest('.squisq-template-badge') as HTMLElement | null;
      // A summary's chip only names it; there is nothing to choose.
      if (templateBadge?.classList.contains('squisq-template-badge--accessory')) return;
      const badge = propsBadge ?? templateBadge;
      if (!badge || !root.contains(badge)) return;
      e.preventDefault();
      e.stopPropagation();
      // Find the parent heading element and resolve its document position.
      const headingEl = badge.closest('h1,h2,h3,h4,h5,h6') as HTMLElement | null;
      if (!headingEl) return;
      let pos: number | null = null;
      try {
        pos = editor.view.posAtDOM(headingEl, 0);
      } catch {
        pos = null;
      }
      if (pos == null) return;
      // posAtDOM returns the position *inside* the heading; subtract 1
      // to land on the heading node itself so setNodeMarkup targets it.
      const headingPos = Math.max(0, pos - 1);
      const node = editor.state.doc.nodeAt(headingPos);
      if (!node || node.type.name !== 'heading') return;

      keyboardBadge.current =
        e.detail === 0
          ? { headingPos, selector: propsBadge ? '.squisq-props-badge' : '.squisq-template-badge' }
          : null;
      // Block-properties badge → open the properties palette.
      if (propsBadge) {
        setBadgeMenu(null);
        setPropsMenu({
          rect: badge.getBoundingClientRect(),
          headingPos,
          blockAttrs: (node.attrs.dataBlockAttrs as string | null) ?? null,
          templateParams: (node.attrs.dataTemplateParams as string | null) ?? null,
        });
        return;
      }

      // Template badge → open the template gallery. Count how many headings
      // precede this one so the markdown-source slice helper can locate the
      // matching heading by index.
      let headingIndex = 0;
      let count = 0;
      editor.state.doc.descendants((n, p) => {
        if (n.type.name !== 'heading') return;
        if (p === headingPos) {
          headingIndex = count;
          return false;
        }
        count++;
      });
      setPropsMenu(null);
      setBadgeMenu({
        rect: badge.getBoundingClientRect(),
        template: (node.attrs.dataTemplate as string | null) ?? '',
        headingPos,
        headingIndex,
      });
    };
    // Preserve the selection for pointer users. Activation goes through click
    // so the keyboard and assistive technology use the same path.
    const preserveSelection = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(HEADING_ACTION))
        event.preventDefault();
    };
    const onBlur = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof HTMLElement && root.contains(next) && next.matches(HEADING_ACTION))
        revealHeadingAction(next);
    };
    root.addEventListener('blur', onBlur, true);
    root.addEventListener('mousedown', preserveSelection);
    root.addEventListener('click', onClick);
    return () => {
      root.removeEventListener('blur', onBlur, true);
      root.removeEventListener('mousedown', preserveSelection);
      root.removeEventListener('click', onClick);
    };
  }, [editor]);

  // Sync external changes into Tiptap. `editorSource` also changes when the
  // user navigates to a different block in block-at-a-time mode, so this same
  // path reloads the card with the newly selected block's slice.
  useEffect(() => {
    if (!editor) return;
    const previousLayout = sourceLayoutRef.current;
    const layoutChanged = previousLayout !== layoutMode;
    sourceLayoutRef.current = layoutMode;
    // Rebound (see `binding`): start a fresh history once the new text is in
    // place. The load is a step of its own, so this runs after it, never
    // before. When the text is unchanged nothing loads, and it runs at once.
    const startHistoryIfRebound = () => {
      if (boundRef.current === binding || editor.isDestroyed) return;
      boundRef.current = binding;
      resetUndoHistory(editor.view);
    };
    const pendingIndex = pendingLocalSourcesRef.current.lastIndexOf(editorSource);
    if (pendingIndex >= 0) {
      // This state value came from Tiptap itself. Drop it and every older
      // emission; any later entries still describe edits React has not
      // committed yet, so keep lastSourceRef pointing at the newest one.
      pendingLocalSourcesRef.current.splice(0, pendingIndex + 1);
      if (pendingLocalSourcesRef.current.length === 0) {
        lastSourceRef.current = editorSource;
      }
      startHistoryIfRebound();
      return;
    }
    if (editorSource === lastSourceRef.current) {
      startHistoryIfRebound();
      return;
    }
    // In block/timeline mode `setEditorSource` normalizes the slice's trailing
    // whitespace (a `\n\n` before the next block) before splicing, so the
    // re-extracted `editorSource` differs from what we just emitted by trailing
    // whitespace only. Re-setting content for that would reset the caret to the
    // end on every keystroke — so only reload when the body actually changed.
    if (editorSource.replace(/\s+$/, '') === lastSourceRef.current.replace(/\s+$/, '')) {
      lastSourceRef.current = editorSource;
      startHistoryIfRebound();
      return;
    }
    // Apply outside React's commit. Content that creates a React node view
    // (image, audio, video) makes Tiptap's renderer call flushSync, which React
    // refuses inside an effect ("flushSync was called from inside a lifecycle
    // method") and so cannot render the view with the document. A microtask
    // runs before the next browser event and before paint.
    const applyExternalSource = (target: NonNullable<typeof editor>): void => {
      isExternalUpdate.current = true;
      try {
        const { body, frontmatter } = stripFrontmatter(editorSource);
        pendingLocalSourcesRef.current = [];
        frontmatterRef.current = frontmatter;
        loadedSourceRef.current = { body, baseline: null };
        // Re-detect the wrap convention on every external ingest (echoes of our
        // own writes were dropped above, so a manual Wrap/Unwrap transform or a
        // Source-view edit updates the convention we persist with).
        let displayBody = body;
        if (wrapPolicyEnabled) {
          const ingest = ingestForWrite(body);
          wrapStateRef.current = ingest.state;
          displayBody = ingest.displayBody;
        } else {
          wrapStateRef.current = null;
        }
        const content = markdownToTiptap(displayBody);
        // Frontmatter belongs to the whole document, not the selected slice.
        // Changing a root-node attribute makes ProseMirror rebuild every node
        // view, even with a minimal content diff. Keep it stable in scoped
        // layouts; onUpdate emits only the bound channel's frontmatter there.
        const storedFrontmatter =
          layoutMode === 'document'
            ? frontmatter
            : String(target.state.doc.attrs.sourceFrontmatter ?? '');
        // Whether this block shows the tray changes with the block itself; set
        // it in the same transaction so a clip never mounts as a player, or
        // shows its annotation text, between the two.
        const trayEnabled = documentTrayEnabledRef.current;
        const withTraySetting = (tr: Transaction) => tr.setMeta(DOCUMENT_TRAY_KEY, trayEnabled);
        if (layoutMode === 'document' || layoutChanged) {
          // Replace only what changed: unchanged nodes keep their widgets, the
          // caret and scroll survive, and the update is one undo step.
          // Entering a block/timeline layout also keeps the active block's media
          // mounted instead of restarting it when the surrounding blocks leave.
          replaceDocumentMinimal(target, content, storedFrontmatter, withTraySetting);
        } else {
          // Navigation within block/timeline layouts swaps in another block's
          // slice; a diff against the previous block gains nothing.
          target
            .chain()
            .setContent(content)
            .command(({ tr }) => {
              tr.setDocAttribute('sourceFrontmatter', storedFrontmatter);
              withTraySetting(tr);
              return true;
            })
            .run();
        }
        // A minimal replace with nothing to change dispatches nothing.
        syncDocumentTray(target.view, trayEnabled);
        lastSourceRef.current = editorSource;
        if (syncFailedRef.current) {
          // Editing resumes through the editable sync effect.
          syncFailedRef.current = false;
          setSyncFailed(false);
        }
      } catch (error: unknown) {
        // Tiptap still shows the previous source (or part of it), so an edit
        // now would be written over the new one. Pause editing at once, before
        // the next keystroke, rather than let typing land nowhere or in the
        // wrong place. The next source to load resumes it.
        syncFailedRef.current = true;
        if (!target.isDestroyed) target.setEditable(false, false);
        setSyncFailed(true);
        console.error('Write view could not load the document:', error);
      } finally {
        isExternalUpdate.current = false;
      }
      startHistoryIfRebound();
    };

    // Apply outside React's commit. Content that creates a React node view
    // (image, audio, video) makes Tiptap's renderer call flushSync, which React
    // refuses inside an effect ("flushSync was called from inside a lifecycle
    // method") and so cannot render the view with the document. A microtask
    // runs before the next browser event and before paint.
    externalApplyPendingRef.current = true;
    let settled = false;
    queueMicrotask(() => {
      if (settled) return;
      settled = true;
      externalApplyPendingRef.current = false;
      if (!editor.isDestroyed) applyExternalSource(editor);
    });
    return () => {
      if (settled) return;
      // Superseded before it ran: the next run compares against the state this
      // one never applied, including the layout it would have changed from.
      settled = true;
      externalApplyPendingRef.current = false;
      sourceLayoutRef.current = previousLayout;
    };
  }, [editorSource, editor, wrapPolicyEnabled, layoutMode, binding]);

  // Match the WYSIWYG editor's appearance to the active Squisq theme when one
  // is set in frontmatter or picked in the preview dropdown. The block-props
  // affordance always carries the theme's primary as UI accent (like the
  // outline); document-content inheritance is driven by the View menu setting:
  //   - 'none'         → don't inherit anything
  //   - 'fonts'        → body + heading fonts only (historical default)
  //   - 'fonts-colors' → fonts plus the theme's canvas / text colors
  // Pushed as CSS custom properties on the container so the stylesheet
  // can pick them up (with sensible fallbacks for hosts that don't have
  // a PreviewSettingsProvider in scope).
  const badgePreviewSource = useMemo(() => {
    if (!badgeMenu) return undefined;
    try {
      const previewDoc = markdownToDoc(parseMarkdown(editorSource), { autoTemplates: false });
      const block = flattenBlocks(previewDoc.blocks)[badgeMenu.headingIndex];
      if (!block) return undefined;
      return {
        block,
        theme: previewSettings?.activeTheme ?? DEFAULT_THEME,
        viewport: previewSettings?.activeViewport ?? VIEWPORT_PRESETS.landscape,
        basePath: '/',
        mediaProvider,
        customTemplates: docTemplates,
      };
    } catch {
      return undefined;
    }
  }, [
    badgeMenu,
    docTemplates,
    editorSource,
    mediaProvider,
    previewSettings?.activeTheme,
    previewSettings?.activeViewport,
  ]);
  const themeStyle = useMemo<CSSProperties>(() => {
    if (!activeTheme) return {};
    const out: Record<string, string> = {
      '--squisq-block-props-accent': activeTheme.colors.primary,
    };
    if (themeInheritance === 'none') return out as CSSProperties;
    Object.assign(out, {
      '--squisq-theme-body-font': resolveFontFamily(
        activeTheme.typography.bodyFont,
        FONT_FALLBACKS.sans,
      ),
      '--squisq-theme-title-font': resolveFontFamily(
        activeTheme.typography.titleFont,
        FONT_FALLBACKS.sans,
      ),
    });
    if (themeInheritance === 'fonts-colors') {
      const colors = activeTheme.colors;
      out['--squisq-theme-bg'] = colors.background;
      // backgroundLight gives a subtle on-canvas surface for inline emphasis
      // (inline `code`, code blocks). Themes always define it.
      out['--squisq-theme-bg-muted'] = colors.backgroundLight;
      out['--squisq-theme-text'] = colors.text;
      out['--squisq-theme-text-muted'] = colors.textMuted;
      out['--squisq-theme-primary'] = colors.primary;
      for (const [kind, color] of Object.entries(alertAccents(activeTheme)))
        out[`--squisq-theme-alert-${kind}`] = color;
    }
    return out as CSSProperties;
  }, [activeTheme, themeInheritance]);

  // For setting changes no source apply carries (a layout switch that shows
  // the same text). Queued after any apply from this commit, which already
  // set it, and outside the commit for the same flushSync reason as that apply.
  useEffect(() => {
    if (!editor) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled && !editor.isDestroyed)
        syncDocumentTray(editor.view, documentTrayEnabledRef.current);
    });
    return () => {
      cancelled = true;
    };
  }, [editor, documentTrayEnabled]);

  // A drop on the desk beside the page never reaches ProseMirror. Take it at
  // the nearest point of the page rather than letting it vanish.
  const handleDeskDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || readOnly || !editor || editor.isDestroyed) return;
      const { view } = editor;
      // A drag out of the document itself also carries its image as a file.
      if (view.dragging || view.dom.contains(event.target as Node)) return;
      const page = view.dom.getBoundingClientRect();
      insertDroppedMedia(
        view,
        event.nativeEvent,
        {
          left: Math.min(Math.max(event.clientX, page.left + 1), page.right - 1),
          top: Math.min(Math.max(event.clientY, page.top + 1), page.bottom - 1),
        },
        mediaProviderRef.current,
        bumpMediaRevision,
      );
    },
    [bumpMediaRevision, editor, readOnly],
  );

  return (
    <CustomTemplateProvider docTemplates={docTemplates} onDocTemplatesChange={onDocTemplatesChange}>
      <div
        className={`squisq-wysiwyg-container${className ? ` ${className}` : ''}`}
        style={{
          width: '100%',
          height: '100%',
          overflow: 'auto',
          ...themeStyle,
          ...writeCanvasSettingsStyle(writeCanvasSettings),
        }}
        data-testid="wysiwyg-container"
        data-block-tags={BLOCK_TAG_DATA_VALUES[blockTagVisibility]}
        data-theme-inheritance={themeInheritance}
        ref={containerRef}
        onDrop={handleDeskDrop}
      >
        {/* Shown whenever the tray plugin holds clips, the same state that hides their source. */}
        {syncFailed && (
          <p className="squisq-wysiwyg-sync-error" role="alert">
            Write couldn&rsquo;t show this part of the document, so editing here is paused to keep
            your text safe. You can still edit it in Source.
          </p>
        )}
        {editor && <DocumentTray editor={editor} />}
        <EditorContent editor={editor} style={{ height: '100%' }} />
        {badgeMenu && (
          <TemplateBadgePopover
            anchorRect={badgeMenu.rect}
            value={badgeMenu.template}
            colorScheme={colorScheme}
            recommended={(() => {
              // `headingIndex` is counted within the mounted Tiptap doc, which
              // reflects `editorSource` — the active block's slice in block
              // mode, the full document otherwise.
              const slice = findBlockSliceByHeadingIndex(editorSource, badgeMenu.headingIndex);
              return slice ? recommendTemplatesForSlice(slice, TEMPLATE_NAMES) : undefined;
            })()}
            previewSource={badgePreviewSource}
            onOpenDesigner={() => {
              setBadgeMenu(null);
              setDesignerState({});
            }}
            onChange={(name) => {
              if (!editor) return;
              const tr = editor.state.tr.setNodeMarkup(badgeMenu.headingPos, undefined, {
                ...editor.state.doc.nodeAt(badgeMenu.headingPos)?.attrs,
                dataTemplate: name === '' ? null : name,
              });
              editor.view.dispatch(tr);
            }}
            onClose={closeBadgeMenu}
          />
        )}
        {propsMenu && (
          <BlockPropertiesPopover
            anchorRect={propsMenu.rect}
            blockAttrs={propsMenu.blockAttrs}
            templateParams={propsMenu.templateParams}
            colorScheme={colorScheme}
            accentColor={activeTheme?.colors.primary}
            onChange={(nextInner) => {
              if (!editor) return;
              const current = editor.state.doc.nodeAt(propsMenu.headingPos);
              if (!current || current.type.name !== 'heading') return;
              const tr = editor.state.tr.setNodeMarkup(propsMenu.headingPos, undefined, {
                ...current.attrs,
                dataBlockAttrs: nextInner,
              });
              editor.view.dispatch(tr);
            }}
            onAnnotationChange={(next) => {
              if (!editor) return;
              const current = editor.state.doc.nodeAt(propsMenu.headingPos);
              if (!current || current.type.name !== 'heading') return;
              const tr = editor.state.tr.setNodeMarkup(propsMenu.headingPos, undefined, {
                ...current.attrs,
                dataBlockAttrs: next.blockAttrsInner,
                dataTemplateParams: next.templateParams,
              });
              editor.view.dispatch(tr);
            }}
            onClose={keyboardBadge.current ? closeBadgeMenu : () => setPropsMenu(null)}
          />
        )}
        {designerState && (
          <TemplateDesigner
            initial={designerState.initial}
            onSave={handleDesignerSave}
            onClose={() => setDesignerState(null)}
            mediaProvider={mediaProvider}
            colorScheme={colorScheme}
          />
        )}
      </div>
    </CustomTemplateProvider>
  );
}

// ── Image drop / paste helpers ─────────────────────────────────────

/** Extension-based fallback when a dragged file has no `type` set (rare
 *  but happens when sources omit the MIME — e.g. some screenshot tools). */
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i;

function looksLikeImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(file.name);
}

/** Extract File objects from a DataTransfer (drop event). Reads from both
 *  `dt.files` and `dt.items`; some drag sources (cross-tab drags, certain
 *  native apps) populate only one of the two. */
function filesFromDataTransfer(dt: DataTransfer): File[] {
  const files: File[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < dt.files.length; i++) {
    const file = dt.files[i];
    files.push(file);
    seen.add(`${file.name}|${file.size}`);
  }

  if (dt.items) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (!file) continue;
      const key = `${file.name}|${file.size}`;
      if (seen.has(key)) continue;
      files.push(file);
      seen.add(key);
    }
  }

  return files;
}

/** Extract image File objects from a clipboard's items (paste event). */
function filesFromClipboard(clipboard: DataTransfer): File[] {
  const files: File[] = [];
  // clipboardData.items is the most reliable source for pasted images
  if (clipboard.items) {
    for (let i = 0; i < clipboard.items.length; i++) {
      const item = clipboard.items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
  }
  return files;
}

/** Insert an image node at the current selection using the schema image type. */
function insertImageNode(view: MediaMutationView, src: string, alt: string): void {
  const { schema } = view.state;
  const imageType = schema.nodes.image;
  if (!imageType) return;
  const node = imageType.create({ src, alt });
  const tr = view.state.tr.replaceSelectionWith(node);
  view.dispatch(tr);
}

/** Insert an existing Files-panel entry using its native editable node type. */
function insertExistingMediaReference(
  view: MediaMutationView,
  payload: SquisqMediaDragPayload,
): boolean {
  const spec = squisqMediaNode(payload);
  if (spec?.type === 'image') {
    insertImageNode(view, spec.attrs.src, spec.attrs.alt);
    return true;
  }

  const { state } = view;
  if (spec) {
    const nodeType = state.schema.nodes[spec.type];
    if (!nodeType) return false;
    insertTopLevelNodes(view, [nodeType.create(spec.attrs)]);
    return true;
  }

  const linkType = state.schema.marks.link;
  if (!linkType) return false;
  const label = payload.alt || payload.name;
  const node = state.schema.text(label, [linkType.create({ href: payload.name })]);
  view.dispatch(state.tr.replaceSelectionWith(node).scrollIntoView());
  return true;
}

/** Move the selection to the document position under the given viewport point. */
function moveSelectionToPoint(view: ProseMirrorView, point: { left: number; top: number }): void {
  const coords = view.posAtCoords(point);
  if (!coords) return;
  const tr = view.state.tr.setSelection(Selection.near(view.state.doc.resolve(coords.pos)));
  view.dispatch(tr);
}

/**
 * Insert what a drop carries at `point`: a Files-panel entry by reference, or
 * dropped images, video and audio uploaded through `mediaProvider`. False —
 * leaving the drop to the browser / ProseMirror — when it carries neither or
 * nothing can store the files.
 */
function insertDroppedMedia(
  view: ProseMirrorView,
  event: DragEvent,
  point: { left: number; top: number },
  mediaProvider: MediaProvider | null,
  onMediaUploaded: () => void,
): boolean {
  const dt = event.dataTransfer;
  if (!dt) return false;

  // In-app drag from the MediaBin — insert without uploading
  const squisqRaw = dt.getData(SQUISQ_MEDIA_MIME);
  if (squisqRaw) {
    const payload = parseSquisqMediaPayload(squisqRaw);
    if (payload) {
      event.preventDefault();
      moveSelectionToPoint(view, point);
      return insertExistingMediaReference(view, payload);
    }
  }

  const droppedFiles = filesFromDataTransfer(dt);
  const imageFiles = droppedFiles.filter(looksLikeImageFile);
  const playerFiles = droppedFiles.filter(isPlayableMediaFile);
  if (imageFiles.length === 0 && playerFiles.length === 0) {
    // Nothing media-like in the drop. Let the browser / ProseMirror
    // handle it (links, text, etc.). Log enough to debug if the user
    // expected this to be a media drop — Windows/browser combos
    // sometimes deliver image drags without a usable File payload.
    if (dt.files.length > 0 || dt.items.length > 0) {
      console.warn(
        '[squisq-editor] Drop received with no recognizable image, video or audio File. Types:',
        Array.from(dt.types ?? []),
        'files:',
        Array.from(dt.files).map((f) => `${f.name} (${f.type || 'no-type'})`),
      );
    }
    return false;
  }
  if (!mediaProvider) {
    console.warn(
      '[squisq-editor] Media drop received but no MediaProvider is wired up; cannot persist the file. Pass `mediaProvider` to EditorShell / EditorProvider.',
    );
    return false;
  }

  event.preventDefault();
  moveSelectionToPoint(view, point);
  if (imageFiles.length > 0) {
    uploadAndInsertImages(view, imageFiles, mediaProvider, onMediaUploaded);
  }
  if (playerFiles.length > 0) {
    void uploadAndInsertMediaPlayers(view, playerFiles, mediaProvider, onMediaUploaded);
  }
  return true;
}

/**
 * Hook to access the Tiptap editor instance for toolbar commands.
 * The WysiwygEditor must be mounted as a sibling or descendant.
 */
// eslint-disable-next-line react-refresh/only-export-components
export { useEditor as useTiptapEditor } from '@tiptap/react';
