/** A bounded presentation is a visual overlay on the canonical spoken script.
 * It is made when it is needed and not saved; documents from older apps can
 * still hold one in frontmatter. Layout choices never replace the source prose
 * or store seconds.
 */
import { matchNumberHighlight, type NumberHighlightMatch } from '../recommend/numberHighlight.js';
import {
  conceptItemCount,
  conceptItemsProblem,
  conceptTemplate,
} from '../doc/templates/conceptSpecs.js';
import { ownEntry } from '../doc/utils/ownEntry.js';

import {
  PRESENTATION_LAYOUTS,
  AUTHORED_PRESENTATION_LAYOUT,
  FEATURE_PRESENTATION_LAYOUT,
  isSummaryPresentationLayout,
  type PresentationLayout,
  type PresentationBeatLayout,
} from '../schemas/PresentationLayouts.js';

export {
  PRESENTATION_LAYOUTS,
  PRESENTATION_BEAT_LAYOUTS,
  AUTHORED_PRESENTATION_LAYOUT,
  FEATURE_PRESENTATION_LAYOUT,
  isPresentationBeatLayout,
  isSummaryPresentationLayout,
  type PresentationLayout,
  type PresentationBeatLayout,
} from '../schemas/PresentationLayouts.js';

/**
 * Whether a beat is a slide of the deck: not hidden, and not a block shown on
 * the slide of the section before it (`feature`).
 */
export function presentationBeatIsSlide(
  beat: Pick<PresentationBeat, 'layout' | 'hidden'>,
): boolean {
  return !beat.hidden && beat.layout !== FEATURE_PRESENTATION_LAYOUT;
}

/**
 * Whether a beat is a shown summary — what the designer words and an AI is
 * asked about: a slide whose layout summarizes its passage (not a section
 * shown as authored, not one shown on another slide, and not a section's
 * title slide, which shows its heading).
 */
export function presentationBeatIsWorded(
  beat: Pick<PresentationBeat, 'layout' | 'hidden' | 'sectionTitle'>,
): boolean {
  return !beat.hidden && !beat.sectionTitle && isSummaryPresentationLayout(beat.layout);
}

/**
 * The passage a slide's design (a `{[summary passage=…]}` block) is keyed to:
 * the slide's own passage, except for the slide after a section's title
 * slide. That one stands for the heading too, as it does in a deck without
 * title slides, so its wording, AI suggestion and hiding hold whether title
 * slides are on or off.
 */
export function presentationSlidePassage(
  plan: Pick<PresentationPlan, 'sourceText' | 'beats'>,
  index: number,
): string {
  const beat = plan.beats[index]!;
  const before = plan.beats[index - 1];
  const start = before?.sectionTitle && !beat.sectionTitle ? before.sourceStart : beat.sourceStart;
  return plan.sourceText.slice(start, beat.sourceEnd);
}

export const PRESENTATION_KEY = 'squisq-presentation';
/** The longest headline a big statement shows; longer ones need a smaller layout. */
const EMPHASIS_CHARACTERS = 60;
const spaced = (text: string) => text.replace(/\s+/gu, ' ').trim();
/** The prominent number a key-number slide shows, and the line that states it. */
export function presentationStat(
  headline: string,
  points: readonly string[],
): { match: NumberHighlightMatch; line: string; index: number } | null {
  for (const [index, line] of [headline, ...points].entries()) {
    const match = matchNumberHighlight(line);
    if (match) return { match, line, index: index - 1 };
  }
  return null;
}
/** Whether a summary can fill a layout: the items a drawn layout takes
 * (`conceptItemsProblem`: three stages for a cycle, a figure in every key
 * number, four ideas for a matrix…); enough points for a list, steps or a
 * comparison; a prominent number for a key number; a short headline for a big
 * statement; and, for a quote, a headline found word for word in `passage`,
 * the source text the slide summarizes. An image slide also needs a picture,
 * which callers check. */
export function presentationLayoutFits(
  layout: PresentationLayout,
  headline: string,
  points: readonly string[],
  passage: string,
): boolean {
  return presentationLayoutProblem(layout, headline, points, passage) === undefined;
}
/** Why a summary cannot fill a layout, as a sentence its author can act on
 * (a person reading a designer's help, a model reading a correction), or
 * `undefined` when it can. */
