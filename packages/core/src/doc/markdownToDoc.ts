/**
 * Markdown → Doc Conversion
 *
 * Converts a MarkdownDocument into a hierarchical Doc whose Block tree
 * mirrors the heading structure of the markdown. Every heading (H1–H6)
 * becomes a Block; body content between headings populates `contents`;
 * sub-headings nest as `children`.
 *
 * This enables using BlockTemplates to supply alternate visualizations
 * for each section of a markdown document.
 *
 * @example
 * ```ts
 * import { parseMarkdown } from '@bendyline/squisq/markdown';
 * import { markdownToDoc } from '@bendyline/squisq/doc';
 *
 * const md = parseMarkdown('# Intro\n\nHello world\n\n## Details\n\nMore text');
 * const doc = markdownToDoc(md);
 * // doc.blocks[0].sourceHeading.depth === 1  ("# Intro")
 * // doc.blocks[0].contents  → [paragraph("Hello world")]
 * // doc.blocks[0].children[0].sourceHeading.depth === 2  ("## Details")
 * ```
 */

import type {
  Doc,
  Block,
  CaptionTrack,
  CaptionPhrase,
  StartBlockConfig,
  DocDiagnostic,
} from '../schemas/Doc.js';
import { readFrontmatterMotion } from '../schemas/Motion.js';
import { readCustomTemplatesFromFrontmatter } from './customTemplatesFrontmatter.js';
import { readCustomThemesFromFrontmatter } from './customThemesFrontmatter.js';
import type {
  MarkdownDocument,
  MarkdownBlockNode,
  MarkdownCodeBlock,
  MarkdownHeading,
  MarkdownNode,
  HtmlNode,
} from '../markdown/types.js';
import { mediaKindForUrl } from '../markdown/mediaReference.js';
import { extractPlainText, readFrontmatterThemeId } from '../markdown/utils.js';
import { coerceAnnotationValues, type CoercedBlockMeta } from '../markdown/annotationCoercion.js';
import { estimateReadingTime } from '../timing/readingTime.js';
import {
  resolveTemplateName,
  isContainerTemplate,
  hasTemplate,
  TABLE_FED_TEMPLATES,
} from './templates/index.js';
import { isDataFence, parseDataFence, findFirstTable, extractTableData } from './structuredData.js';
import { resolveTableReferences } from './tableReferences.js';
import { extractMediaFromContents, isMediaAnnotationName } from './mediaAnnotations.js';
import { extractTemplateBlocksFromContents } from './annotationBlocks.js';
import { detectPromotableBodyAnnotation } from './promoteBodyAnnotation.js';
import type { ParsedAnnotation } from './standaloneAnnotation.js';
import { profileBlockContents, pickAutoTemplate } from '../recommend/templates.js';
import {
  autoTemplatePreservesContent,
  deriveTemplateInputs,
  extractConceptItems,
  isMaterializedMediaNode,
} from './templateInputs.js';
import { conceptDowngrade, conceptTemplate } from './templates/conceptSpecs.js';
import { isEligibleAsciiFenceLang } from './asciiDiagram/detect.js';
import { parseAsciiDiagram } from './asciiDiagram/parse.js';
import { asciiDiagramToTemplateData } from './asciiDiagram/mapping.js';
import { isEligibleAsciiTimelineFenceLang } from './asciiTimeline/detect.js';
import { parseAsciiTimeline } from './asciiTimeline/parse.js';
import type { MediaClip } from '../schemas/Media.js';
import { blockVideoLength, type VideoDurationLookup } from './videoTiming.js';
import { ACCESSORY_BLOCK_OWNER_PARAM, isAccessoryBlockType } from './accessoryBlockTypes.js';
import { flattenContentBlocks, isAccessoryBlock, realChildren } from './accessoryBlocks.js';
import { withoutAccessorySections } from '../markdown/accessorySections.js';

// ============================================
// Options
// ============================================

/**
 * Options for markdownToDoc().
 */
export interface MarkdownToDocOptions {
  /** Article ID for the generated Doc. Default: 'markdown-doc' */
  articleId?: string;

  /** Default template name for heading blocks. Default: 'sectionHeader' */
  defaultTemplate?: string;

  /** Default duration per block in seconds. Default: 5 */
  defaultDuration?: number;

  /** Custom ID generator. Receives the heading node and its index. */
  generateId?: (heading: MarkdownHeading, index: number) => string;

  /**
   * Whether to auto-generate a cover startBlock. When true (default), a
   * StartBlockConfig is created with a title resolved in priority order:
   * frontmatter `title:`, the first occurrence of the shallowest heading
   * (H1, else H2, else H3, …), then {@link fileName}. If the document
   * contains an image, the first image is used as the hero. A frontmatter
   * `subtitle:` overrides the usual first-paragraph subtitle. Set to false
   * to suppress automatic cover generation.
   */
  generateCoverBlock?: boolean;

  /**
   * Name of the file this markdown came from (path and extension are
   * stripped). Used as the last-resort cover title when the document has no
   * frontmatter `title:` and no headings.
   */
  fileName?: string;

  /**
   * Timestamp recorded as `captions.generatedAt`. When omitted, the field
   * is left unset so that conversion is fully deterministic — the same
   * markdown always converts to an identical Doc (important for snapshot
   * tests, caching, and agents that verify their output by re-converting).
   */
  captionsGeneratedAt?: string;

  /**
   * Content-aware template auto-picking for unannotated headings
   * (default: true). When a heading block carries a strong content signal
   * — a table, images, a blockquote, a list, a stat-looking line — the
   * matching template is applied (with inputs derived from the body)
   * instead of the structural `defaultTemplate`. Explicit `{[template]}`
   * annotations always win. Authors can also disable per document with
   * frontmatter `squisq-auto-templates: false`.
   *
   * A list is drawn as what it is a picture of when its shape is clear
   * (`classifyListShape`): a numbered list as a `process`, dated items as a
   * timeline, `Label: detail` items as `cards`, figures as `stats`, and a
   * heading that says so as a `cycle`, `layers`, a `pyramid`, a `funnel`, a
   * `hub`, a `venn` or a `matrix`. `'structural'` (frontmatter
   * `squisq-auto-templates: structural`) keeps every list a plain `list`.
   */
  autoTemplates?: boolean | 'structural';
}

// ============================================
// ID Generation
// ============================================

/**
 * Convert text to a URL-friendly slug.
 * "Getting Started & More" → "getting-started-more"
 */
const SLUG_NON_WORD_RE = /[^\w\s-]/g;
const SLUG_SPACES_RE = /[\s_]+/g;
const SLUG_MULTI_HYPHEN_RE = /-+/g;
const SLUG_TRIM_HYPHEN_RE = /^-|-$/g;

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(SLUG_NON_WORD_RE, '') // Remove non-word chars (except spaces and hyphens)
      .replace(SLUG_SPACES_RE, '-') // Replace spaces/underscores with hyphens
      .replace(SLUG_MULTI_HYPHEN_RE, '-') // Collapse multiple hyphens
      .replace(SLUG_TRIM_HYPHEN_RE, '') || // Trim leading/trailing hyphens
    'block'
  ); // Fallback for empty result
}

