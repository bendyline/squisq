/**
 * Plain-text selection conversions used by the toolbar's Convert menu.
 * Keeping delimiter detection separate from the editor integrations makes
 * the behavior identical in Monaco and Tiptap.
 */

export interface SelectionTaskItem {
  checked: boolean;
  text: string;
}

type CandidateDelimiter = 'pipe' | 'comma' | 'tab' | 'multispace';

/** Selected lines that hold text, with their edges as they are. */
function linesWithText(text: string): string[] {
  return text.split(/\r\n?|\n/).filter((line) => line.trim().length > 0);
}

/** Non-empty selected lines, trimmed without changing their order. */
export function selectionLines(text: string): string[] {
  return linesWithText(text).map((line) => line.trim());
}

function splitPipeLine(line: string): string[] {
  let value = line.trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1);

  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '\\' && value[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (char === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

/** A small CSV-row parser so quoted commas remain inside their cell. */
function splitCommaLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"' && !quoted && cell.trim().length === 0) {
      // A quote only opens CSV quoting at the start of a field. Literal
      // quotes elsewhere (for example 5" screen) remain part of the value.
      quoted = true;
      cell = '';
    } else if (char === '"' && quoted) {
      if (line[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
      }
    } else if (char === ',' && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  if (quoted) return line.split(',').map((value) => value.trim());
  cells.push(cell.trim());
  return cells;
}

function splitLine(line: string, delimiter: CandidateDelimiter): string[] {
  switch (delimiter) {
    case 'pipe':
      return splitPipeLine(line);
    case 'comma':
      return splitCommaLine(line);
    case 'tab':
      return line
        .trim()
        .split('\t')
        .map((cell) => cell.trim());
    case 'multispace':
      return line
        .trim()
        .split(/[ \u00a0]{2,}/)
        .map((cell) => cell.trim());
  }
}

/** The `| --- | :-: |` line of a Markdown table: how its columns align, not data. */
function isDelimiterRow(cells: string[]): boolean {
  return cells.every((cell) => /^:?-+:?$/.test(cell));
}

/** Every row has the same number of cells, and there are at least two. */
function isTable(rows: string[][]): boolean {
  return rows[0].length >= 2 && rows.every((row) => row.length === rows[0].length);
}

/**
 * Tab-separated cells of untrimmed lines, where an edge tab stands beside an
 * empty cell. An edge column that is empty in every row is only indentation.
 */
function splitTabLines(lines: string[]): string[][] {
  const rows = lines.map((line) => line.split('\t').map((cell) => cell.trim()));
  while (rows.every((row) => row[0] === '')) rows.forEach((row) => row.shift());
  while (rows.every((row) => row[row.length - 1] === '')) rows.forEach((row) => row.pop());
  return rows;
}

/**
 * Detect a delimiter only when at least two lines use it and every line
 * produces the same number of columns. Inconsistent prose therefore falls
 * back to a useful one-column table instead of losing text.
 */
export function selectionToTable(text: string): string[][] {
  const untrimmed = linesWithText(text);
  const lines = untrimmed.map((line) => line.trim());
  const candidates: CandidateDelimiter[] = ['pipe', 'comma', 'tab', 'multispace'];

  if (lines.length >= 2) {
    for (const delimiter of candidates) {
      if (delimiter === 'tab') {
        const rows = splitTabLines(untrimmed);
        if (isTable(rows)) return rows;
      }
      const rows = lines.map((line) => splitLine(line, delimiter));
      if (delimiter === 'pipe' && rows[1].length === rows[0].length && isDelimiterRow(rows[1])) {
        rows.splice(1, 1);
      }
      if (isTable(rows)) return rows;
    }
  }

  return lines.map((line) => [line]);
}

function escapeTableCell(cell: string): string {
  return cell.replace(/\|/g, '\\|');
}

/** Render a selection as a GFM table, using its first row as the header. */
export function selectionToTableMarkdown(text: string): string {
  const rows = selectionToTable(text);
  if (rows.length === 0) return '';

  const formatRow = (row: string[]) => `| ${row.map(escapeTableCell).join(' | ')} |`;
  // Text that is a Markdown table already keeps the alignment of its columns.
  const second = splitPipeLine(selectionLines(text)[1] ?? '');
  const separator =
    second.length === rows[0].length && isDelimiterRow(second) ? second : rows[0].map(() => '---');
  return [formatRow(rows[0]), formatRow(separator), ...rows.slice(1).map(formatRow)].join('\n');
}

/** Convert selected lines to task items, normalizing existing list markers. */
export function selectionToTaskItems(text: string): SelectionTaskItem[] {
  return selectionLines(text).map((line) => {
    const task = /^[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(line);
    if (task) return { checked: task[1].toLowerCase() === 'x', text: task[2].trim() };

    const withoutListMarker = line.replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, '');
    return { checked: false, text: withoutListMarker.trim() };
  });
}

export function selectionToTaskListMarkdown(text: string): string {
  return selectionToTaskItems(text)
    .map((item) => `- [${item.checked ? 'x' : ' '}] ${item.text}`)
    .join('\n');
}
