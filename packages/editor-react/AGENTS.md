<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# @bendyline/squisq-editor-react

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `@bendyline/squisq-editor-react` — React editor shell (Monaco raw, Tiptap WYSIWYG with Monaco code-fence insets, block preview, toolbar, theme/template pickers, version history, ASCII + Mermaid diagram editors, image editor, JsonEditor) + browser-based audio/camera/screen recording (MediaRecorder + getUserMedia + getDisplayMedia, persists into a `ContentContainer`) + dictation against a host-injected speech recognizer (`speechInput` capability, `/speech` entry)

## Source map

```
editor-react/           # @bendyline/squisq-editor-react
  src/
    EditorShell.tsx     # Top-level editor component (layout, keyboard shortcuts, theming)
    EditorContext.tsx   # State management (markdown, parsed doc, mention/link providers,
                        #   versioning hooks, debounced parse pipeline)
    shellMediaProvider.ts # The media provider the shell hands out (listing only when read-only)
    RawEditor.tsx       # Monaco code editor
    WysiwygEditor.tsx   # Tiptap rich text editor
    PreviewPanel.tsx    # Rendered block preview via DocPlayer (thin shell)
    buildPreviewDoc.ts  # Re-export shim — the projection itself lives in core
                        #   (core/doc/buildPreviewDoc.ts) so exporters can reach it
    Toolbar.tsx         # Formatting toolbar (bold, italic, headings, lists, tables, icons, etc.)
    PreviewControls.tsx # Preview settings provider + toolbar controls
    ViewMenu.tsx        # The toolbar's one view control: a button naming the active
                        #   view (icon + name + ▾; no tabs) opening a three-column menu —
                        #   Navigation (host `viewMenuNavigation`, then Outline), every Edit
                        #   and Use view, and Panes (block previews / status bar / block
                        #   tags / proofing). toolbar/viewChoices.ts gates what it lists
                        #   and the Mod+Shift+1/2/3 shortcuts alike. hostViews.ts = the
                        #   host's own Use views (drawn by UseMode.tsx's UseView); which
                        #   one shows is PreviewSettings'
                        #   `activeHostView`. `allowBlockTools={false}` (EditorContext)
                        #   leaves out every view and control about blocks or slides:
                        #   a new one has to ask for it too
    toolbar/editingTools.ts # Ids of the formatting buttons and Insert entries; a host
                        #   can name the ones to offer (`editingTools`). A new one that
                        #   few documents need goes into ON_REQUEST
    pageBreak/          # `::page-break` in the Write view: a line across the page
    TransformMenu.tsx   # Toolbar popover applying core's markdown source transforms
                        #   (unwrap/wrap/cleanup/condense) + detected wrap-state readout; Source view
                        #   applies via minimal Monaco executeEdits between undo stops
    wrapPolicy.ts       # Pure "unwrap in Write view, persist with wrapping" helpers
                        #   (ingestForWrite/persistFromWrite) used by WysiwygEditor
    sourcePreservation.ts # Pure "re-serialize only what changed" for Write-view saves
                        #   (createSourceBaseline/preserveSource): untouched regions keep
                        #   their original bytes; used by WysiwygEditor after persistFromWrite
    proofing/           # Grammar/spellcheck: ProofingProvider contract + harper.js adapter
                        #   (optional peer, dynamic import), useProofing orchestration
                        #   (per-view lint passes, 450ms debounce, single-flight), Tiptap +
                        #   Monaco squiggle decorations, right-click suggestions menu,
                        #   findings panel, StatusBar segment; host guide: docs/proofing.md
    review/             # Review pipeline: ReviewProvider runner, decorations, panel and the
                        #   adapter that runs a ProofingProvider in it; docs/review.md
    speech/             # Dictation over the host-injected `speechInput` capability:
                        #   SpeechInputProvider contract + resolver (types.ts), the
                        #   controller inside EditorProvider (useDictationController →
                        #   context `dictation`), DictationButton (toolbar mic + 12-bar
                        #   meter), literal insertion (one undo step per phrase), the
                        #   interim caret widget (DictationExtension / Monaco after-text),
                        #   and the LAZY engine (dictationSession → progressive takes,
                        #   adaptive RMS gate, 16 kHz WAV — ported from Gezel); host
                        #   guide: docs/speech-input.md
    ViewSwitcher.tsx    # Tab-style mode switcher
    StatusBar.tsx       # Bottom status bar: doc counts | the active view's own status and
                        #   controls, CENTERED (clear of phone corners) | errors + host slot.
                        #   statusBar/ = the view region views portal into (Slideshow's slide
                        #   nav via DocPlayer `renderSlideshowControls`; Video via
                        #   `renderPlaybackControls` + DocControlsCompact; Narrate's toolbar
                        #   row via TeleprompterView `toolbarTarget`; Flashcards via
                        #   FlashcardView `renderControls`; Blocks/Timeline block nav via
                        #   BlockCardView `navTarget`); no bar → in-place controls
    TemplatePicker.tsx  # Template selection UI. templateContentPreviewResolver.ts previews
                        #   each type with the block's own body: one the body cannot fill, or
                        #   that would draw as something else, is listed under Needs
                        #   Additional Content with the reason as a sentence
    blockSlice.ts       # A block's heading and body for core's recommendations; pass both,
                        #   because the heading decides many of them
    headingPairs.ts     # Which heading of the Write view is which in the parsed source. Never
                        #   count headings to tell: the two do not always count alike
    ThemePicker.tsx     # Theme selection UI
    ThemeCustomizerPanel.tsx # Theme designer popover: seeds, fonts and presets (customThemes/)
    customThemes/       # Custom themes: the provider, the browser's library and the docked
                        #   designer (CustomThemeDialog), which PreviewControls loads with
                        #   lazy(): never import it, or re-export it, as a value elsewhere
    DocumentSettingsDialog.tsx # Frontmatter + doc-level settings (+ Properties section)
    FrontmatterPropertiesGrid.tsx # Name/value rows for the doc's own frontmatter keys
    frontmatterProperties.ts # Pure model behind it (read/coerce/validate/plan/apply)
    customDefinitionsFrontmatter.ts # Reads and writes the doc's custom themes and templates in
                        #   the live source; every writer goes through it, because entries it
                        #   can't read are kept
    EmojiPicker.tsx     # Emoji insertion (uses emojiData.ts)
    emojiData.ts        # Emoji catalog (pure data)
    LinkDialog.tsx      # Link editor
    OutlinePanel.tsx    # Heading outline / doc structure panel
    MediaBin.tsx        # Asset library panel
    MentionExtension.tsx # @-mention Tiptap extension
    PlainHtmlPreview.tsx # Markdown → static HTML preview (no doc model)
    paper/              # Use › Document for a PAGED document (`hasPages`): paperPages.ts lays it out
                        #   with formats' `layoutPaper`, loaded on first use; PaperSheet.tsx draws
                        #   one page as SVG; printedSheets.ts gives print one sheet per page. Never
                        #   re-measure text here, or the preview and the PDF differ
    DropZoneOverlay.tsx # Drag-and-drop file overlay
    VersionHistoryPanel.tsx # Toolbar popover listing snapshots + revert
    InlinePreviewGutter.tsx # Side gutter showing one mini SVG card per renderable block (Edit views)
    NavigationSheet.tsx # Narrow-editor popover from the right edge: outline + block-preview list (useNavigationSheetSwipe.ts)
    ImageEditor.tsx     # Layered raster authoring surface
    ImageViewer.tsx     # Read-only image viewer (sidecar-aware)
    ImageNodeView.tsx   # Tiptap node view for inline images
    mediaClipboard.ts   # Cut/Copy/Paste of one image, video or audio clip (Write view + right-click)
    RecorderEntry.tsx   # The recorder dialog wired into the editor; Insert and Files open it
    tiptapBridge.ts     # Bidirectional markdown ↔ Tiptap conversion: blocks (inline text is
                        #   tiptap/inlineMarkdown.ts)
    widgetRoot.ts       # mountWidgetRoot: every decoration widget's isolated React root —
                        #   error boundary (inline fallback, never an uncaught error) +
                        #   microtask-deferred first render / deferred unmount (ProseMirror
                        #   builds and destroys widgets while React may be rendering)
    TemplateAnnotation.ts # Tiptap extension for heading template annotations
    detectMarkdown.ts   # Heuristic markdown-vs-plaintext detector
    fileKind.ts         # resolveFileKind + language detection (markdown/code/image/data)
    dataCard/           # Write-view grid host for data sidecars: DataCardExtension claims
                        #   a paragraph that is entirely one link to a relative csv/tsv/xlsx/
                        #   parquet file (the body link under a {[dataTable src=…]} heading);
                        #   DataCardWidget lazily mounts the REAL virtualized grid
                        #   (@bendyline/squisq-grid-react) under the card's identity strip —
                        #   compact preview card only as the load-failure fallback. Plus
                        #   ingestAdapters (bytes → IngestTable + CSV source conventions +
                        #   XLSX address map/per-cell locks), viewStateBinding (sort/filter ↔
                        #   owning-heading annotation params, PM-undoable, guarded),
                        #   gridSave (saveCsvEdits/saveXlsxEdits: .versions/data/ backup,
                        #   in-place rewrite/patch, fork detection), sharedCells (cards over
                        #   the same cells share a journal, so each repeats the others' edits,
                        #   undos and formulas, and one saves for all). Decoration-only —
                        #   markdown round-trips untouched; reuses the fenceWidgets registry
                        #   (generalized to paragraphs) + containment
    useHeadingLayout.ts # Heading positions in the active editor + scroll to a block
    useMonacoLoader.ts  # Monaco lazy loader
    hooks/              # useFileDrop (HTML5 drag/drop classification)
    imageEditor/        # ImageEditor sub-panels + useImageEditor + reducer + state types
    mediaEdit/          # Media-edit panel (MediaEditModal: audio cleanup, cuts — a waveform
                        #   timeline (CutTimeline) for removing sections, plus pause
                        #   tightening — volume & fades, and video crop tabs; "Save edited
                        #   copy" bakes the recipe into one file), bakeMarkdownMedia (swap
                        #   edited clips for baked files in a source an export cannot apply
                        #   recipes to), draft model,
                        #   target resolution (annotation / <audio>/<video> tag lines; markdown
                        #   links cannot carry a recipe; mediaTargetInEditor tells apart two
                        #   uses of one file in the Write view), entry points (node-view button,
                        #   right-click item), inline processed-audio playback
    jsonEditor/         # <JsonEditor> editable form (text/multiline/richtext, color, slider,
                        #   toggle, chip-bin, card-stack, tabs, …) — uses chooseControl from core
    recorder/           # MediaRecorder UI + helpers (RecorderModal, RecorderButton,
                        #   RecorderPanel, hooks, sources, formats, timingJson,
                        #   documentNarrationInsertion, slidesModePolicy, slides/
                        #   — the deck panel shown opposite the capture controls)
    study/              # Edit › Study cards (LayoutMode 'study'): StudyView → StudyCardManager
                        #   lists sections with their {[flashcard]}/{[quiz]} cards, edits, keeps
                        #   and removes them via core's writeStudyCards (by card key); AI is
                        #   optional — the host lends studyAssistant (studyAssistant.ts), usually
                        #   core's generateStudyCards over its transport. Shares designer/
                        #   (readiness hook, batched save, run controls) with SummaryDesigner.
    summarize/          # Edit › Summaries (LayoutMode 'summary'): SummarizeView chooses the
                        #   `squisq-transform` style — None, the built-ins, or Custom (core's
                        #   `dynamic-slides`, renamed for authors) — then shows the slides it
                        #   makes, or for Custom the built-in SummaryDesigner (lazy chunk):
                        #   slide list/picker, density, per-section layout, hide, wording, all
                        #   saved as made into the document (core's presentationHintsSource:
                        #   `{[summary]}` accessory blocks, `slideLayout=` heading settings
                        #   incl. `feature` — a chart drawn on the slide before it, listed
                        #   unnumbered with its carrier and any fallback reason,
                        #   `squisq-summary-*` keys; legacy `squisq-presentation-hints` read,
                        #   converted on first change). AI is optional: the
                        #   host lends `summarizationAssistant` (summarizationAssistant.ts —
                        #   readiness, suggestSlides, renderReport; suggestSlides is usually
                        #   core's `wordPresentationPlan` over the host's model transport);
                        #   `summarizationDesigner` still replaces the designer outright.
                        #   The Write editor stays mounted, hidden, behind it, so the view's
                        #   frontmatter writes are Write undo steps; caret actions
                        #   (getSelection/replaceSelection/insert*) treat it like Use
    teleprompter/       # Narrate display mode (Use tab): voice-paced TeleprompterView/
                        #   Surface/Controls, useTeleprompter (core narration session on
                        #   AudioWorklet PCM hops — throttle-immune), useMicAnalysis,
                        #   pcmWorklet (inline source → Blob URL), floatingWindow 3-tier
                        #   ladder (document-pip → video-pip canvas → popup) + canvas
                        #   renderer, scrollModel, self-contained TELEPROMPTER_CSS, and
                        #   recording/ (useNarrationRecorder dual-capture, narrationSave
                        #   plan/executor, insertPreamble markdown rewriter)
    alerts/             # `> [!NOTE]` alerts in the Write view: a blockquote with `alert` /
                        #   `alertTitle` attributes (AlertExtension, drawn with core's icons and
                        #   theme accents, plus a type select) and applyAlert, which Insert →
                        #   Alert (toolbar/AlertMenu) runs; `quote` stays the ordinary quote
    asciiDiagram/       # ASCII-fence diagram editing: AsciiDiagramExtension (position-registry
                        #   plugin that hides qualifying code fences and mounts the canvas),
                        #   AsciiDiagramWidget, useAsciiDiagramData, pure ops + command pipeline
                        #   (parse → op → redraw → verify → single-transaction fence rewrite;
                        #   asciiDiagramRedraw.ts retries spread/arranged layouts so an edit
                        #   lands instead of being refused),
                        #   paste gate for bare art
    mermaid/            # Explicit `mermaid`-fence complex-diagram mode: lazy official Mermaid
                        #   renderer (all Mermaid-supported syntaxes), shared source/maximize/
                        #   resize/zoom canvas chrome, strict rendering; fence stays source of truth.
                        #   Canvas edits rewrite the fence text: mermaidSourceOps (flowcharts, over
                        #   mermaidFlowchartStatements) and mermaidSourceAdapters (other grammars,
                        #   over mermaidStatementNames, mermaidGanttTasks and mermaidStatementOrder).
                        #   They touch only statements that name the item, and refuse an edit that
                        #   Mermaid could not draw
    codeSnippet/        # Ordinary explicit-language code fences: Monaco inset editor + language
                        #   catalog used by Insert Code Snippet; fence text/language stay authoritative
    treeview/           # ASCII-tree-fence outline editing (peer to asciiDiagram/):
                        #   TreeViewExtension (same position-registry pattern; box-diagram
                        #   fences excluded), TreeOutlineWidget (add/rename/indent/outdent/
                        #   move/delete/collapse), treeOps, treeViewCommands (reuses
                        #   replaceAsciiFenceText), useTreeViewData, paste gate for bare art
    timeline/           # ASCII-timeline-fence WYSIWYG editing: TimelineViewExtension hides
                        #   qualifying fences and mounts a shared-scale rail canvas; clickable
                        #   dots + add-point affordances feed an event inspector, then pure ops
                        #   re-render/verify/rewrite the canonical `timeline` fence in one undo
    diagram/            # Shared diagram canvas (DiagramCanvas over the Scene engine, types,
                        #   constants, maximize overlay) + diagramCommands.ts, the walk over a
                        #   section's child headings that drawing/layout scene commands use.
                        #   A gesture over several boxes, layers or rows is ONE `batch` command:
                        #   ids derive from labels, so a write renumbers repeated ones.
    tiptap/             # TiptapAudio, TiptapVideo, useResolvedMediaSrc — media node views;
                        #   mediaSourceAttributes (a player's src and its nested <source>s);
                        #   inlineMarkdown (the bridge's inline text, both directions);
                        #   markedInlineCode (StarterKit whose code can be a link or bold too);
                        #   codeFenceSource (fence marker + info-string attrs on codeBlock);
                        #   listDelimiter (the `)` of a `1)` list, and typing one)
    utils/              # dropUtils, normalizeMalformedAssetUrl, unstoredFiles (which files an upload
                        #   could not store; UnstoredFilesNotice shows them)
```

