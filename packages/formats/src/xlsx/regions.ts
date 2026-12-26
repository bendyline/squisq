/**
 * Worksheet → data islands ("mini tables").
 *
 * A sheet is not a table. It is several tables scattered across a grid, with
 * stray labels, notes and totals in the gaps. Importing the whole used range as
 * one markdown table makes `A1` the header for all of it and turns every gap
 * into blank rows and columns.
 *
 * This module finds the islands. It is pure: grid in, rectangles out — no XML,
 * no markdown, no I/O — so the interesting part is testable on a literal grid.
 *
 * The algorithm is the standard used-range island sweep:
 *
 *   1. build an occupancy mask (a merged range with a non-empty anchor occupies
 *      its whole rectangle, so a merged title is not mistaken for a lone cell),
 *      in which a run of blank rows or columns is one line however long it is;
 *   2. 8-connected flood fill → components;
 *   3. take each component's bounding rectangle;
 *   4. merge intersecting rectangles to a fixpoint;
 *   5. absorb a lone caption sitting above a table as that table's title;
 *   6. everything still only one cell big is a "stray".
 *
 * Step 3 is why step 4 is needed: rectangularizing an L-shaped or ragged island
 * claims cells the component never touched, which can swallow a neighbour. Step
 * 4 resolves that by union rather than by letting two rectangles overlap.
 *
 * Diagonal (8-way) connectivity rather than 4-way is what keeps a table with a
 * blank cell in the middle of it in one piece. A fully blank row or column
 * still separates, which is what a human reading the sheet would say too.
 */

import type { MarkdownInlineNode } from '@bendyline/squisq/markdown';
import { isOccupied, type CellRect, type XlsxCell } from './cells.js';

/** Tuning knobs for {@link detectRegions}. */
export interface RegionOptions {
  /**
   * Cap on regions emitted per sheet. Anything past it is folded into the
   * stray bucket rather than dropped. Default 64.
   */
  maxRegionsPerSheet?: number;
  /**
   * Cap on flood-fill components before detection gives up and tells the caller
   * to fall back to the whole grid. The merge pass is quadratic in the
   * component count, so a pathological sheet must not be allowed to run away.
   * Default 2000.
   */
  maxRegionCandidates?: number;
  /**
   * Smallest region that stays a table of its own. Anything smaller becomes a
   * stray. Default 2 — i.e. single cells coalesce.
   */
  minRegionCells?: number;
  /** Cancel at row boundaries. */
  signal?: AbortSignal;
}

/** One detected data island. */
export interface DetectedRegion {
  /** Inclusive, zero-based bounds within the sheet grid. */
  rect: CellRect;
  /** Text of a lone caption cell absorbed from directly above the region. */
  title?: string;
  /** The caption's inline content, when it holds superscript or subscript runs. */
  titleRich?: MarkdownInlineNode[];
  /**
   * Where that caption came from. Absorbing a title into a heading would
   * otherwise lose the cell, so the reverse path needs its address to put the
   * text back. Absent for a caption computed by a formula: a heading cannot
   * hold the formula, so that cell stays in `strays`.
   */
  titleCell?: { row: number; col: number };
}

/** A cell that did not belong to any region. */
export interface StrayCell {
  row: number;
  col: number;
  cell: XlsxCell;
}

/** The result of splitting one sheet. */
export interface RegionPlan {
  regions: DetectedRegion[];
  /** Left-over cells, in reading order, for the sheet's loose bucket. */
  strays: StrayCell[];
  warnings: string[];
  /** True when the caller should emit the whole grid (`usedRect`) as one table. */
  degraded: boolean;
}

const DEFAULT_MAX_REGIONS = 64;
const DEFAULT_MAX_CANDIDATES = 2000;
const DEFAULT_MIN_REGION_CELLS = 2;
/** Cap on the occupancy mask's area, 4 MB. The mask is dense, so it must refuse rather than allocate. */
const MAX_MASK_CELLS = 4_000_000;
/**
 * Most blank cells a sheet may hold when it becomes one table. A sheet with
 * content in `A1` and `XFD1048576` has a bounding box of 17 billion cells.
 */
const MAX_BLANK_CELLS = 5_000_000;
/** Bound on rect-merge sweeps; each is O(R²) and two normally suffice. */
const MAX_MERGE_PASSES = 8;

/** Inclusive-rectangle intersection. */
function intersects(a: CellRect, b: CellRect): boolean {
  return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
}

function union(a: CellRect, b: CellRect): CellRect {
  return {
    top: Math.min(a.top, b.top),
    left: Math.min(a.left, b.left),
    bottom: Math.max(a.bottom, b.bottom),
    right: Math.max(a.right, b.right),
  };
}

