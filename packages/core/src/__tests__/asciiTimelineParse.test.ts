import { describe, expect, it } from 'vitest';
import { asciiTimelineToTemplateData, parseAsciiTimeline } from '../doc/asciiTimeline/index.js';
import {
  MULTI_TRACK_BRANCH_TIMELINE,
  TICK_INTERPOLATION_TIMELINE,
  WRAPPED_CLIENT_KERNEL_TIMELINE,
} from './fixtures/asciiTimelines.js';

describe('parseAsciiTimeline', () => {
  it('extracts tick labels, delta callouts, and fractional pointer events from the exact sample', () => {
    const timeline = parseAsciiTimeline(TICK_INTERPOLATION_TIMELINE);
    expect(timeline.tracks).toHaveLength(2);

    const [kernel, client] = timeline.tracks;
    expect(kernel.label).toBe('kernel ticks (30 Hz)');
    expect(kernel.endLabel).toBe('sim time');
    expect(client.label).toBe('client frames (e.g. 120 Hz)');

    const events = kernel.events;
    const milestones = events.filter((event) => event.marker === 'filled');
    expect(milestones.map((event) => event.label)).toEqual(['T28', 'T29', 'T30', 'T31']);
    expect(milestones.map((event) => event.description)).toEqual([
      'deltas sent: Δ28',
      'Δ29',
      'Δ30',
      'Δ31',
    ]);
    expect(milestones.map((event) => event.side)).toEqual(['above', 'above', 'above', 'above']);
    expect(milestones.map((event) => event.descriptionSide)).toEqual([
      'below',
      'below',
      'below',
      'below',
    ]);

    const cadence = client.events.filter((event) => event.callout === false);
    expect(cadence).toHaveLength(16);
    expect(cadence.every((event) => event.marker === 'hollow')).toBe(true);
    expect(client.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'estimated kernel clock',
          description: 'estTick ≈ 30.4',
          marker: 'hollow',
        }),
        expect.objectContaining({
          label: 'render position',
          description: expect.stringContaining('interpolate between snapshot T28 and T29'),
          marker: 'hollow',
        }),
      ]),
    );
  });

  it('parses multiple tracks and resolves explicit branch declarations by stable event id', () => {
    const timeline = parseAsciiTimeline(MULTI_TRACK_BRANCH_TIMELINE);
    expect(timeline.tracks.map((track) => track.label)).toEqual(['Kernel', 'Client']);
    expect(timeline.tracks.map((track) => track.events.map((event) => event.id))).toEqual([
      ['t28', 't29'],
      ['f28', 'f29'],
    ]);
    expect(timeline.links).toEqual([{ source: 't29', target: 'f29', label: 'interpolation path' }]);
    expect(timeline.warnings).toEqual([]);
  });

  it('maps a wrapped client/kernel flow into tracks, events, and a return branch', () => {
    const timeline = parseAsciiTimeline(WRAPPED_CLIENT_KERNEL_TIMELINE);
    expect(timeline.warnings).toEqual([]);
    expect(timeline.tracks.map((track) => track.label)).toEqual([
      'CLIENT (main thread)',
      'KERNEL (Web Worker / Node)',
    ]);

    const events = timeline.tracks.flatMap((track) => track.events);
    expect(events.map((event) => event.label)).toEqual(
      expect.arrayContaining([
        'input events',
        'InputMap',
        'command',
        'validate (schema)',
        'command-rejected event',
        'queue at tick T',
        'dirty-tracked per-tick delta',
        'delta {tick T}',
        'interpolation buffer',
        'keyframe',
        'error surfaced to user/agent',
      ]),
    );
    expect(events.find((event) => event.id === 'interpolation-buffer')?.description).toBe(
      '(render ~1.5 ticks behind, lerp/slerp)',
    );
    expect(timeline.tracks[0].events.map((event) => event.id)).toEqual(
      expect.arrayContaining(['input-events', 'inputmap', 'command', 'delta-tick-t', 'keyframe']),
    );
    expect(timeline.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'command', target: 'validate-schema' }),
        expect.objectContaining({ source: 'dirty-tracked-per-tick-delta', target: 'delta-tick-t' }),
        expect.objectContaining({
          source: 'command-rejected-event',
          target: 'error-surfaced-to-user-agent',
        }),
      ]),
    );
  });

  it('normalizes every track against one shared horizontal scale', () => {
    const timeline = parseAsciiTimeline(MULTI_TRACK_BRANCH_TIMELINE);
    const { tracks, links } = asciiTimelineToTemplateData(timeline);
    expect(tracks).toHaveLength(2);
    expect(tracks[0].events.map((event) => event.position)).toEqual(
      tracks[1].events.map((event) => event.position),
    );
    for (const event of tracks.flatMap((track) => track.events)) {
      expect(event.position).toBeGreaterThanOrEqual(0);
      expect(event.position).toBeLessThanOrEqual(1);
    }
    expect(links).toEqual(timeline.links);
  });

  it('is deterministic and never throws on empty or malformed input', () => {
    expect(parseAsciiTimeline('')).toMatchObject({ tracks: [], links: [], warnings: [] });
    expect(() => parseAsciiTimeline('not a timeline\nfunction x() {}')).not.toThrow();
    expect(parseAsciiTimeline(MULTI_TRACK_BRANCH_TIMELINE)).toEqual(
      parseAsciiTimeline(MULTI_TRACK_BRANCH_TIMELINE.replace(/\n/g, '\r\n')),
    );
  });

  it('keeps prose arrows and double hyphens inside inline event descriptions', () => {
    const timeline = parseAsciiTimeline(
      'Flow: ● Compare :: A > B; release--candidate {#compare side=above} ───►',
    );

    expect(timeline.tracks[0].events[0]).toMatchObject({
      id: 'compare',
      label: 'Compare',
      description: 'A > B; release--candidate',
    });
  });

  it('keeps leading CLI flags, negative values, and rail-like prose in authored labels', () => {
    const timeline = parseAsciiTimeline('Flags: ● --watch ─────● -1.5 ─────● ─phase ─────►');

    expect(timeline.tracks[0].events.map((event) => event.label)).toEqual([
      '--watch',
      '-1.5',
      '─phase',
    ]);
  });

  it('keeps direct-source arrow prose, pointer offsets, and end-label punctuation', () => {
    const arrow = parseAsciiTimeline('Flow: ●────● Result :: A -> B');
    expect(arrow.tracks[0].events[1].description).toBe('A -> B');

    const pointer = parseAsciiTimeline(['●────────●────────►', '     ▲ -1.5'].join('\n'));
    expect(pointer.tracks[0].events.map((event) => event.label)).toContain('-1.5');

    const endLabel = parseAsciiTimeline('Track: ● A ─────● B ───► --phase');
    expect(endLabel.tracks[0].endLabel).toBe('--phase');
  });

  it('does not duplicate a suffix-only axis label at the left edge', () => {
    const track = parseAsciiTimeline('────●────●────► sim time').tracks[0];
    expect(track.label).toBeUndefined();
    expect(track.endLabel).toBe('sim time');
  });

  it('promotes a cadence point when an authored elbow adds a callout', () => {
    const timeline = parseAsciiTimeline(['Client: f f f f', '        └─ dropped frame'].join('\n'));
    expect(timeline.tracks[0].events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'dropped frame', callout: true, side: 'below' }),
      ]),
    );
  });

  it('preserves a leading minus in an elbow callout', () => {
    const timeline = parseAsciiTimeline(['●────────●────────►', '└─-1.5'].join('\n'));
    expect(timeline.tracks[0].events[0].description).toBe('-1.5');
  });

  it('keeps trailing prose braces when they are not timeline metadata', () => {
    const timeline = parseAsciiTimeline('Flow: ● Deploy {phase} ───►');
    expect(timeline.tracks[0].events[0].label).toBe('Deploy {phase}');
  });

  it('segments multiple fractional pointers on the same row', () => {
    const timeline = parseAsciiTimeline(
      ['●────────●────────●────────►', '  ▲ A         ▲ B'].join('\n'),
    );
    const pointerLabels = timeline.tracks[0].events
      .filter((event) => event.marker === 'hollow')
      .map((event) => event.label);
    expect(pointerLabels).toEqual(['A', 'B']);
  });

  // An event named "Event 1" is an author's word lost: labels stand over their
  // own connector, or under the rail, as often as right above it.
  it.each([
    [
      'over connectors',
      ['  Kickoff      Beta', '     │          │', '─────●──────────●─────►'],
      'above',
    ],
    ['under the rail', ['─────●──────────●─────►', '  Kickoff      Beta'], 'below'],
    [
      'under connectors',
      ['─────●──────────●─────►', '     │          │', '  Kickoff      Beta'],
      'below',
    ],
    ['under, from the marker on', ['●──────────●─────►', 'Kickoff    Beta'], 'below'],
  ] as const)('reads labels %s', (_where, art, side) => {
    const { events } = parseAsciiTimeline(art.join('\n')).tracks[0];
    expect(events.map((event) => [event.label, event.side])).toEqual([
      ['Kickoff', side],
      ['Beta', side],
    ]);
  });

  it('reads labels that alternate over and under the rail', () => {
    const { events } = parseAsciiTimeline(
      [
        '  Kickoff               Launch',
        '─────●──────────●─────────●─────►',
        '               Beta',
      ].join('\n'),
    ).tracks[0];
    expect(events.map((event) => `${event.label} ${event.side}`)).toEqual([
      'Kickoff above',
      'Beta below',
      'Launch above',
    ]);
  });

  it('keeps a second row of words as the description', () => {
    const { events } = parseAsciiTimeline(
      ['─────●──────────●─────►', '  Kickoff      Beta', '   March       June'].join('\n'),
    ).tracks[0];
    expect(events.map(({ label, description }) => [label, description])).toEqual([
      ['Kickoff', 'March'],
      ['Beta', 'June'],
    ]);
  });

  it('gives a row between two tracks to one of them', () => {
    const { tracks } = parseAsciiTimeline(
      ['Web: ──●──────────●───►', '       Alpha      Beta', 'App: ──●──────────●───►'].join('\n'),
    );
    const named = tracks.filter(({ events }) => events.some((event) => event.label === 'Alpha'));
    expect(named).toHaveLength(1);
  });

  it('gives wrapped-flow lanes their own ids when only the parentheses differ', () => {
    const lanes = WRAPPED_CLIENT_KERNEL_TIMELINE.replace(
      'CLIENT (main thread)',
      'KERNEL (main thread)',
    );
    expect(parseAsciiTimeline(lanes).tracks.map((track) => track.id)).toEqual([
      'kernel',
      'kernel-2',
    ]);
  });

  it('gives every event its own id when a label looks like a numbered id', () => {
    const { tracks, links } = parseAsciiTimeline(
      ['Web: ● Release ───● Release ───● Release 2 ───►', 'branch: release -> release-2'].join(
        '\n',
      ),
    );
    const [first, second, third] = tracks[0].events.map((event) => event.id);
    expect(new Set([first, second, third]).size).toBe(3);
    // A branch names an event by its label: the first one of two that read the same.
    expect(links).toEqual([{ source: first, target: third }]);
  });

  it('keeps an authored id when an earlier label reads the same', () => {
    const { tracks, links } = parseAsciiTimeline(
      ['Web: ● Release ───● May {#release} ───● June ───►', 'branch: release -> june'].join('\n'),
    );
    expect(tracks[0].events.map((event) => event.id)).toEqual(['release-2', 'release', 'june']);
    expect(links).toEqual([{ source: 'release', target: 'june' }]);
  });

  it('resolves a branch by labels in any script', () => {
    const { tracks, links } = parseAsciiTimeline(
      ['Web: ● Альфа ───● Бета ───● Гамма ───►', 'branch: Альфа -> Бета'].join('\n'),
    );
    const [alpha, beta] = tracks[0].events.map((event) => event.id);
    expect(links).toEqual([{ source: alpha, target: beta }]);
  });

  // A lone `v` or `^` is a pointer only where a callout can start.
  it.each([
    ['inline', ['Cars: ● V 8 engine ─────● Next ────►'], ['V 8 engine', 'Next']],
    ['after a pointer', ['▲ v 2 release', '●────►'], ['v 2 release']],
    ['in a label row', ['Plan v 2     Launch', '   ●───────────●────►'], ['Plan v 2', 'Launch']],
  ])('keeps a `v` that is a word, %s', (_where, art, labels) => {
    const { events } = parseAsciiTimeline(art.join('\n')).tracks[0];
    expect(events.map((event) => event.label)).toEqual(labels);
  });

  it('does not turn hyphenated Unicode event labels into phantom ASCII markers', () => {
    const timeline = parseAsciiTimeline('Flow: ● Go-live {#go} ─────● Done {#done} ─────►');

    expect(timeline.style).toBe('unicode');
    expect(timeline.tracks[0].events.map((event) => event.label)).toEqual(['Go-live', 'Done']);
    expect(timeline.tracks[0].events.map((event) => event.id)).toEqual(['go', 'done']);
  });
});
