import mermaid from 'mermaid';
import { beforeAll, describe, expect, it } from 'vitest';
import type { MermaidFlowchartModel } from '../mermaidModel';
import { inspectMermaidSource } from '../mermaidRenderer';
import {
  addMermaidNode,
  changeMermaidNodeShape,
  connectMermaidNodes,
  deleteMermaidNode,
  disconnectMermaidEdge,
  duplicateMermaidNode,
  renameMermaidNode,
  setMermaidEdgeLabel,
  setMermaidFlowchartDirection,
  upsertMermaidNode,
} from '../mermaidSourceOps';
import { MERMAID_FLOWCHART_SHAPES } from '../mermaidShapes';

const source = 'flowchart LR\n  start["Start"] --> next["Next"]';
const model: MermaidFlowchartModel = {
  kind: 'flowchart',
  direction: 'LR',
  nodes: [
    { id: 'start', domId: 'flowchart-start-0', label: 'Start', shape: 'rect', classes: [] },
    { id: 'next', domId: 'flowchart-next-1', label: 'Next', shape: 'rect', classes: [] },
  ],
  edges: [
    { id: 'L_start_next_0', source: 'start', target: 'next', label: '', type: 'arrow_point' },
  ],
};

beforeAll(() => {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
  });
});

describe('Mermaid shape coverage', () => {
  it('lists every shape once', () => {
    const ids = MERMAID_FLOWCHART_SHAPES.map((shape) => shape.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('round-trips all 53 shapes through the pinned Mermaid parser', async () => {
    const shapeSource = [
      'flowchart TB',
      ...MERMAID_FLOWCHART_SHAPES.map(
        (shape, index) =>
          `  node${index}@{ shape: ${shape.id}, label: ${JSON.stringify(shape.label)} }`,
      ),
    ].join('\n');
    await expect(mermaid.parse(shapeSource)).resolves.toMatchObject({
      diagramType: expect.stringMatching(/^flowchart/),
    });
  });
});

describe('Mermaid source operations', () => {
  it('updates one managed declaration for repeated rename and shape edits', async () => {
    const renamed = renameMermaidNode(source, model.nodes[0], 'Begin');
    expect(renamed.ok).toBe(true);
    const shaped = changeMermaidNodeShape(
      renamed.source,
      { ...model.nodes[0], label: 'Begin' },
      'cloud',
    );
    expect(shaped.source.match(/%% squisq:node start/g)).toHaveLength(1);
    expect(shaped.source).toContain('start@{ shape: cloud, label: "Begin" }');
    await expect(mermaid.parse(shaped.source)).resolves.toBeTruthy();
  });

  it('adds, duplicates, and connects nodes as ordinary Mermaid statements', async () => {
    const added = addMermaidNode(source, model, 'doc');
    expect(added.nodeId).toBe('node');
    const duplicated = duplicateMermaidNode(added.source, model, model.nodes[1]);
    expect(duplicated.nodeId).toBe('next_copy');
    const expandedModel: MermaidFlowchartModel = {
      ...model,
      nodes: [
        ...model.nodes,
        { id: 'node', domId: 'node', label: 'New node', shape: 'doc', classes: [] },
      ],
    };
    const connected = connectMermaidNodes(duplicated.source, expandedModel, 'next', 'node');
    expect(connected.source).toContain('next --> node');
    await expect(mermaid.parse(connected.source)).resolves.toBeTruthy();
  });

  it('deletes a node from a simple edge while preserving its peer declaration', async () => {
    const deleted = deleteMermaidNode(source, model, 'start');
    expect(deleted.ok).toBe(true);
    expect(deleted.source).toBe('flowchart LR\n  next["Next"]');
    await expect(mermaid.parse(deleted.source)).resolves.toBeTruthy();
  });

  it('disconnects a simple edge while preserving both endpoint declarations', async () => {
    const disconnected = disconnectMermaidEdge(source, model, model.edges[0]);
    expect(disconnected.ok).toBe(true);
    expect(disconnected.source).toBe('flowchart LR\n  start["Start"]\n  next["Next"]');
    await expect(mermaid.parse(disconnected.source)).resolves.toBeTruthy();
  });

  it('adds, updates, and removes an ordinary Mermaid connection label', async () => {
    const labeled = setMermaidEdgeLabel(source, model, model.edges[0], 'continues');
    expect(labeled.ok).toBe(true);
    expect(labeled.source).toContain('-->|"continues"| next["Next"]');
    await expect(mermaid.parse(labeled.source)).resolves.toBeTruthy();

    const labeledEdge = { ...model.edges[0], label: 'continues' };
    const updated = setMermaidEdgeLabel(labeled.source, model, labeledEdge, 'when ready');
    expect(updated.ok).toBe(true);
    expect(updated.source).toContain('-->|"when ready"| next["Next"]');
    await expect(mermaid.parse(updated.source)).resolves.toBeTruthy();

    const cleared = setMermaidEdgeLabel(
      updated.source,
      model,
      { ...model.edges[0], label: 'when ready' },
      '',
    );
    expect(cleared.ok).toBe(true);
    expect(cleared.source).toBe(source);
    await expect(mermaid.parse(cleared.source)).resolves.toBeTruthy();
  });

  it('labels Squisq-managed connections without adding a second edge statement', async () => {
    const expandedModel: MermaidFlowchartModel = {
      ...model,
      nodes: [
        ...model.nodes,
        { id: 'third', domId: 'third', label: 'Third', shape: 'rect', classes: [] },
      ],
    };
    const connected = connectMermaidNodes(source, expandedModel, 'next', 'third');
    const managedEdge = {
      id: 'managed',
      source: 'next',
      target: 'third',
      label: '',
    };
    const labeled = setMermaidEdgeLabel(connected.source, expandedModel, managedEdge, 'handoff');
    expect(labeled.ok).toBe(true);
    expect(labeled.source.match(/next -->/g)).toHaveLength(1);
    expect(labeled.source).toContain('next -->|"handoff"| third');
    await expect(mermaid.parse(labeled.source)).resolves.toBeTruthy();
  });

  it('refuses to label an edge inside a compact statement', () => {
    const denseSource = 'flowchart LR\n  start & next --> third';
    const denseModel: MermaidFlowchartModel = {
      kind: 'flowchart',
      direction: 'LR',
      nodes: ['start', 'next', 'third'].map((id) => ({
        id,
        domId: id,
        label: id,
        shape: 'rect' as const,
        classes: [],
      })),
      edges: [
        { id: '1', source: 'start', target: 'third', label: '' },
        { id: '2', source: 'next', target: 'third', label: '' },
      ],
    };
    const result = setMermaidEdgeLabel(denseSource, denseModel, denseModel.edges[0], 'unsafe');
    expect(result.ok).toBe(false);
    expect(result.source).toBe(denseSource);
  });

  it('refuses a destructive edit that would erase unrelated compact edges', () => {
    const denseSource = 'flowchart LR\n  start & next --> third & fourth';
    const denseModel: MermaidFlowchartModel = {
      kind: 'flowchart',
      direction: 'LR',
      nodes: ['start', 'next', 'third', 'fourth'].map((id) => ({
        id,
        domId: id,
        label: id,
        shape: 'rect' as const,
        classes: [],
      })),
      edges: [
        { id: '1', source: 'start', target: 'third', label: '' },
        { id: '2', source: 'start', target: 'fourth', label: '' },
        { id: '3', source: 'next', target: 'third', label: '' },
        { id: '4', source: 'next', target: 'fourth', label: '' },
      ],
    };
    const result = deleteMermaidNode(denseSource, denseModel, 'next');
    expect(result.ok).toBe(false);
    expect(result.source).toBe(denseSource);
  });

  it('changes the diagram direction without touching the body', () => {
    const result = setMermaidFlowchartDirection(source, 'TB');
    expect(result.source).toBe('flowchart TB\n  start["Start"] --> next["Next"]');
  });

  it('rejects ids that cannot be safely emitted in general node syntax', () => {
    expect(
      upsertMermaidNode(source, {
        id: 'not safe',
        label: 'Nope',
        shape: 'rect',
        classes: [],
      }).ok,
    ).toBe(false);
  });
});

async function readFlowchart(text: string): Promise<MermaidFlowchartModel> {
  const read = await inspectMermaidSource(text);
  if (read?.kind !== 'flowchart') throw new Error(`Not an editable flowchart: ${text}`);
  return read;
}

const nodeLabels = (read: MermaidFlowchartModel) =>
  Object.fromEntries(read.nodes.map((node) => [node.id, node.label]));
const edgePairs = (read: MermaidFlowchartModel) =>
  read.edges.map((edge) => `${edge.source}>${edge.target}`);

describe('Mermaid flowchart edits, read back by Mermaid', () => {
  it.each([
    [
      'a subgraph title',
      'B',
      ['subgraph s1 [Team B]', 'A --> C', 'end', 'A --> B'],
      [0, 1, 2, 'A'],
    ],
    ['an unquoted label', 'B', ['A[Plan B]', 'B[End]', 'A --> C'], [0, 2]],
    ['a dotted id', 'api', ['api[API]', 'api.v1[API v1]', 'style api.v1 fill:#f00'], [1, 2]],
    ['a dotted edge end', 'api', ['api[API]', 'api.v1 --> db'], [1]],
    ['a comment', 'B', ['%% B is optional', 'A --> C', 'B'], [0, 1]],
    [
      'a class list',
      'B',
      ['A & B', 'C', 'classDef hot fill:#f00', 'class A,B hot'],
      ['A', 1, 2, 'class A hot'],
    ],
    [
      'a later link style',
      'B',
      ['A --> B', 'A --> C', 'linkStyle 1 stroke:#f00'],
      ['A', 1, 'linkStyle 0 stroke:#f00'],
    ],
  ])('deletes a node and keeps %s', async (_name, id, lines, kept) => {
    const text = ['flowchart TD', ...lines].join('\n');
    const before = await readFlowchart(text);
    const result = deleteMermaidNode(text, before, id);
    const expected = kept.map((line) => (typeof line === 'number' ? lines[line] : line));
    expect(result).toEqual({ ok: true, source: ['flowchart TD', ...expected].join('\n') });

    const after = await readFlowchart(result.source);
    const others = before.nodes.filter((node) => node.id !== id);
    expect(nodeLabels(after)).toEqual(
      Object.fromEntries(others.map((node) => [node.id, node.label])),
    );
    expect(edgePairs(after)).toEqual(
      edgePairs(before).filter((pair) => !pair.split('>').includes(id)),
    );
  });

  it.each([
    ['graph TD; A-->B; B-->C', 'graph LR; A-->B; B-->C'],
    ['flowchart TB; A[Start]-->B[End]\n  B-->C', 'flowchart LR; A[Start]-->B[End]\n  B-->C'],
    ['graph TD;\n  A-->B;', 'graph LR;\n  A-->B;'],
    ['graph>;A-->B', 'graph LR;A-->B'],
    ['flowchart\n  A-->B', 'flowchart LR\n  A-->B'],
    [
      '---\nconfig:\n  flowchart:\n    curve: linear\n---\nflowchart TD\n  A-->B',
      '---\nconfig:\n  flowchart:\n    curve: linear\n---\nflowchart LR\n  A-->B',
    ],
  ])('changes only the direction of %j', async (before, after) => {
    const result = setMermaidFlowchartDirection(before, 'LR');
    expect(result).toEqual({ ok: true, source: after });
    const read = await readFlowchart(result.source);
    expect(read.direction).toBe('LR');
    expect(edgePairs(read)).toEqual(edgePairs(await readFlowchart(before)));
  });

  it.each(['say "hi"', 'C:\\new\\temp', 'a|b', '`code`', '#35; #quot; #1'])(
    'shows the connection label %j as typed',
    async (label) => {
      const text = 'flowchart LR\n  a["A"] --> b["B"]';
      const read = await readFlowchart(text);
      const first = setMermaidEdgeLabel(text, read, read.edges[0], label);
      const labeled = await readFlowchart(first.source);
      expect(labeled.edges[0].label).toBe(label);

      const second = setMermaidEdgeLabel(first.source, labeled, labeled.edges[0], `${label}!`);
      expect((await readFlowchart(second.source)).edges[0].label).toBe(`${label}!`);
    },
  );

  it.each([
    ['person', 'person'],
    ['folder', 'folder'],
    ['directory', 'folder'],
    ['bucket', 'bucket'],
    ['console', 'console'],
    ['browser', 'browser'],
    ['decision', 'diam'],
    ['lined-process', 'lin-rect'],
    ['tagged-rectangle', 'tag-rect'],
    ['small-circle', 'sm-circ'],
    ['lightning-bolt', 'bolt'],
    ['framed-circle', 'fr-circ'],
    ['bow-tie-rectangle', 'bow-rect'],
    ['lined-document', 'lin-doc'],
  ])('keeps the shape %s when a node is renamed or duplicated', async (authored, shape) => {
    const text = `flowchart LR\n  a@{ shape: ${authored}, label: "User" } --> b[Web]`;
    const read = await readFlowchart(text);
    const renamed = renameMermaidNode(text, read.nodes[0], 'Admin');
    expect((await readFlowchart(renamed.source)).nodes[0]).toMatchObject({ label: 'Admin', shape });
    const copied = duplicateMermaidNode(text, read, read.nodes[0]);
    expect((await readFlowchart(copied.source)).nodes[2]).toMatchObject({ id: 'a_copy', shape });
    // Removing the neighbor leaves the author's own spelling in place.
    expect(deleteMermaidNode(text, read, 'b').source).toBe(
      `flowchart LR\n  a@{ shape: ${authored}, label: "User" }`,
    );
  });

  it('keeps the class of a node that is renamed or duplicated', async () => {
    const text =
      'flowchart LR\n  a[Web]:::hot --> b\n  classDef hot fill:#f00\n  click a "https://x.com"';
    const read = await readFlowchart(text);
    const copied = duplicateMermaidNode(text, read, read.nodes[0]);
    const copy = (await readFlowchart(copied.source)).nodes[2];
    expect(copy).toMatchObject({ id: 'a_copy', label: 'Web copy', classes: ['hot'] });
    for (const [source, node] of [
      [text, read.nodes[0]],
      [copied.source, copy],
    ] as const) {
      const renamed = renameMermaidNode(source, node, 'say "} now"');
      const after = (await readFlowchart(renamed.source)).nodes.find(({ id }) => id === node.id);
      expect(after).toMatchObject({ label: 'say "} now"', classes: node.classes });
    }
  });

  it('leaves a subgraph that connections use as a node to Source', async () => {
    const text = 'flowchart LR\n  subgraph one [Team]\n    a\n  end\n  one --> b';
    const read = await readFlowchart(text);
    const node = read.nodes.find(({ id }) => id === 'one')!;
    for (const result of [
      renameMermaidNode(text, node, 'Crew'),
      duplicateMermaidNode(text, read, node),
      deleteMermaidNode(text, read, 'one'),
    ]) {
      expect(result).toEqual({
        ok: false,
        source: text,
        reason: expect.stringContaining('Source'),
      });
    }
  });

  it('writes a shape it does not know back under its own name', () => {
    const node = {
      ...model.nodes[0],
      origin: { authoredShape: 'newer-shape' },
    };
    expect(renameMermaidNode(source, node, 'Begin').source).toContain(
      'start@{ shape: newer-shape, label: "Begin" }',
    );
  });
});
