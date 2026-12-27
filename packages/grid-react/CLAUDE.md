<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# @bendyline/squisq-grid-react

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `@bendyline/squisq-grid-react` — Virtualized data grid for sidecar tables (TanStack-Virtual DOM renderer + in-house columnar Web-Worker store implementing core's `TableQueryProvider`; sortable/filterable/editable with per-cell locks + a `FormulaSupport` seam for engine-backed `=formula` editing; the editor's data card mounts it lazily)

## Source map

```
grid-react/             # @bendyline/squisq-grid-react
  src/
    DataGrid.tsx        # TanStack-Virtual row-virtualized grid: sticky sortable/filterable
                        #   header, rectangular selection + clipboard (TSV + HTML copy, which
                        #   ends at the first row not loaded and never writes blanks for it, AND
                        #   block paste — anchored at selection, one undo step, locked/
                        #   uncoercible cells skipped), inline cell editor with kind
                        #   coercion, per-cell locks, dirty/save bar, staleView refresh;
                        #   `onOutsideEdits` shows edits made by another grid over the
                        #   same cells and journal
    store/              # In-house columnar store: columns.ts (typed arrays + dictionary-
                        #   encoded strings), kernel.ts (zero-import worker kernel shipped
                        #   via Function.prototype.toString → Blob URL; NEVER enable tsup
                        #   minify here), client.ts (TableStoreClient implements core
                        #   TableQueryProvider over a Blob worker or in-process
                        #   LocalKernelHost — the SSR/test path AND the parity proof).
                        #   A number/boolean column keeps the text of a cell its values
                        #   cannot reproduce (`10.50`, a formula error) in `text`,
                        #   journal.ts (EditJournal + module cache keyed (path, revision); an
                        #   entry holds the formula it replaced and the one it entered, so
                        #   undo and redo restore them; the host saves formulas, so
                        #   entries() leaves those cells out)
    styles/             # Grid stylesheet — var(--squisq-grid-*, <literal>) for every color
                        #   and shadow
```
