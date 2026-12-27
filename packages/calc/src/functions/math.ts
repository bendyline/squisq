/** Math + statistical aggregates, SUBTOTAL, and the criteria family. */

import type { Expr } from '../ast.js';
import {
  buildCriteria,
  ceilDecimal,
  floorDecimal,
  numberFromText,
  roundDecimal,
  type CriteriaPredicate,
  type RoundingMode,
} from '../coerce.js';
import { DIV0, NUM_ERROR, VALUE_ERROR, isCalcError } from '../errors.js';
import {
  RangeView,
  power,
  type CalcFunctionDef,
  type EvalContext,
  type EvalResult,
} from '../evaluate.js';
import type { CalcErrorValue } from '../types.js';
import type { CellSlot } from '../workbook.js';
import {
  argNumber,
  argRange,
  argScalar,
  collectAggregateNumbers,
  isMissing,
  visitAggregate,
} from './helpers.js';

const num = (
  fn: (x: number) => number | CalcErrorValue,
): ((args: Expr[], ctx: EvalContext) => EvalResult) => {
  return (args, ctx) => {
    const x = argNumber(args[0]!, ctx);
    if (isCalcError(x)) return x;
    const result = fn(x);
    if (isCalcError(result)) return result;
    return Number.isFinite(result) ? result : NUM_ERROR;
  };
};

function sumOf(values: number[]): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

const minOf = (values: number[]): number => values.reduce((a, b) => Math.min(a, b), Infinity);
const maxOf = (values: number[]): number => values.reduce((a, b) => Math.max(a, b), -Infinity);

function variance(values: number[], population: boolean): number | CalcErrorValue {
  const n = values.length;
  if (n < (population ? 1 : 2)) return DIV0;
  const mean = sumOf(values) / n;
  let acc = 0;
  for (const value of values) acc += (value - mean) * (value - mean);
  return acc / (population ? n : n - 1);
}

const aggregate = (
  reduce: (values: number[]) => number | CalcErrorValue,
): ((args: Expr[], ctx: EvalContext) => EvalResult) => {
  return (args, ctx) => {
    const values = collectAggregateNumbers(args, ctx);
    if (isCalcError(values)) return values;
    return reduce(values);
  };
};

const rounding = (mode: RoundingMode, minArgs = 2): CalcFunctionDef => ({
  minArgs,
  maxArgs: 2,
  fn: (args, ctx) => {
    const x = argNumber(args[0]!, ctx);
    if (isCalcError(x)) return x;
    const digits = args[1] ? argNumber(args[1], ctx) : 0;
    if (isCalcError(digits)) return digits;
    return roundDecimal(x, digits, mode);
  },
});

/** CEILING/FLOOR: `x` to a multiple of `significance`. */
function toMultiple(x: number, significance: number, round: (ratio: number) => number): number {
  return Number((round(x / significance) * significance).toPrecision(15));
}

function logarithm(x: number, base: number): number {
  const result = base === 10 ? Math.log10(x) : Math.log(x) / Math.log(base);
  // The division is a little off for whole powers: LOG(125,5) has to be 3.
  const whole = Math.round(result);
  return base ** whole === x ? whole : result;
}

interface CriteriaPair {
  view: RangeView;
  matches: CriteriaPredicate;
}

type CriteriaMode = 'sum' | 'count' | 'average' | 'max' | 'min';

/**
 * COUNTIF/SUMIF/AVERAGEIF and the -IFS family, over ranges of one shape: the
 * cells whose criteria all match. `valueView` is null when they are only counted.
 */
