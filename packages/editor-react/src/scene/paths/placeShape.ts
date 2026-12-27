/**
 * placeShape — the parameters that move or resize a drawing or layout shape.
 */

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The box a shape covers. A line that runs left or up has a negative width or height. */
export function uprightBox({ x, y, width, height }: Box): Box {
  return {
    x: Math.min(x, x + width),
    y: Math.min(y, y + height),
    width: Math.abs(width),
    height: Math.abs(height),
  };
}

/**
 * The parameters that put a shape from the box `from` into the upright box
 * `to`. Path data holds its own coordinates, so it is placed with the box.
 */
export function placeShape(
  from: Box,
  to: { x?: number; y?: number; width?: number; height?: number },
  d?: string,
): Record<string, string> {
  const old = uprightBox(from);
  const x = Math.round(to.x ?? old.x);
  const y = Math.round(to.y ?? old.y);
  const width = Math.round(to.width ?? old.width);
  const height = Math.round(to.height ?? old.height);
  const params: Record<string, string> = {
    x: String(from.width < 0 ? x + width : x),
    y: String(from.height < 0 ? y + height : y),
  };
  if (to.width !== undefined) params.width = String(from.width < 0 ? -width : width);
  if (to.height !== undefined) params.height = String(from.height < 0 ? -height : height);
  if (d) {
    const sx = to.width !== undefined && old.width ? width / old.width : 1;
    const sy = to.height !== undefined && old.height ? height / old.height : 1;
    params.d = placePath(d, sx, sy, x - old.x * sx, y - old.y * sy);
  }
  return params;
}

/** What each number of a path command is: an x, a y, a radius along one of them, or neither. */
const NUMBERS: Readonly<Record<string, string>> = { H: 'x', V: 'y', A: 'XY---xy' };
const NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?';
/** An arc's two flags may be written without a space after them. */
const ARC = [NUMBER, NUMBER, NUMBER, '[01]', '[01]', NUMBER, NUMBER]
  .map((part) => `(${part})`)
  .join('[\\s,]*');

/** Path data scaled by (`sx`, `sy`), then moved by (`dx`, `dy`). */
function placePath(d: string, sx: number, sy: number, dx: number, dy: number): string {
  let first = true;
  return d
    .replace(/([mlhvcsqtaz])([^mlhvcsqtaz]*)/gi, (_match, command: string, args: string) => {
      const upper = command.toUpperCase();
      const kinds = NUMBERS[upper] ?? 'xy';
      const numbers =
        upper === 'A'
          ? [...args.matchAll(new RegExp(ARC, 'gi'))].flatMap((arc) => arc.slice(1))
          : (args.match(new RegExp(NUMBER, 'gi')) ?? []);
      const placed = numbers.map((text, index) => {
        const kind = kinds[index % kinds.length];
        if (kind === '-') return Number(text);
        // Relative numbers are distances, except in a path's opening move.
        const moves = command === upper || (first && index < 2);
        const [scale, shift] = kind.toLowerCase() === 'x' ? [sx, dx] : [sy, dy];
        const value = Number(text) * scale + (moves && kind >= 'a' ? shift : 0);
        return Math.round(value * 100) / 100;
      });
      first = false;
      return [command, ...placed].join(' ') + ' ';
    })
    .trim();
}
