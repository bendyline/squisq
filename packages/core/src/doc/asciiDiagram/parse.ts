/**
 * ASCII diagram parser: box-and-line art → semantic nodes/edges.
 *
 * Pure and deterministic; never throws. Unparseable input degrades to an
 * empty diagram (plus warnings), never an exception — callers decide what
 * to do with sparse results (the detector requires ≥2 nodes, for example).
 *
 * Pipeline: normalize → char grid → box tracing (corner walks; `+` is
 * resolved smallest-rectangle-first) → containment tree → labels/ids →
 * edge extraction (mask box perimeters + leaf interiors, then connected
 * components of line/arrow cells with label "bridges") → loose text.
 */

import {
  arrowDirection,
  asciiArrowDirection,
  isAnyCorner,
  isAsciiStructural,
  isBlCorner,
  isBrCorner,
  isFlatBorderChar,
  isHoriz,
  isJunction,
  isLineChar,
  isPlus,
  isSideBorderChar,
  isTlCorner,
  isTrCorner,
  isUnicodeStructural,
  isVert,
  type ArrowDirection,
} from './chars.js';
import { uniqueId } from '../uniqueId.js';
import type { AsciiDiagram, AsciiDiagramEdge, AsciiDiagramNode } from './types.js';

/** Internal stats consumed by the detector (loose-content ratio etc.). */
export interface AsciiParseStats {
  totalNonSpaceCells: number;
  looseNonSpaceCells: number;
  /** Nodes recovered from real traced boxes. */
  boxNodes: number;
  /** Nodes recovered from bare rail-attached text (see {@link findRailLabels}). */
  railNodes: number;
}

export interface Rect {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

interface ParsedBox extends Rect {
  parentIdx: number;
  labelLines: string[];
  id: string;
  /**
   * Geometry reported to callers, when it differs from the `Rect`. Set for
   * RAIL nodes (bare text with no drawn border — see {@link findRailLabels}),
   * whose `Rect` is the TEXT extent because that is what edges attach to,
   * while `emit` is the box that text stands for.
   */
  emit?: Rect;
}

const MAX_TITLE_RUN = 60;
/**
 * Widest run of label cells a `──label──` bridge can span. This is a PARSER
 * capability, so the renderer imports it rather than keeping its own copy:
 * art embedding a label wider than this re-parses as two unglued runs, and
 * both halves are dropped as `dangling-edge` — the edge disappears. See
 * `edgeLabelFitsBridge` in `render.ts`. A wider `│ label` side label is still
 * read, but counts as loose text for the detector.
 */
export const MAX_BRIDGE_GAP = 40;
const MAX_LOOSE_WARNINGS = 10;
/**
 * Consecutive non-border cells tolerated while walking a box's side wall.
 * Hand-drawn art frequently has ragged side borders — a label line that
 * overflowed its box (e.g. a rename widened the text) leaves a space where
 * the `│` should be. The four corners plus the solid top/bottom borders are
 * the real box anchors, so a short run of gaps in a side wall shouldn't stop
 * the wall from reaching its corner. Kept small so two unrelated horizontal
 * rules can't span into a phantom box.
 */
const MAX_WALL_GAP = 3;
/** Larger side-wall gap budget for the opt-in repair pass (badly-drawn art). */
const REPAIR_WALL_GAP = 10;

/** Words in any script, not only Latin. */
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** True crossings: vertical and horizontal runs pass through independently. */
const CROSS_CHARS = new Set(['┼', '╋', '╬', '╫', '╪']);

export function parseAsciiDiagram(text: string): AsciiDiagram {
  return parseAsciiDiagramWithStats(text).diagram;
}

export function parseAsciiDiagramWithStats(text: string): {
  diagram: AsciiDiagram;
  stats: AsciiParseStats;
} {
  const warnings: string[] = [];
  const grid = buildGrid(text, warnings);
  const H = grid.length;
  const W = H > 0 ? grid[0].length : 0;

  let totalNonSpaceCells = 0;
  let hasWideChars = false;
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const ch = grid[r][c];
      if (ch !== ' ') totalNonSpaceCells++;
      if (!hasWideChars && isWideChar(ch)) hasWideChars = true;
    }
  }
  if (hasWideChars) warnings.push('wide-chars');

  const style = detectStyle(grid);

  // ---- Boxes -------------------------------------------------------------
  const rects = traceBoxes(grid);
  const boxes = buildBoxes(grid, rects, warnings);
  const boxNodes = boxes.length;

  // ---- Rail labels: bare text nodes wired by `│`/`+---+` rails ------------
  // Appended to `boxes` as zero-border pseudo-boxes so masking, perimeter
  // ownership and edge snapping treat them exactly like drawn nodes.
  const railBoxes = findRailLabels(grid, boxes);
  for (const rail of railBoxes) boxes.push(rail);
  const railNodes = railBoxes.length;
  if (railNodes > 0) warnings.push(`rail-labels(${railNodes})`);

  // ---- Mask: box perimeters, leaf interiors, container label text --------
  const mask = new Uint8Array(W * H);
  const perimeterOwners = new Map<number, number[]>(); // cell index → box indices
  for (let b = 0; b < boxes.length; b++) {
    const box = boxes[b];
    for (let c = box.c0; c <= box.c1; c++) {
      for (const r of [box.r0, box.r1]) {
        mask[r * W + c] = 1;
        const owners = perimeterOwners.get(r * W + c) ?? [];
        owners.push(b);
        perimeterOwners.set(r * W + c, owners);
      }
    }
    for (let r = box.r0 + 1; r <= box.r1 - 1; r++) {
      for (const c of [box.c0, box.c1]) {
        mask[r * W + c] = 1;
        const owners = perimeterOwners.get(r * W + c) ?? [];
        owners.push(b);
        perimeterOwners.set(r * W + c, owners);
      }
    }
  }
  const isContainer = boxes.map((_, i) => boxes.some((b) => b.parentIdx === i));
  for (let b = 0; b < boxes.length; b++) {
    const box = boxes[b];
    if (!isContainer[b]) {
      // Leaf: whole interior is label space.
      for (let r = box.r0 + 1; r <= box.r1 - 1; r++) {
        for (let c = box.c0 + 1; c <= box.c1 - 1; c++) mask[r * W + c] = 1;
      }
    } else {
      // Container: only the label text cells above the topmost child.
      const minChildR0 = Math.min(
        ...boxes.filter((child) => child.parentIdx === b).map((child) => child.r0),
      );
      for (let r = box.r0 + 1; r < minChildR0; r++) {
        for (let c = box.c0 + 1; c <= box.c1 - 1; c++) {
          if (grid[r][c] !== ' ' && !isRoutingCell(grid, r, c)) mask[r * W + c] = 1;
        }
      }
    }
  }

  // ---- Edges ---------------------------------------------------------------
  const { edges, edgeCells, weakLabelCells, drawnCells, unusedLabels } = extractEdges(
    grid,
    mask,
    perimeterOwners,
    boxes,
    warnings,
  );

  // ---- Loose text ---------------------------------------------------------
  let looseNonSpaceCells = weakLabelCells;
  const looseRuns: string[] = [];
  for (let r = 0; r < H; r++) {
    let run = '';
    const flush = () => {
      if (run.trim().length > 0) looseRuns.push(`@${r}: ${truncate(run.trim(), 30)}`);
      run = '';
    };
    const isLooseCell = (c: number): boolean => {
      if (c < 0 || c >= W) return false;
      const idx = r * W + c;
      return grid[r][c] !== ' ' && !mask[idx] && !edgeCells.has(idx);
    };
    for (let c = 0; c < W; c++) {
      if (isLooseCell(c)) {
        run += grid[r][c];
        looseNonSpaceCells++;
      } else if (run !== '' && grid[r][c] === ' ' && isLooseCell(c + 1)) {
        run += ' '; // single interior space keeps phrases together
      } else {
        flush();
      }
    }
    flush();
  }
  for (const runText of looseRuns.slice(0, MAX_LOOSE_WARNINGS)) {
    warnings.push(`loose-text ${runText}`);
  }
  if (looseRuns.length > MAX_LOOSE_WARNINGS) {
    warnings.push(`loose-text (+${looseRuns.length - MAX_LOOSE_WARNINGS} more)`);
  }

  const notes = [
    ...readNotes(grid, (r, c) => mask[r * W + c] === 1 || drawnCells.has(r * W + c)),
    ...unusedLabels,
  ];

  // ---- Assemble -----------------------------------------------------------
  const nodes: AsciiDiagramNode[] = boxes
    .map((box) => {
      const rect = box.emit ?? box;
      return {
        id: box.id,
        label: box.labelLines.join('\n'),
        col: rect.c0,
        row: rect.r0,
        wCols: rect.c1 - rect.c0 + 1,
        hRows: rect.r1 - rect.r0 + 1,
        ...(box.parentIdx >= 0 ? { containerId: boxes[box.parentIdx].id } : {}),
      };
    })
    .sort((a, b) => a.row - b.row || a.col - b.col);

  return {
    diagram: { nodes, edges, style, ...(notes.length > 0 ? { notes } : {}), warnings },
    stats: { totalNonSpaceCells, looseNonSpaceCells, boxNodes, railNodes },
  };
}

