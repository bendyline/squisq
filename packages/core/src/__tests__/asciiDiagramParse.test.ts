import { describe, expect, it } from 'vitest';
import {
  detectAsciiDiagram,
  parseAsciiDiagram,
  renderAsciiDiagram,
} from '../doc/asciiDiagram/index.js';
import {
  BIDIRECTIONAL,
  CONTAINER_EMBEDDED_TITLE,
  DUPLICATE_LABELS,
  EDGE_LABEL,
  EDGE_LABEL_SPACED,
  FAN_OUT_BUS,
  FAN_OUT_COLUMNS,
  MULTILINE_LABELS,
  NESTED_CONTAINER,
  PARALLEL_DUPES,
  RAIL_BUS_LABEL,
  RAIL_FAN_OUT,
  RAIL_LINEAR,
  RAIL_MIXED_WITH_BOX,
  RAIL_MULTILINE_LABEL,
  ROUNDED_AND_DOUBLE,
  SECTIONED_CARD,
  SINGLE_BOX,
  STACKED_SHARED_BORDER_ASCII,
  TWO_BOX_HORIZONTAL_ASCII,
  TWO_BOX_HORIZONTAL_UNICODE,
  TWO_BOX_VERTICAL,
  TWO_BOX_VERTICAL_ASCII,
  UNDIRECTED,
} from './fixtures/asciiDiagrams.js';

