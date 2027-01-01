<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# @bendyline/squisq

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `@bendyline/squisq` — Headless utilities (schemas, themes, templates, spatial math, markdown, storage, versions, jsonForm, icons, image-edit, transform, recommend)

## Source map

```
core/                   # @bendyline/squisq
  src/
    schemas/            # Doc, BlockTemplates, Viewport, LayoutStrategy, Theme, themeLibrary,
                        #   themeCompile, themeValidator, colorUtils, fontStacks, Types,
                        #   MediaProvider, ImageEditDoc, PageStyle (Theme.pageStyle art
                        #   direction: design family + page tokens + per-kind/template
                        #   overrides) + pageStyleDefaults (defaultPageStyle derivation) +
                        #   Annotations (badges/pins/arrows/rings drawn over a picture) +
                        #   taskListStyle (the check box on a `- [ ]` item, shared by the
                        #   Markdown renderer, Page view and plain HTML export)
    doc/
      annotations.ts    # placeAnnotations: points on a cover-filled picture, fades, tracks,
                        #   CSS keyframes; annotationsForOrientation (videoWithCaption sources)
      templates/        # 54 block templates (title, sectionHeader, bigText, transcript,
                        #   content, statHighlight, quote, factCard, twoColumn, dateEvent,
                        #   imageWithCaption, leftFeature, rightFeature, topFeature,
                        #   bottomFeature, mediaOnly, map, fullBleedQuote, list, cards,
                        #   process, cycle, layers, stats, pyramid, funnel, hub, venn,
                        #   matrix, photoGrid, definitionCard, comparisonBar, pullQuote,
                        #   videoWithCaption, videoPullQuote, dataTable, barChart,
                        #   columnChart, pieChart, donutChart, lineChart, areaChart,
                        #   scatterChart, diagram, tree, timeline, layout, drawing,
                        #   compare, groups, pairs, insight, keyPoint, callout) +
                        #   the six BODY templates draw a whole section, read by
                        #   doc/bodyShape.ts: groupBlocks.ts (compare, groups, pairs) and
                        #   proseBlocks.ts (insight, keyPoint, callout). They share the
                        #   concept slides' headline lockup (`frame` in conceptBlocks.ts),
                        #   as do the charts, tables, diagrams, trees and timelines; one
                        #   whose words do not fit returns no layers and draws as content +
                        #   the ten CONCEPT templates draw a handful of ideas, each item
                        #   `Label: detail` and one build step: conceptBlocks.ts (cards,
                        #   process, cycle, layers + the shared kit: lockup, type ramp,
                        #   entrances), conceptShapes.ts (stats, pyramid, funnel, hub,
                        #   venn, matrix), conceptItems.ts (how an item's text is read:
                        #   label/detail, figure/caption, dated, a Venn's `Both:`). One
                        #   that cannot draw its picture draws cards; more than six ideas
                        #   draw as the list they are +
                        #   coverBlock (start block, not in registry) + accentImage /
                        #   persistentLayers / captionUtils
                        #   shared utilities + chart/ (shared pure-SVG chart engine: table→
                        #   series parsing, nice ticks, arc/line geometry, stacking, legends —
                        #   the 7 chart templates render a markdown table in the block body,
                        #   falling back to content rendering when no chartable table exists)
      utils/            # animationUtils, themeUtils, svgPath (scale/offset path data) +
                        #   ownEntry (look an authored name up in a plain-object table:
                        #   `constructor` and friends are not entries)
      paper/            # Paged documents: `squisq-page-setup`, `squisq-paper-styles` and
                        #   `squisq-numbering` read into points
                        #   (pageSetup.ts, paperStyles.ts, numbering.ts, settings.ts) and written back
                        #   (write.ts), the directives (directives.ts), heading numbers and ids
                        #   (outline.ts), what `validate` says (check.ts), and the same document
                        #   for outputs without pages (unpaged.ts). Laying out is in formats/layout
      asciiDiagram/     # ASCII diagram codec: detect/parse/render box-and-line art in code
                        #   fences (boxes=nodes, lines/arrows=edges, box-in-box=containers,
                        #   `── label ──`/`│ label` edge labels) + grid↔canvas mapping.
                        #   ALSO reads RAIL art, whose nodes are bare text wired by `|`
                        #   rails and `+---+` buses (findRailLabels) — render has no
                        #   boxless mode, so a rail diagram normalizes into drawn boxes.
                        #   parse(render(d)) is a semantic fixpoint; render is byte-stable
                        #   after one normalization cycle. THE authored diagram format.
                        #   arrange.ts: arrangeAsciiDiagram re-places boxes with
                        #   squisq-graph (top-to-bottom by default — the renderer joins
                        #   boxes side to side only when their rows overlap); every
                        #   arrangement is rendered + re-parsed, spread apart
                        #   (spreadAsciiDiagram) and then tried in the other direction,
                        #   then falls back to the input, rather than lose an edge or label
      treeview/         # ASCII tree codec: detect/parse/render file-tree & outline art in
                        #   code fences (├──/└──/│, ASCII |--/`--/+--, pure indentation,
                        #   bullet-indent; trailing-slash dirs; # / <-- comments) + nested
                        #   TreeNode model + templateData mapping + markdown-list→tree walker.
                        #   Structural fixpoint (byte-stable). Mutually exclusive with the
                        #   diagram codec (a tree has 0 closed boxes). THE authored tree format.
      asciiTimeline/    # ASCII timeline codec: detect/parse/render horizontal marker rails,
                        #   aligned callouts and fractional pointers; repeated rails are tracks,
                        #   `branch: source -> target` links tracks. Source columns normalize
                        #   globally for shared scale. THE authored timeline format.
      uniqueId.ts       # Id suffixes for the three codecs and for a heading that repeats
                        #   another one's `{#id}` (`-2`, `-3`, … until free)
      materializeBlockLayers.ts # Canonical block→layer contract, policy, diagnostics
      dashboard/        # Dashboard mode materialization — the one-canvas sibling of the
                        #   slide/page projections: DashboardLayout (%-rect cells + validation
                        #   + orientation variants/transpose), 10 built-in layouts
                        #   (focus-1…grid-4x4) + the auto-pick ladder, settings resolver
                        #   (squisq-dashboard-layout/-title/-style) + custom-layout frontmatter codec
                        #   (squisq-dashboard-layouts), and materializeDashboard
                        #   (buildPreviewDoc candidates minus image interleave → per-cell
                        #   render-at-cell-size, title band + dedupe, canvas backdrop,
                        #   overflow diagnostics) + composeDashboardLayers (flat Layer[]) +
                        #   dashboardZoom (closed 1×/1.5×/2× cell type-scale ladder:
                        #   auto-boosts short text-led blocks, quantized to ≤1 boost level
                        #   per dashboard; explicit cell `zoom` pins win; squisq-dashboard-zoom
                        #   off kill-switch) + dashboardStyle (the orthogonal "dressing" axis:
                        #   basic/card/panel/accent cell chrome — canvas tint, elevation,
                        #   border, accent bar/wash — all derived from the ACTIVE THEME;
                        #   squisq-dashboard-style)
      page/             # Page (linear) mode materialization — the variable-height HTML
                        #   sibling of materializeBlockLayers: PageSection model (15 section
                        #   kinds), resolvePageBlock (typed-input merge), sectionExtractors
                        #   (every template → section drafts), materializePageSections
                        #   (doc walk + cover dedupe + background rhythm/accent rotation/
                        #   emphasis art direction). Framework-agnostic; React + exporters
                        #   consume the same sections.
      pageCss.ts        # PAGE_BASE_CSS structural stylesheet (all values via
                        #   --squisq-page-* vars + token data-attributes) + buildPageCssVars
                        #   + buildPageCss + pageStyleDataAttributes — single CSS source for
                        #   the React page view AND string-HTML exporters
      markdownToDoc.ts  # Markdown AST → Doc (content-aware auto templates ON by default:
                        #   unannotated headings with strong signals — table/images/quote/
                        #   list/stat/ASCII-diagram fence/ASCII-tree fence — get matching
                        #   templates + derived inputs; ephemeral via block.autoTemplate so
                        #   round-trips stay lossless; disable with { autoTemplates: false }
                        #   or frontmatter squisq-auto-templates: false, CLI --no-auto-templates)
      promoteBodyAnnotation.ts # Body-tag promotion (LLM tolerance): a single trailing
                        #   {[template …]} tag placed in a block's BODY (whole-paragraph or
                        #   glued to the last paragraph) under an UNANNOTATED heading is
                        #   understood as that block's template, stripped from the rendered
                        #   body, and recorded on block.promotedBodyAnnotation. Round-tripped
                        #   LAZILY: docToMarkdown re-emits the tag verbatim in the body until
                        #   the block's template/params are edited, then relocates it onto the
                        #   heading (# H {[…]}). Multiple body tags or a tag with content after
                        #   it keep the heading-less standalone-block behavior (annotationBlocks)
      bodyShape.ts      # What a WHOLE body holds: a lead line and its list, titled groups,
                        #   pairs, a takeaway and its evidence, one alert, a key point. Each
                        #   reader returns null unless it accounts for the entire body, so a
                        #   drawing built from it never loses content
      templateInputs.ts # deriveTemplateInputs + body extractors (images/list/table/quote)
      artFence.ts       # findArtFence: the body's one code fence, data fences not counted
      docToMarkdown.ts  # Doc → Markdown AST (re-emits media annotations from MediaClip.origin)
      repeatedVideos.ts # A transform's slides with each section's videos on the first only
      readableDoc.ts    # Doc → Doc whose transform-made slides have a heading and a body, so
                        #   docToMarkdown writes them (Document view; convert() to text formats)
      buildPreviewDoc.ts # THE canonical slideshow (slide-mode) projection: markdown-derived
                        #   Doc → flat, player-ready TemplateBlock slides (implicit
                        #   sectionHeader → loss-averse `content`, derived template inputs,
                        #   slides for images no slide shows, synthetic audio clock). Slide-mode sibling of
                        #   page/materializePageSections; the editor preview, HTML slideshow
                        #   export, and PPTX export all run through it
      audioMapping.ts   # resolveAudioMapping, narration linking (runs applyNarrationTiming
                        #   first; scheduled-media srcs excluded from segment auto-discovery).
                        #   Recordings too short to cover the sections without one become
                        #   block media clips instead of audio.segments; a sub-section of a
                        #   recorded section is part of that recording unless even a fast
                        #   voice could not have read it in the time; the section starts
                        #   then are presentationNarration.slides, which styles keep to
      recordingClock.ts # timeByRecordings: sections timed by the recordings of the audio track
                        #   (resolveAudioMapping); onRecordingClock: the same where a host's own
                        #   track needs it (applyTransform, compiled presentations);
                        #   narrationOfSections: section starts as a presentation's clock
      applyNarrationTiming.ts # doc-anchored narration take + v3 timing sidecar → re-timed
                        #   block startTime/duration (author pins win; id→similarity→order
                        #   block matching; v1 sidecars fall back to proportional timing)
    spatial/            # Haversine distance + bearing, great-circle paths
                        #   (interpolate/sample/destinationPoint), Geohash encode/decode
    storage/            # StorageAdapter, Memory + LocalStorage + LocalForage adapters,
                        #   ContentContainer, MemoryContentContainer, ScopedContentContainer,
                        #   createMediaProviderFromContainer
    markdown/           # parseMarkdown, stringifyMarkdown, 30+ AST node types, tree utilities,
                        #   inferDocumentTitle, parseFrontmatter, hast HTML sub-DOM,
                        #   sourceTransforms (unwrap/wrap/cleanup/condense registry +
                        #   detectMarkdownWrapState wrap-convention detection),
                        #   alerts (`readAlert`: `> [!NOTE]` quotes and `:::note` directives
                        #   as one thing — every renderer and exporter goes through it),
                        #   svgIsland (svg-fence codec: parse → allowlist-sanitize →
                        #   re-serialize → image data URL; svgIslandLimits = its caps),
                        #   textDirectives (a bare `:word` is text, not a directive),
                        #   references (`[text][id]` as the link it stands for; the exporters
                        #   and MarkdownRenderer share it),
                        #   quotes (marked passages with remarks in a section of a file:
                        #   source edits, and finding a passage again in a text),
                        #   htmlBlockNesting (Markdown between an opening and a closing HTML
                        #   tag, which a blank line makes siblings, back inside the element);
                        #   stringify masks code, HTML and math before it unescapes tags
    timing/             # Narration/reading time estimation; captionFiles.ts writes a
                        #   CaptionTrack as SRT/WebVTT and a doc's sections as chapters
    random/             # SeededRandom (Mulberry32 PRNG)
    generate/           # Content extraction, keyword matching of media, clip selection
    transform/          # Slideshow transform pipeline: block analysis + 7 transform styles
                        #   (data-driven, documentary, dynamic-slides, magazine, minimal, narrative,
                        #   headings-and-features)
    versions/           # Document version history (snapshots in .versions/, prune/coalesce,
                        #   DocumentVersionManager)
    jsonForm/           # JSON Form headless logic (hint vocabulary, control picker,
                        #   conditional rules, schema inference)
    imageEdit/          # Layered raster authoring schema + sidecar persistence + version
                        #   history (mirrors versions/ shape over ImageEditDoc JSON) +
                        #   animatedImage.ts (GIF/APNG/WebP structure scan: animated?,
                        #   frames, duration, play count — no pixel decode)
    mediaEdit/          # Non-destructive media edits: recipe grammar on {[audio|video …]} /
                        #   data-squisq-{kind}-* (fx signal chain, cuts, gain, fades, crop,
                        #   group), trim+cuts time map, and the .mediaEdits/ render-store
                        #   layout (audio-only renders, sample-aligned with the source).
                        #   Host contract: docs/media-edits.md
    icons/              # FontAwesome Free catalog (ICONS) + resolveIcon, suggestIcons
                        #   (inline `{[token]}` icon split lives in markdown/convert.ts and
                        #   RESERVES block-template ids: a bare `{[list]}`/`{[map]}`/`{[tree]}`
                        #   is a block tag, never an icon — see TEMPLATE_TOKEN_NAMES /
                        #   isReservedAnnotationToken in templateNames.ts; use the qualified
                        #   `{[fa-solid:list]}` form for the icon)
    recommend/          # Block-content profiler + template recommendations;
                        #   listShape.ts (classifyListShape: what a list is a picture of —
                        #   sequence, timeline, cycle, nested, hierarchy, funnel, figures,
                        #   contrast, overlap, matrix, hub, parallel — from its heading and
                        #   items; `strong` shapes auto-pick their template, `weak` ones
                        #   are only recommended); bodyTemplate.ts (classifyBody: the same
                        #   grading for a body of several parts — compare, groups, pairs,
                        #   insight, callout, keyPoint)
    narration/          # Narration/teleprompter engine: script model (Doc → word tokens +
                        #   syllable estimates + pause classes + block ranges), streaming DSP
                        #   (band features, adaptive VAD, syllable nuclei), voice-adaptive
                        #   pacing controller (pure step fn), live-session composition, and
                        #   the offline banded-DTW aligner (take → word/block timestamps).
                        #   Plus advanceTiming.ts — the OBSERVED sibling of the aligner:
                        #   a presenter's slide advances during a take (SlideAdvanceLog)
                        #   → the same v3 sidecar, with method 'presenter-advance'.
                        #   Pure TS, zero deps, no DOM — deterministic, Node-testable.
    proof/              # Proofing (grammar/spellcheck) support: ProofFinding types, the
                        #   harper LintKind → spelling/grammar/style tier map, {[…]}
                        #   annotation blanking (offset-preserving), joined-segment offset
                        #   mapping for one-call multi-block linting, and the frontmatter
                        #   settings codec (squisq-proofing / -proof-dialect / -proof-
                        #   dictionary; ignores are host-persisted, never in the doc).
                        #   Pure, zero-dep; the harper.js
                        #   adapter lives in editor-react.