/**
 * The words no box or edge uses, one entry per run, without the stray lines
 * and arrowheads around them.
 */
function readNotes(grid: string[][], used: (r: number, c: number) => boolean): string[] {
  return grid.flatMap((row, r) =>
    row
      .map((ch, c) => (used(r, c) ? '\n' : ch))
      .join('')
      .split(/\n+|\s{2,}/)
      .map(trimDrawing)
      .filter(hasWords),
  );
}

/** Drop the pieces of line and the arrowheads at either end of a text run. */
export function trimDrawing(text: string): string {
  const isDrawing = (token: string): boolean => !hasWords(token) && token !== '-';
  const tokens = text.split(/\s+/).filter((token) => token.length > 0);
  while (tokens.length > 0 && isDrawing(tokens[0])) tokens.shift();
  while (tokens.length > 0 && isDrawing(tokens[tokens.length - 1])) tokens.pop();
  // Unicode drawing can also touch the words (`──auth──►`); a `-` there is text.
  const chars = Array.from(tokens.join(' '));
  let start = 0;
  let end = chars.length;
  while (start < end && isUnicodeStructural(chars[start])) start++;
  while (end > start && isUnicodeStructural(chars[end - 1])) end--;
  return chars.slice(start, end).join('').trim();
}

/** More than line chars, arrowheads and spaces. */
export function hasWords(text: string): boolean {
  if (/^[vV]$/.test(text)) return false;
  return Array.from(text).some(
    (ch) => !/[\s<>^]/.test(ch) && !isLineChar(ch) && arrowDirection(ch) === null,
  );
}

// ---------------------------------------------------------------------------
// Grid
// ---------------------------------------------------------------------------

function buildGrid(text: string, warnings: string[]): string[][] {
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n');
  let hadTab = false;
  const rows: string[][] = rawLines.map((line) => {
    const cells: string[] = [];
    for (const ch of line) {
      if (ch === '\t') {
        hadTab = true;
        do {
          cells.push(' ');
        } while (cells.length % 4 !== 0);
      } else {
        cells.push(ch);
      }
    }
    return cells;
  });
  if (hadTab) warnings.push('tabs-expanded');
  let width = 0;
  for (const row of rows) width = Math.max(width, row.length);
  for (const row of rows) {
    while (row.length < width) row.push(' ');
  }
  return rows;
}

function isWideChar(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (
    (c >= 0x1100 && c <= 0x115f) ||
    (c >= 0x2e80 && c <= 0x303e) ||
    (c >= 0x3041 && c <= 0x33ff) ||
    (c >= 0x3400 && c <= 0x4dbf) ||
    (c >= 0x4e00 && c <= 0x9fff) ||
    (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xfe30 && c <= 0xfe4f) ||
    (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0x1f300 && c <= 0x1faff)
  );
}

function detectStyle(grid: string[][]): 'unicode' | 'ascii' {
  let unicode = 0;
  let ascii = 0;
  for (const row of grid) {
    for (const ch of row) {
      if (isUnicodeStructural(ch)) unicode++;
      else if (isAsciiStructural(ch)) ascii++;
    }
  }
  return ascii > unicode ? 'ascii' : 'unicode';
}

// ---------------------------------------------------------------------------
// Box tracing
// ---------------------------------------------------------------------------

export interface TracedRect extends Rect {
  /** Title embedded in the top border (`┌── Title ──┐`), if any. */
  borderTitle?: string;
}

/**
 * Trace every box rectangle in the grid. `repair` mode is the aggressive
 * variant used only by the opt-in `repairAsciiDiagram` pass: it lets a side
 * wall cross edge-routing chars (a hand-drawn box whose label overflowed can
 * push arrows/lines through where its `│` should be), so more boxes of
 * genuinely-broken art are recovered. Conservative auto-detection never uses
 * it (a phantom box there would hide real code).
 */
export function traceBoxes(grid: string[][], repair = false): TracedRect[] {
  const H = grid.length;
  const W = H > 0 ? grid[0].length : 0;
  const found: TracedRect[] = [];
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      if (!isTlCandidate(grid, r, c)) continue;
      const rect = traceBoxFrom(grid, r, c, repair);
      if (rect) found.push(rect);
    }
  }
  return found;
}

/** Build the code-point grid for a fence's text (CRLF/tab-normalized, padded). */
export function toGrid(text: string): string[][] {
  return buildGrid(text, []);
}

function isTlCandidate(grid: string[][], r: number, c: number): boolean {
  const ch = grid[r][c];
  if (isTlCorner(ch)) return true;
  // `+` (ASCII) and junction chars (Unicode `├ ┬ ┼` on shared borders /
  // sectioned cards) can open a box when a border continues right + down.
  if (!isPlus(ch) && !isJunction(ch)) return false;
  const right = grid[r][c + 1] ?? ' ';
  const below = grid[r + 1]?.[c] ?? ' ';
  const rightOk = isFlatBorderChar(right) || isTrCorner(right);
  const belowOk = isSideBorderChar(below) || isBlCorner(below);
  return rightOk && belowOk;
}

/**
 * Attempt to confirm a full rectangle starting at a top-left corner.
 * Smallest-rectangle-first: the first (nearest) TR/bottom-row combination
 * that closes wins, so `+` lattices decompose into cells and stacked
 * shared-border boxes parse as siblings.
 */
