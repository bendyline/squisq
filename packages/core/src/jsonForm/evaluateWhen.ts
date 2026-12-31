/**
 * Evaluate a `SquisqWhen` rule against the current root data. Pure;
 * renderers call this on every render with fresh data.
 */

import type { SquisqWhen } from './types.js';
import { getByPointer } from './pointer.js';

const MAX_CONDITION_REGEX_LENGTH = 256;
/** Matching steps one condition may take, about a tenth of a second. */
const MAX_CONDITION_REGEX_STEPS = 1e8;

/** What a quantifier can repeat, or a group that is still open. */
interface RegexGroup {
  /** Ways the text before the group can have matched. */
  waysIn: number;
  /** Ways through the alternatives read so far. */
  waysOut: number;
  /** Steps counted before the group. */
  stepsBefore: number;
  /** Holds a quantifier or an alternation at any depth: repeating it is exponential. */
  varies: boolean;
}

/**
 * An upper estimate of the steps a backtracking engine takes to find that
 * `pattern` does not match a text of `length` characters; Infinity for a
 * pattern that repeats a varying group or has two unbounded quantifiers.
 *
 * Each quantifier and each alternation multiplies the ways to reach what
 * follows it, and the engine tries them all before it gives up.
 */
function regexSteps(pattern: string, length: number): number {
  const reach = length + 1;
  const root: RegexGroup = { waysIn: 1, waysOut: 0, stepsBefore: 0, varies: false };
  const groups: RegexGroup[] = [];
  let ways = 1;
  let steps = 0;
  let unbounded = false;
  // The atom before a quantifier: the ways to reach it, and its steps for all of them.
  let atomWays = 1;
  let atomSteps = 0;

  for (let index = 0; index < pattern.length; index++) {
    if (ways > MAX_CONDITION_REGEX_STEPS) return Infinity;
    const ch = pattern[index]!;
    const group = groups[groups.length - 1] ?? root;

    if (ch === '(') {
      groups.push({ waysIn: ways, waysOut: 0, stepsBefore: steps, varies: false });
      if (pattern.startsWith('?:', index + 1)) index += 2;
      continue;
    }
    if (ch === '|') {
      group.varies = true;
      group.waysOut += ways;
      ways = group.waysIn;
      continue;
    }
    if (ch === ')') {
      if (!groups.pop()) return Infinity;
      const next = pattern[index + 1];
      if (group.varies && next && '*+?{'.includes(next)) return Infinity;
      if (group.varies) (groups[groups.length - 1] ?? root).varies = true;
      ways += group.waysOut;
      atomWays = group.waysIn;
      atomSteps = steps - group.stepsBefore;
      continue;
    }
    if ('*+?{'.includes(ch)) {
      let min = ch === '+' ? 1 : 0;
      let max = ch === '?' ? 1 : Infinity;
      if (ch === '{') {
        const bounds = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(index));
        if (!bounds) return Infinity;
        min = Number(bounds[1]);
        max = bounds[2] === undefined ? min : bounds[3] ? Number(bounds[3]) : Infinity;
        if (min > 1_000 || (max !== Infinity && max > 1_000)) return Infinity;
        index += bounds[0].length - 1;
      }
      if (max === Infinity) {
        if (unbounded) return Infinity;
        unbounded = true;
      }
      if (pattern[index + 1] === '?') index += 1; // lazy: the same choices, tried in another order
      group.varies = true;
      steps += atomSteps * (max === Infinity ? Math.max(min, reach) : max);
      ways = atomWays * Math.max(1, Math.min(max, reach) - Math.min(min, reach) + 1);
      continue;
    }

    // One character, class or escape.
    if (ch === '\\') {
      index += 1;
      if (index >= pattern.length) return Infinity;
    } else if (ch === '[') {
      for (index += 1; pattern[index] !== ']'; index++) {
        if (pattern[index] === '\\') index += 1;
        if (index >= pattern.length) return Infinity;
      }
    }
    atomWays = ways;
    atomSteps = ways;
    steps += ways;
  }

  if (groups.length > 0) return Infinity;
  // Without an anchor the engine starts again at every character.
  const anchored = pattern.startsWith('^') && root.waysOut === 0;
  return steps * (anchored ? 1 : reach);
}

/**
 * Reject regex features that cannot be evaluated with a predictable cost in
 * JavaScript's backtracking engine, and patterns that could take too many steps
 * on a text of `textLength` characters. JSON Form conditions are intended for
 * small validation-style matches, so a conservative false negative is safer
 * than allowing authored schemas to freeze the render thread.
 */
export function isSafeConditionRegex(pattern: string, textLength = 1_000): boolean {
  if (pattern.length === 0 || pattern.length > MAX_CONDITION_REGEX_LENGTH) return false;
  if (/\\[1-9]|\(\?[=!<]/.test(pattern)) return false;
  return regexSteps(pattern, textLength) <= MAX_CONDITION_REGEX_STEPS;
}

export function evaluateWhen(when: SquisqWhen, rootData: unknown): boolean {
  const actual = getByPointer(rootData, when.field);

  if (when.equals !== undefined) {
    return deepEqual(actual, when.equals);
  }
  if (when.oneOf !== undefined) {
    return when.oneOf.some((v) => deepEqual(actual, v));
  }
  if (when.matches !== undefined) {
    if (typeof actual !== 'string' || actual.length > 100_000) return false;
    if (!isSafeConditionRegex(when.matches, actual.length)) return false;
    try {
      return new RegExp(when.matches).test(actual);
    } catch {
      return false;
    }
  }
  if (when.truthy !== undefined) {
    return Boolean(actual) === when.truthy;
  }
  // No operator specified — defaults to "field has any defined value".
  return actual !== undefined && actual !== null;
}

/**
 * Resolve a `boolean | SquisqWhen` flag (used by `hidden`/`disabled`)
 * to a final boolean. Literal booleans pass through.
 */
export function resolveFlag(flag: boolean | SquisqWhen | undefined, rootData: unknown): boolean {
  if (flag === undefined) return false;
  if (typeof flag === 'boolean') return flag;
  return evaluateWhen(flag, rootData);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (Array.isArray(b)) return false;
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  const bk = Object.keys(bo);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => deepEqual(ao[k], bo[k]));
}
