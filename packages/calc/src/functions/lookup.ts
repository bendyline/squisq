/**
 * The lookup family — where corpus accuracy actually lives (INDEX and
 * MATCH alone are 83% of real-world oracle formulas).
 *
 * Semantics encoded:
 *  - MATCH/VLOOKUP type coherence: a numeric lookup never matches a text
 *    cell and vice versa; blank cells never match anything.
 *  - MATCH match_type 1 (default) = LAST value ≤ lookup (ascending
 *    assumption); -1 = last value ≥ lookup scanning until the first
 *    smaller (descending assumption); 0 = first exact, with `*`/`?`
 *    wildcards for text.
 *  - INDEX bounds-check against the LOGICAL range size (a blank cell
 *    inside the range is a legal blank result, not #REF!), and row/col 0
 *    means "the whole row/column" — returned as a range so implicit
 *    intersection or an aggregate can consume it.
 *  - INDEX/OFFSET return RANGES (reference semantics), so `SUM(OFFSET(…))` works.
 */

import { NA, REF_ERROR, VALUE_ERROR, isCalcError } from '../errors.js';
import { compareValues, wildcardToRegExp } from '../coerce.js';
import type { Expr } from '../ast.js';
import { RangeView, type CalcFunctionDef, type EvalContext } from '../evaluate.js';
import { CalcParseError } from '../lexer.js';
import { parseFormula } from '../parser.js';
import type { CalcValue } from '../types.js';
import {
  argLogical,
  argNumber,
  argRange,
  argScalar,
  argText,
  effectiveVectorLength,
  isMissing,
  vectorOf,
} from './helpers.js';

function sameType(a: CalcValue, b: CalcValue): boolean {
  return typeof a === typeof b;
}

function exactMatches(cell: CalcValue, lookup: CalcValue, wildcard: RegExp | null): boolean {
  if (cell === null || isCalcError(cell)) return false;
  if (wildcard && typeof cell === 'string') return wildcard.test(cell);
  if (!sameType(cell, lookup)) return false;
  return compareValues(cell, lookup) === 0;
}

/** Core MATCH scan over a vector accessor. Returns 0-based index or -1. */
function matchScan(
  length: number,
  get: (i: number) => CalcValue,
  lookup: CalcValue,
  matchType: number,
  ctx: EvalContext,
): number {
  ctx.budget.charge(length);
  const wildcard =
    matchType === 0 && typeof lookup === 'string' && /[*?~]/.test(lookup)
      ? wildcardToRegExp(lookup)
      : null;

  if (matchType === 0) {
    for (let i = 0; i < length; i++) {
      if (exactMatches(get(i), lookup, wildcard)) return i;
    }
    return -1;
  }

  if (matchType > 0) {
    // Last value ≤ lookup among same-type cells (ascending assumption).
    let best = -1;
    for (let i = 0; i < length; i++) {
      const cell = get(i);
      if (cell === null || isCalcError(cell) || !sameType(cell, lookup)) continue;
      const cmp = compareValues(cell, lookup);
      if (!isCalcError(cmp) && cmp <= 0) best = i;
    }
    return best;
  }

  // matchType < 0: values assumed descending; last value ≥ lookup before
  // the first smaller one.
  let best = -1;
  for (let i = 0; i < length; i++) {
    const cell = get(i);
    if (cell === null || isCalcError(cell) || !sameType(cell, lookup)) continue;
    const cmp = compareValues(cell, lookup);
    if (isCalcError(cmp)) continue;
    if (cmp >= 0) best = i;
    else break;
  }
  return best;
}

function parseReference(text: string): Expr | null {
  try {
    return parseFormula(text);
  } catch (err: unknown) {
    if (err instanceof CalcParseError) return null;
    throw err;
  }
}

/**
 * XLOOKUP's scan: exact (0), exact or next smaller (-1) or larger (1), or
 * wildcard (2, the only mode where `*` and `?` are special), from the first or
 * the last cell. The binary search modes only differ in speed, on sorted data.
 * Returns a 0-based index or -1.
 */
function xmatchScan(
  length: number,
  get: (i: number) => CalcValue,
  lookup: CalcValue,
  matchMode: number,
  fromEnd: boolean,
  ctx: EvalContext,
): number {
  ctx.budget.charge(length);
  const wildcard = matchMode === 2 && typeof lookup === 'string' ? wildcardToRegExp(lookup) : null;
  let index = -1;
  // "Next" is by VALUE, so the candidates are compared with each other.
  let best: CalcValue = null;
  for (let n = 0; n < length; n++) {
    const i = fromEnd ? length - 1 - n : n;
    const cell = get(i);
    if (exactMatches(cell, lookup, wildcard)) return i;
    if (matchMode !== -1 && matchMode !== 1) continue;
    if (cell === null || !sameType(cell, lookup)) continue;
    if (compareValues(cell, lookup) !== matchMode) continue;
    if (best === null || compareValues(cell, best) === -matchMode) {
      best = cell;
      index = i;
    }
  }
  return index;
}

