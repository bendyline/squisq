/**
 * Logical family. IF and the error handlers are LAZY on purpose: Excel's
 * `IF(TRUE, 1, 1/0)` is 1 — the untaken branch's error must never
 * propagate — and IFERROR's whole job is observing an error without
 * becoming one. IF and IFS return the branch itself, so a range stays a
 * range for the function around them: `SUM(IF(A1>0, B1:B9))`.
 */

import { NA, isCalcError } from '../errors.js';
import type { CalcFunctionDef } from '../evaluate.js';
import { argLogical, argScalar, collectLogicals } from './helpers.js';

const combine = (reduce: (values: boolean[]) => boolean): CalcFunctionDef => ({
  minArgs: 1,
  maxArgs: Number.POSITIVE_INFINITY,
  fn: (args, ctx) => {
    const values = collectLogicals(args, ctx);
    return isCalcError(values) ? values : reduce(values);
  },
});

export const logicalFunctions: Record<string, CalcFunctionDef> = {
  TRUE: { minArgs: 0, maxArgs: 0, fn: () => true },
  FALSE: { minArgs: 0, maxArgs: 0, fn: () => false },
  NOT: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => {
      const value = argLogical(args[0]!, ctx);
      return isCalcError(value) ? value : !value;
    },
  },
  IF: {
    minArgs: 1,
    maxArgs: 3,
    fn: (args, ctx) => {
      const condition = argLogical(args[0]!, ctx);
      if (isCalcError(condition)) return condition;
      const branch = args[condition ? 1 : 2];
      return branch ? ctx.evaluate(branch) : condition;
    },
  },
  IFS: {
    minArgs: 2,
    maxArgs: Number.POSITIVE_INFINITY,
    fn: (args, ctx) => {
      for (let i = 0; i + 1 < args.length; i += 2) {
        const condition = argLogical(args[i]!, ctx);
        if (isCalcError(condition)) return condition;
        if (condition) return ctx.evaluate(args[i + 1]!);
      }
      return NA;
    },
  },
  IFERROR: {
    minArgs: 2,
    maxArgs: 2,
    fn: (args, ctx) => {
      const value = argScalar(args[0]!, ctx);
      return isCalcError(value) ? argScalar(args[1]!, ctx) : value;
    },
  },
  IFNA: {
    minArgs: 2,
    maxArgs: 2,
    fn: (args, ctx) => {
      const value = argScalar(args[0]!, ctx);
      if (isCalcError(value) && value.code === '#N/A') return argScalar(args[1]!, ctx);
      return value;
    },
  },
  AND: combine((values) => values.every(Boolean)),
  OR: combine((values) => values.some(Boolean)),
  XOR: combine((values) => values.filter(Boolean).length % 2 === 1),
};
