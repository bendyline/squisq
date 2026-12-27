/** Compiles visual beats against the current take, leaving prose and media intact.
 * Seconds come from resolved narration bookmarks (or explicit reading estimates
 * without narration), never from generated display wording or model output.
 */
import { createPresentationPlan } from './presentationPlanner.js';
import { usesDynamicPresentation } from './presentationHints.js';
import { readPresentationHints } from './presentationHintsDoc.js';
import type { Block, Doc } from '../schemas/Doc.js';
import type { TemplateBlock } from '../schemas/BlockTemplates.js';
import { buildNarrationScript } from '../narration/script.js';
import { flattenRenderableBlocks, getPinnedBlockMeta } from '../doc/markdownToDoc.js';
import { narrationOfSections, onRecordingClock, recordedSegments } from '../doc/recordingClock.js';
import { extractDocImages } from './blockAnalyzer.js';
import { collectPresentationMedia, presentationMediaNode } from './presentationMedia.js';
import type { MarkdownBlockNode } from '../markdown/types.js';
import type { MediaClip } from '../schemas/Media.js';
import { isContainerTemplate } from '../doc/templates/templateNames.js';
import { pruneAccessoryBlocks } from '../doc/accessoryBlocks.js';
import { sectionClipsOnSlide } from './sectionClips.js';
import { conceptBuildStepTexts } from '../doc/templates/conceptBlocks.js';
import { extractConceptItems } from '../doc/templateInputs.js';
import {
  conceptRevealTiming,
  conceptTemplate,
  matchPointsToSentences,
  type ConceptTemplate,
} from './conceptReveal.js';
import { wordTimeAt } from '../timing/wordTiming.js';
import {
  AUTHORED_PRESENTATION_LAYOUT,
  FEATURE_PRESENTATION_LAYOUT,
  isSummaryPresentationLayout,
  presentationBeatIsSlide,
  PRESENTATION_KEY,
  parsePresentationPlan,
  presentationStat,
  type PresentationBeat,
  type PresentationLayout,
  type PresentationPlan,
} from './presentationPlan.js';

