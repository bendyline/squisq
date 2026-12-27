import { DYNAMIC_PRESENTATION_STYLE, usesDynamicPresentation } from './presentationHints.js';
import { PRESENTATION_KEY } from './presentationPlan.js';
import type { Block, Doc } from '../schemas/Doc.js';
import type { DocBlock, TitleBlockInput, SectionHeaderInput } from '../schemas/BlockTemplates.js';
import type { TransformStyleInput, TransformOptions, TransformResult } from './types.js';
import { resolveTransformStyle } from './registry.js';
import { analyzeBlocks, analyzeFlatBlocks, extractDocImages } from './blockAnalyzer.js';
import { selectAndBuild } from './templateSelector.js';
import type { SelectionResult } from './templateSelector.js';
import { briefText, summarizeBlock } from './contentSummary.js';
import { flattenRenderableBlocks } from '../doc/markdownToDoc.js';
import { withoutAccessoryBlocks } from '../doc/accessoryBlocks.js';
import { onRecordingClock, recordedSegments, recordingsEnd } from '../doc/recordingClock.js';
import { presentationMediaNode } from './presentationMedia.js';
import { allocateSlideTiming } from './timingAllocator.js';
import { sectionClipsOnSlide } from './sectionClips.js';
import { hashString } from '../random/SeededRandom.js';

/**
 * Apply a transform style to a Doc, producing a new Doc with blocks
 * optimized for visual presentation.
 *
 * @param doc - The source Doc (not mutated).
 * @param style - Built-in/registry id or a call-scoped declarative style.
 * @param options - Optional seed, images, theme override, and explicit registry.
 * @returns TransformResult with the new Doc and stats.
 */
export function applyTransform(
  doc: Doc,
  style: TransformStyleInput,
  options?: TransformOptions,
): TransformResult {
  const baseConfig = resolveTransformStyle(style, options?.registry);
  if (options?.themeId) doc = { ...doc, themeId: options.themeId };
  if (baseConfig.contentMode === 'presentation') {
    return {
      doc: {
        ...doc,
        frontmatter: { ...doc.frontmatter, 'squisq-transform': DYNAMIC_PRESENTATION_STYLE },
      },
      stats: { totalInputBlocks: doc.blocks.length, transformedBlocks: 0, insertedBlocks: 0 },
    };
  }
  if (
    Object.prototype.hasOwnProperty.call(doc.frontmatter ?? {}, PRESENTATION_KEY) &&
    !usesDynamicPresentation(doc)
  ) {
    return {
      doc,
      stats: { totalInputBlocks: doc.blocks.length, transformedBlocks: 0, insertedBlocks: 0 },
    };
  }
  if (usesDynamicPresentation(doc)) {
    doc = { ...doc, frontmatter: { ...doc.frontmatter, 'squisq-transform': baseConfig.id } };
  }
  // A transform style re-cuts the document's content; accessory blocks
  // (summaries and other side information) are not content.
  doc = withoutAccessoryBlocks(doc);
  // Slides take their times from the sections, so those go by the recordings.
  const recordings = recordedSegments(doc);
  if (recordings.length) doc = onRecordingClock(doc);
  const config = options?.overrides
    ? { ...baseConfig, ...options.overrides, id: baseConfig.id }
    : baseConfig;

  const seed = options?.seed ?? hashString(doc.articleId || 'transform');

  // Use provided images or auto-extract from the doc's markdown content
  const images = options?.images ?? extractDocImages(doc.blocks);

  const analyzed = (config.contentMode ? analyzeFlatBlocks : analyzeBlocks)(
    config.contentMode ? flattenRenderableBlocks(doc.blocks) : doc.blocks,
    {
      minConfidence: config.minConfidence,
      types: config.preferredTypes,
    },
  );

  // If no blocks have meaningful content, return the doc unchanged
  const hasContent = analyzed.some((ab) => ab.bodyWordCount >= 5);
  if (!hasContent && !config.contentMode) {
    return {
      doc: { ...doc },
      stats: {
        totalInputBlocks: doc.blocks.length,
        transformedBlocks: 0,
        insertedBlocks: 0,
      },
    };
  }

  const narrated = !!doc.presentationNarration || recordings.length > 0;

  const selection: SelectionResult =
    config.contentMode === 'headings-and-features'
      ? {
          blocks: analyzed
            .filter((ab) => ab.block.sourceHeading || ab.block.title)
            .map((ab) => summarizeBlock(ab.block, 'headings-and-features')),
          transformedCount: analyzed.filter((ab) => ab.block.sourceHeading || ab.block.title)
            .length,
          insertedCount: 0,
        }
      : selectAndBuild(analyzed, config, images, seed, narrated);

  // 2b. Pacing bookends: an opening title beat and/or a closing beat.
  let paced: DocBlock[] = selection.blocks;
  let pacingInserted = 0;
  const docTitle = firstTitle(doc);
  if (config.pacing?.intro && docTitle && !doc.startBlock) {
    const intro: TitleBlockInput = {
      template: 'title',
      id: 'transform-intro',
      duration: 4,
      audioSegment: 0,
      title: docTitle,
    };
    paced = [intro, ...paced];
    pacingInserted++;
  }
  if (config.pacing?.outro && docTitle) {
    const outro: SectionHeaderInput = {
      template: 'sectionHeader',
      id: 'transform-outro',
      duration: 3,
      audioSegment: 0,
      title: docTitle,
      colorScheme: config.colorSchemes[0],
    };
    paced = [...paced, outro];
    pacingInserted++;
  }

  // Slides timed by the recordings keep those times: the player may not merge,
  // split or move them to pace a recording, as it does the sections themselves.
  const allocated = recordings.length
    ? allocateSlideTiming(paced, recordingsEnd(recordings), true, true).map((slide) => ({
        ...slide,
        timelineLocked: true,
      }))
    : allocateSlideTiming(paced, doc.duration, narrated);
  const timedBlocks = withSectionClips(withContinuedVideos(allocated), doc.blocks, narrated);

  // 4. Assemble the output Doc. A style's suggested theme applies only
  // when neither the caller nor the doc declares one.
  const transformedDoc: Doc = {
    ...doc,
    blocks: timedBlocks,
    themeId: doc.themeId ?? config.suggestedThemeId,
    ...(config.contentMode && doc.startBlock
      ? {
          startBlock: {
            ...doc.startBlock,
            subtitle:
              config.contentMode === 'brief' ? briefText(doc.startBlock.subtitle ?? '') : undefined,
          },
        }
      : {}),
  };

  return {
    doc: transformedDoc,
    stats: {
      totalInputBlocks: doc.blocks.length,
      transformedBlocks: selection.transformedCount,
      insertedBlocks: selection.insertedCount + pacingInserted,
    },
  };
}

