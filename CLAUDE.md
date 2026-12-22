<!--
  AGENTS.md is the canonical agent-guidance file. The CLAUDE.md beside it is a
  byte-for-byte compatibility copy for tools that read that filename. Edit
  AGENTS.md, then run `cp AGENTS.md CLAUDE.md` in the same folder. The same rule
  holds in every packages/* folder; `tests/docs-sync.test.ts` fails on drift.
-->

# Agent Guidelines for Squisq

## Project Overview

Squisq is an open-source monorepo providing reusable libraries for doc/block
rendering and spatial utilities. It is designed to be framework-agnostic at the core, with a React component layer on top. It is also designed to be pure JavaScript that can run in a browser or in NodeJS (**it should have no NodeJS-specific dependencies**)

**npm packages** (10 published + 1 dev-only). Each one's `AGENTS.md` holds its full description,
source map and exports:

- `@bendyline/squisq` ([core](packages/core/AGENTS.md)) — headless schemas, themes, templates, markdown, storage and document projections
- `@bendyline/squisq-react` ([react](packages/react/AGENTS.md)) — React players and views, plus the standalone player bundle
- `@bendyline/squisq-formats` ([formats](packages/formats/AGENTS.md)) — DOCX, PDF, HTML, EPUB, PPTX, XLSX and CSV converters
- `@bendyline/squisq-grid-react` ([grid-react](packages/grid-react/AGENTS.md)) — virtualized data grid for sidecar tables
- `@bendyline/squisq-graph` ([graph](packages/graph/AGENTS.md)) — graph layout, zero dependencies; core depends on it
- `@bendyline/squisq-calc` ([calc](packages/calc/AGENTS.md)) — spreadsheet calculation engines
- `@bendyline/squisq-editor-react` ([editor-react](packages/editor-react/AGENTS.md)) — the editor shell and everything in it
- `@bendyline/squisq-video` ([video](packages/video/AGENTS.md)) — render, timeline and preset helpers for video and images
- `@bendyline/squisq-video-react` ([video-react](packages/video-react/AGENTS.md)) — browser MP4, GIF, image and audio export
- `@bendyline/squisq-cli` ([cli](packages/cli/AGENTS.md)) — the `squisq` command
- `squisq-site` ([site](packages/site/AGENTS.md)) — dev/demo site and the documentation site build (not published)

## Read Before You Edit

This file holds only what applies everywhere. **Before editing a package, read its `AGENTS.md`**, and
before working on one of these topics, read its file:

| Topic                                                                      | File                                                                   |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Data sidecars, hosted videos, SVG islands, footnotes, headers and footers  | [`docs/agents/content.md`](docs/agents/content.md)                     |
| Slides, pages, dashboards, automatic templates, annotations                | [`docs/agents/slides.md`](docs/agents/slides.md)                       |
| ASCII diagrams, ASCII trees, Mermaid                                       | [`docs/agents/diagrams.md`](docs/agents/diagrams.md)                   |
| Themes, custom themes, how templates use them, visual review with swatches | [`docs/agents/themes.md`](docs/agents/themes.md)                       |
| Adding a block template                                                    | [`docs/agents/adding-a-template.md`](docs/agents/adding-a-template.md) |
| JSON forms (`<JsonView>`, `<JsonEditor>`)                                  | [`docs/agents/json-forms.md`](docs/agents/json-forms.md)               |
| Installing, adding or updating dependencies                                | [`docs/dependencies.md`](docs/dependencies.md)                         |

**Keep these files current.** When you add or change an export, a source folder or a design rule,
update the package or topic file that describes it. Add to this file only what every session needs.

## Git & Version Control (Agent Boundaries)

**All git/version-control management is handled by the user.** Agents must **not**:

- Create pull requests.
- Create new branches.
- Create git worktrees.

Stay on whatever branch the user has checked out and make your changes there.
Do not commit, push, branch, or open PRs unless the user explicitly asks for that
specific action in the current request — and even then, only the action they named.
If a task seems to need a new branch, worktree, or PR, surface that to the user and
let them handle the git operation.

### Never run git commands that discard work

The working tree on this repo routinely carries uncommitted, unstaged changes
that exist **nowhere else** — not in the index, not in the reflog, not in VSCode
local history. A git command that overwrites one of those files destroys it
permanently. There is no recovery, and the loss is silent: the command succeeds,
prints nothing, and the damage only surfaces later when the user goes looking for
their work.

So never run, on any path, for any reason, without the user asking for that exact
command in the current request:

- `git checkout -- <path>` / `git checkout <ref> -- <path>`
- `git restore <path>` (with or without `--staged` / `--source`)
- `git reset --hard`, `git reset --merge`, `git reset <ref> -- <path>`
- `git stash` (it removes the working-tree changes) and `git stash drop`/`clear`
- `git clean` in any form
- `git checkout <branch>` / `git switch` when the tree is dirty
- `git apply -R`, `git revert`, `git rebase`, `git merge`, `git cherry-pick`
- any `--force` push or fetch

**Undoing your own bad edit is not an exception — it is the main way this goes
wrong.** If you mangle a file you were editing, repair it with the editing tools
(re-apply the correct text, or reverse your own change). Do not reach for git to
clean up after yourself: your edit and the user’s uncommitted work live in the
same file, and git cannot tell them apart. If you genuinely cannot repair a file
by editing, stop and tell the user what state it is in rather than resetting it.

Read-only git is always fine and encouraged: `git status`, `git diff`, `git log`,
`git show`, `git blame`, `git stash list`. Use `git diff` BEFORE touching a file
you did not create, so you know whether it already carries the user’s work.

## Packages and Dependencies

**Always install via `npm run install:safe`. Do not use a bare `npm install`** —
`.npmrc` sets `ignore-scripts=true`, so a bare install succeeds but leaves
esbuild’s native binary missing and the next `npm run build` fails.

**Before any other package management** — adding, removing or updating a
dependency, running `npm audit fix`, editing `overrides`, or otherwise touching
`package-lock.json` — read **[`docs/dependencies.md`](docs/dependencies.md)**.
It is the single source for the rules that gate all of it: exact version
pinning, the 7-day cooldown on newly published versions
(`npm run deps:cooldown`), the install-script allowlist and its content pins,
notices regeneration, per-package dependency constraints, and the guardrail
tests each of those trips.

## Build System

- **Build tool:** tsup (esbuild-based, generates ESM + .d.ts)
- **Monorepo:** npm workspaces
- **Output:** `packages/*/dist/`

```bash
npm run install:safe       # Install deps + run allowlisted install scripts (see docs/dependencies.md)
npm run build              # Build all packages in dep order: core → calc → formats → react
                           #   → grid → video → video-react → editor → cli → site
