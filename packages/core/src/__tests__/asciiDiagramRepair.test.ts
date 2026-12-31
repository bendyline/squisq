import { describe, expect, it } from 'vitest';
import {
  repairAsciiDiagram,
  isRepairableDiagram,
  detectAsciiDiagram,
  parseAsciiDiagram,
} from '../doc/asciiDiagram/index.js';
import { NEGATIVE_FIXTURES, POSITIVE_FIXTURES } from './fixtures/asciiDiagrams.js';

/**
 * Broken box art: package-name labels overflow their boxes and collide with
 * neighbours, so the columns desync row-to-row. Conservative detection
 * declines it (`garbled-labels`) — the opt-in repair pass reconstructs it.
 * (A shorter second label line keeps a real `│` on one interior row, which is
 * how real "half-broken" art still gives the tracer border evidence.)
 */
const BROKEN = [
  '┌──────────┐   ┌──────────┐',
  '│ @scope/alpha-svc  │   │ @scope/beta-svc   │',
  '│ one      │   │ two      │',
  '└────┬─────┘   └────┬─────┘',
  '     │              │',
  '     ▼              ▼',
  '┌────────────────────────────┐',
  '│ @scope/gamma-store         │',
  '│ persists                   │',
  '└────────────────────────────┘',
].join('\n');