/** Text that ends a sentence as written, with any quote or bracket that closes after it. */
const ENDS_SENTENCE = /[.!?…。！？।॥؟۔]["'”’»」』）)\]]*$/u;

/** The least time a section's title slide is on screen, when the deck has it to give. */
const SECTION_TITLE_SECONDS = 2;

/** A file the recorder made, by its format or its name, or one named for the voice in it. */
const TAKE_FILE = /\.web[am](?:$|[?#])|(?:^|[^a-z])(?:audio-\d{8}|narrat|recording|speech|voice)/iu;

/**
 * Whether a document-spanning clip is a narration, which slides must follow:
 * the recorder writes a full-frame video or an audio take. A soundtrack or a
 * free-running picture-in-picture video plays under any deck.
 */
const isNarrationTake = (clip: MediaClip): boolean =>
  clip.anchor === 'document' &&
  (clip.kind === 'video' ? clip.placement === 'overlay' : TAKE_FILE.test(clip.src));

export function compilePresentationPlan(doc: Doc, plan: PresentationPlan): Doc {
  const checked = parsePresentationPlan(plan);
  if (!checked) throw new Error('The saved presentation is invalid. Make the presentation again.');
  const script = buildNarrationScript(doc);
  if (script.sourceText !== checked.sourceText)
    throw new Error('The document text has changed. Make the presentation again to match it.');
  if (!doc.presentationNarration && doc.documentMedia?.some(isNarrationTake))
    throw new Error(
      'Narration timings are unavailable. Restore the timing file or generate narration again.',
    );
  const narration =
    doc.presentationNarration ??
    (recordedSegments(doc).length ? narrationOfSections(onRecordingClock(doc)) : undefined);
  if (narration && narration.sourceText !== checked.sourceText)
    throw new Error(
      'The narration no longer matches the document. Record or generate narration again before presenting.',
    );
  // A single take has one clock, which pinned times would break; sections
  // recorded one by one are laid out with their pins already.
  if (
    narration?.src &&
    flattenRenderableBlocks(doc.blocks).some((block) => {
      const pin = getPinnedBlockMeta(block);
      return pin.duration !== undefined || pin.startTime !== undefined;
    })
  )
    throw new Error(
      'Remove manually pinned slide times before fitting a presentation to narration.',
    );
  // Accessory blocks (summaries) shape the deck but are never in it: their
  // pictures are not the document's, and a section drawn as authored
  // carries only its real children.
  const contentBlocks = pruneAccessoryBlocks(doc.blocks);
  const images = new Set(extractDocImages(contentBlocks).map((image) => image.src));
  if (checked.beats.some((beat) => beat.imageSrc && !images.has(beat.imageSrc)))
    throw new Error(
      'A presentation image is no longer in the document. Make the presentation again.',
    );
  // Sections shown on the slide before them, as the plan placed them.
  const sectionAtOffset = (offset: number) =>
    script.blocks.find((block) => offset >= block.charStart && offset < block.charEnd);
  const rollupIds = new Set(
    checked.beats.flatMap((beat) =>
      beat.layout === FEATURE_PRESENTATION_LAYOUT
        ? [sectionAtOffset(beat.sourceStart)?.blockId ?? '']
        : [],
    ),
  );
  const media = new Map(
    [
      ...collectPresentationMedia(
        doc,
        script.blocks.map((block) => block.blockId),
        rollupIds,
      ).values(),
    ]
      .flat()
      .map((item) => [item.ref, item]),
  );
  // Each must ride on a slide of the deck.
  const carried = new Set(
    checked.beats.flatMap((beat) => (presentationBeatIsSlide(beat) ? (beat.media ?? []) : [])),
  );
  for (const item of media.values()) {
    if (item.kind === 'block' && !carried.has(item.ref))
      throw new Error(
        'A block shown on the slide before it has no slide to ride on. Make the presentation again.',
      );
  }
  if (checked.beats.some((beat) => beat.media?.some((ref) => !media.has(ref))))
    throw new Error(
      'A presentation table, picture, video or diagram is no longer in the document. Make the presentation again.',
    );
  const duration = narration
    ? narration.startTime + narration.duration
    : Math.max(4, script.tokens.length / 2.5);
  const bookmarks = (narration?.bookmarks ?? [])
    .filter(
      (word) =>
        Number.isFinite(word.time) &&
        word.time >= 0 &&
        word.time <= duration &&
        Number.isInteger(word.charOffset) &&
        word.charOffset >= 0 &&
        word.charOffset < script.sourceText.length,
    )
    .sort((a, b) => a.charOffset - b.charOffset);
  // Slides the presenter showed while recording start where they were shown.
  // Between two marks (a slide the plan added since), time runs with the text.
  const marks = (narration?.slides ?? []).filter(
    (mark) =>
      Number.isFinite(mark.time) &&
      mark.time >= 0 &&
      mark.time <= duration &&
      Number.isInteger(mark.charOffset) &&
      mark.charOffset >= 0 &&
      mark.charOffset < script.sourceText.length,
  );
  const tokensBefore = (offset: number) =>
    script.tokens.filter((token) => token.charOffset < offset).length;
  const markedTime = (offset: number): number | undefined => {
    if (!narration || !marks.length) return undefined;
    const exact = marks.find((mark) => mark.charOffset === offset);
    if (exact) return exact.time;
    if (bookmarks.length) return undefined;
    const anchors = [
      { charOffset: 0, time: narration.startTime },
      ...[...marks].sort((a, b) => a.charOffset - b.charOffset),
      { charOffset: script.sourceText.length, time: duration },
    ];
    const after = anchors.findIndex((anchor) => anchor.charOffset > offset);
    const from = anchors[Math.max(0, after - 1)]!;
    const to = anchors[after] ?? from;
    const span = tokensBefore(to.charOffset) - tokensBefore(from.charOffset);
    const share = span > 0 ? (tokensBefore(offset) - tokensBefore(from.charOffset)) / span : 0;
    return from.time + share * Math.max(0, to.time - from.time);
  };
  /** When the narration reaches a script offset. */
  const timeAt = (offset: number): number => {
    const marked = markedTime(offset);
    if (marked !== undefined) return marked;
    // Match the first spoken token in this span; clipped-away spans collapse.
    if (narration && bookmarks.length) return wordTimeAt(bookmarks, offset, 'next') ?? duration;
    return (
      (narration?.startTime ?? 0) +
      (tokensBefore(offset) / Math.max(1, script.tokens.length)) * (narration?.duration ?? duration)
    );
  };
  let previous = 0;
  const starts = checked.beats.map((beat, index) => {
    if (!index) return 0;
    previous = Math.min(duration, Math.max(previous, timeAt(beat.sourceStart)));
    return previous;
  });
  // A section's title slide is on screen while its heading is read, which
  // can take a fraction of a second ("Summary"). It stays up long enough to
  // read: the slide after it starts a little into its own passage, never past
  // the middle of it, and never other than where the presenter showed it.
  checked.beats.forEach((beat, index) => {
    const next = checked.beats[index + 1];
    if (!beat.sectionTitle || beat.hidden || !next) return;
    if (marks.some((mark) => mark.charOffset === next.sourceStart)) return;
    const after = starts[index + 2] ?? duration;
    starts[index + 1] = Math.max(
      starts[index + 1]!,
      Math.min(starts[index]! + SECTION_TITLE_SECONDS, (starts[index + 1]! + after) / 2),
    );
  });
  const authoredBlocks = flattenRenderableBlocks(contentBlocks);
  // A legacy design could set a section's builds; a section's own `build=`
  // setting does that now.
  const read = readPresentationHints(doc);
  const buildHints = read.format === 'legacy' ? read.hints : undefined;
  const sourceOf = (beat: PresentationBeat) =>
    script.blocks.find(
      (block) => beat.sourceStart >= block.charStart && beat.sourceStart < block.charEnd,
    );
  // A section's timed clips (music beds, cut-ins) start on its first slide and
  // stop where the section ends, as they did on the section itself.
  const sectionEnds = new Map<string, number>();
  checked.beats.forEach((beat, index) => {
    const section = sourceOf(beat)?.blockId;
    if (section) sectionEnds.set(section, starts[index + 1] ?? duration);
  });
  // A hidden slide is left out of the deck, and so is a section shown on the
  // slide before it. The narration still speaks its passage, so the shown
  // slide before it stays on screen (at the very start, the first shown slide
  // opens the deck instead).
  const shown = checked.beats.flatMap((beat, index) =>
    presentationBeatIsSlide(beat) ? [index] : [],
  );
  if (!shown.length) throw new Error('Every slide is hidden. Show at least one slide.');
  const windows = shown
    .map((index, position) => ({
      index,
      start: position ? starts[index]! : 0,
      end: position + 1 < shown.length ? starts[shown[position + 1]!]! : duration,
    }))
    .filter((window) => window.end > window.start);
  /** The shown slide on screen at `time`. */
  const onScreen = (time: number) =>
    windows.reduce((found, window) => (window.start <= time ? window : found), windows[0]!);
  // A section's clips go on whichever slide is on screen when the section begins.
  const clipsPlaced = new Set<string>();
  const sectionClips = new Map<number, MediaClip[]>();
  checked.beats.forEach((beat, index) => {
    const start = starts[index]!;
    const end = starts[index + 1] ?? duration;
    const source = sourceOf(beat);
    if (end <= start || !source || clipsPlaced.has(source.blockId) || !windows.length) return;
    clipsPlaced.add(source.blockId);
    const sectionEnd = sectionEnds.get(source.blockId) ?? end;
    const host = onScreen(start);
    const clips = sectionClipsOnSlide(
      authoredBlocks.find((block) => block.id === source.blockId)?.media ?? [],
      { start, end: sectionEnd },
      host.start,
    );
    sectionClips.set(host.index, [...(sectionClips.get(host.index) ?? []), ...clips]);
  });
  const mediaStarts = new Map<string, number>();
  const blocks: Block[] = [];
  for (const { index, start, end } of windows) {
    const beat = checked.beats[index]!;
    const source = sourceOf(beat);
    const build =
      buildHints?.blocks.find((hint) => hint.blockId === source?.blockId)?.build ??
      authoredBlocks.find((block) => block.id === source?.blockId)?.build;
    const contents = (beat.media ?? []).flatMap((ref): MarkdownBlockNode[] => {
      const item = media.get(ref)!;
      if (item.kind === 'block') return [];
      const first = mediaStarts.get(ref) ?? start;
      mediaStarts.set(ref, first);
      const node = presentationMediaNode(item, start - first);
      return node ? [node] : [];
    });
    // Whole blocks this slide carries (a chart shown on the slide before it),
    // as authored, held still: their own builds and media stay behind.
    const featureBlocks = (beat.media ?? []).flatMap((ref): Block[] => {
      const item = media.get(ref)!;
      if (item.kind !== 'block') return [];
      const authoredBlock =
        authoredBlocks.find((block) => block.id === item.block.id) ?? item.block;
      const {
        children,
        media: _media,
        build: _build,
        buildTiming: _buildTiming,
        buildSource: _buildSource,
        slideLayout: _slideLayout,
        supportingSlides: _supportingSlides,
        slideCount: _slideCount,
        featureBlocks: _nested,
        ...own
      } = authoredBlock;
      return [
        {
          ...own,
          ...(children && isContainerTemplate(authoredBlock.template) ? { children } : {}),
          startTime: start,
          duration: end - start,
        },
      ];
    });
    const authored = authoredBlocks.find((block) => block.id === source?.blockId);
    const clips = sectionClips.get(index) ?? [];
    const base = {
      ...(build ? { build } : {}),
      ...(contents.length ? { contents } : {}),
      ...(featureBlocks.length ? { featureBlocks } : {}),
      ...(clips.length ? { media: clips } : {}),
      id: beat.id,
      duration: end - start,
      startTime: start,
      audioSegment: 0,
      sourceStartTime: start,
      sourceDuration: end - start,
      timelineLocked: true,
      sourceBlockId: source?.blockId,
      sourceCharOffset: beat.sourceStart,
      transition: { type: 'fade' as const, duration: Math.min(0.3, (end - start) / 5) },
    };
    if (beat.layout === AUTHORED_PRESENTATION_LAYOUT) {
      if (!authored) throw new Error('A section shown as authored is no longer in the document.');
      // Nested sections get their own slides; only a container template (a
      // diagram or drawing) draws its children itself.
      const { children, media: _media, ...own } = authored;
      // A drawn list (a process, a cycle, key numbers) reveals its items as
      // the narration reaches each one, like the summary slides that draw.
      const drawn = conceptTemplate(authored.template ?? '');
      // The items as the block draws them: a list turned over for its drawing
      // (layers from the outside in) carries that order in its own data.
      const given = (authored.templateData as { items?: unknown } | undefined)?.items;
      const items =
        drawn && !build
          ? Array.isArray(given)
            ? given.map((item) => String(item ?? ''))
            : extractConceptItems(authored.contents)
          : [];
      blocks.push({
        ...own,
        ...base,
        ...(children && isContainerTemplate(authored.template) ? { children } : {}),
        transition: authored.transition ?? base.transition,
        ...(drawn && items.length
          ? conceptReveal(drawn, { ...beat, points: items }, start, end, script.sourceText, timeAt)
          : {}),
      });
      continue;
    }
    const layout = beat.layout;
    if (!isSummaryPresentationLayout(layout))
      throw new Error('A block shown on another slide has no slide of its own.');
    // A table, or a whole block, takes the slide's width beneath its words.
    const table =
      layout !== 'image' &&
      (beat.media ?? []).some((ref) => {
        const kind = media.get(ref)!.kind;
        return kind === 'table' || kind === 'block';
      });
    const block: TemplateBlock = table
      ? tableFeatureBlock(beat, layout, base, contents)
      : visualBlock(beat, layout, base, index);
    const concept = conceptTemplate(block.template);
    // A summary that carries its section's features: the materializer lays
    // its tables and pictures out beside the words, not as decoration.
    blocks.push({
      ...block,
      ...(contents.length || featureBlocks.length ? { summaryMode: 'brief' } : {}),
      // A concept slide reveals its ideas one at a time, each as the narration
      // reaches the sentence it summarizes (`conceptReveal`).
      ...(concept && !build
        ? conceptReveal(concept, beat, start, end, script.sourceText, timeAt)
        : {}),
    } as unknown as Block);
  }
  return {
    ...doc,
    blocks,
    duration,
    presentationApplied: true,
    // The plan supplies its own opening. Preserve an explicit author override.
    frontmatter: { 'squisq-cover-slide': false, ...doc.frontmatter },
    audio: doc.audio.segments.some((segment) => segment.src)
      ? doc.audio
      : { segments: [{ src: '', name: 'presentation-clock', startTime: 0, duration }] },
  };
}
/**
 * A concept slide's build: each idea appears when the narration reaches the
 * sentence of the slide's passage it shares the most words with. Ideas that
 * cannot be placed in order (reworded beyond recognition) fall back to
 * reveals spread evenly over the slide.
 */
function conceptReveal(
  template: ConceptTemplate,
  beat: PresentationBeat,
  start: number,
  end: number,
  sourceText: string,
  timeAt: (offset: number) => number,
): Pick<Block, 'build' | 'buildTiming'> {
  const steps = conceptBuildStepTexts(template, beat.points);
  const offsets = matchPointsToSentences(
    beat.points.slice(0, steps.length),
    sourceText,
    beat.sourceStart,
    beat.sourceEnd,
  );
  return conceptRevealTiming(template, beat.points, offsets?.map(timeAt), start, end);
}
/**
 * A slide that features a table. A table needs the slide's full width and
 * most of its height, so whatever the layout, its headline and points sit in
 * a band sized to them above the table (`bottomFeature`); points that make a
 * list stay bulleted.
 */
function tableFeatureBlock(
  beat: PresentationBeat,
  layout: PresentationLayout,
  base: { id: string; duration: number; audioSegment: number },
  features: MarkdownBlockNode[],
): TemplateBlock {
  const paragraph = (text: string) => ({
    type: 'paragraph' as const,
    children: [{ type: 'text' as const, value: text }],
  });
  const words: MarkdownBlockNode[] =
    ['list', 'steps', 'comparison'].includes(layout) && beat.points.length > 1
      ? [
          {
            type: 'list',
            ordered: false,
            children: beat.points.map((point) => ({
              type: 'listItem' as const,
              children: [paragraph(point)],
            })),
          },
        ]
      : beat.points.map(paragraph);
  const block: TemplateBlock = { ...base, template: 'bottomFeature', title: beat.headline };
  // The words and the features are the slide's body (`contentBlock`).
  return Object.assign(block, { contents: [...words, ...features] });
}
function visualBlock(
  beat: PresentationBeat,
  layout: PresentationLayout,
  base: { id: string; duration: number; audioSegment: number },
  index: number,
): TemplateBlock {
  const colorScheme = ['blue', 'green', 'orange'][index % 3]!;
  switch (layout) {
    case 'title':
      return { ...base, template: 'title', title: beat.headline, subtitle: beat.points[0] ?? '' };
    case 'divider':
      return { ...base, template: 'sectionHeader', title: beat.headline, colorScheme };
    case 'emphasis':
      // One untitled idea: a display statement in the deck's headline face.
      return { ...base, template: 'cards', items: [beat.headline] };
    case 'quote':
      return { ...base, template: 'fullBleedQuote', text: beat.headline, colorScheme };
    case 'stat': {
      // The plan only holds key-number slides that state a prominent number.
      const { match, line, index: at } = presentationStat(beat.headline, beat.points)!;
      // The headline heads the slide in the deck's lockup; the figure sits
      // beside the point that states it, or the points that follow a headline
      // that states it.
      const others = beat.points.filter((_, i) => i !== at);
      const [description, detail] = at < 0 ? others : [line, others[0]];
      return {
        ...base,
        template: 'statHighlight',
        headline: beat.headline,
        stat: match.value,
        description: description ?? '',
        ...(detail ? { detail } : {}),
      };
    }
    case 'definition':
      // The term is the headline and its definition reads as one lead
      // paragraph under it: points that define one term are one thought.
      return {
        ...base,
        template: 'cards',
        title: beat.headline,
        items: beat.points.length
          ? [
              beat.points
                .map((point) => point.trim())
                .map((point) => (ENDS_SENTENCE.test(point) ? point : `${point}.`))
                .join(' '),
            ]
          : [],
      };
    case 'statement':
      // A statement shares the deck's lockup: its sentences set as a lead
      // paragraph (one) or cards (several) under the headline.
      return beat.points.length
        ? { ...base, template: 'cards', title: beat.headline, items: beat.points }
        : { ...base, template: 'factCard', fact: beat.headline, explanation: '' };
    case 'list':
      // Summary points are not a sequence, so a list sets as cards, in the deck's lockup.
      return { ...base, template: 'cards', title: beat.headline, items: beat.points };
    case 'comparison':
      // A comparison's two sides stand against each other across a "vs" mark.
      return {
        ...base,
        template: 'cards',
        title: beat.headline,
        items: beat.points,
        ...(beat.points.length === 2 ? { versus: true } : {}),
      };
    case 'image':
      return {
        ...base,
        template: 'imageWithCaption',
        imageSrc: beat.imageSrc!,
        imageAlt: beat.headline,
        caption: beat.headline,
        captionPosition: 'bottom',
        ambientMotion: 'zoomIn',
      };
    case 'steps':
    case 'process':
      return { ...base, template: 'process', title: beat.headline, items: beat.points };
    case 'cards':
      return { ...base, template: 'cards', title: beat.headline, items: beat.points };
    case 'cycle':
      return { ...base, template: 'cycle', title: beat.headline, items: beat.points };
    case 'layers':
      return { ...base, template: 'layers', title: beat.headline, items: beat.points };
    case 'stats':
    case 'pyramid':
    case 'funnel':
    case 'venn':
      return { ...base, template: layout, title: beat.headline, items: beat.points };
    case 'hub':
      // The hub holds the one thing its ideas share, when the slide names it.
      return {
        ...base,
        template: 'hub',
        title: beat.headline,
        items: beat.points,
        ...(beat.center ? { center: beat.center } : {}),
      };
    case 'matrix':
      // Named axes are what make four panels a matrix.
      return {
        ...base,
        template: 'matrix',
        title: beat.headline,
        items: beat.points,
        ...(beat.xAxis ? { xAxis: beat.xAxis } : {}),
        ...(beat.yAxis ? { yAxis: beat.yAxis } : {}),
      };
  }
}
export function applySavedPresentation(doc: Doc): Doc {
  if (doc.presentationApplied) return doc;
  const dynamic = usesDynamicPresentation(doc);
  if (!dynamic && !Object.prototype.hasOwnProperty.call(doc.frontmatter ?? {}, PRESENTATION_KEY))
    return doc;
  try {
    const read = dynamic ? readPresentationHints(doc) : undefined;
    if (read?.legacyInvalid)
      throw new Error('The slide hints are invalid. Review the summarization settings.');
    const plan = read
      ? createPresentationPlan(doc, read.hints)
      : parsePresentationPlan(doc.frontmatter?.[PRESENTATION_KEY]);
    if (!plan) throw new Error('The saved presentation is invalid. Make the presentation again.');
    return compilePresentationPlan(doc, plan);
  } catch (error: unknown) {
    return {
      ...doc,
      diagnostics: [
        ...(doc.diagnostics ?? []),
        {
          severity: 'error',
          code: 'presentation-invalid',
          message: error instanceof Error ? error.message : 'The presentation could not be loaded.',
        },
      ],
    };
  }
}
