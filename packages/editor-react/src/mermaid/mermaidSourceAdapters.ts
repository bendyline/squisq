/**
 * Loss-minimizing structured adapters for Mermaid grammars whose databases are
 * not exposed through Mermaid's public API. The Mermaid fence remains the
 * source of truth: every gesture rewrites a small, ordinary source statement.
 */

import type {
  MermaidDiagramProperty,
  MermaidEditCapabilities,
  MermaidEditableEdge,
  MermaidEditableNode,
  MermaidEditableText,
  MermaidFlowchartDirection,
  MermaidSourceEditableModel,
} from './mermaidModel';
import { decodeColons, encodeColons } from './mermaidEntities';
import {
  connectGanttTasks,
  copiedGanttData,
  deleteGanttTask,
  disconnectGanttTask,
  newGanttTask,
  readGanttTasks,
  type GanttEdit,
} from './mermaidGanttTasks';
import type { MermaidSourceEditResult } from './mermaidSourceOps';
import {
  firstHeaderLine,
  mentionsId,
  readNamedStatements,
  type NamedStatement,
  type StatementName,
} from './mermaidStatementNames';
import { statementOrderProblem } from './mermaidStatementOrder';

/** Dots and dashes only join words, so that `Web-->API` is read as two ids. */
const ID = '[A-Za-z_][A-Za-z0-9_]*(?:[.-][A-Za-z0-9_]+)*';
const DIRECTIONS: readonly MermaidFlowchartDirection[] = ['TB', 'BT', 'LR', 'RL'];
const DIRECTION_OPTIONS = [
  { value: 'LR', label: 'Left to right' },
  { value: 'TB', label: 'Top to bottom' },
  { value: 'RL', label: 'Right to left' },
  { value: 'BT', label: 'Bottom to top' },
] as const;

const BASE_CAPABILITIES: MermaidEditCapabilities = {
  addNode: true,
  renameNode: true,
  duplicateNode: true,
  deleteNode: true,
  connect: false,
  disconnect: false,
  edgeLabel: false,
  shape: false,
  direction: false,
  properties: true,
};

function capabilities(overrides: Partial<MermaidEditCapabilities> = {}): MermaidEditCapabilities {
  return { ...BASE_CAPABILITIES, ...overrides };
}

function linesOf(source: string): string[] {
  return source.split(/\r?\n/);
}

function sourceResult(source: string, lines: readonly string[]): MermaidSourceEditResult {
  const next = lines.join(source.includes('\r\n') ? '\r\n' : '\n');
  return next === source
    ? { ok: false, source, reason: 'The diagram is unchanged.' }
    : { ok: true, source: next };
}

function failure(source: string, reason: string): MermaidSourceEditResult {
  return { ok: false, source, reason };
}

