<p align="center">
  <img src="packages/site/public/res/squisq.jpg" alt="Squisq" width="128" />
</p>

# Squiggly Square (squisq)

> **Try the editor at [squigglysquare.com](https://squigglysquare.com), and read the [documentation](https://squigglysquare.com/docs/).**

Squiggly Square is a core library, set of React components, and format interop elements for creating rich multimedia documents from standard Markdown. Authors annotate headings with [Squiggly Square tags](docs/SquigglySquare.md) — a lightweight `{[ ]}` syntax that maps content to visual templates (slides, photo grids, pull quotes, stat highlights, and more). The library parses the Markdown, expands the annotations into a block/layer document model, and renders the result as resolution-independent SVG — all with zero build-time preprocessing.

[![CI](https://github.com/bendyline/squisq/actions/workflows/ci.yml/badge.svg)](https://github.com/bendyline/squisq/actions/workflows/ci.yml)
[![npm @bendyline/squisq](https://img.shields.io/npm/v/@bendyline/squisq)](https://www.npmjs.com/package/@bendyline/squisq)
[![npm @bendyline/squisq-react](https://img.shields.io/npm/v/@bendyline/squisq-react)](https://www.npmjs.com/package/@bendyline/squisq-react)
[![npm @bendyline/squisq-formats](https://img.shields.io/npm/v/@bendyline/squisq-formats)](https://www.npmjs.com/package/@bendyline/squisq-formats)
[![npm @bendyline/squisq-editor-react](https://img.shields.io/npm/v/@bendyline/squisq-editor-react)](https://www.npmjs.com/package/@bendyline/squisq-editor-react)
[![npm @bendyline/squisq-video](https://img.shields.io/npm/v/@bendyline/squisq-video)](https://www.npmjs.com/package/@bendyline/squisq-video)
[![npm @bendyline/squisq-video-react](https://img.shields.io/npm/v/@bendyline/squisq-video-react)](https://www.npmjs.com/package/@bendyline/squisq-video-react)
[![npm @bendyline/squisq-cli](https://img.shields.io/npm/v/@bendyline/squisq-cli)](https://www.npmjs.com/package/@bendyline/squisq-cli)

Open-source monorepo providing reusable libraries for document/block rendering, spatial utilities, and format conversion. Framework-agnostic at the core, with a React component layer on top.

## Packages

| Package                                                   | Description                                                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [`@bendyline/squisq`](packages/core)                      | Headless utilities — schemas, templates, spatial math, Markdown, storage                                             |
| [`@bendyline/squisq-react`](packages/react)               | React components — DocPlayer, BlockRenderer, layers, hooks                                                           |
| [`@bendyline/squisq-formats`](packages/formats)           | Format converters — DOCX, PDF, HTML, EPUB, PPTX, XLSX, CSV + `convert()` registry                                    |
| [`@bendyline/squisq-editor-react`](packages/editor-react) | React editor shell — raw/WYSIWYG/preview modes                                                                       |
| [`@bendyline/squisq-video`](packages/video)               | Cross-runtime video/GIF helpers plus browser-based ffmpeg.wasm encoding                                              |
| [`@bendyline/squisq-video-react`](packages/video-react)   | React browser export UI — MP4 with audio or animated GIF via WebCodecs + ffmpeg.wasm                                 |
| [`@bendyline/squisq-graph`](packages/graph)               | Graph layout for diagrams, inline or in a Web Worker                                                                 |
| [`@bendyline/squisq-calc`](packages/calc)                 | Spreadsheet calculation engines                                                                                      |
| [`@bendyline/squisq-grid-react`](packages/grid-react)     | Virtualized data grid for sidecar tables                                                                             |
| [`@bendyline/squisq-cli`](packages/cli)                   | CLI tool — markdown **and** binary conversion, MP4/GIF rendering, `squisq transform` source cleanup, `squisq doctor` |

## Documentation

**[squigglysquare.com/docs](https://squigglysquare.com/docs/)** — the documentation site, built from the Markdown in [`docs/`](docs):

- **Guide** — for authors: getting started, the editor, the format and its tags, themes, page view, HTML page templates, dashboards, diagrams, data and charts, media, narration, import and export, and the CLI
- **Block gallery** — every built-in block with live examples and its parameters
- **Developers** — overview, installation, quick start, concepts, task guides, and complete sample apps
- **API reference** — every exported function, component, and type, one page per package (source: [docs/API.md](docs/API.md))

Also in the repo: the full [Squiggly Square format specification](docs/SquigglySquare.md), each package's README, and [MIGRATION.md](MIGRATION.md) for every v1.5 and v2.0 API rename and removal. To work on the docs, see [docs/\_theme/README.md](docs/_theme/README.md); `npm run dev` serves them at `/docs/`.

## Quick Start

```bash
npm install @bendyline/squisq @bendyline/squisq-react
```

```tsx
import { DocPlayer } from '@bendyline/squisq-react';
import '@bendyline/squisq-react/styles';

function App() {
  return <DocPlayer doc={myDoc} />;
}
```

### Subpath Imports

Each package exposes targeted subpath entries so you can import only what you need:

```ts
import type { Doc, TemplateBlock } from '@bendyline/squisq/schemas';
import { haversineDistance } from '@bendyline/squisq/spatial';
import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
import { unwrapMarkdownSource, wrapMarkdownSource } from '@bendyline/squisq/markdown';
import { markdownDocToDocx } from '@bendyline/squisq-formats/docx';
```

## Development

```bash
# Install dependencies (runs `npm install` plus an explicit allowlist of trusted
# install scripts — see docs/dependencies.md "Installing"). Use this instead
# of a bare `npm install`: the .npmrc disables third-party install scripts as
# a supply-chain hardening measure, and esbuild needs its postinstall to fetch
# the native binary tsup depends on.
npm run install:safe

# Build all packages (sequential, respects dependency order)
npm run build

# Run unit tests
npm test

# Run E2E tests (builds everything, then tests a preview of the built site)
npm run test:e2e

# Start the dev site
npm run dev

# Typecheck all packages
npm run typecheck

# Lint & format
npm run lint
npm run format:check
```

## Architecture

- **Templates are pure functions** — `(input, context) => Layer[]`, no side effects
- **SVG-based rendering** — blocks render as SVG for resolution independence
- **ESM only** — all packages output ES modules via tsup
- **Subpath exports** — consumers import only what they need
- **React, not Preact** — targets standard React; compatible via preact/compat

## Live Demo

[**squigglysquare.com**](https://squigglysquare.com)

## License

[MIT](LICENSE) — Copyright (c) 2026 Bendyline