export function presentationLayoutProblem(
  layout: PresentationLayout,
  headline: string,
  points: readonly string[],
  passage: string,
): string | undefined {
  // A layout that draws its points takes what its template takes.
  const concept = conceptTemplate(layout);
  if (concept) return conceptItemsProblem(concept, points, { max: PRESENTATION_LIMITS.points });
  switch (layout) {
    case 'list':
    case 'steps':
      return points.length >= 2
        ? undefined
        : `${layout} takes at least 2 points and this has ${points.length}`;
    case 'comparison':
      return points.length === 2
        ? undefined
        : `comparison takes exactly 2 points and this has ${points.length}`;
    case 'definition':
      return points.length >= 1 ? undefined : 'definition takes a point that defines its headline';
    case 'stat':
      return presentationStat(headline, points) !== null
        ? undefined
        : 'stat shows a prominent figure, such as 40% or $3 million, and neither the headline nor a point states one';
    case 'emphasis':
      return headline.length <= EMPHASIS_CHARACTERS
        ? undefined
        : `emphasis takes a headline of at most ${EMPHASIS_CHARACTERS} characters`;
    case 'quote':
      return spaced(passage).includes(spaced(headline))
        ? undefined
        : 'quote takes a headline copied word for word from the passage';
    default:
      return undefined;
  }
}
/** What a slide must have for a layout to apply, as a designer's help says it
 * ("at least 2 points", "exactly 4 points"), or `undefined` when any slide
 * will do. It states what `presentationLayoutProblem` checks, so a picker's
 * help and the plan agree. `points` names a slide's points in the host's own
 * word ("highlights"). */
export function presentationLayoutNeeds(
  layout: PresentationLayout,
  wording: { points?: string } = {},
): string | undefined {
  const points = wording.points ?? 'points';
  const concept = conceptTemplate(layout);
  if (concept) {
    const count = `${conceptItemCount(concept, { max: PRESENTATION_LIMITS.points })} ${points}`;
    if (concept === 'stats') return `${count}, each stating a figure`;
    if (concept === 'venn') return `${count}, one of them labelled "Both:"`;
    return count;
  }
  switch (layout) {
    case 'list':
    case 'steps':
      return `at least 2 ${points}`;
    case 'comparison':
      return `exactly 2 ${points}`;
    case 'definition':
      return `one or more ${points}, defining the headline`;
    case 'stat':
      return 'a prominent figure, such as 40% or $3 million';
    case 'emphasis':
      return `a headline of ${EMPHASIS_CHARACTERS} characters or fewer`;
    case 'quote':
      return 'a sentence of 110 characters or fewer to quote';
    case 'image':
      return 'a picture';
    default:
      return undefined;
  }
}
export interface PresentationBeat {
  id: string;
  sourceStart: number;
  sourceEnd: number;
  layout: PresentationBeatLayout;
  headline: string;
  points: string[];
  imageSrc?: string;
  /**
   * The section's features shown beside this slide's text (`presentationMedia`):
   * tables, pictures, videos, diagrams and whole blocks.
   */
  media?: string[];
  /** Left out of the deck; the slide shown before it stays on screen instead. */
  hidden?: true;
  /**
   * A section's title slide (`PresentationHints.sectionTitles`): a `divider`
   * that shows the section's heading while it is read. Not a summary, so it
   * is never worded, and it carries none of the section's features.
   */
  sectionTitle?: true;
  /** A hub only: the one to three words its ideas share, written inside it. */
  center?: string;
  /** A matrix only: what grows from left to right, named along the foot. */
  xAxis?: string;
  /** A matrix only: what grows from bottom to top, named up the side. */
  yAxis?: string;
}
/** What a layout draws beyond its headline and points. */
export type PresentationBeatExtras = Pick<PresentationBeat, 'center' | 'xAxis' | 'yAxis'>;
const BEAT_EXTRAS = ['center', 'xAxis', 'yAxis'] as const;
/** The extras each layout draws: a hub's centre, a matrix's axes. */
const LAYOUT_EXTRAS: Readonly<Record<string, readonly (typeof BEAT_EXTRAS)[number][]>> = {
  hub: ['center'],
  matrix: ['xAxis', 'yAxis'],
};
/** The extras of `source` that `layout` draws, trimmed; ones it does not draw,
 * empty ones and ones too long to set are left out. Read loosely, so a model's
 * reply and a saved beat pass through the same door. */