/**
 * Creates an ID generator that produces unique slugified IDs.
 * Appends -2, -3, etc. for duplicate headings. `reserve()` registers an
 * author-pinned `{#id}` so a later heading whose slug matches doesn't
 * collide with it.
 */
function createIdGenerator() {
  const used = new Map<string, number>();

  const generate = (heading: MarkdownHeading, _index: number): string => {
    const text = extractPlainText(heading);
    const base = slugify(text);
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);

    if (count === 0) return base;
    return `${base}-${count + 1}`;
  };

  generate.reserve = (id: string): void => {
    used.set(id, Math.max(used.get(id) ?? 0, 1));
  };

  // Slug + dedupe from arbitrary text (used for heading-less standalone
  // annotation blocks, which have no MarkdownHeading to slug from). Shares
  // the same `used` map so a standalone id can't collide with a heading id.
  generate.fromText = (text: string): string => {
    const base = slugify(text);
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base}-${count + 1}`;
  };

  return generate;
}

// ============================================
// Core Conversion
// ============================================

/**
 * Convert a MarkdownDocument into a Doc with a heading-driven Block hierarchy.
 *
 * **Algorithm:**
 * 1. Walk the document's top-level children sequentially
 * 2. Each MarkdownHeading starts a new block at its depth level
 * 3. Non-heading nodes accumulate as `contents` on the current block
 * 4. Sub-headings (deeper depth) nest as `children` of the current block
 * 5. Same-level or shallower headings close the current block and start a sibling/ancestor
 * 6. Content before the first heading goes into a "preamble" block with no sourceHeading
 *
 * @param markdownDoc - A parsed MarkdownDocument
 * @param options - Conversion options
 * @returns A Doc whose blocks mirror the markdown heading structure
 */
/**
 * Apply coerced block-meta values onto a block's typed fields. Only keys
 * actually present are written, so a later caller (the Pandoc attribute
 * block) can override values supplied by the squiggly `{[…]}` annotation.
 */
function applyBlockMeta(block: Block, m: CoercedBlockMeta): void {
  if (m.build) block.build = m.build;
  if (m.x != null) block.x = m.x;
  if (m.y != null) block.y = m.y;
  if (m.startTime != null) block.startTime = m.startTime;
  if (m.duration != null) block.duration = m.duration;
  if (m.connectsTo) block.connectsTo = m.connectsTo;
  if (m.transition) block.transition = m.transition;
  if (m.slideLayout) block.slideLayout = m.slideLayout;
  if (m.supportingSlides != null) block.supportingSlides = m.supportingSlides;
  if (m.slideCount != null) block.slideCount = m.slideCount;
}

/**
 * The block-meta an author pinned on a heading, drawn from either the
 * Pandoc `{key=value}` block or the squiggly `{[key=value]}` annotation
 * (Pandoc wins on conflict — same precedence as {@link makeBlock}). Used by
 * the timing passes to tell "author pinned this" from "derive it".
 */
function pinnedHeadingMeta(heading: MarkdownHeading | undefined): CoercedBlockMeta {
  if (!heading) return {};
  const fromAnnotation = heading.templateAnnotation?.params
    ? coerceAnnotationValues(heading.templateAnnotation.params).blockMeta
    : {};
  const fromPandoc = heading.attributes?.blockMeta ?? {};
  return { ...fromAnnotation, ...fromPandoc };
}

/**
 * Pinned block-meta for any block: the heading pins ({@link pinnedHeadingMeta})
 * for heading blocks, or the standalone-annotation params for heading-less
 * standalone blocks. Lets a standalone `{[quote duration=8]}` pin timing the
 * same way a heading annotation would.
 */
function pinnedMeta(block: Block): CoercedBlockMeta {
  // A tag promoted from the body pins timing the same as a heading annotation
  // would — its params were authored explicitly (the heading itself is blank).
  if (block.promotedBodyAnnotation?.params) {
    return coerceAnnotationValues(block.promotedBodyAnnotation.params).blockMeta;
  }
  if (block.sourceHeading) return pinnedHeadingMeta(block.sourceHeading);
  if (block.sourceAnnotation?.params) {
    return coerceAnnotationValues(block.sourceAnnotation.params).blockMeta;
  }
  return {};
}

/**
 * Public accessor for {@link pinnedMeta}: the timing/meta values an author
 * pinned on a block (heading `{key=value}` attrs or `{[key=value]}`
 * annotation params). Consumers use this to tell "author pinned this"
 * from "derive it" — e.g. narration timing never overwrites a pinned
 * `duration=`/`startTime=`.
 */
export function getPinnedBlockMeta(block: Block): CoercedBlockMeta {
  return pinnedMeta(block);
}

/**
 * Rebuild a block list, lifting standalone `{[…]}` template annotations out of
 * each block's body into heading-less blocks (recursing into children first).
 * See {@link extractTemplateBlocksFromContents}.
 *
 * **Placement rule:** a produced block is inserted at the document position
 * immediately following the containing block's own `contents`.
 *
 * That position matters because a block's `contents` are exactly the nodes
 * between its own heading and the *next heading of any depth* — so a
 * standalone annotation in a block's body always precedes that block's
 * sub-headings in the source. Every consumer that reads document order
 * (`docToMarkdown`'s `emitBlock`, {@link flattenBlocks},
 * {@link flattenRenderableBlocks}) walks the tree pre-order: heading →
 * contents → children. So "right after this block's contents" is reached as
 * the block's LEADING CHILDREN when it has sub-headings, and as the very next
 * sibling when it does not. Both encode the same authored position; the tree
 * shape just follows the walk.
 *
 * Appending unconditionally as a sibling (the previous behavior) put the
 * produced block after the containing block's whole sub-tree instead, which
 * moved a mid-section annotation past that section's sub-headings in BOTH
 * source order and slide order — and re-parented it again on every further
 * round-trip, so `docToMarkdown(markdownToDoc(md))` never settled.
 */
/**
 * Promote a block-type tag an author placed in a block's BODY onto the block
 * itself (the "single trailing tag" rule — see `promoteBodyAnnotation.ts`).
 * Mutates each eligible block in place: sets `template` / `templateOverrides` /
 * block-meta, strips the tag from `contents` (so it stops rendering as literal
 * text or a stray icon), and records `promotedBodyAnnotation` so `docToMarkdown`
 * can round-trip it lazily. Only unannotated heading blocks are eligible; media
 * names and unknown templates are left alone.
 */
function promoteBodyAnnotations(blocks: Block[]): void {
  for (const block of blocks) {
    if (!block.sourceHeading || block.sourceHeading.templateAnnotation?.template) continue;
    const found = detectPromotableBodyAnnotation(block.contents);
    if (!found) continue;
    const { template, params } = found.data;
    if (isMediaAnnotationName(template) || !hasTemplate(template)) continue;

    block.template = resolveTemplateName(template);
    if (Object.keys(params).length > 0) {
      block.templateOverrides = params;
      applyBlockMeta(block, coerceAnnotationValues(params).blockMeta);
    }
    block.contents = found.strippedContents;
    block.promotedBodyAnnotation = found.data;
  }
}

function expandStandaloneAnnotations(
  blocks: Block[],
  makeId: (parsed: ParsedAnnotation) => string,
  defaultDuration: number,
): Block[] {
  const out: Block[] = [];
  for (const block of blocks) {
    // An accessory block's tags are its own business, never slides.
    if (isAccessoryBlock(block)) {
      out.push(block);
      continue;
    }
    if (block.children && block.children.length > 0) {
      block.children = expandStandaloneAnnotations(block.children, makeId, defaultDuration);
    }
    const { leading, blocks: produced } = extractTemplateBlocksFromContents(block.contents, {
      makeId,
      defaultDuration,
    });
    if (produced.length === 0) {
      out.push(block);
      continue;
    }
    block.contents = leading;

    // Container templates (diagram/drawing/layout) are excluded: their
    // children are consumed by the parent's render as nodes/shapes, so a
    // produced block nested there would become a diagram node rather than a
    // slide — and would suppress the parent's ASCII-fence parsing
    // ("native children win"). Those keep the sibling slot.
    const real = realChildren(block);
    const nestable = real.length > 0 && !isContainerTemplate(block.template);
    if (nestable) {
      block.children = [...produced, ...block.children!];
      out.push(block);
    } else if (real.length === 0 && block.children && block.children.length > 0) {
      // Only accessory blocks sit under this block. In the source they follow
      // the produced blocks (they come after the body), so they move out with
      // them to keep that order; each still names its owner in `of`. Pruned,
      // the tree is exactly the one the document makes without them.
      const accessory = block.children;
      delete block.children;
      out.push(block, ...produced, ...accessory);
    } else {
      out.push(block, ...produced);
    }
  }
  return out;
}

export function markdownToDoc(markdownDoc: MarkdownDocument, options?: MarkdownToDocOptions): Doc {
  const articleId = options?.articleId ?? 'markdown-doc';
  const defaultTemplate = options?.defaultTemplate ?? 'sectionHeader';
  const defaultDuration = options?.defaultDuration ?? 5;
  const idGenerator = options?.generateId ? null : createIdGenerator();
  const generateId = options?.generateId ?? idGenerator!;

  let rootBlocks: Block[] = [];
  const diagnostics: DocDiagnostic[] = [];
  let headingIndex = 0;
  // Accessory blocks number within their own namespace, never the shared
  // slug counter: adding a summary must not renumber a real block's id.
  const accessoryIdCounts = new Map<string, number>();
  let preamble: Block | null = null;

  function nextAccessoryId(base: string): string {
    const count = (accessoryIdCounts.get(base) ?? 0) + 1;
    accessoryIdCounts.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  }

  // Stack tracks the nesting context: each entry is a block and its heading depth.
  // We push when we go deeper, pop when we come back up.
  const stack: Array<{ block: Block; depth: number }> = [];

  // Accumulator for content nodes that appear before any heading (preamble)
  // or between the current heading and the next heading/sub-heading.
  let pendingContents: MarkdownBlockNode[] = [];
  let currentBlock: Block | null = null;

  function flushContents() {
    if (currentBlock && pendingContents.length > 0) {
      currentBlock.contents = (currentBlock.contents ?? []).concat(pendingContents);
      pendingContents = [];
    }
  }

  const nestedAccessoryCounts = new Map<string, number>();

  /**
   * What makes this heading an accessory block, if anything: its tag names
   * an accessory type, or it sits inside one. `parent` is the block it
   * nests under (null at the top level).
   */
  function accessoryInfo(
    heading: MarkdownHeading,
    parent: Block | null,
  ): Block['accessoryBlock'] | undefined {
    if (parent?.accessoryBlock) {
      const outer = parent.accessoryBlock;
      return {
        type: outer.type,
        ...(outer.of !== undefined ? { of: outer.of } : {}),
        within: outer.within ?? parent.id,
      };
    }
    const type = heading.templateAnnotation?.template;
    if (!isAccessoryBlockType(type)) return undefined;
    const named = heading.templateAnnotation?.params?.[ACCESSORY_BLOCK_OWNER_PARAM]?.trim();
    const of = named || parent?.id || preamble?.id;
    return { type, ...(of ? { of } : {}) };
  }

  function makeBlock(heading: MarkdownHeading | null, parent: Block | null = null): Block {
    const accessory = heading ? accessoryInfo(heading, parent) : undefined;

    // Pandoc `{#id}` overrides slug-from-heading when present. Pinned ids
    // are reserved in the slug generator so a later un-pinned heading with
    // the same slugified text doesn't collide. Accessory blocks take ids
    // from their own namespace instead (a `{#id}` on one round-trips but is
    // not its id), so they never shift a real block's id or index.
    let id: string;
    if (accessory?.within !== undefined) {
      const count = (nestedAccessoryCounts.get(accessory.within) ?? 0) + 1;
      nestedAccessoryCounts.set(accessory.within, count);
      id = `${accessory.within}~${count}`;
    } else if (accessory) {
      id = nextAccessoryId(`${accessory.of ?? ''}~${accessory.type}`);
    } else {
      const pandocId = heading?.attributes?.id;
      id = pandocId ? pandocId : heading ? generateId(heading, headingIndex++) : 'preamble';
      if (pandocId && idGenerator) {
        idGenerator.reserve(pandocId);
      }
    }

    // Use template from annotation if present, otherwise fall back to default.
    // Legacy template ids (e.g. `titleBlock`) are normalized to their canonical
    // short form (`title`) so downstream comparisons can rely on the new names
    // without sprinkling alias resolution everywhere. An accessory block has
    // no template: it is never drawn. Its tag still round-trips, because
    // `docToMarkdown` re-emits the parsed annotation for a template-less block.
    const annotation = heading?.templateAnnotation;
    const rawTemplate = accessory
      ? undefined
      : (annotation?.template ?? (heading ? defaultTemplate : undefined));
    const template = rawTemplate != null ? resolveTemplateName(rawTemplate) : undefined;

    // Extract heading text so templates (e.g. sectionHeader) that expect a
    // `title` property receive it without having to reach into sourceHeading.
    const title = heading ? extractPlainText(heading) : undefined;

    const block: Block = {
      id,
      startTime: 0,
      duration: defaultDuration,
      audioSegment: 0,
      template,
      ...(heading ? { sourceHeading: heading } : {}),
      ...(title ? { title } : {}),
      ...(accessory ? { accessoryBlock: accessory } : {}),
    };
    if (!heading) preamble = block;

    // {[…]} template params → templateOverrides (template-specific overrides).
    // Known block-meta keys (duration, startTime, x, y, connectsTo) are *also*
    // honored in the squiggly form, so an author — or the timeline editor —
    // can write `{[duration=8]}` instead of the Pandoc `{duration=8}` block.
    // The raw params still flow to `templateOverrides` for round-tripping; the
    // Pandoc attribute block applied below wins when a key appears in both.
    if (annotation?.params) {
      block.templateOverrides = annotation.params;
      applyBlockMeta(block, coerceAnnotationValues(annotation.params).blockMeta);
    }

    // Pandoc {#id .class key=value} attributes → block-level fields.
    const attrs = heading?.attributes;
    if (attrs) {
      if (attrs.blockMeta) {
        applyBlockMeta(block, attrs.blockMeta);
      }
      if (attrs.classes && attrs.classes.length > 0) {
        block.classes = attrs.classes;
      }
      if (attrs.metadata && Object.keys(attrs.metadata).length > 0) {
        block.metadata = attrs.metadata;
      }
    }

    return block;
  }

  for (const node of markdownDoc.children) {
    if (node.type === 'heading') {
      const heading = node as MarkdownHeading;
      const depth = heading.depth;

      // Flush any accumulated content to the current block
      flushContents();

      // Find where this heading fits in the hierarchy: pop blocks from the
      // stack until the top is a parent with lower depth (or none is left).
      // The parent is known before the block is made, because whether a
      // heading is an accessory block — and whose — depends on it.
      while (stack.length > 0 && stack[stack.length - 1].depth >= depth) {
        stack.pop();
      }
      const parent = stack.length > 0 ? stack[stack.length - 1].block : null;
      const newBlock = makeBlock(heading, parent);

      if (!parent) {
        // The first heading: a preamble block (content before any heading)
        // goes first.
        if (currentBlock && !currentBlock.sourceHeading && !rootBlocks.includes(currentBlock)) {
          rootBlocks.push(currentBlock);
        }
        // A root-level block (the same level as the root or shallower).
        rootBlocks.push(newBlock);
      } else {
        // Deeper — child of the current stack top
        if (!parent.children) parent.children = [];
        parent.children.push(newBlock);
      }
      stack.push({ block: newBlock, depth });

      currentBlock = newBlock;
    } else {
      // Non-heading block node — accumulate as content
      if (!currentBlock) {
        // Content before any heading → create preamble block
        currentBlock = makeBlock(null);
      }
      pendingContents.push(node);
    }
  }

  // Flush remaining content
  flushContents();

  // If we only had preamble content (no headings at all), push it
  if (currentBlock && !currentBlock.sourceHeading && !rootBlocks.includes(currentBlock)) {
    rootBlocks.push(currentBlock);
  }

  // Lift standalone body-level media annotations (`{[audio …]}` / `{[video …]}`)
  // into typed clips: block-anchored clips ride on `block.media`; clips flagged
  // `anchor=document` collect into the doc-level `documentMedia`. Done before
  // the reading-time pass so annotation text doesn't inflate block durations.
  // An accessory block's body is left alone: a clip written in a summary is
  // part of the summary, not narration or a clip of the presentation.
  const documentMedia: MediaClip[] = [];
  for (const block of flattenContentBlocks(rootBlocks)) {
    const {
      media,
      documentMedia: docMedia,
      remaining,
    } = extractMediaFromContents(
      block.contents,
      (src, i) => `${block.id}-media-${i}-${src.replace(/[^a-zA-Z0-9]+/g, '-')}`,
      block.id,
    );
    if (media.length > 0) block.media = media;
    if (docMedia.length > 0) documentMedia.push(...docMedia);
    if (block.contents) block.contents = remaining;
  }

  // A preamble block that held only document-media annotations is now empty —
  // drop it so a doc-spanning narration doesn't leave a phantom 5s block at the
  // top of the timeline. Only the heading-less preamble (rootBlocks[0]) can be
  // emptied this way.
  if (
    rootBlocks.length > 0 &&
    !rootBlocks[0].sourceHeading &&
    (rootBlocks[0].contents?.length ?? 0) === 0 &&
    (rootBlocks[0].children?.length ?? 0) === 0 &&
    !rootBlocks[0].media
  ) {
    rootBlocks.shift();
  }

  // Promote a misplaced block-type tag that an author (usually an LLM) put in a
  // block's BODY onto its heading block. Understood immediately (the tag is
  // stripped from the rendered body); the source relocation to the heading is
  // lazy — `docToMarkdown` re-emits it in the body until the block is edited.
  // Runs after media extraction (media names keep their meaning) and before the
  // heading-less standalone pass (a promoted tag is removed from `contents`
  // first, so it isn't also lifted into a separate block).
  promoteBodyAnnotations(flattenContentBlocks(rootBlocks));

  // Standalone `{[templateName …]}` paragraphs (non-media) become heading-less
  // template blocks; the body after each one, up to the next annotation,
  // becomes its `contents`. Done after media extraction (so media names keep
  // their meaning) and before structured-data parsing (so `json data` fences
  // attach to the produced blocks). Produced blocks land at the document
  // position right after the containing block's contents — see
  // {@link expandStandaloneAnnotations} for why that is a leading child of a
  // block with sub-headings and a sibling otherwise.
  const makeStandaloneId = (parsed: ParsedAnnotation): string => {
    const base = parsed.params.title ?? parsed.template ?? 'block';
    return idGenerator ? idGenerator.fromText(base) : slugify(base);
  };
  rootBlocks = expandStandaloneAnnotations(rootBlocks, makeStandaloneId, defaultDuration);
  // A leading preamble whose entire body was consumed into standalone blocks
  // is now empty — drop it so it doesn't leave a phantom slide.
  if (
    rootBlocks.length > 0 &&
    !rootBlocks[0].sourceHeading &&
    !rootBlocks[0].standaloneAnnotation &&
    (rootBlocks[0].contents?.length ?? 0) === 0 &&
    (rootBlocks[0].children?.length ?? 0) === 0 &&
    !rootBlocks[0].media
  ) {
    rootBlocks.shift();
  }

  const allBlocks = flattenBlocks(rootBlocks);
  // The blocks whose bodies are read as content: everything but accessory
  // blocks and what is nested in them.
  const contentBlocks = flattenContentBlocks(rootBlocks);

  // Structured template data: ```json data / ```yaml data fences in a
  // block's body parse into `templateData`; for dataTable blocks the first
  // GFM table supplies headers/rows when not explicitly provided. Parse
  // failures degrade gracefully (the fence stays visible as code) and are
  // recorded as diagnostics.
  for (const block of contentBlocks) {
    applyStructuredData(block, diagnostics);
  }
  // A chart or data table may plot a table written in another section
  // (`{[barChart data=#q3-results]}`). Resolved after every block's own
  // structured data, so a block with its own table keeps it.
  resolveTableReferences(contentBlocks, diagnostics);

  // Explicitly diagram-annotated blocks whose body is a single eligible
  // ASCII-art fence get nodes/edges derived from it — no detection
  // threshold, the author asked for a diagram. Children-driven diagrams
  // and author `json data` node lists win over the fence.
  for (const block of contentBlocks) {
    applyAsciiDiagramData(block, diagnostics);
    applyTimelineData(block, diagnostics);
    applyTreeData(block, diagnostics);
  }

  // Content-aware template auto-pick (default on): unannotated heading
  // blocks whose body carries a strong signal get the matching template
  // plus inputs derived from that body. Strict derivation — when the
  // essential input can't be built (e.g. feature without an image src),
  // the block keeps the structural default.
  const autoLevel = frontmatterAutoTemplates(markdownDoc, options?.autoTemplates ?? true);
  if (autoLevel) {
    applyAutoTemplates(rootBlocks, resolveTemplateName(defaultTemplate), {
      featureIndex: 0,
      concepts: autoLevel !== 'structural',
    });
  }

  // Timeline parsing is intentionally tolerant and can retain unresolved
  // branch declarations as warnings. Surface those after auto-template
  // selection so both explicit and auto-derived timeline blocks participate.
  for (const block of contentBlocks) collectTimelineWarnings(block, diagnostics);

  // A concept template that cannot draw its own picture draws cards (or a
  // process, or a list) instead of a broken diagram. That is right for a
  // reader and silent for an author, so say what was asked for and why it
  // was not drawn.
  for (const block of contentBlocks) collectShapeWarning(block, diagnostics);

  // Duplicate ids make connections and navigation ambiguous. Generated
  // slugs are already deduped; this catches author-pinned `{#id}` clashes.
  const seenIds = new Map<string, Block>();
  for (const block of allBlocks) {
    if (seenIds.has(block.id)) {
      diagnostics.push({
        severity: 'error',
        code: 'duplicate-id',
        message: `Duplicate block id "${block.id}" — later connections and links are ambiguous`,
        blockId: block.id,
        ...lineOf(block),
      });
    } else {
      seenIds.set(block.id, block);
    }
  }

  // connectsTo targets must resolve to a block id in this doc.
  for (const block of contentBlocks) {
    for (const conn of block.connectsTo ?? []) {
      if (!seenIds.has(conn.target)) {
        diagnostics.push({
          severity: 'warning',
          code: 'unresolved-connection',
          message: `Block "${block.id}" connects to unknown target "${conn.target}"`,
          blockId: block.id,
          ...lineOf(block),
        });
      }
    }
  }

  // Calculate reading-time-based durations and generate captions
  const minDuration = 3; // seconds — minimum for blocks with little/no text

  // First pass: compute duration from body-content reading time, held open
  // for any video the block plays (an authored out-point is known here; a
  // file's own length arrives later through `applyVideoDurations`).
  // Skip blocks that pinned an explicit duration via a heading attribute —
  // author intent wins over reading-time heuristics.
  for (const block of allBlocks) {
    // An accessory block takes no time: it is never shown or spoken.
    if (isAccessoryBlock(block)) {
      block.duration = 0;
      continue;
    }
    if (pinnedMeta(block).duration != null) continue;
    const bodyText = getBlockBodyText(block);
    const estimate =
      bodyText.length > 0
        ? Math.max(minDuration, estimateReadingTime(bodyText).seconds)
        : defaultDuration;
    block.duration = Math.max(estimate, blockVideoLength(block) ?? 0);
  }

  // Second pass: start times, caption phrases, and document-timed videos.
  const { phrases, duration: totalDuration } = sequenceBlockTimeline(allBlocks, documentMedia);

  // `generatedAt` is only stamped when the caller provides a timestamp —
  // conversion itself never reads the clock, so identical markdown always
  // converts to an identical Doc.
  const captions: CaptionTrack | undefined =
    phrases.length > 0
      ? {
          phrases,
          ...(options?.captionsGeneratedAt ? { generatedAt: options.captionsGeneratedAt } : {}),
          version: 1,
        }
      : undefined;

  const customTemplates = readCustomTemplatesFromFrontmatter(markdownDoc.frontmatter);
  const customThemes = readCustomThemesFromFrontmatter(markdownDoc.frontmatter);
  const themeId = readFrontmatterThemeId(markdownDoc.frontmatter);
  const motion = readFrontmatterMotion(markdownDoc.frontmatter);
  const doc: Doc = {
    articleId,
    duration: totalDuration,
    blocks: rootBlocks,
    audio: {
      segments: [],
    },
    ...(captions ? { captions } : {}),
    ...(markdownDoc.frontmatter ? { frontmatter: markdownDoc.frontmatter } : {}),
    ...(themeId ? { themeId } : {}),
    ...(motion ? { motion } : {}),
    ...(customTemplates ? { customTemplates } : {}),
    ...(customThemes ? { customThemes } : {}),
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
    ...(documentMedia.length > 0 ? { documentMedia } : {}),
  };

  // Auto-generate the cover startBlock (frontmatter title → shallowest
  // heading → file name)
  if (options?.generateCoverBlock ?? true) {
    const coverConfig = buildStartBlock(markdownDoc, rootBlocks, options?.fileName);
    if (coverConfig) {
      doc.startBlock = coverConfig;
    }
  }

  return doc;
}

