<!-- Canonical file. After editing, run `cp AGENTS.md CLAUDE.md` in this folder; `tests/docs-sync.test.ts` checks it. -->

# @bendyline/squisq-graph

Repo-wide rules are in the root `AGENTS.md`. Paths below are relative to the repository root unless they start inside this package.

- `@bendyline/squisq-graph` — Graph layout: a compound layered (Sugiyama) layout with orthogonal edge routing, pure TS with zero runtime dependencies, deterministic (ties by input order; `graphSignature` keys caches). Nodes nest in container nodes to any depth; each container is laid out innermost-first so contents never leak, and edges cross borders through shared ports (`portSharing: 'neighbor'` per outside neighbor, or `'container'` one per side; edges against the flow take their own). Long edges into one node share bend points and converging channel runs share a track, so fans draw as trees. `integerCoordinates` lays out character grids. `createWorkerLayoutEngine` runs it in a Web Worker (self-contained `/worker` subpath, `workerFactory` override, one request at a time, abort/timeout ends the worker, falls back to the calling thread when no worker can start), protocol-parity-tested via `createLocalLayoutTransport`. Core depends on it: the `diagram` template's auto-placement and `arrangeAsciiDiagram`

## Source map

```
graph/                  # @bendyline/squisq-graph (zero deps; core depends on it)
  src/
    types.ts            # LayoutGraph in → LayoutResult out (absolute top-left boxes,
                        #   orthogonal routes, stats); layout frame is left-to-right and
                        #   'down' is the same layout transposed
    layout.ts           # layoutGraph: hierarchy → per-container cycle breaking on lifted
                        #   edges → border ports + level edges → containers innermost-first
                        #   → absolute positions → routes stitched across borders
    internal/           # hierarchy, cycles (weighted greedy FAS), level (blocks + shelf
                        #   packing), block (layering w/ promotion, shared bend points,
                        #   ordering, placement, channels, routes), ordering (barycenter +
                        #   transpose), placement (weighted-median targets + isotonic
                        #   regression), channels (track assignment; fans share a track)
    engine.ts           # inline + Web Worker engines (worker/ = protocol, host, entry)
    path.ts / signature.ts # polylinePath (rounded corners), pointAlongPolyline, graphSignature
```
