/**
 * bezierEdit — path serialization.
 */

import { describe, it, expect } from 'vitest';
import { serializePath } from '../paths/bezierEdit';

describe('serializePath', () => {
  it('writes M, L, C and Z, taking each curve handle from its own anchor', () => {
    const d = serializePath({
      points: [
        { kind: 'move', x: 0, y: 0, cpOut: { x: 20, y: 0 } },
        { kind: 'curve', x: 100, y: 100, cpIn: { x: 80, y: 100 } },
        { kind: 'line', x: 100, y: 200 },
      ],
      closed: true,
    });
    expect(d).toBe('M 0 0 C 20 0 80 100 100 100 L 100 200 Z');
  });

  it('falls back to the anchors when a curve has no handles', () => {
    const d = serializePath({
      points: [
        { kind: 'move', x: 1, y: 2 },
        { kind: 'curve', x: 3, y: 4 },
      ],
      closed: false,
    });
    expect(d).toBe('M 1 2 C 1 2 3 4 3 4');
  });

  it('trims coordinates to three decimals', () => {
    const d = serializePath({ points: [{ kind: 'move', x: 1.23456, y: 2.5 }], closed: false });
    expect(d).toBe('M 1.235 2.5');
  });
});
