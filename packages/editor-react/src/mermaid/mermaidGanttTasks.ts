/**
 * Gantt task lines and the edits that move a task between them. After the tags
 * Mermaid reads the data by position: `end`, `start, end`, or `id, start, end`.
 * A task with an id therefore always needs a start.
 */

import { decodeColons } from './mermaidEntities';

const TASK = /^(\s*(?:#\w+;|[^\s:%#;])[^:]*:)([^#;]*)(.*)$/;
const NOT_A_TASK =
  /^\s*(?:(?:title|dateFormat|axisFormat|tickInterval|includes|excludes|todayMarker|weekday|weekend|section|click)\s|(?:accTitle|accDescr|inclusiveEndDates|topAxis)\b)/i;
const TAGS = new Set(['active', 'done', 'crit', 'milestone', 'vert']);
const DEPENDENCY = /^(after|until)\s+(.+)$/;
const UNIT_MS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

export interface GanttTask {
  line: number;
  name: string;
  /** Null when the author gave the task no id. */
  id: string | null;
  /** The parts after the tags: `end`, `start, end`, or `id, start, end`. */
  data: readonly string[];
  /** Everything after the colon, as written. */
  text: string;
}

export type GanttEdit = { lines: string[] } | { reason: string };

function dataParts(text: string): { tags: string[]; data: string[] } {
  const parts = text.split(',');
  let tagCount = 0;
  while (tagCount < parts.length && TAGS.has(parts[tagCount].trim())) tagCount += 1;
  return { tags: parts.slice(0, tagCount), data: parts.slice(tagCount) };
}

export function readGanttTasks(lines: readonly string[]): GanttTask[] {
  return lines.flatMap((source, line) => {
    const match = NOT_A_TASK.test(source) ? null : TASK.exec(source);
    if (!match || !match[2].trim()) return [];
    const data = dataParts(match[2]).data.map((part) => part.trim());
    return {
      line,
      name: decodeColons(match[1].slice(0, -1).trim()),
      id: data.length > 2 && data[0] ? data[0] : null,
      data,
      text: match[2],
    };
  });
}

/** Replace the data of a task line. Parts that keep their place stay as written. */
function withData(source: string, data: readonly string[]): string {
  const match = TASK.exec(source);
  if (!match) return source;
  const written = dataParts(match[2]);
  const parts = data.map((value, index) =>
    written.data.length === data.length && written.data[index].trim() === value
      ? written.data[index]
      : ` ${value}`,
  );
  const lead = /^\s*/.exec(match[2])?.[0] ?? '';
  return `${match[1]}${lead}${[...written.tags, ...parts].join(',').trimStart()}${match[3]}`;
}

/** Whole-day dates of each task, or null where Mermaid's own calendar rules are needed. */
function taskDates(
  lines: readonly string[],
  tasks: readonly GanttTask[],
): ({ start: number; end: number } | null)[] {
  const format = lines.map((line) => /^\s*dateFormat\s+(\S+)/i.exec(line)?.[1]).find(Boolean);
  const plain =
    (format ?? 'YYYY-MM-DD') === 'YYYY-MM-DD' &&
    !lines.some((line) => /^\s*(?:excludes|inclusiveEndDates)\b/i.test(line));
  const dates: ({ start: number; end: number } | null)[] = [];
  const isoDate = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : Number.NaN;
  tasks.forEach((task, index) => {
    const end = task.data[task.data.length - 1];
    const written = task.data.length > 1 ? task.data[task.data.length - 2] : null;
    const after = written === null ? null : /^after\s+(.+)$/.exec(written);
    let start = Number.NaN;
    if (written === null) start = dates[index - 1]?.end ?? Number.NaN;
    else if (after) {
      start = Math.max(
        ...after[1].split(/\s+/).map((id) => {
          const position = tasks.findIndex((other) => other.id === id);
          return dates[position]?.end ?? Number.NaN;
        }),
      );
    } else start = isoDate(written);
    const duration = /^(\d+(?:\.\d+)?)(ms|s|m|h|d|w)$/.exec(end);
    const finish = duration ? start + Number(duration[1]) * UNIT_MS[duration[2]] : isoDate(end);
    dates.push(plain && Number.isFinite(start + finish) ? { start, end: finish } : null);
  });
  return dates;
}

function dayText(time: number | undefined): string | null {
  return time !== undefined && time % UNIT_MS.d === 0
    ? new Date(time).toISOString().slice(0, 10)
    : null;
}

/** What the task's start part says, or would say if the author had written one. */
function startOf(
  lines: readonly string[],
  tasks: readonly GanttTask[],
  position: number,
): string | null {
  const { data } = tasks[position];
  if (data.length > 1) return data[data.length - 2];
  const previous = tasks[position - 1];
  if (previous?.id) return `after ${previous.id}`;
  return dayText(taskDates(lines, tasks)[position]?.start);
}

/** Remove a task and let the tasks that depend on it start where it started. */
export function deleteGanttTask(lines: readonly string[], line: number): GanttEdit {
  const tasks = readGanttTasks(lines);
  const position = tasks.findIndex((task) => task.line === line);
  if (position < 0) return { reason: 'This task can only be deleted in Source.' };
  const { id } = tasks[position];
  const next: (string | null)[] = [...lines];
  next[line] = null;
  const start = startOf(lines, tasks, position);

  for (const task of tasks) {
    if (task.line === line) continue;
    const data: (string | null)[] = task.data.map((part, index) => {
      const dependency = index < task.data.length - 2 ? null : DEPENDENCY.exec(part);
      const ids = dependency?.[2].split(/\s+/) ?? [];
      if (!dependency || !id || !ids.includes(id)) return part;
      const kept = ids.filter((other) => other !== id);
      if (kept.length > 0) return `${dependency[1]} ${kept.join(' ')}`;
      // `until` names a start as an end date, which only a plain date can replace.
      return dependency[1] === 'until' && start?.startsWith('after ') ? null : start;
    });
    if (position === 0 && task === tasks[1] && data.length === 1) data.unshift(start);
    if (data.includes(null)) {
      return { reason: `“${task.name}” depends on this task; give it its own dates in Source.` };
    }
    next[task.line] = withData(
      lines[task.line],
      data.map((part) => part ?? ''),
    );
  }
  if (id) {
    lines.forEach((source, index) => {
      const click = /^(\s*click\s+)(\S+)(\s.*)$/i.exec(source);
      const ids = click?.[2].split(',') ?? [];
      if (!click || !ids.includes(id)) return;
      const kept = ids.filter((other) => other !== id);
      next[index] = kept.length > 0 ? `${click[1]}${kept.join(',')}${click[3]}` : null;
    });
  }
  return { lines: next.filter((source): source is string => source !== null) };
}

/** Stop a task from waiting for `dependency`. Without another one it keeps its date. */
export function disconnectGanttTask(
  lines: readonly string[],
  line: number,
  dependency: string,
): GanttEdit {
  const tasks = readGanttTasks(lines);
  const position = tasks.findIndex((task) => task.line === line);
  const task = tasks[position];
  const start = task && task.data.length > 1 ? task.data[task.data.length - 2] : '';
  const ids = /^after\s+(.+)$/.exec(start)?.[1].split(/\s+/) ?? [];
  if (!ids.includes(dependency)) {
    return { reason: 'This dependency can only be removed in Source.' };
  }
  const kept = ids.filter((id) => id !== dependency);
  const data = [...task.data];
  if (kept.length > 0) data[data.length - 2] = `after ${kept.join(' ')}`;
  else if (data.length === 2 && position > 0) data.shift();
  else {
    const date = dayText(taskDates(lines, tasks)[position]?.start);
    if (!date) {
      return { reason: 'Without this dependency the task needs a start date; set it in Source.' };
    }
    data[data.length - 2] = date;
  }
  const next = [...lines];
  next[line] = withData(lines[line], data);
  return { lines: next };
}

/** Let the task on `target` start after the one on `source`, which gets `newId` if it has no id. */
export function connectGanttTasks(
  lines: readonly string[],
  source: number,
  target: number,
  newId: string,
): GanttEdit {
  const tasks = readGanttTasks(lines);
  const from = tasks.findIndex((task) => task.line === source);
  const to = tasks.find((task) => task.line === target);
  if (from < 0 || !to) return { reason: 'These tasks can only be connected in Source.' };
  const next = [...lines];
  const id = tasks[from].id ?? newId;
  if (!tasks[from].id) {
    const start = startOf(lines, tasks, from);
    const end = tasks[from].data[tasks[from].data.length - 1];
    if (!start) {
      return { reason: `Give “${tasks[from].name}” an id and a start in Source first.` };
    }
    next[source] = withData(lines[source], [id, start, end]);
  }
  const data = [...to.data];
  if (data.length === 1) data.unshift(`after ${id}`);
  else {
    const start = data[data.length - 2];
    data[data.length - 2] = start.startsWith('after ') ? `${start} ${id}` : `after ${id}`;
  }
  next[target] = withData(lines[target], data);
  return { lines: next };
}

/** A new task line for the end of the chart. */
export function newGanttTask(
  lines: readonly string[],
  id: string,
): { statement: string; id: string | null } {
  const tasks = readGanttTasks(lines);
  const last = tasks[tasks.length - 1];
  if (last && !last.id) return { statement: '  New task :1d', id: null };
  const start = last ? `after ${last.id}` : new Date().toISOString().slice(0, 10);
  return { statement: `  New task :${id}, ${start}, 1d`, id };
}

/** The data for a copy of a task, with `id` in place of the task's own id. */
export function copiedGanttData(task: GanttTask, id: string): string {
  if (!task.id) return task.text;
  return withData(`copy:${task.text}`, [id, ...task.data.slice(1)]).slice('copy:'.length);
}