export function presentationBeatExtras(layout: string, source: unknown): PresentationBeatExtras {
  const extras: PresentationBeatExtras = {};
  if (!record(source)) return extras;
  for (const key of ownEntry(LAYOUT_EXTRAS, layout) ?? []) {
    const value = source[key];
    const clean = typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
    if (clean && text(clean, PRESENTATION_LIMITS.extraCharacters)) extras[key] = clean;
  }
  return extras;
}
/** A section of the source as the planner divided it: where it lies, and its heading. */
export interface PresentationPlanSection {
  sourceStart: number;
  sourceEnd: number;
  heading?: string;
}
export interface PresentationPlan {
  version: 1;
  sourceText: string;
  origin: 'automatic' | 'ai';
  beats: PresentationBeat[];
  /**
   * The document's sections, when the plan was just made from it. A model
   * wording a slide is told the heading of the section it belongs to and
   * which of the section's slides it is, so a later slide gets a headline of
   * its own rather than the section's title again. Context for wording only:
   * a saved plan (`serializePresentationPlan`) leaves it out, and a plan
   * without it is worded without section context.
   */
  sections?: PresentationPlanSection[];
}
export const PRESENTATION_LIMITS = {
  sourceCharacters: 40_000,
  /**
   * The most slides a deck holds. Ordinary prose at the source limit makes
   * 200–260 sentence-by-sentence slides, so every length fits a document the
   * source limit allows. A deck of very short sentences or sections can still
   * pass it; the planner then names a density that fits.
   */
  beats: 300,
  /** The source text plus 1,500 characters for each slide. */
  serializedCharacters: 490_000,
  mediaPerBeat: 4,
  /** The most points a summary slide holds. */
  points: 4,
  /** The longest a slide's headline may be. */
  headline: 110,
  /** The longest one of a slide's points may be. */
  point: 180,
  /** The longest a hub's centre or a matrix's axis name may be. */
  extraCharacters: 40,
} as const;
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function keys(
  value: Record<string, unknown>,
  required: string[],
  optional: string[] = [],
): boolean {
  return (
    required.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key))
  );
}
function text(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= max &&
    !Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 && code !== 9 && code !== 10 && code !== 13;
    })
  );
}
export function parsePresentationPlan(input: unknown): PresentationPlan | null {
  let value = input;
  if (typeof value === 'string') {
    if (value.length > PRESENTATION_LIMITS.serializedCharacters) return null;
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (
    !record(value) ||
    !keys(value, ['version', 'sourceText', 'origin', 'beats'], ['sections']) ||
    value.version !== 1 ||
    !text(value.sourceText, PRESENTATION_LIMITS.sourceCharacters) ||
    typeof value.origin !== 'string' ||
    !['automatic', 'ai'].includes(value.origin) ||
    !Array.isArray(value.beats) ||
    !value.beats.length ||
    value.beats.length > PRESENTATION_LIMITS.beats
  )
    return null;
  const beats: PresentationBeat[] = [];
  const ids = new Set<string>();
  let end = 0;
  for (const beat of value.beats) {
    if (
      !record(beat) ||
      !keys(
        beat,
        ['id', 'sourceStart', 'sourceEnd', 'layout', 'headline', 'points'],
        ['imageSrc', 'media', 'hidden', 'sectionTitle', ...BEAT_EXTRAS],
      ) ||
      ('hidden' in beat && beat.hidden !== true) ||
      // A title slide shows its heading alone, as a section break.
      ('sectionTitle' in beat &&
        (beat.sectionTitle !== true ||
          beat.layout !== 'divider' ||
          !Array.isArray(beat.points) ||
          beat.points.length > 0 ||
          'media' in beat)) ||
      !text(beat.id, 80) ||
      ids.has(beat.id) ||
      !Number.isInteger(beat.sourceStart) ||
      !Number.isInteger(beat.sourceEnd) ||
      typeof beat.sourceStart !== 'number' ||
      typeof beat.sourceEnd !== 'number' ||
      beat.sourceStart < end ||
      beat.sourceEnd <= beat.sourceStart ||
      beat.sourceEnd > value.sourceText.length ||
      value.sourceText.slice(end, beat.sourceStart).trim() ||
      !text(beat.headline, 110) ||
      !Array.isArray(beat.points) ||
      beat.points.length > PRESENTATION_LIMITS.points ||
      !beat.points.every((point) => text(point, 180))
    )
      return null;
    // An extra is saved only on the layout that draws it, as it will be set.
    const extras = presentationBeatExtras(String(beat.layout), beat);
    if (BEAT_EXTRAS.some((key) => key in beat && beat[key] !== extras[key])) return null;
    if (beat.layout === AUTHORED_PRESENTATION_LAYOUT) {
      // The section's block carries its own words, pictures and media.
      if (beat.points.length || 'media' in beat) return null;
    } else if (beat.layout === FEATURE_PRESENTATION_LAYOUT) {
      // Shown on the slide before it: no slide of its own to word, hide or
      // carry anything, and there must be a slide before it.
      if (beat.points.length || 'media' in beat || 'hidden' in beat || !beats.length) return null;
    } else if (
      !PRESENTATION_LAYOUTS.includes(beat.layout as PresentationLayout) ||
      !presentationLayoutFits(
        beat.layout as PresentationLayout,
        beat.headline,
        beat.points as string[],
        value.sourceText.slice(beat.sourceStart, beat.sourceEnd),
      )
    )
      return null;
    if (beat.layout === 'image' ? !text(beat.imageSrc, 2048) : 'imageSrc' in beat) return null;
    if (
      'media' in beat &&
      (!Array.isArray(beat.media) ||
        !beat.media.length ||
        beat.media.length > PRESENTATION_LIMITS.mediaPerBeat ||
        new Set(beat.media).size !== beat.media.length ||
        !beat.media.every((ref) => text(ref, 1100)))
    )
      return null;
    ids.add(beat.id);
    end = beat.sourceEnd;
    beats.push({
      id: beat.id,
      sourceStart: beat.sourceStart,
      sourceEnd: beat.sourceEnd,
      layout: beat.layout as PresentationBeatLayout,
      headline: beat.headline,
      points: [...beat.points] as string[],
      ...(beat.layout === 'image' ? { imageSrc: beat.imageSrc as string } : {}),
      ...('media' in beat ? { media: [...(beat.media as string[])] } : {}),
      ...(beat.hidden === true ? { hidden: true as const } : {}),
      ...(beat.sectionTitle === true ? { sectionTitle: true as const } : {}),
      ...extras,
    });
  }
  if (value.sourceText.slice(end).trim()) return null;
  const sections = planSections(value.sections, value.sourceText.length);
  return {
    version: 1,
    sourceText: value.sourceText,
    origin: value.origin as PresentationPlan['origin'],
    beats,
    ...(sections ? { sections } : {}),
  };
}
/**
 * A plan's sections as given, or undefined when there are none or any is
 * malformed: they are only context for wording, so a bad list is dropped
 * rather than costing the plan.
 */
function planSections(input: unknown, length: number): PresentationPlanSection[] | undefined {
  if (!Array.isArray(input) || !input.length) return undefined;
  const sections: PresentationPlanSection[] = [];
  for (const item of input) {
    if (
      !record(item) ||
      !keys(item, ['sourceStart', 'sourceEnd'], ['heading']) ||
      !Number.isInteger(item.sourceStart) ||
      !Number.isInteger(item.sourceEnd) ||
      (item.sourceStart as number) < 0 ||
      (item.sourceEnd as number) <= (item.sourceStart as number) ||
      (item.sourceEnd as number) > length ||
      ('heading' in item && !text(item.heading, 1000))
    )
      return undefined;
    sections.push({
      sourceStart: item.sourceStart as number,
      sourceEnd: item.sourceEnd as number,
      ...('heading' in item ? { heading: item.heading as string } : {}),
    });
  }
  return sections;
}
export function serializePresentationPlan(plan: PresentationPlan): string {
  const parsed = parsePresentationPlan(plan);
  if (!parsed) throw new Error('The presentation plan is invalid.');
  // Sections are context for wording a plan just made; a saved plan leaves them out.
  const { sections: _sections, ...saved } = parsed;
  const result = JSON.stringify(saved);
  if (result.length > PRESENTATION_LIMITS.serializedCharacters)
    throw new Error('The presentation plan is too large.');
  return result;
}