npm run build:core         # Build core only
npm run build:calc         # Build calc only
npm run build:formats      # Build formats only
npm run build:react        # Build react only
npm run build:grid         # Build grid-react only
npm run build:video        # Build video only
npm run build:video-react  # Build video-react only
npm run build:editor       # Build editor-react only
npm run build:cli          # Build cli only
npm test                   # Run vitest unit tests (75 files, 1000+ tests)
npm run test:cli           # Run cli mocha tests
npm run test:extended      # Run opt-in extended tests (Stryker mutation testing + corpus tier)
npm run test:corpus        # Run the real-world data-corpus tier (tests/corpus/; needs
                           #   `node scripts/corpus-fetch.mjs` first — fetches the
                           #   tests/corpus/manifest.json files (government open-data XLSX/CSV,
                           #   OGL-licensed) into the gitignored .corpus/; skips with a warning
                           #   when absent. Sweeps importers + extracts the cached-value oracle
                           #   dataset (.corpus/report/oracle-pairs.json) for calc-engine testing
npm run test:published     # Run vitest against published-shape outputs
npm run test:e2e           # Build all + run Playwright E2E tests against Vite preview
npm run test:e2e:built     # Run Playwright E2E tests when dist/ is already current
npm run typecheck          # tsc -b across all packages (no emit)
npm run site               # Alias for npm run dev
npm run dev                # Build runtime packages, start their watchers, then start the dev site
                           # (Vite, port 5199) after every initial ESM watch build is ready