function traceBoxFrom(grid: string[][], r0: number, c0: number, repair = false): TracedRect | null {
  const H = grid.length;
  const W = grid[0]?.length ?? 0;

  // -- Top border walk: collect every closing-corner CANDIDATE.
  //
  // The walk deliberately reads no meaning into the cells between the
  // corners: `-` is a flat border char, so a hyphen in a title (`co-op`)
  // would end it early. `scanBorderTitle` reads each candidate's title below.
  const trCandidates: number[] = [];
  for (let c = c0 + 1; c < W; c++) {
    const ch = grid[r0][c];
    if (isTrCorner(ch)) {
      trCandidates.push(c);
      // A corner with a side wall under it closes the border. One without is
      // ragged art or a corner glyph inside a title, so keep scanning; the
      // candidates are ascending and the first that closes wins.
      if (isSideBorderChar(grid[r0 + 1]?.[c] ?? ' ')) break;
      continue;
    }
    // `+` (ASCII) and junctions are ambiguous: candidate AND continuation.
    if (isPlus(ch) || isJunction(ch)) trCandidates.push(c);
  }
  if (trCandidates.length === 0) return null;

  // -- Left wall (same for every TR candidate).
  const leftCandidates = walkSideWall(grid, c0, r0, H, isBlCorner, repair);
  if (leftCandidates.length === 0) return null;
  const leftSet = new Set(leftCandidates);

  for (const c1 of trCandidates) {
    if (c1 < c0 + 2) continue; // minimum width 3

    // -- Title enclosed by this candidate (`┌── Title ──┐`), if any.
    const titleScan = scanBorderTitle(grid[r0], grid[r0 + 1], c0, c1);
    if (!titleScan.ok) continue; // unbounded text across the border → not a box

    // -- Right wall for this candidate.
    const rightCandidates = walkSideWall(grid, c1, r0, H, isBrCorner, repair);

    for (const r1 of rightCandidates) {
      if (r1 < r0 + 2) continue; // minimum height 3
      if (!leftSet.has(r1)) continue;
      // -- Bottom border must be solid.
      let ok = true;
      for (let bc = c0 + 1; bc <= c1 - 1; bc++) {
        if (!isFlatBorderChar(grid[r1][bc])) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      // -- Anti-phantom guard for the gap tolerance: a real box has an actual
      // side-border char on EACH wall's interior. A rectangle bridged purely
      // through gap cells (e.g. the `┌──┴──┐`/`└──┬──┘` routing corners of a
      // fan-out/fan-in, whose sides are empty) has none, and must not become a
      // box. Clean boxes always pass — their interior rows carry `│`/`├`/`┤`.
      // Repair mode widens the check to a ±1 column window so a uniformly
      // SHIFTED side border (corners at c1 but the `│` a column over — common
      // in hand-drawn art) still counts as evidence; a phantom's empty sides
      // stay empty in the window too, so it's still rejected.
      const win = repair ? 1 : 0;
      let leftBorders = 0;
      let rightBorders = 0;
      for (let ir = r0 + 1; ir <= r1 - 1; ir++) {
        if (hasSideBorderNear(grid[ir], c0, win)) leftBorders++;
        if (hasSideBorderNear(grid[ir], c1, win)) rightBorders++;
      }
      if (leftBorders === 0 || rightBorders === 0) continue;
      return { r0, c0, r1, c1, ...(titleScan.title ? { borderTitle: titleScan.title } : {}) };
    }
  }
  return null;
}

/**
 * Recover the title embedded in a box's top border (`┌── co-op ──┐`).
 *
 * The border is `filler … title … filler`, where filler is the drawing
 * vocabulary of a top border: flat border chars AND arrowheads (an arrow in
 * a border is an edge's attachment stem — `┌──▼──┐` is a plain box, not a
 * box titled `▼`). Stripping filler from BOTH ENDS and keeping whatever
 * remains — rather than scanning left-to-right for one uninterrupted run of
 * non-border chars — is what lets structural characters live INSIDE a title:
 * `co-op`, `v1-beta`, `A + B`, `a│b` and `▼ down` all come back verbatim,
 * because the renderer always pads a title with a space, so the strip stops
 * at that space and never eats into the text.
 *
 * `ok: false` rejects the candidate outright: an over-long span of
 * non-border cells is prose crossing the row, not a title, and must not be
 * allowed to close a phantom box. A long title is still a title when border
 * runs out of both corners into it and no other box's corner stands inside
 * the span.
 */
function scanBorderTitle(
  row: string[],
  rowBelow: string[] | undefined,
  c0: number,
  c1: number,
): { ok: true; title?: string } | { ok: false } {
  const isFiller = (ch: string): boolean => isFlatBorderChar(ch) || arrowDirection(ch) !== null;
  let lo = c0 + 1;
  let hi = c1 - 1;
  while (lo <= hi && isFiller(row[lo])) lo++;
  while (hi >= lo && isFiller(row[hi])) hi--;
  if (lo > hi) return { ok: true }; // all border: an untitled box
  if (hi - lo + 1 > MAX_TITLE_RUN) {
    if (lo === c0 + 1 || hi === c1 - 1) return { ok: false };
    for (let c = lo; c <= hi; c++) {
      const corner = isAnyCorner(row[c]) || isPlus(row[c]);
      if (corner && isSideBorderChar(rowBelow?.[c] ?? ' ')) return { ok: false };
    }
  }
  const title = row
    .slice(lo, hi + 1)
    .join('')
    .trim();
  return title.length > 0 ? { ok: true, title } : { ok: true };
}

/** True when a side-border char sits within `win` columns of `col` on `row`. */
function hasSideBorderNear(row: string[], col: number, win: number): boolean {
  for (let c = col - win; c <= col + win; c++) {
    const ch = row[c];
    if (ch !== undefined && isSideBorderChar(ch)) return true;
  }
  return false;
}

/**
 * Walk one side wall of a box down from just below its top corner, collecting
 * corner-candidate rows (and junction rows, which double as shared-border
 * candidates). Tolerates up to {@link MAX_WALL_GAP} consecutive non-border
 * cells so a ragged / overflowed side border (hand-drawn art, or a rename
 * that widened a label past its box) still reaches the bottom corner. The
 * caller still requires the intersecting BL/BR corners and a solid bottom
 * border, so the gap tolerance can't invent a box out of empty columns.
 */
function walkSideWall(
  grid: string[][],
  col: number,
  r0: number,
  H: number,
  isCorner: (ch: string) => boolean,
  repair = false,
): number[] {
  const candidates: number[] = [];
  const maxGap = repair ? REPAIR_WALL_GAP : MAX_WALL_GAP;
  let gap = 0;
  for (let r = r0 + 1; r < H; r++) {
    const ch = grid[r][col];
    if (isCorner(ch)) {
      candidates.push(r);
      break;
    }
    if (isPlus(ch) || isJunction(ch)) {
      candidates.push(r);
      gap = 0;
      continue;
    }
    if (isSideBorderChar(ch)) {
      gap = 0;
      continue;
    }
    // Only spaces / overflow label text are tolerable ragged-wall gaps. A
    // line or arrowhead sitting in the wall path is edge routing crossing
    // here (e.g. a fan-in `▼` between a source box and the collector), not a
    // box wall — stop, so routing can't bridge into a phantom box. In the
    // opt-in repair pass we tolerate even that (badly-drawn boxes push routing
    // through their walls); the side-border-evidence guard still applies.
    if (!repair && (isLineChar(ch) || arrowDirection(ch) !== null)) break;
    if (++gap > maxGap) break;
  }
  return candidates;
}

// ---------------------------------------------------------------------------
// Containment, labels, ids
// ---------------------------------------------------------------------------

function strictlyContains(parent: Rect, child: Rect): boolean {
  return (
    parent.r0 < child.r0 && parent.c0 < child.c0 && parent.r1 > child.r1 && parent.c1 > child.c1
  );
}

/**
 * True when the boxes' INTERIORS overlap. Sharing a border line (stacked
 * `+--+ / +--+` cards, lattices) is legal and must not warn.
 */
function interiorsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.r0 + 1 <= b.r1 - 1 && b.r0 + 1 <= a.r1 - 1 && a.c0 + 1 <= b.c1 - 1 && b.c0 + 1 <= a.c1 - 1
  );
}

function area(rect: Rect): number {
  return (rect.r1 - rect.r0 + 1) * (rect.c1 - rect.c0 + 1);
}

function buildBoxes(grid: string[][], rects: TracedRect[], warnings: string[]): ParsedBox[] {
  // Reading order: row, then col.
  const sorted = [...rects].sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0);

  // Parents: smallest strictly-containing box; ties → first in reading order.
  const parentIdx = sorted.map((child, i) => {
    let best = -1;
    let bestArea = Infinity;
    for (let j = 0; j < sorted.length; j++) {
      if (j === i) continue;
      if (!strictlyContains(sorted[j], child)) continue;
      const a = area(sorted[j]);
      if (a < bestArea) {
        bestArea = a;
        best = j;
      }
    }
    return best;
  });

  // Overlap (interiors intersect, neither contains) → keep both + warning.
  let warnedOverlap = false;
  for (let i = 0; i < sorted.length && !warnedOverlap; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (
        interiorsOverlap(sorted[i], sorted[j]) &&
        !strictlyContains(sorted[i], sorted[j]) &&
        !strictlyContains(sorted[j], sorted[i])
      ) {
        warnings.push('overlapping-boxes');
        warnedOverlap = true;
        break;
      }
    }
  }

  const hasChildren = sorted.map((_, i) => parentIdx.includes(i));

  const usedIds = new Set<string>();
  const boxes: ParsedBox[] = sorted.map((rect, i) => {
    const labelLines: string[] = [];
    if (rect.borderTitle) labelLines.push(rect.borderTitle);
    if (!hasChildren[i]) {
      for (let r = rect.r0 + 1; r <= rect.r1 - 1; r++) {
        const rowText = grid[r].slice(rect.c0 + 1, rect.c1).join('');
        if (isDividerRow(rowText)) continue;
        const trimmed = rowText.trim();
        if (trimmed.length > 0) labelLines.push(trimmed);
      }
    } else {
      const minChildR0 = Math.min(
        ...sorted.filter((_, j) => parentIdx[j] === i).map((child) => child.r0),
      );
      for (let r = rect.r0 + 1; r < minChildR0; r++) {
        const rowText = grid[r]
          .slice(rect.c0 + 1, rect.c1)
          .map((ch, i) => (isRoutingCell(grid, r, rect.c0 + 1 + i) ? ' ' : ch))
          .join('')
          .trim();
        if (rowText.length > 0) labelLines.push(rowText);
      }
    }
    const id = uniqueId(slugify(labelLines[0] ?? ''), usedIds);
    return { ...rect, parentIdx: parentIdx[i], labelLines, id };
  });
  return boxes;
}

/**
 * Is the drawing char at `(r, c)`, above a container's children, an edge
 * passing through its label rows? One that continues nothing (`read-only`,
 * `stdin | out`) is label text.
 */
function isRoutingCell(grid: string[][], r: number, c: number): boolean {
  const drawing = (rr: number, cc: number): boolean => {
    const ch = grid[rr]?.[cc];
    return ch !== undefined && (isLineChar(ch) || arrowDirection(ch) !== null);
  };
  if (!drawing(r, c)) return false;
  if (drawing(r + 1, c) && !isHoriz(grid[r][c])) return true;
  if (drawing(r - 1, c) && !isHoriz(grid[r][c]) && !isHoriz(grid[r - 1][c])) return true;
  let lo = c;
  let hi = c;
  while (drawing(r, lo - 1)) lo--;
  while (drawing(r, hi + 1)) hi++;
  return hi - lo >= 2;
}

/**
 * A leaf interior row that is purely a horizontal divider (`├────┤` style).
 *
 * A divider is drawn wall-to-wall, so its interior slice has no padding. A
 * LABEL is always padded — the renderer sizes every box to `label + 4`, so a
 * label line keeps at least one blank cell on each side. That padding is the
 * only thing separating `│ ---- │` (a node labelled `----`) from `├──────┤`
 * (a divider), so it is what this test reads. Without it, a label made
 * entirely of dashes would be silently swallowed as a rule.
 */
export function isDividerRow(rowText: string): boolean {
  if (rowText.length === 0 || rowText !== rowText.trim()) return false;
  let sawLine = false;
  for (const ch of rowText) {
    if (ch === ' ') continue;
    if (isHoriz(ch) || isJunction(ch) || isPlus(ch)) {
      sawLine = true;
      continue;
    }
    return false;
  }
  return sawLine;
}

function slugify(s: string): string {
  const slug = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'node';
}

// ---------------------------------------------------------------------------
// Rail labels (bare-text nodes)
// ---------------------------------------------------------------------------

