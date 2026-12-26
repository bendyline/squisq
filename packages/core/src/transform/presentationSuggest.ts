/**
 * AI slide suggestions, saved as a document's slide designs.
 *
 * The Custom summary designer's "Suggest with AI" and a host's one-step
 * flows (DocBlocks' "Auto-create presentation video") share this: which
 * slides the author worded and the model is not asked about, how an accepted
 * suggestion becomes a `{[summary]}` design keyed to its passage, and the
 * rule that a slide the author worded keeps their wording while a hidden
 * slide stays hidden.
 *
 * {@link suggestPresentationDesign} is the whole run without the designer:
 * it turns the document's summary style to Custom, plans the deck from its
 * current text, words it through `wordPresentationPlan`, and writes the
 * accepted suggestions back with `writePresentationHints`.
 */

import { parseMarkdown } from '../markdown/parse.js';
import { setFrontmatterValues } from '../markdown/utils.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import type { Doc } from '../schemas/Doc.js';
import { isSummaryPresentationLayout } from '../schemas/PresentationLayouts.js';
import {
  presentationBeatExtras,
  type PresentationBeat,
  type PresentationPlan,
} from './presentationPlan.js';
import {
  DYNAMIC_PRESENTATION_STYLE,
  defaultPresentationHints,
  parsePresentationHints,
  presentationSections,
  presentationSlideKey,
  slideHintHasWording,
  usesDynamicPresentation,
  withPresentationDensity,
  withSlideHint,
  type PresentationDensity,
  type PresentationHints,
  type PresentationSlideHint,
} from './presentationHints.js';
import {
  presentationHintsForPlan,
  readPresentationHints,
  type PresentationHintIssue,
} from './presentationHintsDoc.js';
import { writePresentationHints } from './presentationHintsSource.js';
import {
  bindPresentationDesigns,
  createPresentationPlan,
  planPresentation,
  presentationSlideStarts,
  withSlideStarts,
  type PresentationDesignSection,
} from './presentationPlanner.js';
import {
  wordPresentationPlan,
  type PresentationModel,
  type WordPresentationOptions,
} from './presentationWording.js';

/** One AI suggestion as a slide design, or null when the design could not hold it. */
export function suggestedSlideHint(item: PresentationBeat): PresentationSlideHint | null {
  if (!isSummaryPresentationLayout(item.layout)) return null;
  const slide: PresentationSlideHint = {
    origin: 'ai',
    layout: item.layout,
    headline: item.headline,
    points: [...item.points],
    // A hub's centre and a matrix's axes are part of the suggestion.
    ...presentationBeatExtras(item.layout, item),
  };
  const valid = parsePresentationHints({
    ...defaultPresentationHints(),
    blocks: [{ blockId: 'x', slides: [slide] }],
  });
  return valid ? slide : null;
}

/** An accepted AI suggestion: the slide it is for, and its design. */
export interface PresentationSuggestion {
  blockId: string;
  /** The slide's passage key now. */
  passage: string;
  /** Where the slide begins in its section (`PresentationSlideHint.at`). */
  at?: number;
  /** The summary the slide has now, when it is keyed to an older passage. */
  replaces?: string;
  slide: PresentationSlideHint;
}

/**
 * Store accepted suggestions, each keyed to the passage it summarizes and the
 * place its slide begins, so it stays with that slide when the text changes.
 * A slide you worded yourself keeps your wording; a hidden slide stays hidden.
 */
export function withPresentationSuggestions(
  current: PresentationHints,
  suggestions: readonly PresentationSuggestion[],
): PresentationHints {
  let next = current;
  for (const { blockId, passage, at, replaces, slide } of suggestions) {
    const slides = next.blocks.find((block) => block.blockId === blockId)?.slides;
    const existing =
      slides?.find((entry) => entry.passage === passage) ??
      (replaces ? slides?.find((entry) => entry.passage === replaces) : undefined);
    if (existing && !existing.origin && slideHintHasWording(existing)) continue;
    // The slide's older summary gives way to the new one, keyed as it is now.
    if (existing && existing.passage !== passage)
      next = withSlideHint(next, blockId, existing.passage, null);
    next = withSlideHint(next, blockId, passage, {
      ...slide,
      ...(at !== undefined ? { at } : {}),
      ...(existing?.hidden ? { hidden: true as const } : {}),
    });
  }
  return next;
}