```

## Exports

`@bendyline/squisq` exposes 22 subpath entries (canonical list — every entry matches a tsup
build entry and a `package.json` export):

- `@bendyline/squisq/schemas` — Type definitions (Doc, BlockTemplates, Viewport, LayoutStrategy, Theme, themeLibrary, themeCompile, themeValidator, colorUtils, fontStacks, Types, MediaProvider, ImageEditDoc) + how an alert looks: `alertAccent(theme, kind)` / `alertAccents(theme)` (the theme's own blue, green, purple, amber or red, always legible on its background), `ALERT_ICONS`, `alertIconSvg(kind)` and `ALERT_CSS` (the one stylesheet for `.squisq-md-alert` markup; `react/src/styles/doc-animations.css` holds a tested copy)
- `@bendyline/squisq/doc` — Template registry + all 54 templates (`title`, `sectionHeader`, `bigText`, `transcript`, `content`, `statHighlight`, `quote`, `factCard`, `twoColumn`, `dateEvent`, `imageWithCaption`, `leftFeature`, `rightFeature`, `topFeature`, `bottomFeature`, `mediaOnly` — the media-led three render their text as `content` does and give the body's media the full slide width (a band, or the whole slide, via the `native-slot` media layout policy) — `map`, `fullBleedQuote`, `list`, the ten concept templates `cards`, `process`, `cycle`, `layers`, `stats`, `pyramid`, `funnel`, `hub`, `venn`, `matrix` — each draws the items of the body list, `Label: detail`, one build step apiece; `stats` reads `Figure: what it measures` and counts up, `hub` takes `center`, `matrix` takes `xAxis`/`yAxis`, a `venn`'s shared item is labelled `Both:` — `photoGrid`, `definitionCard`, `comparisonBar`, `pullQuote`, `videoWithCaption`, `videoPullQuote`, `dataTable`, `barChart`, `columnChart`, `pieChart`, `donutChart`, `lineChart`, `areaChart`, `scatterChart` — the chart family renders the block's markdown table as a pure-SVG chart via the shared `chart/` engine (column-role params `labelColumn`/`valueColumns`, `stacked` on bar/column, `showTable`/`showLegend`/`showValues`/`unit`), falling back to content rendering when no chartable table exists — `diagram`, `tree`, `timeline`, `layout`, `drawing`, and the six body templates `compare`, `groups`, `pairs`, `insight`, `keyPoint`, `callout`) + agent-oriented `TEMPLATE_AUTHORING_METADATA` + the sole public block→layer API `materializeBlockLayers` + animationUtils + themeUtils + markdownToDoc + docToMarkdown (media annotations re-emitted from `MediaClip.origin`; reconciles each block's current `template`/`templateOverrides` with its heading annotation so programmatic edits round-trip, reusing agreeing annotations verbatim — legacy spellings included — so untouched docs stay byte-identical; pass `DocToMarkdownOptions.defaultTemplate` to match the `defaultTemplate` the doc was parsed with, or every plain heading comes back annotated) + `readableDoc(doc)` (a transformed doc as text: a slide made from a passage keeps its words in template inputs, which `docToMarkdown` leaves out, so this copy gives it a heading and a body and adds the document's title; one-way, never written back over the source) + resolveAudioMapping (now runs `applyNarrationTiming` first and excludes scheduled-media srcs from segment auto-discovery; blocks that play to `audio.segments` get their times in those recordings) + `applyNarrationTiming` (document-anchored narration take + v3 timing sidecar → voice-timed block startTime/duration; author-pinned `duration=`/`startTime=` win with a `narration-pin-conflict` info diagnostic; when the sidecar has word bookmarks it also REBUILDS `doc.captions` from them via `buildCaptionTrack` — bookmark times mapped through the clip's trim/cuts with words trimmed away, cut, or past the take's end dropped — so captions follow the voice instead of keeping `markdownToDoc`'s reading-time estimates; no bookmarks → captions untouched) + **`resolveDataReferences`** (the DATA sibling of `resolveAudioMapping`: async, container-reading, PROJECTION-ONLY — `{[dataTable src=report_files/data/q3.csv]}` blocks (any TABLE_FED template; `sheet`/`anchor`/`headerRow` address inside an .xlsx src, `previewRows` widens the window) get `templateData.headers`/`rows` filled with a bounded preview + `srcStats` `{totalRows,totalCols,previewRows,truncated}`; author data wins, failures become diagnostics (`data-src-missing`/`-no-reader`/`-parse`/`-sheet-missing`), untouched docs return the same object, a caller-owned `tableCache` map memoizes the full-body reader reads — the editor projection re-resolves per debounce, so it passes a container-scoped cache cleared on mediaRevision bumps — and a resolved doc must NEVER be serialized back through `docToMarkdown`) + the `DataSourceReader` seam (`DataSourceTable`/`DataSourceReadOptions` — implementations live in `@bendyline/squisq-formats/data`, keeping core parser-free) + `isDataFilePath` / `dataSidecarPrefix` / `DATA_FILE_EXTENSIONS` (the `<docbasename>_files/data/` convention) + `getPinnedBlockMeta` + `getBlockBodyText` + **video holds its block open** (`videoTiming.ts`): a block lasts at least as long as the videos it plays — body `<video>`/video links and block-anchored video clips that end with the block (not `spillover`, not unlocked), measured from `startAt` through the trim window less cuts. `markdownToDoc` applies authored out-points; `collectVideoDurationSources(doc)` lists the files only a decoder can measure, and `applyVideoDurations(doc, lookup)` re-times blocks with their measured lengths through the SAME timeline layout pass conversion uses (start times, caption phrases, unlocked-video starts, `doc.duration`; returns the input when nothing grows; never mutates). It runs on `markdownToDoc` output BEFORE `resolveAudioMapping`, so pins > recorded narration > max(reading time, video). The editor applies it live in `EditorContext` (react's `useVideoDurations` probe, keyed by src, shared cache); exporters call react's `resolveVideoDurations(doc, { provider })` + custom-templates frontmatter codec + custom-themes frontmatter codec (`readCustomThemesFromFrontmatter` / `writeCustomThemesToFrontmatter`) + `resolveThemeForDoc` (pure doc-scoped theme resolution) + template-param tooling (`TEMPLATE_INPUT_DESCRIPTORS`, `coerceTemplateParams`, `lintTemplateParams`) + `replaceDataFence` (data-fence rewriter) + `parseStandaloneAnnotation` / `isMediaAnnotationName` / `detectPromotableBodyAnnotation` (a paragraph that is exactly one `{[…]}` tag, and the single trailing tag an unannotated section's body carries — whole-paragraph or glued to its last sentence — parsed with the heading grammar; for renderers that show the markdown itself and must not print block tags: formats' `shared/blockTags.ts` `withoutBlockTags` strips them in plain HTML, DOCX, PDF, and EPUB) + `buildChartData` / `normalizeChartTable` (the chart engine's table → series projection; null is "not chartable", the case the chart templates render as content) + the document header/footer model (`HEADER_FOOTER_FRONTMATTER_KEYS`, `readDocHeaderFooter`, `resolveDocHeaderFooter`, `parseHeaderFooter`, `fillHeaderFooterPlaceholders`, `buildSlideChromeLayers`; see `docs/agents/content.md`) + the ASCII diagram codec (`parseAsciiDiagram` / `renderAsciiDiagram` / `detectAsciiDiagram` / `isAsciiDiagramFence` / `isEligibleAsciiFenceLang` / `isExplicitDiagramLang` / `repairAsciiDiagram` / `isRepairableDiagram`, layout helpers `arrangeAsciiDiagram` / `spreadAsciiDiagram` / `ASCII_DIAGRAM_SPREAD_FACTORS` and the position-free comparison `asciiDiagramMeaning`, mapping helpers `asciiDiagramToTemplateData` / `asciiDiagramFromTemplateData` / `asciiDiagramFromBlocks` / `asciiCellToCanvas` / `canvasToAsciiCell`, constants `ASCII_CHAR_W` / `ASCII_CHAR_H`) + the ASCII tree codec (`parseTree` / `renderTree` / `detectTree` / `isTreeFence` / `isEligibleTreeFenceLang` / `isExplicitTreeLang`, mapping helpers `treeToTemplateData` / `treeFromTemplateData` / `treeFromMarkdownList`) + the ASCII timeline codec (`parseAsciiTimeline` / `renderAsciiTimeline` / `detectAsciiTimeline` / `isAsciiTimelineFence` / `isEligibleAsciiTimelineFenceLang` / `isExplicitTimelineLang`, mapping helper `asciiTimelineToTemplateData`) + the Page (linear) mode pipeline: `materializePageSections` / `materializePageSection` (block → variable-height `PageSection` with content slots; doc-level walk applies cover synthesis+dedupe, background rhythm, accent rotation, emphasis curve), `resolvePageStyle` (theme.pageStyle ?? derived default, with transform-page-hint overlay), `resolvePageBlock` / `isTemplatedPageBlock` (typed-input merge shared with canvas embeds), `sectionExtractors` (every template → section kinds; spatial templates + charts → `canvas-embed`), and the page CSS source (`PAGE_BASE_CSS`, `buildPageCssVars`, `buildPageCss`, `pageStyleDataAttributes`) + the Slideshow (slide) mode projection: `buildPreviewDoc` / `documentTitleFromFileName` / `BuildPreviewDocOptions` — the slide-mode sibling of `materializePageSections`, turning a markdown-derived Doc into the flat, player-ready `TemplateBlock` sequence the DocPlayer renders (implicit `sectionHeader` → loss-averse `content`, derived template inputs, interleaved images, synthetic audio clock). The editor preview, HTML slideshow export, and `docToPptx` all run through it, so the slide sequence cannot drift by consumer. `expandDocBlocks` then schedules that sequence; discrete-slide consumers pass `splitLongBlocks: false` + `mergeShortBlocks: false` so the audio-timed path's video-pacing passes neither duplicate nor delete authored slides + the Dashboard mode pipeline: `materializeDashboard` / `composeDashboardLayers` (doc → ONE canvas of cells, each block rendered at its cell's size), the layout model (`DashboardLayoutDefinition` %-rect cells with orientation variants, `validateDashboardLayoutDefinition`, `layoutCapacity`, `transposeCells`, `resolveLayoutCells`), `BUILTIN_DASHBOARD_LAYOUTS` + `chooseDashboardLayout` (auto-pick ladder) + `resolveDashboardLayoutDefinition` + `getDashboardLayoutSummaries` / `listDashboardLayouts`, `resolveDashboardSettings` + `DASHBOARD_FRONTMATTER_KEYS` / `DEFAULT_DASHBOARD_SETTINGS` (`squisq-dashboard-layout`, `squisq-dashboard-title` — title band default ON when a title resolves), and the custom-layout frontmatter codec `readDashboardLayoutsFromFrontmatter` / `writeDashboardLayoutsToFrontmatter` (`squisq-dashboard-layouts`, compact JSON keyed by name), plus the cell-zoom ladder `DASHBOARD_ZOOM_LEVELS` / `normalizeDashboardZoom` / `desiredCellZoom` / `resolveDashboardZooms` (`squisq-dashboard-zoom`, default `auto`: short text-led cells render 1.5×/2× type via a per-cell `fontScale` multiplier, quantized to at most one boost level per dashboard; a cell definition's `zoom` pin wins and autos rally to it), plus the cell-style axis `DASHBOARD_STYLES` / `DASHBOARD_STYLE_IDS` / `DEFAULT_DASHBOARD_STYLE` / `resolveDashboardStyleId` / `buildDashboardCellChrome` / `dashboardCanvasFill` / `dashboardCellAccent` / `stripBlockBackdropLayer` (`squisq-dashboard-style`, default `basic`: `card` / `panel` / `accent` dress each cell with theme-derived chrome — canvas tint, elevation, border, accent bar/wash — while the layout keeps owning the geometry; `DashboardCell.frame` carries the behind/overlay layers and the percentage `contentRadiusPct` a host clips the cell with)
- `@bendyline/squisq/spatial` — Haversine, great-circle paths (`interpolateGreatCircle`, `sampleGreatCircle`, `destinationPoint`), Geohash utilities
- `@bendyline/squisq/storage` — StorageAdapter, MemoryStorageAdapter, LocalStorageAdapter, LocalForageAdapter, ContentContainer, MemoryContentContainer, ScopedContentContainer, createMediaProviderFromContainer
- `@bendyline/squisq/markdown` — Markdown parsing, stringifying, AST types (MarkdownDocument — including the `superscript` / `subscript` inline nodes, whose SOURCE form is inline HTML: micromark hands `<sup>x</sup>` back as three UNPAIRED nodes, and `convertInlineChildren`'s `foldPairedInlineHtml` pass folds a BARE tag pair into one container node so consumers treat it like `strong` instead of rebuilding an empty `<sup></sup>` with the content stranded beside it; `inlineChildrenToMdast` expands it back to the same three tokens, so parse → stringify stays byte-identical. A tag with attributes, an unmatched tag, or a pair split across a formatting boundary stays raw `htmlInline`), tree utilities, **alerts** (`readAlert(node)` → `{ kind, title, customTitle, children }` for a `> [!NOTE]` quote or a `:::note` directive, else null; the quote stays a `blockquote` node carrying `alert` / `alertTitle`, its marker taken out of the children; `MARKDOWN_ALERT_KINDS`, `alertMarkerLine`), frontmatter helpers (incl. `splitFrontmatterBlock` — raw frontmatter/body split preserving comment-only and empty blocks; `setFrontmatterValues` — in-place, order- and comment-preserving, scalars or lists of scalars (`FrontmatterUpdateValue`); `renameFrontmatterKeys` — renames top-level keys in place, everything after the colon byte-identical, skipping a rename whose target stays taken; `readFrontmatterScalar` — types plain text exactly as the parser types a value), HTML sub-DOM, `nestHtmlBlocks(blocks)` / `enclosedMarkdown(textNode)` (for whoever draws HTML elements: a blank line ends an HTML block, so what stands between `<details>` and `</details>` parses as siblings; this gives one block whose place-holding text nodes stand for the Markdown inside), `sanitizeUrl` (also refuses the network path of a Windows share, `\\server\share`), and **markdown source transforms** (`MARKDOWN_SOURCE_TRANSFORMS` registry + `applyMarkdownSourceTransform` / `unwrapMarkdownSource` / `wrapMarkdownSource` / `cleanupMarkdownSource` / `DEFAULT_WRAP_WIDTH` — one-time string→string rewrites of markdown SOURCE TEXT: unwrap forced line wrapping, wrap prose at a column width, canonical house-style cleanup, condensed tables and dividers. Wrap/unwrap rewrite only paragraph prose located by position — headings/tables/code/math/HTML/frontmatter stay byte-identical, hard breaks and inline code/math/HTML/link-resource/mention/`{[…]}` spans are protected, and every transform reparses its output and structurally compares it against the input, degrading to a no-op — or throwing under `strict` — rather than risking corruption. Distinct from `@bendyline/squisq/transform`, the slideshow style pipeline) + `detectMarkdownWrapState` (the document's prevailing wrap convention: `unwrapped`/`wrapped` (+snapped `width`)/`mixed`/`no-prose`; hard-break lines are never wrap evidence and a candidate below 40 columns is inconclusive) + **hosted-video embeds** (`videoEmbed.ts`): `parseVideoEmbedUrl` (YouTube incl. Shorts/live/playlists/`youtu.be`, Vimeo incl. unlisted hashes, Loom, Wistia; scheme-less, protocol-relative, `<…>` and markdown-escaped input; start offsets in every spelling → `startSeconds`) returns a `VideoEmbed` whose `embedUrl` is REBUILT from the validated id on a fixed origin (YouTube → `youtube-nocookie.com`) and whose `watchUrl` is the canonical page link (tracking params dropped), plus `parseVideoEmbedInput` (URL or pasted `<iframe>` embed code), `findBlockVideoEmbed` (a paragraph that is ONLY a link/bare URL to a video, or an HTML block holding one provider iframe), `videoEmbedIframeAttributes` (the ONE attribute set every renderer/exporter emits — keep `referrerpolicy`, YouTube refuses referrer-less embeds), `VIDEO_EMBED_PROVIDERS`. `sanitizeHtmlNodes` now admits a provider `<iframe>` — rebuilt from its parsed id with the canonical attributes (+ integer width/height) — and still drops every other iframe + **SVG islands** (`svgIsland.ts`; see `docs/agents/content.md`): `isSvgIslandLang` / `isSvgIslandFence`, `parseSvgIsland(source, { static? })` → `{ ok, island: { markup, width, height, aspectRatio, title }, diagnostics }` or `{ ok: false, reason: 'empty' | 'not-svg' | 'too-large' | 'too-deep' | 'parse' }` (memoized LRU; never throws), `svgIslandMarkup(island, { color?, replaceCurrentColor? })`, `svgIslandDataUrl(island, { color? })` (base64 — the ONLY form a renderer may show an island in), `SVG_ISLAND_LIMITS` (512 KiB, 20k elements, depth 200, 50k after `<use>` expansion), and for attached `.svg` IMAGES `isSvgImageSource` (a `.svg` path, query/fragment ignored, or an SVG `data:` URL), `svgSourceFromBytes` (UTF-8, BOM dropped) and `svgSourceFromDataUrl` (base64 or percent-encoded)
- `@bendyline/squisq/timing` — Narration/reading time estimation (estimateNarrationTime, estimateReadingTime, countSpokenWords) + caption and chapter files (`formatCaptionsSrt` / `formatCaptionsVtt` over a `CaptionTrack`, `docChapters` → `formatChaptersFfmetadata` / `formatChaptersText`; pure, with an `offset` for a cover pre-roll — the CLI's `video --captions-file` / `--chapters-file` write them)
- `@bendyline/squisq/random` — SeededRandom PRNG, hashString
- `@bendyline/squisq/generate` — Content extraction (`extractContent`, `stripMarkdown`, `mapElementToBlock`), media matching (`extractKeywords`, `calculateKeywordAffinity`, `matchByKeywordAffinity`) and clip selection (`selectSafeZoneClips`, `selectTranscriptClips`). A slideshow from Markdown is `markdownToDoc` + `applyTransform`. `extractContent`/`stripMarkdown` output shapes are a frozen public contract used directly by downstream consumers.
- `@bendyline/squisq/transform` — Slideshow transform pipeline: `applyTransform`, `resolveTransformStyle`, `createTransformStyleRegistry` (explicit caller-owned custom styles; no process-global mutation), 7 built-in styles (`data-driven`, `documentary`, `dynamic-slides`, `magazine`, `minimal`, `narrative`, `headings-and-features`), block analyzer, doc-image extractor. `applyTransform` accepts a canonical style id or a call-scoped `TransformStyleConfig`; caller-owned ids resolve through `TransformOptions.registry`. Historical persisted `dataDriven` remains readable as `data-driven`, but ids/writes are canonical. Style contract v2: `templateMap` (per-style extraction→template remap, translated via `translateTemplateBlock`), `suggestedThemeId` (applied when neither caller nor doc declares a theme), `pacing` (intro/outro bookends), `budget.slidesPerMinute` (duration-based promotion cap), `page` (Page-mode hints — `spacing` overlay + `emphasisCurve`; consumers pass it as `MaterializePageSectionsOptions.transformPage`). Transform output carries provenance: extraction slides get `sourceBlockId`/`sourceCharOffset`, and `sourceStartTime`/`sourceDuration` are real doc-timeline SECONDS derived from the source block's timing (voice-timed when the doc has a narration take) — `allocateTiming` anchors such slides at their narration positions (floats fill the gaps; contiguous timeline), falling back to the historical rescale-to-fit when no anchors exist. Over recordings (`audio.segments` with a `src`) every slide is `timelineLocked`: its own `startTime` is final, a slide that starts late gives way after five seconds so the next one is on time, and a closing slide takes the last seconds, because playback ends with the voice. `sourceStartTime` stays the time the words are spoken; `buildPreviewDoc` drops it when the slides have only the preview clock. **A replaced section's media stays**: its timed clips move to the first slide with its `sourceBlockId` and keep the section's length (`withSectionClips` in `applyTransform.ts`; in a narrated doc a clip keeps its time instead, on the slide then on screen), and the videos of its body are in `contents` of each of its slides with `summaryMode: 'brief'`, each copy starting where the last stopped (`sectionVideos`, `withContinuedVideos`), an online video on the first highlight only. Without narration such a section's first slide starts with the section. Pages, dashboards and text show such a video once (`doc/repeatedVideos.ts`).
- `@bendyline/squisq/versions` — Document version history: `DocumentVersionManager` plus `saveVersion` / `listVersions` / `readVersion` / `revertToVersion` / `pruneVersions` / `coalesceVersions`, `PrunePolicy`, `Version` types, sortable-timestamp + path helpers. Snapshots live inside the same `ContentContainer` as the doc at `.versions/<basename>.<timestamp>.md`, so they ride along through ZIP serialization. Saving history also maintains a container-root `.gitignore` rule for `.versions/`, which keeps snapshots out of Git when the container is persisted as a `*_files/` sidecar folder. **`revertToVersion` is fail-safe:** it snapshots the current state first and, if that snapshot can't be written, ABANDONS the revert (`RevertResult.reason: 'snapshot-failed'`) rather than destroying unrecoverable state. Hosts whose live document lives outside the container (an editor buffer) MUST pass `RevertOptions.content` — otherwise the snapshot reads stale container bytes, or yields `no-document` and the revert declines. Pass `snapshotCurrent: false` when the caller has already preserved the current state itself. A `basename` names the document that is saved and replaced; when the container holds none and the caller has the live text, nothing is written and the result has no `documentPath`. `revertToImageEditVersion` mirrors this contract with `RevertImageEditOptions.doc`.
- `@bendyline/squisq/jsonForm` — JSON Form headless logic. Exports the `SquisqAnnotatedSchema` / `SquisqHints` / `SquisqWhen` / `ControlKind` types, `chooseControl()` (the dispatcher both `<JsonView>` and `<JsonEditor>` use), `fieldWidth()` (the `width` hint), `evaluateWhen()` / `resolveFlag()` (conditional visibility / disabled rules), `inferSchema()` (sample → JSON Schema via genson-js), and JSON Pointer helpers (`getByPointer`, `setByPointer`, `resolveRef`).
- `@bendyline/squisq/imageEdit` — Layered raster authoring: `ImageEditDoc` schema re-exports, state helpers (`addLayer`, `removeLayer`, `reorderLayer`, `updateLayer`, `setCanvas`), persistence (`readImageEditDoc`, `writeImageEditDoc`), version operations (`saveImageEditVersion`, `listImageEditVersions`, etc. — parallels `versions/` over JSON state), `ImageEditVersionManager`, the SVG → raster export, and animated-image inspection (`inspectAnimatedImage(bytes)` → `AnimatedImageInfo` `{format, animated, frameCount, durationMs, playCount}` for GIF / APNG / animated WebP — container structure only, never throws; `mayBeAnimatedImage(srcOrMime)` — the cheap extension/MIME gate, PNG deliberately excluded).
- `@bendyline/squisq/mediaEdit` — Non-destructive audio/video edits: recipe parse/serialize (`parseMediaEdits`, `serializeMediaEdits`, `parseMediaFx`, cuts/crop codecs, `MEDIA_EDIT_PARAMS`), `createMediaTimeMap` (trim + cuts → played time), and the `.mediaEdits/` render store (`mediaRenderKey`, `buildMediaRenderIndex`, manifests, staleness, GC selection). Playback/export substitute processed audio via `resolveMediaSchedule(doc, { processedAudio })`; contract in `docs/media-edits.md`.
- `@bendyline/squisq/icons` — FontAwesome Free catalog (`ICONS`, `IconEntry`, `IconFamily`) and lookup helpers (`resolveIcon`, `canonicalIconToken`, `looksLikeIconToken`, `suggestIcons`, `iconGlyph`).
- `@bendyline/squisq/recommend` — Block-content profiler + template recommendations for the editor's block template picker: `profileBlockContents(nodes, { heading })`, `recommendTemplatesForBlock`, `pickAutoTemplate` (the one template an unannotated section takes; `{ concepts: false }` keeps lists plain), and `classifyListShape({ heading, items, ordered })` → `{ shape, template, confidence: 'strong' | 'weak', inputs?, reason }` — what a list is a picture of. Only a `strong` shape (the author's own structure or words: a numbered list, dates in order, `Figure: caption` items, a heading that says "cycle") is applied automatically; an order the items do not settle (is the first layer the core or the crust?) stays `weak`, and a list from the outside in or the base up comes back with reversed `inputs.items`. `classifyBody(contents, { heading, listShape })` grades a body of several parts the same way (compare, groups, pairs, insight, callout, keyPoint); `profileBlockContents` returns it as `bodyTemplate`.
- `@bendyline/squisq/narration` — Narration/teleprompter engine (pure TS, zero deps, no DOM — deterministic and Node-testable). Script model: `buildNarrationScript` (Doc → `NarrationScript` word tokens with char offsets, syllable estimates, pause classes, per-block ranges; standalone punctuation runs — a lone em-dash/bullet — are marked `spoken: false` with 0 syllables so they display but are never the active-word highlight, never paused on, and add nothing to pacing/alignment) + query helpers (`expectedSyllablesAt`, `wordPosAtExpectedSyllables`, `wordIndexAtChar`, `wordIndexAtTime`) + `estimateSyllables`. Streaming DSP over mono `Float32Array` PCM: `createFeatureState`/`featureStep`/`extractFrameFeatures` (RBJ-biquad 250–3000 Hz band energy, RMS, ZCR), adaptive VAD (`createVadState`/`vadStep` — low-percentile noise floor, hysteresis + hangover, dip-starved rebaseline), syllable-nuclei detection (`createNucleiState`/`nucleiStep`/`detectSyllableOnsets`). Voice-adaptive pacing controller (`createPacingState`/`pacingStep`/`reanchorPacing` — cruise velocity BLENDS the user's set WPM (feedforward, always felt) with the detected syllable rate via `voiceBlend`, so the WPM slider is a real lever and an under-counting detector can't stall the prompter; halts on silence; a FORWARD-ONLY catch-up boost + resync speeds up when the reader is ahead but never drags the highlight backward on a false "prompter ahead" signal) + session composition (`createNarrationSession`/`narrationSessionStep`/`reanchorSession`) + live trace helpers (`traceWordPosAt`/`downsampleTrace`). Offline refinement: `alignNarration` (banded DTW of detected syllables/gaps vs expected syllable/pause slots, optionally band-constrained by the live trace) → per-word timestamps + contiguous per-block `startSec`/`endSec` ranges. Timing sidecar v3 codec: `buildNarrationTimingJson`/`parseNarrationTimingJson` (`NarrationTimingJsonV3` — strict superset of the recorder's v1 `{sourceText, duration, bookmarks}` shape, adding filled word bookmarks + per-block ranges + `cameraOffsetSec`; v1 files parse with empty blocks). `generator` records provenance (`NarrationTimingGenerator` `{name, method, baseWpm?, voice?}`); `NarrationTimingMethod` is `'dsp-align'` (the aligner, the default) | `'presenter-advance'` | `'tts'` (host-generated narration: block and sentence boundaries exact because each was synthesized separately, word times interpolated) | `'transcript-align'` (a recognizer's timed words matched to the script by `alignTranscript`). Hosts producing their own timings pass `BuildNarrationTimingOptions.generator` instead of post-editing the payload; `resolveNarrationTimingGenerator` is the shared default/override rule. Presenter-advance timings (`advanceTiming.ts`) are the OBSERVED alternative to the aligner, for a take where the presenter drove the slides themselves: `recordSlideShown` maintains a first-shown-only, monotonic `SlideAdvanceLog` (a revisit returns the SAME array reference, so it is safe in a React state updater), and `buildAdvanceTimingJson(doc, advances, durationSec)` turns it into the same `NarrationTimingJsonV3` — one entry per `flattenRenderableBlocks` block in document order, contiguous, spanning exactly `[0, duration]`, with `generator.method: 'presenter-advance'` (`NarrationTimingMethod` widens the union) and empty `bookmarks` (no word timings were measured, and they are documented as per-word). Blocks the presenter never reached get ZERO-LENGTH ranges so playback skips them while the sidecar stays complete; `advanceCoverage` reports how many. Char ranges come from `buildNarrationScript` keyed by `blockId` — never positionally, since the script omits blocks with no spoken text. All tuning configs exported with `DEFAULT_*` frozen defaults.
- `@bendyline/squisq/fence` — Host-pluggable fence-renderer contract (`FenceRendererMap` and friends) shared by the react read path and the editor's `HostFenceExtension`.
- `@bendyline/squisq/icon-marker` — Inline icon marker codec (`iconMarker`, `splitIconMarkers`, `stripIconMarkers`) used to embed resolved icons in plain text runs.
- `@bendyline/squisq/proof` — Proofing (grammar + spellcheck) support, pure and zero-dep: `ProofFinding`/`ProofCategory`/`ProofSuggestion`/`ProofDialect` types + `PROOF_DIALECTS`, `LINT_KIND_CATEGORIES`/`categorizeLintKind` (harper's 21 LintKinds → spelling|grammar|style tiers; unknown kinds degrade to style), `blankProtectedSpans`/`dropMaskedFindings` (`{[…]}` annotations blanked to equal-length spaces so engine offsets stay byte-identical — newlines are never blanked either, so a line/column mapping over the result stays exact; findings intersecting blanks dropped. `blankProtectedSpans(text, { markdownCode: true })` additionally blanks markdown CODE — fenced blocks with their info string and inline backtick spans, since a fence is a program and a span is an identifier or a signature. That option is for markdown SOURCE only: the Write view lints plain text where code is a ProseMirror mark, and blanks it during collection instead), `buildJoinedText`/`mapJoinedSpanToSegment`/`PROOF_JOIN_SEPARATOR` (many textblocks → ONE engine call with exact offset round-trips), and the frontmatter codec (`PROOF_FRONTMATTER_KEYS` — `squisq-proofing` / `-proof-dialect` / `-proof-dictionary` only, `DEFAULT_PROOF_SETTINGS`, `readProofingSettings`, `parseProofDictionary`/`formatProofDictionary`, `resolveProofDialect`; ignored findings deliberately have NO frontmatter key — they are host-persisted per document). The harper.js engine adapter + all UI live in `@bendyline/squisq-editor-react`.
- `@bendyline/squisq/table` — The tabular-data VIEW + PROVIDER contract shared by the grid, the sidecar readers, and exports: `TableQueryProvider` (`describe`/`setView`/`rows`/optional `applyEdits`/optional `distinct` — full-SOURCE per-column value sweep powering the grid's filter value picker, nearly free on dictionary-encoded columns/`dispose`) with `TableSchema`/`TableRowsPage`/`TableCellEdit`/`TableEditResult` (`staleView` — an edit touched an active sort/filter column; the UI offers refresh, never auto-re-permutes), and the **view-state grammar**: `parseTableViewState`/`serializeTableViewState` over `sort=Revenue:desc,Region` (multi-term, `:asc|:desc`, default asc) and `filter="Region=West;Revenue>=1000"` (AND-only; text ops `= != ~ !~ ^~ $~` — contains/starts-with/ends-with, CASE-INSENSITIVE by default with a `*` suffix for case-sensitive (`Region=*West`, `FilterClause.caseSensitive`) — plus comparison ops `> < >= <=`; an EMPTY value on `=`/`!=` matches on blankness — `Notes=""` keeps blank cells, `Notes!=""` drops them, the grid's Is empty / Is not empty choices) — names/values quoted CSV-style (`""` doubling, NO backslashes; `^ $ *` are op/modifier chars and force quoting). Parsing never throws: unknown columns/malformed params drop with `ViewIssue`s (`data-view-unknown-column`/`data-view-invalid`). `applyTableViewState` is the pure reference implementation (filter → stable sort, blanks last, numeric columns via the shared `isNumericCellText`/`inferNumericColumn` rule, strings via `makeTableCollator`) that the grid-react worker kernel is parity-tested against. These `sort`/`filter` annotation params ride the OWNING heading (`{[dataTable src=… sort=…]}`), are applied INSIDE the formats readers over the FULL body before windowing, and therefore shape previews and exports — the author's sort IS part of the document.
- `@bendyline/squisq/review` — Plain-data types for the review pipeline, which generalizes proofing to any provider that can comment on a document (`ReviewFinding`, `ReviewSuggestion`, `ReviewRequest`, `ReviewEvent`, `ReviewSeverity`) + `proofFindingToReviewFinding`. The provider contract the editor drives is `@bendyline/squisq-editor-react/review`.
- `@bendyline/squisq/study` — Study cards kept with each section: reading (`readStudyCards`, also in `/doc`), writing (`writeStudyCards`, on the shared accessory-block writer) and making them with a model. Its own entry so card-manager and AI code stays out of an app's startup import of `/doc`.
