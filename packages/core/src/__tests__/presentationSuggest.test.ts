/**
 * Wording a document's deck and saving it in the document, without the
 * designer (`suggestPresentationDesign`), and the rules it shares with the
 * designer: slides the author worded are never sent and keep their wording,
 * hidden slides stay hidden, and stopping keeps what was accepted.
 */
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../markdown/index.js';
import { markdownToDoc } from '../doc/markdownToDoc.js';
import { readPresentationHints } from '../transform/presentationHintsDoc.js';
import { writePresentationHints } from '../transform/presentationHintsSource.js';
import { createPresentationPlan } from '../transform/presentationPlanner.js';
import { presentationSections, withSlideHint } from '../transform/presentationHints.js';
import {
  presentationAuthoredSlides,
  presentationDesignToChange,
  presentationSuggestionContext,
  suggestPresentationDesign,
} from '../transform/presentationSuggest.js';
import {
  wordPresentationPlan,
  type PresentationModel,
  type PresentationModelRequest,
} from '../transform/presentationWording.js';

const DOCUMENT = [
  '# Growing tomatoes',
  '',
  'Tomatoes need warm soil and full sun. Plant them after the last frost.',
  '',
  '## Watering',
  '',
  'Water deeply twice a week. Keep the leaves dry to stop disease.',
  '',
  '## Harvest',
  '',
  'Pick the fruit when it is fully red. Store it at room temperature.',
  '',
].join('\n');

const current = (request: PresentationModelRequest) =>
  (JSON.parse(request.user) as { current: Record<string, unknown> }).current;

/** Answers each slide with its own points under a headline from its passage. */
function model(headline: (request: PresentationModelRequest) => string) {
  const slides: PresentationModelRequest[] = [];
  const answer: PresentationModel = async (request) => {
    if (request.kind === 'storyboard') return { text: '{}' };
    slides.push(request);
    return { text: JSON.stringify({ ...current(request), headline: headline(request) }) };
  };
  return { answer, slides };
}

const headlines = (source: string) =>
  readPresentationHints(markdownToDoc(parseMarkdown(source))).hints.blocks.flatMap(
    (block) => block.slides ?? [],
  );

