import { beforeAll, describe, expect, it } from 'vitest';
import mermaid from 'mermaid';
import { MERMAID_DIAGRAM_TYPES } from '../mermaidDiagramTypes';
import {
  addAdapterNode,
  connectAdapterNodes,
  deleteAdapterText,
  deleteAdapterNode,
  disconnectAdapterEdge,
  duplicateAdapterNode,
  inspectMermaidSourceAdapter,
  renameAdapterText,
  renameAdapterNode,
  setAdapterEdgeLabel,
  setAdapterProperty,
} from '../mermaidSourceAdapters';
import {
  mermaidEditableTexts,
  type MermaidEditableNode,
  type MermaidSourceEditableModel,
} from '../mermaidModel';

beforeAll(() => {
  mermaid.initialize({ startOnLoad: false, suppressErrorRendering: true, securityLevel: 'strict' });
});

const sourceTypes = MERMAID_DIAGRAM_TYPES.filter((type) => type.id !== 'flowchart');

function editableName(kind: string): string {
  if (kind === 'er') return 'RENAMED_ENTITY';
  if (kind === 'sankey') return 'Renamed flow node';
  return 'Renamed item';
}

function edgeLabel(kind: string): string {
  if (kind === 'sankey') return '42';
  if (kind === 'requirement') return 'verifies';
  return 'edited relationship';
}

function propertyValue(id: string, current: string | boolean): string | boolean {
  if (typeof current === 'boolean') return !current;
  if (id === 'direction') return current === 'LR' ? 'TB' : 'LR';
  if (id === 'dateFormat') return 'YYYY-MM-DD HH:mm';
  if (id === 'xAxis')
    return current.startsWith('[') ? '[Q1, Q2, Q3, Q4]' : 'Low cost --> High cost';
  return 'Edited diagram';
}

