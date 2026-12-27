<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# @bendyline/squisq-calc

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `@bendyline/squisq-calc` — Spreadsheet calculation: the engine adapter contract (`CalcEngine` — staleness, spill roles, evaluation budgets, cycle policy, Formualizer vocabulary), an Excel formula parser, and the pure-TS in-house evaluator tier (`createInHouseEngine`; `capabilities.functions` lists its functions, incl. the -IFS family, prioritized by the corpus census: INDEX/MATCH/SUM/VLOOKUP/IF dominate real documents). Zero runtime dependencies at the root; the IronCalc wasm backend lives behind the `/ironcalc` SUBPATH (`createIronCalcEngine`; `@ironcalc/wasm` is an OPTIONAL peer via dynamic import — guardrail-tested, and the root entry never references it, so contract+in-house consumers pay zero adapter bytes). Formula EDITING in the data-card grid runs on the in-house tier BEHIND A WEB WORKER by default (`createWorkerCalcEngine` — same contract, protocol-parity-tested via `createLocalCalcTransport`; the worker entry is the self-contained `/worker` subpath, injectable via `workerFactory` for bundler pipelines like Vite `?worker`; spawn failure falls back to the main thread)
- Results are saved in the author's workbook as cached values, so a wrong value is worse than an error. Test against what desktop Excel gives, and return an error for what is not supported.
- An empty argument is not a missing one: in most functions `F(a,)` passes a blank value (0, FALSE, ""). See `isMissing` in `functions/helpers.ts`.
- Walk an AST with `visitExpr`, not by recursion: `1+1+1+…` nests as deep as it is long.

## Source map

```
calc/                   # @bendyline/squisq-calc
  src/
    types.ts            # The engine adapter contract (CalcEngine, CalcValue, Staleness,
                        #   SpillRole, budgets, cycle policy, capabilities) — Formualizer
                        #   vocabulary; every backend implements this one interface
    lexer/parser/ast    # Excel formula language: A1/abs refs, whole-col/row ranges,
                        #   quoted sheets, _xlfn. stripping, error literals, precedence
                        #   quirks (unary beats ^, ^ left-assoc, postfix %)
    coerce/dates/numfmt # Implicit coercion + comparison ordering, criteria grammar,
                        #   date serials (1900 leap bug + 1904 epoch, ISO round-trip),
                        #   TEXT() format subset. Numbers are rounded and written on
                        #   their 15 decimal digits (roundDigits), never with toFixed
    evaluate.ts         # Interpreter: scalar/RangeView duality, implicit intersection,
                        #   used-extent-clamped whole-column ranges, budget enforcement
    functions/          # The functions, in 6 families (lookup is the corpus core)
    engine.ts           # createInHouseEngine: sparse store, range-aware dependency graph,
                        #   explicit-stack topo DFS (no recursion overflow), volatile
                        #   recompute, cycle policies (error → #CALC! / iterate), honest
                        #   budget stops with dirtyRemaining
    worker/             # The /worker SUBPATH (entry.ts) + its host and message protocol
    workerEngine.ts     # createWorkerCalcEngine, createLocalCalcTransport
    ironcalc/           # The /ironcalc SUBPATH: IronCalc Model behind the same contract
                        #   (1-based↔0-based boundary, apostrophe-prefixed string seeding,
                        #   type codes 1/2/4/16, PRE-FLIGHT budgets — wasm evaluate() is
                        #   uninterruptible — parser-derived graph queries, scratch-cell
                        #   evaluateFormula). @ironcalc/wasm = optional peer, dynamic import.
                        #   Keep the model's evaluation paused (else every stored cell
                        #   recalculates), and read numbers through the scientific cell
                        #   format: the wasm API only returns display text
```