describe('parseAsciiDiagram — boxes and labels', () => {
  it('parses two unicode boxes with a vertical arrow', () => {
    const d = parseAsciiDiagram(TWO_BOX_VERTICAL);
    expect(d.nodes.map((n) => n.id)).toEqual(['alpha', 'beta']);
    expect(d.nodes[0].label).toBe('Alpha');
    expect(d.style).toBe('unicode');
    expect(d.edges).toEqual([{ source: 'alpha', target: 'beta', directed: true }]);
  });

  it('parses the identical ASCII art with the same semantics', () => {
    const d = parseAsciiDiagram(TWO_BOX_VERTICAL_ASCII);
    expect(d.nodes.map((n) => n.id)).toEqual(['alpha', 'beta']);
    expect(d.style).toBe('ascii');
    expect(d.edges).toEqual([{ source: 'alpha', target: 'beta', directed: true }]);
  });

  it('records grid geometry (col/row/wCols/hRows)', () => {
    const d = parseAsciiDiagram(TWO_BOX_VERTICAL);
    expect(d.nodes[0]).toMatchObject({ col: 0, row: 0, wCols: 10, hRows: 3 });
    expect(d.nodes[1]).toMatchObject({ col: 0, row: 5, wCols: 10, hRows: 3 });
  });

  it('keeps multi-line labels verbatim (trimmed, newline-joined)', () => {
    const d = parseAsciiDiagram(MULTILINE_LABELS);
    const kernel = d.nodes.find((n) => n.id === 'molen-kernel');
    expect(kernel?.label).toBe('molen-kernel\nheadless sim\nno DOM');
  });

  it('splits ├──┤ sectioned cards into stacked sibling nodes', () => {
    const d = parseAsciiDiagram(SECTIONED_CARD);
    expect(d.nodes.map((n) => n.id)).toEqual(['header', 'body']);
    expect(d.edges).toHaveLength(0);
  });

  it('parses ASCII stacked shared-border boxes as siblings, without overlap warnings', () => {
    const d = parseAsciiDiagram(STACKED_SHARED_BORDER_ASCII);
    expect(d.nodes.map((n) => n.id)).toEqual(['upper', 'lower']);
    expect(d.nodes.every((n) => n.containerId === undefined)).toBe(true);
    expect(d.warnings).not.toContain('overlapping-boxes');
  });

  it('deduplicates ids for repeated labels in reading order', () => {
    const d = parseAsciiDiagram(DUPLICATE_LABELS);
    expect(d.nodes.map((n) => n.id)).toEqual(['cache', 'cache-2']);
    // Stable across re-parses of identical text.
    expect(parseAsciiDiagram(DUPLICATE_LABELS).nodes.map((n) => n.id)).toEqual([
      'cache',
      'cache-2',
    ]);
  });

  it.each([
    [
      'boxes',
      [
        '┌────────┐    ┌────────┐    ┌──────────┐',
        '│ Worker ├───►│ Worker ├───►│ Worker 2 │',
        '└────────┘    └────────┘    └──────────┘',
      ],
    ],
    ['rail labels', ['Worker', '  │', '  ▼', 'Worker', '  │', '  ▼', 'Worker 2']],
    [
      'boxes and a rail label',
      [
        '┌────────┐    ┌────────┐',
        '│ Worker ├───►│ Worker │',
        '└────────┘    └───┬────┘',
        '                  │',
        '                  ▼',
        '              Worker 2',
      ],
    ],
  ])('gives %s different ids when a label looks like a numbered id', (_what, art) => {
    const d = parseAsciiDiagram(art.join('\n'));
    const [first, second, third] = d.nodes.map((n) => n.id);
    expect(new Set([first, second, third]).size).toBe(3);
    expect(d.edges.map((e) => [e.source, e.target])).toEqual([
      [first, second],
      [second, third],
    ]);
    const redrawn = parseAsciiDiagram(renderAsciiDiagram(d));
    expect(redrawn.nodes.map((n) => n.label)).toEqual(['Worker', 'Worker', 'Worker 2']);
  });

  it('keeps the words no box or edge uses, below the drawing', () => {
    const art = [
      'Checkout, as of May',
      '┌──────┐',
      '│ Cart │   one per customer',
      '└──┬───┘',
      '   ▼',
      '┌──────┐',
      '│ Till │',
      '└──────┘',
    ].join('\n');
    const d = parseAsciiDiagram(art);
    expect(d.notes).toEqual(['Checkout, as of May', 'one per customer']);
    const redrawn = renderAsciiDiagram(d);
    expect(redrawn.split('\n').slice(-2)).toEqual(d.notes);
    expect(parseAsciiDiagram(redrawn).notes).toEqual(d.notes);
    expect(renderAsciiDiagram(parseAsciiDiagram(redrawn))).toBe(redrawn);
  });

  it('parses rounded and double-line corners', () => {
    const d = parseAsciiDiagram(ROUNDED_AND_DOUBLE);
    expect(d.nodes.map((n) => n.id)).toEqual(['round', 'double']);
  });

  it('parses a single box with no edges', () => {
    const d = parseAsciiDiagram(SINGLE_BOX);
    expect(d.nodes).toHaveLength(1);
    expect(d.edges).toHaveLength(0);
  });

  it('never throws on garbage / empty input', () => {
    expect(parseAsciiDiagram('').nodes).toHaveLength(0);
    expect(parseAsciiDiagram('hello world').nodes).toHaveLength(0);
    expect(parseAsciiDiagram('┌──\n│').nodes).toHaveLength(0);
  });

  it('handles CRLF and tab input', () => {
    const crlf = TWO_BOX_VERTICAL.replace(/\n/g, '\r\n');
    expect(parseAsciiDiagram(crlf).nodes.map((n) => n.id)).toEqual(['alpha', 'beta']);
    const tabbed = `\t${SINGLE_BOX.split('\n').join('\n\t')}`;
    const d = parseAsciiDiagram(tabbed);
    expect(d.nodes).toHaveLength(1);
    expect(d.warnings).toContain('tabs-expanded');
  });

  it('does not spawn phantom edges from label text containing | and -', () => {
    const art = [
      '┌─────────────┐     ┌─────────────┐',
      '│ a | b - c   │     │ other box   │',
      '└─────────────┘     └─────────────┘',
    ].join('\n');
    const d = parseAsciiDiagram(art);
    expect(d.nodes).toHaveLength(2);
    expect(d.edges).toHaveLength(0);
  });
});