/** The section that holds `offset`. */
function sectionAt<T extends PresentationDesignSection>(
  sections: readonly T[],
  offset: number,
): T | undefined {
  return sections.find((item) => offset >= item.sourceStart && offset < item.sourceEnd);
}

/** What the suggestion helpers need to know about the deck as it is now. */
export interface PresentationSuggestionContext {
  plan: PresentationPlan;
  sections: readonly PresentationDesignSection[];
  /** Each slide's summary keyed to a passage (`bindPresentationDesigns(...).slides`). */
  designs: ReadonlyMap<number, PresentationSlideHint>;
  /** Where each slide begins in its section (`presentationSlideStarts`). */
  slideStarts: readonly (number | undefined)[];
}

/** The deck's suggestion context, from a plan and the design it was made with. */
export function presentationSuggestionContext(
  plan: PresentationPlan,
  sections: readonly PresentationDesignSection[],
  hints: PresentationHints,
): PresentationSuggestionContext {
  return {
    plan,
    sections,
    designs: bindPresentationDesigns(plan, sections, hints).slides,
    slideStarts: presentationSlideStarts(plan, sections),
  };
}

/**
 * The slide at `index` as an accepted suggestion, or null when the design
 * could not hold it (no section of its own, or wording past the limits).
 */
export function presentationSuggestionFor(
  context: PresentationSuggestionContext,
  index: number,
  item: PresentationBeat,
): PresentationSuggestion | null {
  const parent = sectionAt(context.sections, item.sourceStart);
  const slide = suggestedSlideHint(item);
  if (!parent || !slide) return null;
  // Keyed to the slide as it is now; the summary it had, keyed to an older
  // passage, gives way to it.
  const passage = presentationSlideKey(context.plan, index);
  const had = context.designs.get(index)?.passage;
  const at = context.slideStarts[index];
  return {
    blockId: parent.blockId,
    passage,
    ...(at !== undefined ? { at } : {}),
    ...(had !== undefined && had !== passage ? { replaces: had } : {}),
    slide,
  };
}

/**
 * The slides the author worded, by index: a slide whose summary is theirs,
 * or a section's opening slide that their keyless summary words. AI is not
 * asked about these; its suggestion would only be set aside.
 */
export function presentationAuthoredSlides(
  context: PresentationSuggestionContext,
  hints: PresentationHints,
): number[] {
  const { plan, sections, designs } = context;
  const openings = new Set<number>();
  const seen = new Set<string>();
  plan.beats.forEach((beat, index) => {
    if (beat.sectionTitle) return;
    const owner = sectionAt(sections, beat.sourceStart)?.blockId;
    if (owner === undefined || seen.has(owner)) return;
    seen.add(owner);
    openings.add(index);
  });
  return plan.beats.flatMap((beat, index) => {
    const bound = designs.get(index);
    if (bound && !bound.origin && slideHintHasWording(bound)) return [index];
    if (!openings.has(index)) return [];
    const owner = sectionAt(sections, beat.sourceStart)?.blockId;
    const keyless = hints.blocks
      .find((block) => block.blockId === owner)
      ?.slides?.find((slide) => slide.passage === undefined && !slide.origin);
    return keyless && slideHintHasWording(keyless) ? [index] : [];
  });
}

/**
 * The design a document holds now, ready to change: a design saved the old
 * way (the legacy JSON key) becomes summaries, keeping what still applies,
 * and summaries saved before they recorded where their slide begins learn it.
 */
