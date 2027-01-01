/**
 * Boxes put on pages.
 *
 * A page takes boxes until the next one, with the notes it cites, no longer
 * fits; then it ends at the last place a break is allowed. Notes stand at the
 * foot of the page that cites them, and a long one runs on to the next.
 */

import { spaceBetween, type FlowBox } from './flow.js';

/** A note as the lines it is set in. */
export interface SetNote {
  id: string;
  boxes: FlowBox[];
}

export interface PlacedBox {
  box: FlowBox;
  /** From the top of the text area. */
  y: number;
  /** Space above it that the box itself asked for, and what levelled it. */
  above: number;
  levelling: number;
  /** A table's head, printed again. */
  repeated?: boolean;
}

export interface FilledPage {
  boxes: PlacedBox[];
  /** The notes at its foot, in order, with where the first stands. */
  notes: PlacedBox[];
  notesTop: number;
  /** The notes begin with the rest of one from the page before. */
  notesContinue: boolean;
  /** Something on the page is taller than the page. */
  overflows: boolean;
}

export interface PageRoom {
  height: number;
  /** How far apart the margin numbers are, or 0 without them. */
  pitch: number;
  /** The space that parts the text from the notes. */
  noteGap: number;
}

const SLACK = 0.05;

/** The space that puts a box whose lines are as far apart as the numbers level with them. */
function levellingAt(y: number, box: FlowBox, pitch: number): number {
  if (pitch === 0 || box.line === 0) return 0;
  const lines = box.line / pitch;
  if (Math.abs(lines - Math.round(lines)) > 0.001 || Math.round(lines) < 1) return 0;
  const over = y / pitch - Math.floor(y / pitch + SLACK / pitch);
  return over * pitch <= SLACK ? 0 : (1 - over) * pitch;
}

interface NoteArea {
  placed: PlacedBox[];
  height: number;
  /** Lines of notes that found no room. */
  rest: FlowBox[];
}

/** Add note lines to the foot of a page, as many as `room` takes. */
function addNotes(area: NoteArea, lines: readonly FlowBox[], room: number, gap: number): void {
  for (const [index, box] of lines.entries()) {
    const last = area.placed[area.placed.length - 1]?.box;
    const above = last ? spaceBetween(last, box) : 0;
    const start = area.placed.length === 0 ? gap : area.height;
    if (area.rest.length > 0 || start + above + box.height > room + SLACK) {
      area.rest.push(...lines.slice(index));
      return;
    }
    area.placed.push({ box, y: start + above, above, levelling: 0 });
    area.height = start + above + box.height;
  }
}

interface Attempt {
  page: FilledPage;
  /** The box after the last one placed. */
  end: number;
  rest: FlowBox[];
}

/** Fill one page from `from`, up to `limit`. */
function fill(
  boxes: readonly FlowBox[],
  from: number,
  limit: number,
  carried: readonly FlowBox[],
  notes: ReadonlyMap<string, SetNote>,
  room: PageRoom,
): Attempt {
  const area: NoteArea = { placed: [], height: 0, rest: [] };
  addNotes(area, carried, room.height, room.noteGap);
  const placed: PlacedBox[] = [];
  let y = 0;
  let index = from;
  // A note that is still running on leaves no room for text.
  for (; index < limit && area.rest.length === 0; index++) {
    const box = boxes[index]!;
    if (box.breakBefore && index > from) break;
    const repeated = index === from ? box.repeats : undefined;
    if (repeated) {
      placed.push({ box: repeated, y: 0, above: 0, levelling: 0, repeated: true });
      y = repeated.height;
    }
    const previous = index > from ? boxes[index - 1] : undefined;
    // A page drops the space above its first line, but a section begins with it.
    const above = previous ? spaceBetween(previous, box) : index === 0 ? box.before : 0;
    const levelling = levellingAt(y + above, box, room.pitch);
    const top = y + above + levelling;
    const bottom = top + box.height;
    const cited = box.notes.flatMap((id) => notes.get(id)?.boxes ?? []);
    // Over notes, Word wants room for the space after a paragraph as well. Without
    // notes it lets that space run off the page.
    const hasNotes = area.placed.length > 0 || cited.length > 0;
    const end = hasNotes && !box.afterFollows ? bottom + box.after : bottom;
    if (end + area.height > room.height + SLACK) break;
    const added: NoteArea = { placed: [...area.placed], height: area.height, rest: [] };
    addNotes(added, cited, room.height - end, room.noteGap);
    // The first lines of a note must share the page with its number.
    if (cited.length > 0 && added.placed.length < area.placed.length + Math.min(2, cited.length)) {
      break;
    }
    Object.assign(area, added);
    placed.push({ box, y: top, above, levelling });
    y = bottom;
  }
  return {
    page: {
      boxes: placed,
      notes: area.placed,
      notesTop: room.height - area.height,
      notesContinue: carried.length > 0,
      overflows: false,
    },
    end: index,
    rest: area.rest,
  };
}

/** Put a section's boxes on pages. */
export function paginate(
  boxes: readonly FlowBox[],
  notes: ReadonlyMap<string, SetNote>,
  room: PageRoom,
): FilledPage[] {
  const pages: FilledPage[] = [];
  let from = 0;
  let carried: readonly FlowBox[] = [];
  while (from < boxes.length || carried.length > 0) {
    let attempt = fill(boxes, from, boxes.length, carried, notes, room);
    if (attempt.end < boxes.length && attempt.end > from) {
      const forced = boxes[attempt.end]!.breakBefore;
      let end = attempt.end;
      while (!forced && end > from && boxes[end - 1]!.keep) end--;
      // What must stay together is taller than a page: break it where the page ends.
      if (end > from && end < attempt.end) {
        attempt = fill(boxes, from, end, carried, notes, room);
      }
    }
    if (attempt.end === from && attempt.page.notes.length === 0 && from < boxes.length) {
      // Nothing fits, not even on an empty page. Print it as it is.
      const box = boxes[from]!;
      const noteArea: NoteArea = { placed: [], height: 0, rest: [] };
      attempt.page.boxes = [{ box, y: 0, above: 0, levelling: 0 }];
      attempt.page.overflows = box.height > room.height + SLACK;
      addNotes(
        noteArea,
        box.notes.flatMap((id) => notes.get(id)?.boxes ?? []),
        room.height - box.height,
        room.noteGap,
      );
      attempt.page.notes = noteArea.placed;
      attempt.page.notesTop = room.height - noteArea.height;
      attempt.rest = noteArea.rest;
      attempt.end = from + 1;
    }
    if (attempt.end === from && attempt.rest.length === carried.length && carried.length > 0) {
      // A line of a note that is taller than the page: print it all the same.
      attempt.page.notes = [{ box: carried[0]!, y: 0, above: 0, levelling: 0 }];
      attempt.page.notesTop = 0;
      attempt.page.overflows = true;
      attempt.rest = carried.slice(1);
    }
    pages.push(attempt.page);
    from = attempt.end;
    carried = attempt.rest;
  }
  return pages;
}
