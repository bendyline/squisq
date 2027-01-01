/**
 * Spans broken into lines.
 *
 * A line takes as many words as fit, which is how Word does it; no line is
 * chosen for the sake of a later one. It may break at a space, after any hyphen
 * or dash, and between Chinese or Japanese characters. Words made of several
 * spans (`**bold**,`) stay whole. A justified line may also squeeze its spaces
 * to take one word more, by the rule Word goes by.
 */

import type { MarkdownTextDirective } from '@bendyline/squisq/markdown';
import { breakBetweenCjk } from '../pdf/lineBreaks.js';
import { characterClusters } from '../pdf/unicodeText.js';
import type { Span } from './spans.js';
import type { PaperText } from './types.js';

/** A piece of a span on a line. */
interface Atom {
  text: string;
  span: Span;
  width: number;
}

/** What a line may not break inside, and the spaces after it. */
interface Unit {
  atoms: Atom[];
  width: number;
  spaces: Atom[];
  spaceWidth: number;
}

export interface SetLine {
  items: PaperText[];
  /** Without the spaces at its end. */
  width: number;
  text: string;
  notes: string[];
  cites: MarkdownTextDirective[];
}

/**
 * Hyphens and dashes, which a line may end with whatever stands around them.
 * (Measured: in 418 pairs of neighbours Word broke after each of these, also
 * before a closing bracket or after a minus sign, and after no other mark. Only
 * a space that does not break holds on to them.)
 */
const HYPHEN = '[-\u2010\u2012-\u2014]';
const BREAK_AFTER = new RegExp(`(?<=${HYPHEN})(?![\\u00a0\\u202f])`, 'u');
const PARTS = new RegExp(`^${HYPHEN}[^\\u00a0\\u202f]`, 'u');
const SPACE = /([ \t]+)/;

function atomOf(text: string, span: Span): Atom {
  return { text, span, width: span.face.measure(text) * span.size };
}

const EMPTY_UNIT = (): Unit => ({ atoms: [], width: 0, spaces: [], spaceWidth: 0 });

/** The units of one stretch of text without forced breaks. */
function unitsOf(spans: readonly Span[], room: number): Unit[] {
  const units: Unit[] = [];
  let unit = EMPTY_UNIT();
  const close = (): void => {
    if (unit.atoms.length > 0 || unit.spaces.length > 0) units.push(unit);
    unit = EMPTY_UNIT();
  };
  for (const span of spans) {
    if (span.text === '') {
      if (unit.spaces.length > 0) close();
      unit.atoms.push(atomOf('', span));
      continue;
    }
    for (const part of span.text.split(SPACE)) {
      if (part === '') continue;
      if (SPACE.test(part)) {
        const atom = atomOf(part.replace(/\t/g, ' '), span);
        unit.spaces.push(atom);
        unit.spaceWidth += atom.width;
        continue;
      }
      const before = unit.atoms[unit.atoms.length - 1]?.text ?? '';
      // A note's number stays with the word or the dash that it follows.
      const mayPart = span.note === undefined && PARTS.test(before.slice(-1) + part);
      if (unit.spaces.length > 0 || mayPart) close();
      const pieces = part.split(BREAK_AFTER).flatMap(breakBetweenCjk);
      pieces.forEach((piece, index) => {
        if (index > 0) close();
        const atom = atomOf(piece, span);
        unit.atoms.push(atom);
        unit.width += atom.width;
      });
    }
  }
  close();
  return units.flatMap((whole) => (whole.width > room ? cutUnit(whole, room) : [whole]));
}

/** A word wider than a line, cut so that each piece fits one. */
function cutUnit(unit: Unit, room: number): Unit[] {
  const pieces: Unit[] = [];
  let piece = EMPTY_UNIT();
  for (const atom of unit.atoms) {
    for (const cluster of characterClusters(atom.text)) {
      const part = atomOf(cluster, atom.span);
      if (piece.atoms.length > 0 && piece.width + part.width > room) {
        pieces.push(piece);
        piece = EMPTY_UNIT();
      }
      const last = piece.atoms[piece.atoms.length - 1];
      if (last?.span === atom.span) {
        last.text += part.text;
        last.width += part.width;
      } else piece.atoms.push(part);
      piece.width += part.width;
    }
  }
  piece.spaces = unit.spaces;
  piece.spaceWidth = unit.spaceWidth;
  pieces.push(piece);
  return pieces;
}

/** Room for what adding up widths can round off. */
const SLACK = 0.01;

export interface LineRoom {
  /** The width the first line has, and every other. */
  first: number;
  other: number;
}

/** The most a space gives up, as a share of its width. */
const SQUEEZE = 0.25;

/**
 * Whether a justified line takes a word that is a little too wide for it.
 * Word squeezes the spaces when that moves each of them less than half as far
 * as stretching them without the word would, and never by more than a quarter.
 * (Measured: it predicts all but 10 of 6,564 breaks that Word made.)
 */
