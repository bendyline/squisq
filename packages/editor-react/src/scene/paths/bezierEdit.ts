/**
 * bezierEdit — serialize anchor points and their control handles to an SVG
 * path `d` string.
 */

export interface PathPoint {
  /** Anchor coordinate (where a segment ends / a moveto starts). */
  x: number;
  y: number;
  /**
   * Incoming control handle (controls the curve approaching this point).
   * Null for moveto and lineto segments.
   */
  cpIn?: { x: number; y: number };
  /**
   * Outgoing control handle (controls the curve leaving this point).
   * Null for the final point in an open path.
   */
  cpOut?: { x: number; y: number };
  /**
   * The SVG command that produced this point. Drives serialization back
   * to the right command letter.
   */
  kind: 'move' | 'line' | 'curve' | 'close';
}

export interface ParsedPath {
  points: PathPoint[];
  /** True if the path ends with `Z`/`z`. */
  closed: boolean;
}

/** Absolute commands, single spaces, coordinates to three decimals. */
export function serializePath(path: ParsedPath): string {
  const parts: string[] = [];
  for (let i = 0; i < path.points.length; i++) {
    const p = path.points[i];
    switch (p.kind) {
      case 'move':
        parts.push(`M ${fmt(p.x)} ${fmt(p.y)}`);
        break;
      case 'line':
        parts.push(`L ${fmt(p.x)} ${fmt(p.y)}`);
        break;
      case 'curve': {
        const prev = path.points[i - 1];
        const out = prev?.cpOut ?? { x: prev?.x ?? p.x, y: prev?.y ?? p.y };
        const inc = p.cpIn ?? { x: p.x, y: p.y };
        parts.push(
          `C ${fmt(out.x)} ${fmt(out.y)} ${fmt(inc.x)} ${fmt(inc.y)} ${fmt(p.x)} ${fmt(p.y)}`,
        );
        break;
      }
      case 'close':
        // Encoded via the trailing Z below.
        break;
    }
  }
  if (path.closed) parts.push('Z');
  return parts.join(' ');
}

function fmt(n: number): string {
  // Keep integer-valued numbers tidy; otherwise trim to 3 decimal places.
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(3).replace(/\.?0+$/, '');
}