export function presentationDesignToChange(doc: Doc): {
  hints: PresentationHints;
  converted: boolean;
} {
  const current = readPresentationHints(doc);
  let base = current.hints;
  // Slides are matched with the whole deck, even one too long to present.
  if (current.format === 'legacy') {
    let plan: PresentationPlan;
    try {
      plan = planPresentation(doc, current.hints).plan;
    } catch {
      // No deck (no text, or too much): what the sections themselves hold is kept.
      plan = { version: 1, sourceText: '', origin: 'automatic', beats: [] };
    }
    base = presentationHintsForPlan(doc, current.hints, plan);
  }
  try {
    base = withSlideStarts(planPresentation(doc, base).plan, presentationSections(doc), base);
  } catch {
    // No deck to match them with: they wait.
  }
  return { hints: base, converted: current.format === 'legacy' };
}

export interface SuggestPresentationDesignOptions extends Pick<
  WordPresentationOptions,
  'signal' | 'onProgress' | 'onBeat' | 'onAttempt'
> {
  /** The summary length to plan at; left out, the document's own. */
  density?: PresentationDensity;
}

export interface SuggestPresentationDesignResult {
  /** The document with the Custom style, the length, and every accepted suggestion. */
  source: string;
  /** Slides worded with the model's suggestion. */
  refined: number;
  /** Slides sent, or eligible, that kept their automatic wording. */
  retained: number;
  /** Slides the author worded, left as they are. */
  authored: number;
  /** Slides in the deck. */
  slides: number;
  /** The run was stopped; what was accepted before it is kept. */
  cancelled: boolean;
  /** A slide request failed; what was accepted before it is kept. */
  error: string | null;
  /** Designs that could not be written, and why. */
  rejected: PresentationHintIssue[];
}

/**
 * Word a document's deck with a model and save the result in the document.
 * The summary style becomes Custom (`squisq-transform: dynamic-slides`) and,
 * when asked, the length changes. AI wording replaces earlier AI wording; a
 * slide the author worded and a hidden slide are left as they are. Stopping
 * or a failed request keeps every suggestion accepted before it.
 */
export async function suggestPresentationDesign(
  source: string,
  model: PresentationModel,
  options: SuggestPresentationDesignOptions = {},
): Promise<SuggestPresentationDesignResult> {
  let styled = source;
  if (!usesDynamicPresentation(markdownToDoc(parseMarkdown(source)))) {
    // A legacy full plan belongs to another style; choosing one clears it.
    styled = setFrontmatterValues(source, {
      'squisq-presentation': null,
      'squisq-transform': DYNAMIC_PRESENTATION_STYLE,
      'transform-style': null,
    });
  }
  const doc = markdownToDoc(parseMarkdown(styled));
  let { hints } = presentationDesignToChange(doc);
  if (options.density && options.density !== hints.density)
    hints = withPresentationDensity(hints, options.density);
  const plan = createPresentationPlan(doc, hints);
  const context = presentationSuggestionContext(plan, presentationSections(doc), hints);
  const authored = presentationAuthoredSlides(context, hints);

  const suggestions: PresentationSuggestion[] = [];
  let retained = 0;
  let cancelled = false;
  let error: string | null = null;
  try {
    await wordPresentationPlan(plan, model, {
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      ...(options.onAttempt ? { onAttempt: options.onAttempt } : {}),
      skip: authored,
      onBeat: (index, item) => {
        const suggestion = item && presentationSuggestionFor(context, index, item);
        if (suggestion) suggestions.push(suggestion);
        else retained++;
        options.onBeat?.(index, item);
      },
    });
  } catch (cause: unknown) {
    if (options.signal?.aborted) cancelled = true;
    else error = cause instanceof Error ? cause.message : String(cause);
  }
  const written = writePresentationHints(styled, withPresentationSuggestions(hints, suggestions));
  return {
    source: written.result,
    refined: suggestions.length,
    retained,
    authored: authored.length,
    slides: plan.beats.length,
    cancelled,
    error,
    rejected: written.rejected,
  };
}
