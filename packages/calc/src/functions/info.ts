/**
 * Information family. The IS* functions never propagate an error, because
 * observing one is their purpose. ISEVEN and ISODD are arithmetic and do.
 */

import { NA, isCalcError } from '../errors.js';
import type { CalcFunctionDef } from '../evaluate.js';
import { argNumber, argScalar } from './helpers.js';

export const infoFunctions: Record<string, CalcFunctionDef> = {
  ISBLANK: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => argScalar(args[0]!, ctx) === null,
  },
  ISNUMBER: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => typeof argScalar(args[0]!, ctx) === 'number',
  },
  ISTEXT: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => typeof argScalar(args[0]!, ctx) === 'string',
  },
  ISNONTEXT: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => typeof argScalar(args[0]!, ctx) !== 'string',
  },
  ISLOGICAL: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => typeof argScalar(args[0]!, ctx) === 'boolean',
  },
  ISERROR: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => isCalcError(argScalar(args[0]!, ctx)),
  },
  ISERR: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => {
      const value = argScalar(args[0]!, ctx);
      return isCalcError(value) && value.code !== '#N/A';
    },
  },
  ISNA: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => {
      const value = argScalar(args[0]!, ctx);
      return isCalcError(value) && value.code === '#N/A';
    },
  },
  ISEVEN: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => {
      const value = argNumber(args[0]!, ctx);
      if (isCalcError(value)) return value;
      return Math.trunc(value) % 2 === 0;
    },
  },
  ISODD: {
    minArgs: 1,
    maxArgs: 1,
    fn: (args, ctx) => {
      const value = argNumber(args[0]!, ctx);
      if (isCalcError(value)) return value;
      return Math.abs(Math.trunc(value)) % 2 === 1;
    },
  },
  NA: { minArgs: 0, maxArgs: 0, fn: () => NA },
};
