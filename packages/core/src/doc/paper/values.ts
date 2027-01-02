/**
 * The small values paper settings are written in: lengths, lists of settings
 * on one line, and the ways a number can be counted.
 */

const POINTS_PER_UNIT: Readonly<Record<string, number>> = Object.freeze({
  pt: 1,
  in: 72,
  cm: 72 / 2.54,
  mm: 72 / 25.4,
});

const LENGTH_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*(pt|in|cm|mm)?$/i;

/** To a twentieth of a point, the finest length a Word file holds. */
export function roundPaperLength(points: number): number {
  return Math.round(points * 20) / 20;
}

/**
 * A length in points: `1in`, `2.5 cm`, `24pt`. A bare number is points. Null
 * for anything else.
 */
export function parsePaperLength(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? roundPaperLength(value) : null;
  if (typeof value !== 'string') return null;
  const match = LENGTH_RE.exec(value.trim());
  if (!match) return null;
  const unit = match[2] ? POINTS_PER_UNIT[match[2].toLowerCase()]! : 1;
  return roundPaperLength(Number(match[1]) * unit);
}

/** A length as a setting is written: inches where that is exact, else points. */
export function formatPaperLength(points: number): string {
  const inches = Math.round((points / 72) * 1000) / 1000;
  if (Math.abs(inches * 72 - points) < 0.005) return `${inches}in`;
  return `${Math.round(points * 100) / 100}pt`;
}

class FlowReader {
  private at = 0;
  constructor(private readonly text: string) {}

  read(): unknown {
    const value = this.value('');
    this.space();
    if (this.at < this.text.length) throw new Error('text after the value');
    return value;
  }

  private space(): void {
    while (/\s/.test(this.text[this.at] ?? '')) this.at++;
  }

  private value(stops: string): unknown {
    this.space();
    const open = this.text[this.at];
    if (open === '{') return this.map();
    if (open === '[') return this.list();
    if (open === '"' || open === "'") return this.quoted(open);
    const start = this.at;
    while (this.at < this.text.length && !stops.includes(this.text[this.at]!)) this.at++;
    const word = this.text.slice(start, this.at).trim();
    if (word === 'true') return true;
    if (word === 'false') return false;
    return word !== '' && !Number.isNaN(Number(word)) ? Number(word) : word;
  }

  private quoted(quote: string): string {
    let out = '';
    this.at++;
    while (this.at < this.text.length && this.text[this.at] !== quote) {
      if (quote === '"' && this.text[this.at] === '\\') this.at++;
      out += this.text[this.at++] ?? '';
    }
    if (this.text[this.at] !== quote) throw new Error('a quote is not closed');
    this.at++;
    return out;
  }

  private map(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    this.at++;
    for (;;) {
      this.space();
      if (this.text[this.at] === '}') break;
      const key = String(this.value(':,}'));
      this.space();
      if (this.text[this.at] !== ':') throw new Error(`"${key}" has no value`);
      this.at++;
      Object.defineProperty(out, key, {
        value: this.value(',}'),
        enumerable: true,
        configurable: true,
        writable: true,
      });
      this.space();
      if (this.text[this.at] === ',') this.at++;
      else if (this.text[this.at] !== '}') throw new Error('a brace is not closed');
    }
    this.at++;
    return out;
  }

  private list(): unknown[] {
    const out: unknown[] = [];
    this.at++;
    for (;;) {
      this.space();
      if (this.text[this.at] === ']') break;
      out.push(this.value(',]'));
      this.space();
      if (this.text[this.at] === ',') this.at++;
      else if (this.text[this.at] !== ']') throw new Error('a bracket is not closed');
    }
    this.at++;
    return out;
  }
}

/**
 * Frontmatter keeps a setting on one line (`{ top: 1in, left: 1.5in }`) as the
 * text it was written as. This reads such text; any other value is returned
 * as it is, and so is text that only looks like one.
 */
export function readFlowValue(value: unknown): unknown {
  if (typeof value !== 'string' || !/^\s*[{[]/.test(value)) return value;
  try {
    return new FlowReader(value).read();
  } catch {
    return value;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** How a page, heading or note is counted. */
export type PaperNumberFormat =
  'decimal' | 'upper-roman' | 'lower-roman' | 'upper-alpha' | 'lower-alpha';

export const PAPER_NUMBER_FORMATS: readonly PaperNumberFormat[] = Object.freeze([
  'decimal',
  'upper-roman',
  'lower-roman',
  'upper-alpha',
  'lower-alpha',
]);

const ROMAN: ReadonlyArray<readonly [number, string]> = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];

function roman(value: number): string {
  let rest = value;
  let out = '';
  for (const [size, letters] of ROMAN) {
    while (rest >= size) {
      out += letters;
      rest -= size;
    }
  }
  return out;
}

/** Word counts letters a … z, aa, bb …, so a document and its Word file agree. */
function letters(value: number): string {
  const index = (value - 1) % 26;
  return String.fromCharCode(97 + index).repeat(Math.floor((value - 1) / 26) + 1);
}

/** `4` as `4`, `IV`, `iv`, `D` or `d`. Zero and below are written as digits. */
export function formatPaperNumber(value: number, format: PaperNumberFormat): string {
  if (format === 'decimal' || value < 1) return String(value);
  const text = format.endsWith('roman') ? roman(value) : letters(value);
  return format.startsWith('upper') ? text.toUpperCase() : text;
}

/** The value of a number written in a format: `IV` is 4. Null for what isn't one. */
export function parsePaperNumber(text: string, format: PaperNumberFormat): number | null {
  let value = 0;
  if (format === 'decimal') value = /^\d+$/.test(text) ? Number(text) : 0;
  else if (format.endsWith('alpha')) {
    value = text ? (text.length - 1) * 26 + text.toLowerCase().charCodeAt(0) - 96 : 0;
  } else {
    let rest = text.toLowerCase();
    for (const [size, letters] of ROMAN) {
      while (rest.startsWith(letters)) {
        value += size;
        rest = rest.slice(letters.length);
      }
    }
  }
  return value > 0 && formatPaperNumber(value, format) === text ? value : null;
}