describe('parseAsciiDiagram — edges', () => {
  it('parses --> as a directed horizontal edge', () => {
    const d = parseAsciiDiagram(TWO_BOX_HORIZONTAL_ASCII);
    expect(d.edges).toEqual([{ source: 'input', target: 'output', directed: true }]);
  });

  it('parses ────► as a directed horizontal edge', () => {
    const d = parseAsciiDiagram(TWO_BOX_HORIZONTAL_UNICODE);
    expect(d.edges).toEqual([{ source: 'input', target: 'output', directed: true }]);
  });

  it('parses a plain line as undirected with topmost-leftmost source', () => {
    const d = parseAsciiDiagram(UNDIRECTED);
    expect(d.edges).toEqual([{ source: 'left', target: 'right', directed: false }]);
  });

  it('parses ◄──► as two directed edges', () => {
    const d = parseAsciiDiagram(BIDIRECTIONAL);
    expect(d.edges).toEqual([
      { source: 'peer', target: 'peer-2', directed: true },
      { source: 'peer-2', target: 'peer', directed: true },
    ]);
  });

  it('parses separate arrow columns from one wide box as distinct edges', () => {
    const d = parseAsciiDiagram(FAN_OUT_COLUMNS);
    expect(d.edges).toEqual([
      { source: 'source', target: 'one', directed: true },
      { source: 'source', target: 'two', directed: true },
    ]);
  });

  it('parses a ┌──┴──┐ bus split as a fan-out from the junction-attached box', () => {
    const d = parseAsciiDiagram(FAN_OUT_BUS);
    expect(d.edges).toEqual([
      { source: 'source', target: 'one', directed: true },
      { source: 'source', target: 'two', directed: true },
    ]);
  });

  it('reads a ┼ where a trunk drops through its fan-out bar as a bus junction', () => {
    const d = parseAsciiDiagram(
      [
        '        ┌──────┐',
        '        │ Root │',
        '        └──┬───┘',
        '           │',
        '    ┌──────┼──────┬──────┐',
        '    ▼      ▼      ▼      ▼',
        '┌──────┐┌─────┐┌─────┐┌──────┐',
        '│ Ant  ││ Bee ││ Cat ││ Dog  │',
        '└──────┘└─────┘└─────┘└──────┘',
      ].join('\n'),
    );
    expect(d.edges.map((e) => `${e.source}>${e.target}`)).toEqual([
      'root>ant',
      'root>bee',
      'root>cat',
      'root>dog',
    ]);
    expect(d.warnings).not.toContain('ambiguous-bus');
  });

  it('reads a ┼ where a fan-in bar crosses the middle source as a bus junction', () => {
    const d = parseAsciiDiagram(
      [
        '┌────┐  ┌────┐  ┌────┐',
        '│ S1 │  │ S2 │  │ S3 │',
        '└─┬──┘  └─┬──┘  └─┬──┘',
        '  └───────┼───────┘',
        '          ▼',
        '   ┌─────────────┐',
        '   │  Collector  │',
        '   └─────────────┘',
      ].join('\n'),
    );
    expect(d.edges).toEqual([
      { source: 's1', target: 'collector', directed: true },
      { source: 's2', target: 'collector', directed: true },
      { source: 's3', target: 'collector', directed: true },
    ]);
  });

  it('keeps a ┼ between two complete edges, or a line through the bar row, a crossing', () => {
    const crossing = (rail: string) =>
      parseAsciiDiagram(
        [
          '          ┌───┐',
          '          │ A │',
          '          └─┬─┘',
          '┌───┐       │       ┌───┐',
          `│ C ├${rail}┤ D │`,
          '└───┘       │       └───┘',
          '            ▼',
          '          ┌───┐',
          '          │ B │',
          '          └───┘',
        ].join('\n'),
      ).edges.map((e) => `${e.source}${e.directed ? '>' : '-'}${e.target}`);
    expect(crossing('───────┼──────►')).toEqual(['a>b', 'c>d']);
    // An undirected C–D line has no arrowhead, but its boxes straddle the
    // cross's row, so it is not a fan-in bar for A→B.
    expect(crossing('───────┼───────')).toEqual(['a>b', 'c-d']);
  });

  it('reads an ASCII arrowhead right under a + turn, as the renderer draws a tight lane', () => {
    const edgesOf = (lines: string[]) =>
      parseAsciiDiagram(lines.join('\n')).edges.map(
        (e) => `${e.source}${e.directed ? '>' : '-'}${e.target}`,
      );
    expect(
      edgesOf([
        '+---+',
        '| A |',
        '+-+-+',
        '  |',
        '  +----+',
        '       v',
        '    +-----+',
        '    |  B  |',
        '    +-----+',
      ]),
    ).toEqual(['a>b']);
    expect(
      edgesOf([
        '     +---+',
        '     | A |',
        '     +-+-+',
        '       |',
        '  +----+',
        '  v',
        '+---+',
        '| B |',
        '+---+',
      ]),
    ).toEqual(['a>b']);
  });

  it('keeps a caption starting with v under a box corner as text, not an arrowhead', () => {
    const d = parseAsciiDiagram(['+-------+', '|  App  |', '+-------+', 'version 2'].join('\n'));
    expect(d.nodes.map((n) => n.label)).toEqual(['App']);
    expect(d.edges).toEqual([]);
  });

  it('dedupes parallel identical lines to one edge with a warning', () => {
    const d = parseAsciiDiagram(PARALLEL_DUPES);
    expect(d.edges).toEqual([{ source: 'wide-a', target: 'wide-b', directed: true }]);
    expect(d.warnings).toContain('parallel-edges-merged');
  });

  it('captures an embedded horizontal edge label', () => {
    const d = parseAsciiDiagram(EDGE_LABEL);
    expect(d.edges).toEqual([
      { source: 'client', target: 'server', label: 'auth', directed: true },
    ]);
  });

  it('captures an embedded label with internal spaces', () => {
    const d = parseAsciiDiagram(EDGE_LABEL_SPACED);
    expect(d.edges).toEqual([
      { source: 'client', target: 'server', label: 'auth flow', directed: true },
    ]);
  });
});

