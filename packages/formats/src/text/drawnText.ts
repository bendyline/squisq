/**
 * Finds the text of a PDF page that pdf.js leaves out of its text content.
 *
 * `getTextContent` returns what somebody could select on the page. It drops
 * text outside the page's box and characters without a shape, and does not look
 * into patterns, masks, and the looks of stamps and form fields. The list of
 * drawing operators has them all, so this follows it the way a canvas would and
 * keeps the lines that the text content cannot have.
 */

/** As pdf.js returns it. */
export interface OperatorList {
  fnArray: ArrayLike<number>;
  argsArray: ArrayLike<unknown>;
}

export interface FontShape {
  vertical?: boolean;
  fontMatrix?: readonly number[];
}

/**
 * Why a line is not in the text content, or may not be there in full.
 *
 * - `outside` — some of it is beyond the edges of the page.
 * - `invisible` — it has characters that no program shows.
 * - `drawing` — it is in a pattern or a mask.
 * - `annotation` — it is in the look of a stamp, a note or a form field.
 */
export type DrawnTextPlace = 'outside' | 'invisible' | 'drawing' | 'annotation';

export interface DrawnLine {
  place: DrawnTextPlace;
  text: string;
}

interface Glyph {
  unicode?: string;
  width?: number;
  vmetric?: readonly number[] | null;
  isSpace?: boolean;
}

type Matrix = readonly [number, number, number, number, number, number];
type Context = 'page' | 'drawing' | 'annotation';

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const GLYPH_SPACE = 0.001;
/** In units of the letter height, along the line and across it. */
const WORD_GAP = 0.15;
const LINE_GAP = 0.5;
const BACK_STEP = -1;
/** Patterns in patterns. pdf.js has no limit of its own once it has drawn them. */
const MAX_PATTERN_DEPTH = 8;

/** Format characters, such as zero-width and tag characters, but no soft hyphens. */
const INVISIBLE = /(?!\u00ad)\p{Cf}/u;
/** Letters that a font joined, or shaped by their place in the word. */
const PRESENTATION_FORMS = /[\ufb00-\ufb4f\ufb50-\ufdff\ufe70-\ufefc]+/g;

interface GraphicsState {
  ctm: Matrix;
  font: FontShape;
  fontSize: number;
  scale: number;
  rise: number;
  leading: number;
  charSpacing: number;
  wordSpacing: number;
}

export function drawnLines(
  operators: OperatorList,
  {
    ops,
    view,
    fontOf,
  }: {
    /** The numbers of pdf.js's operators, by name. */
    ops: Readonly<Record<string, number>>;
    /** The page's box, as pdf.js uses it: `[x1, y1, x2, y2]`. */
    view: readonly number[];
    fontOf(name: unknown): FontShape | undefined;
  },
): DrawnLine[] {
  const names = new Map(Object.entries(ops).map(([name, number]) => [number, name]));
  const walk = new Walk(names, view, fontOf);
  walk.follow(operators, 'page', 0);
  return walk.lines;
}

class Walk {
  readonly lines: DrawnLine[] = [];
  private readonly drawings = new Set<string>();

  private line = '';
  private isOutside = false;
  private context: Context = 'page';
  /** Where the last letter ended, on the page. */
  private end: { x: number; y: number } | null = null;

  constructor(
    private readonly names: ReadonlyMap<number, string>,
    private readonly view: readonly number[],
    private readonly fontOf: (name: unknown) => FontShape | undefined,
  ) {}

