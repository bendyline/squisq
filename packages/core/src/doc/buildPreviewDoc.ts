import { buildNarrationScript } from '../narration/script.js';
import { applySavedPresentation } from '../transform/presentationCompiler.js';
/**
 * buildPreviewDoc — Converts a markdown-derived Doc into a player-ready Doc
 * with TemplateBlock slides and interleaved images.
 *
 * This is THE canonical slideshow projection: the editor's live preview, the
 * HTML slideshow export, and the PPTX exporter all run a doc through here so
 * the slide sequence cannot drift by consumer. It is the slide-mode sibling of
 * `materializePageSections` (page mode) and lives in core for the same reason —
 * exporters must be able to reach it without depending on a React package.
 *
 * Pipeline:
 * 1. Flatten hierarchical blocks into a linear slide sequence
 * 2. Convert each block into a TemplateBlock-compatible object
 * 3. Interleave images as standalone imageWithCaption slides
 * 4. Synthesize a dummy audio segment for timer-based playback
 */

import { coerceTemplateParams } from './templates/inputDescriptors.js';
import { deriveTemplateInputs, extractBlockquote, isPictureFence } from './templateInputs.js';
import { flattenRenderableBlocks, getBlockBodyText } from './markdownToDoc.js';
import { coverRepeatsLeadingBlock } from './coverLeadingBlock.js';
import { isUntouchedScenePlaceholder } from './scenePlaceholders.js';
import { hasTemplate } from './templates/index.js';
import { isContainerTemplate } from './templates/templateNames.js';
import { withoutAccessoryBlocks } from './accessoryBlocks.js';
import { KNOWN_BLOCK_META_KEYS } from '../markdown/annotationCoercion.js';
import {
  extractPlainText,
  getChildren,
  isHtmlLineBreak,
  softBreaksAsSpaces,
} from '../markdown/utils.js';
import { iconMarker } from '../icons/inlineIconMarker.js';
import type { IconFamily } from '../icons/index.js';
import type { Block, Doc } from '../schemas/Doc.js';
import type { MarkdownBlockNode, MarkdownNode } from '../markdown/types.js';

// ── Helpers ────────────────────────────────────────────────────────

/**
 * Like `extractPlainText`, but preserves inline icons as encoded markers so
 * template text can render them as glyphs downstream (see `iconMarker` and
 * `TextLayer`). Mirrors `extractPlainText`'s value/child/list handling; the
 * only addition is the `inlineIcon` interception.
 */
function extractRichText(node: MarkdownNode): string {
  if (node.type === 'inlineIcon') {
    const icon = node as unknown as { family: IconFamily; name: string };
    return iconMarker(icon.family, icon.name);
  }
  if (node.type === 'text') return softBreaksAsSpaces(node.value);
  if ('value' in node && typeof (node as { value?: unknown }).value === 'string') {
    return (node as { value: string }).value;
  }
  // Hard breaks, table rows and table cells keep their boundaries, exactly as
  // in `extractPlainText`: without them a table under a text template read as
  // one fused word ("RegionSalesWest120") on the slide.
  if (node.type === 'break') return '\n';
  if (node.type === 'htmlInline' && isHtmlLineBreak((node as { rawHtml: string }).rawHtml))
    return '\n';
  const children = getChildren(node);
  const separator =
    node.type === 'list' || node.type === 'listItem' || node.type === 'table'
      ? '\n'
      : node.type === 'tableRow'
        ? ' '
        : '';
  return children.map(extractRichText).join(separator);
}

function extractBodyText(contents: MarkdownBlockNode[] | undefined): string {
  if (!contents || contents.length === 0) return '';
  const parts: string[] = [];
  for (const node of contents) {
    // Picture fences (mermaid, svg) are visual source, not narrative copy.
    // They stay on the slide as `contents` and materialize into their own
    // layers downstream.
    if (isPictureFence(node)) continue;
    parts.push(extractRichText(node));
  }
  return parts.join('\n').trim();
}

interface ExtractedImage {
  src: string;
  alt: string;
  /** Explicit width from `<img width>` (markdown shorthand has none). */
  width?: number;
  /** Explicit height from `<img height>`. */
  height?: number;
}