describe('Mermaid source adapters', () => {
  it.each(sourceTypes)('inspects $label starter as editable source entities', ({ starter }) => {
    const model = inspectMermaidSourceAdapter(starter);
    expect(model).not.toBeNull();
    expect(model?.nodes.length || model?.edges.length).toBeGreaterThan(0);
  });

  it.each(sourceTypes)(
    'keeps every advertised $label gesture valid Mermaid',
    async ({ starter }) => {
      const model = inspectMermaidSourceAdapter(starter);
      expect(model).not.toBeNull();
      if (!model) return;

      const candidates: { name: string; source: string }[] = [];
      const first = model.nodes[0];
      const last = model.nodes[model.nodes.length - 1];
      const firstEdge = model.edges[0];

      if (model.capabilities.addNode) {
        const result = addAdapterNode(starter, model);
        expect(result.ok, `${model.kind} add: ${result.reason}`).toBe(true);
        candidates.push({ name: 'add', source: result.source });
      }
      if (model.capabilities.renameNode && first) {
        const result = renameAdapterNode(starter, model, first, editableName(model.kind));
        expect(result.ok, `${model.kind} rename: ${result.reason}`).toBe(true);
        candidates.push({ name: 'rename', source: result.source });
      }
      if (model.capabilities.duplicateNode && last) {
        const result = duplicateAdapterNode(starter, model, last);
        expect(result.ok, `${model.kind} duplicate: ${result.reason}`).toBe(true);
        candidates.push({ name: 'duplicate', source: result.source });
      }
      if (model.capabilities.deleteNode && last) {
        const result = deleteAdapterNode(starter, model, last);
        expect(result.ok, `${model.kind} delete: ${result.reason}`).toBe(true);
        candidates.push({ name: 'delete', source: result.source });
      }
      if (model.capabilities.connect && model.nodes.length > 1) {
        const pair = model.nodes
          .flatMap((source) => model.nodes.map((target) => [source, target] as const))
          .find(
            ([source, target]) =>
              source.id !== target.id &&
              !model.edges.some((edge) => edge.source === source.id && edge.target === target.id),
          );
        if (pair) {
          const result = connectAdapterNodes(starter, model, pair[0].id, pair[1].id);
          expect(result.ok, `${model.kind} connect: ${result.reason}`).toBe(true);
          candidates.push({ name: 'connect', source: result.source });
        }
      }
      if (model.capabilities.disconnect && firstEdge) {
        const result = disconnectAdapterEdge(starter, model, firstEdge);
        expect(result.ok, `${model.kind} disconnect: ${result.reason}`).toBe(true);
        candidates.push({ name: 'disconnect', source: result.source });
      }
      if (model.capabilities.edgeLabel && firstEdge) {
        const result = setAdapterEdgeLabel(starter, model, firstEdge, edgeLabel(model.kind));
        expect(result.ok, `${model.kind} edge label: ${result.reason}`).toBe(true);
        candidates.push({ name: 'edge label', source: result.source });
      }
      for (const property of model.properties.slice(0, 2)) {
        const result = setAdapterProperty(
          starter,
          model,
          property.id,
          propertyValue(property.id, property.value),
        );
        expect(result.ok, `${model.kind} ${property.id}: ${result.reason}`).toBe(true);
        candidates.push({ name: `property ${property.id}`, source: result.source });
      }

      for (const candidate of candidates) {
        await expect(
          mermaid.parse(candidate.source),
          `${model.kind} ${candidate.name}\n${candidate.source}`,
        ).resolves.toBeTruthy();
      }
    },
  );

  it('models Gantt tasks and after clauses as editable nodes and dependencies', () => {
    const gantt = MERMAID_DIAGRAM_TYPES.find((type) => type.id === 'gantt')!;
    const model = inspectMermaidSourceAdapter(gantt.starter)!;
    expect(model.kind).toBe('gantt');
    expect(model.nodes.map((node) => [node.id, node.label])).toEqual([
      ['design', 'Design'],
      ['build', 'Implement'],
      ['gantt-task-6', 'Ship'],
    ]);
    expect(model.edges.map((edge) => [edge.source, edge.target])).toEqual([
      ['design', 'build'],
      ['build', 'gantt-task-6'],
    ]);
  });

  it('materializes a stable Gantt task id when an implicit-id task becomes a dependency', async () => {
    const gantt = MERMAID_DIAGRAM_TYPES.find((type) => type.id === 'gantt')!;
    const model = inspectMermaidSourceAdapter(gantt.starter)!;
    const result = connectAdapterNodes(gantt.starter, model, 'gantt-task-6', 'design');
    expect(result.ok).toBe(true);
    expect(result.source).toContain('Ship :milestone, task, after build, 0d');
    expect(result.source).toContain('Design :done, design, after task, 3d');
    await expect(mermaid.parse(result.source)).resolves.toBeTruthy();
  });

  it('models Timeline titles, periods, and events as editable rendered items', () => {
    const timeline = MERMAID_DIAGRAM_TYPES.find((type) => type.id === 'timeline')!;
    const model = inspectMermaidSourceAdapter(timeline.starter)!;
    expect(model.kind).toBe('timeline');
    expect(model.nodes.map((node) => node.label)).toEqual(['Research', 'Build', 'Test', 'Launch']);
    expect(
      mermaidEditableTexts(model).map((text) => [
        text.label,
        text.target,
        text.deletable,
        text.origin?.role,
      ]),
    ).toEqual([
      ['Research', 'node', true, undefined],
      ['Build', 'node', true, undefined],
      ['Test', 'node', true, undefined],
      ['Launch', 'node', true, undefined],
      ['Product launch', 'property', true, undefined],
      ['Q1', 'source', false, 'timeline-period'],
      ['Q2', 'source', false, 'timeline-period'],
      ['Q3', 'source', false, 'timeline-period'],
    ]);
    expect(model.capabilities.connectionHint).toContain('chronological order');
  });

  it('renames Timeline titles and periods without changing their events', async () => {
    const timeline = MERMAID_DIAGRAM_TYPES.find((type) => type.id === 'timeline')!;
    const model = inspectMermaidSourceAdapter(timeline.starter)!;
    const texts = mermaidEditableTexts(model);
    const title = texts.find((text) => text.target === 'property' && text.targetId === 'title')!;
    const period = texts.find((text) => text.origin?.role === 'timeline-period')!;

    const renamedTitle = renameAdapterText(timeline.starter, model, title, 'Release plan');
    expect(renamedTitle.ok).toBe(true);
    expect(renamedTitle.source).toContain('title Release plan');
    expect(renamedTitle.source).toContain('Q1 : Research');
    await expect(mermaid.parse(renamedTitle.source)).resolves.toBeTruthy();

    const renamedPeriod = renameAdapterText(timeline.starter, model, period, 'First quarter');
    expect(renamedPeriod.ok).toBe(true);
    expect(renamedPeriod.source).toContain('First quarter : Research');
    expect(renamedPeriod.source).toContain('title Product launch');
    await expect(mermaid.parse(renamedPeriod.source)).resolves.toBeTruthy();

    const deletedTitle = deleteAdapterText(timeline.starter, model, title);
    expect(deletedTitle.ok).toBe(true);
    expect(deletedTitle.source).not.toContain('title Product launch');
    expect(deleteAdapterText(timeline.starter, model, period).ok).toBe(false);
  });

  it('deletes one Timeline event without dropping its period siblings', async () => {
    const timeline = MERMAID_DIAGRAM_TYPES.find((type) => type.id === 'timeline')!;
    const model = inspectMermaidSourceAdapter(timeline.starter)!;
    const build = mermaidEditableTexts(model).find((text) => text.label === 'Build')!;
    const deleted = deleteAdapterText(timeline.starter, model, build);
    expect(deleted.ok).toBe(true);
    expect(deleted.source).toContain('Q2 : Test');
    expect(deleted.source).not.toContain('Build');
    await expect(mermaid.parse(deleted.source)).resolves.toBeTruthy();
  });

  it.each([
    ['architecture', 'API', 'Platform'],
    ['class', '+String name', '+String title'],
    ['gantt', 'Build', 'Delivery'],
    ['git-graph', 'feature', 'release'],
    ['journey', 'Discover', 'Explore'],
    ['kanban', 'To do', 'Backlog'],
    ['quadrant', 'Low effort', 'Small effort'],
    ['xy-chart', 'Jan', 'May'],
  ] as const)('renames authored %s labels through the text contract', async (kind, from, to) => {
    const diagram = MERMAID_DIAGRAM_TYPES.find((type) => type.id === kind)!;
    const model = inspectMermaidSourceAdapter(diagram.starter)!;
    const selected = mermaidEditableTexts(model).find((text) => text.label === from)!;
    const renamed = renameAdapterText(diagram.starter, model, selected, to);
    expect(renamed.ok, renamed.reason).toBe(true);
    expect(renamed.source).toContain(to);
    await expect(mermaid.parse(renamed.source)).resolves.toBeTruthy();
  });

  it('deletes only source labels whose surrounding construct remains valid', async () => {
    const journey = MERMAID_DIAGRAM_TYPES.find((type) => type.id === 'journey')!;
    const model = inspectMermaidSourceAdapter(journey.starter)!;
    const section = mermaidEditableTexts(model).find((text) => text.label === 'Discover')!;
    const deleted = deleteAdapterText(journey.starter, model, section);
    expect(deleted.ok).toBe(true);
    expect(deleted.source).not.toContain('section Discover');
    expect(deleted.source).toContain('Find product: 5: Customer');
    await expect(mermaid.parse(deleted.source)).resolves.toBeTruthy();
  });

  it.each(['entity-relationship', 'sankey', 'requirement'])(
    'does not advertise deletion for required %s relationship text',
    (kind) => {
      const diagram = MERMAID_DIAGRAM_TYPES.find((type) => type.id === kind)!;
      const model = inspectMermaidSourceAdapter(diagram.starter)!;
      const relationships = mermaidEditableTexts(model).filter((text) => text.target === 'edge');
      expect(relationships.length).toBeGreaterThan(0);
      expect(relationships.every((text) => !text.deletable)).toBe(true);
    },
  );
});