  follow({ fnArray, argsArray }: OperatorList, context: Context, depth: number): void {
    const outer = this.context;
    this.enter(context);
    let state: GraphicsState = {
      ctm: IDENTITY,
      font: {},
      fontSize: 0,
      scale: 1,
      rise: 0,
      leading: 0,
      charSpacing: 0,
      wordSpacing: 0,
    };
    let text = IDENTITY;
    let start = IDENTITY;
    const states: GraphicsState[] = [];
    const contexts: Context[] = [];
    const moveLine = (x: number, y: number): void => {
      start = multiply(start, [1, 0, 0, 1, x, y]);
      text = start;
    };

    for (let i = 0; i < fnArray.length; i++) {
      const args = argsArray[i];
      const list: ArrayLike<unknown> = isList(args) ? args : [];
      const number = (index: number): number => {
        const value = list[index];
        return typeof value === 'number' && Number.isFinite(value) ? value : 0;
      };
      switch (this.names.get(fnArray[i])) {
        case 'save':
          states.push({ ...state });
          break;
        case 'restore':
          state = states.pop() ?? state;
          break;
        case 'transform':
          state.ctm = multiply(state.ctm, toMatrix(list));
          break;
        case 'paintFormXObjectBegin':
          states.push({ ...state });
          state.ctm = multiply(state.ctm, toMatrix(list[0]));
          break;
        case 'paintFormXObjectEnd':
          state = states.pop() ?? state;
          break;
        case 'beginGroup':
          contexts.push(this.context);
          if ((list[0] as { smask?: unknown } | null)?.smask) this.enter('drawing');
          break;
        case 'endGroup':
          this.enter(contexts.pop() ?? context);
          break;
        case 'beginAnnotation':
          contexts.push(this.context);
          this.enter('annotation');
          break;
        case 'endAnnotation':
          this.enter(contexts.pop() ?? context);
          break;
        case 'setFillColorN':
        case 'setStrokeColorN':
          if (list[0] === 'TilingPattern' && isOperatorList(list[2]) && depth < MAX_PATTERN_DEPTH) {
            this.follow(list[2], 'drawing', depth + 1);
          }
          break;
        case 'beginText':
          text = start = IDENTITY;
          break;
        case 'setFont':
          state.font = this.fontOf(list[0]) ?? {};
          state.fontSize = number(1);
          break;
        case 'setGState':
          for (const entry of Array.from(isList(list[0]) ? list[0] : [])) {
            if (!isList(entry) || entry[0] !== 'Font' || !isList(entry[1])) continue;
            state.font = this.fontOf(entry[1][0]) ?? {};
            state.fontSize = Number(entry[1][1]) || 0;
          }
          break;
        case 'setCharSpacing':
          state.charSpacing = number(0);
          break;
        case 'setWordSpacing':
          state.wordSpacing = number(0);
          break;
        case 'setHScale':
          state.scale = number(0) / 100;
          break;
        case 'setTextRise':
          state.rise = number(0);
          break;
        case 'setLeading':
          state.leading = -number(0);
          break;
        case 'setLeadingMoveText':
          state.leading = number(1);
          moveLine(number(0), number(1));
          break;
        case 'moveText':
          moveLine(number(0), number(1));
          break;
        case 'nextLine':
          moveLine(0, state.leading);
          break;
        case 'setTextMatrix':
          text = start = toMatrix(list);
          break;
        case 'showText':
        case 'showSpacedText':
          text = this.show(list[0], text, state);
          break;
        case 'nextLineShowText':
          moveLine(0, state.leading);
          text = this.show(list[0], text, state);
          break;
        case 'nextLineSetSpacingShowText':
          state.wordSpacing = number(0);
          state.charSpacing = number(1);
          moveLine(0, state.leading);
          text = this.show(list[2], text, state);
          break;
      }
    }
    this.endLine();
    this.context = outer;
  }