function parseDim(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function extractBlockImages(contents: MarkdownBlockNode[] | undefined): ExtractedImage[] {
  if (!contents || contents.length === 0) return [];
  const images: ExtractedImage[] = [];

  function walkHtml(node: unknown): void {
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    if (n.type === 'htmlElement' && (n.tagName as string).toLowerCase() === 'img') {
      const attrs = n.attributes as Record<string, string> | undefined;
      const src = attrs?.src;
      if (typeof src === 'string' && src) {
        images.push({
          src,
          alt: typeof attrs?.alt === 'string' ? attrs.alt : '',
          width: parseDim(attrs?.width),
          height: parseDim(attrs?.height),
        });
      }
    }
    if (Array.isArray(n.children)) {
      for (const child of n.children) walkHtml(child);
    }
  }

  function walk(node: MarkdownNode): void {
    if (node.type === 'image') {
      // A resized image parses with the size it was given in the editor.
      if (node.url) {
        images.push({
          src: node.url,
          alt: node.alt ?? '',
          ...(node.width !== undefined ? { width: node.width } : {}),
          ...(node.height !== undefined ? { height: node.height } : {}),
        });
      }
    }
    // An `<img>` that carries more than a plain image (a class, a style)
    // stays raw HTML. Pick it up so feature and slideshow previews show the
    // actual image rather than a blank placeholder.
    if ('type' in node && (node.type === 'htmlBlock' || node.type === 'htmlInline')) {
      const html = node as unknown as { htmlChildren?: unknown[] };
      for (const child of html.htmlChildren ?? []) walkHtml(child);
    }
    for (const child of getChildren(node)) {
      walk(child);
    }
  }

  for (const node of contents) {
    walk(node);
  }
  return images;
}

function collectAllDocImages(blocks: Block[]): Array<{ src: string; alt: string }> {
  const seen = new Set<string>();
  const images: Array<{ src: string; alt: string }> = [];

  function walkBlocks(blockList: Block[]): void {
    for (const block of blockList) {
      for (const img of extractBlockImages(block.contents)) {
        if (!seen.has(img.src)) {
          seen.add(img.src);
          images.push(img);
        }
      }
      if (block.children) {
        walkBlocks(block.children);
      }
    }
  }

  walkBlocks(blocks);
  return images;
}

function getTemplateDefaults(
  templateName: string,
  headingText: string,
  block: Block,
): Record<string, unknown> {
  const body = extractBodyText(block.contents);
  const hasBody = (block.contents?.length ?? 0) > 0;

  switch (templateName) {
    case 'statHighlight':
      return (
        deriveTemplateInputs(templateName, headingText, block.contents) ?? {
          stat: headingText,
          description: body || headingText,
        }
      );
    case 'quote': {
      // The blockquote's closing "— Name" line is who said it, not more of
      // what was said (`extractBlockquote`).
      const quoted = extractBlockquote(block.contents);
      return quoted.text
        ? {
            quote: quoted.text,
            ...(quoted.attribution ? { attribution: quoted.attribution } : {}),
          }
        : { quote: body || headingText };
    }
    case 'fullBleedQuote':
    case 'pullQuote':
      // These two take `text`, not `quote` — `deriveTemplateInputs` owns the
      // per-template input keys. Emitting `quote` here left the templates'
      // impact-text layer with no text at all, so the slide rendered blank in
      // the player and exported as an empty slide.
      return (
        deriveTemplateInputs(templateName, headingText, block.contents) ?? {
          text: body || headingText,
        }
      );
    case 'factCard':
      return { fact: headingText, explanation: body || headingText };
    case 'comparisonBar':
      // Sample values only under a bare heading, where they show the author
      // what to fill in. A block with a body never shows invented numbers: its
      // template draws nothing and the body is shown as content.
      return hasBody ? {} : { leftLabel: 'A', leftValue: 60, rightLabel: 'B', rightValue: 40 };
    case 'list':
      // Preserve the source list kind in the player-ready slide. The slideshow
      // projection removes `sourceHeading`, so its later materialization pass
      // cannot re-derive `ordered` from `contents`; omitting it here made the
      // list template fall back to its legacy numbered-list behaviour.
      // Sample items, like sample values, only under a bare heading.
      return (
        deriveTemplateInputs(templateName, headingText, block.contents) ??
        (hasBody ? {} : { items: ['Item 1', 'Item 2', 'Item 3'] })
      );
    case 'transcript':
      // The heading names the speaker and the body is what they said. The
      // slide must carry the message: without this every Markdown-authored
      // beat was an empty bubble in the preview, the slideshow export and
      // PowerPoint.
      return deriveTemplateInputs(templateName, headingText, block.contents) ?? {};
    case 'twoColumn':
      // The heading is the band above the columns, and a body list of two
      // items is the columns. The slide must carry both: without this a
      // `{[twoColumn left=… right=…]}` slide lost its heading in the preview,
      // the slideshow export and PowerPoint.
      return deriveTemplateInputs(templateName, headingText, block.contents) ?? {};
    case 'videoWithCaption':
    case 'videoPullQuote':
      // The slide must carry its clip: the projection drops `sourceHeading`,
      // so materialization cannot re-derive it. Without this the template drew
      // an empty video and the rich-media pass added the body's clip (or
      // hosted player) as a second, separate copy.
      return deriveTemplateInputs(templateName, headingText, block.contents) ?? {};
    case 'cards':
    case 'process':
    case 'cycle':
    case 'layers':
    case 'stats':
    case 'pyramid':
    case 'funnel':
    case 'hub':
    case 'venn':
    case 'matrix':
      // A concept block draws the items of its body list. The slide must
      // carry them: the projection drops `sourceHeading`, so materialization
      // cannot re-derive them, and without this an annotated `{[cards]}` or
      // `{[cycle]}` section showed its headline over an empty slide in the
      // preview, the slideshow export and PowerPoint.
      return deriveTemplateInputs(templateName, headingText, block.contents) ?? {};
    case 'compare':
    case 'groups':
    case 'pairs':
    case 'insight':
    case 'keyPoint':
    case 'callout':
      // Read from the whole body, for the same reason.
      return deriveTemplateInputs(templateName, headingText, block.contents) ?? {};
    case 'definitionCard':
      return { term: headingText, definition: body || headingText };
    case 'dateEvent':
      return { date: headingText, description: body || headingText };
    case 'leftFeature':
    case 'rightFeature': {
      // Feature blocks need imageSrc from body content and use the
      // heading text as the visible title alongside the body paragraph.
      const images = extractBlockImages(block.contents);
      const img = images[0];
      return {
        imageSrc: img?.src ?? '',
        imageAlt: img?.alt || headingText,
        imageWidth: img?.width,
        imageHeight: img?.height,
        title: headingText,
        body: body || headingText,
      };
    }
    default:
      return {};
  }
}

/** The template a block's slide is built from, before images are placed. */
function slideTemplate(block: Block, knownTemplates?: ReadonlySet<string>): string {
  // `markdownToDoc` uses sectionHeader as its structural default so the
  // authored Markdown can round-trip without materialized annotations. That
  // default is not a content-preserving presentation choice: sectionHeader
  // intentionally renders only the heading. In the unsummarized preview,
  // project an implicit heading block through the loss-averse `content`
  // template instead. Explicit `{[sectionHeader]}` annotations, content-aware
  // auto templates, and programmatic/transform-generated blocks remain intact.
  const implicitSectionHeader =
    block.template === 'sectionHeader' &&
    block.autoTemplate !== true &&
    !!block.sourceHeading &&
    !block.sourceHeading.templateAnnotation?.template;
  const requestedTemplate = implicitSectionHeader ? 'content' : (block.template ?? 'content');
  // A template is recognized if it's a built-in OR a user-defined
  // template carried in the doc's `customTemplates` set. Without this,
  // an annotated `{[hero]}` heading would silently fall back to
  // `sectionHeader` because `hasTemplate` only knows built-ins.
  const recognized = hasTemplate(requestedTemplate) || !!knownTemplates?.has(requestedTemplate);
  return recognized ? requestedTemplate : 'sectionHeader';
}

/**
 * The template a block's slide renders with in previews, slideshows, video,
 * and a dynamic deck's authored sections. This is not always `block.template`,
 * because a heading with no annotation shows its body as content and a picture
 * replaces a bare section header.
 */
export function previewBlockTemplate(block: Block, doc?: Pick<Doc, 'customTemplates'>): string {
  const template = slideTemplate(
    block,
    doc?.customTemplates && new Set(doc.customTemplates.map((custom) => custom.name)),
  );
  return template === 'sectionHeader' &&
    !block.summaryMode &&
    extractBlockImages(block.contents).length > 0
    ? 'imageWithCaption'
    : template;
}

function blockToSlide(
  block: Block,
  index: number,
  knownTemplates?: ReadonlySet<string>,
  documentTitle?: string,
): Record<string, unknown> {
  // A heading-less block (the leading "preamble" that holds body content
  // before the first heading) has no authored header. Fall back to the block's
  // own title, then to the document title (frontmatter `title:` or a
  // host-provided file name), and finally to no header at all. We deliberately
  // never surface `block.id` — the synthetic preamble id is the literal string
  // `'preamble'`, which is a placeholder, not a heading anyone wrote.
  const headingText = block.sourceHeading
    ? extractPlainText(block.sourceHeading)
    : block.title || documentTitle || '';
  const template = slideTemplate(block, knownTemplates);
  const isCustomTemplate = knownTemplates?.has(template) ?? false;
  const defaults = getTemplateDefaults(template, headingText, block);
  const templateOverrides = omitStringBlockMeta(block.templateOverrides);
  const coercedTemplateOverrides = templateOverrides
    ? coerceTemplateParams(template, templateOverrides).input
    : undefined;

  const {
    id: _id,
    startTime: _st,
    duration: _d,
    audioSegment: _as,
    layers: _l,
    transition: _tr,
    template: _t,
    title: _ti,
    children: _c,
    contents: _co,
    sourceHeading: _sh,
    templateOverrides: _to,
    templateData: _td,
    // Summary settings shape the Custom summary planner, never a slide.
    slideLayout: _sl,
    supportingSlides: _ss,
    slideCount: _sc,
    featureBlocks: _fb,
    ...extraFields
  } = block as unknown as Record<string, unknown>;

  return {
    id: block.id,
    template,
    duration: block.duration,
    audioSegment: 0,
    // Respect the block's authored transition (set via the toolbar / on-canvas
    // properties palette → `{…}` block attrs). Only fall back to a default fade
    // for blocks past the first when the author hasn't chosen one; the first
    // block has no previous slide to transition in from.
    transition: block.transition ?? (index > 0 ? { type: 'fade', duration: 0.5 } : undefined),
    title: headingText,
    // Preserve body nodes on every slide. Built-in templates ignore this
    // structural field, while the canonical materializer uses it to retain
    // authored rich elements (Mermaid fences today; other media can follow)
    // independently of the selected visual template.
    ...(block.contents ? { contents: block.contents } : {}),
    // Custom templates consume child blocks through tokens, and container
    // templates (diagram, drawing, layout) draw their children as the canvas:
    // without them a drawing renders as an empty frame in the slideshow,
    // video export, and PPTX. They are never flattened into their own slides.
    ...(block.children && (isCustomTemplate || isContainerTemplate(template))
      ? { children: block.children }
      : {}),
    ...(block.summaryMode && block.layers ? { layers: block.layers } : {}),
    ...defaults,
    ...extraFields,
    // Structured body data (```json data fences, GFM tables for dataTable)
    // carries typed values; `{[…]}` string overrides win last so an explicit
    // annotation param can still pin any field.
    //
    // Block-meta keys (transition, startTime, duration, …) are the exception:
    // they were already coerced to typed block fields above (e.g.
    // `block.transition` → `{ type, duration, direction }`). Their raw string
    // form also rides along in `templateData`/`templateOverrides` because the
    // author wrote them inside `{[…]}`; left un-stripped, that string would
    // spread back over the typed value here and clobber it — turning
    // `transition=vortex` into the string `"vortex"`, which the player can't
    // animate. Omit them from the content spreads so the typed fields win.
    ...omitBlockMeta(block.templateData),
    ...coercedTemplateOverrides,
    // A block this slide carries (a chart shown on the slide before it) is
    // drawn by its own template, so it becomes a slide record the same way.
    ...(block.featureBlocks?.length
      ? {
          featureBlocks: block.featureBlocks.map((featured, featuredIndex) =>
            blockToSlide(featured, featuredIndex, knownTemplates, documentTitle),
          ),
        }
      : {}),
  };
}

/** Keys coerced to typed block fields; must not be re-applied as raw strings. */
const BLOCK_META_KEYS: ReadonlySet<string> = new Set(Object.keys(KNOWN_BLOCK_META_KEYS));

/** Copy of a template-param record with block-meta keys removed. */
function omitBlockMeta(
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!data) return data;
  let hit = false;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(data)) {
    if (BLOCK_META_KEYS.has(key)) {
      hit = true;
      continue;
    }
    out[key] = data[key];
  }
  return hit ? out : data;
}