/** Cells looked past (spaces only) when testing a run for bus-label context. */
const BUS_LABEL_LOOKASIDE = 3;
/** Padding added around a rail label's text so it reads as a box downstream. */
const RAIL_LABEL_PAD = 1;
/** Distance from a traced box within which stray text is read as its spillage. */
const BOX_SPILL_GAP = 2;
/**
 * Text scale → box scale, for art made ENTIRELY of rail labels.
 *
 * A rail label is one row of text with a one-row rail under it; the box that
 * replaces it is three rows tall and four columns wider, and a route between
 * two boxes needs a lane of its own. Reporting rail nodes at their literal
 * text coordinates therefore hands every consumer a pile of overlapping
 * rectangles: the canvas shows boxes on top of each other, and the renderer's
 * collision pass shoves them into a diagonal cascade that routes edges
 * through labels. Spreading the coordinates preserves the arrangement the
 * author drew — which is all that carries meaning — while giving boxes and
 * routes the room the ASCII form never needed.
 *
 * Applied only when NO box was traced: in mixed art the drawn boxes own the
 * coordinate space, and scaling the rail labels alone would tear the two
 * apart.
 */
const RAIL_ROW_SCALE = 3;
const RAIL_COL_SCALE = 2;

/**
 * The rectangle a rail label is reported as. In mixed art this is just the
 * border the label would have had; clamping moves it into the grid rather
 * than shrinking it, so a node does not lose a row for sitting on row 0.
 */
function railRect(text: Rect, lines: number, boxScale: boolean): Rect {
  if (boxScale) {
    const r0 = text.r0 * RAIL_ROW_SCALE;
    const c0 = text.c0 * RAIL_COL_SCALE;
    // Match `layoutSubtree`'s own minimum sizing exactly, so a re-render
    // neither grows nor shrinks the box and the art stays byte-stable.
    return {
      r0,
      c0,
      r1: r0 + Math.max(3, lines + 2) - 1,
      c1: c0 + Math.max(3, text.c1 - text.c0 + 1 + 4) - 1,
    };
  }
  const top = Math.max(0, text.r0 - RAIL_LABEL_PAD);
  const left = Math.max(0, text.c0 - RAIL_LABEL_PAD);
  return {
    r0: top,
    c0: left,
    r1: top + (text.r1 - text.r0) + 2 * RAIL_LABEL_PAD,
    c1: left + (text.c1 - text.c0) + 2 * RAIL_LABEL_PAD,
  };
}

interface TextRun {
  row: number;
  c0: number;
  c1: number;
  text: string;
}

/**
 * Recover the nodes of a RAIL diagram — art whose nodes are bare text joined
 * by `|` rails and `+-----+` buses instead of drawn boxes:
 *
 * ```text
 * Earth/public data              invented-world content
 *         |                                |
 *         +-------- compiler adapters ------+
 *                        |
 *               terrain-package@1
 * ```
 *
 * The box tracer finds nothing here, so without this pass every cell is
 * loose text and the detector correctly-but-uselessly declines. Each
 * accepted run becomes a zero-border pseudo-box whose `Rect` IS the text,
 * so masking, perimeter ownership and edge snapping treat it exactly like a
 * drawn node — the bus/junction edge machinery then reads the rails as
 * edges (and `-- label --` buses as edge labels) with no changes at all.
 *
 * There is deliberately no boxless RENDER mode: a rail diagram normalizes
 * into drawn boxes on the first canvas edit, the same way any other
 * non-canonical art does. Untouched fences are never rewritten.
 */
