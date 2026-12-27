/**
 * ASCII diagram renderer: semantic nodes/edges → box-and-line art.
 *
 * Deterministic (no clock, no randomness; every iteration order is an
 * explicit sort) and designed as a fixpoint partner for `parse.ts`:
 *
 * - `parseAsciiDiagram(renderAsciiDiagram(d))` preserves node ids, labels,
 *   containment, and the edge tuple set of `d`.
 * - After one normalization cycle the output is byte-stable:
 *   `renderAsciiDiagram(parseAsciiDiagram(renderAsciiDiagram(d))) ===
 *   renderAsciiDiagram(d)`.
 *
 * Grid positions come from the nodes; container rects are DERIVED from
 * their children each render (a container's own col/row are ignored), so
 * moving children can never orphan them outside their box.
 */

import {
  ASCII_VOCAB,
  UNICODE_VOCAB,
  arrowDirection,
  asciiArrowDirection,
  cellWidth,
  isHoriz,
  isLineChar,
  isVert,
  toCells,
  type StyleVocab,
} from './chars.js';
import { isSideLabelText, MAX_BRIDGE_GAP, type Rect } from './parse.js';
import type { AsciiDiagram, AsciiDiagramEdge, AsciiDiagramNode } from './types.js';

/**
 * Render-time label normalization — the ONLY normalization applied to
 * authored text, and applied so that `parse(render(d)) === d`:
 *
 * - Node labels: per-line trim, blank lines dropped. The parser trims each
 *   interior row and skips blank ones, so an un-normalized label would come
 *   back different and the second render would differ from the first.
 * - Edge labels: whitespace runs collapse to one space, then trim. An edge
 *   label lives on a single row; a newline/tab has no grid meaning, and the
 *   parser's side-label scan stops at a double space.
 *
 * Structural characters (`| - + │ ─ ┐ …`) are deliberately NOT stripped:
 * the parser disambiguates them from structure by continuity, so labels
 * like `stdin | out`, `read-only`, and `co-op` survive verbatim.
 */