function indentation(line: string): string {
  return /^\s*/.exec(line)?.[0] ?? '';
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function safeId(value: string): boolean {
  return new RegExp(`^${ID}$`).test(value);
}

function nextId(nodes: readonly MermaidEditableNode[], base: string): string {
  const ids = new Set(nodes.map((node) => node.id));
  if (!ids.has(base)) return base;
  let suffix = 2;
  while (ids.has(`${base}${suffix}`)) suffix += 1;
  return `${base}${suffix}`;
}

function node(
  id: string,
  label: string,
  line: number,
  extra: Readonly<Record<string, string | number | boolean>> = {},
): MermaidEditableNode {
  return {
    id,
    domId: id,
    label,
    shape: 'rect',
    classes: [],
    origin: { line, ...extra },
  };
}

function edge(
  id: string,
  source: string,
  target: string,
  label: string,
  line: number,
  extra: Readonly<Record<string, string | number | boolean>> = {},
): MermaidEditableEdge {
  return { id, source, target, label, origin: { line, ...extra } };
}

function sourceLine(
  item: MermaidEditableNode | MermaidEditableEdge | MermaidEditableText,
): number | null {
  const line = item.origin?.line;
  return typeof line === 'number' ? line : null;
}

function propertyLine(
  lines: readonly string[],
  id: string,
  label: string,
  keyword = id,
  options: Partial<MermaidDiagramProperty> = {},
): MermaidDiagramProperty {
  const match = lines
    .map((line) => new RegExp(`^\\s*${keyword}\\s+(.+?)\\s*$`, 'i').exec(line))
    .find(Boolean);
  return { id, label, value: match ? unquote(match[1]) : '', ...options };
}

function renderedPropertyLine(
  lines: readonly string[],
  id: string,
  label: string,
  keyword = id,
): MermaidDiagramProperty {
  return propertyLine(lines, id, label, keyword, { rendered: true, deletable: true });
}

function directionLine(kind: MermaidSourceEditableModel['kind'], lines: readonly string[]): number {
  const statement = readNamedStatements(kind, lines).find(
    ({ start, depth }) => depth === 0 && /^\s*direction\s+(?:TB|BT|LR|RL)\b/i.test(lines[start]),
  );
  return statement?.start ?? -1;
}

function directionProperty(
  kind: MermaidSourceEditableModel['kind'],
  lines: readonly string[],
): MermaidDiagramProperty {
  const line = directionLine(kind, lines);
  const found = propertyLine(line < 0 ? [] : [lines[line]], 'direction', 'Direction', 'direction', {
    type: 'select',
    options: DIRECTION_OPTIONS,
  });
  return { ...found, value: found.value || 'TB' };
}

function model(
  kind: MermaidSourceEditableModel['kind'],
  nodes: readonly MermaidEditableNode[],
  edges: readonly MermaidEditableEdge[],
  properties: readonly MermaidDiagramProperty[],
  caps: MermaidEditCapabilities,
  nodeNoun = 'Node',
  edgeNoun = 'Connection',
  texts: readonly MermaidEditableText[] = [],
): MermaidSourceEditableModel {
  const rawDirection = properties.find((property) => property.id === 'direction')?.value;
  const direction = DIRECTIONS.includes(rawDirection as MermaidFlowchartDirection)
    ? (rawDirection as MermaidFlowchartDirection)
    : undefined;
  return {
    kind,
    nodes,
    edges,
    properties,
    texts,
    capabilities: caps,
    nodeNoun,
    edgeNoun,
    ...(direction ? { direction } : {}),
  };
}

function sourceText(
  id: string,
  label: string,
  line: number,
  role: string,
  deletable: boolean,
  extra: Readonly<Record<string, string | number | boolean>> = {},
): MermaidEditableText {
  return {
    id,
    label,
    target: 'source',
    targetId: id,
    deletable,
    origin: { line, role, ...extra },
  };
}

function insertAfterHeader(source: string, statement: string): MermaidSourceEditResult {
  const lines = linesOf(source);
  lines.splice(firstHeaderLine(lines) + 1, 0, statement);
  return sourceResult(source, lines);
}

function appendStatement(source: string, statement: string): MermaidSourceEditResult {
  const lines = linesOf(source);
  while (lines.length > 1 && !lines[lines.length - 1]?.trim()) lines.pop();
  lines.push(statement);
  return sourceResult(source, lines);
}

/** The `;` that ends a character code such as `#9829;` is part of the label. */
const LABEL_TEXT = '(?:#\\w+;|#(?!\\w+;)|[^#])*?';

interface NamedConnection {
  from: StatementName;
  to: StatementName;
  /** Text between the second name and the label's colon, such as a `:::class`. */
  suffix: string;
  /** The colon with its spaces, or empty without a label. */
  separator: string;
  label: string;
  /** Spaces, and the `;` that some authors write, after the label. */
  tail: string;
}

/** Read a statement that connects two editable items. */
function readConnection(line: string, statement: NamedStatement): NamedConnection | null {
  const [from, to] = statement.names ?? [];
  if (!from || !to || from.group === to.group) return null;
  if (![from.id, to.id].every((id) => id === '[*]' || safeId(id))) return null;
  const rest = new RegExp(
    `^((?:\\s*:::[\\w-]+(?:,[\\w-]+)*)?[^:]*?)(?:(\\s*:(?!::)\\s*)(${LABEL_TEXT}))?(\\s*;?\\s*)$`,
  ).exec(line.slice(to.end));
  if (!rest) return null;
  return {
    from,
    to,
    suffix: rest[1],
    separator: rest[2] ?? '',
    label: decodeColons(rest[3] ?? ''),
    tail: rest[4],
  };
}

function inspectSequence(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes = new Map<string, MermaidEditableNode>();
  const edges: MermaidEditableEdge[] = [];
  const declaration = new RegExp(
    `^\\s*(?:create\\s+)?(?:participant|actor)\\s+(${ID})(?:\\s*@\\{.*\\})?(?:\\s+as\\s+(${LABEL_TEXT}))?\\s*;?\\s*$`,
    'i',
  );
  for (const statement of readNamedStatements('sequence', lines)) {
    const index = statement.start;
    const declared = declaration.exec(lines[index]);
    if (declared) {
      nodes.set(
        declared[1],
        node(declared[1], unquote(declared[2] ?? declared[1]), index, { declaration: true }),
      );
      continue;
    }
    const sent = readConnection(lines[index], statement);
    if (!sent) continue;
    for (const { id } of [sent.from, sent.to]) {
      if (!nodes.has(id)) nodes.set(id, node(id, id, index));
    }
    edges.push(edge(`sequence-${index}`, sent.from.id, sent.to.id, sent.label, index));
  }
  const autoNumber = lines.some((line) => /^\s*autonumber\s*$/i.test(line));
  return model(
    'sequence',
    [...nodes.values()],
    edges,
    [{ id: 'autonumber', label: 'Number messages', value: autoNumber, type: 'boolean' }],
    capabilities({ connect: true, disconnect: true, edgeLabel: true }),
    'Participant',
    'Message',
  );
}

function inspectState(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes = new Map<string, MermaidEditableNode>();
  const edges: MermaidEditableEdge[] = [];
  const alias = new RegExp(`^\\s*state\\s+"([^"]+)"\\s+as\\s+(${ID})\\s*\\{?\\s*$`, 'i');
  const declaration = new RegExp(`^\\s*state\\s+(${ID})(?:\\s+as\\s+"([^"]+)")?\\s*$`, 'i');
  for (const statement of readNamedStatements('state', lines)) {
    const index = statement.start;
    const aliased = alias.exec(lines[index]);
    if (aliased) {
      nodes.set(
        aliased[2],
        node(aliased[2], aliased[1], index, { declaration: true, aliasFirst: true }),
      );
      continue;
    }
    const declared = declaration.exec(lines[index]);
    if (declared) {
      nodes.set(
        declared[1],
        node(declared[1], declared[2] ?? declared[1], index, { declaration: true }),
      );
      continue;
    }
    const linked = readConnection(lines[index], statement);
    if (!linked) continue;
    for (const { id } of [linked.from, linked.to]) {
      if (id !== '[*]' && !nodes.has(id)) nodes.set(id, node(id, id, index));
    }
    edges.push(edge(`state-${index}`, linked.from.id, linked.to.id, linked.label, index));
  }
  return model(
    'state',
    [...nodes.values()],
    edges,
    [directionProperty('state', lines)],
    capabilities({ connect: true, disconnect: true, edgeLabel: true, direction: true }),
    'State',
    'Transition',
  );
}

function inspectClass(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes = new Map<string, MermaidEditableNode>();
  const edges: MermaidEditableEdge[] = [];
  const texts: MermaidEditableText[] = [];
  const declaration = new RegExp(`^\\s*class\\s+(${ID})(?:~\\S*~)?(?:\\s*\\["([^"]+)"\\])?`);
  const member = new RegExp(`^\\s*(${ID})\\s*:(?!::)\\s*(.+?)\\s*$`);
  for (const statement of readNamedStatements('class', lines)) {
    const { start: index, end: endLine } = statement;
    const line = lines[index];
    const declared = declaration.exec(line);
    if (declared) {
      const [, id, label] = declared;
      if (label || !nodes.get(id)?.origin?.declaration) {
        nodes.set(id, node(id, label ?? id, index, { declaration: true, endLine }));
      }
      lines.slice(index + 1, endLine).forEach((body, offset) => {
        const bodyLine = index + 1 + offset;
        if (body.trim())
          texts.push(
            sourceText(`class-member-${bodyLine}`, body.trim(), bodyLine, 'line-content', true),
          );
      });
      continue;
    }
    const linked = readConnection(line, statement);
    if (linked) {
      for (const { id } of [linked.from, linked.to]) {
        if (!nodes.has(id)) nodes.set(id, node(id, id, index));
      }
      edges.push(edge(`class-${index}`, linked.from.id, linked.to.id, linked.label, index));
      continue;
    }
    const described = statement.names?.length === 1 ? member.exec(line) : null;
    if (!described) continue;
    if (!nodes.has(described[1])) nodes.set(described[1], node(described[1], described[1], index));
    texts.push(sourceText(`class-member-${index}`, described[2], index, 'after-colon', true));
  }
  return model(
    'class',
    [...nodes.values()],
    edges,
    [directionProperty('class', lines)],
    capabilities({ connect: true, disconnect: true, edgeLabel: true, direction: true }),
    'Class',
    'Relationship',
    texts,
  );
}

const ER_ATTRIBUTE =
  /^[*A-Za-z_\u00C0-\uFFFF][^\s"':;<>{}|]*\s+[*A-Za-z_\u00C0-\uFFFF][^\s"':;<>{}|]*(?:\s+(?:PK|FK|UK)(?:\s*,\s*(?:PK|FK|UK))*)?(?:\s+"[^"]*")?$/;

function inspectEr(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes = new Map<string, MermaidEditableNode>();
  const edges: MermaidEditableEdge[] = [];
  const texts: MermaidEditableText[] = [];
  for (const statement of readNamedStatements('er', lines)) {
    const { start: index, end: endLine, names } = statement;
    const line = lines[index];
    const linked = readConnection(line, statement);
    if (linked) {
      for (const { id } of [linked.from, linked.to]) {
        if (!nodes.has(id)) nodes.set(id, node(id, id, index));
      }
      edges.push(
        edge(`er-${index}`, linked.from.id, linked.to.id, unquote(linked.label), index, {
          labelDeletable: false,
        }),
      );
      continue;
    }
    if (names?.length !== 1 || !safeId(names[0].id) || line.slice(0, names[0].start).trim())
      continue;
    const [{ id }] = names;
    if (!nodes.get(id)?.origin?.declaration)
      nodes.set(id, node(id, id, index, { declaration: true, endLine }));
    lines.slice(index + 1, endLine).forEach((attribute, offset) => {
      const attributeLine = index + 1 + offset;
      if (attribute.trim())
        texts.push(
          sourceText(
            `er-attribute-${attributeLine}`,
            attribute.trim(),
            attributeLine,
            'line-content',
            true,
          ),
        );
    });
  }
  return model(
    'er',
    [...nodes.values()],
    edges,
    [directionProperty('er', lines)],
    capabilities({ connect: true, disconnect: true, edgeLabel: true, direction: true }),
    'Entity',
    'Relationship',
    texts,
  );
}

/** The bracket that closes each mind-map shape. Clouds and bangs open with a closing one. */
const MINDMAP_SHAPES: Readonly<Record<string, string>> = {
  '((': '))',
  '(-': '-)',
  '-)': '(-',
  '))': '((',
  '{{': '}}',
  '(': ')',
  ')': '(',
  '[': ']',
};

function mindmapParts(line: string): { label: string; prefix: string; suffix: string } {
  const shaped = /^(\s*[^()[\]{}]*?)(\(\(|\(-|-\)|\)\)|\{\{|\(|\)|\[)(.*?)(\s*)$/.exec(line);
  const close = shaped ? MINDMAP_SHAPES[shaped[2]] : '';
  if (shaped?.[3].endsWith(close)) {
    const text = shaped[3].slice(0, -close.length);
    const inner = /^(\s*"?\s*)(.*?)(\s*"?\s*)$/.exec(text);
    return {
      label: inner?.[2] ?? text,
      prefix: `${shaped[1]}${shaped[2]}${inner?.[1] ?? ''}`,
      suffix: `${inner?.[3] ?? ''}${close}${shaped[4]}`,
    };
  }
  return { label: line.trim(), prefix: indentation(line), suffix: '' };
}

/** The line for a topic with new text, or null when a plain topic cannot hold it. */
function mindmapTopic(selected: MermaidEditableNode, text: string): string | null {
  const prefix = String(selected.origin?.prefix ?? '');
  const suffix = String(selected.origin?.suffix ?? '');
  if (!suffix.trim()) return /[()[\]{}]|^(?:%%|::)/.test(text) ? null : `${prefix}${text}${suffix}`;
  const isQuoted = prefix.trimEnd().endsWith('"');
  return isQuoted || !/["()[\]{}]|^-|-$/.test(text)
    ? `${prefix}${text.replace(/"/g, "'")}${suffix}`
    : `${prefix}${quoted(text)}${suffix}`;
}

/** `::icon(…)` and `:::class` lines belong to the topic above them. */
const MINDMAP_DECORATION = /^\s*::/;

/** The line after a topic, its decorations, and all of its subtopics. */
function mindmapTopicEnd(lines: readonly string[], index: number): number {
  const indent = indentation(lines[index]).length;
  let end = index + 1;
  for (let next = end; next < lines.length; next += 1) {
    if (/^\s*(?:%%|$)/.test(lines[next])) continue;
    if (!MINDMAP_DECORATION.test(lines[next]) && indentation(lines[next]).length <= indent) break;
    end = next + 1;
  }
  return end;
}

function inspectMindmap(lines: readonly string[]): MermaidSourceEditableModel {
  const items: { node: MermaidEditableNode; indent: number }[] = [];
  const edges: MermaidEditableEdge[] = [];
  const stack: { node: MermaidEditableNode; indent: number }[] = [];
  lines.forEach((line, index) => {
    if (index === firstHeaderLine(lines) || !line.trim() || line.trimStart().startsWith('%%'))
      return;
    if (MINDMAP_DECORATION.test(line)) return;
    const { label, prefix, suffix } = mindmapParts(line);
    const item = {
      node: node(`mindmap-${index}`, label, index, { prefix, suffix }),
      indent: indentation(line).length,
    };
    while (stack.length && stack[stack.length - 1]!.indent >= item.indent) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) edges.push(edge(`mindmap-edge-${index}`, parent.node.id, item.node.id, '', index));
    stack.push(item);
    items.push(item);
  });
  return model(
    'mindmap',
    items.map((item) => item.node),
    edges,
    [],
    capabilities({ connect: true, disconnect: true, edgeLabel: false, properties: false }),
    'Topic',
    'Parent link',
  );
}

function inspectC4(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes = new Map<string, MermaidEditableNode>();
  const edges: MermaidEditableEdge[] = [];
  const declaration =
    /^\s*(Person(?:_Ext)?|System(?:_Ext)?|Container|Component)\s*\(\s*([^,]+)\s*,\s*"([^"]*)"(.*?)\)\s*$/i;
  const relation = /^\s*(Rel(?:_[A-Z]+)?)\s*\(\s*([^,]+)\s*,\s*([^,]+)\s*,\s*"([^"]*)"(.*?)\)\s*$/i;
  lines.forEach((line, index) => {
    const declared = declaration.exec(line);
    if (declared) {
      const id = declared[2].trim();
      nodes.set(id, node(id, declared[3], index));
      return;
    }
    const linked = relation.exec(line);
    if (!linked) return;
    edges.push(edge(`c4-${index}`, linked[2].trim(), linked[3].trim(), linked[4], index));
  });
  return model(
    'c4',
    [...nodes.values()],
    edges,
    [renderedPropertyLine(lines, 'title', 'Title')],
    capabilities({ connect: true, disconnect: true, edgeLabel: true }),
    'Element',
    'Relationship',
  );
}

function inspectArchitecture(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes = new Map<string, MermaidEditableNode>();
  const edges: MermaidEditableEdge[] = [];
  const texts: MermaidEditableText[] = [];
  const group = new RegExp(`^\\s*group\\s+(${ID})\\([^)]+\\)\\[("[^"]*"|[^\\]]+)\\]`, 'i');
  const declaration = new RegExp(
    `^\\s*service\\s+(${ID})\\(([^)]+)\\)\\[("[^"]*"|[^\\]]+)\\](?:\\s+in\\s+(${ID}))?\\s*$`,
    'i',
  );
  const relation = new RegExp(
    `^\\s*(${ID})(?::[A-Z])?\\s*(-->|<--|<-->)\\s*(?:[A-Z]:)?(${ID})\\s*$`,
    'i',
  );
  lines.forEach((line, index) => {
    const grouped = group.exec(line);
    if (grouped) {
      texts.push(
        sourceText(
          `architecture-group-${grouped[1]}`,
          unquote(grouped[2]),
          index,
          'bracket-label',
          false,
        ),
      );
      return;
    }
    const declared = declaration.exec(line);
    if (declared) {
      nodes.set(declared[1], node(declared[1], unquote(declared[3]), index));
      return;
    }
    const linked = relation.exec(line);
    if (linked) edges.push(edge(`architecture-${index}`, linked[1], linked[3], '', index));
  });
  return model(
    'architecture',
    [...nodes.values()],
    edges,
    [],
    capabilities({ connect: true, disconnect: true, properties: false }),
    'Service',
    'Connection',
    texts,
  );
}

function inspectGantt(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes: MermaidEditableNode[] = [];
  const edges: MermaidEditableEdge[] = [];
  const texts: MermaidEditableText[] = [];
  lines.forEach((line, index) => {
    const section = /^\s*section\s+(.+?)\s*$/i.exec(line);
    if (section)
      texts.push(sourceText(`gantt-section-${index}`, section[1], index, 'section', true));
  });
  for (const { line, name, id, data } of readGanttTasks(lines)) {
    const taskId = id ?? `gantt-task-${line}`;
    nodes.push(node(taskId, name, line));
    const start = data.length > 1 ? data[data.length - 2] : '';
    for (const dependency of /^after\s+(.+)$/.exec(start)?.[1].split(/\s+/) ?? []) {
      edges.push(edge(`gantt-${line}-${dependency}`, dependency, taskId, '', line));
    }
  }
  return model(
    'gantt',
    nodes,
    edges,
    [
      renderedPropertyLine(lines, 'title', 'Title'),
      propertyLine(lines, 'dateFormat', 'Date format'),
      propertyLine(lines, 'axisFormat', 'Axis format'),
      propertyLine(lines, 'tickInterval', 'Tick interval'),
      propertyLine(lines, 'excludes', 'Excluded dates'),
      propertyLine(lines, 'todayMarker', 'Today marker'),
    ],
    capabilities({ connect: true, disconnect: true }),
    'Task',
    'Dependency',
    texts,
  );
}

/** A colon separates timeline events only when a space follows it, as in `10:30 : Lunch`. */
function timelineParts(line: string): string[] {
  return line.split(/:(?=\s|$)/);
}

function encodeTimelineEvent(text: string): string {
  return timelineParts(text).join('#58;');
}

function inspectTimeline(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes: MermaidEditableNode[] = [];
  const texts: MermaidEditableText[] = [];
  lines.forEach((line, index) => {
    if (/^\s*title\b/i.test(line)) return;
    const section = /^\s*section\s+(.+?)\s*$/i.exec(line);
    if (section) {
      texts.push(sourceText(`timeline-section-${index}`, section[1], index, 'section', true));
      return;
    }
    const parts = timelineParts(line).map((part) => part.trim());
    if (/^\s*timeline\b/i.test(line) || parts.length < 2) return;
    const period = parts.shift() ?? '';
    if (period) {
      texts.push(
        sourceText(
          `timeline-period-${index}`,
          decodeColons(period),
          index,
          'timeline-period',
          false,
        ),
      );
    }
    parts.forEach((label, segment) => {
      if (label)
        nodes.push(
          node(`timeline-${index}-${segment}`, decodeColons(label), index, {
            segment,
            period,
          }),
        );
    });
  });
  return model(
    'timeline',
    nodes,
    [],
    [renderedPropertyLine(lines, 'title', 'Title')],
    capabilities({
      connectionHint: 'Mermaid timelines use chronological order rather than explicit connections.',
    }),
    'Event',
    'Connection',
    texts,
  );
}

function inspectJourney(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes: MermaidEditableNode[] = [];
  const texts: MermaidEditableText[] = [];
  lines.forEach((line, index) => {
    const section = /^\s*section\s+(.+?)\s*$/i.exec(line);
    if (section) {
      texts.push(sourceText(`journey-section-${index}`, section[1], index, 'section', true));
      return;
    }
    if (/^\s*(journey|title)\b/i.test(line)) return;
    const match = /^\s*(.+?)\s*:\s*(\d+)\s*:\s*(.+?)\s*$/.exec(line);
    if (match)
      nodes.push(
        node(`journey-${index}`, decodeColons(match[1]), index, {
          score: match[2],
          actors: match[3],
        }),
      );
  });
  return model(
    'journey',
    nodes,
    [],
    [renderedPropertyLine(lines, 'title', 'Title')],
    capabilities({
      connectionHint:
        'User Journey tasks are ordered within sections and do not have explicit connections.',
    }),
    'Task',
    'Connection',
    texts,
  );
}

/** The indent of the first statement, which is always a column, also with a plain title. */
function kanbanColumnIndent(lines: readonly string[]): string | null {
  const first = lines
    .slice(firstHeaderLine(lines) + 1)
    .find((line) => line.trim() && !line.trimStart().startsWith('%%'));
  return first === undefined ? null : indentation(first);
}

function inspectKanban(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes: MermaidEditableNode[] = [];
  const texts: MermaidEditableText[] = [];
  const item = new RegExp(`^(\\s+)(${ID})\\[("[^"]*"|[^\\]]*)\\]\\s*$`);
  const columnIndent = kanbanColumnIndent(lines)?.length;
  lines.forEach((line, index) => {
    const match = item.exec(line);
    if (!match) return;
    if (match[1].length === columnIndent) {
      texts.push(
        sourceText(`kanban-column-${match[2]}`, unquote(match[3]), index, 'bracket-label', false),
      );
      return;
    }
    nodes.push(node(match[2], unquote(match[3]), index, { indent: match[1] }));
  });
  return model(
    'kanban',
    nodes,
    [],
    [],
    capabilities({
      properties: false,
      connectionHint:
        'Kanban tasks are contained by columns rather than joined by explicit connections.',
    }),
    'Task',
    'Connection',
    texts,
  );
}

function inspectGit(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes: MermaidEditableNode[] = [];
  const texts: MermaidEditableText[] = [];
  lines.forEach((line, index) => {
    const branch = /^\s*branch\s+"?([^\s"]+)"?(?=\s|$)/i.exec(line);
    if (branch) {
      texts.push(
        sourceText(`git-branch-${branch[1]}`, branch[1], index, 'git-branch', false, {
          branch: branch[1],
        }),
      );
      return;
    }
    if (!/^\s*commit\b/i.test(line)) return;
    const custom = /\bid\s*:\s*"([^"]+)"/i.exec(line);
    const label = custom?.[1] ?? `Commit ${nodes.length + 1}`;
    nodes.push(node(`git-${index}`, label, index));
  });
  return model(
    'git',
    nodes,
    [],
    [],
    capabilities({
      properties: false,
      connectionHint:
        'Git Graph connections are derived from branch, checkout, and merge commands.',
    }),
    'Commit',
    'Connection',
    texts,
  );
}