function aggregateMatches(
  ctx: EvalContext,
  valueView: RangeView | null,
  pairs: CriteriaPair[],
  mode: CriteriaMode,
): number | CalcErrorValue {
  const views = pairs.map(({ view }) => view);
  if (valueView) views.push(valueView);
  const effRows = Math.max(...views.map((view) => view.effectiveRows));
  const effCols = Math.max(...views.map((view) => view.effectiveCols));
  ctx.budget.charge(effRows * effCols * (pairs.length + 1));

  let count = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let r = 0; r < effRows; r++) {
    for (let c = 0; c < effCols; c++) {
      if (!pairs.every(({ view, matches }) => matches(view.get(r, c)))) continue;
      if (!valueView) {
        count++;
        continue;
      }
      const value = valueView.get(r, c);
      if (isCalcError(value)) return value;
      if (typeof value !== 'number') continue; // non-numeric never aggregates
      count++;
      sum += value;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  switch (mode) {
    case 'count': {
      // The cells past the used extent are blank in every range.
      const { rows, cols } = pairs[0]!.view;
      const beyond = pairs.every(({ matches }) => matches(null));
      return beyond ? count + rows * cols - effRows * effCols : count;
    }
    case 'sum':
      return sum;
    case 'average':
      return count === 0 ? DIV0 : sum / count;
    case 'max':
      return count === 0 ? 0 : max;
    case 'min':
      return count === 0 ? 0 : min;
  }
}

/** COUNTIF, SUMIF and AVERAGEIF: one criterion, and an optional range to aggregate. */
function singleCriterion(
  args: Expr[],
  ctx: EvalContext,
  mode: CriteriaMode,
): number | CalcErrorValue {
  const view = argRange(args[0]!, ctx);
  if (isCalcError(view)) return view;
  const matches = buildCriteria(argScalar(args[1]!, ctx));
  if (mode === 'count') return aggregateMatches(ctx, null, [{ view, matches }], mode);
  const values = isMissing(args[2]) ? view : argRange(args[2]!, ctx);
  if (isCalcError(values)) return values;
  // Excel only takes the top-left cell of this range; the shape is the other one's.
  const { sheet, startRow, startCol } = values;
  const endRow = startRow + view.rows - 1;
  const endCol = startCol + view.cols - 1;
  const valueView = new RangeView(ctx, sheet, startRow, startCol, endRow, endCol);
  return aggregateMatches(ctx, valueView, [{ view, matches }], mode);
}

/**
 * SUMIFS/COUNTIFS/AVERAGEIFS/MAXIFS/MINIFS. COUNTIFS is all pairs; the
 * others lead with the aggregation range. Every range must match the
 * first's dimensions (#VALUE! otherwise — Excel's rule), and criteria pairs
 * AND together.
 */
function multiCriteria(args: Expr[], ctx: EvalContext, mode: CriteriaMode): EvalResult {
  const pairArgs = mode === 'count' ? args : args.slice(1);
  if (pairArgs.length === 0 || pairArgs.length % 2 !== 0) return VALUE_ERROR;

  const valueView = mode === 'count' ? null : argRange(args[0]!, ctx);
  if (isCalcError(valueView)) return valueView;

  const pairs: CriteriaPair[] = [];
  for (let i = 0; i < pairArgs.length; i += 2) {
    const view = argRange(pairArgs[i]!, ctx);
    if (isCalcError(view)) return view;
    pairs.push({ view, matches: buildCriteria(argScalar(pairArgs[i + 1]!, ctx)) });
  }

  const { rows, cols } = valueView ?? pairs[0]!.view;
  if (pairs.some(({ view }) => view.rows !== rows || view.cols !== cols)) return VALUE_ERROR;
  return aggregateMatches(ctx, valueView, pairs, mode);
}

/** SUBTOTAL leaves out the cells that hold a subtotal themselves. */
const isSubtotal = (slot: CellSlot): boolean => slot.subtotal === true;

/** The SUBTOTAL function_num table (10x-codes ignore manual-hide — no such concept here). */
// Codes 2 (COUNT) and 3 (COUNTA) are handled inline in SUBTOTAL — they
// count by type and cannot use the numeric collector.
const SUBTOTAL_OPS: Readonly<Record<number, (values: number[]) => number | CalcErrorValue>> = {
  1: (v) => (v.length === 0 ? DIV0 : sumOf(v) / v.length),
  4: (v) => (v.length === 0 ? 0 : maxOf(v)),
  5: (v) => (v.length === 0 ? 0 : minOf(v)),
  6: (v) => v.reduce((a, b) => a * b, 1),
  7: (v) => {
    const variance7 = variance(v, false);
    return isCalcError(variance7) ? variance7 : Math.sqrt(variance7);
  },
  8: (v) => {
    const variance8 = variance(v, true);
    return isCalcError(variance8) ? variance8 : Math.sqrt(variance8);
  },
  9: sumOf,
  10: (v) => variance(v, false),
  11: (v) => variance(v, true),
};

export const mathFunctions: Record<string, CalcFunctionDef> = {
  SUM: { minArgs: 1, maxArgs: Number.POSITIVE_INFINITY, fn: aggregate(sumOf) },
  PRODUCT: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => v.reduce((a, b) => a * b, 1)),
  },
  MIN: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => (v.length === 0 ? 0 : minOf(v))),
  },
  MAX: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => (v.length === 0 ? 0 : maxOf(v))),
  },
  AVERAGE: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => (v.length === 0 ? DIV0 : sumOf(v) / v.length)),
  },
  MEDIAN: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => {
      if (v.length === 0) return NUM_ERROR;
      const sorted = [...v].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    }),
  },
  STDEV: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => {
      const varianceValue = variance(v, false);
      return isCalcError(varianceValue) ? varianceValue : Math.sqrt(varianceValue);
    }),
  },
  'STDEV.S': {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => {
      const varianceValue = variance(v, false);
      return isCalcError(varianceValue) ? varianceValue : Math.sqrt(varianceValue);
    }),
  },
  STDEVP: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => {
      const varianceValue = variance(v, true);
      return isCalcError(varianceValue) ? varianceValue : Math.sqrt(varianceValue);
    }),
  },
  'STDEV.P': {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => {
      const varianceValue = variance(v, true);
      return isCalcError(varianceValue) ? varianceValue : Math.sqrt(varianceValue);
    }),
  },
  VAR: { minArgs: 1, maxArgs: Number.POSITIVE_INFINITY, fn: aggregate((v) => variance(v, false)) },
  'VAR.S': {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => variance(v, false)),
  },
  VARP: { minArgs: 1, maxArgs: Number.POSITIVE_INFINITY, fn: aggregate((v) => variance(v, true)) },
  'VAR.P': {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: aggregate((v) => variance(v, true)),
  },

  COUNT: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => {
      let count = 0;
      visitAggregate(args, ctx, ({ value, viaRange }) => {
        if (isCalcError(value) || value === null) return;
        if (typeof value === 'number') {
          count++;
          return;
        }
        // Direct args: numeric text and booleans count; range contents don't.
        if (!viaRange && (typeof value === 'boolean' || numberFromText(value) !== null)) count++;
      });
      return count;
    },
  },
  COUNTA: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => {
      let count = 0;
      visitAggregate(args, ctx, ({ value }) => {
        if (value !== null) count++;
      });
      return count;
    },
  },
  COUNTBLANK: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => {
      const view = argRange(args[0]!, ctx);
      if (isCalcError(view)) return view;
      let blank = 0;
      view.forEach((value) => {
        if (value === null || value === '') blank++;
      });
      // Cells beyond the used extent are blank too — logical minus non-blank.
      const logical = view.rows * view.cols;
      const effective = view.effectiveRows * view.effectiveCols;
      return blank + (logical - effective);
    },
  },
  COUNTIF: {
    minArgs: 2,
    maxArgs: 2,
    fn: (args, ctx) => singleCriterion(args, ctx, 'count'),
  },
  SUMIF: {
    minArgs: 2,
    maxArgs: 3,
    fn: (args, ctx) => singleCriterion(args, ctx, 'sum'),
  },
  AVERAGEIF: {
    minArgs: 2,
    maxArgs: 3,
    fn: (args, ctx) => singleCriterion(args, ctx, 'average'),
  },
  SUMIFS: {
    minArgs: 3,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => multiCriteria(args, ctx, 'sum'),
  },
  COUNTIFS: {
    minArgs: 2,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => multiCriteria(args, ctx, 'count'),
  },
  AVERAGEIFS: {
    minArgs: 3,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => multiCriteria(args, ctx, 'average'),
  },
  MAXIFS: {
    minArgs: 3,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => multiCriteria(args, ctx, 'max'),
  },
  MINIFS: {
    minArgs: 3,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => multiCriteria(args, ctx, 'min'),
  },

  SUMPRODUCT: {
    minArgs: 1,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => {
      const views = args.map((node) => argRange(node, ctx));
      for (const view of views) if (isCalcError(view)) return view;
      const first = views[0]! as Exclude<(typeof views)[number], CalcErrorValue>;
      const rows = first.rows;
      const cols = first.cols;
      for (const view of views) {
        const v = view as Exclude<(typeof views)[number], CalcErrorValue>;
        if (v.rows !== rows || v.cols !== cols) return VALUE_ERROR;
      }
      let total = 0;
      const effRows = first.effectiveRows;
      const effCols = first.effectiveCols;
      ctx.budget.charge(effRows * effCols * views.length);
      for (let r = 0; r < effRows; r++) {
        for (let c = 0; c < effCols; c++) {
          let product = 1;
          for (const view of views) {
            const v = view as Exclude<(typeof views)[number], CalcErrorValue>;
            const value = v.get(r, c);
            if (isCalcError(value)) return value;
            product *= typeof value === 'number' ? value : 0;
          }
          total += product;
        }
      }
      return total;
    },
  },
  SUBTOTAL: {
    minArgs: 2,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => {
      const code = argNumber(args[0]!, ctx);
      if (isCalcError(code)) return code;
      const whole = Math.trunc(code);
      if ((whole > 11 && whole < 101) || whole > 111 || whole < 1) return VALUE_ERROR;
      const op = whole % 100;
      // COUNT (2) and COUNTA (3) count by TYPE, not by numeric value — they
      // cannot ride the numeric collector, which drops text wholesale.
      if (op === 2 || op === 3) {
        let count = 0;
        visitAggregate(
          args.slice(1),
          ctx,
          ({ value }) => {
            if (op === 2 ? typeof value === 'number' : value !== null) count++;
          },
          isSubtotal,
        );
        return count;
      }
      const reduce = SUBTOTAL_OPS[op];
      if (!reduce) return VALUE_ERROR;
      const values = collectAggregateNumbers(args.slice(1), ctx, isSubtotal);
      if (isCalcError(values)) return values;
      return reduce(values);
    },
  },

  ABS: { minArgs: 1, maxArgs: 1, fn: num(Math.abs) },
  SQRT: { minArgs: 1, maxArgs: 1, fn: num((x) => (x < 0 ? NUM_ERROR : Math.sqrt(x))) },
  EXP: { minArgs: 1, maxArgs: 1, fn: num(Math.exp) },
  LN: { minArgs: 1, maxArgs: 1, fn: num((x) => (x <= 0 ? NUM_ERROR : Math.log(x))) },
  LOG10: { minArgs: 1, maxArgs: 1, fn: num((x) => (x <= 0 ? NUM_ERROR : logarithm(x, 10))) },
  LOG: {
    minArgs: 1,
    maxArgs: 2,
    fn: (args, ctx) => {
      const x = argNumber(args[0]!, ctx);
      if (isCalcError(x)) return x;
      const base = args[1] ? argNumber(args[1], ctx) : 10;
      if (isCalcError(base)) return base;
      if (x <= 0 || base <= 0 || base === 1) return NUM_ERROR;
      return logarithm(x, base);
    },
  },
  SIGN: { minArgs: 1, maxArgs: 1, fn: num(Math.sign) },
  INT: { minArgs: 1, maxArgs: 1, fn: num(floorDecimal) },
  TRUNC: rounding('down', 1),
  ROUND: rounding('half'),
  ROUNDUP: rounding('up'),
  ROUNDDOWN: rounding('down'),
  MOD: {
    minArgs: 2,
    maxArgs: 2,
    fn: (args, ctx) => {
      const x = argNumber(args[0]!, ctx);
      if (isCalcError(x)) return x;
      const y = argNumber(args[1]!, ctx);
      if (isCalcError(y)) return y;
      if (y === 0) return DIV0;
      // Excel MOD takes the sign of the DIVISOR.
      return x - y * Math.floor(x / y);
    },
  },
  POWER: {
    minArgs: 2,
    maxArgs: 2,
    fn: (args, ctx) => {
      const x = argNumber(args[0]!, ctx);
      if (isCalcError(x)) return x;
      const y = argNumber(args[1]!, ctx);
      if (isCalcError(y)) return y;
      return power(x, y);
    },
  },
  CEILING: {
    minArgs: 1,
    maxArgs: 2,
    fn: (args, ctx) => {
      const x = argNumber(args[0]!, ctx);
      if (isCalcError(x)) return x;
      const significance = args[1] ? argNumber(args[1], ctx) : 1;
      if (isCalcError(significance)) return significance;
      if (significance === 0) return 0;
      if (x > 0 && significance < 0) return NUM_ERROR;
      return toMultiple(x, significance, ceilDecimal);
    },
  },
  FLOOR: {
    minArgs: 1,
    maxArgs: 2,
    fn: (args, ctx) => {
      const x = argNumber(args[0]!, ctx);
      if (isCalcError(x)) return x;
      const significance = args[1] ? argNumber(args[1], ctx) : 1;
      if (isCalcError(significance)) return significance;
      if (significance === 0) return x === 0 ? 0 : DIV0;
      if (x > 0 && significance < 0) return NUM_ERROR;
      return toMultiple(x, significance, floorDecimal);
    },
  },
  PI: { minArgs: 0, maxArgs: 0, fn: () => Math.PI },
  RAND: { minArgs: 0, maxArgs: 0, volatile: true, fn: () => Math.random() },
  RANDBETWEEN: {
    minArgs: 2,
    maxArgs: 2,
    volatile: true,
    fn: (args, ctx) => {
      const low = argNumber(args[0]!, ctx);
      if (isCalcError(low)) return low;
      const high = argNumber(args[1]!, ctx);
      if (isCalcError(high)) return high;
      const lo = Math.ceil(low);
      const hi = Math.floor(high);
      if (hi < lo) return NUM_ERROR;
      return lo + Math.floor(Math.random() * (hi - lo + 1));
    },
  },
};
