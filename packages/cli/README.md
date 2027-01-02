# @bendyline/squisq-cli

Command-line tool and programmatic API for converting Squisq documents between DOCX, PPTX, PDF, XLSX, CSV, HTML, EPUB, Markdown, and container ZIP — and rendering them to MP4 video or animated GIF. Reads Markdown, binary documents (`.docx`/`.pptx`/`.pdf`/`.xlsx`/`.csv`/`.html`), ZIP/`.dbk` containers, folders, or pre-built Doc JSON as input.

Part of the [Squisq](https://github.com/bendyline/squisq) monorepo.

[![npm](https://img.shields.io/npm/v/@bendyline/squisq-cli)](https://www.npmjs.com/package/@bendyline/squisq-cli)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/bendyline/squisq/blob/main/LICENSE)

## Install

```bash
npm install -g @bendyline/squisq-cli
```

For `squisq video` (and `convert` to `mp4` or `gif`) you also need:

- ffmpeg — resolved from the `SQUISQ_FFMPEG` env var, then your `PATH` (`brew install ffmpeg` / `apt install ffmpeg` / `winget install ffmpeg`), then an optionally-installed `ffmpeg-static` package.
- A Playwright-managed Chromium for headless frame capture (e.g. `npx playwright install chromium`)

Run `squisq doctor` to check the video toolchain. Document conversion to non-video formats has no native requirements.

## Commands

### `squisq convert <input>`

Convert a document to one or more formats. Input can be Markdown or a binary document (`.docx`, `.pptx`, `.pdf`, `.xlsx`, `.csv`, `.html`), a `.zip`/`.dbk` container, or a folder. Conversion goes through Squisq's `MarkdownDocument` pivot model and preserves most of the flavor of the document (structure, formatting, tables, images) — it is not a lossless round-trip.

```bash
squisq convert input.md -o report.docx           # single file; format inferred from extension
squisq convert report.docx -o report.md           # binary input → markdown
squisq convert input.md --formats pptx             # single format to the default output dir
squisq convert input.md --formats docx,pptx,pdf    # multiple formats
squisq convert project.dbk --output-dir ./out --formats html,docx
squisq convert input.md --theme cinematic --transform magazine --formats pptx
```

| Option                | Description                                                                                                        | Default       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------- |
| `-o, --output <file>` | **Single** output file; format inferred from its extension (cannot combine with `--formats`)                       | —             |
| `-d, --output-dir`    | Output directory (multi-format mode)                                                                               | same as input |
| `-f, --formats`       | Comma-separated: `docx`, `pptx`, `pdf`, `html`, `htmlzip`, `epub`, `dbk`, `md`, `xlsx`, `csv`, `mp4`, `gif`, `png` | default set   |
| `--overwrite`         | Replace existing output files (otherwise the run refuses and exits non-zero)                                       | off           |
| `-t, --theme`         | Squisq theme id — built-in or a custom theme inlined in the doc's frontmatter                                      | none          |
| `--transform`         | Transform style applied before export (e.g. `documentary`, `magazine`, `minimal`)                                  | none          |
| `--no-auto-templates` | Disable content-aware template auto-picking for unannotated headings                                               | (auto on)     |
| `--keep-paper`        | DOCX input: read its page setup, styles, sections and contents tables too                                          | text only     |
| `--tracked-changes`   | DOCX input: `accept` or `reject` tracked changes, or `mark` them as `<ins>` and `<del>`                            | `accept`      |
| `--template <file>`   | DOCX and PDF output: take styles, headers and sections from this `.docx` or `.dotx`                                | none          |

Notes:

- **A bare `convert <input>`** (no `-o` or `--formats`) writes a default set that excludes `md`, `xlsx`, `csv`, `mp4`, `gif` and `png`.
- **Existing files are never overwritten by default.** A bare `convert report.md` writes several files next to the input; if any already exists the run refuses up front (before converting anything) and exits 1. Pass `--overwrite` to replace them. The flag is `--overwrite`, not `-f`, because `-f` is `--formats`. There is no prompt — this stays scriptable.
- **A Word file's losses are listed.** When a `.docx` input holds something Markdown can't, such as comments, charts or merged cells, the run says how many were left out or changed.
- **An unknown `--formats` id is a hard error.** `-f docx,pfd` fails with `Unknown format: "pfd" (did you mean "pdf"?)` and produces nothing, rather than warning and exiting 0 with the PDF silently missing.
- `html` produces a single self-contained file with the standalone player inlined (static mode); `htmlzip` produces a `<name>.html.zip` archive with external assets and optional audio.
- `epub` embeds images from the input container and, when the doc has narration segments, generates EPUB 3 Media Overlays.
- `xlsx` export is tables-only; `csv` export emits the first table; `mp4` and `gif` require the render toolchain (see Install), and `png`, the Dashboard image, Chromium only.
- `dbk` re-serializes the input container as a ZIP.

### `squisq video <input> [output]`

Render a document to MP4 or animated GIF. Playwright captures deterministic frames from a headless player page; native ffmpeg encodes H.264 + AAC for MP4 or a generated global palette for GIF. Documents with Mermaid fences automatically use the full standalone player so diagrams are captured; other documents keep the smaller light player. GIF has no audio track.

```bash
squisq video input.md output.mp4
squisq video input.md output.gif
squisq video input.md --format gif --no-animations
squisq video project.dbk --quality high --fps 30
squisq video ./my-folder --orientation portrait --captions social
squisq video input.md -t documentary --transform magazine --cover-preroll 1.5
squisq video doc.json -o out.mp4
```

| Option                             | Description                                                                    | Default                   |
| ---------------------------------- | ------------------------------------------------------------------------------ | ------------------------- |
| `-o, --output`                     | Output `.mp4` or `.gif` path; extension selects the format                     | `<input>.mp4`             |
| `--format`                         | `mp4` or `gif`                                                                 | inferred, otherwise `mp4` |
| `--fps`                            | Frames per second (MP4 1–120; GIF 1–100)                                       | MP4 30; GIF 10            |
| `--quality`                        | MP4-only quality: `draft`, `normal`, or `high`                                 | normal                    |
| `--orientation`                    | `landscape` or `portrait`                                                      | landscape                 |
| `--captions`                       | `off`, `standard`, or `social`                                                 | MP4 off; GIF standard     |
| `--animations` / `--no-animations` | Enable/disable layer animations and block transitions                          | MP4 enabled; GIF disabled |
| `--loop`                           | GIF repeat count (`0` forever, `-1` no loop)                                   | 0                         |
| `--max-colors`                     | GIF palette size, 2–256                                                        | 256                       |
| `--dither`                         | GIF dithering: `bayer`, `sierra2_4a`, or `none`                                | `sierra2_4a`              |
| `--bayer-scale`                    | Ordered Bayer strength, 0–5                                                    | 3                         |
| `-t, --theme`                      | Squisq theme id to apply                                                       | none                      |
| `--motion`                         | Motion profile: `calm`, `documentary` or `vibrant`                             | doc's, then theme's       |
| `--transform`                      | Transform style to apply before rendering                                      | none                      |
| `--cover-preroll`                  | Seconds of cover-slide pre-roll before the story starts                        | doc's, else 2             |
| `--captions-file`                  | Also write the captions to a file: `.srt`, or `.vtt` (WebVTT) by extension     | none                      |
| `--chapters-file`                  | Also write the chapters: `.txt` as a timestamp list, otherwise FFmpeg metadata | none                      |
| `--width` / `--height`             | Dimension overrides in pixels — **must be even**                               | MP4 1080p; GIF 960×540    |
| `--overwrite`                      | Replace an existing output file (otherwise refuse and exit non-zero)           | off                       |
| `--no-auto-templates`              | Disable content-aware template auto-picking for unannotated headings           | (auto on)                 |
| `--frame-transport`                | MP4 frame delivery: `pipe` (stream stills to ffmpeg) or `memory`               | `pipe`                    |
| `--capture-format`                 | MP4 still captured per frame: `png` or `jpeg` (pipe only)                      | high `png`, else `jpeg`   |
| `--frames-dir`                     | MP4 only: spool every captured still here and keep it after the run            | none                      |
| `--resume`                         | MP4 only: reuse stills an identical render spooled in `--frames-dir`           | off                       |

Notes:

- **Dimensions must be even.** `--width 851` is rejected immediately — before the document is read or a browser launches — with `Video width must be an even number of pixels (got 851) … Use 850 or 852.` Odd values are rejected rather than rounded, so a render never silently ships at a size you did not ask for. The rule is the same for MP4 and GIF, and matches browser export.
- **An existing output file is never overwritten by default.** The check runs before rendering, so a colliding path costs you a second rather than a full capture. Pass `--overwrite` to replace.
- FFmpeg failures report the one relevant line (e.g. `[libx264] width not divisible by 2 (851x480) (exit code 1)`) rather than dumping the whole command line and stderr buffer.
- **MP4 frames stream to ffmpeg as they are captured.** Memory stays flat for a story of any length; `--frame-transport memory` restores the old retain-then-encode path, which is bounded to a few seconds of 1080p photo slides. With `--frames-dir`, the `generation` field in `manifest.json` names the subdirectory containing the current stills. `--resume` reuses completed frames when the render settings, player and embedded assets match. A fresh render gets its own subdirectory. Older generations and legacy flat frames stay on disk until you remove them.
- **Portrait and custom sizes are composed natively.** The render page pins the player's viewport to the export size; a player bundle that ignores it fails the run before capture instead of producing a letterboxed landscape layout.

### `squisq image <input> [output]`

Render a document's **Dashboard** rendition — every block arranged on one
canvas — to a PNG image. Needs Playwright Chromium only (no ffmpeg; this is a
single-frame capture, not a video encode). The layout comes from the doc's
`squisq-dashboard-layout` frontmatter (or `--layout`), defaulting to the
auto-pick that chooses the smallest built-in layout fitting the block count;
the document-title band renders by default and `--no-title` hides it. `--style`
picks the cell dressing (`basic`, `card`, `panel`, `accent` — all theme-derived),
defaulting to the doc's `squisq-dashboard-style`.

```bash
squisq image input.md output.png
squisq image input.md --resolution 4k
squisq image input.md --resolution square --layout grid-2x2
squisq image input.md --style card
squisq image input.md --width 1280 --height 720 --no-title
squisq image input.md -t documentary --transform magazine
```

| Option                   | Description                                                                                                | Default       |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------- |
| `-o, --output`           | Output `.png` path                                                                                         | `<input>.png` |
| `--resolution`           | Named preset: `hd`, `fhd`, `4k`, `square`, `square-2k`, `portrait`, `portrait-4k`, `standard`              | `fhd`         |
| `--width` / `--height`   | Custom pixels (both required together; excludes `--resolution`). 64–7680 per axis, ≤33 MP; odd values fine | preset        |
| `--layout`               | Dashboard layout id (built-ins or a doc-defined custom layout), or `auto`                                  | `auto`        |
| `--style`                | Cell style variant: `basic`, `card`, `panel`, `accent` (all theme-derived)                                 | doc setting   |
| `--title` / `--no-title` | Show/hide the document-title band                                                                          | shown         |
| `--format`               | Output format (`png`)                                                                                      | `png`         |
| `-t, --theme`            | Squisq theme id to apply                                                                                   | none          |
| `--transform`            | Transform style to apply before rendering                                                                  | none          |
| `--overwrite`            | Replace an existing output file (otherwise refuse and exit non-zero)                                       | off           |
| `--no-auto-templates`    | Disable content-aware template auto-picking for unannotated headings                                       | (auto on)     |

The same export is available through the registry as `squisq convert <input> -f png`.

### `squisq doctor`

Preflight the rendering toolchain: reports the resolved ffmpeg path, version, and which source it came from (`SQUISQ_FFMPEG` env / `PATH` / `ffmpeg-static`) with an install hint when missing, attempts a headless Chromium launch, reports the Node version, and summarizes per-feature readiness (video/GIF need ffmpeg + Chromium; the dashboard PNG image needs Chromium only).

```bash
squisq doctor
```

### `squisq validate <input>`

Structurally validate a `.md` file, `.zip`/`.dbk` container, or folder. Reports unknown templates (with did-you-mean), unparsed `{[…]}` annotations, malformed heading attributes, unresolved connections, duplicate ids, bad data fences, and missing asset references — with line numbers.

```bash
squisq validate input.md
squisq validate project.dbk --json
squisq validate ./my-folder --strict
```

| Option     | Description                               |
| ---------- | ----------------------------------------- |
| `--json`   | Emit diagnostics as machine-readable JSON |
| `--strict` | Exit non-zero on warnings too             |

Diagnostics are reported at three severities — `error`, `warning`, and `info` (info is counted and shown separately). Exit codes depend on **errors** only: `0` clean, warnings-only, or info-only; `1` errors (or any warning with `--strict`); `2` input unreadable.

### `squisq transform <input>`

The `condense` operation compacts table padding and decorative dividers while
retaining table data, alignment, code, citations, and attribution. It verifies
structural equivalence before returning. When combining operations, put
`condense` after `cleanup` so serialization does not reintroduce padding.

Apply one-time markdown **source** transforms to a `.md` file, in the order given: `unwrap` (remove forced line wrapping so each paragraph is one line — hard breaks kept), `wrap` (hard-wrap paragraph prose at a column width on word boundaries — code, tables, and headings untouched), and `cleanup` (canonical house-style normalization: bullets, emphasis, headings, table padding, spacing; annotations and frontmatter preserved). Not to be confused with the `--transform <style>` slideshow-style flag on `convert`/`video` — this command rewrites the markdown text itself.

The transformed markdown goes to stdout by default (status messages go to stderr, so it pipes cleanly).

```bash
squisq transform doc.md --ops unwrap
squisq transform doc.md --ops unwrap,cleanup > cleaned.md
squisq transform doc.md --ops wrap --width 100 --in-place
squisq transform doc.md --ops cleanup -o cleaned.md
squisq transform doc.md --ops condense -o compact.md
```

| Option         | Description                                                                            |
| -------------- | -------------------------------------------------------------------------------------- |
| `--ops <list>` | Comma-separated transforms, applied in order (`unwrap`, `wrap`, `cleanup`, `condense`) |
| `--width <n>`  | Column width for `wrap` (20–500, default 80)                                           |
| `-o <file>`    | Write the result to a file (refuses to overwrite without `--overwrite`)                |
| `--in-place`   | Rewrite the input file (conflicts with `-o`)                                           |
| `--overwrite`  | Allow `-o` to replace an existing file                                                 |

Transforms run in strict mode: each one reparses its output and structurally compares it against the input document; if equivalence cannot be proven, the command exits `1` without emitting anything. The input must be UTF-8 text: a file in another encoding, or a binary file, is refused and left as it is. Exit codes: `0` success, `1` transform/output failure, `2` input unreadable.

## Input Formats

`convert`, `video`, `image` and `validate` accept every input below; `transform` takes a Markdown file only.

| Input         | Description                                               |
| ------------- | --------------------------------------------------------- |
| `.md` file    | Plain Markdown file                                       |
| Binary docs   | `.docx`, `.pptx`, `.pdf`, `.xlsx`, `.csv`, `.html`        |
| `.zip`/`.dbk` | Container archive with document + embedded media          |
| Folder        | Directory with a Markdown file and associated media files |
| `.json` file  | Pre-built Doc JSON                                        |

## Programmatic API

Import `@bendyline/squisq-cli/api` to use the same pipeline as a library from Node.js — no shell-out required. Like the CLI, `renderDocToMp4` and `renderDocToGif` require ffmpeg and a Playwright-managed Chromium.

### `convert()`

A pre-bound wrapper over `@bendyline/squisq-formats`' `convert()` that injects the CLI's format registry (every built-in exporter plus the CLI-only `mp4`, `gif` and `png` formats) and a default `resolvePlayerScript` (so HTML/player-embedding exports work out of the box). Both are overridable via `options`. `createCliRegistry()` returns that same registry for direct use.

```ts
import { convert, createCliRegistry, ConversionError } from '@bendyline/squisq-cli/api';

const result = await convert({ kind: 'markdown', markdown: '# Hello' }, 'docx');
// result.bytes (Uint8Array), result.mimeType, result.suggestedFilename, result.warnings
```

`ConversionError` (with a stable `code`) and the `ConvertSource` / `ConvertOptions` / `ConversionResult` / `FormatRegistry` types are re-exported for convenience.

### `renderDocToMp4`

```ts
import { renderDocToMp4, readInput } from '@bendyline/squisq-cli/api';

// Load a document from disk (.md, .zip/.dbk, folder, or Doc .json)
const input = await readInput('./my-article.md');

// `doc` is always normalized and ready to render. `markdownDoc` is present
// only when the source was markdown-shaped; `sourceFormat` identifies the input.
const { doc, container, markdownDoc, sourceFormat } = input;

// Render to MP4
const result = await renderDocToMp4(doc, container, {
  outputPath: './output.mp4',
  fps: 30, // default 30
  quality: 'high', // 'draft' | 'normal' | 'high' (default 'normal')
  orientation: 'landscape', // 'landscape' | 'portrait' (default 'landscape')
  captionStyle: 'social', // 'off' | 'standard' | 'social' (default 'off')
  animationsEnabled: false, // static slide changes; media/timing remain active
  coverPreRoll: 2, // seconds of cover-slide pre-roll (default 0)
  coverPlayback: 'preroll', // 'overlay' runs the story under the cover
  frameTransport: 'pipe', // 'pipe' (default; streams stills to ffmpeg) | 'memory'
  captureFormat: 'png', // 'png' | 'jpeg' (default: png for high quality, jpeg otherwise)
  framesDir: './frames', // optional: keep every still + manifest; with resume: true, reuse them
  onFrame: ({ index, totalFrames, captureMs, reused }) => {}, // per-frame throughput hook
  onProgress: (phase, pct) => console.log(`${phase}: ${pct}%`),
});
// result: { duration, coverPreRoll, frameCount, outputPath, warnings, reusedFrameCount?, framesDir?, frameFilesDir? }

console.log(`Rendered ${result.frameCount} frames (${result.duration}s) → ${result.outputPath}`);
```

The container's audio segments become the MP4's audio track; timed media clips and block videos found in the doc are embedded and mixed at their scheduled positions, each video with its own sound. `result.warnings` names every audio file the container does not hold or FFmpeg cannot decode, and the hosts of outside files the render did not fetch; the MP4 is made without them.

The capture page loads nothing from the network, so a theme font the rendering
machine lacks (any Google Fonts stack, such as warm-earth's `DM Sans` body)
renders in a fallback face. Pass the font files as `fonts`, one entry per file;
every renderer here (MP4, GIF, cover and dashboard PNG) accepts them:

```ts
const fonts: RenderFontFace[] = [
  { family: 'DM Sans', data: await readFile('DMSans-Variable.woff2'), weight: '100 1000' },
  {
    family: 'DM Sans',
    data: await readFile('DMSans-VariableItalic.woff2'),
    weight: '100 1000',
    style: 'italic',
  },
];
await renderDocToMp4(doc, container, { outputPath: './output.mp4', fonts });
```

`format` defaults to `'woff2'` (also `'woff'`, `'truetype'`, `'opentype'`), and
`unicodeRange` takes a CSS `unicode-range` for a file holding one subset.

### `renderDocToGif`

```ts
import { renderDocToGif } from '@bendyline/squisq-cli/api';

const result = await renderDocToGif(doc, input.container, {
  outputPath: './output.gif',
  fps: 10,
  captionStyle: 'off', // override the default 'standard' captions
  animationsEnabled: false,
  maxColors: 256,
  loop: 0,
});
```

GIF defaults to 960×540 landscape (540×960 portrait), 10 fps, standard
captions, an infinite loop, and disabled slide animations/transitions. Set
`captionStyle: 'off'` to omit captions. Embedded video still advances, but all
audio is omitted and reported through `result.warnings`.

### `renderDocToDashboardPng`

```ts
import { renderDocToDashboardPng } from '@bendyline/squisq-cli/api';

const result = await renderDocToDashboardPng(doc, input.container, {
  outputPath: './dashboard.png',
  resolution: 'square', // or width/height for custom pixels
  layout: 'grid-2x2', // 'auto' picks by block count; default: the document's setting
  style: 'card', // 'basic' | 'card' | 'panel' | 'accent'; default: the document's setting
  title: true,
});
// result: { bytes: Uint8Array, width, height, warnings, outputPath? }
```

Renders the Dashboard rendition to a single PNG. Needs Playwright Chromium
only — no ffmpeg. `resolution` names a preset from `DASHBOARD_RESOLUTIONS`
(default `fhd`, 1920×1080); explicit `width`/`height` (both together) replace
it. Apply a theme upstream (`{ ...doc, themeId }`), the same convention the
video renderers use.

### Native frame encoding

For callers that already have PNG frames and do not need Playwright capture,
the API exposes the native FFmpeg layer directly:

```ts
import { framesToGifNativeBytes, framesToMp4NativeBytes } from '@bendyline/squisq-cli/api';

const mp4 = await framesToMp4NativeBytes('/usr/bin/ffmpeg', pngFrames, audioBytes, {
  fps: 30,
  quality: 'high',
});

const gif = await framesToGifNativeBytes('/usr/bin/ffmpeg', pngFrames, {
  fps: 10,
  width: 960,
  height: 540,
});
```

The path variants write to a caller-supplied output; each `Bytes` variant returns
a `Uint8Array`. MP4 pads short audio with silence so narration cannot truncate
the timeline. GIF uses a compression-friendly diff palette and changed-rectangle
application.

### `extractThumbnails`

Extract JPEG thumbnails from the first frame of a rendered video:

```ts
import { extractThumbnails } from '@bendyline/squisq-cli/api';

await extractThumbnails({
  videoPath: './output.mp4',
  outputDir: './thumbs',
  slug: 'my-article', // filenames: {slug}-{width}x{height}.jpg
  sizes: [
    { name: 'og', width: 1200, height: 630, filter: 'scale=1200:630' },
    { name: 'thumb', width: 480, height: 270, filter: 'scale=480:270' },
  ],
  force: false, // overwrite existing files (default false)
});
```

### Other exports

- `readInput(inputPath)` → `{ doc: Doc, container: ContentContainer, markdownDoc?: MarkdownDocument, sourceFormat: FormatId }`, plus `diagnostics` for data files that could not be read and skipped audio
- `MemoryContentContainer` (re-export from `@bendyline/squisq/storage`)
- `VideoQuality`, `VideoOrientation` types (re-exports from `@bendyline/squisq-video`)
- `DASHBOARD_RESOLUTIONS`, `DEFAULT_DASHBOARD_RESOLUTION`, `resolveDashboardDimensions`, `validateDashboardImageDimensions` (re-exports from `@bendyline/squisq-video`)

See the full [API Reference](https://github.com/bendyline/squisq/blob/main/docs/API.md#bendylinesquisq-cli) for all types and options.

## Related Packages

| Package                                                                              | Description                                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| [@bendyline/squisq](https://www.npmjs.com/package/@bendyline/squisq)                 | Headless core — schemas, templates, markdown           |
| [@bendyline/squisq-formats](https://www.npmjs.com/package/@bendyline/squisq-formats) | DOCX/PDF/HTML/EPUB/PPTX converters (used by `convert`) |
| [@bendyline/squisq-video](https://www.npmjs.com/package/@bendyline/squisq-video)     | Headless video rendering foundation (used by `video`)  |
| [@bendyline/squisq-react](https://www.npmjs.com/package/@bendyline/squisq-react)     | React components + standalone player bundle            |

## License

[MIT](https://github.com/bendyline/squisq/blob/main/LICENSE)
