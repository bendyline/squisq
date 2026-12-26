/**
 * Concept items — how the text of one idea is read.
 *
 * Every concept template (`cards`, `process`, `cycle`, `layers`, `stats`,
 * `pyramid`, `funnel`, `hub`, `venn`, `matrix`) takes its ideas as plain
 * strings, so a Markdown list, an AI author and a host's own script all feed
 * them the same way. This module is the one place those strings are parsed:
 * `Label: detail` for an idea, `Figure: what it measures` for a key number,
 * and the item of a Venn diagram that names what its sets share.
 *
 * Pure text in, plain data out: the templates draw from it, and
 * `conceptBuildStepTexts` names build steps from it, so the two agree.
 *
 * Related: `conceptBlocks.ts`, `conceptShapes.ts`, `recommend/listShape.ts`.
 */

/** One idea: an optional bold label and the words beneath it. */
export interface ConceptItem {
  label: string;
  /** The words beneath the label, sub-points included as one run ("Fast; Cheap"). */
  detail: string;
  /** Sub-points, drawn as bullets by a template that has the room for them. */
  points?: string[];
  /** With `points`: the item's own words above them, when it has any. */
  opening?: string;
}

/** What separates an item's sub-points in its string form, one per line. */
const POINT_LINE = /\r?\n\s*(?:[•*-]\s+)?/u;

/**
 * An idea with sub-points, as the one string every template takes it as:
 * "Strengths:" with "• Fast" and "• Cheap" on lines of their own.
 */
export function joinConceptPoints(own: string, points: readonly string[]): string {
  const label = own.trim().replace(/[:;,.]$/u, '');
  // An item with its own "Label: detail" keeps it; the points extend the detail.
  const head = /:\s/u.test(own) ? own.trim() : label ? `${label}:` : '';
  return [head, ...points.map((point) => `• ${point}`)].filter(Boolean).join('\n');
}

/**
 * The words drawn beneath a label: its sub-points as lines, each with its
 * bullet unless they are centred, where a bullet floats loose of its line.
 */
export function conceptDetailText(
  item: ConceptItem,
  align: 'left' | 'center' | 'right' = 'left',
): string {
  if (!item.points?.length) return item.detail;
  const lines = align === 'left' ? item.points.map((point) => `• ${point}`) : item.points;
  return [item.opening, ...lines].filter(Boolean).join('\n');
}

const LABEL_WORDS = 7;

/** Split `Label: detail` or `Label — detail`; anything else is all detail. */
export function splitConceptItem(text: string): ConceptItem {
  const [head = '', ...lines] = text.trim().split(POINT_LINE);
  const points = lines.map((line) => line.replace(/\s+/gu, ' ').trim()).filter(Boolean);
  if (points.length) {
    const label = head.trim().replace(/:$/u, '');
    const own: ConceptItem = head.trim().endsWith(':')
      ? { label, detail: '' }
      : splitConceptItem(head);
    // A bullet with no words of its own opens on its first point.
    const pointless = !own.label && !own.detail;
    return {
      label: pointless ? '' : own.label || own.detail,
      detail: [own.label ? own.detail : '', ...points].filter(Boolean).join('; '),
      points,
      ...(own.label && own.detail ? { opening: own.detail } : {}),
    };
  }
  const clean = text.replace(/\s+/gu, ' ').trim();
  const match = clean.match(/^(.{1,64}?)(:\s|\s[—–-]\s)(.+)$/u);
  // A dash between numbers is a range ("1.1 – 1.3 degrees"), not a label; a
  // date before a colon is ("July 16, 1969: launch").
  const range = !!match && !match[2]!.startsWith(':') && /\d$/u.test(match[1]!);
  // A label is a phrase, never the end of a sentence and the start of another,
  // and never half of an aside: in "It is (spoilers: was) the plan" the colon
  // sits inside the brackets.
  if (
    match &&
    !range &&
    !/[.!?]\s/u.test(match[1]!) &&
    match[1]!.split(' ').length <= LABEL_WORDS &&
    closesWhatItOpens(match[1]!)
  )
    return { label: match[1]!.trim(), detail: match[3]!.trim() };
  return { label: '', detail: clean };
}