describe('parseAsciiDiagram — ASCII turns and corner arrowheads', () => {
  it('does not hook a route into a box its turn rests on', () => {
    // The `+` where the route turns right sits on B's top border. It is a
    // turn (one vertical, one horizontal neighbor), not a bus junction.
    const art = [
      '+-------+',
      '|   A   |',
      '+---+---+',
      '    |',
      '    +--------+',
      '+-------+    |',
      '|   B   |    v',
      '+-------+ +--+----+',
      '          |   C   |',
      '          +-------+',
    ].join('\n');
    expect(parseAsciiDiagram(art).edges).toEqual([{ source: 'a', target: 'c', directed: true }]);
  });

  it('still joins a bus split drawn right under its box', () => {
    const art = [
      '+---------+',
      '| Source  |',
      '+---------+',
      '  +--+--+',
      '  v     v',
      '+---+ +---+',
      '| L | | R |',
      '+---+ +---+',
    ].join('\n');
    expect(parseAsciiDiagram(art).edges).toEqual([
      { source: 'source', target: 'l', directed: true },
      { source: 'source', target: 'r', directed: true },
    ]);
  });

  it('reads a `v` that ends a horizontal run over a box as an arrowhead', () => {
    const art = [
      '+-------+',
      '|   A   |',
      '+---+---+',
      '    |',
      '    +---------v',
      '          +---+---+',
      '          |   C   |',
      '          +-------+',
    ].join('\n');
    expect(parseAsciiDiagram(art).edges).toEqual([{ source: 'a', target: 'c', directed: true }]);
  });

  it('reads the redrawn welcome fan-out as the four connections it draws', () => {
    // What the renderer draws for a four-way fan: the jog to Video turns on
    // Slides' top border and ends in a corner arrowhead.
    const art = [
      '              +-----------------+',
      '              |  Your document  |',
      '              +-----+-+-+-+-----+',
      '                    | | | |',
      '    +---------------+ | | |',
      '    |          +------+ | |',
      '    v          v        v +---------------v',
      '+---+---+  +---+----+  ++---------+  +----+----+',
      '|  PDF  |  |  Word  |  |  Slides  |  |  Video  |',
      '+-------+  +--------+  +----------+  +---------+',
    ].join('\n');
    expect(parseAsciiDiagram(art).edges).toEqual([
      { source: 'your-document', target: 'pdf', directed: true },
      { source: 'your-document', target: 'slides', directed: true },
      { source: 'your-document', target: 'video', directed: true },
      { source: 'your-document', target: 'word', directed: true },
    ]);
  });
});

describe('parseAsciiDiagram — containers', () => {
  it('parses the nested AI-style container fixture', () => {
    const d = parseAsciiDiagram(NESTED_CONTAINER);
    const container = d.nodes.find((n) => n.id === 'data-pipeline');
    expect(container).toBeDefined();
    expect(container?.containerId).toBeUndefined();
    const children = d.nodes.filter((n) => n.containerId === 'data-pipeline');
    expect(children.map((n) => n.id).sort()).toEqual([
      'enrich',
      'export',
      'gold',
      'ingest',
      'raw',
      'silver',
    ]);
    expect(d.edges).toEqual([
      { source: 'enrich', target: 'silver', directed: true },
      { source: 'export', target: 'gold', directed: true },
      { source: 'ingest', target: 'raw', directed: true },
    ]);
  });

  it('reads a title embedded in the container top border', () => {
    const d = parseAsciiDiagram(CONTAINER_EMBEDDED_TITLE);
    const container = d.nodes.find((n) => n.id === 'cluster');
    expect(container?.label).toBe('Cluster');
    const worker = d.nodes.find((n) => n.id === 'worker');
    expect(worker?.containerId).toBe('cluster');
  });
});

describe('parseAsciiDiagram — hand-drawn robustness', () => {
  it('treats an arrowhead embedded in the top border as a stem, not a title', () => {
    // An incoming edge often lands in the border (`┌───▼───┐`). The arrowhead
    // must not be captured as the box label, and the box must still close.
    const art = ['┌───▼───┐', '│ Alpha │', '└───────┘', '┌───────┐', '│ Beta  │', '└───────┘'].join(
      '\n',
    );
    const d = parseAsciiDiagram(art);
    expect(d.nodes.map((n) => n.label.split('\n')[0])).toEqual(['Alpha', 'Beta']);
  });

  it('traces a box whose side border overflowed on one interior row', () => {
    // A label wider than its box leaves a gap where the `│` should be. The
    // four corners + solid top/bottom borders still anchor the box.
    const art = [
      '┌──────────┐',
      '│ Alpha    │',
      '│ a wide overflowing note',
      '│ tail     │',
      '└──────────┘',
      '┌──────────┐',
      '│ Beta     │',
      '└──────────┘',
    ].join('\n');
    const d = parseAsciiDiagram(art);
    expect(d.nodes.map((n) => n.label.split('\n')[0])).toEqual(['Alpha', 'Beta']);
  });
});