/** The parts of `pie showData title Pets`, where everything after `pie` is optional. */
interface PieHeader {
  keyword: string;
  showData: string;
  titleKeyword: string;
  title: string;
}

function pieHeader(line: string): PieHeader {
  const match = /^(\s*pie\b)(\s+showData(?=\s|$))?(?:(\s+title\s+)(.*?)\s*$)?/.exec(line);
  return {
    keyword: match?.[1] ?? '',
    showData: match?.[2] ?? '',
    titleKeyword: match?.[3] ?? '',
    title: match?.[4] ?? '',
  };
}

function inspectPie(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes: MermaidEditableNode[] = [];
  lines.forEach((line, index) => {
    const match = /^\s*"([^"]+)"\s*:\s*(-?\d+(?:\.\d+)?)\s*$/.exec(line);
    if (match) nodes.push(node(`pie-${index}`, match[1], index, { value: match[2] }));
  });
  const header = pieHeader(lines[firstHeaderLine(lines)] ?? '');
  const title = renderedPropertyLine(lines, 'title', 'Title');
  return model(
    'pie',
    nodes,
    [],
    [
      { ...title, value: title.value || header.title },
      {
        id: 'showData',
        label: 'Show values',
        value: header.showData !== '',
        type: 'boolean',
      },
    ],
    capabilities({
      connectionHint: 'Pie slices are values, so Mermaid does not define connections between them.',
    }),
    'Slice',
    'Connection',
  );
}