describe('isRepairableDiagram', () => {
  it('gives up on a fence with very many broken boxes instead of redrawing it', () => {
    // Each box's right wall is one column short on its middle row.
    const brokenBoxes = (rows: number, columns: number) => {
      const row = ['+-----+  ', '| abc|   ', '+-----+  ', '         ', '         ']
        .map((line) => line.repeat(columns))
        .join('\n');
      return Array.from({ length: rows }, () => row).join('\n');
    };
    expect(isRepairableDiagram(brokenBoxes(5, 5))).toBe(true);

    const many = brokenBoxes(40, 44); // 1,760 boxes, inside detection's 400 × 400
    const started = performance.now();
    expect(isRepairableDiagram(many)).toBe(false);
    expect(repairAsciiDiagram(many)).toBeNull();
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('is true for broken box art that conservative detection declines', () => {
    expect(detectAsciiDiagram(BROKEN).isDiagram).toBe(false);
    expect(isRepairableDiagram(BROKEN)).toBe(true);
  });

  it('is false for a clean diagram (the canvas already handles it)', () => {
    expect(detectAsciiDiagram(POSITIVE_FIXTURES.TWO_BOX_VERTICAL).isDiagram).toBe(true);
    expect(isRepairableDiagram(POSITIVE_FIXTURES.TWO_BOX_VERTICAL)).toBe(false);
  });

  it('is false for non-box art (prose, file trees)', () => {
    expect(isRepairableDiagram('just some\nplain prose\nwith no boxes')).toBe(false);
    expect(isRepairableDiagram('src/\n├── index.ts\n└── utils/')).toBe(false);
  });

  it.each([
    ['a MySQL result', NEGATIVE_FIXTURES.NEG_MYSQL_TABLE],
    ['a psql result', NEGATIVE_FIXTURES.NEG_PSQL_TABLE],
    [
      'a result with its row count',
      [
        '+----+-------+------+',
        '| id | name  | age  |',
        '+----+-------+------+',
        '|  1 | alice | 30   |',
        '|  2 | bob   | NULL |',
        '+----+-------+------+',
        '2 rows in set (0.00 sec)',
      ].join('\n'),
    ],
    [
      'a Unicode table',
      [
        '┌────┬───────┐',
        '│ id │ name  │',
        '├────┼───────┤',
        '│  1 │ alice │',
        '│  2 │ bob   │',
        '└────┴───────┘',
      ].join('\n'),
    ],
  ])('is false for %s', (_what, table) => {
    expect(isRepairableDiagram(table)).toBe(false);
    expect(repairAsciiDiagram(table)).toBeNull();
  });

  it('is false when a row cannot be told apart, so no word is lost', () => {
    // Three pieces of text for two boxes, and no wall where a box has its own.
    const art = BROKEN.replace('│ one      │   │ two      │', '│ one │ or │ two │');
    expect(isRepairableDiagram(art)).toBe(false);
    expect(repairAsciiDiagram(art)).toBeNull();
  });
});

describe('repairAsciiDiagram', () => {
  it('recovers clean labels from overflowing/colliding boxes (band-segment matching)', () => {
    const r = repairAsciiDiagram(BROKEN);
    expect(r).not.toBeNull();
    const firstLines = r!.diagram.nodes.map((n) => n.label.split('\n')[0]);
    expect(firstLines).toEqual(['@scope/alpha-svc', '@scope/beta-svc', '@scope/gamma-store']);
  });

  it('recovers the fan-in edges', () => {
    const r = repairAsciiDiagram(BROKEN)!;
    const edgeSet = new Set(r.diagram.edges.map((e) => `${e.source}->${e.target}`));
    expect(edgeSet.has('scope-alpha-svc->scope-gamma-store')).toBe(true);
    expect(edgeSet.has('scope-beta-svc->scope-gamma-store')).toBe(true);
    // No phantom edge between the two horizontally-adjacent source boxes.
    expect(edgeSet.has('scope-alpha-svc->scope-beta-svc')).toBe(false);
  });

  it('produces art that re-parses cleanly as a diagram (repair is a real fixpoint entry)', () => {
    const r = repairAsciiDiagram(BROKEN)!;
    const redetect = detectAsciiDiagram(r.art);
    expect(redetect.isDiagram).toBe(true);
    // Same box count, and labels are no longer garbled.
    const reparsed = parseAsciiDiagram(r.art);
    expect(reparsed.nodes.length).toBe(r.diagram.nodes.length);
    expect(redetect.reasons.join(' ')).not.toMatch(/garbled/);
  });

  it('keeps ASCII walls and the notes beside a box out of its label', () => {
    const art = [
      '+--------+',
      '| Client |   sends commands to the kernel over a message port',
      '+--------+',
      '    |',
      '    v',
      '+--------+',
      '| Server |   validates each command before it runs, and logs it',
      '+--------+',
    ].join('\n');
    expect(isRepairableDiagram(art)).toBe(true);
    const r = repairAsciiDiagram(art)!;
    expect(r.diagram.nodes.map((n) => n.label)).toEqual(['Client', 'Server']);
    expect(r.diagram.edges).toEqual([{ source: 'client', target: 'server', directed: true }]);
    const notes = [
      'sends commands to the kernel over a message port',
      'validates each command before it runs, and logs it',
    ];
    expect(r.art.split('\n').slice(-2)).toEqual(notes);
    expect(parseAsciiDiagram(r.art).nodes.map((n) => n.label)).toEqual(['Client', 'Server']);
  });

  it('keeps every box when a repeated label and a numbered one meet', () => {
    const art = [
      '┌──────────┐',
      '│ @scope/worker    │',
      '│ one      │',
      '└────┬─────┘',
      '     ▼',
      '┌──────────┐',
      '│ @scope/worker    │',
      '│ two      │',
      '└────┬─────┘',
      '     ▼',
      '┌──────────┐',
      '│ @scope/worker 2  │',
      '│ three    │',
      '└──────────┘',
    ].join('\n');
    const r = repairAsciiDiagram(art)!;
    const labels = ['@scope/worker\none', '@scope/worker\ntwo', '@scope/worker 2\nthree'];
    expect(r.diagram.nodes.map((n) => n.label)).toEqual(labels);
    expect(new Set(r.diagram.nodes.map((n) => n.id)).size).toBe(3);
    expect(parseAsciiDiagram(r.art).nodes.map((n) => n.label)).toEqual(labels);
  });

  it('keeps the direction of arrows that point up', () => {
    const art = BROKEN.replace(
      ['└────┬─────┘   └────┬─────┘', '     │              │', '     ▼              ▼'].join('\n'),
      ['└──────────┘   └──────────┘', '     ▲              ▲', '     │              │'].join('\n'),
    );
    expect(repairAsciiDiagram(art)!.diagram.edges).toEqual([
      { source: 'scope-gamma-store', target: 'scope-alpha-svc', directed: true },
      { source: 'scope-gamma-store', target: 'scope-beta-svc', directed: true },
    ]);
  });

  it.each([
    [
      'down',
      ['+---+', '| A |', '+---+', '  |', '  v', '+---+', '| B |', '+---+'],
      [{ source: 'a', target: 'b', directed: true }],
    ],
    [
      'up',
      ['+---+', '| A |', '+---+', '  ^', '  |', '+---+', '| B |', '+---+'],
      [{ source: 'b', target: 'a', directed: true }],
    ],
    [
      'across',
      ['+---+      +---+', '| A |----->| B |', '+---+      +---+'],
      [{ source: 'a', target: 'b', directed: true }],
    ],
    [
      'back',
      ['+---+      +---+', '| A |<-----| B |', '+---+      +---+'],
      [{ source: 'b', target: 'a', directed: true }],
    ],
  ])('reads ASCII arrowheads that point %s', (_way, art, edges) => {
    expect(repairAsciiDiagram(art.join('\n'))!.diagram.edges).toEqual(edges);
  });

  it('returns null when fewer than two boxes can be recovered', () => {
    expect(repairAsciiDiagram('just prose\nno boxes here')).toBeNull();
    expect(repairAsciiDiagram('┌───┐\n│ A │\n└───┘')).toBeNull();
  });

  it('marks the diagram as repaired', () => {
    expect(repairAsciiDiagram(BROKEN)!.diagram.warnings).toContain('repaired');
  });
});
