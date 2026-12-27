/**
 * Loss-minimizing source transformations for structured Mermaid flowchart edits.
 *
 * Additive edits are represented as ordinary Mermaid declarations, preceded by
 * a private comment marker so later edits can update the declaration instead
 * of endlessly appending overrides. Destructive edits are deliberately
 * conservative: they only rewrite lines that can be associated with the
 * selected node/edge without dropping an unrelated edge.
 */

import type {
  MermaidEditableEdge,
  MermaidEditableNode,
  MermaidFlowchartDirection,
  MermaidFlowchartModel,
} from './mermaidModel';
import { encodeMermaidLabel, escapeMermaidCodes } from './mermaidEntities';
import {
  flowchartStatementEdges,
  readFlowchartStatements,
  type FlowchartStatement,
} from './mermaidFlowchartStatements';
import type { MermaidFlowchartShapeId } from './mermaidShapes';

const NODE_MARKER = '%% squisq:node ';
const EDGE_MARKER = '%% squisq:edge ';

export interface MermaidSourceEditResult {
  ok: boolean;
  source: string;
  reason?: string;
}

export function isEditableMermaidNodeId(id: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(id);
}

function withoutManagedBlock(source: string, marker: string): string {
  const lines = source.split('\n');
  const next: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim() !== marker) {
      next.push(lines[index]);
      continue;
    }
    // Squisq-managed blocks are exactly marker + one Mermaid statement.
    index += 1;
    if (next.length > 0 && !next[next.length - 1].trim() && lines[index + 1]?.trim() === '') {
      next.pop();
    }
  }
  return next.join('\n');
}

function appendManagedBlock(source: string, marker: string, statement: string): string {
  const without = withoutManagedBlock(source, marker).replace(/[ \t]+$/, '');
  const separator = without.endsWith('\n\n') ? '' : without.endsWith('\n') ? '\n' : '\n\n';
  return `${without}${separator}  ${marker}\n  ${statement}`;
}

type NodeDeclaration = Pick<MermaidEditableNode, 'id' | 'label' | 'shape' | 'classes' | 'origin'>;

