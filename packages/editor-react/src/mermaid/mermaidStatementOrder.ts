/**
 * Mermaid rejects some sources because of the order of their statements, for
 * example a `deactivate` without an earlier `activate`. Removing a statement can
 * cause that, so these checks compare the source before and after an edit.
 */

import type { MermaidEditableDiagramKind } from './mermaidModel';
import { firstHeaderLine, readNamedStatements } from './mermaidStatementNames';

function sequenceProblem(lines: readonly string[]): string | null {
  const active = new Map<string, number>();
  let created: string | null = null;
  let destroyed: string | null = null;
  const endActivation = (id: string): string | null => {
    const count = active.get(id) ?? 0;
    active.set(id, count - 1);
    return count > 0 ? null : `“${id}” would be deactivated without being active.`;
  };
  for (const { start, names } of readNamedStatements('sequence', lines)) {
    if (names === null) return null;
    const line = lines[start];
    const [first, second] = names;
    if (!first) continue;
    let problem: string | null = null;
    if (/^\s*create\s/i.test(line)) created = first.id;
    else if (/^\s*destroy\s/i.test(line)) destroyed = first.id;
    else if (/^\s*activate\s/i.test(line)) active.set(first.id, (active.get(first.id) ?? 0) + 1);
    else if (/^\s*deactivate\s/i.test(line)) problem = endActivation(first.id);
    else if (second && second.group !== first.group) {
      if (created && second.id !== created) {
        return `“${created}” would be created without a message to it.`;
      }
      if (!created && destroyed && first.id !== destroyed && second.id !== destroyed) {
        return `“${destroyed}” would be destroyed without a message.`;
      }
      if (created) created = null;
      else destroyed = null;
      const operator = line.slice(first.end, second.start).trimEnd();
      if (operator.endsWith('+')) active.set(second.id, (active.get(second.id) ?? 0) + 1);
      else if (operator.endsWith('-')) problem = endActivation(first.id);
    }
    if (problem) return problem;
  }
  return created || destroyed
    ? `“${created ?? destroyed}” would be left without the message that creates or destroys it.`
    : null;
}

function gitProblem(lines: readonly string[]): string | null {
  const main = /mainBranchName["']?\s*:\s*["']?([^"'\s,}]+)/.exec(lines.join('\n'))?.[1] ?? 'main';
  const heads = new Map<string, string | null>([[main, null]]);
  const branches = new Map<string, string>();
  let current = main;
  const commit = (id: string) => {
    branches.set(id, current);
    heads.set(current, id);
  };
  for (let index = firstHeaderLine(lines) + 1; index < lines.length; index += 1) {
    const match = /^\s*(commit|branch|checkout|switch|merge|cherry-pick)\b\s*(.*)$/.exec(
      lines[index],
    );
    if (!match) continue;
    const name = /^(?:"([^"]*)"|(\S+))/.exec(match[2]);
    const branch = name?.[1] ?? name?.[2] ?? '';
    const id = /\bid\s*:\s*"([^"]*)"/.exec(match[2])?.[1];
    const head = heads.get(current) ?? null;
    switch (match[1]) {
      case 'commit':
        commit(id ?? `line ${index}`);
        break;
      case 'branch':
        if (heads.has(branch)) return `The branch “${branch}” would be created twice.`;
        heads.set(branch, head);
        current = branch;
        break;
      case 'checkout':
      case 'switch':
        if (!heads.has(branch)) return `The branch “${branch}” would not exist yet.`;
        current = branch;
        break;
      case 'merge': {
        const other = heads.get(branch) ?? null;
        if (!head || !other || head === other || branches.get(head) === branch) {
          return `There would be nothing to merge from “${branch}” into “${current}”.`;
        }
        commit(id ?? `line ${index}`);
        break;
      }
      default:
        if (!id || !head || !branches.has(id) || branches.get(id) === current) {
          return `The commit “${id ?? ''}” could not be cherry-picked.`;
        }
        commit(`line ${index}`);
    }
  }
  return null;
}

/** Why Mermaid would reject `after`, when it did not reject `before` for the same kind of reason. */
export function statementOrderProblem(
  kind: MermaidEditableDiagramKind,
  before: readonly string[],
  after: readonly string[],
): string | null {
  const check = kind === 'sequence' ? sequenceProblem : kind === 'git' ? gitProblem : null;
  return check && !check(before) ? check(after) : null;
}