/** The parsed diagram, so that a source is judged by Mermaid and not by its text. */
async function mermaidDb<T>(source: string): Promise<T> {
  return (await mermaid.mermaidAPI.getDiagramFromText(source)).db as unknown as T;
}

function inspect(source: string): MermaidSourceEditableModel {
  const model = inspectMermaidSourceAdapter(source);
  if (!model) throw new Error(`Not an editable diagram: ${source}`);
  return model;
}

function nodeNamed(model: MermaidSourceEditableModel, name: string): MermaidEditableNode {
  const found = model.nodes.find((node) => node.id === name || node.label === name);
  if (!found) throw new Error(`No item ${name}`);
  return found;
}

function deleteNamed(source: string, name: string) {
  const model = inspect(source);
  return deleteAdapterNode(source, model, nodeNamed(model, name));
}

function renameNamed(source: string, name: string, label: string) {
  const model = inspect(source);
  return renameAdapterNode(source, model, nodeNamed(model, name), label);
}

function labelFirstEdge(source: string, label: string) {
  const model = inspect(source);
  return setAdapterEdgeLabel(source, model, model.edges[0], label);
}

const text = (...lines: string[]) => lines.join('\n');

/** Mermaid reads Gantt dates in local time. */
const localDay = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

describe('Mermaid source adapter edits', () => {
  it.each(sourceTypes.filter((type) => type.id !== 'sankey'))(
    'names the item that was added to or copied in the $label starter',
    ({ starter }) => {
      const model = inspect(starter);
      const before = model.nodes.length;
      const results = [addAdapterNode(starter, model)];
      // A mind map has one root, so the second topic is the one to copy.
      for (const item of model.nodes.slice(1)) {
        results.push(duplicateAdapterNode(starter, model, item));
      }
      for (const { source, nodeId } of results) {
        const { nodes } = inspect(source);
        expect(nodes).toHaveLength(before + 1);
        const added = nodes.find((item) => item.id === nodeId);
        expect(added, `${nodeId}\n${source}`).toBeDefined();
        expect(source.split('\n')[Number(added!.origin?.line)]).not.toBe(
          starter.split('\n')[Number(added!.origin?.line)],
        );
      }
    },
  );

  it.each([
    ['plain', '  Todo', '  Done'],
    ['bracketed', '  [Todo]', '  [Done]'],
  ])('reads and edits the tasks below %s Kanban column titles', async (_kind, todo, done) => {
    const board = text('kanban', '  %% board', todo, '    t1[Create doc]', done, '    t2[Ship]');
    const model = inspect(board);
    expect(model.nodes.map(({ id, label }) => [id, label])).toEqual([
      ['t1', 'Create doc'],
      ['t2', 'Ship'],
    ]);
    expect(deleteAdapterNode(board, model, model.nodes[1]).source).toBe(
      text('kanban', '  %% board', todo, '    t1[Create doc]', done),
    );
    const empty = text('kanban', todo, done);
    const added = addAdapterNode(empty, inspect(empty));
    expect(added.source).toBe(text(empty, '    node[New task]'));
    await expect(mermaid.parse(added.source)).resolves.toBeTruthy();
  });

  it('keeps a colon that is typed in the text of a task or an event', async () => {
    const gantt = text('gantt', '  dateFormat YYYY-MM-DD', '  Design :a, 2024-01-01, 3d');
    const renamed = renameNamed(gantt, 'Design', 'Design: 9:30');
    expect(renamed.source).toContain('  Design#58; 9#58;30 :a, 2024-01-01, 3d');
    const copied = duplicateAdapterNode(
      renamed.source,
      inspect(renamed.source),
      nodeNamed(inspect(renamed.source), 'Design: 9:30'),
    );
    expect(inspect(copied.source).nodes.map((item) => item.label)).toEqual([
      'Design: 9:30',
      'Design: 9:30 copy',
    ]);
    const db = await mermaidDb<{ getTasks(): { task: string }[] }>(copied.source);
    // Mermaid holds a character code as a placeholder until it draws.
    expect(
      db
        .getTasks()[1]
        .task.replace(/\uFB02\u00B0\u00B058\u00B6\u00DF/g, ':')
        .trim(),
    ).toBe('Design: 9:30 copy');
  });

  it.each(sourceTypes)('deletes every item of the $label starter or says why not', async (type) => {
    const model = inspect(type.starter);
    const refused: string[] = [];
    for (const node of model.nodes) {
      const result = deleteAdapterNode(type.starter, model, node);
      if (!result.ok) {
        expect(result).toEqual({ ok: false, source: type.starter, reason: expect.any(String) });
        refused.push(node.label);
        continue;
      }
      await expect(mermaid.parse(result.source), result.source).resolves.toBeTruthy();
      if (model.kind === 'gantt') {
        const db = await mermaidDb<{ getTasks(): unknown[] }>(result.source);
        expect(db.getTasks()).toHaveLength(model.nodes.length - 1);
      }
    }
    const required: Record<string, string[]> = {
      mindmap: [model.nodes[0].label],
      'git-graph': ['Plan', 'Build'],
    };
    expect(refused).toEqual(required[type.id] ?? []);
  });

  it('edits and removes an entity block that follows its relationship', async () => {
    const source = text(
      'erDiagram',
      '  CUSTOMER ||--o{ ORDER : places',
      '  ORDER {',
      '    int id',
      '  }',
      '  CUSTOMER {',
      '    string name',
      '  }',
    );
    expect(inspect(source).texts?.map((item) => item.label)).toEqual(['int id', 'string name']);
    const deleted = deleteNamed(source, 'CUSTOMER');
    expect(deleted.source).toBe(text('erDiagram', '  ORDER {', '    int id', '  }'));
    await expect(mermaid.parse(deleted.source)).resolves.toBeTruthy();
  });

  it('removes a class together with its body', async () => {
    const source = text(
      'classDiagram',
      '  class Duck {',
      '    +swim()',
      '  }',
      '  Animal <|-- Duck',
      '  Animal : +int age',
    );
    const deleted = deleteNamed(source, 'Duck');
    expect(deleted.source).toBe(text('classDiagram', '  Animal : +int age'));
    await expect(mermaid.parse(deleted.source)).resolves.toBeTruthy();
  });

  it.each([
    // Mermaid needs a start after an id, so the task takes over the deleted one's.
    [
      'their only dependency',
      ['A :a1, 2024-01-01, 3d', 'B :b1, after a1, 3d'],
      'a1',
      ['B :b1, 2024-01-01, 3d'],
      ['2024-01-01'],
    ],
    [
      'one of two dependencies',
      ['A :a1, 2024-01-01, 3d', 'B :b1, 2024-01-02, 1d', 'C :c1, after a1 b1, 3d'],
      'a1',
      ['B :b1, 2024-01-02, 1d', 'C :c1, after b1, 3d'],
      ['2024-01-02', '2024-01-03'],
    ],
    [
      'the middle of a chain',
      ['A :a1, 2024-01-01, 3d', 'B :b1, after a1, 3d', 'C :crit, c1, after b1, 3d'],
      'b1',
      ['A :a1, 2024-01-01, 3d', 'C :crit, c1, after a1, 3d'],
      ['2024-01-01', '2024-01-04'],
    ],
    [
      'the task that gave the next one its start',
      ['A :2024-01-01, 3d', 'B :3d'],
      'A',
      ['B :2024-01-01, 3d'],
      ['2024-01-01'],
    ],
  ])(
    'keeps the other Gantt tasks on valid dates after deleting %s',
    async (_name, tasks, id, kept, starts) => {
      const header = ['gantt', 'dateFormat YYYY-MM-DD'];
      const deleted = deleteNamed(text(...header, ...tasks), id);
      expect(deleted.source).toBe(text(...header, ...kept));
      const db = await mermaidDb<{ getTasks(): { startTime: Date }[] }>(deleted.source);
      expect(db.getTasks().map((task) => localDay(task.startTime))).toEqual(starts);
    },
  );

  describe('disconnecting a Gantt dependency', () => {
    const chart = (publish: string, ...calendar: string[]) =>
      text(
        'gantt',
        'dateFormat YYYY-MM-DD',
        ...calendar,
        'Draft :draft, 2027-01-01, 2d',
        'Slow review :review, 2027-01-01, 10d',
        `Publish :${publish}, 2d`,
      );

    function disconnectDraft(source: string) {
      const model = inspect(source);
      const edge = model.edges.find((edge) => edge.source === 'draft')!;
      return disconnectAdapterEdge(source, model, edge);
    }

    async function publishDates(source: string) {
      const db = await mermaidDb<{
        getTasks(): { task: string; startTime: Date; endTime: Date }[];
      }>(source);
      const publish = db.getTasks().find((task) => task.task.trim() === 'Publish')!;
      return [localDay(publish.startTime), localDay(publish.endTime)];
    }

    it.each([
      ['unnamed', ''],
      ['named', 'publish, '],
    ])('preserves the dates of a task (%s) after removing its sole dependency', async (_, id) => {
      const source = chart(`${id}after draft`);
      const before = await publishDates(source);
      expect(before).toEqual(['2027-01-03', '2027-01-05']);
      const result = disconnectDraft(source);
      expect(result.ok).toBe(true);
      expect(await publishDates(result.source)).toEqual(before);
      expect(result.source).toBe(chart(`${id}2027-01-03`));
    });

    it('keeps the remaining dependency', () => {
      const result = disconnectDraft(chart('after draft review'));
      expect(result.source).toBe(chart('after review'));
    });

    it('leaves unsupported calendars unchanged and directs the author to Source', () => {
      const source = chart('after draft', 'excludes weekends');
      expect(disconnectDraft(source)).toEqual({
        ok: false,
        source,
        reason: expect.stringContaining('Source'),
      });
    });
  });

  it('adds, copies, connects, and disconnects Gantt tasks with dates Mermaid accepts', async () => {
    const source = text(
      'gantt',
      '  dateFormat YYYY-MM-DD',
      '  A :a, 2024-01-01, 3d',
      '  B :crit, b, after a, 2d',
      '  C :1d',
    );
    const model = inspect(source);
    const [a, , c] = model.nodes;
    const starts = async (result: { source: string }) => {
      const db = await mermaidDb<{ getTasks(): { task: string; startTime: Date }[] }>(
        result.source,
      );
      return db
        .getTasks()
        .map((task) => `${task.task.trim()} ${localDay(task.startTime).slice(8)}`);
    };
    expect(await starts(addAdapterNode(source, model))).toEqual([
      'A 01',
      'B 04',
      'C 06',
      'New task 07',
    ]);
    expect(await starts(duplicateAdapterNode(source, model, c))).toEqual([
      'A 01',
      'B 04',
      'C 06',
      'C copy 07',
    ]);
    expect(await starts(connectAdapterNodes(source, model, a.id, c.id))).toEqual([
      'A 01',
      'B 04',
      'C 04',
    ]);
    expect(await starts(disconnectAdapterEdge(source, model, model.edges[0]))).toEqual([
      'A 01',
      'B 04',
      'C 06',
    ]);
  });

  it('keeps the colon of a message whose label is removed', async () => {
    const source = text(
      'sequenceDiagram',
      '  Client->>Service: Request',
      '  Service-->>Client: Ok',
    );
    const removed = labelFirstEdge(source, '');
    expect(removed.source).toBe(
      text('sequenceDiagram', '  Client->>Service:', '  Service-->>Client: Ok'),
    );
    await expect(mermaid.parse(removed.source)).resolves.toBeTruthy();
    expect(inspect(removed.source).edges.map((edge) => edge.label)).toEqual(['', 'Ok']);
  });

  it.each([
    ['erDiagram', '  CUSTOMER ||--o{ ORDER : places'],
    ['sankey-beta', 'A,B,10'],
    ['requirementDiagram', '  a - satisfies -> b'],
  ])('refuses to remove the label a %s connection needs', (...lines) => {
    const source = text(...lines);
    expect(labelFirstEdge(source, ' ')).toEqual({
      ok: false,
      source,
      reason: expect.stringContaining('needs a label'),
    });
  });

  it('quotes an entity relationship label and reads it back without quotes', async () => {
    const source = text('erDiagram', '  CUSTOMER ||--o{ ORDER : places');
    const labeled = labelFirstEdge(source, 'has many: 5+');
    expect(inspect(labeled.source).edges[0].label).toBe('has many: 5+');
    const db = await mermaidDb<{ getRelationships(): { roleA: string }[] }>(labeled.source);
    expect(db.getRelationships()[0].roleA).toBe('has many: 5+');
  });

  it.each<[string, string, string[], (number | string)[]]>([
    [
      'sequence',
      'Web',
      [
        'sequenceDiagram',
        'participant Web',
        'participant API',
        'Web->>API: load',
        'API ->> DB: query for Web',
        'note over Web,DB: Web',
        'Web->>Cache: warm',
      ],
      [0, 2, 4, 'note over DB: Web', 'participant Cache'],
    ],
    [
      'state',
      'Idle',
      [
        'stateDiagram-v2',
        '[*] --> Idle',
        'Idle --> Busy',
        'Busy --> Done : not Idle',
        'note right of Busy: Idle',
        'classDef hot fill:#f00',
        'class Idle, Done hot',
      ],
      [0, 3, 4, 5, 'class Done hot'],
    ],
    [
      'class',
      'Dog',
      [
        'classDiagram',
        'class Animal {',
        '+Dog friend',
        '}',
        'Animal <|-- Dog',
        'Cat : +chase(Dog d)',
        'Animal <|-- Cat : eats Dog',
        'note for Cat "Dog"',
      ],
      [0, 1, 2, 3, 5, 6, 7],
    ],
    [
      'er',
      'DOG',
      ['erDiagram', 'CAT ||--o{ TOY : DOG', 'DOG ||--o{ CAT : hunts', 'CAT {', 'string DOG', '}'],
      [0, 1, 3, 4, 5],
    ],
    [
      'c4',
      'app',
      [
        'C4Context',
        'System(app, "App")',
        'System(api, "Backend for app clients")',
        'Rel(app, api, "Uses")',
        'UpdateElementStyle(app, $bgColor="red")',
      ],
      [0, 2],
    ],
    [
      'architecture',
      'db',
      [
        'architecture-beta',
        'service db(database)[Database]',
        'service web(server)[Web of db]',
        'service cache(disk)[Cache]',
        'db:L -- R:web',
        'web:L -- R:cache',
      ],
      [0, 2, 3, 5],
    ],
    [
      'requirement',
      'req',
      [
        'requirementDiagram',
        'requirement req {',
        'id: 1',
        '}',
        'requirement other {',
        'id: 2',
        'text: see req',
        '}',
        'element sim {',
        'type: x',
        '}',
        'sim - satisfies -> req',
        'sim - verifies -> other',
      ],
      [0, 4, 5, 6, 7, 8, 9, 10, 12],
    ],
  ])('deletes a %s item but keeps lines that only mention it', async (_kind, id, lines, kept) => {
    const source = text(...lines);
    const model = inspect(source);
    const deleted = deleteAdapterNode(source, model, nodeNamed(model, id));
    expect(deleted.source).toBe(
      text(...kept.map((line) => (typeof line === 'number' ? lines[line] : line))),
    );
    await expect(mermaid.parse(deleted.source)).resolves.toBeTruthy();
    expect(
      inspect(deleted.source)
        .nodes.map((node) => node.id)
        .sort(),
    ).toEqual(
      model.nodes
        .map((node) => node.id)
        .filter((other) => other !== id)
        .sort(),
    );
  });

  it('refuses a removal that only Source can express', async () => {
    const pair = text('sequenceDiagram', '  A->>+B: ask', '  B-->>-A: answer');
    const composite = text(
      'stateDiagram-v2',
      '  state Outer {',
      '    a --> b',
      '  }',
      '  Outer --> c',
    );
    const grouped = text(
      'classDiagram',
      '  namespace One {',
      '    class Solo',
      '  }',
      '  class Other',
    );
    await expect(mermaid.parse(text('sequenceDiagram', '  B-->>-A: answer'))).rejects.toThrow();
    const model = inspect(pair);
    for (const [source, result] of [
      [pair, disconnectAdapterEdge(pair, model, model.edges[0])],
      [composite, deleteNamed(composite, 'Outer')],
      [grouped, deleteNamed(grouped, 'Solo')],
    ] as const) {
      await expect(mermaid.parse(source)).resolves.toBeTruthy();
      expect(result).toEqual({ ok: false, source, reason: expect.any(String) });
    }
  });

  it('keeps blank lines and line endings that an edit does not touch', () => {
    const source = 'sequenceDiagram\r\n  A->>B: one\r\n\r\n\r\n\r\n  B->>A: two';
    expect(labelFirstEdge(source, 'three').source).toBe(source.replace('one', 'three'));
  });

  it('keeps an actor an actor when it is renamed', async () => {
    const source = text(
      'sequenceDiagram',
      '  actor User',
      '  User->>API: go',
      '  create participant C',
      '  API->>C: make',
    );
    const renamed = renameNamed(source, 'User', 'Customer');
    expect(renamed.source).toBe(source.replace('actor User', 'actor User as Customer'));
    const created = renameNamed(renamed.source, 'C', 'Cache');
    expect(created.source).toBe(
      renamed.source.replace('create participant C', 'create participant C as Cache'),
    );
    const db = await mermaidDb<{
      getActors(): Map<string, { type: string; description: string }>;
    }>(created.source);
    expect(db.getActors().get('User')).toMatchObject({ type: 'actor', description: 'Customer' });
    expect(db.getActors().get('C')).toMatchObject({ description: 'Cache' });
  });

  it.each([
    ['journey', 'Pay fee', ['journey', '  section Go', '    Pay fee: 3: Me']],
    ['C4 element', 'App', ['C4Context', '  System(app, "App")']],
    ['kanban card', 'Card', ['kanban', '  todo[To do]', '    card[Card]']],
    ['service', 'API', ['architecture-beta', '  service api(server)[API]']],
    ['commit', 'one', ['gitGraph', '  commit id: "one"']],
    ['pie slice', 'Rent', ['pie', '  "Rent" : 3']],
    ['quadrant point', 'Save', ['quadrantChart', '  Save: [0.3, 0.6]']],
    ['class', 'Box', ['classDiagram', '  class Box["Box"] {', '    +open()', '  }']],
    ['state', 'Idle', ['stateDiagram-v2', '  state "Idle" as i']],
  ])('writes dollar signs in a %s label as typed', async (_kind, from, lines) => {
    const typed = 'Pay $15, $& and $$';
    const renamed = renameNamed(text(...lines), from, typed);
    expect(inspect(renamed.source).nodes.map((node) => node.label)).toEqual([typed]);
    await expect(mermaid.parse(renamed.source)).resolves.toBeTruthy();
  });

  it('writes dollar signs in connection labels and chart text as typed', async () => {
    const c4 = text('C4Context', '  System(a, "A")', '  System(b, "B")', '  Rel(a, b, "Uses")');
    const labeled = labelFirstEdge(c4, 'Costs $10, $&');
    expect(labeled.source).toBe(c4.replace('Uses', () => 'Costs $10, $&'));
    const chart = text('xychart-beta', '  x-axis "Months" [jan, feb]', '  bar [1, 2]');
    const model = inspect(chart);
    const title = mermaidEditableTexts(model).find((item) => item.label === 'Months')!;
    const category = mermaidEditableTexts(model).find((item) => item.label === 'jan')!;
    expect(renameAdapterText(chart, model, title, '$1 per $&').source).toBe(
      chart.replace('Months', () => '$1 per $&'),
    );
    const renamed = renameAdapterText(chart, model, category, 'jan, $5');
    expect(renamed.source).toBe(chart.replace('jan', () => '"jan, $5"'));
    await expect(mermaid.parse(renamed.source)).resolves.toBeTruthy();
  });

  it('renames a requirement element by its id, which is the name Mermaid shows', async () => {
    const source = text(
      'requirementDiagram',
      '  requirement r1 {',
      '    id: 1',
      '    text: "costs $5, e1"',
      '  }',
      '  element e1 {',
      '    type: simulation',
      '  }',
      '  e1 - satisfies -> r1',
    );
    expect(renameNamed(source, 'e1', 'My sim')).toEqual({
      ok: false,
      source,
      reason: expect.stringContaining('Element names'),
    });
    const renamed = renameNamed(source, 'e1', 'simulator');
    expect(renamed.source).toBe(
      source.replace('element e1', 'element simulator').replace('e1 - sat', 'simulator - sat'),
    );
    await expect(mermaid.parse(renamed.source)).resolves.toBeTruthy();

    const worded = renameNamed(source, 'costs $5, e1', 'at 10:30, <now>');
    const db = await mermaidDb<{ getRequirements(): Map<string, { text: string }> }>(worded.source);
    expect(db.getRequirements().get('r1')?.text).toBe('at 10:30, <now>');
  });

  it('shows values and edits the title of a pie whose title is on the header line', async () => {
    const source = text('pie title Pets adopted by volunteers', '  "Dogs" : 386');
    const model = inspect(source);
    expect(model.properties[0].value).toBe('Pets adopted by volunteers');
    const shown = setAdapterProperty(source, model, 'showData', true);
    expect(shown.source).toBe(
      text('pie showData title Pets adopted by volunteers', '  "Dogs" : 386'),
    );
    const titled = setAdapterProperty(shown.source, inspect(shown.source), 'title', 'Cats $1');
    const db = await mermaidDb<{ getDiagramTitle(): string; getShowData(): boolean }>(
      titled.source,
    );
    expect([db.getDiagramTitle(), db.getShowData()]).toEqual(['Cats $1', true]);
    expect(
      setAdapterProperty(titled.source, inspect(titled.source), 'showData', false).source,
    ).toBe(text('pie title Cats $1', '  "Dogs" : 386'));
  });

  it.each([
    ['classDiagram', '  class Car {', '    direction: string', '    speed: int', '  }'],
    ['stateDiagram-v2', '  state A {', '    direction TB', '    x --> y', '  }'],
  ])('sets the direction of a %s without touching a nested line', async (header, ...body) => {
    const source = text(header, ...body);
    const model = inspect(source);
    expect(model.direction).toBe('TB');
    const turned = setAdapterProperty(source, model, 'direction', 'LR');
    expect(turned.source).toBe(text(header, '  direction LR', ...body));
    const again = setAdapterProperty(turned.source, inspect(turned.source), 'direction', 'BT');
    expect(again.source).toBe(text(header, '  direction BT', ...body));
    const db = await mermaidDb<{ getDirection(): string }>(again.source);
    expect(db.getDirection()).toBe('BT');
  });

  it('renames a git branch in every command that names it', async () => {
    const source = text(
      'gitGraph',
      '  commit',
      '  branch dev order: 2',
      '  commit id: "dev"',
      '  switch main',
      '  commit',
      '  switch dev',
      '  commit',
      '  checkout main',
      '  merge "dev" tag: "dev"',
    );
    const model = inspect(source);
    const branch = mermaidEditableTexts(model).find((item) => item.target === 'source')!;
    const renamed = renameAdapterText(source, model, branch, 'release');
    expect(renamed.source).toBe(
      source
        .replace('branch dev', 'branch release')
        .replace('switch dev', 'switch release')
        .replace('merge "dev"', 'merge "release"'),
    );
    await expect(mermaid.parse(renamed.source)).resolves.toBeTruthy();
    expect(renameAdapterText(source, model, branch, 'main').ok).toBe(false);
  });

  it('reads mind-map clouds, bangs, and icon lines the way Mermaid does', async () => {
    const source = text(
      'mindmap',
      '  root((Plan))',
      '    id1)Cloud(',
      '      ::icon(fa fa-book)',
      '      leaf',
      '    id2))Bang((',
      '    id3["Note (x)"]',
    );
    const labels = (current: string) => inspect(current).nodes.map((node) => node.label);
    expect(labels(source)).toEqual(['Plan', 'Cloud', 'leaf', 'Bang', 'Note (x)']);

    let renamed = renameNamed(source, 'Cloud', 'New cloud').source;
    renamed = renameNamed(renamed, 'Bang', 'New bang').source;
    renamed = renameNamed(renamed, 'Note (x)', 'Note (y)').source;
    expect(renamed).toBe(
      source.replace('Cloud', 'New cloud').replace('Bang', 'New bang').replace('(x)', '(y)'),
    );
    const db = await mermaidDb<{ getMindmap(): { children: { descr: string; type: number }[] } }>(
      renamed,
    );
    const before = await mermaidDb<typeof db>(source);
    expect(db.getMindmap().children.map((topic) => topic.descr)).toEqual([
      'New cloud',
      'New bang',
      'Note (y)',
    ]);
    expect(before.getMindmap().children).toHaveLength(3);

    expect(deleteNamed(source, 'Cloud').source).toBe(
      text('mindmap', '  root((Plan))', '    id2))Bang((', '    id3["Note (x)"]'),
    );
    const model = inspect(source);
    const moved = connectAdapterNodes(
      source,
      model,
      nodeNamed(model, 'Bang').id,
      nodeNamed(model, 'Cloud').id,
    );
    expect(moved.source).toBe(
      text(
        'mindmap',
        '  root((Plan))',
        '    id2))Bang((',
        '      id1)Cloud(',
        '        ::icon(fa fa-book)',
        '        leaf',
        '    id3["Note (x)"]',
      ),
    );
  });

  it('renames an entity without renaming labels and attributes', async () => {
    const source = text(
      'erDiagram',
      '  name ||--o{ ORDER : name',
      '  ORDER {',
      '    string name',
      '  }',
      '  name {',
      '    int id',
      '  }',
    );
    const renamed = renameNamed(source, 'name', 'PERSON');
    expect(renamed.source).toBe(
      source.replace('  name ||', '  PERSON ||').replace('  name {', '  PERSON {'),
    );
    await expect(mermaid.parse(renamed.source)).resolves.toBeTruthy();
    expect(renameNamed(source, 'name', 'ORDER').ok).toBe(false);
  });

  it('refuses to delete the mind-map root or a commit that a merge needs', async () => {
    const mindmap = text('mindmap', '  root((Plan))', '    a', '    b');
    const git = text(
      'gitGraph',
      '  commit',
      '  branch dev',
      '  commit',
      '  checkout main',
      '  merge dev',
    );
    await expect(mermaid.parse('mindmap')).rejects.toThrow();
    await expect(mermaid.parse(git.replace('  commit\n', ''))).rejects.toThrow();
    for (const [source, name] of [
      [mindmap, 'Plan'],
      [git, 'Commit 1'],
    ]) {
      expect(deleteNamed(source, name)).toEqual({
        ok: false,
        source,
        reason: expect.any(String),
      });
    }
  });

  it.each(sourceTypes)(
    'writes any typed $label text so that it reads back, or refuses',
    async (type) => {
      const model = inspect(type.starter);
      const typed = [
        'say "hi"',
        'a; b',
        'a #1 b',
        '9:30',
        'Lunch: 12',
        'a (b) [c]',
        '{x}',
        'x --> y',
        '%% x',
        'title x',
        '#35;',
      ];
      for (const item of mermaidEditableTexts(model)) {
        for (const label of typed) {
          const result = renameAdapterText(type.starter, model, item, label);
          if (!result.ok) {
            expect(result.source).toBe(type.starter);
            expect(result.reason).toBeTruthy();
            continue;
          }
          const message = `${item.id}: ${label}\n${result.source}`;
          await expect(mermaid.parse(result.source), message).resolves.toBeTruthy();
          // Some grammars have no way to write a double quote.
          const written = [label, label.replace(/"/g, "'")];
          const labels = mermaidEditableTexts(inspect(result.source)).map((other) => other.label);
          expect(
            labels.filter((other) => written.includes(other)),
            message,
          ).not.toEqual([]);
        }
      }
    },
  );
});
