import { describe, it, expect } from 'vitest';
import {
  shapePath,
  markerPath,
  connectorPath,
  clipEndpoints,
  nearestSnapPoint,
  lineStyleDasharray,
  PATH_SHAPE_KINDS,
  snapEndpoints,
  snapPoints,
} from '../doc/utils/shapeGeometry.js';
import { pathExtent, placePath } from '../doc/utils/svgPath.js';

describe('shapePath', () => {
  it('returns a non-empty path beginning with M for every path-shape kind', () => {
    for (const kind of PATH_SHAPE_KINDS) {
      const d = shapePath(kind, 0, 0, 100, 80);
      expect(d, kind).toBeTruthy();
      expect(d?.startsWith('M'), kind).toBe(true);
    }
  });

  it('returns null for natively-rendered primitives', () => {
    for (const kind of ['rect', 'circle', 'line', 'text', 'path', 'arrow']) {
      expect(shapePath(kind, 0, 0, 10, 10), kind).toBeNull();
    }
  });

  it('triangle is a closed 3-point polygon inscribed in the box', () => {
    expect(shapePath('triangle', 0, 0, 100, 100)).toBe('M 50 0 L 100 100 L 0 100 Z');
  });

  it('diamond hits the four edge midpoints', () => {
    expect(shapePath('diamond', 0, 0, 100, 100)).toBe('M 50 0 L 100 50 L 50 100 L 0 50 Z');
  });

  it('honors the bounding-box offset', () => {
    expect(shapePath('triangle', 10, 20, 100, 100)).toBe('M 60 20 L 110 120 L 10 120 Z');
  });
});

describe('placePath', () => {
  it.each([
    ['M 1 2 L 3 4 H 5 V 6 Z', 'M 12 24 L 16 28 H 20 V 32 Z'],
    // A relative number is a distance; a path's opening move is a place.
    ['m1,2 3,4c1 1 2 2 3 3', 'm 12 24 6 8 c 2 2 4 4 6 6'],
    ['M0 0A5 5 0 0110 10a5-5 30 1 0-1e1.5', 'M 10 20 A 10 10 0 0 1 30 40 a 10 -10 30 1 0 -20 1'],
  ])('scales and moves %s', (d, placed) => {
    expect(placePath(d, 2, 10, 20)).toBe(placed);
  });

  it('measures the box a path covers', () => {
    expect(pathExtent('M 10 10 q 20 -10 40 0 v 30')).toEqual({
      x: 10,
      y: 0,
      width: 40,
      height: 40,
    });
    // A circle drawn as two half turns.
    expect(pathExtent('M 0 50 A 50 50 0 1 1 100 50 A 50 50 0 1 1 0 50')).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    expect(pathExtent('none')).toBeNull();
  });

  it('stays finite for numbers too large to draw', () => {
    const d = 'M 1e400 0 L -1e308 5';
    expect(Object.values(pathExtent(d)!).every(Number.isFinite)).toBe(true);
    expect(placePath(d, 2, 10, 20)).not.toMatch(/NaN|Infinity/);
  });
});

describe('markerPath', () => {
  it('arrow end is a filled triangle; none is null', () => {
    expect(markerPath('arrow', 'end')).toEqual({ d: 'M 0 0 L 10 5 L 0 10 z', filled: true });
    expect(markerPath('none', 'end')).toBeNull();
  });

  it('open is unfilled; diamond/circle/square are filled', () => {
    expect(markerPath('open', 'end')?.filled).toBe(false);
    expect(markerPath('diamond', 'end')?.filled).toBe(true);
    expect(markerPath('circle', 'end')?.filled).toBe(true);
    expect(markerPath('square', 'end')?.filled).toBe(true);
  });

  it('start mirrors the arrow horizontally', () => {
    expect(markerPath('arrow', 'start')).toEqual({ d: 'M 10 0 L 0 5 L 10 10 z', filled: true });
  });
});

describe('connectorPath', () => {
  const a = { x: 0, y: 0 };
  const b = { x: 100, y: 50 };

  it('straight is a single line segment', () => {
    expect(connectorPath('straight', a, b)).toBe('M 0 0 L 100 50');
  });

  it('orthogonal has a mid elbow', () => {
    expect(connectorPath('orthogonal', a, b)).toBe('M 0 0 L 50 0 L 50 50 L 100 50');
  });

  it('orthogonal routing approaches top/bottom ports vertically', () => {
    expect(
      connectorPath('orthogonal', { port: 'bottom', x: 80, y: 60 }, { port: 'top', x: 20, y: 140 }),
    ).toBe('M 80 60 L 80 100 L 20 100 L 20 140');
  });

  it('curved is a cubic bezier', () => {
    expect(connectorPath('curved', a, b).startsWith('M 0 0 C')).toBe(true);
  });

  it('curved routing follows the endpoint port directions', () => {
    expect(
      connectorPath('curved', { port: 'bottom', x: 80, y: 60 }, { port: 'top', x: 20, y: 140 }),
    ).toBe('M 80 60 C 80 110, 20 90, 20 140');
  });
});