/**
 * Lay blocks end to end from t=0 (MUTATES `blocks` and `documentMedia`):
 * each block without a pinned `startTime` starts where the previous one ended,
 * a pinned block keeps its start but still advances the cursor by its
 * duration, and its body's sentences become evenly spaced caption phrases.
 * An unlocked HTML video with no authored start begins with its owning block.
 * Returns the phrases and the end of the last block.
 *
 * `markdownToDoc` and {@link applyVideoDurations} share this, so a re-timed
 * doc is laid out exactly as a fresh conversion would lay it out.
 */
function sequenceBlockTimeline(
  blocks: Block[],
  documentMedia: MediaClip[],
): { phrases: CaptionPhrase[]; duration: number } {
  const phrases: CaptionPhrase[] = [];
  let currentTime = 0;
  for (const block of blocks) {
    // An accessory block takes no time and has no captions; it sits where
    // its place in the document falls, so nothing after it moves.
    if (isAccessoryBlock(block)) {
      block.startTime = currentTime;
      block.duration = 0;
      continue;
    }
    const explicitStart = pinnedMeta(block).startTime;
    if (explicitStart == null) {
      block.startTime = currentTime;
    }

    // Generate caption phrases from the block's body content
    const bodyText = getBlockBodyText(block);
    if (bodyText.length > 0) {
      const sentences = splitIntoSentences(bodyText);
      if (sentences.length > 0) {
        const timePerSentence = block.duration / sentences.length;
        for (let i = 0; i < sentences.length; i++) {
          phrases.push({
            text: sentences[i],
            startTime: currentTime + i * timePerSentence,
            endTime: currentTime + (i + 1) * timePerSentence,
            audioSegment: 0,
          });
        }
      }
    }

    currentTime += block.duration;
  }

  // An unlocked HTML video is document-timed. On the first unlock it has no
  // explicit absolute start yet, so begin it where its owning block begins.
  // Once the timeline moves it, `data-squisq-video-start-at` is authored and
  // that explicit value wins on every subsequent parse.
  const blockById = new Map(blocks.map((block) => [block.id, block]));
  for (const clip of documentMedia) {
    if (
      clip.lockToBlock === false &&
      clip.origin?.format === 'html' &&
      !/\bdata-squisq-video-start-at\s*=/i.test(clip.origin.raw ?? '')
    ) {
      clip.startAt = blockById.get(clip.origin.blockId)?.startTime ?? 0;
    }
  }

  return { phrases, duration: currentTime };
}

