/**
 * slideshowDoc: the slide sequence a video or GIF render plays.
 */

import type { Block, Doc, DocDiagnostic } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import { buildPreviewDoc, resolveAudioMapping } from '@bendyline/squisq/doc';
import { usesDynamicPresentation } from '@bendyline/squisq/transform';

/**
 * Whether `block` still holds a section as written. Projected slides,
 * transform output and hand-made layers do not, and projecting those again
 * would place their pictures twice.
 */
function isAuthoredSection(block: Block): boolean {
  return (
    !!block.sourceHeading ||
    (!block.template && !block.layers?.length && (block.contents?.length ?? 0) > 0)
  );
}

/** Whether the document names slides of its own that are still to be made. */
function hasPresentation(doc: Doc): boolean {
  return (
    !doc.presentationApplied &&
    (Object.prototype.hasOwnProperty.call(doc.frontmatter ?? {}, 'squisq-presentation') ||
      usesDynamicPresentation(doc))
  );
}

function invalidPresentation(doc: Doc): DocDiagnostic | undefined {
  return doc.diagnostics?.find((item) => item.code === 'presentation-invalid');
}

/** Why {@link toSlideshowDoc} refuses the document, if it does. */
export async function presentationProblem(
  doc: Doc,
  container: ContentContainer,
): Promise<DocDiagnostic | undefined> {
  return hasPresentation(doc)
    ? invalidPresentation(await projectSlides(doc, container))
    : undefined;
}

/**
 * Project a document onto the slides the editor's preview shows, so each
 * section keeps its body text. A Doc that is already a slide sequence comes
 * back unchanged. Throws when a saved presentation no longer fits the text.
 */
export async function toSlideshowDoc(doc: Doc, container: ContentContainer): Promise<Doc> {
  const slides = await projectSlides(doc, container);
  const invalid = invalidPresentation(slides);
  if (invalid) throw new Error(invalid.message);
  return slides;
}

async function projectSlides(doc: Doc, container: ContentContainer): Promise<Doc> {
  const presentation = hasPresentation(doc);
  let slides = doc;
  if (presentation || doc.blocks.some(isAuthoredSection)) {
    const source = presentation ? await resolveAudioMapping(doc, container) : doc;
    // A take anchored to the whole document is timed against every block.
    const narrated = !!source.documentMedia?.some((clip) => clip.anchor === 'document');
    const projected = buildPreviewDoc(source, { omitUntouchedPlaceholders: !narrated });
    const narrationEnd = (source.audio?.segments ?? []).reduce(
      (end, segment) => Math.max(end, segment.startTime + segment.duration),
      0,
    );
    slides = {
      ...projected,
      // Narration may outlast the slides.
      duration: Math.max(projected.duration, narrationEnd),
      // The projection's placeholder segment stands for no file. A saved
      // presentation's clock segment stays: its slides are timed against it.
      audio: projected.presentationApplied ? projected.audio : source.audio,
    };
  }
  return slides;
}
