<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# @bendyline/squisq-react

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `@bendyline/squisq-react` — React component library (DocPlayer, BlockRenderer, layers, hooks, LinearDocView, MarkdownRenderer, JsonView, inline media players, standalone IIFE bundle). The `/graph` subpath holds `DiagramViewer` (draws a squisq-graph layout: pan/zoom, selection, hover emphasis, keyboard navigation; layers are memoized and hover/selection are a generated stylesheet, so interaction never re-renders the drawing; culls above 600 nodes) plus `useGraphLayout` and the `graphNodeSize` text metrics hosts size nodes with

## Source map

```
react/                  # @bendyline/squisq-react
  src/
    layers/             # ImageLayer, TextLayer, ShapeLayer, VideoLayer, MapLayer, TableLayer,
                        #   TreeLayer (interactive filesystem treeview via <foreignObject>),
                        #   AnnotationOverlay (a block's annotations, drawn by BlockRenderer)
    hooks/              # useAudioSync, useDocPlayback, useViewportOrientation, useAutoSurface,
                        #   useCountClock (numbers counting up on a slide stepped by hand),
                        #   MediaContext, AudioController
    styles/             # doc-animations.css, doc-controls.css (sidebar and bottom strips)
                        #   + JsonView styles
    utils/              # animationUtils (re-exports from core), layerUtils, mapTileUtils
    DocPlayer.tsx       # Main player component
    BlockRenderer.tsx   # SVG-based block renderer
    page/               # Page-mode HTML section components: PageSectionView dispatcher +
                        #   per-kind sections (hero, banner, stat/quote bands, feature split,
                        #   gallery, callout, cards, item list, timeline rail, table, prose)
                        #   + CanvasSection (spatial SVG embeds via materializeBlockLayers)
    LinearDocView.tsx   # "Page" rendition: doc → materializePageSections → variable-height,
                        #   theme-art-directed HTML sections (SVG only for spatial embeds)
    DashboardView.tsx   # "Dashboard" rendition: doc → materializeDashboard → one static canvas
                        #   of absolutely-positioned per-cell BlockRenderers; publishes a minimal
                        #   render API (seekTo resolves when assets settle) for image capture
    MarkdownRenderer.tsx # AST-to-React renderer
    quotes/             # shownText (what an element shows as text, and back to a Range),
                        #   selectedQuote, useQuoteHighlights (CSS Custom Highlight API)
    CaptionOverlay.tsx
    SocialCaptionOverlay.tsx # Reels-style captions: at most two rows, chunks never span audio segments
    socialCaptionLayout.ts # chunking + measured per-character width estimate behind it
    DocProgressBar.tsx
    DocControls*.tsx    # Overlay, Bottom, Sidebar, Slideshow variants + Compact (one 24px row,
                        #   host-colored via --squisq-player-*; DocProgressBar variant="inline")
    DocPlayerWithSidebar.tsx
    InlineVideoPlayer.tsx
    InlineAudioPlayer.tsx
    jsonView/           # <JsonView> read-only renderer for JSON values bound to a schema
    graph/              # /graph subpath: DiagramViewer, useGraphLayout, text metrics, view
                        #   transform math, grid spatial index (never in the root or players)
    standalone-entry.tsx # IIFE bundle entry — used by formats/html and squisq-cli
```

## Exports

`@bendyline/squisq-react` exports most names from the root (not those of `/graph` and `/diagram-pictures`) plus a standalone IIFE bundle:

