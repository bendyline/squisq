<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# squisq-site

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `squisq-site` — Dev/demo site (not published). Its Vite build also publishes the documentation site: the Markdown under the repo-root `docs/` folder, served at `/docs/` beside the editor (see "Documentation site" below)

## Source map

```
site/                   # squisq-site (dev/demo, not published)
  src/
    docsSite/           # The documentation site build (docs/ → dist/docs/): pages rendered
                        #   by markdownDocToPlainHtmlParts into docs/_theme/page.html via
                        #   applyHtmlPageTemplate; live `markdown preview` examples (Doc JSON
                        #   for the standalone player); generated reference tables; API.md
                        #   split per package; link + anchor checking. Pure — the Vite
                        #   plugin (vite.config.ts docsSitePlugin) and docsSite.test.ts
                        #   share it
    sharedMarkdown.ts   # `#md=<base64url>` editor links — the docs' "Open in editor"
    App.tsx             # Sample picker + view switching + the Advanced… options dialog
                        #   (AdvancedOptionsDialog.tsx): switches the data card's calc
                        #   engine between the in-house tier and IronCalc wasm (lazy
                        #   /ironcalc import + Vite `?url` wasm asset), persisted in
                        #   localStorage; switching remounts the editor
    samples.ts          # Sample documents for testing + SAMPLE_GROUPS (the picker's
                        #   category tree, rendered as native <optgroup>s so Playwright's
                        #   selectOption() contract survives; a guard test keeps every
                        #   sample categorized)
    dataSamples.ts      # GENERATED data & calc samples — built in-browser at load time
                        #   (deterministic CSV sidecars + a real XLSX assembled via
                        #   markdownDocToXlsx + patchXlsxCellValues with live formulas),
                        #   so no binary fixtures live in the repo
    documentImport.ts   # Upload → markdown: registry-backed DOCX/PPTX/XLSX/PDF/CSV/TSV/
                        #   parquet/HTML/zip import; prefers a format’s importContainer so
                        #   embedded media AND data sidecars ride along into the editor
                        #   workspace. Opening a CSV/TSV always sidecars (the file IS the
                        #   content: doc = one {[dataTable src=…]} reference); XLSX keeps
                        #   the size threshold; .tsv rides the CSV importer; .parquet
                        #   synthesizes the sidecar container directly
    exportPreparation.ts # What an export renders: prepareRenderedDoc reads in the document's
                        #   files (video lengths, narration, data rows), prepareVideoExportDoc
                        #   then projects it with buildPreviewDoc like the preview
    exportHelpers.ts    # Collecting pictures, sound and the Content Zip. Every export takes an
                        #   onWarning: a file it cannot include is always named to the author
    exportDiagrams.ts   # Diagram pictures and data tables for formats that cannot draw them.
                        #   Pictures take the theme of the page they go on
    plainHtmlExport.ts  # Script-free HTML: one page, a page with its files, linked pages
    quickDownload.ts    # The Download menu's files (the Export dialog builds its own from the
                        #   same helpers)
    ImportProgressModal.tsx # Staged progress + failure dialog shown during those imports
    pdfWorker.ts        # One-time pdfjs worker registration, for PDF import
    ffmpegWasmConfig.ts # Same-origin ffmpeg.wasm core URLs used by MP4/GIF export
    swatches/, deckReview/, crossBrowser/ # Pages the visual review scripts open and capture;
                        #   reviewWaits.ts is what all three wait for first
  public/fonts/         # Self-hosted theme fonts: a face for every curated font stack, credited
                        #   in NOTICE.md (siteFonts.test.ts checks both)
  vite.config.ts        # Serves/copies the pinned ffmpeg core for browser export
```

## Documentation site

The Markdown under `docs/` is published at `squigglysquare.com/docs/` beside the demo editor
(the site root). It is built with Squisq itself — `packages/site/src/docsSite/buildDocsSite.ts`
renders every page with `markdownDocToPlainHtmlParts` and places it into `docs/_theme/page.html`
with `applyHtmlPageTemplate` — by a Vite plugin in `packages/site/vite.config.ts`: `npm run dev`
serves it live at `/docs/`, and `npm run build` writes it to `packages/site/dist/docs/`, which the
Pages deploy already uploads. Authoring conventions: `docs/_theme/README.md`.

- **Only pages listed in `docs/_theme/nav.json` are published** (block pages are listed
  automatically). Top-level `docs/*.md` files not in the nav (dependencies.md, review.md, …) stay
  internal and are linked on GitHub. `docs/API.md` is split into one page per package.
- **Live examples**: a ` ```markdown preview ` fence renders through the standalone player from a
  Doc built at build time (`markdownToDoc` + `buildPreviewDoc`, synthetic audio and cover
  dropped), with an "Open in editor" link (`#md=` — the app reads it in `getInitialSharedMarkdown`).
- **Generated reference** (` ```squisq-docs ` fences): template parameter tables, block settings,
  template and theme lists come from core's catalogs, so new params/themes document themselves.
- `docsSite.test.ts` (in `npm test`) fails on broken links or anchors, examples that fail to
  convert, a built-in template without `docs/blocks/<id>.md`, and leftover `STUB`/`TODO` text.
  When you change behavior an author or integrator sees, update the guide page that describes it.