  /** Follow the letters of one run. Returns the text matrix after it. */
  private show(glyphs: unknown, text: Matrix, state: GraphicsState): Matrix {
    const { ctm, font, fontSize, rise, scale } = state;
    const matrix = multiply(ctm, text);
    const isVertical = font.vertical === true;
    const unit = (font.fontMatrix?.[0] ?? GLYPH_SPACE) * fontSize;
    // A letter's height on the page, and the direction in which the line runs.
    const height = Math.hypot(matrix[2], matrix[3]) * Math.abs(fontSize) || 1;
    const length = Math.hypot(matrix[0], matrix[1]) || 1;
    const direction = isVertical
      ? { x: -matrix[2] / length, y: -matrix[3] / length }
      : { x: matrix[0] / length, y: matrix[1] / length };
    const at = (along: number): { x: number; y: number } =>
      isVertical
        ? {
            x: matrix[2] * along + matrix[4],
            y: matrix[3] * along + matrix[5],
          }
        : {
            x: matrix[0] * along + matrix[2] * rise + matrix[4],
            y: matrix[1] * along + matrix[3] * rise + matrix[5],
          };

    let along = 0;
    for (const glyph of Array.from(isList(glyphs) ? glyphs : [])) {
      if (typeof glyph === 'number') {
        along += isVertical ? (glyph * fontSize) / 1000 : (-glyph * fontSize * scale) / 1000;
        continue;
      }
      if (typeof glyph !== 'object' || glyph === null) continue;
      const { isSpace, unicode, vmetric, width = 0 } = glyph as Glyph;
      const size = isVertical ? (vmetric?.[0] ?? -width) * unit : width * unit;
      if (typeof unicode === 'string' && unicode) {
        const from = at(along);
        const to = at(along + (isVertical ? size : size * scale));
        this.add(unicode, from, to, { direction, height, size, isVertical });
      }
      const spacing = state.charSpacing + (isSpace ? state.wordSpacing : 0);
      along += isVertical ? size - spacing : (size + spacing) * scale;
    }
    return multiply(text, isVertical ? [1, 0, 0, 1, 0, along] : [1, 0, 0, 1, along, 0]);
  }

  private add(
    unicode: string,
    from: { x: number; y: number },
    to: { x: number; y: number },
    letter: {
      direction: { x: number; y: number };
      height: number;
      size: number;
      isVertical: boolean;
    },
  ): void {
    if (this.end) {
      const x = from.x - this.end.x;
      const y = from.y - this.end.y;
      const along = (x * letter.direction.x + y * letter.direction.y) / letter.height;
      const across = (y * letter.direction.x - x * letter.direction.y) / letter.height;
      if (Math.abs(across) > LINE_GAP || along < BACK_STEP) this.endLine();
      else if (Math.abs(along) > WORD_GAP && !/\s$/.test(this.line)) this.line += ' ';
    }
    this.line += unicode;
    this.end = to;
    // The same test that pdf.js uses to leave a letter out.
    const [left, bottom, right, top] = this.view;
    const { x, y } = from;
    if (
      letter.isVertical
        ? x < left || x > right || y + letter.size < bottom || y > top
        : x + letter.size < left || x > right || y < bottom || y > top
    ) {
      this.isOutside = true;
    }
  }

  private enter(context: Context): void {
    if (context === this.context) return;
    this.endLine();
    this.context = context;
  }

  private endLine(): void {
    const text = this.line
      .replace(PRESENTATION_FORMS, (letters) => letters.normalize('NFKC'))
      .trimEnd();
    if (text.trim()) {
      if (this.context !== 'page') {
        // A pattern can be used many times, and means the same each time.
        if (this.context === 'annotation' || !this.drawings.has(text)) {
          this.lines.push({ place: this.context, text });
        }
        this.drawings.add(text);
      } else if (this.isOutside) {
        this.lines.push({ place: 'outside', text });
      } else if (INVISIBLE.test(text)) {
        this.lines.push({ place: 'invisible', text });
      }
    }
    this.line = '';
    this.isOutside = false;
    this.end = null;
  }
}

/** The transformation that applies `b` first, then `a`. */
function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function toMatrix(value: unknown): Matrix {
  if (!isList(value) || value.length < 6) return IDENTITY;
  const numbers = Array.from(value, Number);
  if (!numbers.every(Number.isFinite)) return IDENTITY;
  return [numbers[0], numbers[1], numbers[2], numbers[3], numbers[4], numbers[5]];
}

function isList(value: unknown): value is ArrayLike<unknown> {
  return Array.isArray(value) || (ArrayBuffer.isView(value) && 'length' in value);
}

function isOperatorList(value: unknown): value is OperatorList {
  const { argsArray, fnArray } = (value ?? {}) as Partial<OperatorList>;
  return isList(fnArray) && isList(argsArray);
}