/** Whether every bracket and quotation mark `text` opens is closed in it. */
function closesWhatItOpens(text: string): boolean {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  return (
    count(/\(/gu) === count(/\)/gu) &&
    count(/\[/gu) === count(/\]/gu) &&
    count(/“/gu) === count(/”/gu) &&
    count(/"/gu) % 2 === 0
  );
}

/** One key number: the figure, and the words that say what it measures. */
export interface StatItem {
  /** The figure as written ("57 million", "95%", "$3.2B"); empty when the item has none. */
  figure: string;
  caption: string;
}

/**
 * A figure as an author writes one: an optional sign or currency, digits,
 * and an optional scale ("%", "×", "M", "million"). "1 in 5" and "3 of 4"
 * are figures too.
 */
const FIGURE =
  /^[~≈<>±+−-]?\s?[$€£¥]?\s?\d[\d.,]*(?:\s?(?:%|‰|°[CF]?|[x×](?![a-z])|[KMB](?![a-z])|(?:thousand|million|billion|trillion|percent)\b)|\s(?:in|of|out of)\s\d[\d.,]*)?/iu;

/**
 * A version, address or dotted date ("2.1.0", "192.168.1.1", "12.05.2024")
 * is a name, not a quantity. Dots that group thousands ("1.234.567") are.
 */
function isDottedIdentifier(figure: string): boolean {
  const digits = figure.match(/\d[\d.,]*/u)?.[0] ?? '';
  return /\d\.\d+\.\d/u.test(digits) && !/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/u.test(digits);
}

/** Whether `text` is nothing but a figure and, at most, a short unit ("2,400 km"). */
export function isFigureText(text: string): boolean {
  const clean = text.trim();
  if (!clean || clean.length > 18) return false;
  const match = clean.match(FIGURE);
  if (!match || !match[0].trim() || isDottedIdentifier(match[0])) return false;
  const rest = clean.slice(match[0].length).trim();
  // What follows the number may only be a unit: one or two short words.
  return rest === '' || /^[\p{L}°/%²³.]{1,10}(?:\s[\p{L}/²³.]{1,8})?$/u.test(rest);
}

/**
 * Read one item of a `stats` block. The figure may be the label
 * ("57 million: deaths prevented"), the detail ("Coverage: 95%") or the
 * item's opening words ("57 million deaths prevented"); an item without a
 * figure is all caption.
 */
export function splitStatItem(text: string): StatItem {
  const { label, detail } = splitConceptItem(text);
  if (label && isFigureText(label)) return { figure: label, caption: detail };
  if (label && isFigureText(detail)) return { figure: detail, caption: label };
  const clean = label ? `${label}: ${detail}` : detail;
  const lead = clean.match(FIGURE)?.[0] ?? '';
  // A leading figure ends at a space or a comma: "10:30 standup" opens with a
  // time and "2024-05-01" with a date, and neither is a quantity.
  const after = clean.slice(lead.length);
  const figure = /^(?:\s|,\s|$)/u.test(after) && !isDottedIdentifier(lead) ? lead.trim() : '';
  const rest = figure ? after.replace(/^[\s,;:—–-]+/u, '') : '';
  if (figure && rest) return { figure: figure.replace(/[.,]+$/u, ''), caption: rest };
  return { figure: '', caption: clean };
}

/** Labels that mark the item of a Venn diagram naming what its sets share. */
const OVERLAP_LABEL =
  /^(?:both|shared?|overlap|in common|common|common ground|together|all|all three|each|either)$/iu;

/** The item that names what a Venn diagram's sets share, or -1. */
export function vennOverlapIndex(items: readonly ConceptItem[]): number {
  return items.findIndex((item) => OVERLAP_LABEL.test(item.label.trim()));
}

/** One dated stage: when it happened, then what. */
export interface DatedItem extends ConceptItem {
  when: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2024-05" or "2024-05-01"; or a year ("1859", "1990s", "300 BC"), optionally after a month and day. */
const DATE =
  '(?:\\d{4}-(?:0[1-9]|1[0-2])(?:-\\d{2})?(?![\\p{L}\\d])|' +
  `(?:(?:${MONTHS.join('|')})[a-z]*\\.?\\s+(?:\\d{1,2},?\\s+)?)?` +
  '(?:\\d{4}s?|\\d{1,4}\\s?(?:BCE?|AD|CE))(?![.,]?\\d))';
const LEADING_DATE = new RegExp(`^${DATE}`, 'u');
/** What makes a leading date a range: "–1918", "–18", " – Mar 2021", "–present". */
const RANGE_END = new RegExp(
  `^(?:[—–-]\\d{2}(?![\\p{L}\\d])|\\s?[—–-]\\s?(${DATE}|(?:[Pp]resent|[Nn]ow|[Tt]oday)(?=\\s*(?:[,:;—–-]|$))))`,
  'u',
);

/** Year, month and day of a date, as far as it names them; years before our era are negative. */
function dateParts(date: string): Array<number | undefined> {
  const iso = date.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/u);
  if (iso) return iso.slice(1).map((part) => (part ? Number(part) : undefined));
  const year = Number(date.match(/\d{1,4}(?=s?\s?(?:BCE?|AD|CE)?$)/u)?.[0] ?? NaN);
  const month = MONTHS.indexOf(date.slice(0, 3)) + 1;
  const day = month ? date.match(/\s(\d{1,2}),?\s+\d/u)?.[1] : undefined;
  return [/BCE?$/u.test(date) ? -year : year, month || undefined, day ? Number(day) : undefined];
}

/** Whether `b` is before `a`, judged by the parts both name. */
function runsBackward(a: string, b: string): boolean {
  const [from, to] = [dateParts(a), dateParts(b)];
  for (let i = 0; i < 3; i += 1) {
    const [x, y] = [from[i], to[i]];
    if (x === undefined || y === undefined) return false;
    if (x !== y) return y < x;
  }
  return false;
}

/** The date or range of dates that opens `text`, and the words after it. */
function leadingDate(text: string): { from: string; when: string; rest: string } | null {
  const from = text.match(LEADING_DATE)?.[0];
  if (!from) return null;
  const end = text.slice(from.length).match(RANGE_END);
  // "1969 – 1200 people" and "2019 – 2500 people" open with a year and a count, not a range.
  const to = end && /\d/u.test(end[1] ?? '') ? end[1]! : undefined;
  const isRange = !!end && !(to && (runsBackward(from, to) || dateParts(to)[0]! >= 2200));
  const when = isRange ? from + end[0] : from;
  return {
    from,
    when,
    rest: text
      .slice(when.length)
      .replace(/^[\s,:;—–-]+/u, '')
      .trim(),
  };
}

/**
 * The stages of a process as a timeline's stations, when every one opens with
 * a date and the dates run forward; otherwise undefined.
 */
export function timelineItems(items: readonly ConceptItem[]): DatedItem[] | undefined {
  if (items.length < 2) return undefined;
  let last = '';
  const dated: DatedItem[] = [];
  for (const item of items) {
    const date = leadingDate(item.label || item.detail);
    if (!date || (last && runsBackward(last, date.from))) return undefined;
    last = date.from;
    const { when, rest } = date;
    dated.push(
      item.label ? { when, label: rest, detail: item.detail } : { when, label: '', detail: rest },
    );
  }
  return dated;
}

/** A matrix read from its four items: what its axes measure, and the items in reading order. */
export interface MatrixReading {
  /** What grows from left to right. */
  xAxis: string;
  /** What grows from bottom to top. */
  yAxis: string;
  /** The items top left, top right, bottom left, bottom right. */
  items: string[];
  /** Whether the items had to be moved to sit where their own words put them. */
  reordered: boolean;
}

/** "low effort", "a lot of effort", "high impact": a level and what it is a level of. */
const LEVEL =
  /\b(low|little|small|less|minimal|few|high|a lot of|lots of|much|more|big|large|great|major|significant)\s+([\p{L}][\p{L}-]*)/giu;
const LOW_LEVELS: ReadonlySet<string> = new Set([
  'low',
  'little',
  'small',
  'less',
  'minimal',
  'few',
]);

/**
 * Read a matrix's axes out of its own items. Four ideas that each say where
 * they stand on the same two measures ("Quick wins: low effort, high impact")
 * name the axes themselves, and say which panel each belongs in: low on the
 * horizontal axis is left, high on the vertical axis is top. The items are
 * returned in that order, so a panel is never drawn where its words say it
 * is not. `undefined` when the items do not place themselves: other than
 * four, no two shared measures, or two items claiming the same corner.
 */
export function readMatrixItems(items: readonly string[]): MatrixReading | undefined {
  if (items.length !== 4) return undefined;
  const read = items.map((item) => {
    const levels = new Map<string, boolean>();
    for (const match of item.matchAll(LEVEL))
      levels.set(match[2]!.toLowerCase(), !LOW_LEVELS.has(match[1]!.toLowerCase()));
    return levels;
  });
  const measures = [...read[0]!.keys()].filter((measure) =>
    read.every((levels) => levels.has(measure)),
  );
  if (measures.length !== 2) return undefined;
  const name = (measure: string) => `${measure[0]!.toUpperCase()}${measure.slice(1)}`;
  /** 0 top left, 1 top right, 2 bottom left, 3 bottom right. */
  const corner = (levels: Map<string, boolean>, x: string, y: string) =>
    (levels.get(y) ? 0 : 2) + (levels.get(x) ? 1 : 0);
  const [first, second] = measures as [string, string];
  for (const [x, y] of [
    [first, second],
    [second, first],
  ] as const) {
    const corners = read.map((levels) => corner(levels, x, y));
    if (new Set(corners).size !== 4) return undefined;
    // Written in reading order for these axes: nothing to move.
    if (corners.every((at, index) => at === index))
      return { xAxis: name(x), yAxis: name(y), items: [...items], reordered: false };
  }
  // Written in some other order: the measure named first runs along the foot.
  const placed: string[] = [];
  read.forEach((levels, index) => {
    placed[corner(levels, first, second)] = items[index]!;
  });
  return { xAxis: name(first), yAxis: name(second), items: placed, reordered: true };
}

/**
 * How a known pair of labels relates: `polarity` is a side in favour and a
 * side against, `change` runs from the first to the second, `contrast` is
 * only a difference.
 */
export type LabelRelation = 'polarity' | 'change' | 'contrast';

/** Label pairs that are opposites whatever surrounds them. */
const OPPOSITES: ReadonlyArray<readonly [left: RegExp, right: RegExp, LabelRelation]> = [
  [/^before$/iu, /^after$/iu, 'change'],
  [/^then$/iu, /^now$/iu, 'change'],
  [/^(?:the )?old(?: way)?$/iu, /^(?:the )?new(?: way)?$/iu, 'change'],
  [/^from$/iu, /^to$/iu, 'change'],
  [/^today$/iu, /^tomorrow$/iu, 'change'],
  [/^problems?$/iu, /^solutions?$/iu, 'change'],
  [/^causes?$/iu, /^effects?$/iu, 'change'],
  [/^inputs?$/iu, /^outputs?$/iu, 'change'],
  [/^pros?$/iu, /^cons?$/iu, 'polarity'],
  [/^advantages?$/iu, /^disadvantages?$/iu, 'polarity'],
  [/^strengths?$/iu, /^weakness(?:es)?$/iu, 'polarity'],
  [
    /^(?:benefits?|rewards?|gains?|upsides?)$/iu,
    /^(?:risks?|costs?|drawbacks?|losses|downsides?)$/iu,
    'polarity',
  ],
  [/^do(?:[’']?s)?$/iu, /^don[’']?ts?(?:[’']?s)?$/iu, 'polarity'],
  [/^for$/iu, /^against$/iu, 'polarity'],
  [/^(?:good|works?|what works)$/iu, /^(?:bad|avoid|what doesn[’']?t(?: work)?)$/iu, 'polarity'],
  [/^(?:in scope|included)$/iu, /^(?:out of scope|not included|excluded)$/iu, 'polarity'],
  [/^with$/iu, /^without$/iu, 'contrast'],
  [/^myth$/iu, /^(?:fact|reality|truth)$/iu, 'contrast'],
  [/^expectations?$/iu, /^reality$/iu, 'contrast'],
];

/** How two labels relate, and whether they were written the other way round. */
export interface LabelPair {
  relation: LabelRelation;
  /** `true` for "Cons" then "Pros". */
  reversed: boolean;
}

/** The relation of a known pair of opposite labels, in either order; `null` when they are not one. */
export function labelPair(a: string, b: string): LabelPair | null {
  const [x = '', y = ''] = [a, b].map((label) => label.trim().replace(/:$/u, ''));
  for (const [left, right, relation] of OPPOSITES) {
    if (left.test(x) && right.test(y)) return { relation, reversed: false };
    if (left.test(y) && right.test(x)) return { relation, reversed: true };
  }
  return null;
}