function squeezes(units: readonly Unit[], width: number, next: Unit, room: number): boolean {
  const gaps = units.filter((unit) => unit.spaces.length > 0);
  const last = units[units.length - 1]!;
  if (gaps.length === 0) return false;
  const squeeze = (width + next.width - room) / gaps.length;
  const space = gaps.reduce((sum, unit) => sum + unit.spaceWidth, 0) / gaps.length;
  if (squeeze > space * SQUEEZE) return false;
  const without = gaps.length - (last.spaces.length > 0 ? 1 : 0);
  return without === 0 || squeeze < (room - (width - last.spaceWidth)) / without / 2;
}

/** Break spans into lines of units. */
function breakUnits(
  spans: readonly Span[],
  room: LineRoom,
  justify: boolean,
): Array<{ units: Unit[]; last: boolean }> {
  const lines: Array<{ units: Unit[]; last: boolean }> = [];
  let stretch: Span[] = [];
  const flush = (): void => {
    let units: Unit[] = [];
    let width = 0;
    const space = (): number => (lines.length === 0 ? room.first : room.other);
    for (const unit of unitsOf(stretch, Math.min(room.first, room.other))) {
      if (
        units.length > 0 &&
        width + unit.width > space() + SLACK &&
        !(justify && squeezes(units, width, unit, space()))
      ) {
        lines.push({ units, last: false });
        units = [];
        width = 0;
      }
      units.push(unit);
      width += unit.width + unit.spaceWidth;
    }
    lines.push({ units, last: true });
    stretch = [];
  };
  for (const span of spans) {
    if (span.lineBreak) flush();
    else stretch.push(span);
  }
  flush();
  return lines;
}

/** Set broken lines at their places; `x` is measured from where the line starts. */
function setLine(units: readonly Unit[], spread: number): SetLine {
  const items: PaperText[] = [];
  const notes: string[] = [];
  const cites: MarkdownTextDirective[] = [];
  let x = 0;
  let text = '';
  let end = 0;
  const gaps = units.slice(0, -1).filter((unit) => unit.spaces.length > 0).length;
  const extra = gaps > 0 ? spread / gaps : 0;

  units.forEach((unit, index) => {
    const isLast = index === units.length - 1;
    // Spaces at the end of a line are not part of it.
    const atoms = isLast ? unit.atoms : [...unit.atoms, ...unit.spaces];
    for (const atom of atoms) {
      const { span } = atom;
      if (span.note && !notes.includes(span.note)) notes.push(span.note);
      if (span.cites) cites.push(...span.cites.filter((mark) => !cites.includes(mark)));
      if (atom.text === '') continue;
      const previous = items[items.length - 1];
      const joins =
        previous !== undefined &&
        previous.face === span.face &&
        previous.size === span.size &&
        previous.color === span.color &&
        previous.y === -span.shift &&
        previous.underline === span.underline &&
        previous.strike === span.strike &&
        previous.link === span.link &&
        previous.target === span.target &&
        Math.abs(previous.x + previous.width - x) < 0.001;
      if (joins) {
        previous.text += atom.text;
        previous.width += atom.width;
      } else {
        items.push({
          kind: 'text',
          x,
          y: -span.shift,
          text: atom.text,
          width: atom.width,
          size: span.size,
          face: span.face,
          color: span.color,
          ...(span.underline ? { underline: true } : {}),
          ...(span.strike ? { strike: true } : {}),
          ...(span.link ? { link: span.link } : {}),
          ...(span.target ? { target: span.target } : {}),
        });
      }
      x += atom.width;
      text += atom.text;
      if (unit.atoms.includes(atom)) end = x;
    }
    if (!isLast && unit.spaces.length > 0 && extra !== 0) {
      // A line under words runs on through their spaces, however wide those are.
      const previous = items[items.length - 1];
      if (previous?.underline || previous?.strike) previous.markWidth = previous.width + extra;
      x += extra;
    }
  });
  return { items, width: end, text, notes, cites };
}

/** A paragraph's lines. `justify` stretches all but those an author or the end cuts short. */
export function setLines(spans: readonly Span[], room: LineRoom, justify = false): SetLine[] {
  return breakUnits(spans, room, justify).map(({ units, last }, index) => {
    const natural = setLine(units, 0);
    const spread = (index === 0 ? room.first : room.other) - natural.width;
    return justify && (!last || spread < 0) ? setLine(units, spread) : natural;
  });
}

export function spansWidth(spans: readonly Span[]): number {
  return spans.reduce((sum, span) => sum + span.face.measure(span.text) * span.size, 0);
}

/**
 * The words on a line. One that the line before began, and broke after its
 * hyphen or dash, has been counted there.
 */
export function countWords(text: string, before = ''): number {
  const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
  return words > 0 && /[\p{L}\p{N}][-\u2010\u2012\u2013\u2014]$/u.test(before) ? words - 1 : words;
}
