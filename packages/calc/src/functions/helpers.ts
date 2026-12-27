/**
 * Argument plumbing shared by every function family — including the Excel
 * subtlety most reimplementations miss: aggregation functions treat DIRECT
 * arguments differently from RANGE CONTENTS. `SUM("3", TRUE)` is 4
 * (direct scalars coerce), but a range cell holding `"3"` or `TRUE`
 * contributes nothing. `visitAggregate` threads that distinction through.
 */

import type { Expr } from '../ast.js';
import { toLogical, toNumber, toText } from '../coerce.js';
import { VALUE_ERROR, isCalcError } from '../errors.js';
import { isRangeView, toScalar, type EvalContext, type RangeView } from '../evaluate.js';
import type { CalcErrorValue, CalcValue } from '../types.js';
import type { CellSlot } from '../workbook.js';

/**
 * Left out (`F(a)`) or left empty (`F(a,)`). Only for functions where Excel
 * treats the two the same: mostly, an empty argument is a blank value (0,
 * FALSE or ""), so `VLOOKUP(x,range,2,)` is an exact match. Those functions
 * test the argument itself.
 */
export const isMissing = (node: Expr | undefined): boolean =>
  node === undefined || node.type === 'missing';

export function argScalar(node: Expr, ctx: EvalContext): CalcValue {
  return toScalar(ctx.evaluate(node), ctx);
}

export function argNumber(node: Expr, ctx: EvalContext): number | CalcErrorValue {
  return toNumber(argScalar(node, ctx));
}

export function argText(node: Expr, ctx: EvalContext): string | CalcErrorValue {
  return toText(argScalar(node, ctx));
}

export function argLogical(node: Expr, ctx: EvalContext): boolean | CalcErrorValue {
  return toLogical(argScalar(node, ctx));
}

/** A reference or range argument; anything else is #VALUE!. */
export function argRange(node: Expr, ctx: EvalContext): RangeView | CalcErrorValue {
  const result = ctx.evaluate(node);
  if (isRangeView(result)) return result;
  if (isCalcError(result)) return result;
  return VALUE_ERROR;
}

export interface AggVisit {
  value: CalcValue;
  /** True when the value came out of a range/array, not a direct argument. */
  viaRange: boolean;
}

/**
 * Walk every value an aggregate sees, in argument order. Errors inside
 * ranges are DELIVERED (the caller decides; SUM propagates, COUNT skips…).
 * `skip` leaves out cells of a range.
 */
export function visitAggregate(
  args: Expr[],
  ctx: EvalContext,
  visit: (item: AggVisit) => void,
  skip?: (slot: CellSlot) => boolean,
): void {
  for (const node of args) {
    if (isMissing(node)) continue;
    if (node.type === 'array') {
      for (const row of node.rows) {
        for (const cellNode of row) {
          visit({ value: toScalar(ctx.evaluate(cellNode), ctx), viaRange: true });
        }
      }
      continue;
    }
    const result = ctx.evaluate(node);
    if (isRangeView(result)) {
      const { sheet, startRow, startCol } = result;
      result.forEach((value, row, col) => {
        const slot = skip && sheet.get(startRow + row, startCol + col);
        if (!slot || !skip(slot)) visit({ value, viaRange: true });
      });
    } else {
      visit({ value: result, viaRange: false });
    }
  }
}

/**
 * The numbers an arithmetic aggregate (SUM/AVERAGE/MIN/MAX/…) consumes:
 * range text/logicals/blanks skipped, direct scalars coerced, any error
 * propagated.
 */
export function collectAggregateNumbers(
  args: Expr[],
  ctx: EvalContext,
  skip?: (slot: CellSlot) => boolean,
): number[] | CalcErrorValue {
  const out: number[] = [];
  let error: CalcErrorValue | null = null;
  visitAggregate(
    args,
    ctx,
    ({ value, viaRange }) => {
      if (error) return;
      if (isCalcError(value)) {
        error = value;
        return;
      }
      if (value === null) return;
      if (viaRange) {
        if (typeof value === 'number') out.push(value);
        return;
      }
      const coerced = toNumber(value);
      if (isCalcError(coerced)) {
        error = coerced;
        return;
      }
      out.push(coerced);
    },
    skip,
  );
  return error ?? out;
}

/**
 * The logicals AND, OR and XOR consume. Direct text counts when it is "TRUE"
 * or "FALSE"; other text and blanks are ignored, and with nothing left the
 * result is #VALUE!.
 */
export function collectLogicals(args: Expr[], ctx: EvalContext): boolean[] | CalcErrorValue {
  const out: boolean[] = [];
  let error: CalcErrorValue | null = null;
  visitAggregate(args, ctx, ({ value, viaRange }) => {
    if (error) return;
    if (isCalcError(value)) {
      error = value;
      return;
    }
    if (value === null || (viaRange && typeof value === 'string')) return;
    const logical = toLogical(value);
    if (!isCalcError(logical)) out.push(logical);
  });
  return error ?? (out.length > 0 ? out : VALUE_ERROR);
}

/** Accessor for a one-row or one-column range; null for any other shape. */
export function vectorOf(view: RangeView): ((i: number) => CalcValue) | null {
  if (view.cols === 1) return (i) => view.get(i, 0);
  if (view.rows === 1) return (i) => view.get(0, i);
  return null;
}

/** Effective (used-extent-clamped) length of a vector view. */
export function effectiveVectorLength(view: RangeView): number {
  return view.cols === 1 ? view.effectiveRows : view.effectiveCols;
}