/** Lengths below this are rounding noise, not a block that needs to grow. */
const VIDEO_FLOOR_EPSILON = 1e-3;

/**
 * Hold each block open for the videos it plays, using media lengths the pure
 * conversion could not know (see `doc/videoTiming.ts`). `markdownToDoc`
 * already floors blocks with an authored out-point; this adds the files'
 * own lengths — typically measured in a browser — and re-lays the timeline
 * (start times, caption phrases, document-timed videos, `doc.duration`)
 * exactly as conversion does.
 *
 * Run it on `markdownToDoc` output, BEFORE `resolveAudioMapping`: recorded
 * narration then re-times the blocks it covers and keeps precedence, and the
 * re-layout here cannot disturb it. A block with a pinned `duration=` keeps it.
 *
 * Pure: returns `doc` itself when no block needs to grow (so memoized
 * consumers see no change), otherwise a new Doc whose block tree is copied —
 * the input is never mutated.
 */
export function applyVideoDurations(doc: Doc, lookup: VideoDurationLookup): Doc {
  const grownBy = new Map<Block, number>();
  for (const block of flattenContentBlocks(doc.blocks)) {
    if (pinnedMeta(block).duration != null) continue;
    const floor = blockVideoLength(block, lookup);
    if (floor != null && floor > block.duration + VIDEO_FLOOR_EPSILON) grownBy.set(block, floor);
  }
  if (grownBy.size === 0) return doc;

  const copy = (blocks: Block[]): Block[] =>
    blocks.map((block) => ({
      ...block,
      ...(grownBy.has(block) ? { duration: grownBy.get(block)! } : {}),
      ...(block.children ? { children: copy(block.children) } : {}),
    }));
  const blocks = copy(doc.blocks);
  const documentMedia = doc.documentMedia?.map((clip) => ({ ...clip }));
  const { phrases, duration } = sequenceBlockTimeline(flattenBlocks(blocks), documentMedia ?? []);

  return {
    ...doc,
    blocks,
    duration,
    ...(doc.captions ? { captions: { ...doc.captions, phrases } } : {}),
    ...(documentMedia ? { documentMedia } : {}),
  };
}