/** String-preserving variant used before template-input coercion. */
function omitStringBlockMeta(
  data: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!data) return data;
  let hit = false;
  const out: Record<string, string> = {};
  for (const key of Object.keys(data)) {
    if (BLOCK_META_KEYS.has(key)) {
      hit = true;
      continue;
    }
    out[key] = data[key];
  }
  return hit ? out : data;
}

const IMAGE_MOTIONS: Array<'zoomIn' | 'zoomOut' | 'panLeft' | 'panRight'> = [
  'zoomIn',
  'zoomOut',
  'panLeft',
  'panRight',
];

// ── Public API ─────────────────────────────────────────────────────

/**
 * Build a player-ready Doc from a markdown-derived Doc.
 *
 * Flattens hierarchical blocks, converts each to a TemplateBlock-compatible
 * slide, interleaves images, recalculates timing, and adds a synthetic
 * audio segment.
 */
export interface BuildPreviewDocOptions {
  /**
   * Human-facing title to use as the header of the leading heading-less
   * "preamble" block when the document has no frontmatter `title:`. Hosts
   * typically pass the file name (extension stripped) via
   * {@link documentTitleFromFileName}. When neither this nor a frontmatter
   * title is present, the preamble simply renders with no header rather than
   * the placeholder block id.
   */
  documentTitle?: string;
  /**
   * Whether unused document images become standalone interleaved
   * `imageWithCaption` slides. Defaults to true unless document-anchored
   * media owns the timeline. A saved presentation fixes the slide sequence.
   * Consumers with a fixed cell budget (the dashboard projection) pass
   * false so synthetic filler slides never compete with real blocks.
   */
  interleaveImages?: boolean;
  /**
   * Leave out drawings and layouts still exactly as Insert left them
   * (`isUntouchedScenePlaceholder`). Exported decks and videos pass true so
   * an empty canvas never takes a scene, and so does the slideshow; the Write
   * view's rail keeps them (default false), a preview of what was inserted.
   */
  omitUntouchedPlaceholders?: boolean;
}