describe('clipEndpoints', () => {
  it('clips both endpoints to the box edges', () => {
    const r = clipEndpoints({ cx: 0, cy: 0, rx: 10, ry: 10 }, { cx: 100, cy: 0, rx: 10, ry: 10 });
    expect(r.start).toEqual({ x: 10, y: 0 });
    expect(r.end).toEqual({ x: 90, y: 0 });
  });
});

describe('snapPoints with rounded corners', () => {
  it('moves corner ports onto the rounded outline and leaves side ports alone', () => {
    // A pill 200 x 64: corner radius 32, so the corner ports sit on the end caps.
    const pill = { cx: 100, cy: 32, rx: 100, ry: 32, radius: 32 };
    const ports = Object.fromEntries(snapPoints(pill).map((p) => [p.port, p]));
    const inset = 32 * (1 - Math.SQRT1_2);
    expect(ports['top-right'].x).toBeCloseTo(200 - inset);
    expect(ports['top-right'].y).toBeCloseTo(inset);
    expect(ports['bottom-left'].x).toBeCloseTo(inset);
    expect(ports['bottom-left'].y).toBeCloseTo(64 - inset);
    expect(ports.right).toMatchObject({ x: 200, y: 32 });
    // Each corner port lies on its cap circle (centre 168,32 for the right end).
    const dx = ports['top-right'].x - 168;
    const dy = ports['top-right'].y - 32;
    expect(Math.hypot(dx, dy)).toBeCloseTo(32);
  });

  it('keeps square corners without a radius and clamps an oversized one', () => {
    const square = snapPoints({ cx: 0, cy: 0, rx: 10, ry: 5 });
    expect(square.find((p) => p.port === 'top-left')).toMatchObject({ x: -10, y: -5 });
    const clamped = snapPoints({ cx: 0, cy: 0, rx: 10, ry: 5, radius: 99 });
    const inset = 5 * (1 - Math.SQRT1_2);
    expect(clamped.find((p) => p.port === 'top-left')!.x).toBeCloseTo(-10 + inset);
  });
});

describe('snapEndpoints', () => {
  const a = { cx: 50, cy: 50, rx: 30, ry: 20 };
  const b = { cx: 180, cy: 50, rx: 30, ry: 20 };

  it('exposes side and corner ports around a box', () => {
    expect(snapPoints(a).map((p) => p.port)).toEqual([
      'top',
      'right',
      'bottom',
      'left',
      'top-left',
      'top-right',
      'bottom-right',
      'bottom-left',
    ]);
  });

  it('snaps horizontal connections to side ports', () => {
    const r = snapEndpoints(a, b);
    expect(r.start).toMatchObject({ port: 'right', x: 80, y: 50 });
    expect(r.end).toMatchObject({ port: 'left', x: 150, y: 50 });
  });

  it('snaps diagonal connections to nearest corner ports', () => {
    const r = snapEndpoints(a, { cx: 180, cy: 140, rx: 30, ry: 20 });
    expect(r.start).toMatchObject({ port: 'bottom-right', x: 80, y: 70 });
    expect(r.end).toMatchObject({ port: 'top-left', x: 150, y: 120 });
  });

  it('joins a box to two boxes below it the same way, whatever the rounding', () => {
    // Centre-to-corner and corner-to-centre tie exactly here, so rounding
    // alone once sent one connector of the pair from a corner (a drawing's
    // boxes at the size a summary slide drew them, 2026-11-24).
    const box = (x: number, y: number, width: number, height: number) => ({
      cx: x + width / 2,
      cy: y + height / 2,
      rx: width / 2,
      ry: height / 2,
    });
    const [width, height] = [237.3090909090909, 103.8227272727273];
    const manager = box(841.3454545454546, 703.3636363636365, width, height);
    const left = snapEndpoints(manager, box(663.3636363636364, 896.1772727272729, width, height));
    const right = snapEndpoints(manager, box(1019.3272727272727, 896.1772727272729, width, height));
    expect(left.start.port).toBe(right.start.port);
  });

  it('finds the nearest port toward a free pointer', () => {
    expect(nearestSnapPoint(a, { x: 100, y: 10 }).port).toBe('top-right');
  });
});

describe('lineStyleDasharray', () => {
  it('maps line styles to dash patterns', () => {
    expect(lineStyleDasharray('dashed')).toBe('8 6');
    expect(lineStyleDasharray('dotted')).toBe('2 6');
    expect(lineStyleDasharray('solid')).toBeUndefined();
    expect(lineStyleDasharray(undefined)).toBeUndefined();
  });
});