// ============================================
// Utilities
// ============================================

/**
 * Flatten a nested block tree into a depth-first ordered array.
 * Useful for calculating sequential timing or iterating all blocks.
 */
export function flattenBlocks(blocks: Block[]): Block[] {
  const result: Block[] = [];
  for (const block of blocks) {
    result.push(block);
    if (block.children) {
      result.push(...flattenBlocks(block.children));
    }
  }
  return result;
}

/**
 * Flatten the block tree into the list of *independently renderable*
 * blocks — like {@link flattenBlocks}, but it does NOT descend into the
 * children of a container template (`diagram`, `drawing`; see
 * `isContainerTemplate`). Those children are consumed by the parent's
 * render (as nodes / shapes), so they must not also surface as their own
 * slides or sections.
 *
 * Accessory blocks (`doc/accessoryBlocks.ts`) are side information, never
 * rendered, so they and what is nested in them are left out too.
 *
 * Use this anywhere a doc is flattened for rendering (slideshow, video,
 * static pages). Use {@link flattenBlocks} when you genuinely need every
 * block regardless of role — validation, timing, duplicate-id checks.
 */
export function flattenRenderableBlocks(blocks: Block[]): Block[] {
  const result: Block[] = [];
  for (const block of blocks) {
    if (isAccessoryBlock(block)) continue;
    result.push(block);
    if (block.children && !isContainerTemplate(block.template)) {
      result.push(...flattenRenderableBlocks(block.children));
    }
  }
  return result;
}

