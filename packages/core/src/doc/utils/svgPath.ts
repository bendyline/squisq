/**
 * Placing authored SVG path data: the `d` of a drawing's freehand stroke is in
 * the drawing's own units, and a drawing is scaled to fit its slide.
 */

const COMMAND = /([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/giu;
const NUMBER = /[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/iuy;
/** An arc's two flags may be written without a space after them: `a1 1 0 0110 10`. */
const FLAG = /[\s,]*([01])/uy;

/** What each number of a command is: an x, a y, a radius, or neither. The list repeats. */
const NUMBERS: Readonly<Record<string, string>> = {
  M: 'xy',
  L: 'xy',
  T: 'xy',
  C: 'xy',
  S: 'xy',
  Q: 'xy',
  H: 'x',
  V: 'y',
  A: 'rr---xy',
  Z: '-',
};

/** Far off any slide, and small enough that sums of such numbers stay finite. */
const FARTHEST = 1e9;

function commandNumbers(command: string, args: string): number[] {
  const arc = command.toUpperCase() === 'A';
  const numbers: number[] = [];
  for (let at = 0; ;) {
    const place = numbers.length % 7;
    const pattern = arc && (place === 3 || place === 4) ? FLAG : NUMBER;
    pattern.lastIndex = at;
    const match = pattern.exec(args);
    if (!match) return numbers;
    numbers.push(Math.max(-FARTHEST, Math.min(FARTHEST, Number(match[1]))));
    at = pattern.lastIndex;
  }
}

/** Path data scaled by `scale`, then moved by (`dx`, `dy`). */
export function placePath(d: string, scale: number, dx: number, dy: number): string {
  let first = true;
  return d
    .replace(COMMAND, (_match, command: string, args: string) => {
      const kinds = NUMBERS[command.toUpperCase()]!;
      // Relative numbers are distances, except in a path's opening move.
      const absolute = command === command.toUpperCase();
      const placed = commandNumbers(command, args).map((value, index) => {
        const kind = kinds[index % kinds.length];
        if (kind === '-') return value;
        const moves = kind !== 'r' && (absolute || (first && index < 2));
        const shift = moves ? (kind === 'x' ? dx : dy) : 0;
        return Math.round((value * scale + shift) * 100) / 100;
      });
      first = false;
      return [command, ...placed].join(' ') + ' ';
    })
    .trim();
}

/** The box that holds a path's points and curve handles, or null when it has none. */
export function pathExtent(
  d: string,
): { x: number; y: number; width: number; height: number } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  let [x, y] = [0, 0];
  let [startX, startY] = [0, 0];
  for (const [, command, args] of d.matchAll(COMMAND)) {
    const upper = command!.toUpperCase();
    const relative = command !== upper;
    const numbers = commandNumbers(command!, args!);
    if (upper === 'Z') [x, y] = [startX, startY];
    // How many numbers the command takes before the pen moves.
    const arity = { H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7 }[upper] ?? 2;
    for (let at = 0; at + arity <= numbers.length; at += arity) {
      const [ox, oy] = relative ? [x, y] : [0, 0];
      const step = numbers.slice(at, at + arity);
      if (upper === 'H') x = ox + step[0]!;
      else if (upper === 'V') y = oy + step[0]!;
      else {
        if (upper === 'A') {
          const [endX, endY] = [ox + step[5]!, oy + step[6]!];
          const half = Math.hypot(endX - x, endY - y) / 2;
          const radius = Math.max(Math.abs(step[0]!), Math.abs(step[1]!), half);
          const rise = Math.sqrt(radius ** 2 - half ** 2);
          const reach = step[3] ? radius + rise : Math.max(half, radius - rise);
          xs.push((x + endX) / 2 - reach, (x + endX) / 2 + reach);
          ys.push((y + endY) / 2 - reach, (y + endY) / 2 + reach);
        } else
          for (let i = 0; i < arity; i += 2) {
            xs.push(ox + step[i]!);
            ys.push(oy + step[i + 1]!);
          }
        [x, y] = [ox + step[arity - 2]!, oy + step[arity - 1]!];
        if (upper === 'M' && at === 0) [startX, startY] = [x, y];
      }
      xs.push(x);
      ys.push(y);
    }
  }
  if (!xs.length) return null;
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}