function findRailLabels(grid: string[][], boxes: readonly ParsedBox[]): ParsedBox[] {
  const H = grid.length;
  const W = H > 0 ? grid[0].length : 0;
  if (H === 0 || W === 0) return [];

  const inBox = new Uint8Array(W * H);
  for (const box of boxes) {
    for (let r = Math.max(0, box.r0); r <= Math.min(H - 1, box.r1); r++) {
      for (let c = Math.max(0, box.c0); c <= Math.min(W - 1, box.c1); c++) inBox[r * W + c] = 1;
    }
  }

  const boxCell = maskedCell(inBox, W, H);
  const at = (r: number, c: number): string =>
    r >= 0 && r < H && c >= 0 && c < W ? grid[r][c] : ' ';
  const joins = (ch: string): boolean =>
    isLineChar(ch) || isJunction(ch) || isPlus(ch) || isAnyCorner(ch);
  const vertJoins = (ch: string): boolean => {
    const arrow = arrowDirection(ch);
    return joins(ch) || arrow === 'up' || arrow === 'down';
  };
  const horizJoins = (ch: string): boolean => {
    const arrow = arrowDirection(ch);
    return joins(ch) || arrow === 'left' || arrow === 'right';
  };

  // A row whose every non-space cell is a line/arrow char is pure routing.
  // Those cells are structural whatever they touch — the lone `|` bridging a
  // bus to the label below has no line neighbour in any direction, and
  // reading it as text would swallow the rail into a node.
  const routingRow: boolean[] = [];
  for (let r = 0; r < H; r++) {
    let any = false;
    let all = true;
    for (let c = 0; c < W && all; c++) {
      const ch = grid[r][c];
      if (ch === ' ') continue;
      any = true;
      if (!isLineChar(ch) && arrowDirection(ch) === null) all = false;
    }
    routingRow.push(any && all);
  }

  /**
   * Is this cell diagram structure rather than label text? Outside a routing
   * row a line char counts only when it CONTINUES one, so the isolated
   * punctuation that real labels contain — `manifest + layers`,
   * `stdin | stdout` — stays part of its run instead of shredding it.
   */
  const structural = (r: number, c: number): boolean => {
    const ch = at(r, c);
    if (ch === ' ') return false;
    if (arrowDirection(ch) !== null) return true;
    const ascii = asciiArrowDirection(ch);
    if (ascii !== null && asciiArrowGate(grid, r, c, ascii, boxCell)) return true;
    if (!isLineChar(ch)) return false;
    if (routingRow[r]) return true;
    const vert = vertJoins(at(r - 1, c)) || vertJoins(at(r + 1, c));
    if (isVert(ch)) return vert;
    const horiz = horizJoins(at(r, c - 1)) || horizJoins(at(r, c + 1));
    if (isHoriz(ch)) return horiz;
    return vert || horiz;
  };

  const isTextCell = (r: number, c: number): boolean =>
    c >= 0 && c < W && grid[r][c] !== ' ' && !inBox[r * W + c] && !structural(r, c);

  // ---- Maximal text runs (single interior spaces keep phrases together) ---
  const runs: TextRun[] = [];
  for (let r = 0; r < H; r++) {
    let start = -1;
    let end = -1;
    const flush = (): void => {
      if (start >= 0) {
        const text = grid[r]
          .slice(start, end + 1)
          .join('')
          .trim();
        if (text.length > 0) runs.push({ row: r, c0: start, c1: end, text });
      }
      start = -1;
    };
    for (let c = 0; c < W; c++) {
      if (isTextCell(r, c)) {
        if (start < 0) start = c;
        end = c;
      } else if (start >= 0 && grid[r][c] === ' ' && isTextCell(r, c + 1)) {
        continue;
      } else {
        flush();
      }
    }
    flush();
  }

  /**
   * A run pressed up against structure on its own row is an EDGE label, not
   * a node — both the bus form (`+---- compiler adapters ----+`) and the
   * side form (`| generic tile residency`) that the edge extractor already
   * reads for itself. Promoting one would invent a node AND destroy the
   * label. A rail-diagram node, by contrast, floats in open space with its
   * rails arriving from above or below.
   */
  const abutsRail = (run: TextRun): boolean =>
    [-1, 1].some((dir) => {
      for (let step = 1; step <= BUS_LABEL_LOOKASIDE; step++) {
        const c = dir < 0 ? run.c0 - step : run.c1 + step;
        if (at(run.row, c) === ' ') continue;
        return structural(run.row, c);
      }
      return false;
    });

  /**
   * Text on a box's own rows, right up against its walls, is that box's
   * label SPILLING past a border it outgrew — the hand-drawn case the wall
   * walker already tolerates. It belongs to the box, so reading the
   * overflow as a free-floating node would both invent a node and split the
   * label. A label genuinely standing beside a box is further away.
   */
  const spillsFromBox = (run: TextRun): boolean =>
    boxes.some(
      (box) =>
        run.row >= box.r0 &&
        run.row <= box.r1 &&
        run.c0 <= box.c1 + BOX_SPILL_GAP &&
        run.c1 >= box.c0 - BOX_SPILL_GAP,
    );

  const candidates = runs.filter(
    (run) => LETTER_OR_DIGIT.test(run.text) && !abutsRail(run) && !spillsFromBox(run),
  );

  // ---- Merge vertically stacked runs into one multi-line label -----------
  const groups: TextRun[][] = [];
  let previousRow: TextRun[][] = [];
  for (let r = 0; r < H; r++) {
    const rowRuns = candidates.filter((run) => run.row === r);
    const currentRow: TextRun[][] = [];
    for (const run of rowRuns) {
      const host = previousRow.find((group) => {
        const last = group[group.length - 1];
        return last.row === r - 1 && last.c0 <= run.c1 && run.c0 <= last.c1;
      });
      if (host) {
        host.push(run);
        currentRow.push(host);
      } else {
        const group = [run];
        groups.push(group);
        currentRow.push(group);
      }
    }
    previousRow = currentRow;
  }

  /**
   * A run only becomes a node when a RAIL reaches it from above or below —
   * a free-standing vertical connector, never a box border. Prose that
   * happens to sit above `┌───┐` is text next to a diagram, not a node in
   * one, and the two are told apart by exactly this: rails are outside every
   * traced box, and they run vertically.
   */
  const railHead = (r: number, c: number): boolean => {
    if (r < 0 || r >= H || inBox[r * W + c] === 1 || !structural(r, c)) return false;
    const ch = grid[r][c];
    const arrow = arrowDirection(ch) ?? asciiArrowDirection(ch);
    return isVert(ch) || isJunction(ch) || isPlus(ch) || arrow === 'up' || arrow === 'down';
  };
  const railAdjacent = (group: TextRun[]): boolean =>
    group.some((run) =>
      [run.row - 1, run.row + 1].some((r) => {
        for (let c = Math.max(0, run.c0 - 1); c <= Math.min(W - 1, run.c1 + 1); c++) {
          if (railHead(r, c)) return true;
        }
        return false;
      }),
    );

  const usedIds = new Set(boxes.map((box) => box.id));

  const out: ParsedBox[] = [];
  for (const group of groups) {
    if (!railAdjacent(group)) continue;
    const labelLines = group.map((run) => run.text);
    const r0 = group[0].row;
    const r1 = group[group.length - 1].row;
    const c0 = Math.min(...group.map((run) => run.c0));
    const c1 = Math.max(...group.map((run) => run.c1));
    out.push({
      r0,
      c0,
      r1,
      c1,
      parentIdx: -1,
      labelLines,
      id: uniqueId(slugify(labelLines[0]), usedIds),
      emit: railRect({ r0, c0, r1, c1 }, labelLines.length, boxes.length === 0),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Edge extraction
// ---------------------------------------------------------------------------

interface EdgeCellInfo {
  arrow: ArrowDirection | null;
  bridgeLabel?: string;
}

/** Text standing one space off a vertical cell. */
interface SideLabel {
  text: string;
  /** Every cell the text covers, inner spaces included. */
  cells: number[];
  /**
   * A sentence, or a mark with no word in it. Still the edge's label, but no
   * evidence of a diagram: the detector goes on counting it as loose text.
   */
  weak: boolean;
}

function extractEdges(
  grid: string[][],
  mask: Uint8Array,
  perimeterOwners: Map<number, number[]>,
  boxes: ParsedBox[],
  warnings: string[],
): {
  edges: AsciiDiagramEdge[];
  edgeCells: Set<number>;
  weakLabelCells: number;
  /** The cells of the edges and labels in `edges`: not those of a line that joins nothing. */
  drawnCells: Set<number>;
  /** Labels embedded in an edge that already has one. */
  unusedLabels: string[];
} {
  const H = grid.length;
  const W = H > 0 ? grid[0].length : 0;

  // -- Eligible cells: line/arrow chars outside the mask.
  const boxCell = maskedCell(mask, W, H);
  const cells = new Map<number, EdgeCellInfo>();
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const idx = r * W + c;
      if (mask[idx]) continue;
      const ch = grid[r][c];
      const uni = arrowDirection(ch);
      if (uni) {
        cells.set(idx, { arrow: uni });
        continue;
      }
      const asc = asciiArrowDirection(ch);
      if (asc && asciiArrowGate(grid, r, c, asc, boxCell)) {
        cells.set(idx, { arrow: asc });
        continue;
      }
      if (isLineChar(ch)) cells.set(idx, { arrow: null });
    }
  }

  // -- Bridges: `──label──` glue (label + interior spaces become cells).
  for (let r = 0; r < H; r++) {
    let c = 0;
    while (c < W) {
      const idx = r * W + c;
      if (!cells.has(idx) || !isHoriz(grid[r][c])) {
        c++;
        continue;
      }
      // End of this horizontal run.
      let runEnd = c;
      while (runEnd + 1 < W && cells.has(r * W + runEnd + 1) && isHoriz(grid[r][runEnd + 1])) {
        runEnd++;
      }
      // A hyphen inside a word (`read-only`) is not the near end of a line.
      if (
        runEnd === c &&
        LETTER_OR_DIGIT.test(grid[r][c - 1] ?? '') &&
        LETTER_OR_DIGIT.test(grid[r][c + 1] ?? '')
      ) {
        c++;
        continue;
      }
      // Candidate gap after the run.
      let g = runEnd + 1;
      let sawText = false;
      let failed = false;
      while (g < W && g - runEnd - 1 <= MAX_BRIDGE_GAP) {
        const gch = grid[r][g];
        const gidx = r * W + g;
        if (mask[gidx]) {
          failed = true;
          break;
        }
        if (isHoriz(gch)) {
          // The bridge's far end — unless this dash is label text. A dash
          // that is part of a word (`read-only`) starts a run that peters
          // out into more text; the run that CLOSES the bridge always ends
          // in structure (the continuing line, its arrowhead, or a border).
          if (horizRunReachesStructure(grid, mask, r, g, W, boxCell)) break;
          while (g < W && isHoriz(grid[r][g])) g++;
          sawText = true;
          continue;
        }
        if (isStructuralInGap(grid, r, g, boxCell)) {
          failed = true;
          break;
        }
        if (gch !== ' ') sawText = true;
        g++;
      }
      if (
        !failed &&
        g < W &&
        g > runEnd + 1 &&
        sawText &&
        isHoriz(grid[r][g]) &&
        !mask[r * W + g]
      ) {
        const label = grid[r]
          .slice(runEnd + 1, g)
          .join('')
          .trim();
        for (let bc = runEnd + 1; bc < g; bc++) {
          cells.set(r * W + bc, { arrow: null, bridgeLabel: label });
        }
        c = g;
      } else {
        c = runEnd + 1;
      }
    }
  }

  // -- Side labels: a text run one space off a vertical cell, to its right
  // (`│ born`) or left (`born │`), the way labels attach to vertical drops.
  // Read before the components are built: drawing chars that are label text
  // (`stdin | out`) leave `cells` here, so they can neither end the label nor
  // stand as an edge of their own.
  const sideLabels = new Map<number, SideLabel[]>();
  for (const idx of [...cells.keys()].sort((a, b) => a - b)) {
    const r = Math.floor(idx / W);
    const c = idx % W;
    const info = cells.get(idx);
    if (!info || info.bridgeLabel !== undefined || !isVert(grid[r][c])) continue;
    const found = ([1, -1] as const)
      .map((dir) => readSideLabel(grid, mask, perimeterOwners, cells, r, c, dir))
      .filter((label): label is SideLabel => label !== null);
    if (found.length === 0) continue;
    sideLabels.set(idx, found);
    for (const label of found) for (const cell of label.cells) cells.delete(cell);
  }

  // -- Connected components (4-connectivity), with cross cells (`┼`)
  // acting as PASS-THROUGH: at a cross, the vertical and horizontal runs
  // connect independently, so two edges crossing each other stay two
  // edges instead of merging into one four-armed blob. (ASCII `+` cannot
  // be disambiguated from a turn, so it stays fully connective.)
  const isCrossCell = (idx: number): boolean => CROSS_CHARS.has(grid[Math.floor(idx / W)][idx % W]);
  // State key = idx * 2 + channel (0 = horizontal, 1 = vertical); non-cross
  // cells always live on channel 0.
  const stateKey = (idx: number, channel: 0 | 1): number => idx * 2 + channel;
  const visited = new Set<number>();
  const found: Array<{ cells: number[]; states: number[] }> = [];
  const seeds: Array<[number, 0 | 1]> = [];
  for (const idx of cells.keys()) {
    seeds.push([idx, 0]);
    if (isCrossCell(idx)) seeds.push([idx, 1]);
  }
  for (const [seedIdx, seedChannel] of seeds) {
    if (visited.has(stateKey(seedIdx, seedChannel))) continue;
    const componentCells = new Set<number>();
    const states: number[] = [];
    const queue: Array<[number, 0 | 1]> = [[seedIdx, seedChannel]];
    visited.add(stateKey(seedIdx, seedChannel));
    while (queue.length > 0) {
      const [idx, channel] = queue.pop() as [number, 0 | 1];
      componentCells.add(idx);
      states.push(stateKey(idx, channel));
      const r = Math.floor(idx / W);
      const c = idx % W;
      const neighbors: Array<[number, number]> =
        isCrossCell(idx) && channel === 1
          ? [
              [r - 1, c],
              [r + 1, c],
            ]
          : isCrossCell(idx)
            ? [
                [r, c - 1],
                [r, c + 1],
              ]
            : [
                [r - 1, c],
                [r + 1, c],
                [r, c - 1],
                [r, c + 1],
              ];
      for (const [nr, nc] of neighbors) {
        if (nr < 0 || nr >= H || nc < 0 || nc >= W) continue;
        const nidx = nr * W + nc;
        if (!cells.has(nidx)) continue;
        const nChannel: 0 | 1 = isCrossCell(nidx) ? (nr !== r ? 1 : 0) : 0;
        const key = stateKey(nidx, nChannel);
        if (!visited.has(key)) {
          visited.add(key);
          queue.push([nidx, nChannel]);
        }
      }
    }
    found.push({ cells: [...componentCells].sort((a, b) => a - b), states });
  }
  found.sort((a, b) => a.cells[0] - b.cells[0]);
  const componentOfState = new Map<number, number>();
  found.forEach(({ states }, i) => states.forEach((key) => componentOfState.set(key, i)));

  const nearestOwner = (r: number, c: number): number | null => {
    const owners = perimeterOwners.get(r * W + c) ?? [];
    if (owners.length === 0) return null;
    return [...owners].sort(
      (a, b) => boxes[a].r0 - boxes[b].r0 || boxes[a].c0 - boxes[b].c0 || a - b,
    )[0];
  };

  // -- Component → attachments (the boxes it touches, and whether by arrowhead).
  interface Attachment {
    boxIdx: number;
    isArrowEnd: boolean;
  }
  const attachmentsOf = (
    component: number[],
  ): { byBox: Map<number, Attachment>; dangling: boolean } => {
    const inComponent = new Set(component);
    // Endpoints: ≤1 neighbor within the component, plus every arrow cell.
    const endpoints: number[] = [];
    for (const idx of component) {
      const r = Math.floor(idx / W);
      const c = idx % W;
      let neighbors = 0;
      for (const [nr, nc] of [
        [r - 1, c],
        [r + 1, c],
        [r, c - 1],
        [r, c + 1],
      ]) {
        if (inComponent.has(nr * W + nc)) neighbors++;
      }
      const info = cells.get(idx) as EdgeCellInfo;
      if (neighbors <= 1 || info.arrow !== null) endpoints.push(idx);
    }

    // Attachments: endpoint adjacent (Chebyshev ≤ 1) to a box perimeter.
    const attachmentsByBox = new Map<number, Attachment>();
    let dangling = false;
    for (const idx of endpoints) {
      const r = Math.floor(idx / W);
      const c = idx % W;
      const info = cells.get(idx) as EdgeCellInfo;
      const boxIdx = snapEndpoint(r, c, info.arrow, perimeterOwners, boxes, W, H);
      if (boxIdx === null) {
        dangling = true;
        continue;
      }
      const existing = attachmentsByBox.get(boxIdx);
      if (existing) {
        existing.isArrowEnd = existing.isArrowEnd || info.arrow !== null;
      } else {
        attachmentsByBox.set(boxIdx, { boxIdx, isArrowEnd: info.arrow !== null });
      }
    }
    // Junction cells touching a perimeter are attachments too — the
    // `┌──┴──┐` bus-split shape connects to the box it branched from even
    // though the junction cell has 2+ neighbors and no arrowhead.
    //
    // An ASCII `+` is also every corner a line turns at, and one turning
    // beside a box (`|` above, `-` to its right, a border below) is not a
    // junction: it has exactly one vertical and one horizontal neighbor,
    // where a bus split's `+--+--+` runs straight through or branches. Read
    // as one, the turn hooks the route into whatever box it passes, and a
    // fan-out whose jog hugs a sibling's top border gains a phantom edge.
    // Unicode draws the same turn as `└`, which was never a junction.
    const isTurnPlus = (r: number, c: number): boolean => {
      const has = (nr: number, nc: number) => inComponent.has(nr * W + nc);
      const vertical = Number(has(r - 1, c)) + Number(has(r + 1, c));
      const horizontal = Number(has(r, c - 1)) + Number(has(r, c + 1));
      return vertical === 1 && horizontal === 1;
    };
    for (const idx of component) {
      const r = Math.floor(idx / W);
      const c = idx % W;
      const ch = grid[r][c];
      if (!isJunction(ch) && !isPlus(ch)) continue;
      if (isPlus(ch) && isTurnPlus(r, c)) continue;
      for (const [dr, dc] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        const boxIdx = nearestOwner(r + dr, c + dc);
        if (boxIdx !== null && !attachmentsByBox.has(boxIdx)) {
          attachmentsByBox.set(boxIdx, { boxIdx, isArrowEnd: false });
        }
      }
    }

    // Arrow cells attach to the box on the side OPPOSITE the arrowhead:
    // a tight vertical stack (`└─┬─┘` / `▼` / `┌───┐`, boxes one row apart)
    // is a single arrow cell whose only endpoint snaps to the pointed box —
    // without this the source box is missed and the edge drops. Very common
    // in AI output.
    for (const idx of component) {
      const r = Math.floor(idx / W);
      const c = idx % W;
      const info = cells.get(idx) as EdgeCellInfo;
      if (info.arrow === null) continue;
      const [dr, dc] =
        info.arrow === 'down'
          ? [-1, 0]
          : info.arrow === 'up'
            ? [1, 0]
            : info.arrow === 'right'
              ? [0, -1]
              : [0, 1];
      const boxIdx = nearestOwner(r + dr, c + dc);
      if (boxIdx !== null && !attachmentsByBox.has(boxIdx)) {
        attachmentsByBox.set(boxIdx, { boxIdx, isArrowEnd: false });
      }
    }

    // Rescue: a straight run wedged between two node borders attaches to
    // BOTH. A one-cell `│` joining stacked nodes has a single endpoint, so
    // it can only ever snap to one of them and would drop as dangling —
    // the shape rail art (bare text labels, one row apart) is made of.
    // Kept as a rescue rather than a general rule so richer components,
    // where the endpoint/junction/arrow passes already agree, are untouched.
    if (attachmentsByBox.size < 2) {
      for (const idx of component) {
        const r = Math.floor(idx / W);
        const c = idx % W;
        const ch = grid[r][c];
        const axis = isVert(ch)
          ? [
              [-1, 0],
              [1, 0],
            ]
          : isHoriz(ch)
            ? [
                [0, -1],
                [0, 1],
              ]
            : [];
        for (const [dr, dc] of axis) {
          const boxIdx = nearestOwner(r + dr, c + dc);
          if (boxIdx !== null && !attachmentsByBox.has(boxIdx)) {
            attachmentsByBox.set(boxIdx, { boxIdx, isArrowEnd: false });
          }
        }
      }
    }

    return { byBox: attachmentsByBox, dangling };
  };
  const components = found.map(({ cells: componentCells }) => componentCells);
  const infos = components.map(attachmentsOf);

  // -- Bus junctions drawn as crosses. A `┼` normally passes two edges
  // through each other, but AI art also uses it where a fan's trunk meets its
  // bar (`───┼───` with the trunk dropping on into the middle child). Read as
  // a crossing, the trunk becomes one edge and the bar a component with
  // arrowheads but no source (or sources but no arrowhead), which yields no
  // edges at all. So merge the bar into the trunk when the trunk is one
  // simple edge (one source, one target, on opposite sides of the cross) and
  // the bar can't stand alone, touching only boxes on the trunk's matching
  // side — targets beyond the cross for a fan-out, sources before it for a
  // fan-in. Two complete edges crossing never qualify, and neither does a
  // line whose boxes straddle the cross.
  const mergedInto = components.map((_, i) => i);
  for (const idx of cells.keys()) {
    if (!isCrossCell(idx)) continue;
    const across = componentOfState.get(stateKey(idx, 0));
    const along = componentOfState.get(stateKey(idx, 1));
    if (across === undefined || along === undefined || across === along) continue;
    const r = Math.floor(idx / W);
    const c = idx % W;
    for (const [trunk, bar, vertical] of [
      [along, across, true],
      [across, along, false],
    ] as const) {
      if (mergedInto[trunk] !== trunk || mergedInto[bar] !== bar) continue;
      const trunkEnds = [...infos[trunk].byBox.values()];
      const barEnds = [...infos[bar].byBox.values()];
      const source = trunkEnds.find((a) => !a.isArrowEnd);
      const target = trunkEnds.find((a) => a.isArrowEnd);
      if (trunkEnds.length !== 2 || !source || !target || barEnds.length === 0) continue;
      // -1 / +1: the box lies wholly before / after the cross on the trunk's axis.
      const sideOf = (boxIdx: number): number => {
        const b = boxes[boxIdx];
        const [lo, hi, at] = vertical ? [b.r0, b.r1, r] : [b.c0, b.c1, c];
        return hi < at ? -1 : lo > at ? 1 : 0;
      };
      const sourceSide = sideOf(source.boxIdx);
      if (sourceSide === 0 || sideOf(target.boxIdx) !== -sourceSide) continue;
      const fanOut = barEnds.every((a) => a.isArrowEnd && sideOf(a.boxIdx) === -sourceSide);
      const fanIn = barEnds.every((a) => !a.isArrowEnd && sideOf(a.boxIdx) === sourceSide);
      if (!fanOut && !fanIn) continue;
      for (const a of barEnds) infos[trunk].byBox.set(a.boxIdx, a);
      infos[trunk].dangling ||= infos[bar].dangling;
      components[trunk] = [...components[trunk], ...components[bar]].sort((x, y) => x - y);
      mergedInto[bar] = trunk;
      break;
    }
  }

  // -- Component → edges.
  const edges: AsciiDiagramEdge[] = [];
  const seen = new Set<string>();
  let mergedParallel = false;
  const looseComponents = new Set<number>();
  const sideLabelCells = new Set<number>();
  const weakLabelCells = new Set<number>();
  const drawnCells = new Set<number>();
  const unusedLabels: string[] = [];

  for (const [componentIdx, component] of components.entries()) {
    if (mergedInto[componentIdx] !== componentIdx) continue;
    const { byBox: attachmentsByBox, dangling } = infos[componentIdx];
    const attachments = [...attachmentsByBox.values()].sort(
      (a, b) => boxes[a.boxIdx].r0 - boxes[b.boxIdx].r0 || boxes[a.boxIdx].c0 - boxes[b.boxIdx].c0,
    );

    if (attachments.length === 0) {
      for (const idx of component) looseComponents.add(idx);
      warnings.push('dangling-edge');
      continue;
    }
    if (attachments.length === 1) {
      warnings.push('dangling-edge');
      continue;
    }
    if (dangling) warnings.push('dangling-edge');

    // Label: first bridge in the component, else the topmost side label (the
    // right side of a cell before its left).
    const bridgeLabels: string[] = [];
    for (const idx of component) {
      const info = cells.get(idx) as EdgeCellInfo;
      if (info.bridgeLabel && !bridgeLabels.includes(info.bridgeLabel)) {
        bridgeLabels.push(info.bridgeLabel);
      }
    }
    let label = bridgeLabels[0];
    if (!label) {
      const beside = component.flatMap((idx) => sideLabels.get(idx) ?? []);
      const side = beside.find((candidate) => !candidate.weak) ?? beside[0];
      if (side) {
        label = side.text;
        for (const cell of side.cells) {
          sideLabelCells.add(cell);
          drawnCells.add(cell);
          if (side.weak && grid[Math.floor(cell / W)][cell % W] !== ' ') weakLabelCells.add(cell);
        }
      }
    }
    if (bridgeLabels.length > 1) warnings.push('multiple-edge-labels');
    unusedLabels.push(...bridgeLabels.slice(1));
    for (const idx of component) drawnCells.add(idx);

    const pushEdge = (sourceIdx: number, targetIdx: number, directed: boolean) => {
      const edge: AsciiDiagramEdge = {
        source: boxes[sourceIdx].id,
        target: boxes[targetIdx].id,
        ...(label ? { label } : {}),
        directed,
      };
      const key = `${edge.source}|${edge.target}|${edge.directed}|${edge.label ?? ''}`;
      if (seen.has(key)) {
        mergedParallel = true;
        return;
      }
      seen.add(key);
      edges.push(edge);
    };

    const arrowEnds = attachments.filter((a) => a.isArrowEnd);
    const plainEnds = attachments.filter((a) => !a.isArrowEnd);

    if (attachments.length === 2) {
      const [a, b] = attachments;
      if (arrowEnds.length === 2) {
        pushEdge(a.boxIdx, b.boxIdx, true);
        pushEdge(b.boxIdx, a.boxIdx, true);
      } else if (arrowEnds.length === 1) {
        const target = arrowEnds[0];
        const source = a === target ? b : a;
        pushEdge(source.boxIdx, target.boxIdx, true);
      } else {
        pushEdge(a.boxIdx, b.boxIdx, false);
      }
    } else if (plainEnds.length === 1 && arrowEnds.length >= 1) {
      for (const target of arrowEnds) pushEdge(plainEnds[0].boxIdx, target.boxIdx, true); // fan-out
    } else if (arrowEnds.length === 1 && plainEnds.length >= 1) {
      for (const source of plainEnds) pushEdge(source.boxIdx, arrowEnds[0].boxIdx, true); // fan-in
    } else if (arrowEnds.length === 0) {
      warnings.push('ambiguous-bus');
      for (let i = 1; i < attachments.length; i++) {
        pushEdge(attachments[0].boxIdx, attachments[i].boxIdx, false);
      }
    } else {
      warnings.push('ambiguous-bus');
      for (const target of arrowEnds) {
        if (plainEnds.length > 0) pushEdge(plainEnds[0].boxIdx, target.boxIdx, true);
      }
    }
  }

  if (mergedParallel) warnings.push('parallel-edges-merged');

  edges.sort(
    (a, b) =>
      a.source.localeCompare(b.source) ||
      a.target.localeCompare(b.target) ||
      (a.label ?? '').localeCompare(b.label ?? ''),
  );

  // Edge cells for loose-text accounting: everything in a component that
  // produced (or tried to produce) an edge, minus fully-detached art,
  // plus consumed side-label runs.
  const edgeCells = new Set<number>();
  for (const component of components) {
    for (const idx of component) {
      if (!looseComponents.has(idx)) edgeCells.add(idx);
    }
  }
  for (const idx of sideLabelCells) edgeCells.add(idx);
  return {
    edges,
    edgeCells,
    weakLabelCells: weakLabelCells.size,
    drawnCells,
    unusedLabels,
  };
}

/**
 * Does the horizontal run starting at `c` end in structure (a line char, an
 * arrowhead, a box border, or the edge of the grid)?
 *
 * This is what separates the `──` that closes a `── label ──` bridge from a
 * hyphen living inside the label. The closing run is drawn by (or drawn to
 * meet) the rest of the edge, so it always terminates in structure; a dash
 * inside a word terminates in more word.
 */
function horizRunReachesStructure(
  grid: string[][],
  mask: Uint8Array,
  r: number,
  c: number,
  W: number,
  isBoxCell: (r: number, c: number) => boolean,
): boolean {
  let end = c;
  while (end < W && isHoriz(grid[r][end]) && !mask[r * W + end]) end++;
  if (end >= W || mask[r * W + end]) return true;
  const ch = grid[r][end];
  if (isLineChar(ch) || arrowDirection(ch) !== null) return true;
  const asc = asciiArrowDirection(ch);
  return asc !== null && asciiArrowGate(grid, r, end, asc, isBoxCell);
}

/**
 * Is the (non-horizontal) drawing char at `(r, c)` real structure crossing a
 * bridge gap, or is it label text that merely LOOKS structural?
 *
 * An ARROWHEAD is always structure: it is some edge's own terminus, never
 * label text. It is checked first and unconditionally, because a horizontal
 * arrowhead has nothing above or below it — subjecting it to the continuity
 * test below would read `│ A │──────►  ◄────────│ B │` as ONE undirected
 * edge labelled `►  ◄` instead of two independent directed edges.
 *
 * For a vertical rule, a turn, or a junction, continuity is the evidence: one
 * that genuinely crosses a horizontal run belongs to another edge, so it
 * continues vertically (a crossing the renderer itself draws as `┼`). A `|`
 * in `stdin | out`, a `+` in `A + B`, or a stray `┐` in a label has nothing
 * above or below it — which is what lets those survive in a label verbatim
 * instead of being escaped or stripped at the render boundary.
 */
function isStructuralInGap(
  grid: string[][],
  r: number,
  c: number,
  isBoxCell: (r: number, c: number) => boolean,
): boolean {
  const ch = grid[r][c];
  if (arrowDirection(ch) !== null) return true;
  const asc = asciiArrowDirection(ch);
  if (asc !== null && asciiArrowGate(grid, r, c, asc, isBoxCell)) return true;
  if (!isLineChar(ch)) return false;

  const isDrawing = (x: string | undefined): boolean =>
    x !== undefined && (isLineChar(x) || arrowDirection(x) !== null);
  return isDrawing(grid[r - 1]?.[c]) || isDrawing(grid[r + 1]?.[c]);
}

/**
 * Read the label beside the vertical cell at `(r, c)`: the text run one space
 * off it to the right (`dir` 1) or left (-1). The run ends at a double space,
 * a box, another edge's embedded label, or drawing chars that go somewhere
 * (see {@link isLineBesideText}); any other drawing char is label text, so
 * `stdin | out`, `yes → no` and `--force` are read whole.
 */
function readSideLabel(
  grid: string[][],
  mask: Uint8Array,
  perimeterOwners: Map<number, number[]>,
  cells: Map<number, EdgeCellInfo>,
  r: number,
  c: number,
  dir: 1 | -1,
): SideLabel | null {
  const W = grid[0].length;
  const at = (col: number): string => grid[r][col] ?? ' ';
  if (at(c + dir) !== ' ') return null;
  const drawn = (col: number): boolean => isDrawnCell(grid, cells, r, col);
  let stop = c + 2 * dir;
  while (stop >= 0 && stop < W) {
    const idx = r * W + stop;
    if (mask[idx] || cells.get(idx)?.bridgeLabel !== undefined) break;
    if (at(stop) === ' ' && at(stop + dir) === ' ') break;
    if (!drawn(stop)) {
      stop += dir;
      continue;
    }
    let far = stop;
    while (drawn(far + dir)) far += dir;
    const [lo, hi] = dir > 0 ? [stop, far] : [far, stop];
    if (isLineBesideText(grid, perimeterOwners, cells, r, lo, hi)) break;
    stop = far + dir;
  }
  const [lo, hi] = dir > 0 ? [c + 2, stop - 1] : [stop + 1, c - 2];
  const run = grid[r].slice(lo, hi + 1).join('');
  const text = run.trim();
  if (!isSideLabelText(text)) return null;
  const from = lo + (run.length - run.trimStart().length);
  const length = Array.from(text).length;
  return {
    text,
    cells: Array.from({ length }, (_, i) => r * W + from + i),
    weak: length > MAX_BRIDGE_GAP || !LETTER_OR_DIGIT.test(text),
  };
}

/** Side-label text says something: more than line chars, or a `+`/`-` mark. */
export function isSideLabelText(text: string): boolean {
  return hasWords(text) || /^(?:\+{1,2}|-{1,2}|[vV])$/.test(text);
}

/** A line or arrow cell, leaving out embedded labels and the `v` of a word under a line. */
function isDrawnCell(
  grid: string[][],
  cells: Map<number, EdgeCellInfo>,
  r: number,
  c: number,
): boolean {
  if (c < 0 || c >= grid[0].length) return false;
  const info = cells.get(r * grid[0].length + c);
  if (!info || info.bridgeLabel !== undefined) return false;
  const inWord = [c - 1, c + 1].some((near) => LETTER_OR_DIGIT.test(grid[r][near] ?? ''));
  return !(inWord && /[vV^]/.test(grid[r][c]));
}

/**
 * Do the drawing chars at `lo..hi`, met while reading the text beside a
 * vertical cell, belong to the drawing? They do when they go somewhere: a
 * line above or below continues them, they span the whole gap between two
 * borders, or an end meets a box or an embedded label.
 */
function isLineBesideText(
  grid: string[][],
  perimeterOwners: Map<number, number[]>,
  cells: Map<number, EdgeCellInfo>,
  r: number,
  lo: number,
  hi: number,
): boolean {
  const W = grid[0].length;
  const blank = (rr: number, cc: number): boolean => (grid[rr]?.[cc] ?? ' ') === ' ';
  const box = (rr: number, cc: number): boolean =>
    cc >= 0 && cc < W && perimeterOwners.has(rr * W + cc);
  const line = (rr: number, cc: number): boolean => isDrawnCell(grid, cells, rr, cc);
  const flat = (rr: number, cc: number): boolean => {
    const arrow = cells.get(rr * W + cc)?.arrow;
    return isHoriz(grid[rr][cc]) || arrow === 'left' || arrow === 'right';
  };
  for (let c = lo; c <= hi; c++) {
    if (flat(r, c)) continue;
    if ([r - 1, r + 1].some((rr) => line(rr, c) && !flat(rr, c))) return true;
    const arrow = cells.get(r * W + c)?.arrow ?? null;
    if (!isVert(grid[r][c]) && arrow === null) continue;
    if ([r - 1, r + 1].every((rr) => box(rr, c) || line(rr, c))) return true;
    const ahead = arrow === 'up' ? -1 : arrow === 'down' ? 1 : 0;
    if (ahead !== 0 && (box(r + ahead, c) || (blank(r + ahead, c) && box(r + 2 * ahead, c)))) {
      return true;
    }
  }
  return (
    [
      [lo, -1],
      [hi, 1],
    ] as const
  ).some(
    ([end, dir]) =>
      box(r, end + dir) ||
      (end + dir >= 0 &&
        end + dir < W &&
        cells.get(r * W + end + dir)?.bridgeLabel !== undefined) ||
      (blank(r, end + dir) && box(r, end + 2 * dir)),
  );
}

/**
 * ASCII arrow chars count only when a line reaches them from behind: a
 * matching line char, or a `+` turn that a line runs into. The renderer draws
 * a connector's last turn directly behind its arrowhead when the target is
 * close (`+` above `v`), so reading back what it drew needs the turn. A `+`
 * that belongs to a box, or that no line reaches (`A + B`), is not a turn —
 * a caption starting with `v` under a box corner stays text.
 */
export function asciiArrowGate(
  grid: string[][],
  r: number,
  c: number,
  dir: ArrowDirection,
  isBoxCell: (r: number, c: number) => boolean,
): boolean {
  const [br, bc] =
    dir === 'down'
      ? [r - 1, c]
      : dir === 'up'
        ? [r + 1, c]
        : dir === 'right'
          ? [r, c - 1]
          : [r, c + 1];
  const vertical = dir === 'down' || dir === 'up';
  const behind = grid[br]?.[bc];
  if (behind !== undefined && (vertical ? isVert(behind) : isHoriz(behind))) return true;
  const line = (lr: number, lc: number, test: (ch: string) => boolean): boolean => {
    const ch = grid[lr]?.[lc];
    return ch !== undefined && test(ch) && !isBoxCell(lr, lc);
  };
  if (isCornerArrow(grid, r, c, dir, isBoxCell, line)) return true;
  if (behind === undefined || !isPlus(behind) || isBoxCell(br, bc)) return false;
  return (
    line(br, bc - 1, isHoriz) ||
    line(br, bc + 1, isHoriz) ||
    line(br - 1, bc, isVert) ||
    line(br + 1, bc, isVert)
  );
}

/**
 * A corner arrowhead: the line arrives from the side and the head turns into
 * the box it points at, `+------v` over a top border (`└──────▼` in Unicode,
 * where the glyph alone says arrow). The renderer ends a fan-out's innermost
 * jog this way. The letter counts only with a line on exactly one side, a
 * blank on the other, and a box border straight ahead, so `--via--` and a
 * caption's `v` stay text.
 */
function isCornerArrow(
  grid: string[][],
  r: number,
  c: number,
  dir: ArrowDirection,
  isBoxCell: (r: number, c: number) => boolean,
  line: (lr: number, lc: number, test: (ch: string) => boolean) => boolean,
): boolean {
  const [ar, ac] =
    dir === 'down'
      ? [r + 1, c]
      : dir === 'up'
        ? [r - 1, c]
        : dir === 'right'
          ? [r, c + 1]
          : [r, c - 1];
  if (!isBoxCell(ar, ac)) return false;
  const vertical = dir === 'down' || dir === 'up';
  const arm = vertical
    ? (ch: string) => isHoriz(ch) || isPlus(ch)
    : (ch: string) => isVert(ch) || isPlus(ch);
  const [a, b]: Array<[number, number]> = vertical
    ? [
        [r, c - 1],
        [r, c + 1],
      ]
    : [
        [r - 1, c],
        [r + 1, c],
      ];
  const blank = ([lr, lc]: [number, number]): boolean => {
    const ch = grid[lr]?.[lc];
    return ch === undefined || ch === ' ';
  };
  return (line(a[0], a[1], arm) && blank(b)) || (line(b[0], b[1], arm) && blank(a));
}

/** Cell predicate over a box mask, for `asciiArrowGate`. */
function maskedCell(mask: Uint8Array, W: number, H: number): (r: number, c: number) => boolean {
  return (r, c) => r >= 0 && r < H && c >= 0 && c < W && mask[r * W + c] === 1;
}

/**
 * Snap an endpoint cell to a box: prefer a perimeter cell in the arrow's
 * pointing direction, else the nearest (Chebyshev ≤ 1) perimeter owner,
 * ties broken by reading order.
 */
function snapEndpoint(
  r: number,
  c: number,
  arrow: ArrowDirection | null,
  perimeterOwners: Map<number, number[]>,
  boxes: ParsedBox[],
  W: number,
  H: number,
): number | null {
  const ownersAt = (rr: number, cc: number): number[] => {
    if (rr < 0 || rr >= H || cc < 0 || cc >= W) return [];
    return perimeterOwners.get(rr * W + cc) ?? [];
  };
  if (arrow) {
    const [dr, dc] =
      arrow === 'down' ? [1, 0] : arrow === 'up' ? [-1, 0] : arrow === 'right' ? [0, 1] : [0, -1];
    // Pointed cell at distance 1, then 2 (`--> ` with a space before the box).
    for (const dist of [1, 2]) {
      const pointed = ownersAt(r + dr * dist, c + dc * dist);
      if (pointed.length > 0) {
        // The pointed-at box: the one whose border faces the arrow.
        const sorted = [...pointed].sort((a, b) => {
          const da = directionDepth(boxes[a], r + dr * dist, c + dc * dist, arrow);
          const db = directionDepth(boxes[b], r + dr * dist, c + dc * dist, arrow);
          return db - da || a - b;
        });
        return sorted[0];
      }
    }
  }
  const candidates = new Map<number, number>(); // boxIdx → priority (0 = orthogonal, 1 = diagonal, 2 = one space away)
  for (const [dr, dc, priority] of [
    [-1, 0, 0],
    [1, 0, 0],
    [0, -1, 0],
    [0, 1, 0],
    [-1, -1, 1],
    [-1, 1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-2, 0, 2],
    [2, 0, 2],
    [0, -2, 2],
    [0, 2, 2],
  ]) {
    for (const owner of ownersAt(r + dr, c + dc)) {
      const existing = candidates.get(owner);
      if (existing === undefined || priority < existing) candidates.set(owner, priority);
    }
  }
  if (candidates.size === 0) return null;
  const ranked = [...candidates.entries()].sort(
    (a, b) =>
      a[1] - b[1] ||
      boxes[a[0]].r0 - boxes[b[0]].r0 ||
      boxes[a[0]].c0 - boxes[b[0]].c0 ||
      a[0] - b[0],
  );
  return ranked[0][0];
}

/** How deep the cell sits toward a box's interior along the arrow direction (higher = more pointed-at). */
function directionDepth(box: Rect, r: number, c: number, arrow: ArrowDirection): number {
  switch (arrow) {
    case 'down':
      return box.r0 === r ? 1 : 0; // arrow points down at the box's TOP border
    case 'up':
      return box.r1 === r ? 1 : 0;
    case 'right':
      return box.c0 === c ? 1 : 0;
    case 'left':
      return box.c1 === c ? 1 : 0;
  }
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