function normalizeLabelLines(label: string): string[] {
  return label
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function normalizeEdgeLabel(label: string | undefined): string | undefined {
  if (label === undefined) return undefined;
  const collapsed = label.replace(/\s+/gu, ' ').trim();
  return collapsed.length > 0 ? collapsed : undefined;
}

/**
 * Can the re-parse bridge span this ` label ` text?
 *
 * The parser's bridge scan gives up after {@link MAX_BRIDGE_GAP} label
 * cells, at which point the run it was gluing splits in two and BOTH halves
 * are dropped as `dangling-edge` — embedding an over-long label destroys the
 * edge itself. Refusing to embed it costs the label but always keeps the
 * edge, and the un-embedded line re-renders identically, so the result stays
 * byte-stable. (The same trade the tight-gap case makes below.)
 */
function edgeLabelFitsBridge(text: readonly string[]): boolean {
  return text.length <= MAX_BRIDGE_GAP;
}

export interface RenderAsciiDiagramOptions {
  /** Character vocabulary; defaults to the diagram's own detected style. */
  style?: 'unicode' | 'ascii';
}

interface PlacedNode {
  node: AsciiDiagramNode;
  rect: Rect;
  labelLines: string[];
  isContainer: boolean;
  depth: number;
}

const SIDE_MARGIN = 1; // blank cells kept between distinct sibling rects

export function renderAsciiDiagram(
  diagram: AsciiDiagram,
  options: RenderAsciiDiagramOptions = {},
): string {
  const vocab = (options.style ?? diagram.style) === 'ascii' ? ASCII_VOCAB : UNICODE_VOCAB;
  if (diagram.nodes.length === 0) return (diagram.notes ?? []).join('\n');

  const { placed, nested } = layoutNodes(diagram.nodes, diagram.edges, vocab);
  // Routing can need more free rows/cols than the authored layout leaves;
  // that room has to exist before any box is drawn.
  const routes = planRoutesWithRoom(diagram.edges, placed, nested, vocab);
  const canvas = new Canvas();

  // Boxes: outermost containers first so children draw over their interior.
  const drawOrder = [...placed.values()].sort(
    (a, b) => a.depth - b.depth || a.rect.r0 - b.rect.r0 || a.rect.c0 - b.rect.c0,
  );
  for (const p of drawOrder) drawBox(canvas, p, vocab);

  drawEdges(canvas, routes, placed, vocab);

  return [canvas.emit(), ...renderNotes(diagram.notes)].join('\n');
}

/** Notes stand two blank rows clear of the art, out of any box's or line's reach. */
function renderNotes(notes: readonly string[] = []): string[] {
  const lines = notes.map((note) => note.replace(/\s+/gu, ' ').trim()).filter(Boolean);
  return lines.length > 0 ? ['', '', ...lines] : [];
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/** Is `node` inside the container `containerId`, at any depth? */
function isInside(
  node: AsciiDiagramNode | undefined,
  containerId: string,
  byId: ReadonlyMap<string, AsciiDiagramNode>,
): boolean {
  const seen = new Set<string>();
  let at = node?.containerId;
  while (at !== undefined && at !== containerId && !seen.has(at)) {
    seen.add(at);
    at = byId.get(at)?.containerId;
  }
  return at === containerId;
}

/**
 * Approximate per-side edge degree from the nodes' authored grid
 * positions (same side logic as `pickSides`, run before final layout).
 * Used to widen/heighten boxes so sibling attachments always land on
 * distinct, gapped cells — adjacent attachments (`┬┬`) route into each
 * other and collapse to one component on re-parse.
 */
export function computeSideDegrees(
  nodes: readonly AsciiDiagramNode[],
  edges: readonly AsciiDiagramEdge[],
): Map<string, { top: number; bottom: number; left: number; right: number }> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const deg = new Map<string, { top: number; bottom: number; left: number; right: number }>();
  for (const n of nodes) deg.set(n.id, { top: 0, bottom: 0, left: 0, right: 0 });
  const rectOf = (n: AsciiDiagramNode): Rect => ({
    r0: n.row,
    c0: n.col,
    r1: n.row + n.hRows - 1,
    c1: n.col + n.wCols - 1,
  });
  for (const e of edges) {
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    if (!s || !t || s === t) continue;
    // The side of a run inside a container is settled in the layout
    // (`nestedRuns`); any one side here leaves room for it on the box.
    const inside = isInside(s, t.id, byId) || isInside(t, s.id, byId);
    const { exit, enter } = inside
      ? ({ exit: 'top', enter: 'top' } as const)
      : pickSides(rectOf(s), rectOf(t));
    deg.get(e.source)![exit]++;
    deg.get(e.target)![enter]++;
  }
  return deg;
}

/**
 * The size a leaf box renders at: its authored size, grown to fit its label
 * and to give every edge on a side its own gapped attachment cell. A side
 * with K edges needs ≥ 2K+1 inner cells so the spread
 * (`from + round((i+1)*inner/(K+1))`) leaves a blank cell between
 * consecutive attachments and off the corners.
 */
export function leafBoxSize(
  node: Pick<AsciiDiagramNode, 'label' | 'wCols' | 'hRows'>,
  deg: { top: number; bottom: number; left: number; right: number },
): { wCols: number; hRows: number } {
  const labelLines = normalizeLabelLines(node.label);
  const innerW = labelLines.reduce((w, l) => Math.max(w, cellWidth(l)), 0);
  const horizDeg = Math.max(deg.top, deg.bottom);
  const vertDeg = Math.max(deg.left, deg.right);
  return {
    wCols: Math.max(node.wCols, innerW + 4, 3, horizDeg > 0 ? 2 * horizDeg + 1 : 0),
    hRows: Math.max(node.hRows, labelLines.length + 2, 3, vertDeg > 0 ? 2 * vertDeg + 1 : 0),
  };
}

/**
 * The cells a container keeps around its children: two on each side, plus
 * one more row on top per label line after the first (the title sits in the
 * top border), and a top border wide enough for `── Title ──`.
 */
export function containerBoxMargins(label: string): {
  top: number;
  side: number;
  minWidth: number;
} {
  const labelLines = normalizeLabelLines(label);
  const titleLen = cellWidth(labelLines[0] ?? '');
  const innerLinesW = labelLines.slice(1).reduce((w, l) => Math.max(w, cellWidth(l)), 0);
  return {
    top: 2 + Math.max(0, labelLines.length - 1),
    side: 2,
    minWidth: Math.max(titleLen > 0 ? titleLen + 6 : 3, innerLinesW > 0 ? innerLinesW + 4 : 3),
  };
}

/**
 * The side each edge between `box` and one of its descendants runs along, and
 * what the box needs beyond its usual size to hold the runs: lines on each
 * side, and the column its right border must reach. A run takes the side where
 * it is shortest once it has its lines, the top one of several, and where no
 * other box is in its way when there is such a side. Text above a
 * container's children is the container's own label, so a run with a label, an
 * ASCII arrowhead (a letter), or no column beside that label never goes there.
 */
function nestedRuns(
  id: string,
  box: Rect,
  labelLines: readonly string[],
  edges: readonly AsciiDiagramEdge[],
  inner: ReadonlyMap<string, Rect>,
  vocab: StyleVocab,
): { sides: Map<AsciiDiagramEdge, Side>; extra: Record<Side, number>; reach: number } {
  const sides = new Map<AsciiDiagramEdge, Side>();
  const extra: Record<Side, number> = { top: 0, bottom: 0, left: 0, right: 0 };
  let reach = 0;
  for (const edge of edges) {
    if ((edge.source === id) === (edge.target === id)) continue;
    const child = inner.get(edge.source === id ? edge.target : edge.source);
    if (!child) continue;
    const label = normalizeEdgeLabel(edge.label);
    const readsAsLabel = label !== undefined || (vocab === ASCII_VOCAB && edge.directed);
    const topIsFree =
      !readsAsLabel &&
      labelLines.length < 2 &&
      nestedColumn(box, child, titleColumns(box, labelLines)) !== undefined;
    const biDir =
      edge.directed &&
      edges.some(
        (other) =>
          other.directed &&
          other.source === edge.target &&
          other.target === edge.source &&
          (other.label ?? '') === (edge.label ?? ''),
      );
    const heads = (edge.directed ? 1 : 0) + (biDir ? 1 : 0);
    const width = label === undefined ? 0 : cellWidth(label);
    // A label stands beside a plain line, not beside an arrowhead.
    const labelLinesOn = (side: Side): number => (side === 'bottom' ? 1 : width + 4);
    const distance = (side: Side): number =>
      1 +
      Math.max(
        straightRunLines(edge.directed, biDir, vocab),
        label === undefined ? 0 : heads + labelLinesOn(side),
        borderGap(box, child, side) - 1,
      );
    const candidates: Side[] = [
      ...(topIsFree ? (['top'] as const) : []),
      'bottom',
      'left',
      'right',
    ];
    const clear = candidates.filter((side) => !isRunBlocked(child, side, inner.values()));
    const side = (clear.length > 0 ? clear : candidates).reduce((best, next) =>
      distance(next) < distance(best) ? next : best,
    );
    sides.set(edge, side);
    extra[side] = Math.max(extra[side], distance(side) - borderGap(box, child, side));
    if (label !== undefined && side === 'bottom') {
      reach = Math.max(reach, (nestedColumn(box, child, new Set()) ?? 0) + width + 3);
    }
  }
  return { sides, extra, reach };
}

/** Is one of `boxes` beyond `side` of `box`, where a run from its middle would cross it? */
function isRunBlocked(box: Rect, side: Side, boxes: Iterable<Rect>): boolean {
  const row = Math.floor((box.r0 + box.r1) / 2);
  const col = Math.floor((box.c0 + box.c1) / 2);
  return [...boxes].some((other) => {
    if (side === 'top' || side === 'bottom') {
      if (col < other.c0 || col > other.c1) return false;
      return side === 'top' ? other.r1 < box.r0 : other.r0 > box.r1;
    }
    if (row < other.r0 || row > other.r1) return false;
    return side === 'left' ? other.c1 < box.c0 : other.c0 > box.c1;
  });
}

/** The columns of a container's top border that hold its title, spaces included. */
function titleColumns(rect: Rect, labelLines: readonly string[]): Set<number> {
  const innerW = rect.c1 - rect.c0 - 1;
  const width = labelLines.length > 0 ? cellWidth(labelLines[0]) + 2 : 0;
  if (width === 0 || width > innerW - 2) return new Set();
  const first = rect.c0 + 1 + Math.floor((innerW - width) / 2);
  return new Set(Array.from({ length: width }, (_, i) => first + i));
}

/**
 * The column of a run between the top or bottom borders of a container and a
 * box in it: the middle of what they share, or the closest one not `blocked`.
 */
function nestedColumn(a: Rect, b: Rect, blocked: ReadonlySet<number>): number | undefined {
  const lo = Math.max(a.c0, b.c0) + 1;
  const hi = Math.min(a.c1, b.c1) - 1;
  return lo > hi ? undefined : middleOut(lo, hi).find((column) => !blocked.has(column));
}

function layoutNodes(
  nodes: readonly AsciiDiagramNode[],
  edges: readonly AsciiDiagramEdge[],
  vocab: StyleVocab,
): { placed: Map<string, PlacedNode>; nested: Map<AsciiDiagramEdge, Side> } {
  const byId = new Map<string, AsciiDiagramNode>();
  for (const node of nodes) byId.set(node.id, node);
  const sideDeg = computeSideDegrees(nodes, edges);

  const childIds = new Map<string, string[]>();
  const roots: string[] = [];
  for (const node of nodes) {
    if (node.containerId && byId.has(node.containerId) && node.containerId !== node.id) {
      const list = childIds.get(node.containerId) ?? [];
      list.push(node.id);
      childIds.set(node.containerId, list);
    } else {
      roots.push(node.id);
    }
  }

  const placed = new Map<string, PlacedNode>();
  const nested = new Map<AsciiDiagramEdge, Side>();

  const translateSubtree = (id: string, dRows: number, dCols: number): void => {
    const p = placed.get(id);
    if (p) p.rect = shiftRect(p.rect, dRows, dCols);
    for (const childId of childIds.get(id) ?? []) translateSubtree(childId, dRows, dCols);
  };

  // Place a set of sibling units (each may be a whole subtree) without overlap.
  const placeSiblings = (ids: string[], layoutUnit: (id: string) => Rect): Rect[] => {
    const order = [...ids].sort((a, b) => {
      const na = byId.get(a) as AsciiDiagramNode;
      const nb = byId.get(b) as AsciiDiagramNode;
      return na.row - nb.row || na.col - nb.col || na.id.localeCompare(nb.id);
    });
    const placedRects: Rect[] = [];
    for (const id of order) {
      let rect = layoutUnit(id);
      // Greedy deterministic collision resolution: shift along the axis
      // needing the smaller displacement (ties → down).
      let guard = 0;
      for (;;) {
        const hit = placedRects.find((p) => overlapsWithMargin(rect, p, SIDE_MARGIN));
        if (!hit || guard++ > 64) break;
        const dxRight = hit.c1 + SIDE_MARGIN + 1 - rect.c0;
        const dyDown = hit.r1 + SIDE_MARGIN + 1 - rect.r0;
        if (dxRight < dyDown) {
          translateSubtree(id, 0, dxRight);
          rect = shiftRect(rect, 0, dxRight);
        } else {
          translateSubtree(id, dyDown, 0);
          rect = shiftRect(rect, dyDown, 0);
        }
      }
      placedRects.push(rect);
    }
    return placedRects;
  };

  // Recursively size + place a subtree; returns its bounding rect.
  const layoutSubtree = (id: string, depth: number): Rect => {
    const node = byId.get(id) as AsciiDiagramNode;
    const labelLines = normalizeLabelLines(node.label);
    const children = childIds.get(id) ?? [];

    if (children.length === 0) {
      const deg = sideDeg.get(id) ?? { top: 0, bottom: 0, left: 0, right: 0 };
      const { wCols, hRows } = leafBoxSize(node, deg);
      const rect: Rect = {
        r0: node.row,
        c0: node.col,
        r1: node.row + hRows - 1,
        c1: node.col + wCols - 1,
      };
      placed.set(id, { node, rect, labelLines, isContainer: false, depth });
      return rect;
    }

    // Container: children first, then derive our rect around them.
    const childRects = placeSiblings(children, (childId) => layoutSubtree(childId, depth + 1));
    const bbox = unionRects(childRects);
    const margins = containerBoxMargins(node.label);
    let rect: Rect = {
      r0: bbox.r0 - margins.top,
      c0: bbox.c0 - margins.side,
      r1: bbox.r1 + margins.side,
      c1: bbox.c1 + margins.side,
    };
    // Top border must host `── Title ──` with ≥1 line char each side; the
    // remaining label lines sit inside and need ≥1 blank cell each side
    // (a truncated interior line would silently lose label text). And never
    // shrink below the parsed size (visual stability for wide containers).
    const minWidth = Math.max(margins.minWidth, node.wCols);
    const widen = (box: Rect): Rect => ({ ...box, c1: Math.max(box.c1, box.c0 + minWidth - 1) });
    const { sides, extra, reach } = nestedRuns(
      id,
      widen(rect),
      labelLines,
      edges,
      new Map(
        [...placed.values()]
          .filter((p) => isInside(p.node, id, byId))
          .map((p) => [p.node.id, p.rect]),
      ),
      vocab,
    );
    for (const [edge, side] of sides) nested.set(edge, side);
    if (extra.right > 0) rect = widen(rect);
    rect = widen({
      r0: rect.r0 - extra.top,
      c0: rect.c0 - extra.left,
      r1: rect.r1 + extra.bottom,
      c1: Math.max(rect.c1 + extra.right, reach),
    });
    placed.set(id, { node, rect, labelLines, isContainer: true, depth });
    return rect;
  };

  placeSiblings(roots, (id) => layoutSubtree(id, 0));

  // Normalize into the positive quadrant (container margins can push past 0).
  let minR = Infinity;
  let minC = Infinity;
  for (const p of placed.values()) {
    minR = Math.min(minR, p.rect.r0);
    minC = Math.min(minC, p.rect.c0);
  }
  const dR = minR < 0 ? -minR : 0;
  const dC = minC < 0 ? -minC : 0;
  if (dR > 0 || dC > 0) {
    for (const p of placed.values()) p.rect = shiftRect(p.rect, dR, dC);
  }
  return { placed, nested };
}

function overlapsWithMargin(a: Rect, b: Rect, margin: number): boolean {
  return (
    a.r0 - margin <= b.r1 && b.r0 - margin <= a.r1 && a.c0 - margin <= b.c1 && b.c0 - margin <= a.c1
  );
}

function shiftRect(rect: Rect, dRows: number, dCols: number): Rect {
  return { r0: rect.r0 + dRows, c0: rect.c0 + dCols, r1: rect.r1 + dRows, c1: rect.c1 + dCols };
}

function unionRects(rects: Rect[]): Rect {
  return rects.reduce((acc, r) => ({
    r0: Math.min(acc.r0, r.r0),
    c0: Math.min(acc.c0, r.c0),
    r1: Math.max(acc.r1, r.r1),
    c1: Math.max(acc.c1, r.c1),
  }));
}

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

type CellKind = 'empty' | 'border' | 'label' | 'line-h' | 'line-v' | 'turn' | 'arrow' | 'junction';

class Canvas {
  private rows: string[][] = [];
  private kinds: CellKind[][] = [];

  private ensure(r: number, c: number): void {
    while (this.rows.length <= r) {
      this.rows.push([]);
      this.kinds.push([]);
    }
    const row = this.rows[r];
    const kindRow = this.kinds[r];
    while (row.length <= c) {
      row.push(' ');
      kindRow.push('empty');
    }
  }

  kindAt(r: number, c: number): CellKind {
    return this.kinds[r]?.[c] ?? 'empty';
  }

  charAt(r: number, c: number): string {
    return this.rows[r]?.[c] ?? ' ';
  }

  /** Unconditional write (boxes, labels, junction upgrades). */
  set(r: number, c: number, ch: string, kind: CellKind): void {
    if (r < 0 || c < 0) return;
    this.ensure(r, c);
    this.rows[r][c] = ch;
    this.kinds[r][c] = kind;
  }

  /** Edge-aware write: respects borders, upgrades crossings, lets arrows win. */
  drawEdgeCell(r: number, c: number, ch: string, kind: CellKind, vocab: StyleVocab): void {
    if (r < 0 || c < 0) return;
    this.ensure(r, c);
    const existing = this.kinds[r][c];
    if (existing === 'border' || existing === 'label' || existing === 'junction') return;
    if (kind === 'arrow') {
      this.rows[r][c] = ch;
      this.kinds[r][c] = kind;
      return;
    }
    if (existing === 'arrow') return;
    if (
      (existing === 'line-h' && kind === 'line-v') ||
      (existing === 'line-v' && kind === 'line-h')
    ) {
      this.rows[r][c] = vocab.cross;
      this.kinds[r][c] = 'turn';
      return;
    }
    if (existing === 'empty') {
      this.rows[r][c] = ch;
      this.kinds[r][c] = kind;
    }
  }

  emit(): string {
    const lines = this.rows.map((row) => row.join('').replace(/\s+$/u, ''));
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  }
}

// ---------------------------------------------------------------------------
// Boxes
// ---------------------------------------------------------------------------

function drawBox(canvas: Canvas, p: PlacedNode, vocab: StyleVocab): void {
  const { rect, labelLines, isContainer } = p;
  const innerW = rect.c1 - rect.c0 - 1;

  // Top border (containers embed their first label line as a title).
  canvas.set(rect.r0, rect.c0, vocab.tl, 'border');
  canvas.set(rect.r0, rect.c1, vocab.tr, 'border');
  for (let c = rect.c0 + 1; c <= rect.c1 - 1; c++) canvas.set(rect.r0, c, vocab.h, 'border');
  if (isContainer) {
    const title = toCells(` ${labelLines[0] ?? ''} `);
    [...titleColumns(rect, labelLines)].forEach((c, i) => {
      canvas.set(rect.r0, c, title[i], 'label');
    });
  }

  // Bottom border + sides.
  canvas.set(rect.r1, rect.c0, vocab.bl, 'border');
  canvas.set(rect.r1, rect.c1, vocab.br, 'border');
  for (let c = rect.c0 + 1; c <= rect.c1 - 1; c++) canvas.set(rect.r1, c, vocab.h, 'border');
  for (let r = rect.r0 + 1; r <= rect.r1 - 1; r++) {
    canvas.set(r, rect.c0, vocab.v, 'border');
    canvas.set(r, rect.c1, vocab.v, 'border');
  }

  // Interior label lines: leaves get all lines (vertically centered),
  // containers the lines after the embedded title, directly below the top.
  const interiorLines = isContainer ? labelLines.slice(1) : labelLines;
  if (interiorLines.length > 0) {
    const innerH = rect.r1 - rect.r0 - 1;
    const startRow = isContainer
      ? rect.r0 + 1
      : rect.r0 + 1 + Math.max(0, Math.floor((innerH - interiorLines.length) / 2));
    interiorLines.forEach((line, i) => {
      const cells = toCells(line);
      const pad = Math.max(0, Math.floor((innerW - cells.length) / 2));
      for (let j = 0; j < cells.length && pad + j < innerW; j++) {
        canvas.set(startRow + i, rect.c0 + 1 + pad + j, cells[j], 'label');
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Edges
// ---------------------------------------------------------------------------

type Side = 'top' | 'bottom' | 'left' | 'right';

const OPPOSITE_SIDE: Record<Side, Side> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
};

interface RoutePlan {
  edge: AsciiDiagramEdge;
  sourceId: string;
  targetId: string;
  exitSide: Side;
  enterSide: Side;
  biDir: boolean;
}

/** Everything the edge pass draws from, settled before any box is drawn. */
interface Routes {
  plans: RoutePlan[];
  attachment: Map<string, AttachmentSlot>;
  /** Per plan: one straight run rather than a Z-route (`resolveStraightRuns`). */
  straight: boolean[];
  staggers: number[];
}

/** One free line to insert after row/col `after` (see `insertLine`). */
interface RoomRequest {
  axis: 'row' | 'col';
  after: number;
}

/**
 * Plan every route, inserting free rows/cols into the layout until each one
 * has room: a jog needs two free lines between its borders, a straight run
 * one or more (`straightRunLines`), and sibling jogs one line each (plus a
 * spare line at each end on a fan-in — see `assignJogStaggers`). Cramped
 * routes otherwise lose their line or merge with a sibling, and the re-parse
 * drops edges. An inserted line moves everything past it along, so every
 * route keeps its sides; the re-parsed art then already has the room, keeping
 * render → parse → render byte-stable. Runs between a container and a box in
 * it have theirs from the layout (`nestedRuns`).
 */
function planRoutesWithRoom(
  edges: readonly AsciiDiagramEdge[],
  placed: Map<string, PlacedNode>,
  nested: ReadonlyMap<AsciiDiagramEdge, Side>,
  vocab: StyleVocab,
): Routes {
  const maxInserts = 4 * edges.length + 8;
  for (let inserted = 0; ; inserted++) {
    const { routes, room } = planRoutes(edges, placed, nested, vocab);
    if (!room || inserted >= maxInserts) return routes;
    insertLine(placed, room);
  }
}

/**
 * Insert one empty row/col after `after`: boxes beyond it move along one,
 * boxes straddling it (containers around both halves, or a tall neighbor)
 * grow by one. Monotone, so no two boxes change their relative order.
 */
function insertLine(placed: Map<string, PlacedNode>, { axis, after }: RoomRequest): void {
  const bump = (v: number): number => (v > after ? v + 1 : v);
  for (const p of placed.values()) {
    const r = p.rect;
    p.rect =
      axis === 'row'
        ? { ...r, r0: bump(r.r0), r1: bump(r.r1) }
        : { ...r, c0: bump(r.c0), c1: bump(r.c1) };
  }
}

/** The line just outside `rect`'s `side` border — where room for its routes goes. */
function roomBeside(side: Side, rect: Rect): RoomRequest {
  switch (side) {
    case 'bottom':
      return { axis: 'row', after: rect.r1 };
    case 'top':
      return { axis: 'row', after: rect.r0 - 1 };
    case 'right':
      return { axis: 'col', after: rect.c1 };
    case 'left':
      return { axis: 'col', after: rect.c0 - 1 };
  }
}

/** Free lines a straight run needs to show its arrowheads. */
function straightRunLines(directed: boolean, biDir: boolean, vocab: StyleVocab): number {
  const heads = (directed ? 1 : 0) + (biDir ? 1 : 0);
  // An ASCII `v` is only an arrowhead with a line behind it (`asciiArrowGate`).
  return Math.max(1, vocab === ASCII_VOCAB && heads > 0 ? heads + 1 : heads);
}

/** Route every edge against the current layout; `room` names the first shortfall. */
function planRoutes(
  edges: readonly AsciiDiagramEdge[],
  placed: Map<string, PlacedNode>,
  nested: ReadonlyMap<AsciiDiagramEdge, Side>,
  vocab: StyleVocab,
): { routes: Routes; room: RoomRequest | null } {
  // Merge reciprocal directed pairs into single double-arrow lines.
  const sorted = [...edges].sort(
    (a, b) =>
      a.source.localeCompare(b.source) ||
      a.target.localeCompare(b.target) ||
      (a.label ?? '').localeCompare(b.label ?? ''),
  );
  const skip = new Set<number>();
  const plans: RoutePlan[] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (skip.has(i)) continue;
    const e = sorted[i];
    if (!placed.has(e.source) || !placed.has(e.target)) continue;
    let biDir = false;
    if (e.directed) {
      const j = sorted.findIndex(
        (o, k) =>
          k > i &&
          !skip.has(k) &&
          o.directed &&
          o.source === e.target &&
          o.target === e.source &&
          (o.label ?? '') === (e.label ?? ''),
      );
      if (j >= 0) {
        skip.add(j);
        biDir = true;
      }
    }
    const within = nested.get(e);
    const { exit, enter } = within
      ? { exit: within, enter: within }
      : pickSides(
          (placed.get(e.source) as PlacedNode).rect,
          (placed.get(e.target) as PlacedNode).rect,
        );
    plans.push({
      edge: e,
      sourceId: e.source,
      targetId: e.target,
      exitSide: exit,
      enterSide: enter,
      biDir,
    });
  }

  const attachment = assignAttachments(plans, placed);
  const straight = resolveStraightRuns(plans, placed, attachment);
  const jogs = assignJogStaggers(plans, placed, attachment, straight);
  let room = jogs.room;
  plans.forEach((plan, i) => {
    if (room || routeAxis(plan) === null) return;
    const s = (placed.get(plan.sourceId) as PlacedNode).rect;
    const t = (placed.get(plan.targetId) as PlacedNode).rect;
    const needed = straight[i] ? straightRunLines(plan.edge.directed, plan.biDir, vocab) : 2;
    if (freeLines(jogLane(plan, s, t)) < needed) room = roomBeside(plan.exitSide, s);
  });
  return { routes: { plans, attachment, straight, staggers: jogs.staggers }, room };
}

function drawEdges(
  canvas: Canvas,
  { plans, attachment, straight, staggers }: Routes,
  placed: Map<string, PlacedNode>,
  vocab: StyleVocab,
): void {
  const sideLabelRequests: SideLabelRequest[] = [];
  plans.forEach((plan, i) =>
    routeEdge(
      canvas,
      plan,
      i,
      placed,
      attachment,
      { straight: straight[i], stagger: staggers[i] },
      vocab,
      (candidates, label) => sideLabelRequests.push({ candidates, label }),
    ),
  );

  // Side labels last, so they can never break another edge's line: each
  // label lands beside the first candidate whose anchor is still a plain
  // vertical and whose neighboring cells are all free — right side
  // (`│ label`) preferred, left side (`label │`) as fallback.
  for (const req of sideLabelRequests) {
    if (!isSideLabelText(req.label)) continue;
    const cells = toCells(req.label);
    let done = false;
    for (const side of ['right', 'left'] as const) {
      if (done) break;
      for (const { row, col } of req.candidates) {
        if (canvas.kindAt(row, col) !== 'line-v') continue;
        const startCol = side === 'right' ? col + 2 : col - 1 - cells.length;
        if (startCol < 0) continue;
        const gapCol = side === 'right' ? col + 1 : col - 1;
        let free = canvas.kindAt(row, gapCol) === 'empty';
        for (let i = 0; free && i < cells.length; i++) {
          if (canvas.kindAt(row, startCol + i) !== 'empty') free = false;
        }
        // Left-side runs must not merge into earlier art on their left.
        if (free && side === 'left' && startCol > 0) {
          free = canvas.kindAt(row, startCol - 1) === 'empty';
        }
        if (!free || !sideLabelStaysText(canvas, row, startCol, cells)) continue;
        for (let i = 0; i < cells.length; i++) {
          canvas.set(row, startCol + i, cells[i], 'label');
        }
        done = true;
        break;
      }
    }
  }
}

/**
 * Would the line chars in a side label (`stdin | out`) read back as text at
 * this spot? The parser takes them for drawing when they continue a line above
 * or below, span the gap between two borders, or end against a box
 * (`isLineBesideText` in `parse.ts`).
 */
function sideLabelStaysText(
  canvas: Canvas,
  row: number,
  startCol: number,
  cells: readonly string[],
): boolean {
  const isBox = (r: number, c: number): boolean =>
    canvas.kindAt(r, c) === 'border' || canvas.kindAt(r, c) === 'junction';
  const drawn = (ch: string): boolean => isLineChar(ch) || arrowDirection(ch) !== null;
  const inside = cells.every((ch, i) => {
    const c = startCol + i;
    const dir = arrowDirection(ch) ?? asciiArrowDirection(ch);
    if (!drawn(ch) && dir === null) return true;
    const near = [row - 1, row + 1];
    const lines = near.filter((r) => !isBox(r, c) && drawn(canvas.charAt(r, c)));
    if (isHoriz(ch) || dir === 'left' || dir === 'right') {
      return lines.every((r) => canvas.kindAt(r, c) !== 'label');
    }
    if (lines.length > 0) return false;
    if (!isVert(ch) && arrowDirection(ch) === null) return true;
    const ahead = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
    if (ahead !== 0 && (isBox(row + ahead, c) || isBox(row + 2 * ahead, c))) return false;
    return !near.every((r) => isBox(r, c));
  });
  const last = startCol + cells.length - 1;
  return (
    inside &&
    (
      [
        [startCol, -1],
        [last, 1],
      ] as const
    ).every(
      ([end, dir]) =>
        (!drawn(cells[end - startCol]) && !/[<>]/.test(cells[end - startCol])) ||
        (canvas.kindAt(row, end + dir) === 'empty' && !isBox(row, end + 2 * dir)),
    )
  );
}

interface SideLabelRequest {
  /** Candidate anchor cells in preference order (middle-out per leg). */
  candidates: Array<{ row: number; col: number }>;
  label: string;
}

function pickSides(s: Rect, t: Rect): { exit: Side; enter: Side } {
  if (t.r0 > s.r1) return { exit: 'bottom', enter: 'top' };
  if (t.r1 < s.r0) return { exit: 'top', enter: 'bottom' };
  if (t.c0 > s.c1) return { exit: 'right', enter: 'left' };
  if (t.c1 < s.c0) return { exit: 'left', enter: 'right' };
  // Overlapping / containment: connect the closest pair of parallel borders.
  const side = closestBorders(s, t, ['top', 'bottom', 'left', 'right']);
  return { exit: side, enter: side };
}

/** Of `sides`, the one where the borders of `a` and `b` are closest; the first on a tie. */
function closestBorders(a: Rect, b: Rect, sides: readonly Side[]): Side {
  return [...sides].sort((x, y) => borderGap(a, b, x) - borderGap(a, b, y))[0];
}

/** How many lines apart two boxes' `side` borders are. */
function borderGap(a: Rect, b: Rect, side: Side): number {
  const line = ({ top: 'r0', bottom: 'r1', left: 'c0', right: 'c1' } as const)[side];
  return Math.abs(a[line] - b[line]);
}

interface AttachmentSlot {
  pos: number;
  /** 0-based order within the (node, side) group + group size — used to
   * stagger Z-route jog rows so parallel routes never touch (touching
   * turns would merge into one component on re-parse); see
   * `assignJogStaggers`. */
  index: number;
  count: number;
}

/**
 * Interior columns a top/bottom attachment must avoid: those where a label
 * line char (`+`, `|`, `-`) is drawn. The parser tells structure from label
 * text by CONTINUITY, so a stem parked directly above a label's `+` hands it
 * a corner with a wall under it and the box splits in two — `terrain mesh +
 * layer objects` re-parses as two nodes. The label is never rewritten to
 * avoid this (see `normalizeLabelLines`); the stem moves instead. So does one
 * that would land on the title in a container's top border.
 */
function blockedAttachmentColumns(p: PlacedNode, side: Side): Set<number> {
  const blocked =
    p.isContainer && side === 'top' ? titleColumns(p.rect, p.labelLines) : new Set<number>();
  const innerW = p.rect.c1 - p.rect.c0 - 1;
  const lines = p.isContainer ? p.labelLines.slice(1) : p.labelLines;
  for (const line of lines) {
    const cells = toCells(line);
    const pad = Math.max(0, Math.floor((innerW - cells.length) / 2));
    cells.forEach((ch, j) => {
      if (isLineChar(ch)) blocked.add(p.rect.c0 + 1 + pad + j);
    });
  }
  return blocked;
}

/** Deterministic per-(node, side) attachment positions, spread across the side. */
function assignAttachments(
  plans: RoutePlan[],
  placed: Map<string, PlacedNode>,
): Map<string, AttachmentSlot> {
  interface Request {
    key: string; // `${planIndex}:exit` | `${planIndex}:enter`
    otherId: string;
  }
  const bySide = new Map<string, Request[]>();
  plans.forEach((plan, i) => {
    const exitKey = `${plan.sourceId}|${plan.exitSide}`;
    const enterKey = `${plan.targetId}|${plan.enterSide}`;
    bySide.set(exitKey, [
      ...(bySide.get(exitKey) ?? []),
      { key: `${i}:exit`, otherId: plan.targetId },
    ]);
    bySide.set(enterKey, [
      ...(bySide.get(enterKey) ?? []),
      { key: `${i}:enter`, otherId: plan.sourceId },
    ]);
  });
  const result = new Map<string, AttachmentSlot>();
  for (const [sideKey, list] of [...bySide.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    // The side is the last part: a caller's node id may hold a `|` itself.
    const cut = sideKey.lastIndexOf('|');
    const side = sideKey.slice(cut + 1) as Side;
    const node = placed.get(sideKey.slice(0, cut)) as PlacedNode;
    const horizontal = side === 'top' || side === 'bottom';
    // Order by the far end's center ALONG this side (cols for top/bottom,
    // rows for left/right), so routes fan out without crossing. Ordering a
    // top/bottom side by row first crosses a fan-in whose sources sit on
    // different rows (the left source takes the right port), and the
    // crossing lands under a sibling's embedded label — `─│born` doesn't
    // read back as one run, and the re-parse drops the edge.
    list.sort((a, b) => {
      const ra = (placed.get(a.otherId) as PlacedNode).rect;
      const rb = (placed.get(b.otherId) as PlacedNode).rect;
      const along = horizontal ? ra.c0 + ra.c1 - (rb.c0 + rb.c1) : ra.r0 + ra.r1 - (rb.r0 + rb.r1);
      const across = horizontal ? ra.r0 - rb.r0 : ra.c0 - rb.c0;
      return along || across || a.otherId.localeCompare(b.otherId);
    });
    const from = horizontal ? node.rect.c0 + 1 : node.rect.r0 + 1;
    const to = horizontal ? node.rect.c1 - 1 : node.rect.r1 - 1;
    const inner = Math.max(1, to - from + 1);
    const k = list.length;
    // Nearest free cell to the ideal position: never on a label line char,
    // and never adjacent to a sibling attachment (touching stems merge into
    // one component on re-parse). Ties break low so the choice is stable.
    const blocked = horizontal ? blockedAttachmentColumns(node, side) : new Set<number>();
    const taken: number[] = [];
    const place = (want: number): number => {
      const free = (pos: number): boolean =>
        pos >= from && pos <= to && !blocked.has(pos) && taken.every((t) => Math.abs(t - pos) >= 2);
      for (let d = 0; d <= inner; d++) {
        for (const pos of d === 0 ? [want] : [want - d, want + d]) {
          if (!free(pos)) continue;
          taken.push(pos);
          return pos;
        }
      }
      taken.push(want);
      return want;
    };
    if (k === 1) {
      // Single attachment lands on the side's center cell.
      result.set(list[0].key, {
        pos: place(from + Math.floor((inner - 1) / 2)),
        index: 0,
        count: 1,
      });
    } else {
      // Stride-2 centered placement guarantees a blank cell between
      // consecutive attachments (min box sizing reserves the room), so
      // sibling routes never share adjacent columns and collapse on
      // re-parse. Span = 2k-1; clamp into the side if a tiny box can't fit.
      const span = 2 * k - 1;
      const start = from + Math.max(0, Math.floor((inner - span) / 2));
      list.forEach((req, i) => {
        result.set(req.key, { pos: place(Math.min(to, start + 2 * i)), index: i, count: k });
      });
    }
  }
  return result;
}

interface JogLane {
  /** +1 when the route runs toward higher rows/cols. */
  dir: 1 | -1;
  /** The jog line with no stagger (same rounding as drawVertical/Horizontal). */
  mid: number;
  /** Free lines beside the exit and enter borders; arrowheads land on `lastFree`. */
  firstFree: number;
  lastFree: number;
}

/** Vertical (bottom↔top) or horizontal (right↔left) route; null = nested. */
function routeAxis(plan: RoutePlan): 'vertical' | 'horizontal' | null {
  if (plan.enterSide !== OPPOSITE_SIDE[plan.exitSide]) return null;
  return plan.exitSide === 'bottom' || plan.exitSide === 'top' ? 'vertical' : 'horizontal';
}

/** The rows (vertical route) or cols (horizontal) a route's jog can sit on. */
function jogLane(plan: RoutePlan, s: Rect, t: Rect): JogLane {
  const [exitLine, enterLine] =
    plan.exitSide === 'bottom'
      ? [s.r1, t.r0]
      : plan.exitSide === 'top'
        ? [s.r0, t.r1]
        : plan.exitSide === 'right'
          ? [s.c1, t.c0]
          : [s.c0, t.c1];
  const dir = plan.exitSide === 'bottom' || plan.exitSide === 'right' ? 1 : -1;
  return {
    dir,
    mid: Math.floor((exitLine + enterLine) / 2),
    firstFree: exitLine + dir,
    lastFree: enterLine - dir,
  };
}

function freeLines(lane: JogLane): number {
  return (lane.lastFree - lane.firstFree) * lane.dir + 1;
}

/** A straight run fits when the exit cell also lies inside the target's side. */
function straightRunFits(s: Rect, t: Rect, exitPos: number, vertical: boolean): boolean {
  return vertical
    ? exitPos >= t.c0 + 1 && exitPos <= t.c1 - 1 && exitPos >= s.c0 + 1 && exitPos <= s.c1 - 1
    : exitPos >= t.r0 + 1 && exitPos <= t.r1 - 1 && exitPos >= s.r0 + 1 && exitPos <= s.r1 - 1;
}

/**
 * Which routes draw as one straight run. A run fits when its exit cell also
 * lies inside the target's side, but it then meets the target at that cell
 * rather than at its own attachment — and if another route meets that side
 * within a cell of it, the two touch and merge on re-parse (a fan-in whose
 * nearest source sits under a sibling's attachment). Nor may it end on the
 * target's label (`blockedAttachmentColumns`). A blocked run first
 * tries moving its exit to line up with its own attachment, staying
 * straight; failing that it jogs to it. Either can unblock or block another
 * run, hence the loop. Mutates exit slots it realigns.
 */
function resolveStraightRuns(
  plans: RoutePlan[],
  placed: Map<string, PlacedNode>,
  attachment: Map<string, AttachmentSlot>,
): boolean[] {
  const rectOf = (id: string): Rect => (placed.get(id) as PlacedNode).rect;
  const slot = (i: number, end: 'exit' | 'enter'): AttachmentSlot =>
    attachment.get(`${i}:${end}`) as AttachmentSlot;
  const axes = plans.map(routeAxis);
  const straight = plans.map(
    (plan, i) =>
      axes[i] !== null &&
      straightRunFits(
        rectOf(plan.sourceId),
        rectOf(plan.targetId),
        slot(i, 'exit').pos,
        axes[i] === 'vertical',
      ),
  );
  // The cell where route j meets `side` (`node|side`), or null if it doesn't.
  const cellOn = (j: number, side: string): number | null => {
    const plan = plans[j];
    if (axes[j] === null) return null;
    if (`${plan.sourceId}|${plan.exitSide}` === side) return slot(j, 'exit').pos;
    if (`${plan.targetId}|${plan.enterSide}` !== side) return null;
    const t = rectOf(plan.targetId);
    const lane = jogLane(plan, rectOf(plan.sourceId), t);
    if (!straight[j] && freeLines(lane) >= 2) return slot(j, 'enter').pos;
    // Straight (or cramped) runs meet the target at their exit cell, clamped.
    return axes[j] === 'vertical'
      ? clamp(slot(j, 'exit').pos, t.c0 + 1, t.c1 - 1)
      : clamp(slot(j, 'exit').pos, t.r0 + 1, t.r1 - 1);
  };
  const clashes = (side: string, cell: number, self: number): boolean =>
    plans.some((_, j) => {
      const other = j === self ? null : cellOn(j, side);
      return other !== null && Math.abs(other - cell) <= 1;
    });
  for (let changed = true; changed;) {
    changed = false;
    plans.forEach((plan, i) => {
      if (!straight[i]) return;
      const targetSide = `${plan.targetId}|${plan.enterSide}`;
      const { pos } = slot(i, 'exit');
      const port = slot(i, 'enter').pos;
      const onLabel =
        axes[i] === 'vertical' &&
        pos !== port &&
        blockedAttachmentColumns(placed.get(plan.targetId) as PlacedNode, plan.enterSide).has(pos);
      if (!onLabel && !clashes(targetSide, pos, i)) return;
      const s = rectOf(plan.sourceId);
      const t = rectOf(plan.targetId);
      const realign =
        straightRunFits(s, t, port, axes[i] === 'vertical') &&
        !clashes(`${plan.sourceId}|${plan.exitSide}`, port, i) &&
        !clashes(targetSide, port, i);
      if (realign) slot(i, 'exit').pos = port;
      else straight[i] = false;
      changed = true;
    });
  }
  return straight;
}

/**
 * Jog offsets for Z-routes that share a side, so sibling routes never touch
 * on a shared mid-line. A route's offset is its slot's place in the side's
 * attachment order around the midpoint, taken on whichever end has more
 * attachments (the shared side).
 *
 * Two or more routes heading the same way off a shared side instead form a
 * staircase: the outermost jogs nearest the shared side, each inner sibling
 * one line further away, so every jog clears its siblings' legs. Outermost
 * means the attachment furthest toward the heading on a fan-out (shared
 * source), furthest from it on a fan-in (shared target). Attachment order
 * gets this backwards for half the headings (e.g. right-heading routes off a
 * bottom side): their jogs cross sibling legs beside the shared side, and
 * each crossing closes a rectangle with the border between two attachments
 * (`┬─┬` over `┼─┼`) that re-parses as a phantom box. The staircase is
 * centered on the midpoint, then slid to fit the free lines — clear of the
 * arrowhead line when there's room. A fan-out's innermost jog may end on the
 * arrowhead line (`└──▼`). A fan-in keeps both end lines clear: its
 * outermost jog would sit beside its siblings' arrowheads, and the parser
 * finds each source's end as a line cell with one neighbor — a jog turning
 * right above its source, with a sibling's run alongside, has two, and the
 * edge drops. A fan-in that can't spare both lines asks for `room`, as does
 * any staircase too tall for its lanes. Opposite headings span disjoint
 * ranges, so each staircases on its own; straight runs have no jog.
 */
function assignJogStaggers(
  plans: RoutePlan[],
  placed: Map<string, PlacedNode>,
  attachment: Map<string, AttachmentSlot>,
  straight: readonly boolean[],
): { staggers: number[]; room: RoomRequest | null } {
  interface Jog {
    planIdx: number;
    /** Larger = more outer. */
    outerness: number;
    /** +1/-1: the lane direction that moves a jog toward the shared side. */
    toward: 1 | -1;
    lane: JogLane;
    fanIn: boolean;
    /** Where extra lines go if the staircase doesn't fit. */
    room: RoomRequest;
  }
  const staircases = new Map<string, Jog[]>();
  const staggers = plans.map((plan, i) => {
    const exit = attachment.get(`${i}:exit`) as AttachmentSlot;
    const enter = attachment.get(`${i}:enter`) as AttachmentSlot;
    const basis = enter.count > exit.count ? enter : exit;
    const s = (placed.get(plan.sourceId) as PlacedNode).rect;
    const t = (placed.get(plan.targetId) as PlacedNode).rect;
    const lane = jogLane(plan, s, t);
    // Mirrors the Z-route test in drawVertical / drawHorizontal.
    if (routeAxis(plan) !== null && !straight[i] && freeLines(lane) >= 2) {
      const fanIn = basis === enter;
      const heading = Math.sign(enter.pos - exit.pos);
      const key = fanIn
        ? `${plan.targetId}|${plan.enterSide}|${heading}`
        : `${plan.sourceId}|${plan.exitSide}|${heading}`;
      const jog: Jog = {
        planIdx: i,
        outerness: fanIn ? -enter.pos * heading : exit.pos * heading,
        toward: fanIn ? lane.dir : lane.dir === 1 ? -1 : 1,
        lane,
        fanIn,
        room: fanIn ? roomBeside(plan.enterSide, t) : roomBeside(plan.exitSide, s),
      };
      staircases.set(key, [...(staircases.get(key) ?? []), jog]);
    }
    return basis.index - Math.floor((basis.count - 1) / 2);
  });
  let room: RoomRequest | null = null;
  for (const jogs of staircases.values()) {
    if (jogs.length < 2) continue;
    jogs.sort((a, b) => b.outerness - a.outerness || a.planIdx - b.planIdx);
    const half = Math.floor((jogs.length - 1) / 2);
    const lines = jogs.map((jog, rank) => jog.lane.mid + jog.toward * (half - rank));
    const shift = jogs[0].fanIn
      ? staircaseShift(jogs, lines, { spareArrowLine: true, spareExitLine: true })
      : (staircaseShift(jogs, lines, { spareArrowLine: true }) ?? staircaseShift(jogs, lines, {}));
    if (shift === null) {
      room ??= jogs[0].room;
      continue;
    }
    jogs.forEach((jog, k) => {
      staggers[jog.planIdx] = lines[k] + shift - jog.lane.mid;
    });
  }
  return { staggers, room };
}

/**
 * The smallest uniform shift that puts every staircase line inside its
 * lane's free lines (optionally sparing the arrowhead line and/or the line
 * beside the exit border), or null if the lanes are too short to hold it.
 */
function staircaseShift(
  jogs: ReadonlyArray<{ lane: JogLane }>,
  lines: readonly number[],
  spare: { spareArrowLine?: boolean; spareExitLine?: boolean },
): number | null {
  let lo = -Infinity;
  let hi = Infinity;
  jogs.forEach(({ lane }, k) => {
    const first = spare.spareExitLine ? lane.firstFree + lane.dir : lane.firstFree;
    const last = spare.spareArrowLine ? lane.lastFree - lane.dir : lane.lastFree;
    lo = Math.max(lo, Math.min(first, last) - lines[k]);
    hi = Math.min(hi, Math.max(first, last) - lines[k]);
    if ((last - first) * lane.dir < 0) hi = -Infinity;
  });
  return lo <= hi ? clamp(0, lo, hi) : null;
}

function routeEdge(
  canvas: Canvas,
  plan: RoutePlan,
  planIdx: number,
  placed: Map<string, PlacedNode>,
  attachment: Map<string, AttachmentSlot>,
  shape: { straight: boolean; stagger: number },
  vocab: StyleVocab,
  deferSideLabel: (candidates: Array<{ row: number; col: number }>, label: string) => void,
): void {
  const s = (placed.get(plan.sourceId) as PlacedNode).rect;
  const t = (placed.get(plan.targetId) as PlacedNode).rect;
  const exitPos = (attachment.get(`${planIdx}:exit`) as AttachmentSlot).pos;
  const enterPos = (attachment.get(`${planIdx}:enter`) as AttachmentSlot).pos;

  const junction = (r: number, c: number, side: Side): void => {
    const ch =
      side === 'top'
        ? vocab.stemUp
        : side === 'bottom'
          ? vocab.stemDown
          : side === 'left'
            ? vocab.stemLeft
            : vocab.stemRight;
    canvas.set(r, c, ch, 'junction');
  };

  const args: EdgeDrawArgs = {
    canvas,
    directed: plan.edge.directed,
    biDir: plan.biDir,
    label: normalizeEdgeLabel(plan.edge.label),
    vocab,
    junction,
    straight: shape.straight,
    stagger: shape.stagger,
    deferSideLabel,
  };

  if (plan.exitSide === 'bottom' && plan.enterSide === 'top') {
    drawVertical(args, s, t, exitPos, enterPos, 1);
  } else if (plan.exitSide === 'top' && plan.enterSide === 'bottom') {
    drawVertical(args, s, t, exitPos, enterPos, -1);
  } else if (plan.exitSide === 'right' && plan.enterSide === 'left') {
    drawHorizontal(args, s, t, exitPos, enterPos, 1);
  } else if (plan.exitSide === 'left' && plan.enterSide === 'right') {
    drawHorizontal(args, s, t, exitPos, enterPos, -1);
  } else {
    const ends = [plan.sourceId, plan.targetId].map((id) => placed.get(id) as PlacedNode);
    const blocked = ends.flatMap((p) => [...blockedAttachmentColumns(p, plan.exitSide)]);
    drawNested(args, s, t, plan.exitSide, new Set(blocked));
  }
}

interface EdgeDrawArgs {
  canvas: Canvas;
  directed: boolean;
  biDir: boolean;
  label: string | undefined;
  vocab: StyleVocab;
  junction: (r: number, c: number, side: Side) => void;
  /** Draw one straight run instead of a Z-route (see `resolveStraightRuns`). */
  straight: boolean;
  /** Jog offset for Z-routes so sibling routes never share a mid-line. */
  stagger: number;
  /** Queue a `│ label` placement for the deferred final pass. */
  deferSideLabel: (candidates: Array<{ row: number; col: number }>, label: string) => void;
}

/** Order candidate rows middle-out so labels prefer a run's midpoint. */
function middleOut(from: number, to: number): number[] {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const rows: number[] = [];
  for (let r = lo; r <= hi; r++) rows.push(r);
  const mid = Math.floor((lo + hi) / 2);
  return rows.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b);
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

function drawVertical(
  args: EdgeDrawArgs,
  s: Rect,
  t: Rect,
  exitCol: number,
  enterCol: number,
  dir: 1 | -1,
): void {
  const { canvas, directed, biDir, label, vocab, junction, stagger } = args;
  // dir 1: exit bottom of s, enter top of t (t below); dir -1 mirrored.
  const exitRow = dir === 1 ? s.r1 : s.r0;
  const enterRow = dir === 1 ? t.r0 : t.r1;
  const firstFree = exitRow + dir;
  const lastFree = enterRow - dir;
  const gap = (lastFree - firstFree) * dir + 1;

  const drawV = (col: number, rA: number, rB: number): void => {
    const lo = Math.min(rA, rB);
    const hi = Math.max(rA, rB);
    for (let r = lo; r <= hi; r++) canvas.drawEdgeCell(r, col, vocab.v, 'line-v', vocab);
  };

  if (args.straight || gap < 2) {
    // Straight (or no room to jog): one column, clamped onto both borders.
    const sCol = clamp(exitCol, s.c0 + 1, s.c1 - 1);
    const tCol = clamp(exitCol, t.c0 + 1, t.c1 - 1);
    junction(exitRow, sCol, dir === 1 ? 'bottom' : 'top');
    junction(enterRow, tCol, dir === 1 ? 'top' : 'bottom');
    if (sCol === tCol && gap >= 1) {
      drawV(sCol, firstFree, lastFree);
      if (directed) {
        canvas.drawEdgeCell(
          lastFree,
          sCol,
          dir === 1 ? vocab.arrowDown : vocab.arrowUp,
          'arrow',
          vocab,
        );
      }
      if (biDir && gap >= 2) {
        canvas.drawEdgeCell(
          firstFree,
          sCol,
          dir === 1 ? vocab.arrowUp : vocab.arrowDown,
          'arrow',
          vocab,
        );
      }
      // `│ label` beside the run (deferred pass finds a free plain row).
      if (label) {
        args.deferSideLabel(
          middleOut(firstFree, lastFree).map((row) => ({ row, col: sCol })),
          label,
        );
      }
    }
    return;
  }

  // Z-route with a horizontal jog (also hosts the label when present).
  // Sibling routes stagger their jog rows so turns never touch (touching
  // turns would merge into one polyline on re-parse).
  const midRow = clamp(
    Math.floor((exitRow + enterRow) / 2) + stagger,
    Math.min(firstFree, lastFree),
    Math.max(firstFree, lastFree),
  );
  junction(exitRow, exitCol, dir === 1 ? 'bottom' : 'top');
  junction(enterRow, enterCol, dir === 1 ? 'top' : 'bottom');
  if (Math.abs(midRow - exitRow) >= 2) drawV(exitCol, firstFree, midRow - dir);
  if (Math.abs(enterRow - midRow) >= 2) drawV(enterCol, midRow + dir, lastFree);
  let labelEmbedded = false;
  if (exitCol === enterCol) {
    canvas.drawEdgeCell(midRow, exitCol, vocab.v, 'line-v', vocab);
  } else {
    const goingRight = enterCol > exitCol;
    // Turn glyph names describe the corner's two open sides.
    const exitTurn =
      dir === 1
        ? goingRight
          ? vocab.turnUpRight
          : vocab.turnUpLeft
        : goingRight
          ? vocab.turnDownRight
          : vocab.turnDownLeft;
    const enterTurn =
      dir === 1
        ? goingRight
          ? vocab.turnDownLeft
          : vocab.turnDownRight
        : goingRight
          ? vocab.turnUpLeft
          : vocab.turnUpRight;
    canvas.drawEdgeCell(midRow, exitCol, exitTurn, 'turn', vocab);
    canvas.drawEdgeCell(midRow, enterCol, enterTurn, 'turn', vocab);
    const lo = Math.min(exitCol, enterCol);
    const hi = Math.max(exitCol, enterCol);
    let segment: string[] = [];
    for (let c = lo + 1; c <= hi - 1; c++) segment.push(vocab.h);
    // `+ 4` (not `+ 2`): at least one line char must survive on each side
    // of ` label `, or the re-parse bridge can't glue the run back together.
    // (The jog's arrowheads sit on the vertical legs, outside this segment,
    // so nothing here needs reserving — unlike the straight cases below.)
    const text = label ? toCells(` ${label} `) : null;
    if (text && edgeLabelFitsBridge(text) && segment.length >= text.length + 2) {
      const left = Math.floor((segment.length - text.length) / 2);
      segment = segment.map((ch, i) => (i >= left && i < left + text.length ? text[i - left] : ch));
      labelEmbedded = true;
    }
    segment.forEach((ch, i) => {
      canvas.drawEdgeCell(midRow, lo + 1 + i, ch, ch === vocab.h ? 'line-h' : 'label', vocab);
    });
  }
  if (directed) {
    canvas.drawEdgeCell(
      lastFree,
      enterCol,
      dir === 1 ? vocab.arrowDown : vocab.arrowUp,
      'arrow',
      vocab,
    );
  }
  if (biDir) {
    canvas.drawEdgeCell(
      firstFree,
      exitCol,
      dir === 1 ? vocab.arrowUp : vocab.arrowDown,
      'arrow',
      vocab,
    );
  }
  // Label that couldn't embed in the jog: queue a `│ label` placement
  // beside a vertical leg (exit leg preferred — its cells are all plain;
  // the deferred pass skips arrowhead/cross rows automatically).
  if (label && !labelEmbedded) {
    const candidates: Array<{ row: number; col: number }> = [];
    if (exitCol === enterCol) {
      for (const row of middleOut(firstFree, lastFree)) candidates.push({ row, col: exitCol });
    } else {
      const exitLegLen = (midRow - dir - firstFree) * dir + 1;
      const enterLegLen = (lastFree - (midRow + dir)) * dir + 1;
      if (exitLegLen >= 1) {
        for (const row of middleOut(firstFree, midRow - dir)) {
          candidates.push({ row, col: exitCol });
        }
      }
      if (enterLegLen >= 1) {
        for (const row of middleOut(midRow + dir, lastFree)) {
          candidates.push({ row, col: enterCol });
        }
      }
    }
    if (candidates.length > 0) args.deferSideLabel(candidates, label);
  }
}

/**
 * Draw a horizontal run, optionally embedding ` label ` in it.
 *
 * `reserveLo`/`reserveHi` are cells at each end that an arrowhead will
 * later OVERWRITE. They must be excluded from the label's room: the
 * re-parse bridge needs a horizontal char to survive on each side of the
 * label text to glue the run back into one component, and an arrowhead
 * landing on that char splits the run into two one-attachment fragments
 * that are both dropped as `dangling-edge`. Budget on the cells that
 * remain, not on the raw gap.
 */
function drawRow(
  { canvas, label, vocab }: EdgeDrawArgs,
  row: number,
  cA: number,
  cB: number,
  hostLabel: boolean,
  reserveLo = 0,
  reserveHi = 0,
): void {
  const lo = Math.min(cA, cB);
  const hi = Math.max(cA, cB);
  let segment: string[] = [];
  for (let c = lo; c <= hi; c++) segment.push(vocab.h);
  const text = hostLabel && label ? toCells(` ${label} `) : null;
  if (text && edgeLabelFitsBridge(text)) {
    const from = reserveLo;
    const to = segment.length - 1 - reserveHi;
    const room = to - from + 1;
    // `+ 2` on the arrow-free room = the documented `label.length + 4`
    // total: ` label ` plus ≥1 surviving line char on each side.
    if (room >= text.length + 2) {
      const left = from + Math.floor((room - text.length) / 2);
      segment = segment.map((ch, i) => (i >= left && i < left + text.length ? text[i - left] : ch));
    }
  }
  segment.forEach((ch, i) => {
    canvas.drawEdgeCell(row, lo + i, ch, ch === vocab.h ? 'line-h' : 'label', vocab);
  });
}

function drawHorizontal(
  args: EdgeDrawArgs,
  s: Rect,
  t: Rect,
  exitRow: number,
  enterRow: number,
  dir: 1 | -1,
): void {
  const { canvas, directed, biDir, vocab, junction } = args;
  // dir 1: exit right of s, enter left of t (t to the right); dir -1 mirrored.
  const exitCol = dir === 1 ? s.c1 : s.c0;
  const enterCol = dir === 1 ? t.c0 : t.c1;
  const firstFree = exitCol + dir;
  const lastFree = enterCol - dir;
  const gap = (lastFree - firstFree) * dir + 1;

  if (args.straight || gap < 2) {
    const sRow = clamp(exitRow, s.r0 + 1, s.r1 - 1);
    const tRow = clamp(exitRow, t.r0 + 1, t.r1 - 1);
    junction(sRow, exitCol, dir === 1 ? 'right' : 'left');
    junction(tRow, enterCol, dir === 1 ? 'left' : 'right');
    if (sRow === tRow && gap >= 1) {
      // The directed arrowhead lands on `lastFree`, the bidirectional one on
      // `firstFree`; which end of the [lo, hi] span those are flips with `dir`.
      drawRow(
        args,
        sRow,
        firstFree,
        lastFree,
        true,
        (dir === 1 ? biDir : directed) ? 1 : 0,
        (dir === 1 ? directed : biDir) ? 1 : 0,
      );
      if (directed) {
        canvas.drawEdgeCell(
          sRow,
          lastFree,
          dir === 1 ? vocab.arrowRight : vocab.arrowLeft,
          'arrow',
          vocab,
        );
      }
      if (biDir && gap >= 2) {
        canvas.drawEdgeCell(
          sRow,
          firstFree,
          dir === 1 ? vocab.arrowLeft : vocab.arrowRight,
          'arrow',
          vocab,
        );
      }
    }
    return;
  }

  // Horizontal Z-route (staggered like the vertical case).
  const midCol = clamp(
    Math.floor((exitCol + enterCol) / 2) + args.stagger,
    Math.min(firstFree, lastFree),
    Math.max(firstFree, lastFree),
  );
  junction(exitRow, exitCol, dir === 1 ? 'right' : 'left');
  junction(enterRow, enterCol, dir === 1 ? 'left' : 'right');
  // Only the bidirectional arrowhead shares the label-hosting exit leg; the
  // forward one lands on the enter leg, a different row.
  if (Math.abs(midCol - exitCol) >= 2) {
    drawRow(
      args,
      exitRow,
      firstFree,
      midCol - dir,
      true,
      dir === 1 && biDir ? 1 : 0,
      dir === -1 && biDir ? 1 : 0,
    );
  }
  if (Math.abs(enterCol - midCol) >= 2) drawRow(args, enterRow, midCol + dir, lastFree, false);
  if (exitRow === enterRow) {
    canvas.drawEdgeCell(exitRow, midCol, vocab.h, 'line-h', vocab);
  } else {
    const goingDown = enterRow > exitRow;
    const exitTurn =
      dir === 1
        ? goingDown
          ? vocab.turnDownLeft
          : vocab.turnUpLeft
        : goingDown
          ? vocab.turnDownRight
          : vocab.turnUpRight;
    const enterTurn =
      dir === 1
        ? goingDown
          ? vocab.turnUpRight
          : vocab.turnDownRight
        : goingDown
          ? vocab.turnUpLeft
          : vocab.turnDownLeft;
    canvas.drawEdgeCell(exitRow, midCol, exitTurn, 'turn', vocab);
    canvas.drawEdgeCell(enterRow, midCol, enterTurn, 'turn', vocab);
    const lo = Math.min(exitRow, enterRow);
    const hi = Math.max(exitRow, enterRow);
    for (let r = lo + 1; r <= hi - 1; r++) {
      canvas.drawEdgeCell(r, midCol, vocab.v, 'line-v', vocab);
    }
  }
  if (directed) {
    canvas.drawEdgeCell(
      enterRow,
      lastFree,
      dir === 1 ? vocab.arrowRight : vocab.arrowLeft,
      'arrow',
      vocab,
    );
  }
  if (biDir) {
    canvas.drawEdgeCell(
      exitRow,
      firstFree,
      dir === 1 ? vocab.arrowLeft : vocab.arrowRight,
      'arrow',
      vocab,
    );
  }
}

/** Containment / overlap: a short straight run between the closest parallel borders. */
function drawNested(
  args: EdgeDrawArgs,
  s: Rect,
  t: Rect,
  side: Side,
  blocked: ReadonlySet<number>,
): void {
  const { canvas, directed, biDir, label, vocab, junction } = args;
  if (side === 'top' || side === 'bottom') {
    const col = nestedColumn(s, t, blocked) ?? nestedColumn(s, t, new Set());
    if (col === undefined) return;
    const sRow = side === 'top' ? s.r0 : s.r1;
    const tRow = side === 'top' ? t.r0 : t.r1;
    if (sRow === tRow) return;
    junction(sRow, col, side);
    junction(tRow, col, side);
    const dir = tRow > sRow ? 1 : -1;
    const gap = Math.abs(tRow - sRow) - 1;
    const lo = Math.min(sRow, tRow);
    const hi = Math.max(sRow, tRow);
    for (let r = lo + 1; r <= hi - 1; r++) canvas.drawEdgeCell(r, col, vocab.v, 'line-v', vocab);
    if (directed && gap >= 1) {
      const glyph = dir === 1 ? vocab.arrowDown : vocab.arrowUp;
      canvas.drawEdgeCell(tRow - dir, col, glyph, 'arrow', vocab);
    }
    if (biDir && gap >= 2) {
      const glyph = dir === 1 ? vocab.arrowUp : vocab.arrowDown;
      canvas.drawEdgeCell(sRow + dir, col, glyph, 'arrow', vocab);
    }
    // Above a container's children the label would read back as the container's.
    if (label && side === 'bottom') {
      args.deferSideLabel(
        middleOut(lo + 1, hi - 1).map((row) => ({ row, col })),
        label,
      );
    }
  } else {
    const overlapLo = Math.max(s.r0 + 1, t.r0 + 1);
    const overlapHi = Math.min(s.r1 - 1, t.r1 - 1);
    if (overlapLo > overlapHi) return;
    const row = Math.floor((overlapLo + overlapHi) / 2);
    const sCol = side === 'left' ? s.c0 : s.c1;
    const tCol = side === 'left' ? t.c0 : t.c1;
    if (sCol === tCol) return;
    junction(row, sCol, side);
    junction(row, tCol, side);
    const dir = tCol > sCol ? 1 : -1;
    const gap = Math.abs(tCol - sCol) - 1;
    if (gap < 1) return;
    const twoWay = biDir && gap >= 2;
    drawRow(
      args,
      row,
      sCol + dir,
      tCol - dir,
      true,
      (dir === 1 ? twoWay : directed) ? 1 : 0,
      (dir === 1 ? directed : twoWay) ? 1 : 0,
    );
    if (directed) {
      const glyph = dir === 1 ? vocab.arrowRight : vocab.arrowLeft;
      canvas.drawEdgeCell(row, tCol - dir, glyph, 'arrow', vocab);
    }
    if (twoWay) {
      const glyph = dir === 1 ? vocab.arrowLeft : vocab.arrowRight;
      canvas.drawEdgeCell(row, sCol + dir, glyph, 'arrow', vocab);
    }
  }
}