/**
 * Derive a display title from a file name: strip any directory prefix and the
 * trailing extension (`docs/Longview Plan.md` → `Longview Plan`). Returns an
 * empty string for an absent/blank name so callers can pass the result through
 * without extra guards.
 */
export function documentTitleFromFileName(fileName?: string): string {
  if (!fileName) return '';
  const base = fileName.split(/[\\/]/).pop() ?? '';
  return base.replace(/\.[^.]+$/, '').trim();
}

function resolveDocumentTitle(doc: Doc, provided?: string): string {
  // An authored frontmatter `title:` is the most intentional header; a
  // host-supplied name (e.g. the file name) is the fallback.
  const frontmatterTitle = doc.frontmatter?.title;
  if (typeof frontmatterTitle === 'string' && frontmatterTitle.trim()) {
    return frontmatterTitle.trim();
  }
  return provided?.trim() ?? '';
}

export function buildPreviewDoc(doc: Doc, options?: BuildPreviewDocOptions): Doc {
  const sourceDoc = doc;
  doc = applySavedPresentation(doc);
  // A five-second picture slide would shift the authored slides off their take.
  const interleaveImages =
    !doc.presentationApplied &&
    (options?.interleaveImages ?? !doc.documentMedia?.some((clip) => clip.anchor === 'document'));
  // Accessory blocks (summaries and other side information) are read by the
  // saved presentation above and are never slides, pictures to interleave,
  // or a container's drawn children.
  doc = withoutAccessoryBlocks(doc);
  // Container templates (`diagram`, `drawing`) render their children as
  // nodes/shapes, so those children must not also become preview slides.
  const flat = flattenRenderableBlocks(doc.blocks).filter(
    (block) => !(options?.omitUntouchedPlaceholders && isUntouchedScenePlaceholder(block)),
  );
  const buildScript = flat.some((block) => block.build && block.build.mode !== 'off')
    ? buildNarrationScript(sourceDoc)
    : undefined;
  const sourceBlocks = buildScript ? flattenRenderableBlocks(sourceDoc.blocks) : [];
  const allImages = collectAllDocImages(doc.blocks);
  const usedImageSrcs = new Set<string>();
  // Names of user-defined templates carried by the doc — passed into
  // `blockToSlide` so heading annotations like `{[hero]}` aren't
  // silently downgraded to `sectionHeader` when the template doesn't
  // exist in the built-in registry.
  const knownTemplates = doc.customTemplates
    ? new Set(doc.customTemplates.map((d) => d.name))
    : undefined;
  const documentTitle = resolveDocumentTitle(doc, options?.documentTitle);

  const slides: Record<string, unknown>[] = [];
  let motionIndex = 0;

  for (let i = 0; i < flat.length; i++) {
    const block = flat[i];
    const blockImages = extractBlockImages(block.contents);
    const slide = blockToSlide(block, i, knownTemplates, documentTitle);
    const range = buildScript?.blocks.find(
      (range) => range.blockId === (block.sourceBlockId ?? block.id),
    );
    if (range && buildScript && block.build) {
      const sourceBlock = sourceBlocks.find((source) => source.id === range.blockId);
      const body = sourceBlock ? getBlockBodyText(sourceBlock) : '';
      const charStart = body ? range.charEnd - body.length : range.charStart;
      slide.buildSource = {
        text: buildScript.sourceText.slice(charStart, range.charEnd),
        charStart,
      };
    }

    if (block.summaryMode) {
      // Summary slides already retain all scoped features. The canonical
      // materializer lays them out together; accent/interleave decoration
      // would duplicate them or move them away from their heading.
      for (const img of blockImages) usedImageSrcs.add(img.src);
    } else if (blockImages.length > 0 && slide.template === 'sectionHeader') {
      const img = blockImages[0];
      usedImageSrcs.add(img.src);
      slide.template = 'imageWithCaption';
      slide.imageSrc = img.src;
      slide.imageAlt = img.alt;
      slide.caption = slide.title as string;
      slide.captionPosition = 'bottom';
      slide.ambientMotion = IMAGE_MOTIONS[motionIndex++ % IMAGE_MOTIONS.length];
    } else if (blockImages.length > 0) {
      const img = blockImages[0];
      usedImageSrcs.add(img.src);
      if (!slide.accentImage) {
        slide.accentImage = {
          src: img.src,
          alt: img.alt,
          position: 'left-strip',
          ambientMotion: IMAGE_MOTIONS[motionIndex++ % IMAGE_MOTIONS.length],
        };
      }
    }

    slides.push(slide);
  }

  // Interleave unused images
  const unusedImages = interleaveImages
    ? allImages.filter((img) => !usedImageSrcs.has(img.src))
    : [];
  if (unusedImages.length > 0 && slides.length > 0) {
    const interval = Math.max(2, Math.floor(slides.length / (unusedImages.length + 1)));
    let insertOffset = 0;
    for (let imgIdx = 0; imgIdx < unusedImages.length; imgIdx++) {
      const insertAt = Math.min((imgIdx + 1) * interval + insertOffset, slides.length);
      const img = unusedImages[imgIdx];
      slides.splice(insertAt, 0, {
        id: `img-interleave-${imgIdx}`,
        template: 'imageWithCaption',
        duration: 5,
        audioSegment: 0,
        imageSrc: img.src,
        imageAlt: img.alt,
        ambientMotion: IMAGE_MOTIONS[motionIndex++ % IMAGE_MOTIONS.length],
        transition: { type: 'fade', duration: 0.5 },
      });
      insertOffset++;
    }
  }

  // Recalculate timing
  let t = 0;
  for (const slide of slides) {
    slide.startTime = t;
    t += slide.duration as number;
  }

  const audio =
    doc.audio?.segments?.length > 0
      ? doc.audio
      : {
          segments: t > 0 ? [{ src: '', name: 'preview', duration: t, startTime: 0 }] : [],
        };

  // Decide here, while the source block still has its heading, whether the
  // cover only repeats the first slide; the slides below no longer carry it.
  const firstSlideId = slides[0]?.id;
  const coverRepeatsSlideId =
    typeof firstSlideId === 'string' &&
    firstSlideId === doc.blocks[0]?.id &&
    coverRepeatsLeadingBlock(doc)
      ? firstSlideId
      : undefined;

  return {
    // Preserve document-wide capabilities (custom themes, persistent layers,
    // scheduled media, frontmatter, captions, and future schema fields).
    // Preview preparation should replace only the slide/timing projection.
    ...doc,
    duration: t,
    ...(buildScript ? { buildSourceText: doc.buildSourceText ?? buildScript.sourceText } : {}),
    blocks: slides as unknown as Block[],
    audio,
    ...(coverRepeatsSlideId ? { coverRepeatsSlideId } : {}),
  };
}