function formatNode(node: NodeDeclaration): string {
  // Mermaid takes one class here, before the shape data. It adds `clickable` itself.
  const className = node.classes.find(
    (name) => /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name) && name !== 'clickable',
  );
  const shape = node.origin?.authoredShape ?? node.shape;
  // Shape data has no escape for a quote, only a character code.
  const label = JSON.stringify(escapeMermaidCodes(node.label).replace(/"/g, '#quot;'));
  return `${node.id}${className ? `:::${className}` : ''}@{ shape: ${shape}, label: ${label} }`;
}

export function upsertMermaidNode(source: string, node: NodeDeclaration): MermaidSourceEditResult {
  if (!isEditableMermaidNodeId(node.id)) {
    return {
      ok: false,
      source,
      reason: `Node id “${node.id}” is not safe for structured source editing.`,
    };
  }
  const marker = `${NODE_MARKER}${encodeURIComponent(node.id)}`;
  return { ok: true, source: appendManagedBlock(source, marker, formatNode(node)) };
}

/** Declare an authored node again. It keeps its classes, so only a managed one is repeated. */
function redeclareMermaidNode(source: string, node: NodeDeclaration): MermaidSourceEditResult {
  if (isSubgraph(readFlowchartStatements(source), node.id)) {
    return failure(source, 'This node is a subgraph; edit it in Source.');
  }
  const lines = source.split('\n');
  const marker = lines.findIndex(
    (line) => line.trim() === `${NODE_MARKER}${encodeURIComponent(node.id)}`,
  );
  const managed = marker < 0 ? null : /^\s*[\w-]+:::([\w-]+)@\{/.exec(lines[marker + 1] ?? '');
  return upsertMermaidNode(source, { ...node, classes: managed ? [managed[1]] : [] });
}

export function renameMermaidNode(
  source: string,
  node: MermaidEditableNode,
  label: string,
): MermaidSourceEditResult {
  const nextLabel = label.trim();
  if (!nextLabel) return { ok: false, source, reason: 'A node label cannot be empty.' };
  if (nextLabel === node.label) return { ok: false, source, reason: 'The label is unchanged.' };
  return redeclareMermaidNode(source, { ...node, label: nextLabel });
}

export function changeMermaidNodeShape(
  source: string,
  node: MermaidEditableNode,
  shape: MermaidFlowchartShapeId,
): MermaidSourceEditResult {
  if (shape === node.shape && !node.origin?.authoredShape) {
    return { ok: false, source, reason: 'The shape is unchanged.' };
  }
  return redeclareMermaidNode(source, { ...node, shape, origin: undefined });
}

export function nextMermaidNodeId(model: MermaidFlowchartModel, base = 'node'): string {
  const ids = new Set(model.nodes.map((node) => node.id));
  if (!ids.has(base)) return base;
  let suffix = 2;
  while (ids.has(`${base}${suffix}`)) suffix += 1;
  return `${base}${suffix}`;
}

export function addMermaidNode(
  source: string,
  model: MermaidFlowchartModel,
  shape: MermaidFlowchartShapeId = 'rect',
): MermaidSourceEditResult & { nodeId?: string } {
  const id = nextMermaidNodeId(model);
  const result = upsertMermaidNode(source, {
    id,
    label: 'New node',
    shape,
    classes: [],
  });
  return result.ok ? { ...result, nodeId: id } : result;
}

export function duplicateMermaidNode(
  source: string,
  model: MermaidFlowchartModel,
  node: MermaidEditableNode,
): MermaidSourceEditResult & { nodeId?: string } {
  if (isSubgraph(readFlowchartStatements(source), node.id)) {
    return failure(source, 'This node is a subgraph; edit it in Source.');
  }
  const id = nextMermaidNodeId(model, `${node.id}_copy`);
  const result = upsertMermaidNode(source, {
    ...node,
    id,
    label: `${node.label} copy`,
  });
  return result.ok ? { ...result, nodeId: id } : result;
}

export function connectMermaidNodes(
  source: string,
  model: MermaidFlowchartModel,
  sourceId: string,
  targetId: string,
): MermaidSourceEditResult {
  if (sourceId === targetId) {
    return { ok: false, source, reason: 'Choose a different node to create a connection.' };
  }
  if (!isEditableMermaidNodeId(sourceId) || !isEditableMermaidNodeId(targetId)) {
    return { ok: false, source, reason: 'One of the node ids is not safe to rewrite.' };
  }
  if (model.edges.some((edge) => edge.source === sourceId && edge.target === targetId)) {
    return { ok: false, source, reason: 'Those nodes are already connected.' };
  }
  const marker = `${EDGE_MARKER}${encodeURIComponent(sourceId)} ${encodeURIComponent(targetId)}`;
  return {
    ok: true,
    source: appendManagedBlock(source, marker, `${sourceId} --> ${targetId}`),
  };
}

function failure(source: string, reason: string): MermaidSourceEditResult {
  return { ok: false, source, reason };
}

/**
 * Whether the statements were read the way Mermaid read them. An edit that
 * removes source is only made when they agree.
 */
function matchesModel(
  statements: readonly FlowchartStatement[],
  model: MermaidFlowchartModel,
): boolean {
  const edges = statements.flatMap(flowchartStatementEdges);
  return (
    edges.length === model.edges.length &&
    edges.every(
      (edge, index) =>
        edge.source === model.edges[index].source && edge.target === model.edges[index].target,
    )
  );
}

function isSubgraph(statements: readonly FlowchartStatement[], id: string): boolean {
  return statements.some((item) => item.keyword === 'subgraph' && item.groups[0]?.[0].id === id);
}

function statementText(source: string, statement: FlowchartStatement): string {
  return source.slice(statement.start, statement.end);
}

/** Replace one statement. Its neighbors on the same line stay as they are. */
function replaceStatement(
  source: string,
  statement: FlowchartStatement,
  replacements: readonly string[],
): string {
  const lineStart = source.lastIndexOf('\n', statement.start - 1) + 1;
  const indent = source.slice(lineStart, statement.start);
  const rest = /^[ \t]*;?[ \t]*\r?(?=\n|$)/.exec(source.slice(statement.end));
  const ownLine = !indent.trim() && rest !== null;
  if (replacements.length > 0) {
    const text = replacements.join(ownLine ? `\n${indent}` : '; ');
    return source.slice(0, statement.start) + text + source.slice(statement.end);
  }
  if (ownLine) {
    const lineEnd = statement.end + rest[0].length;
    return lineEnd < source.length
      ? source.slice(0, lineStart) + source.slice(lineEnd + 1)
      : source.slice(0, Math.max(0, lineStart - 1));
  }
  const after = source.slice(statement.end).replace(/^[ \t]*;[ \t]*/, '');
  return after.length < source.length - statement.end
    ? source.slice(0, statement.start) + after
    : source.slice(0, statement.start).replace(/;?[ \t]*$/, '') + after;
}

/** The author's own text for the nodes that stay, without a bare repeat of a declared one. */
function survivingNodeTexts(
  source: string,
  statement: FlowchartStatement,
  removed: ReadonlySet<string> = new Set(),
): string[] {
  const nodes = statement.groups
    .flat()
    .filter((node) => !removed.has(node.id))
    .map((node) => ({ id: node.id, text: source.slice(node.start, node.end) }));
  const texts = nodes
    .filter(
      ({ id, text }) =>
        text !== id || !nodes.some((other) => other.id === id && other.text !== other.id),
    )
    .map(({ text }) => text);
  return [...new Set(texts)];
}

/** `linkStyle` names connections by position, so it follows the ones that were removed. */
function renumberLinkStyles(source: string, removed: ReadonlySet<number>): string {
  let next = source;
  for (const statement of readFlowchartStatements(source).reverse()) {
    if (statement.keyword !== 'linkStyle' || removed.size === 0) continue;
    const text = statementText(source, statement);
    const match = /^(linkStyle\s+)(\d+(?:\s*,\s*\d+)*)(?=\s)/.exec(text);
    if (!match) continue;
    const kept = match[2]
      .split(',')
      .map(Number)
      .filter((position) => !removed.has(position))
      .map((position) => position - [...removed].filter((index) => index < position).length);
    const styled = `${match[1]}${kept.join(',')}${text.slice(match[0].length)}`;
    next = replaceStatement(next, statement, kept.length > 0 ? [styled] : []);
  }
  return next;
}

/**
 * Remove a node when each affected statement contains no edge between two
 * surviving nodes. This covers ordinary one-edge-per-line Mermaid (including
 * declarations on the edge) while refusing dense `A & B --> C & D` rewrites.
 */
export function deleteMermaidNode(
  source: string,
  model: MermaidFlowchartModel,
  nodeId: string,
): MermaidSourceEditResult {
  const selected = model.nodes.find((node) => node.id === nodeId);
  if (!selected) return failure(source, 'The selected node no longer exists.');
  if (!isEditableMermaidNodeId(nodeId)) {
    return failure(source, 'This node id can only be edited in Source.');
  }
  const authored = readFlowchartStatements(source);
  if (!matchesModel(authored, model)) {
    return failure(source, 'This flowchart uses syntax that can only be edited in Source.');
  }
  if (isSubgraph(authored, nodeId)) {
    return failure(source, 'This node is a subgraph; edit it in Source.');
  }

  let working = withoutManagedBlock(source, `${NODE_MARKER}${encodeURIComponent(nodeId)}`);
  for (const statement of authored) {
    const text = statementText(source, statement).trim();
    if (!text.startsWith(EDGE_MARKER)) continue;
    const ids = text.slice(EDGE_MARKER.length).split(/\s+/).map(decodeURIComponent);
    if (ids.includes(nodeId)) working = withoutManagedBlock(working, text);
  }

  const statements = readFlowchartStatements(working);
  const names = (statement: FlowchartStatement, id: string) =>
    statement.keyword !== 'subgraph' &&
    statement.groups.some((group) => group.some((node) => node.id === id));
  // An edge id has its own statements, such as `e1@{ animate: true }`. Without
  // the edge Mermaid would read those as a new node.
  const removed = new Set([
    nodeId,
    ...statements
      .filter((statement) => names(statement, nodeId))
      .flatMap((statement) => statement.links.flatMap((link) => link.id ?? [])),
  ]);
  for (const statement of statements.reverse()) {
    if (![...removed].some((id) => names(statement, id))) continue;
    if (
      flowchartStatementEdges(statement).some(
        (edge) => !removed.has(edge.source) && !removed.has(edge.target),
      )
    ) {
      return failure(
        source,
        'This compact edge statement also contains unrelated connections; edit it in Source.',
      );
    }
    if (!statement.keyword) {
      working = replaceStatement(
        working,
        statement,
        survivingNodeTexts(working, statement, removed),
      );
      continue;
    }
    const ids = statement.groups[0];
    const kept = ids.filter((node) => !removed.has(node.id)).map((node) => node.id);
    const text =
      working.slice(statement.start, ids[0].start) +
      kept.join(',') +
      working.slice(ids[ids.length - 1].end, statement.end);
    working = replaceStatement(working, statement, kept.length > 0 ? [text] : []);
  }

  const removedEdges = model.edges.flatMap((edge, index) =>
    edge.source === nodeId || edge.target === nodeId ? [index] : [],
  );
  working = renumberLinkStyles(working, new Set(removedEdges));
  return working === source
    ? failure(source, 'No safe source declaration was found for this node.')
    : { ok: true, source: working };
}

/** The statement that draws only `edge`, or null when it shares one with other edges. */
function findEdgeStatement(
  source: string,
  model: MermaidFlowchartModel,
  edge: MermaidEditableEdge,
): FlowchartStatement | null {
  const connects = (item: { source: string; target: string }) =>
    item.source === edge.source && item.target === edge.target;
  const statements = readFlowchartStatements(source).filter((statement) => {
    const edges = flowchartStatementEdges(statement);
    return edges.length === 1 && connects(edges[0]);
  });
  const parallel = model.edges.filter(connects);
  if (statements.length !== parallel.length) return null;
  return statements[parallel.findIndex((item) => item.id === edge.id)] ?? null;
}

export function disconnectMermaidEdge(
  source: string,
  model: MermaidFlowchartModel,
  edge: MermaidEditableEdge,
): MermaidSourceEditResult {
  const position = model.edges.findIndex((item) => item.id === edge.id);
  const removed = new Set(position < 0 ? [] : [position]);
  const managedMarker = `${EDGE_MARKER}${encodeURIComponent(edge.source)} ${encodeURIComponent(edge.target)}`;
  const withoutManaged = withoutManagedBlock(source, managedMarker);
  if (withoutManaged !== source) {
    return { ok: true, source: renumberLinkStyles(withoutManaged, removed) };
  }

  const statement = findEdgeStatement(source, model, edge);
  if (!statement) {
    return failure(
      source,
      'This connection is part of a compact Mermaid statement; edit it in Source.',
    );
  }
  const working = replaceStatement(source, statement, survivingNodeTexts(source, statement));
  return { ok: true, source: renumberLinkStyles(working, removed) };
}

/**
 * Add, update, or remove a label on a one-edge-per-line flowchart connection.
 * Managed Squisq edges and ordinary Mermaid pipe labels are both supported;
 * compact or otherwise ambiguous statements deliberately fall back to Source.
 */
export function setMermaidEdgeLabel(
  source: string,
  model: MermaidFlowchartModel,
  edge: MermaidEditableEdge,
  label: string,
): MermaidSourceEditResult {
  const nextLabel = label.trim();
  if (nextLabel === edge.label.trim()) {
    return failure(source, 'The connection label is unchanged.');
  }
  if (!isEditableMermaidNodeId(edge.source) || !isEditableMermaidNodeId(edge.target)) {
    return failure(source, 'This connection can only be labeled in Source.');
  }

  const managedMarker = `${EDGE_MARKER}${encodeURIComponent(edge.source)} ${encodeURIComponent(edge.target)}`;
  const statements = readFlowchartStatements(source);
  const markerIndex = statements.findIndex(
    (statement) => statementText(source, statement).trim() === managedMarker,
  );
  const statement =
    markerIndex >= 0 ? statements[markerIndex + 1] : findEdgeStatement(source, model, edge);
  if (!statement) {
    return failure(
      source,
      'This connection is part of an ambiguous Mermaid statement; edit it in Source.',
    );
  }

  // Mermaid also accepts labels written between two link fragments, such as
  // `A -- label --> B`. Rewriting that form risks damaging its link style, and
  // a pipe label cannot be followed by a line break, so keep both source-only.
  const link = statement.links[0];
  const rest = link && source.slice(link.pipeEnd ?? link.operatorEnd);
  if (!link || link.inlineLabel || /^\s*\n/.test(rest)) {
    return failure(source, 'This connection uses a label form that can only be changed in Source.');
  }
  // Mermaid's pipe labels have no backslash escapes, only character codes.
  const formatted = nextLabel ? `|"${encodeMermaidLabel(nextLabel)}"|` : '';
  return { ok: true, source: `${source.slice(0, link.operatorEnd)}${formatted}${rest}` };
}

export function setMermaidFlowchartDirection(
  source: string,
  direction: MermaidFlowchartDirection,
): MermaidSourceEditResult {
  // The colon and dash exclude frontmatter keys such as `flowchart:`.
  const header =
    /^([ \t]*(?:flowchart-elk|flowchart|graph)\b(?![:-]))(?:[ \t]*(?:(?:TB|TD|BT|RL|LR|BR|v)\b|[<>^]))?/m;
  if (!header.test(source)) {
    return failure(source, 'Only flowchart and graph headers have a direction.');
  }
  const next = source.replace(header, (_match, head: string) => `${head} ${direction}`);
  return next === source
    ? failure(source, 'The direction is unchanged.')
    : { ok: true, source: next };
}