function area(rect: CellRect): number {
  return (rect.bottom - rect.top + 1) * (rect.right - rect.left + 1);
}

/** Cells of `grid` inside `rect`, padded to the rectangle's full width. */
export function sliceRect(
  grid: readonly (readonly XlsxCell[])[],
  rect: CellRect,
  empty: XlsxCell,
): XlsxCell[][] {
  const out: XlsxCell[][] = [];
  for (let r = rect.top; r <= rect.bottom; r++) {
    const row = grid[r] ?? [];
    const cells: XlsxCell[] = [];
    for (let c = rect.left; c <= rect.right; c++) cells.push(row[c] ?? empty);
    out.push(cells);
  }
  return out;
}

/** From the first cell to the last row and column that hold anything. */
export function usedRect(grid: readonly (readonly XlsxCell[])[]): CellRect {
  const rect = { top: 0, left: 0, bottom: 0, right: 0 };
  grid.forEach((row, r) => {
    for (let c = row.length - 1; c >= 0; c--) {
      if (!isOccupied(row[c]!)) continue;
      rect.bottom = r;
      rect.right = Math.max(rect.right, c);
      break;
    }
  });
  return rect;
}

/** Whether the whole sheet makes one table without being nearly all blanks. */
function fitsOneTable(grid: readonly (readonly XlsxCell[])[]): boolean {
  let filled = 0;
  for (const row of grid) for (const cell of row) if (isOccupied(cell)) filled++;
  return area(usedRect(grid)) - filled <= MAX_BLANK_CELLS;
}

/** The sheet unsplit, for detection that gave up: one table, or loose cells when that cannot be. */
function declined(grid: readonly (readonly XlsxCell[])[], reason: string): RegionPlan {
  if (fitsOneTable(grid)) {
    const warnings = [`${reason}; imported as a single grid instead.`];
    return { regions: [], strays: [], warnings, degraded: true };
  }
  const strays = grid.flatMap((row, r) =>
    row.flatMap((cell, c) => (isOccupied(cell) ? [{ row: r, col: c, cell }] : [])),
  );
  const warnings = [`${reason}; its values were treated as loose cells.`];
  return { regions: [], strays, warnings, degraded: false };
}

/** The sheet as its data islands, or with `regions: false` as one table where it can be one. */
export function planSheet(
  grid: XlsxCell[][],
  merges: readonly CellRect[],
  options: RegionOptions & { regions?: boolean },
): RegionPlan {
  if (options.regions !== false) return detectRegions(grid, merges, options);
  if (fitsOneTable(grid)) return { regions: [], strays: [], warnings: [], degraded: true };
  const plan = detectRegions(grid, merges, options);
  const why = 'The values are too far apart for one table; split into data islands instead.';
  return { ...plan, warnings: [why, ...plan.warnings] };
}

/**
 * Rows or columns of the mask: every line in `used`, and one blank line for
 * each run of others. `original` gives a mask line's index in the sheet,
 * `compact` the mask line of a sheet index.
 */
function maskLines(used: Uint8Array): { original: number[]; compact: Uint32Array } {
  const original: number[] = [];
  const compact = new Uint32Array(used.length);
  for (let i = 0; i < used.length; i++) {
    if (used[i] || i === 0 || used[i - 1]) original.push(i);
    compact[i] = original.length - 1;
  }
  return { original, compact };
}

/**
 * Split a sheet grid into its contiguous data islands.
 *
 * `merges` are the sheet's `<mergeCells>` rectangles; they widen the occupancy
 * mask only. Nothing here re-emits them.
 */