/**
 * The slides with the timed clips of the source's sections. In a narrated doc
 * (where a clip can be a section's recording) each clip keeps its time, on
 * whichever slide is on screen then: a slide can start a moment after the
 * section it replaces. Elsewhere a section that is still a slide has its clips,
 * and those of a replaced one start with the first slide in its place.
 */
function withSectionClips(slides: Block[], source: Block[], narrated: boolean): Block[] {
  if (!slides.length) return slides;
  const result = slides.map((slide) =>
    narrated && slide.media ? { ...slide, media: undefined } : slide,
  );
  const kept = new Set(narrated ? [] : slides.map(({ id }) => id));
  for (const { id, media, startTime: start, duration } of flattenRenderableBlocks(source)) {
    if (!media?.length || kept.has(id)) continue;
    const replacing = narrated ? -1 : slides.findIndex((slide) => slide.sourceBlockId === id);
    const onScreen = slides.filter((slide) => slide.startTime <= start).length - 1;
    const host = replacing >= 0 ? replacing : Math.max(0, onScreen);
    const slide = result[host];
    // One slide for the whole section holds the clips as the author wrote them.
    const clips =
      replacing >= 0 && !(duration > slide.duration)
        ? media
        : sectionClipsOnSlide(
            media,
            { start, end: start + duration },
            replacing >= 0 ? start : slide.startTime,
          );
    result[host] = { ...slide, media: [...(slide.media ?? []), ...clips] };
  }
  return result;
}

/** The slides with a section's video playing on from one of its slides to the next. */
function withContinuedVideos(slides: Block[]): Block[] {
  const sectionStarts = new Map<string, number>();
  return slides.map((slide) => {
    const { sourceBlockId, contents, startTime } = slide;
    if (!sourceBlockId || !contents) return slide;
    const start = sectionStarts.get(sourceBlockId);
    if (start === undefined) {
      sectionStarts.set(sourceBlockId, startTime);
      return slide;
    }
    const playedOn = contents.flatMap(
      (node) =>
        presentationMediaNode(
          { ref: '', kind: 'video', continuous: true, node },
          startTime - start,
        ) ?? [],
    );
    return { ...slide, contents: playedOn };
  });
}

/** First non-empty block title (the doc's working title). */
function firstTitle(doc: Doc): string | undefined {
  if (doc.startBlock?.title) return doc.startBlock.title;
  for (const block of doc.blocks) {
    if (block.title) return block.title;
  }
  return undefined;
}