describe('suggestPresentationDesign', () => {
  it('turns the style to Custom and saves each accepted slide as an AI summary', async () => {
    const { answer, slides } = model((request) =>
      String(current(request).headline).includes('Watering')
        ? 'Water deeply twice a week'
        : String(current(request).headline),
    );
    const result = await suggestPresentationDesign(DOCUMENT, answer, { density: 'section' });
    expect(result.error).toBeNull();
    expect(result.cancelled).toBe(false);
    expect(result.source).toMatch(/squisq-transform: dynamic-slides/u);
    expect(result.source).toMatch(/squisq-summary-density: section/u);
    expect(slides.length).toBe(result.refined + result.retained);
    expect(result.refined).toBeGreaterThan(0);
    const saved = headlines(result.source);
    expect(saved.every((slide) => slide.origin === 'ai')).toBe(true);
    expect(saved.map((slide) => slide.headline)).toContain('Water deeply twice a week');
    // The narrated text is not touched: summaries are accessory blocks.
    const before = createPresentationPlan(markdownToDoc(parseMarkdown(DOCUMENT))).sourceText;
    const after = createPresentationPlan(markdownToDoc(parseMarkdown(result.source))).sourceText;
    expect(after).toBe(before);
  });

  it('replaces AI wording on a second run, never wording the author wrote', async () => {
    const first = await suggestPresentationDesign(
      DOCUMENT,
      model(() => 'Grow tomatoes in sun').answer,
      {
        density: 'section',
      },
    );
    // The author words the Watering section's opening slide themselves.
    const doc = markdownToDoc(parseMarkdown(first.source));
    const { hints } = presentationDesignToChange(doc);
    const watering = presentationSections(doc).find((section) => section.heading === 'Watering')!;
    const authoredSource = writePresentationHints(
      first.source,
      withSlideHint(hints, watering.blockId, undefined, { headline: 'My own watering words' }),
    ).result;

    const second = model(() => 'Plant tomatoes after frost');
    const result = await suggestPresentationDesign(authoredSource, second.answer, {
      density: 'section',
    });
    expect(result.authored).toBe(1);
    // The author's slide is not asked about.
    expect(
      second.slides.some((request) => JSON.stringify(current(request)).includes('My own')),
    ).toBe(false);
    const saved = headlines(result.source);
    expect(saved.find((slide) => !slide.origin)?.headline).toBe('My own watering words');
    // What the deck shows: the author's words on their slide, the new AI
    // wording on every other one.
    const shownDoc = markdownToDoc(parseMarkdown(result.source));
    const shown = createPresentationPlan(shownDoc, readPresentationHints(shownDoc).hints).beats.map(
      (beat) => beat.headline,
    );
    expect(shown).toContain('My own watering words');
    expect(shown).not.toContain('Grow tomatoes in sun');
    expect(shown.filter((headline) => headline === 'Plant tomatoes after frost')).toHaveLength(
      result.refined,
    );
  });

  it('keeps a hidden slide hidden', async () => {
    const first = await suggestPresentationDesign(
      DOCUMENT,
      model(() => 'Grow tomatoes in sun').answer,
      {
        density: 'section',
      },
    );
    const doc = markdownToDoc(parseMarkdown(first.source));
    const { hints } = presentationDesignToChange(doc);
    const plan = createPresentationPlan(doc, hints);
    const context = presentationSuggestionContext(plan, presentationSections(doc), hints);
    const entries = [...context.designs.entries()];
    const [index, design] = entries[entries.length - 1];
    const block = hints.blocks.find((item) => item.slides?.includes(design))!;
    const hiddenSource = writePresentationHints(
      first.source,
      withSlideHint(hints, block.blockId, design.passage, { ...design, hidden: true }),
    ).result;
    const result = await suggestPresentationDesign(
      hiddenSource,
      model(() => 'Pick red fruit').answer,
      { density: 'section' },
    );
    const saved = headlines(result.source);
    expect(saved.filter((slide) => slide.hidden)).toHaveLength(1);
    expect(index).toBeGreaterThan(0);
  });

  it('keeps what was accepted when stopped', async () => {
    const controller = new AbortController();
    let answered = 0;
    const answer: PresentationModel = async (request) => {
      if (request.kind === 'storyboard') return { text: '{}' };
      if (++answered === 2) controller.abort();
      return { text: JSON.stringify({ ...current(request), headline: 'Tomatoes need warm soil' }) };
    };
    const result = await suggestPresentationDesign(DOCUMENT, answer, {
      density: 'section',
      signal: controller.signal,
    });
    expect(result.cancelled).toBe(true);
    expect(result.refined).toBeGreaterThanOrEqual(1);
    expect(headlines(result.source).length).toBe(result.refined);
  });

  it('counts the slides already left automatic when a request fails', async () => {
    let sent = 0;
    const answer: PresentationModel = async (request) => {
      if (request.kind === 'storyboard') return { text: '{}' };
      if (++sent > 4) throw new Error('model down');
      return { text: '{}' };
    };
    // Two replies are refused for each of the first two slides; the third request fails.
    expect(await suggestPresentationDesign(DOCUMENT, answer, { density: 'section' })).toMatchObject(
      { refined: 0, retained: 2, slides: 3, error: 'model down' },
    );
  });
});

describe('wordPresentationPlan skip', () => {
  it('sends no request and reports no outcome for a skipped slide', async () => {
    const doc = markdownToDoc(parseMarkdown(DOCUMENT));
    const plan = createPresentationPlan(doc);
    const { answer, slides } = model((request) => String(current(request).headline));
    const outcomes: number[] = [];
    await wordPresentationPlan(plan, answer, {
      skip: [0],
      onBeat: (index) => outcomes.push(index),
    });
    expect(slides.some((request) => request.index === 0)).toBe(false);
    expect(outcomes).not.toContain(0);
  });

  it('finds the slides the author worded', () => {
    const doc = markdownToDoc(parseMarkdown(DOCUMENT));
    const { hints } = presentationDesignToChange(doc);
    const sections = presentationSections(doc);
    const harvest = sections.find((section) => section.heading === 'Harvest')!;
    const worded = withSlideHint(hints, harvest.blockId, undefined, { headline: 'Mine' });
    const plan = createPresentationPlan(doc, worded);
    const authored = presentationAuthoredSlides(
      presentationSuggestionContext(plan, sections, worded),
      worded,
    );
    expect(authored).toHaveLength(1);
    expect(plan.beats[authored[0]!]!.sourceStart).toBeGreaterThanOrEqual(harvest.sourceStart);
  });
});