export function detectRegions(
  grid: XlsxCell[][],
  merges: readonly CellRect[] = [],
  options: RegionOptions = {},
): RegionPlan {
  const signal = options.signal;
  const maxRegions = options.maxRegionsPerSheet ?? DEFAULT_MAX_REGIONS;
  const maxCandidates = options.maxRegionCandidates ?? DEFAULT_MAX_CANDIDATES;
  const minCells = options.minRegionCells ?? DEFAULT_MIN_REGION_CELLS;
  const warnings: string[] = [];

  const gridRows = grid.length;
  let gridCols = 0;
  for (const row of grid) gridCols = Math.max(gridCols, row.length);
  if (gridRows === 0 || gridCols === 0) {
    return { regions: [], strays: [], warnings, degraded: false };
  }

  // ── 1. Occupancy mask ────────────────────────────────────────────
  const usedRows = new Uint8Array(gridRows);
  const usedCols = new Uint8Array(gridCols);
  for (let r = 0; r < gridRows; r++) {
    signal?.throwIfAborted();
    const row = grid[r]!;
    for (let c = 0; c < row.length; c++) {
      if (isOccupied(row[c]!)) usedRows[r] = usedCols[c] = 1;
    }
  }
  const filledMerges = merges.flatMap(({ top, left, bottom, right }): CellRect[] => {
    const anchor = grid[top]?.[left];
    if (!anchor || !isOccupied(anchor)) return [];
    return [
      { top, left, bottom: Math.min(bottom, gridRows - 1), right: Math.min(right, gridCols - 1) },
    ];
  });
  for (const { bottom, right } of filledMerges) usedRows[bottom] = usedCols[right] = 1;

  const { original: rowAt, compact: maskRow } = maskLines(usedRows);
  const { original: colAt, compact: maskCol } = maskLines(usedCols);
  const rows = rowAt.length;
  const cols = colAt.length;
  if (rows * cols > MAX_MASK_CELLS) {
    return declined(
      grid,
      `Used range spans ${rows}×${cols} cells, past the ${MAX_MASK_CELLS}-cell detection limit`,
    );
  }

  const mask = new Uint8Array(rows * cols);
  for (let r = 0; r < gridRows; r++) {
    signal?.throwIfAborted();
    const row = grid[r]!;
    for (let c = 0; c < row.length; c++) {
      if (isOccupied(row[c]!)) mask[maskRow[r]! * cols + maskCol[c]!] = 1;
    }
  }
  for (const merge of filledMerges) {
    for (let r = maskRow[merge.top]!; r <= maskRow[merge.bottom]!; r++) {
      const start = r * cols;
      mask.fill(1, start + maskCol[merge.left]!, start + maskCol[merge.right]! + 1);
    }
  }

  // ── 2/3. 8-connected components → bounding rectangles ────────────
  const seen = new Uint8Array(rows * cols);
  let rects: CellRect[] = [];
  const stack: number[] = [];

  for (let r0 = 0; r0 < rows; r0++) {
    signal?.throwIfAborted();
    for (let c0 = 0; c0 < cols; c0++) {
      const start = r0 * cols + c0;
      if (mask[start] === 0 || seen[start] === 1) continue;
      if (rects.length >= maxCandidates) {
        return declined(grid, `Sheet has more than ${maxCandidates} data islands`);
      }

      // Iterative fill — a worksheet can be a million rows deep, so recursion
      // is not an option.
      seen[start] = 1;
      stack.length = 0;
      stack.push(start);
      let top = r0;
      let bottom = r0;
      let left = c0;
      let right = c0;

      while (stack.length > 0) {
        const idx = stack.pop()!;
        const r = (idx / cols) | 0;
        const c = idx - r * cols;
        if (r < top) top = r;
        if (r > bottom) bottom = r;
        if (c < left) left = c;
        if (c > right) right = c;

        for (let dr = -1; dr <= 1; dr++) {
          const nr = r + dr;
          if (nr < 0 || nr >= rows) continue;
          for (let dc = -1; dc <= 1; dc++) {
            const nc = c + dc;
            if (nc < 0 || nc >= cols) continue;
            const nIdx = nr * cols + nc;
            if (mask[nIdx] === 0 || seen[nIdx] === 1) continue;
            seen[nIdx] = 1;
            stack.push(nIdx);
          }
        }
      }

      // An island's edges are used lines, which map back to the sheet exactly.
      rects.push({
        top: rowAt[top]!,
        left: colAt[left]!,
        bottom: rowAt[bottom]!,
        right: colAt[right]!,
      });
    }
  }

  // ── 4. Merge intersecting rectangles to a fixpoint ───────────────
  // Sweep rather than restart: restarting the scan on every merge is O(R³),
  // and R is only bounded by `maxRegionCandidates`. Each sweep absorbs every
  // rectangle it can into an accumulator, so two passes normally suffice.
  for (let pass = 0; pass < MAX_MERGE_PASSES; pass++) {
    signal?.throwIfAborted();
    const out: CellRect[] = [];
    let changed = false;
    for (const rect of rects) {
      let current = rect;
      let hit = -1;
      for (let i = 0; i < out.length; i++) {
        if (!intersects(out[i]!, current)) continue;
        current = union(out[i]!, current);
        if (hit < 0) {
          hit = i;
          out[i] = current;
        } else {
          out[hit] = current;
          out.splice(i, 1);
          i--;
        }
        changed = true;
      }
      if (hit < 0) out.push(current);
    }
    rects = out;
    if (!changed) break;
  }

  // ── 5. Reading order, then caption absorption ────────────────────
  rects.sort((a, b) => a.top - b.top || a.left - b.left);

  const titles = new Map<number, StrayCell>();
  const absorbed = new Set<number>();
  for (let i = 0; i < rects.length; i++) {
    const body = rects[i]!;
    if (absorbed.has(i) || area(body) < minCells) continue;
    // A label may itself become a caption, and would take its own title along.
    if (soleCell(grid, body) !== null) continue;
    for (let j = 0; j < rects.length; j++) {
      if (j === i || absorbed.has(j) || titles.has(i)) continue;
      const cap = rects[j]!;
      if (cap.top !== cap.bottom) continue; // captions are one row
      if (cap.bottom >= body.top) continue; // must sit above
      if (body.top - cap.bottom > 2) continue; // at most one blank row between
      if (cap.left < body.left || cap.right > body.right) continue; // inside the span
      const sole = soleCell(grid, cap);
      if (sole === null) continue; // more than one filled cell: not a caption
      titles.set(i, sole);
      absorbed.add(j);
    }
  }

  // ── 6. Classify ──────────────────────────────────────────────────
  const regions: DetectedRegion[] = [];
  const strayRects: CellRect[] = [];
  for (let i = 0; i < rects.length; i++) {
    if (absorbed.has(i)) continue;
    let rect = rects[i]!;
    if (area(rect) < minCells) {
      strayRects.push(rect);
      continue;
    }
    let caption = titles.get(i);
    if (regions.length >= maxRegions) {
      strayRects.push(rect);
      if (caption) strayRects.push(cellRect(caption));
      continue;
    }
    if (caption === undefined) {
      // A caption with no blank row under it is 8-connected to the table, so
      // it arrives inside the region rather than as a rectangle of its own.
      const peeled = peelCaptionRow(grid, rect);
      if (peeled) {
        caption = peeled.caption;
        rect = peeled.rect;
      }
    }
    if (caption === undefined) {
      regions.push({ rect });
      continue;
    }
    const { row, col, cell } = caption;
    const computed = cell.formula !== undefined;
    if (computed) strayRects.push(cellRect(caption));
    regions.push({
      rect,
      title: cell.text,
      ...(cell.richText ? { titleRich: cell.richText } : {}),
      ...(computed ? {} : { titleCell: { row, col } }),
    });
  }

  const overflow = rects.filter((r, i) => !absorbed.has(i) && area(r) >= minCells).length;
  if (overflow > maxRegions) {
    warnings.push(
      `Sheet has ${overflow} data islands; the first ${maxRegions} became tables and the rest were treated as loose cells.`,
    );
  }

  const strays: StrayCell[] = [];
  for (const rect of strayRects) {
    for (let r = rect.top; r <= rect.bottom; r++) {
      for (let c = rect.left; c <= rect.right; c++) {
        const cell = grid[r]?.[c];
        if (cell && isOccupied(cell)) strays.push({ row: r, col: c, cell });
      }
    }
  }
  strays.sort((a, b) => a.row - b.row || a.col - b.col);

  return { regions, strays, warnings, degraded: false };
}