/**
 * Count the total number of blocks in a nested tree (including children at
 * all levels). Accessory blocks are side information about a block, not
 * blocks of the document, so they are not counted.
 */
export function countBlocks(blocks: Block[]): number {
  let count = 0;
  for (const block of blocks) {
    if (isAccessoryBlock(block)) continue;
    count += 1;
    if (block.children) {
      count += countBlocks(block.children);
    }
  }
  return count;
}

/**
 * Get the heading depth for a block. Returns 0 for preamble blocks (no heading).
 */
export function getBlockDepth(block: Block): number {
  return block.sourceHeading?.depth ?? 0;
}

// ============================================
// Internal helpers
// ============================================

/** Source line of a block's heading, when position info is available. */
function lineOf(block: Block): { line: number } | Record<string, never> {
  const line = block.sourceHeading?.position?.start.line;
  return line != null ? { line } : {};
}

/**
 * Populate `block.templateData` from structured body content:
 * 1. Every ```json data / ```yaml data fence in the body merges its parsed
 *    object in (later fences override earlier keys).
 * 2. For table-fed blocks (`dataTable` + the chart family), the first GFM
 *    table supplies headers/rows/align unless the author already provided
 *    them via a fence or `{[…]}` params.
 * Parse failures are recorded on `diagnostics` and skip the fence.
 */
function applyStructuredData(block: Block, diagnostics: DocDiagnostic[]): void {
  let data: Record<string, unknown> | undefined;

  for (const node of block.contents ?? []) {
    if (node.type !== 'code' || !isDataFence(node)) continue;
    const result = parseDataFence(node);
    if (result.error) {
      diagnostics.push({
        severity: 'error',
        code: 'data-fence-parse',
        message: `Data fence in block "${block.id}": ${result.error}`,
        blockId: block.id,
        ...(node.position ? { line: node.position.start.line } : lineOf(block)),
      });
      continue;
    }
    data = { ...data, ...result.data };
  }

  if (TABLE_FED_TEMPLATES.has(resolveTemplateName(block.template ?? ''))) {
    const provided = (key: string) =>
      (data && key in data) || (block.templateOverrides && key in block.templateOverrides);
    if (!provided('headers') && !provided('rows')) {
      const table = findFirstTable(block.contents);
      if (table) {
        data = { ...extractTableData(table), ...data };
      }
    }
  }

  if (data && Object.keys(data).length > 0) {
    block.templateData = data;
  }
}

/**
 * Fill `templateData.nodes`/`edges` for an explicitly `{[diagram]}`-annotated
 * block whose body is exactly one eligible ASCII-art fence. Runs without the
 * detection threshold (explicit annotation = author intent), unconditionally
 * of the autoTemplates switches. The fence stays in `contents`, untouched.
 */
function applyAsciiDiagramData(block: Block, diagnostics: DocDiagnostic[]): void {
  if (resolveTemplateName(block.template ?? '') !== 'diagram') return;
  if (block.children && block.children.length > 0) return; // native children win
  if (block.templateData && 'nodes' in block.templateData) return; // author data wins
  const fences = (block.contents ?? []).filter((n): n is MarkdownCodeBlock => n.type === 'code');
  if (fences.length !== 1 || !isEligibleAsciiFenceLang(fences[0].lang)) return;
  const parsed = parseAsciiDiagram(fences[0].value);
  if (parsed.nodes.length === 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'ascii-diagram-parse',
      message: `Diagram block "${block.id}": code fence did not parse as an ASCII diagram`,
      blockId: block.id,
    });
    return;
  }
  const { nodes, edges } = asciiDiagramToTemplateData(parsed);
  block.templateData = { nodes, edges, ...block.templateData };
}

/**
 * Fill `templateData.items` for an explicitly `{[tree]}`-annotated block
 * whose body is one eligible ASCII tree fence (or a nested list). Runs
 * without the detection threshold (explicit annotation = author intent).
 */
function applyTreeData(block: Block, diagnostics: DocDiagnostic[]): void {
  if (resolveTemplateName(block.template ?? '') !== 'tree') return;
  if (block.templateData && 'items' in block.templateData) return; // author data wins
  const derived = deriveTemplateInputs('tree', block.title ?? '', block.contents);
  if (!derived || !Array.isArray(derived.items) || derived.items.length === 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'tree-parse',
      message: `Tree block "${block.id}": body did not parse as a tree`,
      blockId: block.id,
    });
    return;
  }
  block.templateData = { ...derived, ...block.templateData };
}

/**
 * Fill `templateData.tracks`/`links` for an explicitly `{[timeline]}`-
 * annotated block whose body is one eligible ASCII timeline fence.
 */