/**
 * Rail diagrams: nodes are bare text, wired by `|` rails and `+---+` buses.
 * These cases are the boundary the promotion rule walks — everything here
 * either IS a node or is one of the three things that look like one (an edge
 * label on a bus, a side label on a rail, a box's overflowing text).
 */
describe('parseAsciiDiagram — rail labels', () => {
  const labels = (art: string): string[] => parseAsciiDiagram(art).nodes.map((n) => n.label);
  const edgeKeys = (art: string): string[] =>
    parseAsciiDiagram(art)
      .edges.map((e) => `${e.source}->${e.target}${e.label ? `[${e.label}]` : ''}`)
      .sort();

  it('promotes bare rail-connected text to nodes', () => {
    expect(labels(RAIL_LINEAR)).toEqual(['client request', 'api gateway', 'database']);
    expect(edgeKeys(RAIL_LINEAR)).toEqual(['api-gateway->database', 'client-request->api-gateway']);
  });

  it('promotes names in any script', () => {
    const art = ['Клиент', '  │', '  ▼', '网关', '  │', '  ▼', 'Βάση'].join('\n');
    const d = parseAsciiDiagram(art);
    expect(d.nodes.map((n) => n.label)).toEqual(['Клиент', '网关', 'Βάση']);
    expect(d.edges).toHaveLength(2);
  });

  it('reads a `+---+` fan-out bus as edges from the label above it', () => {
    expect(labels(RAIL_FAN_OUT)).toEqual(['ingest', 'parse', 'verify', 'store']);
    expect(edgeKeys(RAIL_FAN_OUT)).toEqual(['ingest->parse', 'ingest->store', 'ingest->verify']);
  });

  it('keeps a bus label as the EDGE label, never a fourth node', () => {
    expect(labels(RAIL_BUS_LABEL)).toEqual(['source a', 'source b', 'sink node']);
    expect(edgeKeys(RAIL_BUS_LABEL).join(' ')).toContain('[merge]');
  });

  it('does not promote a side label sitting against a vertical rail', () => {
    const art = ['start node', '   |', '   | retry budget', '   |', ' end node'].join('\n');
    expect(labels(art)).toEqual(['start node', 'end node']);
  });

  it('keeps an isolated `+` inside a label as text and stacks rows into one node', () => {
    expect(labels(RAIL_MULTILINE_LABEL)).toEqual([
      'terrain package' + '\n' + 'manifest + independently tiled',
      'terrain mesh + layer objects',
    ]);
  });

  it('leaves an overflowing label with the box it spilled out of', () => {
    const art = [
      '┌──────────┐',
      '│ Alpha    │',
      '│ a wide overflowing note',
      '└────┬─────┘',
      '     │',
      '  Beta',
    ].join('\n');
    // The tail past the wall stays with the box, rather than standing up
    // as a node of its own.
    expect(labels(art)).toEqual(['Alpha\na wide ov', 'Beta']);
  });

  it('does not promote prose that merely sits against a box border', () => {
    const art = [
      'The pipeline below omits every error path for readability.',
      '+-------+',
      '| lexer |',
      '+---+---+',
      '    |',
      ' parser',
    ].join('\n');
    expect(labels(art)).toEqual(['lexer', 'parser']);
  });

  it('declines rail labels that nothing connects', () => {
    const art = ['alpha', '  |', '', '', '  |', 'beta'].join('\n');
    const detection = detectAsciiDiagram(art);
    expect(detection.isDiagram).toBe(false);
    expect(detection.reasons).toEqual(['rail-labels-unconnected(2)']);
  });

  it('lets a drawn box keep the coordinate space in mixed art', () => {
    const d = parseAsciiDiagram(RAIL_MIXED_WITH_BOX);
    expect(d.nodes.map((n) => n.label)).toEqual(['gateway', 'worker pool', 'datastore']);
    // Unscaled: the rail labels stay on the rows the author drew them on.
    expect(d.nodes.map((n) => n.row)).toEqual([0, 3, 5]);
  });
});