function inspectQuadrant(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes: MermaidEditableNode[] = [];
  const texts: MermaidEditableText[] = [];
  lines.forEach((line, index) => {
    const axis = /^\s*(x-axis|y-axis)\s+("[^"]*"|.+?)\s*-->\s*(.+?)\s*$/i.exec(line);
    if (axis) {
      texts.push(
        sourceText(`quadrant-${axis[1]}-start`, unquote(axis[2]), index, 'axis-endpoint', false, {
          side: 'start',
        }),
        sourceText(`quadrant-${axis[1]}-end`, unquote(axis[3]), index, 'axis-endpoint', false, {
          side: 'end',
        }),
      );
      return;
    }
    const match = /^\s*("[^"]+"|[^":]+?)\s*:\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*]\s*$/.exec(line);
    if (match)
      nodes.push(node(`quadrant-${index}`, unquote(match[1]), index, { x: match[2], y: match[3] }));
  });
  return model(
    'quadrant',
    nodes,
    [],
    [
      renderedPropertyLine(lines, 'title', 'Title'),
      propertyLine(lines, 'xAxis', 'X axis', 'x-axis'),
      propertyLine(lines, 'yAxis', 'Y axis', 'y-axis'),
      ...[1, 2, 3, 4].map((n) =>
        renderedPropertyLine(lines, `quadrant${n}`, `Quadrant ${n}`, `quadrant-${n}`),
      ),
    ],
    capabilities({
      connectionHint: 'Quadrant points are positioned values and do not have explicit connections.',
    }),
    'Point',
    'Connection',
    texts,
  );
}

interface SankeyRow {
  /** Source, target, and weight. */
  values: [string, string, string];
  /** The row as written: spaces, field, separator, field, separator, field, spaces. */
  text: string[];
}

function sankeyRow(line: string): SankeyRow | null {
  if (line.trimStart().startsWith('%%')) return null;
  const field = '("(?:[^"]|"")*"|[^",]*?)';
  const match = new RegExp(`^(\\s*)${field}(\\s*,\\s*)${field}(\\s*,\\s*)([^",]*?)(\\s*)$`).exec(
    line,
  );
  if (!match) return null;
  const value = (text: string) =>
    text.startsWith('"') ? text.slice(1, -1).replace(/""/g, '"').trim() : text;
  const values: SankeyRow['values'] = [value(match[2]), value(match[4]), match[6]];
  return values.every(Boolean) ? { values, text: match.slice(1) } : null;
}