function applyTimelineData(block: Block, diagnostics: DocDiagnostic[]): void {
  if (resolveTemplateName(block.template ?? '') !== 'timeline') return;
  if (block.templateData && 'tracks' in block.templateData) return; // author data wins
  const derived = deriveTemplateInputs('timeline', block.title ?? '', block.contents);
  if (!derived || !Array.isArray(derived.tracks) || derived.tracks.length === 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'timeline-parse',
      message: `Timeline block "${block.id}": body did not parse as an ASCII timeline`,
      blockId: block.id,
    });
    return;
  }
  block.templateData = { ...derived, ...block.templateData };
}

/**
 * A `template-shape-unmet` warning for a block whose author chose a concept
 * template its items cannot fill: `{[matrix]}` over three items, `{[venn]}`
 * with no second set. A shape picked automatically always fits, and a bare
 * heading shows sample items, so only annotated blocks with ideas are checked.
 */
function collectShapeWarning(block: Block, diagnostics: DocDiagnostic[]): void {
  if (!block.sourceHeading?.templateAnnotation?.template && !block.promotedBodyAnnotation) return;
  const template = conceptTemplate(resolveTemplateName(block.template ?? ''));
  if (!template) return;
  const given = (block.templateData as { items?: unknown } | undefined)?.items;
  const items = Array.isArray(given) ? given : extractConceptItems(block.contents);
  if (!items.length) return;
  const downgrade = conceptDowngrade(template, items);
  if (!downgrade) return;
  diagnostics.push({
    severity: 'warning',
    code: 'template-shape-unmet',
    message: `Block "${block.id}" asks for ${template} but is drawn as ${
      downgrade.drawsAs === 'list' ? 'a list' : downgrade.drawsAs
    }: ${downgrade.reason}`,
    blockId: block.id,
    ...lineOf(block),
  });
}

function collectTimelineWarnings(block: Block, diagnostics: DocDiagnostic[]): void {
  if (resolveTemplateName(block.template ?? '') !== 'timeline') return;
  if (!block.templateData || !('tracks' in block.templateData)) return;
  const fences = (block.contents ?? []).filter(
    (node): node is MarkdownCodeBlock =>
      node.type === 'code' && isEligibleAsciiTimelineFenceLang(node.lang),
  );
  if (fences.length !== 1) return;
  for (const warning of parseAsciiTimeline(fences[0].value).warnings) {
    const unresolved = /^unresolved-link\((.+)\)$/.exec(warning);
    diagnostics.push({
      severity: 'warning',
      code: unresolved ? 'timeline-unresolved-link' : 'timeline-parse-warning',
      message: unresolved
        ? `Timeline block "${block.id}": unresolved branch ${unresolved[1]}`
        : `Timeline block "${block.id}": ${warning}`,
      blockId: block.id,
    });
  }
}

/**
 * The auto-template level in force: the caller's option, lowered by the
 * `squisq-auto-templates` frontmatter key (`false` turns picking off,
 * `structural` keeps lists plain). Frontmatter never raises what the caller
 * turned down.
 */
function frontmatterAutoTemplates(
  markdownDoc: MarkdownDocument,
  option: boolean | 'structural',
): boolean | 'structural' {
  if (!option) return false;
  const v = markdownDoc.frontmatter?.['squisq-auto-templates'];
  if (v === false || v === 'false' || v === 'off' || v === 'no' || v === 0) return false;
  if (v === 'structural' || v === 'basic') return 'structural';
  return option;
}

/**
 * Walk heading blocks and apply content-aware templates to the ones that
 * still hold the structural default. Children of container templates
 * (diagram/drawing/layout) are consumed by their parent and never
 * re-templated. `state.featureIndex` alternates left/right feature
 * composition across the document.
 */
function applyAutoTemplates(
  blocks: Block[],
  resolvedDefault: string,
  state: { featureIndex: number; concepts: boolean },
): void {
  for (const block of blocks) {
    // An accessory block is never drawn, so nothing in it is picked.
    if (isAccessoryBlock(block)) continue;
    // A promoted body annotation is author-intended — treat it as annotated so a
    // promoted `{[sectionHeader]}` (== default) isn't re-picked by auto-template.
    const annotated =
      !!block.sourceHeading?.templateAnnotation?.template || !!block.promotedBodyAnnotation;
    if (block.sourceHeading && !annotated && block.template === resolvedDefault) {
      const profile = profileBlockContents(block.contents ?? [], { heading: block.title });
      let picked = pickAutoTemplate(profile, state.featureIndex, { concepts: state.concepts });
      // A list whose drawing would drop something (a link, a seventh item)
      // stays the list it is.
      const drawn = !!picked && picked !== 'list' && profile.listShape?.template === picked;
      if (drawn && !autoTemplatePreservesContent(picked!, block.contents)) picked = 'list';
      if (picked && autoTemplatePreservesContent(picked, block.contents)) {
        const derived = deriveTemplateInputs(picked, block.title ?? '', block.contents, {
          preserveSourceHeading: true,
        });
        // What the shape adds to the items: an order to draw them in, `versus`.
        const shaped =
          profile.bodyTemplate?.template === picked
            ? profile.bodyTemplate?.inputs
            : drawn && picked !== 'list'
              ? profile.listShape?.inputs
              : undefined;
        const inputs = derived && { ...derived, ...shaped };
        if (inputs) {
          if (picked === 'leftFeature' || picked === 'rightFeature') state.featureIndex += 1;
          block.template = picked;
          block.autoTemplate = true;
          // Author-provided structured data (```json data fences) wins
          // over derived inputs.
          block.templateData = { ...inputs, ...block.templateData };
        }
      }
    }
    if (block.children && block.children.length > 0 && !isContainerTemplate(block.template)) {
      applyAutoTemplates(block.children, resolvedDefault, state);
    }
  }
}

/**
 * Extract the plain text from a block's body contents (excluding heading text).
 *
 * Exported because the narration script builder and the narration timing
 * resolver must derive the *same* spoken text per block that captions and
 * reading-time use — one source of truth for "what does this block say".
 */
export function getBlockBodyText(block: Block): string {
  if (!block.contents || block.contents.length === 0) return '';
  // A fence consumed as diagram data must not feed reading-time/captions —
  // 20 lines of box-drawing art would add ~30s of duration and captions
  // that "read" border runs aloud.
  const tmpl = resolveTemplateName(block.template ?? '');
  const consumedFence =
    (tmpl === 'diagram' && block.templateData !== undefined && 'nodes' in block.templateData) ||
    (tmpl === 'timeline' && block.templateData !== undefined && 'tracks' in block.templateData) ||
    (tmpl === 'tree' && block.templateData !== undefined && 'items' in block.templateData);
  // Join with newlines to preserve paragraph/list-item boundaries.
  // splitIntoPhrases uses these newlines as natural split points.
  // A hosted-video paragraph is a player and a mermaid/svg fence is a
  // picture, not prose: captioning or reading aloud `https://youtu.be/…`,
  // `flowchart LR` or `<path d="…">` says nothing.
  return block.contents
    .filter((node) => !(consumedFence && node.type === 'code'))
    .filter((node) => !isMaterializedMediaNode(node))
    .map((node) => extractPlainText(node))
    .join('\n')
    .trim();
}