function cellRect({ row, col }: { row: number; col: number }): CellRect {
  return { top: row, left: col, bottom: row, right: col };
}

/**
 * A rectangle's single filled cell, or null when it holds none or more than
 * one, or when that cell has no text to use as a caption. A merged caption
 * spans several mask cells but only one of them is filled, which is exactly
 * what this distinguishes.
 */
function soleCell(grid: XlsxCell[][], rect: CellRect): StrayCell | null {
  let found: StrayCell | null = null;
  for (let r = rect.top; r <= rect.bottom; r++) {
    for (let c = rect.left; c <= rect.right; c++) {
      const cell = grid[r]?.[c];
      if (!cell || !isOccupied(cell)) continue;
      if (found !== null) return null;
      found = { row: r, col: c, cell };
    }
  }
  return found?.cell.text ? found : null;
}

/**
 * Peel a caption row off the top of a region.
 *
 * `Q3 Revenue` on its own line directly above a table has no blank row to
 * separate it, so the flood fill joins the two and the caption arrives as a
 * ragged first row — which would otherwise become the markdown table's header.
 * A top row holding exactly one value above a row holding several is a caption,
 * not data.
 *
 * Returns null when the top row does not look like a caption, or when peeling
 * it would leave fewer than two rows behind.
 */
function peelCaptionRow(
  grid: XlsxCell[][],
  rect: CellRect,
): { caption: StrayCell; rect: CellRect } | null {
  if (rect.bottom - rect.top < 2) return null;

  const caption = soleCell(grid, { ...rect, bottom: rect.top });
  if (caption === null) return null;

  let below = 0;
  for (let c = rect.left; c <= rect.right; c++) {
    if ((grid[rect.top + 1]?.[c]?.text ?? '') !== '') below++;
  }
  if (below < 2) return null;

  return { caption, rect: { ...rect, top: rect.top + 1 } };
}