export const lookupFunctions: Record<string, CalcFunctionDef> = {
  MATCH: {
    minArgs: 2,
    maxArgs: 3,
    fn: (args, ctx) => {
      const lookup = argScalar(args[0]!, ctx);
      if (isCalcError(lookup)) return lookup;
      const view = argRange(args[1]!, ctx);
      if (isCalcError(view)) return view;
      const vector = vectorOf(view);
      if (!vector) return NA;
      const matchType = args[2] ? argNumber(args[2], ctx) : 1;
      if (isCalcError(matchType)) return matchType;
      const length = effectiveVectorLength(view);
      const index = matchScan(length, vector, lookup, Math.sign(matchType), ctx);
      return index < 0 ? NA : index + 1;
    },
  },

  INDEX: {
    minArgs: 2,
    maxArgs: 4,
    fn: (args, ctx) => {
      const view = argRange(args[0]!, ctx);
      if (isCalcError(view)) return view;

      const rowArg = isMissing(args[1]) ? null : argNumber(args[1]!, ctx);
      if (rowArg !== null && isCalcError(rowArg)) return rowArg;
      const colArg = isMissing(args[2]) ? null : argNumber(args[2]!, ctx);
      if (colArg !== null && isCalcError(colArg)) return colArg;
      // 4th arg (area number) accepted but only single-area refs exist here.

      let row = rowArg === null ? null : Math.trunc(rowArg);
      let col = colArg === null ? null : Math.trunc(colArg);

      // One-argument addressing follows the range's shape: INDEX(col, n)
      // walks rows, INDEX(row, n) walks columns.
      if (col === null) {
        if (view.rows === 1 && view.cols !== 1 && row !== null) {
          col = row;
          row = 1;
        } else {
          col = view.cols === 1 ? 1 : null;
        }
      }
      if (row === null) row = view.rows === 1 ? 1 : 0;
      if (col === null) col = 0;

      if (row < 0 || col < 0 || row > view.rows || col > view.cols) return REF_ERROR;

      if (row === 0 && col === 0) return view;
      if (row === 0) {
        return new RangeView(
          ctx,
          view.sheet,
          view.startRow,
          view.startCol + col - 1,
          view.endRow,
          view.startCol + col - 1,
        );
      }
      if (col === 0) {
        return new RangeView(
          ctx,
          view.sheet,
          view.startRow + row - 1,
          view.startCol,
          view.startRow + row - 1,
          view.endCol,
        );
      }
      return new RangeView(
        ctx,
        view.sheet,
        view.startRow + row - 1,
        view.startCol + col - 1,
        view.startRow + row - 1,
        view.startCol + col - 1,
      );
    },
  },

  VLOOKUP: {
    minArgs: 3,
    maxArgs: 4,
    fn: (args, ctx) => {
      const lookup = argScalar(args[0]!, ctx);
      if (isCalcError(lookup)) return lookup;
      const view = argRange(args[1]!, ctx);
      if (isCalcError(view)) return view;
      const colIndex = argNumber(args[2]!, ctx);
      if (isCalcError(colIndex)) return colIndex;
      const col = Math.trunc(colIndex);
      if (col < 1) return VALUE_ERROR;
      if (col > view.cols) return REF_ERROR;
      const approximate = args[3] ? argLogical(args[3], ctx) : true;
      if (isCalcError(approximate)) return approximate;
      const length = view.effectiveRows;
      const index = matchScan(length, (i) => view.get(i, 0), lookup, approximate ? 1 : 0, ctx);
      return index < 0 ? NA : view.get(index, col - 1);
    },
  },

  HLOOKUP: {
    minArgs: 3,
    maxArgs: 4,
    fn: (args, ctx) => {
      const lookup = argScalar(args[0]!, ctx);
      if (isCalcError(lookup)) return lookup;
      const view = argRange(args[1]!, ctx);
      if (isCalcError(view)) return view;
      const rowIndex = argNumber(args[2]!, ctx);
      if (isCalcError(rowIndex)) return rowIndex;
      const row = Math.trunc(rowIndex);
      if (row < 1) return VALUE_ERROR;
      if (row > view.rows) return REF_ERROR;
      const approximate = args[3] ? argLogical(args[3], ctx) : true;
      if (isCalcError(approximate)) return approximate;
      const length = view.effectiveCols;
      const index = matchScan(length, (i) => view.get(0, i), lookup, approximate ? 1 : 0, ctx);
      return index < 0 ? NA : view.get(row - 1, index);
    },
  },

  LOOKUP: {
    minArgs: 2,
    maxArgs: 3,
    fn: (args, ctx) => {
      const lookup = argScalar(args[0]!, ctx);
      if (isCalcError(lookup)) return lookup;
      const view = argRange(args[1]!, ctx);
      if (isCalcError(view)) return view;
      const vector = vectorOf(view);
      if (!vector) return NA; // array form not supported
      const index = matchScan(effectiveVectorLength(view), vector, lookup, 1, ctx);
      if (index < 0) return NA;
      if (isMissing(args[2])) return vector(index);
      const resultView = argRange(args[2]!, ctx);
      if (isCalcError(resultView)) return resultView;
      const resultVector = vectorOf(resultView);
      if (!resultVector) return NA;
      return resultVector(index);
    },
  },

  XLOOKUP: {
    minArgs: 3,
    maxArgs: 6,
    fn: (args, ctx) => {
      const lookup = argScalar(args[0]!, ctx);
      if (isCalcError(lookup)) return lookup;
      const lookupView = argRange(args[1]!, ctx);
      if (isCalcError(lookupView)) return lookupView;
      const returnView = argRange(args[2]!, ctx);
      if (isCalcError(returnView)) return returnView;
      const lookupVector = vectorOf(lookupView);
      const returnVector = vectorOf(returnView);
      if (!lookupVector || !returnVector) return VALUE_ERROR;
      if (lookupView.rows !== returnView.rows || lookupView.cols !== returnView.cols) {
        return VALUE_ERROR;
      }
      const matchArg = isMissing(args[4]) ? 0 : argNumber(args[4]!, ctx);
      if (isCalcError(matchArg)) return matchArg;
      const searchArg = isMissing(args[5]) ? 1 : argNumber(args[5]!, ctx);
      if (isCalcError(searchArg)) return searchArg;
      const matchMode = Math.floor(matchArg);
      const searchMode = Math.floor(searchArg);
      if (![-1, 0, 1, 2].includes(matchMode)) return VALUE_ERROR;
      if (![-2, -1, 1, 2].includes(searchMode)) return VALUE_ERROR;

      const index = xmatchScan(
        effectiveVectorLength(lookupView),
        lookupVector,
        lookup,
        matchMode,
        searchMode < 0,
        ctx,
      );
      if (index < 0) return isMissing(args[3]) ? NA : argScalar(args[3]!, ctx);
      return returnVector(index);
    },
  },

  CHOOSE: {
    minArgs: 2,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => {
      const index = argNumber(args[0]!, ctx);
      if (isCalcError(index)) return index;
      const k = Math.trunc(index);
      if (k < 1 || k >= args.length) return VALUE_ERROR;
      return ctx.evaluate(args[k]!);
    },
  },

  OFFSET: {
    minArgs: 3,
    maxArgs: 5,
    volatile: true,
    fn: (args, ctx) => {
      const base = argRange(args[0]!, ctx);
      if (isCalcError(base)) return base;
      const rows = argNumber(args[1]!, ctx);
      if (isCalcError(rows)) return rows;
      const cols = argNumber(args[2]!, ctx);
      if (isCalcError(cols)) return cols;
      const height = isMissing(args[3]) ? base.rows : argNumber(args[3]!, ctx);
      if (isCalcError(height)) return height;
      const width = isMissing(args[4]) ? base.cols : argNumber(args[4]!, ctx);
      if (isCalcError(width)) return width;
      if (height < 1 || width < 1) return REF_ERROR;
      const startRow = base.startRow + Math.trunc(rows);
      const startCol = base.startCol + Math.trunc(cols);
      if (startRow < 0 || startCol < 0) return REF_ERROR;
      return new RangeView(
        ctx,
        base.sheet,
        startRow,
        startCol,
        startRow + Math.trunc(height) - 1,
        startCol + Math.trunc(width) - 1,
      );
    },
  },

  INDIRECT: {
    minArgs: 1,
    maxArgs: 2,
    volatile: true,
    fn: (args, ctx) => {
      const text = argText(args[0]!, ctx);
      if (isCalcError(text)) return text;
      // R1C1 mode (2nd arg FALSE) is not supported.
      const a1Mode = args[1] ? argLogical(args[1], ctx) : true;
      if (isCalcError(a1Mode)) return a1Mode;
      if (!a1Mode) return REF_ERROR;
      let target = parseReference(text);
      if (target?.type === 'name') {
        const source = ctx.definedName(target.name);
        target = source === undefined ? null : ctx.parseSubFormula(source);
      }
      if (target?.type !== 'ref' && target?.type !== 'range') return REF_ERROR;
      return ctx.evaluate(target);
    },
  },

  ROW: {
    minArgs: 0,
    maxArgs: 1,
    fn: (args, ctx) => {
      if (isMissing(args[0])) return ctx.currentRow + 1;
      const view = argRange(args[0]!, ctx);
      if (isCalcError(view)) return view;
      return view.startRow + 1;
    },
  },
  COLUMN: {
    minArgs: 0,
    maxArgs: 1,
    fn: (args, ctx) => {
      if (isMissing(args[0])) return ctx.currentCol + 1;
      const view = argRange(args[0]!, ctx);
      if (isCalcError(view)) return view;
      return view.startCol + 1;
    },
  },
  ROWS: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => {
      const view = argRange(args[0]!, ctx);
      return isCalcError(view) ? view : view.rows;
    },
  },
  COLUMNS: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => {
      const view = argRange(args[0]!, ctx);
      return isCalcError(view) ? view : view.cols;
    },
  },

  HYPERLINK: {
    minArgs: 1,
    maxArgs: 2,
    fn: (args, ctx) => {
      // The cell VALUE is the friendly name (or the link itself) — the
      // link behavior is presentation, not calculation.
      return argScalar(args[1] ?? args[0]!, ctx);
    },
  },
};