/** Maximum words per caption phrase. Long sentences get split at this point. */
const MAX_PHRASE_WORDS = 12;

/**
 * Split text into caption-sized phrases.
 *
 * Splits on:
 * 1. Newlines (paragraph/list-item boundaries from markdown)
 * 2. Sentence endings (.!?) followed by whitespace
 * 3. Long fragments (> MAX_PHRASE_WORDS) at clause boundaries (commas, semicolons, dashes)
 *
 * Merges very short fragments (< 15 chars) with the previous phrase.
 */
function splitIntoSentences(text: string): string[] {
  // First split on newlines (each paragraph/list item becomes separate)
  const lines = text
    .split(/\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // Then split each line on sentence boundaries
  const sentenceRe = /(?<=[.!?])\s+/;
  const fragments: string[] = [];
  for (const line of lines) {
    const sentences = line
      .split(sentenceRe)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    fragments.push(...sentences);
  }

  if (fragments.length === 0) return [];

  // Split long fragments at clause boundaries
  const split: string[] = [];
  for (const frag of fragments) {
    const words = frag.split(/\s+/);
    if (words.length > MAX_PHRASE_WORDS) {
      // Try to split at comma, semicolon, or dash near the midpoint
      const mid = Math.floor(frag.length / 2);
      const clauseRe = /[,;]\s+|\s+—\s+|\s+-\s+/g;
      let bestSplit = -1;
      let bestDist = Infinity;
      let match;
      while ((match = clauseRe.exec(frag)) !== null) {
        const dist = Math.abs(match.index - mid);
        if (dist < bestDist) {
          bestDist = dist;
          bestSplit = match.index + match[0].length;
        }
      }
      if (bestSplit > 0 && bestSplit < frag.length - 5) {
        split.push(frag.slice(0, bestSplit).trim());
        split.push(frag.slice(bestSplit).trim());
      } else {
        split.push(frag);
      }
    } else {
      split.push(frag);
    }
  }

  // Merge very short fragments (< 15 chars) with the previous phrase
  const merged: string[] = [split[0]];
  for (let i = 1; i < split.length; i++) {
    if (split[i].length < 15 && merged.length > 0) {
      merged[merged.length - 1] += ' ' + split[i];
    } else {
      merged.push(split[i]);
    }
  }
  return merged;
}

interface ImageRef {
  url: string;
  alt?: string;
}

/**
 * Walk a parsed HTML sub-tree depth-first for an `<img>` with a `src`.
 * Used to surface images that the WYSIWYG editor serialized as raw HTML
 * (e.g. when an image was resized — markdown's `![alt](url)` shorthand
 * has no width syntax, so resized images round-trip as `<img src width>`).
 */
function findFirstHtmlImage(nodes: HtmlNode[]): ImageRef | undefined {
  for (const node of nodes) {
    if (node.type !== 'htmlElement') continue;
    if (node.tagName === 'img' && node.attributes.src) {
      return { url: node.attributes.src, alt: node.attributes.alt };
    }
    const nested = findFirstHtmlImage(node.children);
    if (nested) return nested;
  }
  return undefined;
}

/**
 * Walk a MarkdownNode tree depth-first to find the first image reference,
 * whether expressed as a markdown image node or a raw HTML `<img>` tag.
 */
function findFirstImage(node: MarkdownNode): ImageRef | undefined {
  if (node.type === 'image') {
    const img = node as { url: string; alt?: string };
    // A clip or recording in image syntax plays inline; it is never a cover picture.
    return mediaKindForUrl(img.url) ? undefined : { url: img.url, alt: img.alt };
  }
  if (node.type === 'htmlBlock' || node.type === 'htmlInline') {
    const html = node as { htmlChildren?: HtmlNode[] };
    if (html.htmlChildren) {
      const found = findFirstHtmlImage(html.htmlChildren);
      if (found) return found;
    }
  }
  if ('children' in node && Array.isArray((node as { children?: unknown[] }).children)) {
    for (const child of (node as { children: MarkdownNode[] }).children) {
      const found = findFirstImage(child);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * The heading block that best represents the document for its cover: the
 * first block carrying the shallowest heading depth. A document's shallowest
 * heading is always a root block (nothing shallower precedes it to nest it),
 * so scanning rootBlocks is sufficient.
 */
function shallowestHeadingBlock(rootBlocks: Block[]): Block | undefined {
  let best: Block | undefined;
  for (const block of rootBlocks) {
    // A top-level summary is about the document, not its title.
    if (isAccessoryBlock(block)) continue;
    const depth = block.sourceHeading?.depth;
    if (depth === undefined) continue;
    const title = block.title ?? extractPlainText(block.sourceHeading!);
    if (!title) continue;
    if (!best || depth < best.sourceHeading!.depth) {
      best = block;
      if (depth === 1) break;
    }
  }
  return best;
}

/** Derive a human-readable cover title from a document's file name. */
function fileNameCoverTitle(fileName: string | undefined): string | undefined {
  if (!fileName) return undefined;
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const stem = base
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stem) return undefined;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

/**
 * Build a StartBlockConfig for the document's cover. The title is resolved in
 * priority order: frontmatter `title:`, then the first occurrence of the
 * shallowest heading (H1, else H2, else H3, …), then a caller-provided file
 * name. Returns undefined only when none of those yields a usable title.
 */
function buildStartBlock(
  markdownDoc: MarkdownDocument,
  rootBlocks: Block[],
  fileName?: string,
): StartBlockConfig | undefined {
  const frontmatterTitle =
    typeof markdownDoc.frontmatter?.title === 'string'
      ? markdownDoc.frontmatter.title.trim()
      : undefined;
  const headingBlock = shallowestHeadingBlock(rootBlocks);
  const headingTitle = headingBlock
    ? (headingBlock.title ?? extractPlainText(headingBlock.sourceHeading!))
    : undefined;

  const title = frontmatterTitle || headingTitle || fileNameCoverTitle(fileName);
  if (!title) return undefined;

  // Subtitle: an explicit per-document frontmatter value wins. Otherwise use
  // the first paragraph directly under the title-bearing heading — or under
  // the leading block when the title came from frontmatter or the file name
  // and the document has no heading at all.
  const frontmatterSubtitle =
    typeof markdownDoc.frontmatter?.subtitle === 'string'
      ? markdownDoc.frontmatter.subtitle.trim()
      : undefined;
  const subtitleBlock = headingBlock ?? rootBlocks.find((block) => !isAccessoryBlock(block));
  // A wrapped source line is one line of the subtitle: the cover breaks only
  // where the author did (a hard break), not mid-sentence after "the new".
  const inferredSubtitle =
    subtitleBlock?.contents?.[0]?.type === 'paragraph'
      ? extractPlainText(subtitleBlock.contents[0], { softBreaks: 'space' })
      : undefined;
  const subtitle = frontmatterSubtitle || inferredSubtitle;

  // Scan the whole document (but not its accessory sections) for the first
  // image to use as the hero
  const firstImage = findFirstImage(withoutAccessorySections(markdownDoc));

  const config: StartBlockConfig = {
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(firstImage ? { heroSrc: firstImage.url, heroAlt: firstImage.alt ?? title } : {}),
    ambientMotion: 'zoomIn',
  };

  return config;
}