function sankeyField(value: string): string {
  return /[",]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Rename the source (0) or the target (1) of a row. Spaces around quotes are an error. */
function renameSankeyField({ text }: SankeyRow, field: 0 | 1, name: string): void {
  const at = field * 2 + 1;
  text[at] = sankeyField(name);
  if (!text[at].startsWith('"')) return;
  text[at - 1] = text[at - 1].trimEnd();
  text[at + 1] = text[at + 1].trimStart();
}

function inspectSankey(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes = new Map<string, MermaidEditableNode>();
  const edges: MermaidEditableEdge[] = [];
  lines.forEach((line, index) => {
    const row = sankeyRow(line)?.values;
    if (!row || !Number.isFinite(Number(row[2]))) return;
    if (!nodes.has(row[0])) nodes.set(row[0], node(row[0], row[0], index));
    if (!nodes.has(row[1])) nodes.set(row[1], node(row[1], row[1], index));
    edges.push(edge(`sankey-${index}`, row[0], row[1], row[2], index, { labelDeletable: false }));
  });
  return model(
    'sankey',
    [...nodes.values()],
    edges,
    [],
    capabilities({
      addNode: false,
      duplicateNode: false,
      connect: true,
      disconnect: true,
      edgeLabel: true,
      properties: false,
    }),
    'Flow node',
    'Flow',
  );
}

const UNQUOTED_COMMA = /,(?=(?:[^"]*"[^"]*")*[^"]*$)/;

function inspectXy(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes: MermaidEditableNode[] = [];
  const texts: MermaidEditableText[] = [];
  lines.forEach((line, index) => {
    const xAxis = /^\s*x-axis\s+(?:"([^"]+)"\s+)?\[(.*)]\s*$/i.exec(line);
    if (xAxis) {
      if (xAxis[1])
        texts.push(sourceText('xy-x-axis-title', xAxis[1], index, 'quoted-label', false));
      xAxis[2].split(UNQUOTED_COMMA).forEach((value, itemIndex) => {
        const label = unquote(value);
        if (label)
          texts.push(
            sourceText(`xy-x-axis-${itemIndex}`, label, index, 'xy-category', false, {
              itemIndex,
            }),
          );
      });
      return;
    }
    const yAxis = /^\s*y-axis\s+"([^"]+)"/i.exec(line);
    if (yAxis) {
      texts.push(sourceText('xy-y-axis-title', yAxis[1], index, 'quoted-label', false));
      return;
    }
    const match = /^\s*(bar|line)\s+(\[[^\]]*])\s*$/i.exec(line);
    if (match)
      nodes.push(
        node(
          `xy-${index}`,
          `${match[1][0].toUpperCase()}${match[1].slice(1)} ${nodes.length + 1}`,
          index,
          { series: match[1].toLowerCase(), values: match[2] },
        ),
      );
  });
  return model(
    'xy',
    nodes,
    [],
    [
      renderedPropertyLine(lines, 'title', 'Title'),
      propertyLine(lines, 'xAxis', 'X axis', 'x-axis'),
      propertyLine(lines, 'yAxis', 'Y axis', 'y-axis'),
    ],
    capabilities({
      renameNode: false,
      connectionHint: 'XY series share chart axes and do not have explicit connections.',
    }),
    'Series',
    'Connection',
    texts,
  );
}

function inspectRequirement(lines: readonly string[]): MermaidSourceEditableModel {
  const nodes = new Map<string, MermaidEditableNode>();
  const edges: MermaidEditableEdge[] = [];
  const declaration = new RegExp(
    `^\\s*(requirement|functionalRequirement|interfaceRequirement|performanceRequirement|physicalRequirement|designConstraint|element)\\s+(${ID})\\s*\\{\\s*$`,
    'i',
  );
  const relation = new RegExp(
    `^\\s*(${ID})\\s+-\\s*(contains|copies|derives|satisfies|verifies|refines|traces)\\s+->\\s+(${ID})\\s*$`,
    'i',
  );
  for (const { start: index, end: endLine } of readNamedStatements('requirement', lines)) {
    const opened = declaration.exec(lines[index]);
    if (opened) {
      const text = lines
        .slice(index + 1, endLine)
        .map((line) => /^\s*text\s*:\s*(.*)$/.exec(line)?.[1])
        .find(Boolean);
      nodes.set(
        opened[2],
        node(opened[2], text ? unquote(text) : opened[2], index, {
          declaration: opened[1],
          endLine,
        }),
      );
      continue;
    }
    const linked = relation.exec(lines[index]);
    if (linked)
      edges.push(
        edge(`requirement-${index}`, linked[1], linked[3], linked[2], index, {
          labelDeletable: false,
        }),
      );
  }
  return model(
    'requirement',
    [...nodes.values()],
    edges,
    [],
    capabilities({ connect: true, disconnect: true, edgeLabel: true, properties: false }),
    'Requirement',
    'Relationship',
  );
}

/** Inspect the editable ordinary-statement subset of every gallery grammar. */
export function inspectMermaidSourceAdapter(source: string): MermaidSourceEditableModel | null {
  const lines = linesOf(source);
  const header = lines[firstHeaderLine(lines)]?.trim() ?? '';
  if (/^sequenceDiagram\b/i.test(header)) return inspectSequence(lines);
  if (/^stateDiagram(?:-v2)?\b/i.test(header)) return inspectState(lines);
  if (/^classDiagram\b/i.test(header)) return inspectClass(lines);
  if (/^erDiagram\b/i.test(header)) return inspectEr(lines);
  if (/^mindmap\b/i.test(header)) return inspectMindmap(lines);
  if (/^C4(?:Context|Container|Component|Dynamic|Deployment)\b/i.test(header))
    return inspectC4(lines);
  if (/^architecture-beta\b/i.test(header)) return inspectArchitecture(lines);
  if (/^gantt\b/i.test(header)) return inspectGantt(lines);
  if (/^timeline\b/i.test(header)) return inspectTimeline(lines);
  if (/^journey\b/i.test(header)) return inspectJourney(lines);
  if (/^kanban\b/i.test(header)) return inspectKanban(lines);
  if (/^gitGraph\b/i.test(header)) return inspectGit(lines);
  if (/^pie\b/i.test(header)) return inspectPie(lines);
  if (/^quadrantChart\b/i.test(header)) return inspectQuadrant(lines);
  if (/^sankey(?:-beta)?\b/i.test(header)) return inspectSankey(lines);
  if (/^xychart-beta\b/i.test(header)) return inspectXy(lines);
  if (/^requirementDiagram\b/i.test(header)) return inspectRequirement(lines);
  return null;
}

/** Text that a grammar cannot hold where it would be written, by diagram and place. */
const UNSAFE_TEXT: Readonly<Record<string, RegExp>> = {
  'sequence node': /[;#]/,
  'sequence edge': /[;#]/,
  'state edge': /;/,
  'class edge': /;/,
  'class line-content': /[{}]/,
  'class after-colon': /[;:]/,
  'er node':
    /^(?:class|classDef|direction|end|many|one|only|optionally|style|subgraph|title|to|zero)$/i,
  'requirement node': /^(?:class|classDef|direction|element|requirement|style|title)$/i,
  'c4 title': /[;#]/,
  'gantt node':
    /^(?:#|%%)|^(?:title|dateFormat|axisFormat|tickInterval|includes|excludes|todayMarker|weekday|weekend|section|click)(?=\s)/i,
  'timeline section': /:/,
  'timeline timeline-period': /#|^%%|^(?:title|section)(?=\s)/i,
  'journey node': /[;#]|^%%|^(?:title|section)(?=\s)/i,
  'journey section': /[;#:]/,
  'journey title': /[;#]/,
  'quadrant axis-endpoint': /%%/,
  'sankey node': /[^ -~]|^%%|#\w+;/,
  'xy title': /%%/,
  'xy quoted-label': /%%/,
  'xy xy-category': /%%/,
};

function unsafeText(
  source: string,
  model: MermaidSourceEditableModel,
  place: string,
  text: string,
): MermaidSourceEditResult | null {
  // Outside Sankey rows a character code such as `#9829;` is fine.
  const plain = model.kind === 'sankey' ? text : text.replace(/#\w+;/g, '');
  const unsafe = UNSAFE_TEXT[`${model.kind} ${place}`]?.exec(plain);
  return unsafe
    ? failure(source, `Mermaid cannot read “${unsafe[0]}” in this text; use other words.`)
    : null;
}

/** Text for a double-quoted Mermaid string, which has no escape for the quote itself. */
function quoted(text: string): string {
  return `"${text.replace(/"/g, "'")}"`;
}

/** Replace the first `[label]`. Brackets in the new text only work inside quotes. */
function withBracketLabel(line: string, text: string): string {
  return line.replace(/\[(?:"[^"]*"|[^\]]*)\]/, (previous) =>
    previous.startsWith('["') || /[()[\]{}<>"]/.test(text) ? `[${quoted(text)}]` : `[${text}]`,
  );
}

/** An `element` of a requirement diagram has no text; its name is its id. */
function isElement(node: MermaidEditableNode): boolean {
  return String(node.origin?.declaration).toLowerCase() === 'element';
}

function rewriteNodeLine(
  source: string,
  node: MermaidEditableNode,
  rewrite: (line: string) => string,
): MermaidSourceEditResult {
  const index = sourceLine(node);
  if (index === null) return failure(source, 'This item can only be changed in Source.');
  const lines = linesOf(source);
  if (!lines[index]) return failure(source, 'The diagram changed before this edit was applied.');
  lines[index] = rewrite(lines[index]);
  return sourceResult(source, lines);
}

/**
 * The result with the id of the new item. Some ids are made from line numbers,
 * so an item without `id` is looked up where the source starts to differ.
 */
function withNewNode(
  source: string,
  result: MermaidSourceEditResult,
  id: string,
): MermaidSourceEditResult & { nodeId?: string } {
  if (!result.ok) return result;
  const before = linesOf(source);
  const changed = linesOf(result.source).findIndex((line, index) => line !== before[index]);
  const nodes = inspectMermaidSourceAdapter(result.source)?.nodes ?? [];
  const added = nodes.some((item) => item.id === id)
    ? id
    : nodes.find((item) => (sourceLine(item) ?? -1) >= changed)?.id;
  return { ...result, nodeId: added };
}

export function addAdapterNode(
  source: string,
  model: MermaidSourceEditableModel,
): MermaidSourceEditResult & { nodeId?: string } {
  let id = nextId(
    model.nodes,
    model.kind === 'class' ? 'NewClass' : model.kind === 'er' ? 'NEW_ENTITY' : 'node',
  );
  let result: MermaidSourceEditResult;
  switch (model.kind) {
    case 'sequence':
      result = insertAfterHeader(source, `  participant ${id} as New participant`);
      break;
    case 'state':
      result = insertAfterHeader(source, `  state "New state" as ${id}`);
      break;
    case 'class':
      result = insertAfterHeader(source, `  class ${id}["New class"]`);
      break;
    case 'er':
      result = appendStatement(source, `  ${id} {\n    string name\n  }`);
      break;
    case 'mindmap': {
      const root = model.nodes[0];
      if (!root) return failure(source, 'A mind map needs a root topic before adding children.');
      const rootLine = sourceLine(root) ?? 1;
      const lines = linesOf(source);
      lines.splice(rootLine + 1, 0, `${indentation(lines[rootLine])}  New topic`);
      result = sourceResult(source, lines);
      break;
    }
    case 'c4':
      result = appendStatement(source, `  System(${id}, "New system")`);
      break;
    case 'architecture':
      result = appendStatement(source, `  service ${id}(server)[New service]`);
      break;
    case 'gantt': {
      const task = newGanttTask(linesOf(source), id);
      result = appendStatement(source, task.statement);
      id = task.id ?? `gantt-task-${linesOf(result.source).length - 1}`;
      break;
    }
    case 'timeline':
      result = appendStatement(source, '  New period : New event');
      break;
    case 'journey':
      result = appendStatement(source, '    New task: 3: User');
      break;
    case 'kanban': {
      const first = model.nodes[0];
      if (!first) {
        const column = kanbanColumnIndent(linesOf(source));
        const task = `${column ?? '  '}  ${id}[New task]`;
        result = appendStatement(source, column === null ? `  todo[To do]\n${task}` : task);
      } else {
        const line = sourceLine(first) ?? 1;
        const lines = linesOf(source);
        lines.splice(line, 0, `${String(first.origin?.indent ?? '    ')}${id}[New task]`);
        result = sourceResult(source, lines);
      }
      break;
    }
    case 'git':
      result = appendStatement(source, `  commit id: "New commit ${model.nodes.length + 1}"`);
      break;
    case 'pie':
      result = appendStatement(source, '  "New slice" : 1');
      break;
    case 'quadrant':
      result = appendStatement(source, '  "New point": [0.50, 0.50]');
      break;
    case 'xy':
      result = appendStatement(source, '  line [0]');
      break;
    case 'requirement':
      result = appendStatement(
        source,
        `  requirement ${id} {\n    id: ${model.nodes.length + 1}\n    text: New requirement\n    risk: medium\n    verifymethod: test\n  }`,
      );
      break;
    case 'sankey':
      return failure(source, 'Sankey nodes are created by adding a flow between two labels.');
  }
  return withNewNode(source, result, id);
}

function ganttResult(source: string, edit: GanttEdit): MermaidSourceEditResult {
  return 'reason' in edit ? failure(source, edit.reason) : sourceResult(source, edit.lines);
}

/** Change an id everywhere a statement names it, but not in labels or bodies. */
function renameId(
  source: string,
  model: MermaidSourceEditableModel,
  id: string,
  next: string,
): MermaidSourceEditResult {
  if (model.nodes.some((item) => item.id === next))
    return failure(source, `“${next}” is already used in this diagram.`);
  const lines = linesOf(source);
  for (const { start, names } of readNamedStatements(model.kind, lines)) {
    if (names === null && mentionsId(lines[start], id))
      return failure(source, `Line ${start + 1} can only be changed in Source.`);
    for (const name of [...(names ?? [])].reverse()) {
      if (name.id !== id) continue;
      const line = lines[start];
      lines[start] = `${line.slice(0, name.start)}${next}${line.slice(name.end)}`;
    }
  }
  return sourceResult(source, lines);
}

/** How a statement declares an item that nothing else in the source names. */
const DECLARATION: Partial<Record<MermaidSourceEditableModel['kind'], string>> = {
  sequence: 'participant ',
  state: 'state ',
  class: 'class ',
  er: '',
};

/** Statements that name an item without declaring it. */
function onlyStyles(kind: MermaidSourceEditableModel['kind'], line: string): boolean {
  return kind === 'class'
    ? /^\s*(?:(?:style|cssClass|click|link|callback)\s|<<)/.test(line)
    : /^\s*(?:style|class|click|links?|properties|details|(?:de)?activate|destroy)\s/i.test(line);
}

/**
 * Remove statements and lines, but keep the items that only a removed connection
 * mentioned. `removed` is null for a line that is gone and text for a changed one.
 */
function removeStatements(
  source: string,
  model: MermaidSourceEditableModel,
  statements: readonly NamedStatement[],
  removed: ReadonlyMap<number, string | null>,
  deletedId: string | null,
): MermaidSourceEditResult {
  const lines = linesOf(source);
  const keyword = DECLARATION[model.kind];
  const known = new Set(deletedId === null ? ['[*]'] : ['[*]', deletedId]);
  for (const { start, names } of statements) {
    if (!removed.has(start) && !onlyStyles(model.kind, lines[start]))
      names?.forEach((name) => known.add(name.id));
  }
  const next = lines.flatMap((line, index) => {
    const change = removed.get(index);
    if (change === undefined) return [line];
    if (change !== null) return [change];
    const names = statements.find(({ start }) => start === index)?.names ?? [];
    if (keyword === undefined || new Set(names.map((name) => name.group)).size < 2) return [];
    return names.flatMap((name) => {
      if (known.has(name.id)) return [];
      known.add(name.id);
      return [`${indentation(line)}${keyword}${line.slice(name.start, name.end)}`];
    });
  });
  return checkedRemoval(source, model, next);
}

/** Refuse a removal that would leave a source Mermaid cannot draw. */
function checkedRemoval(
  source: string,
  model: MermaidSourceEditableModel,
  next: readonly string[],
): MermaidSourceEditResult {
  const body = next.slice(firstHeaderLine(next) + 1).filter((line) => !/^\s*(?:%%|$)/.test(line));
  const needsContent = ['class', 'mindmap', 'c4', 'kanban', 'sankey'].includes(model.kind);
  if (
    (needsContent && body.length === 0) ||
    (model.kind === 'xy' && !body.some((line) => /^\s*(?:bar|line)\b/i.test(line)))
  ) {
    return failure(
      source,
      `This is the last ${model.nodeNoun.toLowerCase()}, and Mermaid cannot draw the diagram without one.`,
    );
  }
  const group = model.kind === 'class' ? /^\s*namespace\b.*\{\s*$/ : /\{\s*$/;
  if (
    (model.kind === 'class' || model.kind === 'c4') &&
    body.some((line, index) => group.test(line) && /^\s*\}/.test(body[index + 1] ?? ''))
  ) {
    return failure(source, 'Mermaid does not allow the empty group this would leave.');
  }
  const problem = statementOrderProblem(model.kind, linesOf(source), next);
  return problem
    ? failure(source, `${problem} Edit the statements in Source.`)
    : sourceResult(source, next);
}

function deleteNamedNode(
  source: string,
  model: MermaidSourceEditableModel,
  selected: MermaidEditableNode,
): MermaidSourceEditResult {
  const lines = linesOf(source);
  const statements = readNamedStatements(model.kind, lines);
  const removed = new Map<number, string | null>();
  for (const { start, end, names, opens } of statements) {
    if (names === null) {
      if (!mentionsId(lines[start], selected.id)) continue;
      return failure(
        source,
        `Line ${start + 1} mentions “${selected.id}” in a way that can only be edited in Source.`,
      );
    }
    const own = names.filter((name) => name.id === selected.id);
    if (own.length === 0) continue;
    if (opens)
      return failure(
        source,
        `This ${model.nodeNoun.toLowerCase()} contains others; edit it in Source.`,
      );
    const [{ group }] = own;
    const shared = names.filter((name) => name.group === group);
    const kept = shared.filter((name) => name.id !== selected.id);
    if (kept.length > 0) {
      const line = lines[start];
      const ids = kept.map((name) => line.slice(name.start, name.end)).join(',');
      removed.set(
        start,
        `${line.slice(0, shared[0].start)}${ids}${line.slice(shared[shared.length - 1].end)}`,
      );
      continue;
    }
    for (let line = start; line <= end; line += 1) removed.set(line, null);
  }
  return removed.size === 0
    ? failure(source, `This ${model.nodeNoun.toLowerCase()} can only be deleted in Source.`)
    : removeStatements(source, model, statements, removed, selected.id);
}

export function renameAdapterNode(
  source: string,
  model: MermaidSourceEditableModel,
  selected: MermaidEditableNode,
  label: string,
): MermaidSourceEditResult {
  const next = label.trim();
  if (!next) return failure(source, `${model.nodeNoun} labels cannot be empty.`);
  if (next === selected.label) return failure(source, 'The label is unchanged.');
  const unsafe = unsafeText(source, model, 'node', next);
  if (unsafe && !(model.kind === 'requirement' && !isElement(selected))) return unsafe;
  switch (model.kind) {
    case 'sequence':
      if (selected.origin?.declaration) {
        return rewriteNodeLine(source, selected, (line) =>
          line.replace(
            /^(\s*(?:create\s+)?(?:participant|actor)\s+[^\s@;]+(?:\s*@\{.*\})?)(?:\s+as\s.*?)?(\s*;?\s*)$/i,
            (_match, declared: string, tail: string) => `${declared} as ${next}${tail}`,
          ),
        );
      }
      return insertAfterHeader(source, `  participant ${selected.id} as ${next}`);
    case 'state':
      if (selected.origin?.aliasFirst)
        return rewriteNodeLine(source, selected, (line) =>
          line.replace(/"[^"]*"/, () => quoted(next)),
        );
      if (selected.origin?.declaration)
        return rewriteNodeLine(
          source,
          selected,
          (line) => `${indentation(line)}state ${quoted(next)} as ${selected.id}`,
        );
      return insertAfterHeader(source, `  state ${quoted(next)} as ${selected.id}`);
    case 'class':
      if (selected.origin?.declaration)
        return rewriteNodeLine(source, selected, (line) =>
          line.replace(
            /^(\s*class\s+[^\s"~{}[\]():<]+(?:~\S*~)?)(?:\s*\["[^"]*"\])?/,
            (_match, declared: string) => `${declared}[${quoted(next)}]`,
          ),
        );
      return insertAfterHeader(source, `  class ${selected.id}[${quoted(next)}]`);
    case 'er':
      if (!safeId(next))
        return failure(
          source,
          'Entity names must be Mermaid identifiers (letters, numbers, underscores, dots, or dashes).',
        );
      return renameId(source, model, selected.id, next);
    case 'mindmap': {
      const topic = mindmapTopic(selected, next);
      return topic === null
        ? failure(source, 'Only a topic with a shape can have brackets in its text.')
        : rewriteNodeLine(source, selected, () => topic);
    }
    case 'c4':
      return rewriteNodeLine(source, selected, (line) =>
        line.replace(
          /(\(\s*[^,]+\s*,\s*)"[^"]*"/,
          (_match, head: string) => `${head}${quoted(next)}`,
        ),
      );
    case 'architecture':
    case 'kanban':
      return rewriteNodeLine(source, selected, (line) => withBracketLabel(line, next));
    case 'gantt':
      return rewriteNodeLine(source, selected, (line) => {
        const colon = line.indexOf(':');
        return `${indentation(line)}${encodeColons(next)} ${line.slice(colon)}`;
      });
    case 'timeline': {
      const segment = Number(selected.origin?.segment ?? 0);
      return rewriteNodeLine(source, selected, (line) => {
        const parts = timelineParts(line);
        if (parts[segment + 1] !== undefined) parts[segment + 1] = ` ${encodeTimelineEvent(next)} `;
        return parts.join(':').replace(/\s+$/, '');
      });
    }
    case 'journey':
      return rewriteNodeLine(source, selected, (line) =>
        line.replace(
          /^(\s*)[^:]+(?=\s*:)/,
          (_match, indent: string) => `${indent}${encodeColons(next)}`,
        ),
      );
    case 'git': {
      const safe = quoted(next);
      if (model.nodes.some((item) => item.label === safe.slice(1, -1)))
        return failure(source, `The commit id ${safe} is already used in this diagram.`);
      const index = sourceLine(selected);
      const lines = linesOf(source).map((line, lineIndex) => {
        if (lineIndex === index)
          return /\bid\s*:/i.test(line)
            ? line.replace(/\bid\s*:\s*"[^"]*"/i, () => `id: ${safe}`)
            : `${line.trimEnd()} id: ${safe}`;
        // A cherry-pick names its commit, and the parent of a merge, by id.
        return /^\s*cherry-pick\b/i.test(line)
          ? line.replace(/\b((?:id|parent)\s*:\s*)"([^"]*)"/gi, (written, key: string, id) =>
              id === selected.label ? `${key}${safe}` : written,
            )
          : line;
      });
      return sourceResult(source, lines);
    }
    case 'pie':
      return rewriteNodeLine(source, selected, (line) =>
        line.replace(/"[^"]+"/, () => quoted(next)),
      );
    case 'quadrant':
      return rewriteNodeLine(source, selected, (line) =>
        line.replace(
          /^(\s*)(?:"[^"]*"|[^":]+?)(?=\s*:)/,
          (_match, indent: string) => `${indent}${quoted(next)}`,
        ),
      );
    case 'sankey': {
      if (model.nodes.some((item) => item.id === next))
        return failure(source, `“${next}” is already used in this diagram.`);
      const lines = linesOf(source).map((line) => {
        const row = sankeyRow(line);
        if (!row) return line;
        if (row.values[0] === selected.id) renameSankeyField(row, 0, next);
        if (row.values[1] === selected.id) renameSankeyField(row, 1, next);
        return row.text.join('');
      });
      return sourceResult(source, lines);
    }
    case 'xy':
      return failure(
        source,
        'Mermaid XY series do not have authored labels; edit the chart title and axes in Properties.',
      );
    case 'requirement': {
      if (isElement(selected)) {
        return safeId(next)
          ? renameId(source, model, selected.id, next)
          : failure(
              source,
              'Element names must be Mermaid identifiers (letters, numbers, or underscores).',
            );
      }
      const index = sourceLine(selected);
      const end = Number(selected.origin?.endLine ?? index ?? -1);
      if (index === null || end < index)
        return failure(source, 'This requirement can only be changed in Source.');
      const lines = linesOf(source);
      const textIndex = lines.findIndex(
        (line, lineIndex) => lineIndex > index && lineIndex < end && /^\s*text\s*:/.test(line),
      );
      const text = `text: ${quoted(next)}`;
      if (textIndex >= 0) lines[textIndex] = `${indentation(lines[textIndex])}${text}`;
      else lines.splice(index + 1, 0, `${indentation(lines[index])}  ${text}`);
      return sourceResult(source, lines);
    }
  }
}

export function duplicateAdapterNode(
  source: string,
  model: MermaidSourceEditableModel,
  selected: MermaidEditableNode,
): MermaidSourceEditResult & { nodeId?: string } {
  if (model.kind === 'sankey')
    return failure(source, 'Duplicate a Sankey flow instead of an implicit flow node.');
  const index = sourceLine(selected);
  if (index === null)
    return failure(
      source,
      `This ${model.nodeNoun.toLowerCase()} can only be duplicated in Source.`,
    );
  const lines = linesOf(source);
  let id = nextId(model.nodes, safeId(selected.id) ? `${selected.id}_copy` : 'node');
  let duplicate = lines[index];
  let insertIndex = index + 1;
  switch (model.kind) {
    case 'sequence':
      duplicate = `  participant ${id} as ${selected.label} copy`;
      break;
    case 'state':
      duplicate = `  state ${quoted(`${selected.label} copy`)} as ${id}`;
      break;
    case 'class':
      duplicate = `  class ${id}[${quoted(`${selected.label} copy`)}]`;
      insertIndex = Number(selected.origin?.endLine ?? index) + 1;
      break;
    case 'er':
      duplicate = `  ${id} {\n    string name\n  }`;
      insertIndex = Number(selected.origin?.endLine ?? index) + 1;
      break;
    case 'mindmap':
      if (selected.id === model.nodes[0]?.id)
        return failure(source, 'A mind map can only have one root topic.');
      insertIndex = mindmapTopicEnd(lines, index);
      duplicate = mindmapTopic(selected, `${selected.label} copy`) ?? duplicate;
      break;
    case 'c4':
      duplicate = duplicate.replace(
        /(\(\s*)[^,]+?(\s*,\s*)"[^"]*"/,
        (_match, open: string, comma: string) =>
          `${open}${id}${comma}${quoted(`${selected.label} copy`)}`,
      );
      break;
    case 'architecture':
    case 'kanban': {
      const at = duplicate.indexOf(selected.id);
      duplicate = `${duplicate.slice(0, at)}${id}${withBracketLabel(
        duplicate.slice(at + selected.id.length),
        `${selected.label} copy`,
      )}`;
      break;
    }
    case 'gantt': {
      const task = readGanttTasks(lines).find((item) => item.line === index);
      if (!task) return failure(source, 'This task can only be duplicated in Source.');
      duplicate = `${indentation(duplicate)}${encodeColons(selected.label)} copy :${copiedGanttData(task, id)}`;
      if (!task.id) id = `gantt-task-${insertIndex}`;
      break;
    }
    case 'timeline':
      duplicate = `${String(selected.origin?.period ?? 'New period')} : ${encodeTimelineEvent(selected.label)} copy`;
      break;
    case 'journey':
      duplicate = `${indentation(duplicate)}${encodeColons(selected.label)} copy: ${String(selected.origin?.score ?? '3')}: ${String(selected.origin?.actors ?? 'User')}`;
      break;
    case 'git':
      duplicate = `  commit id: ${quoted(`${selected.label} copy`)}`;
      break;
    case 'pie':
      duplicate = `  ${quoted(`${selected.label} copy`)} : ${String(selected.origin?.value ?? '1')}`;
      break;
    case 'quadrant':
      duplicate = `  ${quoted(`${selected.label} copy`)}: [${String(selected.origin?.x ?? '0.5')}, ${String(selected.origin?.y ?? '0.5')}]`;
      break;
    case 'xy':
      duplicate = `${indentation(duplicate)}${String(selected.origin?.series ?? 'line')} ${String(selected.origin?.values ?? '[0]')}`;
      break;
    case 'requirement':
      duplicate = `  ${String(selected.origin?.declaration ?? 'requirement')} ${id} {\n    ${selected.origin?.declaration === 'element' ? 'type: system' : `id: ${model.nodes.length + 1}\n    text: ${quoted(`${selected.label} copy`)}\n    risk: medium\n    verifymethod: test`}\n  }`;
      insertIndex = Number(selected.origin?.endLine ?? index) + 1;
      break;
  }
  lines.splice(insertIndex, 0, duplicate);
  return withNewNode(source, sourceResult(source, lines), id);
}

export function deleteAdapterNode(
  source: string,
  model: MermaidSourceEditableModel,
  selected: MermaidEditableNode,
): MermaidSourceEditResult {
  const index = sourceLine(selected);
  if (index === null)
    return failure(source, `This ${model.nodeNoun.toLowerCase()} can only be deleted in Source.`);
  const lines = linesOf(source);
  switch (model.kind) {
    case 'sequence':
    case 'state':
    case 'class':
    case 'er':
    case 'c4':
    case 'architecture':
    case 'requirement':
      return deleteNamedNode(source, model, selected);
    case 'gantt':
      return ganttResult(source, deleteGanttTask(lines, index));
    case 'mindmap':
      if (selected.id === model.nodes[0]?.id)
        return failure(source, 'A mind map needs its root topic; rename it instead.');
      lines.splice(index, mindmapTopicEnd(lines, index) - index);
      break;
    case 'timeline': {
      const parts = timelineParts(lines[index]);
      const segment = Number(selected.origin?.segment ?? 0);
      if (parts[segment + 1] === undefined)
        return failure(source, 'This timeline event can only be deleted in Source.');
      parts.splice(segment + 1, 1);
      if (parts.length <= 1) lines.splice(index, 1);
      else lines[index] = parts.join(':').trimEnd();
      break;
    }
    case 'sankey':
      return checkedRemoval(
        source,
        model,
        lines.filter((line) => {
          const row = sankeyRow(line)?.values;
          return !row || (row[0] !== selected.id && row[1] !== selected.id);
        }),
      );
    default:
      lines.splice(index, 1);
  }
  return checkedRemoval(source, model, lines);
}

function mindmapReparent(
  source: string,
  model: MermaidSourceEditableModel,
  parentId: string | null,
  targetId: string,
): MermaidSourceEditResult {
  const parent = parentId ? model.nodes.find((node) => node.id === parentId) : model.nodes[0];
  const target = model.nodes.find((node) => node.id === targetId);
  if (!parent || !target || parent.id === target.id)
    return failure(source, 'Choose two different mind-map topics.');
  const lines = linesOf(source);
  const parentLine = sourceLine(parent);
  const targetLine = sourceLine(target);
  if (parentLine === null || targetLine === null)
    return failure(source, 'This hierarchy can only be changed in Source.');
  const targetIndent = indentation(lines[targetLine]).length;
  const targetEnd = mindmapTopicEnd(lines, targetLine);
  if (parentLine >= targetLine && parentLine < targetEnd)
    return failure(source, 'A topic cannot become a child of its own descendant.');
  const chunk = lines.splice(targetLine, targetEnd - targetLine);
  const adjustedParentLine = parentLine > targetLine ? parentLine - chunk.length : parentLine;
  const parentIndent = indentation(lines[adjustedParentLine]).length;
  const insertAt = mindmapTopicEnd(lines, adjustedParentLine);
  const delta = parentIndent + 2 - targetIndent;
  const shifted = chunk.map((line) =>
    line.trim()
      ? `${' '.repeat(Math.max(0, indentation(line).length + delta))}${line.trimStart()}`
      : line,
  );
  lines.splice(insertAt, 0, ...shifted);
  return sourceResult(source, lines);
}

export function connectAdapterNodes(
  source: string,
  model: MermaidSourceEditableModel,
  sourceId: string,
  targetId: string,
): MermaidSourceEditResult {
  if (sourceId === targetId) return failure(source, 'Choose two different items.');
  if (model.edges.some((item) => item.source === sourceId && item.target === targetId))
    return failure(source, 'Those items are already connected.');
  switch (model.kind) {
    case 'sequence':
      return appendStatement(source, `  ${sourceId}->>${targetId}: New message`);
    case 'state':
      return appendStatement(source, `  ${sourceId} --> ${targetId} : transition`);
    case 'class':
      return appendStatement(source, `  ${sourceId} --> ${targetId} : relationship`);
    case 'er':
      return appendStatement(source, `  ${sourceId} ||--o{ ${targetId} : relates_to`);
    case 'mindmap':
      return mindmapReparent(source, model, sourceId, targetId);
    case 'c4':
      return appendStatement(source, `  Rel(${sourceId}, ${targetId}, "Uses")`);
    case 'architecture':
      return appendStatement(source, `  ${sourceId}:R --> L:${targetId}`);
    case 'gantt': {
      const lineOf = (id: string) => {
        const item = model.nodes.find((candidate) => candidate.id === id);
        return item ? (sourceLine(item) ?? -1) : -1;
      };
      return ganttResult(
        source,
        connectGanttTasks(
          linesOf(source),
          lineOf(sourceId),
          lineOf(targetId),
          nextId(model.nodes, 'task'),
        ),
      );
    }
    case 'sankey': {
      const sourceNode = model.nodes.find((item) => item.id === sourceId);
      const targetNode = model.nodes.find((item) => item.id === targetId);
      if (!sourceNode || !targetNode)
        return failure(source, 'The Sankey endpoints no longer exist.');
      return appendStatement(
        source,
        `${sankeyField(sourceNode.label)},${sankeyField(targetNode.label)},1`,
      );
    }
    case 'requirement':
      return appendStatement(source, `  ${sourceId} - satisfies -> ${targetId}`);
    default:
      return failure(
        source,
        model.capabilities.connectionHint ??
          `Mermaid ${model.kind} diagrams do not define explicit connections.`,
      );
  }
}

export function disconnectAdapterEdge(
  source: string,
  model: MermaidSourceEditableModel,
  selected: MermaidEditableEdge,
): MermaidSourceEditResult {
  if (model.kind === 'mindmap') return mindmapReparent(source, model, null, selected.target);
  const index = sourceLine(selected);
  if (index === null)
    return failure(source, `This ${model.edgeNoun.toLowerCase()} can only be removed in Source.`);
  const lines = linesOf(source);
  if (model.kind === 'gantt')
    return ganttResult(source, disconnectGanttTask(lines, index, selected.source));
  const statements = readNamedStatements(model.kind, lines);
  return removeStatements(source, model, statements, new Map([[index, null]]), null);
}

export function setAdapterEdgeLabel(
  source: string,
  model: MermaidSourceEditableModel,
  selected: MermaidEditableEdge,
  label: string,
): MermaidSourceEditResult {
  const next = label.trim();
  const index = sourceLine(selected);
  if (index === null)
    return failure(source, `This ${model.edgeNoun.toLowerCase()} can only be labeled in Source.`);
  if (!next && selected.origin?.labelDeletable === false)
    return failure(source, `Mermaid needs a label on every ${model.edgeNoun.toLowerCase()}.`);
  const unsafe = unsafeText(source, model, 'edge', next);
  if (unsafe) return unsafe;
  const lines = linesOf(source);
  const line = lines[index];
  switch (model.kind) {
    case 'sequence':
    case 'state':
    case 'class':
    case 'er': {
      const statement = readNamedStatements(model.kind, lines).find((item) => item.start === index);
      const connection = statement && readConnection(line, statement);
      if (!connection)
        return failure(
          source,
          `This ${model.edgeNoun.toLowerCase()} can only be labeled in Source.`,
        );
      const { to, suffix, separator, tail } = connection;
      const text =
        model.kind === 'er' ? quoted(next) : model.kind === 'sequence' ? next : encodeColons(next);
      const written = next
        ? `${separator || ' : '}${text}`
        : // A message keeps its colon; Mermaid cannot read one without it.
          model.kind === 'sequence'
          ? `${separator.trimEnd() || ':'}`
          : '';
      lines[index] = `${line.slice(0, to.end)}${suffix}${written}${tail}`;
      break;
    }
    case 'c4':
      lines[index] = line.replace(
        /(Rel(?:_[A-Z]+)?\s*\(\s*[^,]+\s*,\s*[^,]+\s*,\s*)"[^"]*"/i,
        (_match, head: string) => `${head}${quoted(next)}`,
      );
      break;
    case 'sankey': {
      if (!Number.isFinite(Number(next)) || Number(next) < 0)
        return failure(source, 'A Sankey flow weight must be a non-negative number.');
      const row = sankeyRow(line);
      if (!row) return failure(source, 'This Sankey row can only be edited in Source.');
      row.text[5] = next;
      lines[index] = row.text.join('');
      break;
    }
    case 'requirement': {
      const allowed = [
        'contains',
        'copies',
        'derives',
        'satisfies',
        'verifies',
        'refines',
        'traces',
      ];
      if (!allowed.includes(next))
        return failure(source, `Requirement relationships must be one of: ${allowed.join(', ')}.`);
      lines[index] = line.replace(/-\s*\w+\s+->/, `- ${next} ->`);
      break;
    }
    default:
      return failure(
        source,
        `Mermaid ${model.kind} ${model.edgeNoun.toLowerCase()} labels are not part of this grammar.`,
      );
  }
  return sourceResult(source, lines);
}

export function setAdapterProperty(
  source: string,
  model: MermaidSourceEditableModel,
  propertyId: string,
  value: string | boolean,
): MermaidSourceEditResult {
  const current = model.properties.find((property) => property.id === propertyId)?.value;
  const text = String(value).trim();
  if (value === current || text === current) return failure(source, 'The diagram is unchanged.');
  const unsafe = unsafeText(source, model, propertyId, text);
  if (unsafe) return unsafe;
  const lines = linesOf(source);
  const headerIndex = firstHeaderLine(lines);
  if (model.kind === 'pie') {
    const header = pieHeader(lines[headerIndex]);
    const { keyword, titleKeyword, title } = header;
    const rest = lines[headerIndex].slice(keyword.length + header.showData.length);
    if (propertyId === 'showData') {
      lines[headerIndex] = `${keyword}${value === true ? ' showData' : ''}${rest}`;
      return sourceResult(source, lines);
    }
    if (propertyId === 'title' && title) {
      lines[headerIndex] =
        `${keyword}${header.showData}${text ? `${titleKeyword}${text}` : ''}${rest.slice(titleKeyword.length + title.length)}`;
      return sourceResult(source, lines);
    }
  }
  if (propertyId === 'autonumber' && model.kind === 'sequence') {
    const index = lines.findIndex((line) => /^\s*autonumber\s*$/i.test(line));
    if (value === true && index < 0) lines.splice(headerIndex + 1, 0, '  autonumber');
    if (value === false && index >= 0) lines.splice(index, 1);
    return sourceResult(source, lines);
  }
  const keyword: Record<string, string> = {
    xAxis: 'x-axis',
    yAxis: 'y-axis',
    quadrant1: 'quadrant-1',
    quadrant2: 'quadrant-2',
    quadrant3: 'quadrant-3',
    quadrant4: 'quadrant-4',
  };
  const sourceKeyword = keyword[propertyId] ?? propertyId;
  const matcher = new RegExp(`^\\s*${sourceKeyword}(?=\\s|$)`, 'i');
  const existing =
    propertyId === 'direction'
      ? directionLine(model.kind, lines)
      : lines.findIndex((line) => matcher.test(line));
  if (!text) {
    if (existing >= 0) lines.splice(existing, 1);
    return sourceResult(source, lines);
  }
  if (propertyId === 'direction' && !DIRECTIONS.includes(text as MermaidFlowchartDirection)) {
    return failure(source, 'Choose a supported diagram direction.');
  }
  const rendered = `  ${sourceKeyword} ${
    model.kind === 'xy' && propertyId === 'title'
      ? quoted(text)
      : propertyId.startsWith('quadrant')
        ? quoted(text)
        : text
  }`;
  if (existing >= 0) lines[existing] = `${indentation(lines[existing])}${rendered.trimStart()}`;
  else lines.splice(headerIndex + 1, 0, rendered);
  return sourceResult(source, lines);
}

/** Update any authored text item exposed by a source adapter. */
export function renameAdapterText(
  source: string,
  model: MermaidSourceEditableModel,
  selected: MermaidEditableText,
  label: string,
): MermaidSourceEditResult {
  const next = label.trim();
  if (!next) return failure(source, 'A Mermaid text label cannot be empty.');
  if (next === selected.label) return failure(source, 'The label is unchanged.');

  if (selected.target === 'node') {
    const target = model.nodes.find((node) => node.id === selected.targetId);
    return target
      ? renameAdapterNode(source, model, target, next)
      : failure(source, 'The selected Mermaid node no longer exists.');
  }
  if (selected.target === 'edge') {
    const target = model.edges.find((edge) => edge.id === selected.targetId);
    return target
      ? setAdapterEdgeLabel(source, model, target, next)
      : failure(source, 'The selected Mermaid connection no longer exists.');
  }
  if (selected.target === 'property') {
    return setAdapterProperty(source, model, selected.targetId, next);
  }

  const index = sourceLine(selected);
  if (index === null) return failure(source, 'This label can only be changed in Source.');
  const unsafe = unsafeText(source, model, String(selected.origin?.role), next);
  if (unsafe) return unsafe;
  if (model.kind === 'class' && next.includes(')') && !/[^(]\(.*\)/.test(next))
    return failure(source, 'Mermaid cannot read “)” here without “(” after a method name.');
  const lines = linesOf(source);
  const line = lines[index];
  switch (selected.origin?.role) {
    case 'section':
      lines[index] = `${indentation(line)}section ${next.replace(/\r?\n/g, ' ')}`;
      break;
    case 'bracket-label':
      lines[index] = withBracketLabel(line, next);
      break;
    case 'line-content':
      if (model.kind === 'er' && !ER_ATTRIBUTE.test(next))
        return failure(
          source,
          'Write an attribute as a type and a name, then PK, FK, or UK and a quoted comment if needed.',
        );
      lines[index] = `${indentation(line)}${next.replace(/\r?\n/g, ' ')}`;
      break;
    case 'after-colon': {
      const colon = line.indexOf(':');
      if (colon < 0) return failure(source, 'This label can only be changed in Source.');
      lines[index] = `${line.slice(0, colon + 1)} ${next.replace(/\r?\n/g, ' ')}`;
      break;
    }
    case 'timeline-period': {
      const colon = line.indexOf(':');
      if (colon < 0) return failure(source, 'This timeline period can only be changed in Source.');
      lines[index] = `${indentation(line)}${encodeColons(next)} ${line.slice(colon)}`;
      break;
    }
    case 'git-branch': {
      if (!safeId(next)) return failure(source, 'Choose a Mermaid-safe branch name.');
      const previous = String(selected.origin?.branch ?? selected.label);
      const renamed = lines.map((candidate) =>
        candidate.replace(
          /^(\s*(?:branch|checkout|switch|merge)\s+)("?)([^\s"]+)\2(?=\s|$)/i,
          (written, command: string, quote: string, branch: string) =>
            branch === previous ? `${command}${quote}${next}${quote}` : written,
        ),
      );
      const problem = statementOrderProblem(model.kind, lines, renamed);
      return problem ? failure(source, problem) : sourceResult(source, renamed);
    }
    case 'axis-endpoint': {
      const match = /^(\s*(?:x-axis|y-axis)\s+)("[^"]*"|.+?)(\s*-->\s*)(.+?)\s*$/i.exec(line);
      if (!match) return failure(source, 'This axis label can only be changed in Source.');
      lines[index] =
        selected.origin?.side === 'start'
          ? `${match[1]}${quoted(next)}${match[3]}${match[4]}`
          : `${match[1]}${match[2]}${match[3]}${quoted(next)}`;
      break;
    }
    case 'quoted-label':
      if (!/"[^"]*"/.test(line))
        return failure(source, 'This label can only be changed in Source.');
      lines[index] = line.replace(/"[^"]*"/, () => quoted(next));
      break;
    case 'xy-category': {
      const match = /^([^[]*\[)(.*)(\]\s*)$/.exec(line);
      if (!match) return failure(source, 'This category can only be changed in Source.');
      const values = match[2].split(UNQUOTED_COMMA);
      const itemIndex = Number(selected.origin?.itemIndex ?? -1);
      if (itemIndex < 0 || itemIndex >= values.length)
        return failure(source, 'This category can only be changed in Source.');
      values[itemIndex] = values[itemIndex].replace(/\S.*\S|\S/, () =>
        /^[A-Za-z]\w*$/.test(next) ? next : quoted(next),
      );
      lines[index] = `${match[1]}${values.join(',')}${match[3]}`;
      break;
    }
    default:
      return failure(source, 'This label can only be changed in Source.');
  }
  return sourceResult(source, lines);
}

/** Remove an authored text label only when its source construct permits it safely. */
export function deleteAdapterText(
  source: string,
  model: MermaidSourceEditableModel,
  selected: MermaidEditableText,
): MermaidSourceEditResult {
  if (!selected.deletable) {
    return failure(source, 'This label is required by its Mermaid source construct.');
  }
  if (selected.target === 'node') {
    const target = model.nodes.find((node) => node.id === selected.targetId);
    return target
      ? deleteAdapterNode(source, model, target)
      : failure(source, 'The selected Mermaid node no longer exists.');
  }
  if (selected.target === 'edge') {
    const target = model.edges.find((edge) => edge.id === selected.targetId);
    return target
      ? setAdapterEdgeLabel(source, model, target, '')
      : failure(source, 'The selected Mermaid connection no longer exists.');
  }
  if (selected.target === 'property') {
    return setAdapterProperty(source, model, selected.targetId, '');
  }
  const index = sourceLine(selected);
  if (index === null) return failure(source, 'This label can only be removed in Source.');
  const lines = linesOf(source);
  lines.splice(index, 1);
  return checkedRemoval(source, model, lines);
}
