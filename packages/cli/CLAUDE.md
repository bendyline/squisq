<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# @bendyline/squisq-cli

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `@bendyline/squisq-cli` — `squisq` bin command for converting documents (markdown **or** binary DOCX/PPTX/PDF/XLSX/CSV/HTML inputs) to DOCX/PDF/HTML/EPUB/PPTX/XLSX/CSV/MP4/GIF/PNG from the terminal, plus `squisq image` (dashboard → PNG, Chromium-only), `squisq doctor` (environment readiness) and `squisq transform` (markdown source transforms: unwrap/wrap/cleanup/condense) — built on the shared format registry `convert()`

## Source map

```
cli/                    # @bendyline/squisq-cli
  src/
    index.ts            # `squisq` bin entry point (commander-based)
    commands/           # convert (markdown/binary → DOCX/PDF/HTML/EPUB/PPTX/XLSX/CSV via registry),
                        #   video (markdown → MP4/GIF), image (dashboard → PNG, Chromium-only),
                        #   doctor (environment readiness), validate,
                        #   transform (markdown source transforms: unwrap/wrap/cleanup/condense)
    registry.ts         # createCliRegistry — wires the formats registry + CLI-only mp4/gif/png
    api.ts              # Programmatic API surface (exported as `@bendyline/squisq-cli/api`);
                        #   withRenderPage (shared headless page session: media budget, bundle
                        #   variant, SSRF route guard, readiness poll) backs both the video
                        #   frame loop and renderDocToDashboardPng's single screenshot. It
                        #   writes the page into about:blank in parts, so a document with much
                        #   media does not hit the size limit of one browser message
    util/slideshowDoc.ts # toSlideshowDoc: the one buildPreviewDoc step before every MP4/GIF
                        #   render; a Doc that is already slides comes back unchanged
    util/containerMedia.ts # finds the container file a document's media reference names
                        #   (as written, without ./ and ?query/#fragment, percent-decoded)
    util/inputDiagnostics.ts # what is wrong with an input and the files beside it: all of it for
                        #   `validate`, the missing or unreadable files for the other commands
    util/recordingClock.ts # the slides at the times the video shows them over the recordings,
                        #   for --chapters-file
    util/wholeFile.ts   # encodes beside the output and renames it when complete
    util/interrupt.ts   # Ctrl+C during `squisq video`: cancels the render and removes its partial file
```

## Exports

`@bendyline/squisq-cli` ships a `squisq` bin command:

- `squisq convert <input> [--formats <comma-separated-list>] [options]` — converts any supported input (markdown/JSON Doc/`.zip`/`.dbk`/folder **or** an importable binary `.docx`/`.pptx`/`.pdf`/`.xlsx`/`.csv`/`.html`) via the shared registry `convert()`. **`-o, --output <file>` is a single output file (format inferred from extension); `-d, --output-dir <dir>` is the multi-file/output-directory flag; `-f, --formats <list>` selects one or more formats**. PPTX inputs infer the deck's theme + slide layouts **by default** (theme/custom-template frontmatter + heading annotations in the converted output); opt out with `--no-infer-theme` / `--no-infer-layouts`. An explicit `--theme <id>` still wins over an inferred theme. XLSX inputs split each worksheet into its data islands by default; `--no-xlsx-regions` restores whole-sheet tables and `--no-xlsx-formulas` drops the companion formulas table. DOCX inputs list what Markdown cannot hold (`import-loss` diagnostics); `--tracked-changes accept|reject|mark` settles tracked changes and `--keep-paper` reads page setup, styles and sections too. `--template <file>` starts DOCX output from a Word file and gives PDF output its styless.
- `squisq video <input> [options]` — markdown → MP4 or GIF via headless render + the locally installed ffmpeg
- `squisq image <input> [options]` — the document's Dashboard rendition → PNG via headless single-frame capture (Chromium only, no ffmpeg). `--resolution <preset>` from `DASHBOARD_RESOLUTIONS` (default `fhd`) or `--width`/`--height` (both together; odd dimensions legal), `--layout <id|auto>` validated against the doc's own custom layouts + built-ins, `--style basic|card|panel|accent` for the cell dressing (unset defers to the doc's own `squisq-dashboard-style`), `--title`/`--no-title` for the title band. Also registered as the CLI-only `png` convert format (`convert -f png`); a bare `convert` still never launches a browser
- `squisq transform <input> --ops <list>` — one-time markdown SOURCE transforms from core's `MARKDOWN_SOURCE_TRANSFORMS` registry, applied in order (`unwrap`, `wrap` with `--width <n>` default 80, `cleanup`, `condense`). Result → stdout by default (status on stderr); `-o <file>` writes a file (guarded by `--overwrite`), `--in-place` rewrites the input. Runs strict: a transform that cannot prove structural equivalence exits 1 instead of emitting. Exit codes 0/1/2 (2 = unreadable input, or bytes that are not UTF-8 text — never decode those leniently, the result may replace the file). NOT the same thing as the `--transform <style>` slideshow-style flag on `convert`/`video`.
- `squisq validate <input>` — reports a document's diagnostics with line numbers; `--json` for machine-readable output, `--strict` fails on warnings. Exit codes 0/1/2 (2 = unreadable input)
- `squisq doctor` — reports environment/runtime readiness for the conversion + video/image pipelines (per-feature lines: video/gif need ffmpeg + Chromium; the PNG image needs Chromium only)
- Programmatic API at the `@bendyline/squisq-cli/api` subpath for consumers who want to invoke the same conversion pipeline without spawning a process