- Components: DocPlayer, BlockRenderer, CaptionOverlay, SocialCaptionOverlay, DocProgressBar, DocControlsOverlay/Bottom/Sidebar/Slideshow/Compact, DocPlayerWithSidebar, LinearDocView (the Page rendition — variable-height HTML sections; props gained `showCover` + `transformPage` + `variant` — `'document'` is the report register: title-only masthead, em-based heading scale keyed on each section's `data-heading-level`, flat backgrounds, auto-picked templates rendered as prose), DashboardView (the Dashboard rendition — one static canvas of per-cell BlockRenderers via core `materializeDashboard`, plus each cell's style chrome (`style` prop / `squisq-dashboard-style`: basic|card|panel|accent); DocPlayer `displayMode: 'dashboard'` renders it (prop `dashboardStyle`), and in render mode it publishes a minimal SquisqRenderAPI whose `seekTo` resolves when assets settle so single-frame capture waits on the same contract as slides), PageSectionView + CanvasSection + PageViewContext/usePageView (the page section family), MarkdownRenderer (a TOP-LEVEL paragraph that is only a link to a video page, or a provider `<iframe>` block, renders as the player; nested in a list/quote/footnote it stays a link; a ` ```svg ` fence renders through SvgIslandImage; an alert — core's `readAlert` — renders as `.squisq-md-alert`, styled by the tested copy of core's `ALERT_CSS` in `styles/doc-animations.css`), SvgIslandImage (an SVG island as an `<img>` of core's data URL, `currentColor` = the computed text color around it, still under reduced motion; a fence that is not an island renders its `fallback` under a "Couldn't render this SVG" note), VideoEmbedFrame (that responsive provider player + optional caption link; `inline` variant for iframes nested in authored HTML), InlineVideoPlayer, InlineAudioPlayer, AnimatedImageControls (play/pause pill + paused still-frame canvas over an animated GIF/WebP/APNG `<img>` the caller owns; renders nothing for stills — used by MarkdownRenderer images and the editor's image node view), JsonView (read-only viewer for JSON values bound to a Squisq-annotated schema)
- Hooks: useAudioSync, useDocPlayback, useViewportOrientation, useAutoSurface (light/dark surface detection), MediaContext/useMediaProvider/useMediaUrl, useAnimatedImage (inspects blob:/data:/same-origin sources once — never a cross-origin fetch — via core `inspectAnimatedImage`; playback stays the native `<img>` animation, pause lays a still over it, play restarts from frame 0 under a fresh object URL, finite animations flip to `ended`; starts paused under `prefers-reduced-motion`)
- Layers: ImageLayer, TextLayer, ShapeLayer, VideoLayer, VideoEmbedLayer (internal, not exported; a hosted YouTube/Vimeo/… player for the core `videoEmbed` layer; `BlockRenderer`'s `videoEmbeds` prop picks `player` — DocPlayer's CURRENT slide and interactive dashboards only — `poster` (default: thumbnails/previews never load a player) or `placeholder` (render mode: no remote thumbnail, nothing a capture must wait on); the iframe src is re-derived from the layer's page `url` by core `parseVideoEmbedUrl`, never taken from the layer), MapLayer, TableLayer (HTML table embedded via `<foreignObject>`), TreeLayer (interactive filesystem treeview — folder/file icons, connector rails, collapse chevrons — via `<foreignObject>`; interactive in the player, captured expanded in exports), MermaidLayer, SvgLayer (an SVG island as a synchronous SVG `<image>` of core's data URL, re-sanitized from the layer's RAW `source` on every render; a notice in place of a fence that does not sanitize). `BlockRenderer`'s `staticMedia` prop (set wherever render mode is, implied by reduced motion and `animationsEnabled={false}`) draws islands as stills; its `countUps` prop is `final` wherever `blockTime` stands still (a slide stepped by hand, a cover, a dashboard, a page canvas), or a counting number would stay at zero; and `decodeSvgImages(root)` — awaited by the dashboard settle and video frame capture — decodes `data:`/`blob:` SVG `<image>` hrefs
- Styles: `@bendyline/squisq-react/styles` for CSS (covers DocPlayer animations + `<JsonView>`)
- Standalone bundle: `@bendyline/squisq-react/standalone` and `/standalone-source` — IIFE bundle (`PLAYER_BUNDLE`) used by `formats/html` and `cli` to embed a complete player in a single HTML file. `mount()` returns a `SquisqPlayerHandle`; `getHandle(element)` recovers it, and render controls stay instance-scoped rather than being copied onto `window`. `MountOptions.mode` is `'slideshow' | 'video' | 'static' | 'dashboard' | 'flashcards'` — dashboard mounts size their canvas from the host element's box and (in render mode) expose the dashboard render API through the same handle, which is what the CLI's single-frame PNG capture polls for.