## Exports

`@bendyline/squisq-editor-react` exports most names from the root, plus granular subpath entries (`/monaco`, `/monaco-workers`, `/shell`, `/json-editor`, `/image-editor`, `/recorder`, `/teleprompter`, `/proofing`, `/review`, `/speech`, `/styles`). All of `/review`, nearly all of `/monaco`, and a few names of `/speech` and `/teleprompter` are not in the root:

- Components: EditorShell, RawEditor, WysiwygEditor, PreviewPanel, PlainHtmlPreview, PaperPreview, Toolbar, StatusBar, ViewSwitcher, ViewMenu (the toolbar's one view control — there are no view tabs: a button showing only the active view's icon and name, `aria-label` "View: <name>", `data-active-view`, opening a three-column menu: Navigation (the host's panes from `EditorShell`'s `viewMenuNavigation`, `ViewMenuToggleItem[]`, then the Outline — top to bottom follows the screen left to right), the Edit views (Write, Source, Blocks, Timeline, Summaries, Study cards) and Use views (Slideshow, Flashcards, …), and Panes (Block previews, Status bar, block-tag visibility, the spelling check); the Mod+Shift+1/2/3 shortcuts reach exactly the views it lists (`toolbar/viewChoices.ts`); "Editor styling from theme" lives in Document settings › Editor, applied on Save and never written to the document), TransformMenu (toolbar popover applying core's markdown source transforms — unwrap/wrap-at-width/cleanup/condense — with a detected wrap-state readout; the Toolbar mounts it in the Source view only. Source view applies as minimal Monaco `executeEdits` between undo stops for a single byte-exact undo step, Write view as one `setMarkdownSource` write/one Tiptap history entry, Use view disabled with a hint; takes a pre-apply version snapshot when versioning is enabled), OutlinePanel, PreviewControls (+ PreviewSettingsProvider + PreviewToolbarControls + usePreviewSettings), VersionHistoryPanel, InlinePreviewGutter, ThemePicker, ThemeCustomizerPanel, TemplatePicker, templateLabel, DocumentSettingsDialog, EmojiPicker (+ `PICKER_CATEGORIES`, `ALL_PICKER_ENTRIES`, `searchPickerEntries`), MediaBin, ImageEditor, ImageViewer, TooltipLayer, DropZoneOverlay, RecorderSlidesPanel (+ `buildRecorderSlideDeck` and the `slidesModePolicy` helpers), JsonEditor (editable form for JSON values bound to a Squisq-annotated schema; `richtext` controls are its own small Tiptap field, `EmbeddedRichTextField`)
- Context: EditorProvider, useEditorContext. A control that writes the document checks the context's `readOnly` first (Tiptap commands run even with `editable: false`); `setMarkdownSource` and `replaceAll` never do, because a host loads text through them. In a read-only shell `mediaProvider` is the listing-only wrapper from `shellMediaProvider.ts`
- File-kind detection: `resolveFileKind`, `detectLanguageFromFileName` — useful for hosts that want to pre-decide chrome around the editor based on whether a file is markdown or code
- Frontmatter properties: the document's OWN frontmatter keys (everything except `squisq-*`, `title`, `subtitle`, the unprefixed settings the editor only reads — `display-mode`, `document-render-as`, named in `FRONTMATTER_EDITOR_KEYS`, which `PreviewControls` reads through — and the older unprefixed spellings of managed settings; derived from those constants + `FRONTMATTER_SETTING_KEYS` + the cover/dashboard/proof key constants, never a copied list; `description`, `author`, `tags` are properties) edit as name/value rows in `FrontmatterPropertiesGrid`, mounted by Document settings (a **Properties** section written in the same Save) and by the Write view's document tray (a **Properties** pill, shown only when the document has a property, on the tray's own document/first-block scope; a row is written as focus leaves it or on Enter through `replaceAll`, so one undo step; Escape reverts). The pure model is `frontmatterProperties.ts` (`readCustomProperties` — kinds `text`/`list`/`nested`, `coercePropertyText` — text stays text, a list's items too, new values typed as hand-written YAML, never null; `validatePropertyRows`, `planPropertyEdits` → removals/renames/updates where untouched rows contribute nothing, `applyPropertyEdits`, `reconcilePropertyRows` — keeps row ids across writes so the typed-in input stays focused). It writes through core's `renameFrontmatterKeys` (in place, everything after the colon byte-identical) and `setFrontmatterValues`, which also writes lists of scalars as block sequences
- Media & file insertion: the toolbar's Insert → **Image/Media** item (button id stays `image`) and Insert → **File** (id `file`, any file; both need a media provider — `FILE_STORING_BUTTONS`), file drops, and Files-panel uploads all go through `mediaInsertion.ts` over the `mediaDragMime.ts` vocabulary (`squisqMediaKind`, `buildSquisqMediaReference`, `squisqMediaNode`, `fileReference`, `mediaMimeType` — extension fallback for untyped files, `MEDIA_FILE_ACCEPT`). Both pickers share one handler, `addFileToDocument`, and differ only in their `accept` filter: a data file (csv/tsv/xlsx/parquet) is stored under `dataSidecarPrefix(resolveDocBasename(container))` and inserted by `insertDataReference` as the `## <title> {[dataTable src=…]}` block + body link (the Write view mounts it as the data card); images stay `![alt](src)` (an animated GIF included — the renderers give it play/pause controls); video/audio become the recorder's `<video … controls width="480">` / `<audio … controls>` players; anything else (a .zip, a .dat, a .docx) is stored beside the document and linked by its FULL file name (`[data.zip](data.zip)`). Block content goes in at the top level — in place of an empty paragraph at the caret, else after the caret's top-level block, never inside a list item; in the Source view `asOwnParagraph` pads it onto its own lines (a tag or `##` glued to prose would not parse as one). A drop no longer discards files of no known kind: `partitionFiles` returns them as `other` and the shell attaches them as links. Destinations go through `markdownDestination.ts`: a path with spaces or unbalanced parentheses is written in CommonMark's angle-bracket form (`[Q3 Report.zip](<Q3 Report.zip>)`) and labels escape brackets — and the tiptap bridge reads (`unwrapLinkDestination`) and writes (`needsAngleDestination`) that form for links and images. The image node view hides its Edit affordance on an animated image, because the raster editor would save one still back over the animation.
- Media clipboard (`mediaClipboard.ts`): ⌘C/⌘X on a selected image, video or audio node — or right-click → Cut/Copy, which selects the clip under the pointer — remembers the copy in module memory (its node JSON and, for a document-stored file, the bytes read at copy time) and stamps the clipboard HTML with `data-squisq-media-copy`. `handlePaste` consults `pasteCopiedMedia` BEFORE its image-file rule: the same media provider (the same document) pastes the same reference, so nothing is stored twice; another provider stores the remembered bytes under a name no file there uses (`photo-2.png`) — or keeps the path when it already holds the same bytes — with a placeholder holding an image's place (`insertImageWhileStoring`). An image copy also writes, through the async clipboard, a PNG and an `<img>` of its data, which other applications paste as the picture; a paste from another window finds no remembered copy and stores that PNG. The menu's Write-view Paste reads the whole clipboard (`navigator.clipboard.read`) and dispatches it through the editor's own paste handling, so it matches ⌘V; a host must grant clipboard read for it (DocBlocks desktop does for its main frame only).
- Hosted-video embeds (`src/videoEmbed/`): `VideoEmbedExtension` mounts the provider player (plain DOM iframe from core's `videoEmbedIframeAttributes`) ABOVE every TOP-LEVEL paragraph `videoEmbedOfParagraph` recognizes — a single link mark to a video page, a bare URL or `<url>` (plain text: the bridge does not autolink), or a raw provider `<iframe>` line. Decoration-only: the paragraph stays visible as the editable caption (retitle by editing the text, change the video by editing the link, delete it to remove the player), so markdown round-trips byte-identically. The widget is keyed by a `mapFenceEntries` session id + the embed URL, so typing never reloads an iframe and a changed link swaps it; an `<iframe>` line gets a "Use a link instead" rewrite (`convertVideoEmbedToLink`, one undo step). Insert → **Online Video** (button id `video`, no media provider needed) opens `VideoEmbedDialog` via `useVideoEmbedDialog` (the Toolbar is at its line budget, so the whole flow lives in the hook): URL or embed code, live recognition + preview, optional title; on a video paragraph (Write) or standalone video line (Source) it opens in edit mode and replaces it, otherwise `insertVideoEmbedReference` (mediaInsertion.ts) writes `[title](watchUrl)` or the bare watch URL as a top-level paragraph. Pasting provider embed code in the Write view becomes that paragraph (`pasteVideoEmbedCode`); a pasted bare URL on an empty line already is one. Slides play it too (core `videoEmbed` layer; see `docs/agents/content.md`).
- SVG islands (`src/svgIsland/`): `SvgIslandExtension` claims every `codeBlock` tagged `svg` (yielding to a host-registered `svg` fence renderer, read through the same live getter `HostFenceExtension` uses), hides it, and mounts `SvgIslandWidget` after it — the picture (`SvgIslandImage`) plus a **Source** action that opens a Monaco XML inset (`codeSnippet/FenceMonacoEditor`, the code-snippet inset's editor, shared; its hooks live in `codeSnippet/fenceEditorHooks.ts`) under the live preview, editing the body via `replaceSvgIslandText` (read-only honoring, empty-body safe). A fence that does not sanitize shows its source and the reason; Source also lists what sanitizing removed (`describeSvgIslandRemovals`). `svg` is in `SPECIAL_FENCE_LANGUAGES`, so the code-snippet inset never claims it — `xml` fences keep the inset. Pasting a lone SVG document in the Write view (`shouldPasteAsSvgFence`, checked right after embed-code paste; never inside a code block) inserts a ` ```svg ` fence. Decoration-only: untouched islands round-trip byte-identically.
- Drag-and-drop: `useFileDrop` (HTML5 drop classification), `classifyFile` (with a `'data'` category for csv/tsv/xlsx/parquet), `partitionFiles`, `processMediaFiles`, `processDataFiles` (stores under `dataSidecarPrefix(docBasename)` with collision suffixing), `processTextFile`, `processTextFiles` (given a media provider, both store a Word file's pictures and point the text at them). Every upload path — drops, Insert, pasted images, the Attachments panel — stores through the internal `utils/addMediaUnderUnusedName`: a stored file is never replaced by an upload, and an upload whose names cannot be listed fails instead of guessing. A dropped or Files-panel-uploaded data file lands in `<docbasename>_files/data/` and inserts a `## <title> {[dataTable src=…]}` reference block + body link, which the Write view renders as the ALWAYS-GRID data card (`DataCardExtension` + `DataCardWidget`, exported with `dataLinkHrefOf`/`findDataCardBlockPos`/`loadDataPreview`): the widget lazily imports `@bendyline/squisq-grid-react` (a regular dependency, but only ever loaded via dynamic `import()` — code-split, with the compact preview card as the runtime FALLBACK when the module fails to load) and mounts the real virtualized grid under the card's identity strip. Sort/filter round-trip through the OWNING heading's annotation params via `readHeadingViewBinding`/`writeHeadingViewState` (persisted ONLY when the heading's template is table-fed AND its `src` equals the card's href — otherwise session-only with a footer hint; writes are single-transaction PM-undoable `dataTemplateParams` updates, byte-stable on repeat). CSV/TSV edits save in place through `saveCsvEdits` (`ingestSidecarBytes` sniffs and reproduces delimiter/newline/trailing-newline/BOM; unedited cells re-serialize from the parse product so `-5` survives; formula-prefix neutralization applies ONLY to edited non-numeric cells; `.versions/data/` backup via core `buildDataBackupPath`, pruned to 3; `addMedia` fork detection). XLSX edits save through `saveXlsxEdits` → formats `patchXlsxCellValues`. XLSX FORMULA editing runs on a `@bendyline/squisq-calc` engine session (`createXlsxFormulaSession` — lazily imported, seeded from the FULL workbook; the BACKEND is pluggable via the `EditorShell` prop `calcEngineFactory: (config) => Promise<CalcEngine>` — default in-house tier, factory failure falls back to it, and the parse-gate loosens for injected engines so syntax our parser lacks reaches the backend; interactive budgets: an over-budget workbook degrades to value-only editing rather than hanging): formula cells edit as `=source` with live dependent recalc pushed into the grid (a `#NAME?` result never overwrites a cached display), edits persist as formula+cachedValue patches, and only date cells, shared-formula masters + the cells of array formulas and data tables stay locked; parquet stays read-only; the preview pipeline (`usePreviewProjection`) chains `resolveDataReferences` after `resolveAudioMapping` with the formats readers loaded lazily, re-resolving on `mediaRevision` bumps
- Bridge: `markdownToTiptap`, `tiptapToMarkdown` (bidirectional conversion: blocks in `tiptapBridge.ts`, inline text in `tiptap/inlineMarkdown.ts`; blockquote bodies — lists, task lists, fences, tables and nested quotes inside a quote — in `markdownQuote.ts`, which keeps the one-paragraph-per-`>`-line convention for plain lines and reads and writes an alert's `[!KIND] Title` line; fenced code by CommonMark's rules — openers, closers, the opener written back — in `markdownFence.ts`; a table inside a list item is written indented under the item's text and read back into it, and Insert → Table, `insertEmptyTable` in `toolbar/sceneBlockInserts.ts`, puts its table after the list the caret is in; entity encoding in `htmlEntities.ts`). What a list item holds after its first line — paragraphs, sub-lists, fences, quotes, players — is read by the item's text column and written back under it, a hard-wrapped item is one paragraph, and paragraph text that would open a block (`- `, `1. `, `1) `, `>`, `---`) is escaped on save. `1.` and `1)` items are two lists, and a number other than 1 straight under a paragraph is words, as in core. Link and image targets have one scanner (`markdownLinks.ts`: `<…>`, balanced parentheses, titles) and one encoder/decoder pair (`markdownDestination.ts`): the editor holds the decoded address, so never cut a target out of Markdown with a regex. An image is a block in the editor: a line of only images becomes one node each, and `data-squisq-image-row` on those after the first puts them back on one line. Where the editor would split a line around an image — a sized `<img>` among the words of a paragraph or heading, any image in a reference link’s label — the Markdown stays visible text (`sizedImages` in `inlineToHtml`). Inline code combines with other marks and must stay the innermost one: use `MarkedCodeStarterKit`, and wrap any new mark's input or paste rules in `outsideInlineCode` (`tiptap/markedInlineCode.ts`), or they rewrite text inside code
- Tiptap extension: `HeadingWithTemplate` (heading-template annotation)
- Vertical-alignment marks: `Superscript` / `Subscript` — locally defined marks (no new `@tiptap/extension-*` dependency) that give ProseMirror a schema slot for `<sup>`/`<sub>`, without which the Write view drops imported markup on the first edit. They parse a `vertical-align` style too, so a paste from Word or Google Docs (which express superscripts as styled spans) survives. Toolbar buttons sit beside inline `code` rather than beside bold/italic — the toolbar overflows in declaration order, and placing them earlier would push bullet lists and Heading 1 into the ··· menu. Shortcuts: Mod-. / Mod-,
- Diagram editor (ASCII fences are THE authored diagram format): `AsciiDiagramExtension` (+ `AsciiDiagramExtensionOptions`, `AsciiDiagramPluginState`, `AsciiDiagramBlockEntry`), `AsciiDiagramWidget`, `useAsciiDiagramData` (+ `AsciiDiagramView`, `asciiDiagramToCanvas`), `applyAsciiDiagramCommand` / `applyRepairCommand` / `replaceAsciiFenceText`, pure ops (`moveNodeOp`, `resizeNodeOp`, `addEdgeOp`, `removeEdgeOp`, `renameNodeOp`, `addNodeOp`, `removeNodeOp`, `sanitizeAsciiLabel`), `shouldPasteAsAsciiFence`, registry helpers (`findAsciiDiagramBlockPos`, `isAsciiSourceVisible`, `toggleAsciiSource`), the **`RepairableDiagramExtension`** (+ `findRepairableBlockPos` / `isRepairableFence` / `REPAIRABLE_KEY` + option/state types) that mounts the inline "Repair as diagram" button on broken box-art fences, plus the shared canvas `DiagramCanvas` and types `DiagramCommand` / `DiagramData` / `DiagramNode` / `DiagramEdge`. **BREAKING (ASCII cutover):** the heading-based `DiagramExtension`, `DiagramWidget`, `useDiagramData`, and heading command helpers were removed — legacy `{[diagram]}` heading sections still render in preview/player via core, but have no canvas editor. The toolbar's Insert → diagram now inserts a starter ASCII fence.
- Tree editor (ASCII tree fences are THE authored tree format; peer to the diagram editor): `TreeViewExtension` (+ `TreeViewExtensionOptions`, `TreeViewPluginState`, `TreeBlockEntry`), `TreeOutlineWidget`, `useTreeViewData` (+ `TreeViewData`), `applyTreeCommand` / `replaceTreeFenceText`, pure ops (`addItemOp`, `renameItemOp`, `indentItemOp`, `outdentItemOp`, `moveItemUpOp`, `moveItemDownOp`, `removeItemOp`, `toggleDirOp`, `sanitizeTreeLabel`), `shouldPasteAsTreeFence`, `findTreeBlockPos`. The outline widget manages items (add / rename / indent-outdent / move / delete / collapse); there is no on-canvas source toggle (edit the raw fence in the Source/Raw view). Toolbar Insert → tree inserts a starter ASCII tree fence. Mutually exclusive with the diagram editor (a fence with ≥2 closed boxes is a diagram, never a tree).
- Mention provider: `MentionCandidate`, `MentionProvider` (host wires its directory through `EditorContext`)
- Link schemes: pass `linkSchemes` to `EditorShell` to let the link dialog accept a host's own protocols (an app-internal navigation scheme it intercepts itself). It threads to `LinkDialog`, which validates through core's `sanitizeUrl` rather than a second policy — so executable schemes (`javascript:`/`vbscript:`/`data:`) are refused regardless of what a host lists, and the dialog rejects them at authoring time instead of silently writing a link the player will later strip. Relative paths, `#anchors`, `mailto:` and `tel:` are always allowed. The Write view's Link mark enforces the same policy: `LinkWithTitle` accepts an href when Tiptap's own check OR `sanitizeUrl` (with the host's `linkSchemes`) does (`tiptap/linkHrefPolicy.ts` `isAllowedLinkHref`). Tiptap 2.27's check alone compiles `[^a-z+.\-:]` from a template literal, where `\-` loses its backslash and the class becomes a `.`–`:` range containing `/` — so it refused relative hrefs like `media/brief.pdf` (dropping the link on load) and every host scheme.
- Versioning: pass `allowVersioning` + `workspaceContainer` to `EditorShell` to enable; the toolbar surfaces a `VersionHistoryPanel` and the editor auto-saves snapshots on idle (configurable via `versioningAutoSaveIdleMs`, default 5s; `versioningPrunePolicy` defaults to keep-last-50). Hosts can also call `useEditorContext().versioning.saveVersion()` from their own save pipeline.
- Proofing (grammar + spellcheck): pass `proofing` to `EditorShell` — a `ProofingProvider` instance (host owns disposal; survives remounts) or factory (shell disposes on unmount) from `@bendyline/squisq-editor-react/proofing`, typically `createHarperProofingProvider({ wasmUrl })`. **harper.js is an optional peer dependency reached only via dynamic import** — no provider means no proofing UI and zero engine bytes (the `ffmpegWasm` semantics; guardrail: `tests/published/harperOptionalPeer.test.ts`). Default ON when the capability is present; `proofingDefaultEnabled={false}`, doc frontmatter `squisq-proofing: false`, and the View-menu session toggle each override. Red/green/blue squigglies render in Write (Tiptap `ProofingExtension` decorations, mapped through transactions while a pass is in flight) and Source (Monaco decorations collection); findings are PER VIEW (Write lints the Tiptap doc's own text via a findModel-style walk joined into ONE plaintext engine call; Source lints `model.getValue()` in markdown mode with `{[…]}` spans blanked) — never a shared offset space, because wrap-policy makes Write text differ from source. Hovering a squiggle explains it in place (category + engine message + top
  suggestions) and lets the user ACT on it without a right-click: the Write view
  mounts an interactive `ProofingTooltip` (portaled; hit-tested on the
  decoration's `data-proof-id` rather than `posAtCoords`, which snaps to the
  nearest position) whose top-3 suggestions are buttons, with Ignore + the
  dictionary items beneath and "+N more" opening the full menu; the Source view
  uses Monaco's own hover card via the decoration's `hoverMessage` — all worded
  by the shared `proofing/findingText.ts`. **Because the card is clickable, its
  lifecycle is a two-timer handshake**: leaving the squiggle only ARMS a close
  (`HOVER_CLOSE_DELAY_MS`, 260 ms) so the pointer can cross the gap, and the
  card's own pointer-enter (`holdHover`) cancels it, pointer-leave
  (`releaseHover`) re-arms it — a `pointer-events: none` tooltip needed none of
  this, but also could not be clicked. Only a mousedown in the text or a scroll
  dismisses immediately; `openMenu` tears the card down through `closeHover` so
  its timers cannot outlive it. **A finger cannot hover, so a TAP on a squiggle
  raises the same card at once** (`trigger: 'tap'` on the anchor; finger-sized
  buttons). A tapped card answers to presses, not pointer travel: any press
  outside it dismisses it (the same word included), typing dismisses it, and it
  FOLLOWS its word through a scroll — the tap also places the caret, which on a
  phone raises the keyboard and scrolls. `proofing/proofingTap.ts` decides what
  a tap is for both the hook and the shell (Safari's `click` has no
  `pointerType`, so the preceding `pointerdown` is tracked), and hover runs on
  POINTER events so the mouse events a browser emulates after a tap start no
  dwell. **A tap on a squiggled link raises the card instead of opening the
  link**: the shell's `onLinkClick` delegation stands down and the card (and the
  long-press menu) carries "Open link"; a mouse click there opens the link as
  usual. Finding ids are issued PER PASS, so a pass landing while a card is up
  re-points the card at whatever it flagged in the same range (`carryHoverRef`)
  instead of orphaning it. **The delegated-link hover title (`linkHoverTitle.ts`)
  is written on the ProseMirror ROOT, never on the link**: ProseMirror redraws a
  range when an attribute changes on anything it rendered, which under a
  squiggled link replaced the element under the pointer in a loop, so no element
  lived from press to release and the click never fired. Never write an
  attribute on ProseMirror-rendered content from outside it — tests included
  (hold the element by reference). Right-click a squiggle for the full menu — every
  suggestion / Ignore / **Add to dictionary** / **Add to document word list** (suggestions apply via one Tiptap transaction or Monaco `executeEdits` between undo stops, with a staleness guard and best-effort version snapshot first). The two dictionary items are deliberately distinct SCOPES so an author always knows when a word is recorded inside the file: "Add to dictionary" calls `provider.addWord` → the host's `onDictionaryWord` (app-wide storage, no document write), while "Add to document word list" calls `provider.addWords` (no callback) and appends to the doc's `squisq-proof-dictionary` frontmatter. The app item is HIDDEN when the provider reports `hasAppDictionary: false` (the harper adapter derives that from whether `onDictionaryWord` was supplied), so a word can never look saved app-wide with nowhere to save it. **Ignored findings are never written to the document** — a dismissal is one person's editing preference, not content that should reach everyone through git. The editor persists it through the `EditorShell` prop `proofingIgnoreStore` (`load`/`save` receive a `ProofingDocumentRef` of `{articleId, fileName}` so hosts key by file path; the payload is the engine's OPAQUE export — store verbatim, never `JSON.parse`). Omitting the store leaves Ignore session-only. Because one warm provider is often shared across documents and shells, each pass re-syncs the engine's ignore set (`clearIgnored` + `importIgnored`) only when it belongs to a different document — a string comparison in the common case. StatusBar shows a live count (click toggles the findings panel, a right-side dock). Engine facts encoded by the adapter: UTF-16 spans, blob-worker WASM (host CSP needs `script-src 'wasm-unsafe-eval'` + `worker-src blob:`; serve BOTH `harper_wasm_bg.wasm` and `harper_wasm_slim_bg.wasm` side by side, `application/wasm`), stacked-rule ignore iteration, opaque ignored-lints JSON. Host integration guide: `docs/proofing.md`. Data/grid/calc host guide: `docs/data-and-calc.md`.
- Speech input (dictation): pass `speechInput` to `EditorShell` — a `SpeechInputProvider` instance (host-owned) or factory (created on mount to read `status()`, disposed on unmount/capability change) from `@bendyline/squisq-editor-react/speech` (types + `resolveSpeechInputProvider` + `SPEECH_INPUT_SAMPLE_RATE`, also in the root; `startDictationSession` + `encodeMonoPcm16Wav`, only here). **Squisq ships no recognizer**: no capability → no microphone button and no capture code loaded (the engine, RMS gate, WAV encoder and session module are reached only through a dynamic `import()`; guardrail: `speech/__tests__/types.test.ts`). The provider gets one self-contained **mono 16-bit PCM WAV at 16 kHz** per take (decoded + resampled via `OfflineAudioContext`), transcribed serially with a word-aligned ≤1,000-char `prompt` tail; takes are cut by Gezel's progressive recorder (fresh MediaRecorder per take on one stream: 350 ms pause after ≥650 ms, 2.5 s ceiling, ~10 s of silent takes auto-stops). Readiness `ready`/`permission-required` start, `download-required` calls `requestSetup()` instead, `unavailable` hides the button once no message is showing on it; `prepare(signal)` runs concurrently with the mic request and gates transcription. `DictationButton` (own module — Toolbar is near its budget) mounts beside `RecorderEntry` in Write + Source: idle → preparing → listening (12-bar meter) → transcribing, Esc/second click stops, `aria-pressed` + live-region announcements, inline alert for mic denial. Phrases insert as **literal text** (never markdown) at the caret current when they ARRIVE — Tiptap `tr.insertText` wrapped in `closeHistory` so each phrase is exactly one undo step, Monaco `executeEdits` between undo stops — non-destructively at the selection's end, with Gezel's leading-space rule plus a trailing space before a following word. An interim "Listening…/Transcribing…" marker sits at the caret (ProseMirror widget via `DictationExtension`, registered unconditionally and inert until fed; Monaco injected `after:` text) and never touches the doc, `onChange` or history. Hosts drive it from native menus through `useEditorContext().dictation` (`{ active, available, toggle } | null`). Ignored when `readOnly`. Host guide: `docs/speech-input.md`.
- Source wrapping policy: the Write view transparently unwraps hard-wrapped paragraph prose for editing and re-applies the document's detected wrap convention when serializing (`wrapPolicy.ts` `ingestForWrite`/`persistFromWrite` — exported — wired into `WysiwygEditor` exactly like the frontmatter strip/reattach dance, via a `wrapStateRef` refreshed on every external ingest). Without it the line-based Tiptap bridge renders one choppy paragraph per physical line and the first Write edit persists that chopped structure. Gated by the `EditorShell` prop `preserveSourceWrapping` (default **true**; pass `false` for literal behavior), active only in document layout mode and only on a confident `detectMarkdownWrapState` `'wrapped'` verdict — `mixed`/`unwrapped`/`no-prose` docs behave exactly as before.
- Source preservation: a Write-view save re-serializes only what the edit touched. The bridge's Markdown is a normalized dialect (ATX headings, `**`, `-` bullets, unpadded tables, one paragraph per physical line), and saving its whole-document output after a one-word edit used to rewrite every line of the file — on hosts that autosave, just by typing. `sourcePreservation.ts` (pure) aligns the source as loaded with its serialization once per load (`createSourceBaseline`: patience-diff anchors on lines unique to both, then unanchored gaps paired block by block while their letters and digits match), and each save (`preserveSource`) diffs that serialization against the edited one and writes the original bytes back for every region the edit left intact. A table goes row by row and a list item by item: an edited row keeps the padding of its columns and an edited or added item the list's bullet, while a list that the editor indents or numbers differently is one region, because items of both kinds would no longer be one list. A rule or an empty heading has no letters to pair it by, so one that sits right against a block shares its region. An unedited (or undone) document round-trips byte for byte, CRLF documents keep CRLF, and text the bridge cannot show (it normalized away) is kept beside an untouched neighbour. Two guards keep splices safe: a blank-line separator keeps its original form only between two untouched regions (a soft-wrapped paragraph has no blank line where the editor has one, and gluing a kept line onto `---` made a setext heading), and every assembled line must keep the literal-block role (fenced code, `$$`, `<!--`) it had in its own text, else the save falls back to the plain serialization. `WysiwygEditor` builds the baseline lazily from `transaction.before` on the first change after each load (mount or external ingest), after `persistFromWrite`, so documents that are only opened never pay for it. The bridge also keeps what the editor itself could not round-trip: `~~~` and longer fences, indented top-level fences (`markdownFence.ts`, shared by `joinWrappedCodeSpans` and the block loop; an indented fence inside an open list is still the list's), the full info string (`tiptap/codeFenceSource.ts` keeps the marker and the text after the language as `codeBlock` attributes, written on `<pre>` as `data-squisq-fence` / `data-squisq-fence-meta`), a fence longer than any marker run inside the code, and linked images (`[![alt](src)](url "title")` — the block image node carries `href` and `linkTitle` as `data-squisq-image-href` / `data-squisq-image-link-title`, since a link mark cannot wrap a block node).
- Inline preview gutter: pass `inlinePreview` (and optional `inlinePreviewWidth`, default 320px) to `EditorShell` to render an `InlinePreviewGutter` next to the active editing view (Write or Source). The gutter shows one small SVG card per renderable block in the document, tagged or not, auto-hides via container query below ~720px, and reuses the same template-resolution path as `LinearDocView`.
- Navigation sheet: below the same ~720px the outline and preview panes give way to `NavigationSheet`, mounted inside `.squisq-editor-with-gutter` (the outline and the `BlockPreviewList` find the editor they navigate from there). `useNavigationSheetSwipe` reads touch Pointer Events on the editor body in the capture phase: a swipe in from the right edge pulls the outline in under the finger (progress written straight onto the sheet, no renders), turning it downward by 48px opens block previews instead, and a swipe back on the panel closes it. It only works because `styles/navigation-sheet.css` gives the WYSIWYG scroller `touch-action: pan-y pinch-zoom` on narrow coarse-pointer layouts — a scroller resets touch-action for its contents, and at `auto` the browser cancels the pointer after the first sideways move. The scrim stops `pointerdown` propagating so a host's own edge gesture cannot start beside an open sheet. Choosing a section does not refocus the editor, so no on-screen keyboard. Uncontrolled by default; `navigationSheet` + `onNavigationSheetChange` let a host close it (e.g. from Android Back).
- Image editor (in `src/imageEditor/` + `ImageEditor.tsx` + `ImageViewer.tsx`): `useImageEditor`, `imageEditorReducer`, `initialImageEditorState`, `ImageEditorState`, `ImageEditorAction`, `ImageEditorTool`, `CanvasRect`. Pairs with the `<basename>_files/` sidecar convention and `core/imageEdit/`. `persistError` on the hook's result is the last failed write of the layers, cleared by the next one that succeeds; `error` is about loading only. The canvas and core's `buildSvgString` must draw a layer alike, so the canvas places, moves and measures layers only through `layerGeometry.ts`; an arrow is a path in canvas coordinates, and `moveLayerTo` rewrites that path. When a host's `addMedia` stores an edited picture under another path, `ImageEditModal` rewrites the document's image references to it and moves the layers along.
- Teleprompter (in `src/teleprompter/`): the **Narrate** display mode under the Use tab (`DisplayMode 'narrate'`; gated by the `allowNarrate` shell prop, default true; frontmatter `display-mode: narrate|teleprompter|prompter`, clamped to `video` when disallowed). `TeleprompterView` (mode root — PreviewPanel passes `recording` deps when `allowRecording` + a `mediaProvider` are wired, with an optional live `getMarkdownSource` because a save can outlive the view; without them it is a pure prompter with zero capture code), `TeleprompterSurface` (prop-driven and portal-able; active-word highlight + eye-line smooth scroll applied imperatively on the surface's OWN window's rAF so a Document-PiP float keeps animating while the opener is occluded), `TeleprompterControls`, `useTeleprompter` (voice-adaptive pacing: core `narrationSessionStep` fed by AudioWorklet PCM hops — the audio render thread is the clock, so pacing survives full window occlusion by recording software; constant-rate manual mode as fallback), `useMicAnalysis` (worklet primary + ScriptProcessor fallback; `start()` RESOLVES with the live stream — the state field is a render-later snapshot), `PCM_WORKLET_SOURCE`/`registerPcmWorklet` (inline worklet source → Blob URL; posts CLONED buffers because Chrome recycles buffers transferred out of a worklet once the receiving handler returns), the 3-tier floating window (`useFloatingWindow`/`createFloatingWindowManager`/`detectFloatTiers`: `document-pip` (Chromium/Firefox 151+) → `video-pip` (Safari; canvas rendition pumped via `requestFrame()` on analysis ticks, never rAF) → `popup`, each tier falling through on any failure, with `openFailed` true when none opened; the control rail hides Pop out when the shell's `allowNarratePopOut` is false, as native mobile WebViews can float nothing), pure `scrollModel` math, and self-contained `TELEPROMPTER_CSS` (injected into the main doc and every float window). Recording (in `src/teleprompter/recording/`): `useNarrationRecorder` (records the analysis mic stream + optional separate video-only camera capture with measured `cameraOffsetSec`; samples a live prompter trace; decodes the take and runs core `alignNarration` — decode failure degrades to saving without re-timing), `buildNarrationSavePlan`/`executeNarrationSave` (audio → `audio/narration-*.webm`, v3 timing sidecar via the container, ONE `setMarkdownSource` write; block timings live in the sidecar only — never baked into heading pins, so retakes just swap the sidecar; `NarrationSavePlanArgs.generator` overrides the sidecar's provenance — e.g. `{ name: 'my-tts', method: 'tts' }` — which is how a host saves GENERATED narration through the same path, with `NarrationSavePlanArgs` / `ExecuteNarrationSaveDeps` / `NarrationSaveProgress` exported; `baseWpm` is optional), `insertNarrationPreamble` (inserts/replaces the `{[audio src=… anchor=document]}` preamble + optional inline camera `<video>`; retakes replace, never stack). Review playback re-scrolls the prompter from the alignment before anything is written. PreviewPanel exempts Narrate from the parsing/parse-error unmount gates (live mic/recording state must survive the reparse a save triggers).
- Recorder (in `src/recorder/`): `RecorderModal`, `RecorderButton`, `RecorderPanel` — configure-and-capture dialog plus two trigger affordances (drop-in button and toolbar-shaped popover trigger). Recording is captured via `MediaRecorder` and written to a `MediaProvider`; narration mode also emits a `.timing.json` sidecar so `resolveAudioMapping()` auto-links the recording to a block. The four capture pills are grouped [Microphone, Camera] + [System audio, Screen]; enabling BOTH Camera and Screen records the two as separate files at once (`'screen+camera'`) — mic rides the camera file, system audio rides the screen file — and `RecorderEntry` inserts them as a composed pair (screen `overlay` clip + camera `picture-in-picture` clip, both `anchor=document`) via `buildDualClipInsertion` (`recorder/dualClipInsertion.ts`) + `insertMediaBlocks`. Every other combo produces exactly the single file it did before. System audio (desktop-Chromium-only, via `supportsSystemAudioCapture()`) needs any one companion source but no longer requires Screen: with Screen it folds into the display capture; on a mic/camera-only take it's captured through a SEPARATE `getDisplayMedia` whose video is discarded and mixed into the file (the browser still shows the screen/tab picker — audio-only display capture isn't allowed).
  - Hooks: `useMediaRecorder` (state machine wrapping `MediaRecorder`; drives a secondary camera lane for `'screen+camera'` — two recorders in lockstep with a measured `cameraOffsetSec`, exposed as `result.camera`; a recorder the browser ends itself, on a lost device or an error, still finishes as `'stopped'` with what it captured, and `'error'` means there is nothing to save; `getElapsedMs()` returns take-relative ms exact at call time, for STAMPING an event — the companion of the 10 Hz `durationMs`, which lags by up to a tick and is only fit for a readout), `useStreamPreview` (`MediaStream` → `<video>.srcObject`), `useMediaDevices` (live `enumerateDevices()` inventory + `getSupportedConstraints()` + a `refresh()` for the permission grant that reveals labels without firing `devicechange`).
  - Device pickers: `RecorderDeviceSettingsPanel` is the full "Advanced device settings" disclosure, and `RecorderDeviceQuickPicks` promotes just the microphone/camera selects onto the dialog itself — each shown only when its source is enabled AND `offersDeviceChoice` finds something to pick (more than one real device of that kind, or a saved one that has gone). "Real" is `recorderDeviceOptions` (`recorder/mediaDeviceList.ts`): it drops Chromium's `default`/`communications` audio ALIASES (a one-mic machine enumerates three `audioinput` entries; the picker's own "System default" already covers that intent) and the id-less pre-permission placeholders, while always keeping a currently-selected id so a persisted setting can't vanish from its own control. Both surfaces render the same option list bound to the same `RecorderDeviceSettings` — a shortcut to one setting, never a second source of truth.
  - Source helpers: `requestMicStream`, `requestCameraStream`, `requestScreenStream` (optionally mixes a mic track into the screen capture via `AudioContext`; the dual `'screen+camera'` path takes screen with `includeMicrophone: false` so the mic stays on the camera file), and `requestSystemAudioStream` / `mixSystemAudio` (`recorder/sources/systemAudioStream.ts`) — capture system audio via a video-discarded display capture and mix it into a mic/camera stream for the non-screen `systemAudio` path.
  - Format probe: `resolveFormat`, `supportsMediaRecorder` / `supportsUserMedia` / `supportsDisplayMedia`, `buildFilename`.
  - Sidecar builder: `buildTimingJson`, `encodeTimingJson`, `encodeNarrationTimingJson` (the v3 per-block payload), `timingPathFor`. All four live in `recorder/timingJson.ts` so one module owns sidecar encoding and pathing — v1 and v3 share `<media>.timing.json` and a writer must pick exactly one.
  - Output strategy: browser-native. Chromium/Firefox produce WebM (VP9/Opus or VP8/Opus); Safari produces MP4 (H.264/AAC). No transcoding pass. `audioMapping.ts` maps `.webm`/`.mp4` audio under `audio/*` the way it maps `.mp3` files.
  - Editor wiring: `RecorderEntry` (`src/RecorderEntry.tsx`) mounts the `RecorderPanel` dialog without its trigger; Insert → **Record media**, Insert → **Document narration** and the Attachments panel's Record button open it. Reads `useEditorContext()` for `mediaProvider`, `workspaceContainer`, and the markdown insertion helpers. The shell's `allowRecording` prop (default true) gates visibility.
  - Document narration (Insert → **Document narration**, `recorder/documentNarrationInsertion.ts`): the same capture dialog as Record media (`RecorderEntry mode="document-narration"`, camera-first, optional teleprompter borrows capture audio while the existing capture/save pipeline owns insertion), differing only in the markdown it emits. The take is written at the top of the document's **first block** — right after the heading the document opens with, or right after the frontmatter when it opens with anything else — and video is emitted as an `overlay` clip with `data-squisq-video-lock-to-block="false"`, which `htmlVideoClip` reads as `anchor: 'document'`. Together those two choices are what make it start at t=0 and play across every block: `markdownToDoc` starts an unlocked HTML video at its owning block's `startTime`, and the first block starts the timeline. A `'screen+camera'` take reuses `buildDualClipInsertion` verbatim (already unlocked overlay + PiP); an audio-only take emits the `{[audio … anchor=document]}` annotation instead. Re-recording REPLACES the previous take rather than stacking a second document-anchored track — matched by ROLE (unlocked scheduled `<video>` / doc-anchored `{[audio …]}`) and confined to the blank-padded run at the insertion point (and, under an underlined title, the one after the first `#` heading, where older versions put a take: only files the recorder named), so tags the user wrote elsewhere are never touched. Insertion is one `setMarkdownSource` write from the current snapshot and ignores the caret, so it behaves identically in Source and Write views.
  - Slides mode (`recorder/slides/`, `recorder/slidesModePolicy.ts`): the sibling of "Show narration mode" — alongside an optional teleprompter, the dialog shows the deck one slide at a time (Prev/Next buttons + arrow/space keys scoped to the panel, so `useModalDialog`'s document-level Escape/Tab handling is untouched), with the block's own prose beneath as presenter notes. The two checkboxes are independent: `RecorderPanelMode` includes `'both'`, which shows the tracked script and slide side by side. `narrationOn` controls visibility; `narrationRecording` separately selects the aligned recorder when recording dependencies are supplied. With null recording dependencies (document narration), `useMicAnalysis` borrows the capture recorder's audio stream without requesting or stopping its tracks, and slide advances retain the ordinary capture clock/save path (`data-narration` remains the narration test hook; `data-slides` / `data-panel-mode` join it). `buildRecorderSlideDeck` anchors the deck on `flattenRenderableBlocks` and looks cards up from ONE `buildPreviewDoc(doc, { interleaveImages: false })` pass by block id — interleaved image slides are the only thing that breaks the 1:1 slide↔block correspondence the timing sidecar depends on, and one whole-deck projection also gives each card its real `blockIndex`/`totalBlocks`. Offered by both recorder entries via `RecorderSlidesOptions`.
  - Slide-timing capture: while a take rolls in slides mode, each slide's FIRST showing is stamped via `useMediaRecorder().getElapsedMs()` (exact at call time, unlike the 100 ms-lagged `durationMs`) into a core `SlideAdvanceLog`. On save, `buildAdvanceTimingJson` (core `narration/advanceTiming.ts`) turns the log into an ordinary `NarrationTimingJsonV3` — same codec, `generator.method: 'presenter-advance'` instead of `'dsp-align'` — written to `<media>.timing.json`, where `applyNarrationTiming` reads it off the document-anchored clip (it filters on `anchor === 'document'` with no `kind` filter, so a narration VIDEO qualifies) and writes `block.startTime`/`block.duration`. `RecorderSlidesOptions.captureTimings` gates this and is set only by the document-narration entry, since a block-anchored clip's sidecar would never be read back. A review-state checkbox ("Update block timings when I save this narration", default checked) is the opt-out. **Precedence, not choice:** v3 and the v1 script sidecar share one path and v3 is a strict superset, so the v1 write is an `else` — inverting it would clobber the block timings silently. For a `'screen+camera'` take the sidecar attaches to the SCREEN file (the screen tag is emitted first and carries `startAt: 0`; the camera clip carries the skew, which `applyNarrationTiming` would add to every block). Blocks the presenter never reached save as ZERO-LENGTH ranges — `getBlockAtTime` needs a non-zero span, so they are skipped in playback — which keeps the sidecar contiguous and complete; omitting them instead would make `applyNarrationTiming` place them at its running cursor with their reading-time duration and push every later block out of sync. `advanceCoverage` + `unshownSlidesWarning` surface the count in review.
- Styles: `@bendyline/squisq-editor-react/styles` for CSS

## Editor Chrome Palette

The `Theme` system (`docs/agents/themes.md`) dresses the **document**. The furniture around it —
toolbar, menus, dialogs, pickers, outline, timeline, status bar — is themed
separately, through the `--squisq-*` chrome palette in
[`packages/editor-react/src/styles/chrome.css`](src/styles/chrome.css).
The split is deliberate: a host wants its own app palette on the chrome while
the document keeps the author's theme.

**The rule: chrome CSS never names a color.** Every chrome color resolves to a
token from `chrome.css`. A guard test
(`editor-react/src/__tests__/chromePalette.test.ts`) fails on a hex literal or a
colored `rgb()` literal in any chrome stylesheet (a neutral overlay such as
`rgba(0, 0, 0, 0.07)` passes), on a shadow that does not use
`--squisq-shadow-rgb`, on a token read without a fallback and declared nowhere,
and on a token declared for one theme but not the other.
The one exempt file is the image editor's: the field around the picture is dark
in both themes because a photo is judged against a neutral dark field, while its
toolbar and panels follow the theme. `useImageEditorTokens` writes only the
private `--squisq-image-editor-theme-*` values inline; the public
`--squisq-image-editor-*` tokens read them from a `:where()` rule, so a host rule
on `.squisq-image-editor` wins.

**Token families.** Ink (`text-strong` → `text` → `text-soft` → `text-muted`
→ `text-faint`), surfaces (`bg`, `surface`, `-subtle`, `-sunken`, `-hover`,
`-raised`, `input-bg`, `row-hover`, plus the `desk-*` family the editing page
floats on), lines (`border-subtle` / `border` / `border-strong`), and four
state families — `accent`, `danger`, `warning`, `success` — each with
`-border`, all but `success` with `-hover`, `-strong` (colored TEXT on a light
ground, which needs more contrast than a fill) and `-soft` (tinted fill),
`accent` alone with `-subtle` (faintest wash), plus `text-on-accent` /
`text-on-danger`. Then the semantic
one-offs that must NOT derive from the accent: proofing squiggles, timeline
clip colors, find highlights, mentions.

**Scoping.** Declarations sit inside `:where()`, so they carry zero
specificity and a host rebinds any of them with one `:root, [data-theme]` rule
(a class on a wrapper loses to the values on the shell itself). Light values
bind on `:root` and `[data-theme='light']`; dark values bind on any
`[data-theme='dark']` element. Both matter, because menus and dialogs **portal
to `document.body`**, outside the editor shell.

**Working in chrome CSS:**

- Never declare a color token on `.squisq-editor-shell` or on a feature root.
  That is what forced hosts to out-specify the shell to retone a pane. Put it
  in `chrome.css`, keyed on `data-theme`.
- Never write `var(--squisq-x, #literal)` for a token `chrome.css` declares —
  the fallback is a second source of truth that silently diverges. Fallbacks
  are still correct for tokens the palette does NOT own: fonts, the
  `--squisq-theme-*` / `--squisq-page-*` document families, and the
  teleprompter's float-window CSS, which is injected into a separate document
  that never loads this stylesheet.
- Text that lies directly on the Write page takes its color from
  `--squisq-theme-*`, with the chrome token as the fallback: a light document
  theme keeps its light page in dark mode.
- A dark rule that only restates the light rule's tokens is dead — the token
  already flips. Delete it.
- A dark resting rule must not outrank its own `:hover`, `--active` or
  `--primary` rule. Scope it with `:where(.squisq-editor-shell[data-theme='dark'])`
  and put it right after the light rule, before the state rules.
- A token whose default is `var()` onto another token goes in the block that
  binds for both themes. Declared for light only, it keeps the light color in dark.
- Per-feature families (`--squisq-layout-*`, `--squisq-block-props-*`,
  `--squisq-preview-*`, `--squisq-template-gallery-*`) are kept as host API
  but DEFAULT to core tokens, so binding the `--squisq-accent` family (its
  `-hover`, `-strong`, `-soft`, `-subtle` and `-border` too) recolors them.

Host-side integration notes live in [`docs/theming.md`](../../docs/theming.md).
