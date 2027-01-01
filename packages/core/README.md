# @bendyline/squisq

Headless utilities for doc/block rendering, spatial math, Markdown parsing, and storage. Framework-agnostic — runs in the browser or Node.js with zero framework dependencies.

Part of the [Squisq](https://github.com/bendyline/squisq) monorepo.

[![npm](https://img.shields.io/npm/v/@bendyline/squisq)](https://www.npmjs.com/package/@bendyline/squisq)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/bendyline/squisq/blob/main/LICENSE)

## Install

```bash
npm install @bendyline/squisq
```

## What's Inside

| Module       | Description                                                                         |
| ------------ | ----------------------------------------------------------------------------------- |
| **schemas**  | Type definitions — `Doc`, `TemplateBlock`, `ViewportConfig`, `Theme`, `LayoutHints` |
| **doc**      | Template registry, built-in block templates, animation/theme utilities              |
| **markdown** | Markdown parsing, stringifying, AST types (`MarkdownDocument`), tree utilities      |
| **spatial**  | Haversine distance and bearing, great-circle paths, Geohash encode/decode           |
| **storage**  | `StorageAdapter` interface, Memory + LocalStorage + LocalForage adapters            |

The Markdown syntax the package reads is specified in [Squiggly Square](https://github.com/bendyline/squisq/blob/main/docs/SquigglySquare.md). `@bendyline/squisq/doc` also exports the tools behind it: `coerceTemplateParams`, `lintTemplateParams`, `TEMPLATE_INPUT_DESCRIPTORS`, and `replaceDataFence`.

## Subpath Imports

Import only what you need:

```ts
import type { Doc, TemplateBlock, Theme } from '@bendyline/squisq/schemas';
import { materializeBlockLayers, expandDocBlocks } from '@bendyline/squisq/doc';
import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
import { encodeGeohash, haversineDistance } from '@bendyline/squisq/spatial';
import { LocalStorageAdapter } from '@bendyline/squisq/storage';
```

Or import from the root, which has all but the `mediaEdit`, `review`, `study` and
`table` subpaths:

```ts
import { parseMarkdown, haversineDistance, materializeBlockLayers } from '@bendyline/squisq';
```

## Quick Examples

### Parse Markdown

```ts
import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';

const doc = parseMarkdown('# Hello\n\nSome content');
console.log(doc.children); // AST nodes

const md = stringifyMarkdown(doc);
```

### Condense imported Markdown

`condenseMarkdownSource(source)` removes table alignment padding, shortens
GFM delimiter rows, and reduces decorative thematic breaks to three markers.
It preserves table cells and alignment, code, math, HTML, links, footnotes,
prose, and frontmatter. The output is reparsed and structurally compared with
the original before returning; the API throws if equivalence cannot be proven.
It is idempotent and does not summarize articles or remove citations.

Run condensation after link/image edits, which can re-serialize padded tables.

```ts
import { condenseMarkdownSource } from '@bendyline/squisq/markdown';

const compactMarkdown = condenseMarkdownSource(importedMarkdown);
```

The shared source-transform registry also exposes `condense`, available from
the editor's Transform menu and `squisq transform file.md --ops condense`.

### Author an ASCII Timeline

Timeline fences are source-of-truth markdown. Unicode marker rails are
auto-detected; the explicit `timeline` language also accepts sparse/ASCII
forms. Repeat rails for multiple tracks and use event ids in `branch:` lines
for forks or cross-track links. Add longer callout text after `::`; optional
`side=above|below`, `descriptionSide=above|below`, and `callout=false` metadata
control placement or suppress labels on dense cadence points.

````markdown
## Runtime timing

```timeline
Kernel: ● T28 :: Δ28 {#t28 side=above descriptionSide=below} ─────● T29 {#t29} ─────● T30 {#t30} ───►
Client: ──────────────────● Frame A {#frame-a} ───● Frame B {#frame-b} ───►
branch: t29 -> frame-a : interpolate
```
````

`markdownToDoc()` derives globally aligned event positions while preserving
the original fence byte-for-byte for markdown round-trips.

### Spatial Utilities

```ts
import {
  destinationPoint,
  encodeGeohash,
  haversineDistance,
  sampleGreatCircle,
} from '@bendyline/squisq/spatial';

const distanceKm = haversineDistance({ lat: 47.6, lng: -122.3 }, { lat: 37.7, lng: -122.4 });
const hash = encodeGeohash(47.6, -122.3, 7);

// Points along the shortest route, and a position projected 5 km due east.
const route = sampleGreatCircle({ lat: 47.6, lng: -122.3 }, { lat: 51.5, lng: -0.1 }, 20);
const ahead = destinationPoint({ lat: 47.6, lng: -122.3 }, 90, 5_000);
```

### Materialize a Block

```ts
import { materializeBlockLayers } from '@bendyline/squisq/doc';

const result = materializeBlockLayers(block, {
  theme,
  viewport,
  customTemplates: doc.customTemplates,
});

render(result.layers);
if (result.diagnostic) report(result.diagnostic);
```

The canonical materializer handles authored layers, built-in and document-scoped
templates, theme motion, and persistent layers. Failed templates produce a
visible fallback plus a structured diagnostic by default; pass
`failureMode: 'empty'` when a host deliberately wants no fallback UI.

### Theme System

```ts
import {
  compileTheme,
  createThemeRegistry,
  getAvailableThemes,
  resolveTheme,
} from '@bendyline/squisq/schemas';

const themes = getAvailableThemes(); // 12 built-in themes
const theme = resolveTheme('cinematic');

// Host-level custom themes live in an explicit caller-owned registry.
const registry = createThemeRegistry([
  compileTheme({ id: 'brand', name: 'Brand', seedColors: { primary: '#6633cc' } }),
]);
const brand = resolveTheme('brand', registry);
```

## Related Packages

| Package                                                                                        | Description                                 |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------- |
| [@bendyline/squisq-react](https://www.npmjs.com/package/@bendyline/squisq-react)               | React components for rendering docs         |
| [@bendyline/squisq-formats](https://www.npmjs.com/package/@bendyline/squisq-formats)           | DOCX, PDF, HTML import/export               |
| [@bendyline/squisq-editor-react](https://www.npmjs.com/package/@bendyline/squisq-editor-react) | React editor with raw/WYSIWYG/preview modes |

## License

[MIT](https://github.com/bendyline/squisq/blob/main/LICENSE)