npm run lint               # ESLint
npm run format             # Prettier format
npm run deps:cooldown      # Cooldown gate: versions this branch adds/changes (docs/dependencies.md)
npm run deps:cooldown:all  # Cooldown gate: full lockfile audit
npm run docs:check         # Build the documentation site; report broken links/anchors and
                           #   examples that fail to convert (--out <dir> writes it; --layers
                           #   <page> prints what each live example on a page renders)
npm run all                # install:safe + deps:cooldown:all + build + lint + format:check +
                           #   typecheck + coverage + published + CLI + required native MP4/GIF +
                           #   browser E2E (full pre-release sweep; needs network, FFmpeg, browsers)
```

For CI / clean reproducible installs, run `npm ci && node scripts/run-install-allowlist.mjs`
(equivalent to `install:safe` but using `npm ci` instead of `npm install`).

## Code Style

- TypeScript strict mode
- ESM only (no CJS)
- React packages use `react` imports; consumers may alias them through `preact/compat`
- Core package has zero framework dependencies and no NodeJS-specific dependencies — must run in browser and Node
- Formats package depends on jszip (ZIP archives), pdf-lib, pdfjs-dist, and core's MarkdownDocument as pivot format; `hyparquet` is an **optional peer** reached only via dynamic import (parquet reading degrades to a per-block diagnostic without it)
- Editor-react depends on @tiptap (regular dependencies); `monaco-editor`, `react`, and `react-dom` are peer dependencies, and `harper.js` an optional peer
- Video-react depends on `@bendyline/squisq-video` (browser-pure), `mp4-muxer`, and `html2canvas`
- CLI depends on commander + playwright-core. `cli video` renders headlessly by feeding generated HTML straight to `page.setContent` — there is no dev server and nothing binds a port; the page's routes are blocked except `about:`/`blob:`/`data:`, which is the SSRF guard.
- All block templates are pure functions: `(input, context) => Layer[]`
- Use `catch (err: unknown)` with `instanceof Error` narrowing, never `catch (err: any)`
- Use `isTemplateBlock()` type guard instead of `(block as any).template` patterns
- Discriminated union: `DocBlock = Block | TemplateBlock` — use the guard to narrow
- **No `console.log` in production code** — remove all debug logging before committing. Use `console.warn` for degraded-but-functional scenarios, `console.error` for failures that affect output.
- **Test files should maintain type safety** — use typed test helpers instead of `as any` casts. Provide all required fields in test data.

### Accepted `any` exceptions

Only these boundaries are allowed to use `any` (each is documented with an `eslint-disable` comment at the site):

- **Unified/remark processor chain** in `core/src/markdown/parse.ts` and `core/src/markdown/stringify.ts` — the chained `.use()` builder has no usable static type, so the processor variable is typed `any`.
- **SVG `xmlns` attribute on `<foreignObject>` children** in `react/src/layers/TableLayer.tsx` (1 site) — React's JSX types don't accept `xmlns` on HTML children even though the runtime requires it for embedded HTML inside SVG to render correctly.

That is the **entire** list: `parse.ts`/`stringify.ts` carry a `let processor: any` each, and `TableLayer.tsx` carries one `as any`. Nothing else in any published `src/` may. (Earlier revisions of this file also exempted `WysiwygEditor.tsx`, `MentionExtension.tsx` and `video-react`'s `encode.worker.ts`; those sites are gone and the exemptions with them — do not reintroduce them on their authority.)

If you need an `any` outside these boundaries, find a different solution. Use `as unknown as X` for genuinely necessary runtime-shape casts (not `as any`).

## Type Safety Conventions

- **Zero `any` in published production code** (except the unified processor exception above)
- **`isTemplateBlock()` guard** — always use this to narrow `DocBlock` to `TemplateBlock`, never cast with `as any`
- **Instance render APIs** — React hosts use `onRenderAPIReady`; standalone hosts use the `mount()` handle / `getHandle(element)`. Never copy render methods onto `window`.
- **`catch (err: unknown)`** — always narrow with `instanceof Error`, never use `catch (err: any)`
- **`as unknown as X`** — when a cast is truly necessary (e.g., runtime data shapes), use double-cast through `unknown`, not `as any`

## Key Design Decisions

- **Templates are pure functions** — no side effects, no state, just data in → layers out
- **SVG-based rendering** — blocks render as SVG foreignObject for resolution independence
- **React, not Preact** — the react package targets standard React; consumers may opt into `preact/compat` aliases
- **Subpath exports** — consumers import only what they need via granular entry points
- **No app-specific code** — everything here must be generic and reusable
- **MarkdownDocument as pivot format** — every format converter (DOCX, PDF, HTML, EPUB, PPTX) uses core's markdown AST as the intermediate representation
- **`ContentContainer` + `.versions/` sidecar pattern** — document-like assets that need history use the `.versions/<basename>.<timestamp>.<ext>` convention inside their `ContentContainer`. The markdown doc uses `core/versions/`; image-edit state uses `core/imageEdit/versions/` over the same shape. Both maintain `.versions/` in the container-root `.gitignore`, preserving existing rules, and share `PrunePolicy`, `Version`, and `CoalesceOptions` from `versions/types.ts` so hosts can configure pruning once.
- **Editor isolation** — heavy editor dependencies (Monaco, Tiptap) are isolated in editor-react, separate from the lighter react package
- **Standalone player bundle** — `@bendyline/squisq-react/standalone-source` exports `PLAYER_BUNDLE`, an IIFE-wrapped string that boots a complete player into a host page. `formats/html` and `squisq-cli` inline this to produce single-file HTML exports.
- **`<JsonView>` and `<JsonEditor>` share `chooseControl()` from core** — read-only viewer and editable form always agree on what each schema field _is_; only their rendering differs.

The rules below are short forms. Each topic file has the reasons and the mechanics.

**Content** ([content.md](docs/agents/content.md))

- Big tables live in `<docbasename>_files/data/` and the Markdown only references them. `resolveDataReferences` output is for display: never serialize it back through `docToMarkdown`.
- A hosted video is a top-level paragraph that is only a link. Core always rebuilds the player URL from a validated id; never use the author's URL as an iframe `src`.
- Author-supplied SVG, in a fence or a file, never reaches a renderer or an export as written. Only core's sanitized `parseSvgIsland` output does, shown as an image.
- GFM footnotes become real footnotes in every document format that has them. Spreadsheets are deliberately excluded.
- Running headers and footers are `squisq-header` / `squisq-footer` frontmatter. Core never reads the clock: callers pass `now`.

**Slides, pages and dashboards** ([slides.md](docs/agents/slides.md))

- Never re-derive the slide sequence. Every slide consumer goes through `buildPreviewDoc`, then `expandDocBlocks`.
- Slides render through `materializeBlockLayers`, pages through `materializePageSections`, dashboards through `materializeDashboard`.
- A template whose inputs come from the body needs a `getTemplateDefaults` case in `buildPreviewDoc`, or its slide is empty in the preview, the slideshow export and PowerPoint.
- A template with nothing to draw returns no layers, and the block draws as `content`. Sample inputs appear only under a bare heading, never beside a body.
- A list becomes a drawing only on `strong` evidence, and a drawing never loses content.
- Annotations are block data that `BlockRenderer` draws: not layers, and never pixels in the media.

**Diagrams and trees** ([diagrams.md](docs/agents/diagrams.md))

- The fence text is the source of truth. Untouched fences stay byte-identical, and every canvas edit is re-parsed to the same meaning before it is written.
- Detection is conservative, and a fence is never both a diagram and a tree. The detection tests are the tuning contract.

**Styling**

- Templates take every color, font size, scrim and shadow from the theme ([themes.md](docs/agents/themes.md)). Resolve themes with `resolveThemeForDoc`, never through global state.
- Editor chrome CSS never names a color: use a `--squisq-*` token from `chrome.css` ([editor-react](packages/editor-react/AGENTS.md)).

**Documentation**

- When you change behavior an author or integrator sees, update the guide page under `docs/` that describes it ([site](packages/site/AGENTS.md)).
