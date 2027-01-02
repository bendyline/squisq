/**
 * PPTX Export
 *
 * Converts a squisq MarkdownDocument (or Doc) into a .pptx file
 * by generating PresentationML + DrawingML XML and assembling the
 * OOXML package.
 *
 * `docToPptx` makes one slide per block of the slideshow projection.
 * `markdownDocToPptx` starts a slide at each H1 or H2 heading (`slideBreak`
 * changes that): the heading becomes the title, the content below the body.
 *
 * Supports:
 * - Theme-based styling (background, text colors, fonts from squisq themes)
 * - Image embedding (pass images as ArrayBuffers via options)
 * - Inline formatting (bold, italic, strikethrough, code, links)
 * - Lists, code blocks, blockquotes, tables, math
 *
 * No third-party pptx library — all XML is generated directly using
 * the shared ooxml/ infrastructure.
 *
 * @example
 * ```ts
 * import { parseMarkdown } from '@bendyline/squisq/markdown';
 * import { markdownDocToPptx } from '@bendyline/squisq-formats/pptx';
 *
 * const md = parseMarkdown('# Slide 1\n\nHello world\n\n## Slide 2\n\nMore content');
 * const bytes = await markdownDocToPptx(md, { themeId: 'documentary' });
 * ```
 */

import type {
  Block,
  Doc,
  ImageFocus,
  Layer,
  PathLayer,
  Position,
  ShapeLayer,
  TextLayer,
  Transition,
  TreeLayerItem,
} from '@bendyline/squisq/schemas';
import {
  ALERT_COLORS_LIGHT,
  alertAccents,
  contrastRatio,
  VIEWPORT_PRESETS,
} from '@bendyline/squisq/schemas';
import type { Theme, ThemeRegistry } from '@bendyline/squisq/schemas';
import {
  buildPreviewDoc,
  coverRepeatsLeadingBlock,
  readDocHeaderFooter,
  createTemplateContext,
  docToMarkdown,
  expandCoverBlock,
  expandDocBlocks,
  flattenRenderableBlocks,
  isAccessoryBlock,
  isGeometryBoundTemplate,
  isTemplateBlock,
  resolveCoverSlideSettings,
  resolvePersistentLayers,
  resolveThemeForDoc,
  shapePath,
  withoutHeaderFooterDirectives,
  withoutPaperDirectives,
} from '@bendyline/squisq/doc';
import { splitIconMarkers } from '@bendyline/squisq/icon-marker';
import type {
  MarkdownDocument,
  MarkdownBlockNode,
  MarkdownInlineNode,
  MarkdownHeading,
  MarkdownParagraph,
  MarkdownBlockquote,
  MarkdownList,
  MarkdownListItem,
  MarkdownCodeBlock,
  MarkdownTable,
  MarkdownTableRow,
  MarkdownHtmlBlock,
  MarkdownMathBlock,
  MarkdownLink,
  MarkdownImage,
  MarkdownInlineIcon,
  MarkdownAlert,
  MarkdownAlertKind,
} from '@bendyline/squisq/markdown';
import {
  isSvgImageSource,
  parseVideoEmbedUrl,
  readAlert,
  readFrontmatterThemeId,
  resolveReferences,
} from '@bendyline/squisq/markdown';

import { createPackage } from '../ooxml/writer.js';
import { RelIdAllocator } from '../ooxml/relIds.js';
import type { Relationship } from '../ooxml/types.js';
import { xmlDeclaration, escapeXml } from '../ooxml/xmlUtils.js';
import {
  buildNotesMasterXml,
  buildNotesSlideXml,
  collectFootnoteDefinitions,
  footnoteIdentifiersIn,
  speakerNoteLines,
  withoutFootnoteDefinitions,
} from './speakerNotes.js';
import {
  buildImageShape,
  fitPicture,
  fitPictures,
  mermaidPictureShapes,
  photoFraming,
  svgImagePictureShapes,
  svgIslandPictureShapes,
  withWholePhotos,
  type EmuRect,
  type PhotoLayer,
} from './pictureLayers.js';
import { readImageDimensions } from '../shared/images.js';
import { EMU_PER_CANVAS_PX, resolveLayerRect, toEmuRect } from './geometry.js';
import {
  buildLayerShape,
  dashXml,
  fillXml,
  officeTypeface,
  parseCssColor,
  solidColorXml,
  textLinkXml,
  type LinkTarget,
} from './drawingXml.js';
import { planDeckBackdrops, type SlidePlan } from './backdrop.js';
import {
  customGeometryXml,
  isStraightLine,
  parseSvgPath,
  pathBounds,
  type PathSegment,
} from './pathGeometry.js';
import { buildLayerTextShape } from './layerText.js';
import { bodyBlocksXml, hasBodyBlocks } from './bodyBlocks.js';
import { bodyTextHeight, bodyTextScale, spaceBefore } from './bodyFit.js';
import { tableLayerXml } from './tables.js';
import {
  buildDeckLayoutXml,
  buildDeckMasterXml,
  buildDeckThemeXml,
  colorBackgroundXml,
  isDarkTheme,
  paintBackgroundXml,
  photoBackgroundXml,
} from './masters.js';
import { estimateSlideTextScale } from './textFit.js';
import { annotatedTransition, buildTransitionXml, transitionNamespaces } from './transitions.js';
import { withTextLinks, type LinkedTableLayer } from './textLinks.js';
import { bulletXml, mergeTextFlows } from './textLists.js';
import { inferMimeType } from '../html/imageUtils.js';
import { containerBlocks, stripHtmlTags, extractPlainText } from '../shared/text.js';
import { toOoxmlHex } from '../shared/ooxmlColor.js';
import { sanitizeOfficeHyperlink } from '../shared/officeHyperlinks.js';
import { withoutBlockTags } from '../shared/blockTags.js';
import {
  fontAwesomeFace,
  fontAwesomeFaces,
  fontAwesomeFontData,
  fontAwesomeGlyph,
  type IconFamily,
} from '../shared/fontAwesome.js';
import {
  inlineNodesToRuns,
  type InlineRunHandlers,
  type InlineRunFormat,
} from '../shared/inlineRuns.js';
import {
  NS_PML,
  NS_DRAWINGML,
  NS_R,
  REL_OFFICE_DOCUMENT,
  REL_SLIDE,
  REL_SLIDE_LAYOUT,
  REL_SLIDE_MASTER,
  REL_THEME,
  REL_HYPERLINK,
  REL_IMAGE,
  REL_FONT,
  REL_NOTES_MASTER,
  REL_NOTES_SLIDE,
  CONTENT_TYPE_PPTX_PRESENTATION,
  CONTENT_TYPE_PPTX_SLIDE,
  CONTENT_TYPE_PPTX_SLIDE_LAYOUT,
  CONTENT_TYPE_PPTX_SLIDE_MASTER,
  CONTENT_TYPE_PPTX_THEME,
  CONTENT_TYPE_PPTX_FONT,
  CONTENT_TYPE_PPTX_NOTES_MASTER,
  CONTENT_TYPE_PPTX_NOTES_SLIDE,
} from '../ooxml/namespaces.js';
import {
  DEFAULT_BODY_SIZE,
  DEFAULT_FONT,
  DEFAULT_TITLE_FONT,
  DEFAULT_CODE_FONT,
  DEFAULT_TITLE_SIZE,
  DEFAULT_CODE_SIZE,
  HYPERLINK_COLOR,
  TITLE_LEFT,
  TITLE_TOP,
  TITLE_WIDTH,
  TITLE_HEIGHT,
  BODY_LEFT,
  BODY_TOP,
  BODY_WIDTH,
  BODY_HEIGHT,
} from './styles.js';
import {
  buildPresentationXml,
  buildSlideMasterXml,
  buildSlideLayoutXml,
  buildThemeXml,
} from './templates.js';

// ============================================
// Public API
// ============================================

/**
 * Options for PPTX export.
 */
export interface PptxExportOptions {
  /** Cancel at bounded export checkpoints. */
  signal?: AbortSignal;
  /** Presentation title (appears in core properties) */
  title?: string;
  /** Presentation author */
  author?: string;
  /** Presentation description */
  description?: string;
  /**
   * Which heading depth triggers a new slide.
   * - `'h1'` — only H1 headings start slides
   * - `'h2'` — H1 and H2 headings start slides (default)
   * - `'heading'` — any heading (H1–H6) starts a slide
   */
  slideBreak?: 'h1' | 'h2' | 'heading';
  /**
   * Receives non-fatal export warnings. Without it, a saved presentation that
   * could not be used is reported with `console.warn`.
   */
  onWarning?: (message: string) => void;
  /** Body font family, in place of the theme's. Without a theme: "Calibri" */
  defaultFont?: string;
  /**
   * Body font size in points for `markdownDocToPptx`. Default: 18. The slides
   * of `docToPptx` size their own text, as in the slideshow, so it only
   * reports the option through `onWarning`.
   */
  defaultFontSize?: number;
  /**
   * Squisq theme ID to apply (e.g., 'documentary', 'cinematic', 'bold').
   * Controls slide background, text colors, and fonts.
   * Falls back to the document's frontmatter `themeId` if not set here.
   */
  themeId?: string;
  /** Explicit caller-owned registry for non-document custom themes. */
  themeRegistry?: ThemeRegistry;
  /**
   * Image data keyed by the path/URL used in markdown.
   * When provided, images are embedded as picture shapes instead of
   * showing `[Image: alt]` placeholders.
   */
  images?: Map<string, ArrayBuffer>;
  /**
   * Pictures of Mermaid diagrams, keyed by the Mermaid source as written in
   * the fence (trimmed). A Mermaid layer with a picture here is drawn as that
   * picture, fitted inside its area; otherwise its source shows as text.
   * `width` / `height` are the picture's display size and set its aspect
   * ratio, which also shapes the slide area reserved for the diagram.
   */
  diagramImages?: Map<string, { data: ArrayBuffer | Uint8Array; width: number; height: number }>;
  /** Permit carefully validated relative hyperlink targets. Default: false. */
  allowRelativeHyperlinks?: boolean;
  /**
   * Include the Doc's managed cover (`startBlock`) as slide 1. Defaults to
   * the document's `squisq-cover-slide` / `cover-slide` setting, then true.
   * MarkdownDocument export is unaffected because it has no managed cover.
   */
  includeCoverSlide?: boolean;
  /** "Today" for the header/footer `{[date]}` (default: the time of export). */
  now?: Date;
}

/**
 * Convert a MarkdownDocument to a .pptx ArrayBuffer.
 */
export async function markdownDocToPptx(
  source: MarkdownDocument,
  options: PptxExportOptions = {},
): Promise<ArrayBuffer> {
  options.signal?.throwIfAborted();
  // This also takes out accessory sections (slide summaries), never slides.
  const doc = withoutBlockTags(resolveReferences(withoutPaperDirectives(source)));
  // Resolve theme from options or frontmatter. The frontmatter lookup
  // accepts the editor's canonical `squisq-theme` key as well as the
  // shorter legacy `themeId` / `theme` aliases — see
  // `readFrontmatterThemeId` for the precedence.
  const themeId = options.themeId ?? readFrontmatterThemeId(doc.frontmatter);
  const style = resolveSlideStyle(themeId, options, doc);

  // The `:::docx-header` / `:::docx-footer` blocks of an earlier Word import
  // are not body text.
  const slides = segmentIntoSlides(
    withoutHeaderFooterDirectives(doc.children),
    options.slideBreak ?? 'h2',
    options.onWarning,
  );

  if (slides.length === 0) {
    slides.push({ bodyNodes: [] });
  }

  const slideXmls: string[] = [];
  const slideContexts: SlideContext[] = [];

  for (let i = 0; i < slides.length; i++) {
    if ((i & 31) === 0) options.signal?.throwIfAborted();
    const ctx = new SlideContext(
      style,
      options.images,
      i,
      options.allowRelativeHyperlinks ?? false,
      options.signal,
    );
    const xml = buildSlideXml(slides[i], ctx);
    slideXmls.push(xml);
    slideContexts.push(ctx);
  }

  const definitions = collectFootnoteDefinitions(doc.children);
  const slideNotes = slides.map((slide) =>
    speakerNoteLines(
      footnoteIdentifiersIn([...(slide.title ?? []), ...slide.bodyNodes]),
      definitions,
    ),
  );
  return buildPptxPackage(
    slideXmls,
    slideContexts,
    options,
    semanticDeckStructure(style),
    slideNotes,
  );
}

/**
 * True when the Doc still carries markdown authoring structure rather than the
 * flat, fully-typed slide list the player consumes. `sourceHeading` is the
 * marker `markdownToDoc` sets on every heading-derived block and the one
 * `buildPreviewDoc` strips, so this is also the guard against projecting an
 * already-projected Doc twice. `applyTransform` output has no `sourceHeading`
 * either — those blocks already ARE typed template inputs.
 */
function needsSlideshowProjection(doc: Doc): boolean {
  return (doc.blocks ?? []).some((block) => !!block.sourceHeading);
}

/**
 * Convert a squisq Doc to a .pptx ArrayBuffer.
 *
 * The deck IS the slideshow rendition: an authored Doc runs through the same
 * `buildPreviewDoc` projection and `expandDocBlocks` expansion the player uses,
 * then its materialized visual layers are mapped to native DrawingML shapes.
 * Without that projection a heading with no `{[template]}` annotation renders
 * through `sectionHeader` — heading only — and silently drops its body prose.
 *
 * Docs with no templates at all retain the semantic Markdown export path for
 * backward compatibility.
 */
export async function docToPptx(doc: Doc, options: PptxExportOptions = {}): Promise<ArrayBuffer> {
  options.signal?.throwIfAborted();
  const effectiveOptions =
    !options.themeId && doc.themeId ? { ...options, themeId: doc.themeId } : options;
  // Footnote definitions become speaker notes; left in, a template draws them
  // as body text on whichever slide holds them (usually the last).
  const definitions = collectDocFootnoteDefinitions(doc.blocks);
  const projects = needsSlideshowProjection(doc);
  let visualDoc = doc;
  if (definitions.size > 0) {
    // A saved presentation matches the whole text, so it is applied before the
    // definitions go.
    const { applySavedPresentation } = await import('@bendyline/squisq/transform');
    visualDoc = withoutDocFootnoteDefinitions(projects ? applySavedPresentation(doc) : doc);
  }
  const slideshowDoc = projects ? buildPreviewDoc(visualDoc) : visualDoc;
  const invalid = slideshowDoc.diagnostics?.find((item) => item.code === 'presentation-invalid');
  if (invalid) {
    const message = `The slides show the sections as written. ${invalid.message}`;
    if (options.onWarning) options.onWarning(message);
    else console.warn(message);
  }
  const flatBlocks = flattenRenderableBlocks(slideshowDoc.blocks);

  // A Doc with no template blocks at all (raw authored layers, or an empty
  // deck) has nothing for the visual path to materialize. Preserve the
  // established semantic exporter for that shape.
  if (!flatBlocks.some(isTemplateBlock)) {
    return markdownDocToPptx(docToMarkdown(doc), effectiveOptions);
  }

  if (effectiveOptions.defaultFontSize !== undefined) {
    effectiveOptions.onWarning?.(
      'PPTX export did not use defaultFontSize: each slide sizes its text as the slideshow does.',
    );
  }
  const theme = resolveExportTheme(doc, effectiveOptions.themeId, effectiveOptions);
  const style = slideStyleFromTheme(theme, effectiveOptions);
  // Mirror the player's rule (`audioMode !== 'synthetic'`): only REAL narration
  // reshapes the block sequence. `buildPreviewDoc` synthesizes a single
  // src-less segment purely as a playback clock, and feeding that to the
  // audio-timed path lets narration pacing merge authored slides away.
  const audioSegments = doc.audio?.segments?.length
    ? slideshowDoc.audio?.segments?.map((segment) => ({
        startTime: segment.startTime,
        duration: segment.duration,
      }))
    : undefined;
  const persistentLayers = resolvePersistentLayers(
    { persistentLayers: doc.persistentLayers },
    theme,
  );
  // Reserve each pictured diagram's own shape on the slide, as the player does.
  const mediaAspectRatios: Record<string, number> = {};
  for (const [source, picture] of effectiveOptions.diagramImages ?? []) {
    if (picture.width > 0 && picture.height > 0) {
      mediaAspectRatios[source] = picture.width / picture.height;
    }
  }
  const includeCover =
    !!doc.startBlock &&
    (effectiveOptions.includeCoverSlide ?? resolveCoverSlideSettings(doc.frontmatter).enabled);
  // A first slide holding only the cover's words is drawn as the cover,
  // keeping its notes, rather than following it as the same words again.
  const coverIsFirstSlide =
    includeCover && coverRepeatsLeadingBlock(doc) && flatBlocks[0]?.id === doc.blocks[0]?.id;
  // The document's header and footer, numbered from the first slide after the
  // cover, whether the cover is a slide of its own or the first block's.
  const { header, footer } = readDocHeaderFooter(doc.frontmatter);
  const headerFooter =
    header || footer
      ? {
          header,
          footer,
          now: effectiveOptions.now ?? new Date(),
          ...(coverIsFirstSlide ? { uncountedSlides: 1 } : {}),
        }
      : null;
  const expanded = expandDocBlocks(flatBlocks, {
    headerFooter,
    audioSegments,
    viewport: VIEWPORT_PRESETS.landscape,
    persistentLayers,
    theme,
    customTemplates: doc.customTemplates,
    mediaAspectRatios,
    // A .pptx is a discrete deck: the >20s pacing split would emit N identical
    // copies of one authored slide (a long single block became 18 duplicates),
    // and the <5s pacing merge would delete authored slides outright. Keep one
    // authored slide as one slide, matching the slideshow.
    splitLongBlocks: false,
    mergeShortBlocks: false,
  });

  const slideBlocks: Block[] = [];
  if (includeCover && doc.startBlock) {
    const coverContext = createTemplateContext(
      theme,
      0,
      Math.max(1, expanded.length + 1),
      VIEWPORT_PRESETS.landscape,
    );
    const coverLayers = expandCoverBlock(doc.startBlock, coverContext);
    if (coverIsFirstSlide && expanded[0] && expanded[0].id === doc.blocks[0]?.id) {
      expanded[0] = { ...expanded[0], layers: coverLayers };
    } else {
      slideBlocks.push({
        id: 'cover-block',
        startTime: -1,
        duration: 0,
        audioSegment: -1,
        layers: coverLayers,
      });
    }
  }
  slideBlocks.push(...expanded);
  for (const [index, block] of slideBlocks.entries()) {
    const layers = withWholePhotos(block.layers ?? [], effectiveOptions.images);
    slideBlocks[index] = { ...block, layers };
  }

  // The OOXML package contract always contains at least one slide.
  if (slideBlocks.length === 0) {
    slideBlocks.push({ id: 'empty-slide', startTime: 0, duration: 0, audioSegment: 0, layers: [] });
  }

  // Only a deck with a hosted video or an SVG island loads a poster/PNG encoder.
  const hasLayer = (type: string) =>
    slideBlocks.some((b) => b.layers?.some((l) => l.type === type));
  const videoPosters = hasLayer('videoEmbed') ? await import('../shared/videoPoster.js') : null;
  const hasSvgImage = slideBlocks.some((b) =>
    b.layers?.some((l) => l.type === 'image' && isSvgImageSource(l.content.src)),
  );
  const svgIslandPosters =
    hasLayer('svg') || hasSvgImage ? await import('../shared/svgIslandPoster.js') : null;

  // Where each slide's background paint lives — a native background, its
  // slide layout, or the master — so no full-slide rectangle sits on a slide
  // in the way of its content (see backdrop.ts).
  const backdrops = planDeckBackdrops(slideBlocks);

  // Each slide keeps its authored block's id through projection and expansion,
  // so its links and footnotes are read from what the author wrote.
  const authored = authoredBlocksById(doc.blocks);
  const authoredNodes = slideBlocks.map((slide): MarkdownBlockNode[] => {
    const source = authored.get(slide.id);
    return [...(source?.sourceHeading ? [source.sourceHeading] : []), ...(source?.contents ?? [])];
  });
  const linkDefinitions = [...authored.values()].flatMap((block) =>
    (block.contents ?? []).filter((node) => node.type === 'definition'),
  );
  const slideNumbers = new Map<string, number>();
  slideBlocks.forEach(({ id }, index) => {
    if (!slideNumbers.has(id)) slideNumbers.set(id, index + 1);
  });

  const slideXmls: string[] = [];
  const slideContexts: SlideContext[] = [];
  for (let index = 0; index < slideBlocks.length; index++) {
    if ((index & 31) === 0) effectiveOptions.signal?.throwIfAborted();
    const ctx = new SlideContext(
      style,
      effectiveOptions.images,
      index,
      effectiveOptions.allowRelativeHyperlinks ?? false,
      effectiveOptions.signal,
    );
    ctx.diagramImages = effectiveOptions.diagramImages;
    ctx.videoPosters = videoPosters;
    ctx.svgIslandPosters = svgIslandPosters;
    const plan = backdrops.slides[index]!;
    ctx.useLayout(plan.layout + 1);
    const { children: source } = resolveReferences({
      type: 'document',
      children: [...linkDefinitions, ...authoredNodes[index]!],
    });
    const content = withTextLinks(plan.content, source, (url) => ctx.linkTo(url, slideNumbers));
    slideXmls.push(buildLayerSlideXml(slideBlocks[index], ctx, { ...plan, content }));
    slideContexts.push(ctx);
  }

  const slideNotes = authoredNodes.map((nodes) =>
    speakerNoteLines(footnoteIdentifiersIn(nodes), definitions),
  );

  return buildPptxPackage(
    slideXmls,
    slideContexts,
    effectiveOptions,
    {
      layoutXmls: backdrops.layouts.map(buildDeckLayoutXml),
      masterXml: (layoutRelIds) =>
        buildDeckMasterXml({
          backgroundXml: backdrops.master.base
            ? paintBackgroundXml(backdrops.master.base)
            : colorBackgroundXml(style.background),
          overlays: backdrops.master.overlays,
          layoutRelIds,
          dark: isDarkTheme(theme),
        }),
      themeXml: buildDeckThemeXml(theme),
      // The cover is not numbered: PowerPoint's slide-number field then
      // agrees with the header/footer's "slide 1" on the slide after it.
      firstSlideNumber: headerFooter && includeCover ? 0 : undefined,
    },
    slideNotes,
  );
}

/** Every authored block, nested ones included, by id. */
function authoredBlocksById(blocks: readonly Block[] | undefined): Map<string, Block> {
  const byId = new Map<string, Block>();
  const visit = (list: readonly Block[] | undefined) => {
    for (const block of list ?? []) {
      // A summary's footnotes are not the slide's notes.
      if (isAccessoryBlock(block)) continue;
      if (!byId.has(block.id)) byId.set(block.id, block);
      visit(block.children);
    }
  };
  visit(blocks);
  return byId;
}

/** Every footnote definition in a Doc's authored content, by identifier. */
function collectDocFootnoteDefinitions(blocks: readonly Block[] | undefined): Map<string, string> {
  const definitions = new Map<string, string>();
  for (const block of authoredBlocksById(blocks).values()) {
    if (block.contents) collectFootnoteDefinitions(block.contents, definitions);
  }
  return definitions;
}

/** A copy of `doc` whose blocks no longer carry footnote definitions. */
function withoutDocFootnoteDefinitions(doc: Doc): Doc {
  const strip = (list: Block[] | undefined): Block[] | undefined =>
    list?.map((block) => ({
      ...block,
      ...(block.contents ? { contents: withoutFootnoteDefinitions(block.contents) } : {}),
      ...(block.children ? { children: strip(block.children) } : {}),
    }));
  return { ...doc, blocks: strip(doc.blocks) ?? [] };
}

// ============================================
// Resolved Style
// ============================================

/** Resolved visual style for slides, derived from a Theme or defaults. */
interface SlideStyle {
  background: string; // hex without #
  text: string;
  titleColor: string;
  mutedColor: string;
  /** Links in the body, legible on `background`. */
  linkColor: string;
  titleFont: string;
  bodyFont: string;
  /** Body text size in hundredths of a point. */
  bodySize: number;
  codeFont: string;
  codeColor: string;
  /** Each kind of alert's colour on this background, as CSS. */
  alertColors: Readonly<Record<MarkdownAlertKind, string>>;
  hasTheme: boolean;
}

function resolveSlideStyle(
  themeId: string | undefined,
  options: PptxExportOptions,
  doc: MarkdownDocument,
): SlideStyle {
  if (!themeId) {
    return {
      background: 'FFFFFF',
      text: '333333',
      titleColor: '333333',
      mutedColor: '666666',
      linkColor: HYPERLINK_COLOR,
      titleFont: options.defaultFont ?? DEFAULT_TITLE_FONT,
      bodyFont: options.defaultFont ?? DEFAULT_FONT,
      bodySize: bodySizeOf(options),
      codeFont: DEFAULT_CODE_FONT,
      codeColor: '333333',
      alertColors: ALERT_COLORS_LIGHT,
      hasTheme: false,
    };
  }

  return slideStyleFromTheme(resolveExportTheme(doc, themeId, options), options);
}

/** `defaultFontSize` in hundredths of a point, within what the format allows (1 to 4000 pt). */
function bodySizeOf({ defaultFontSize }: PptxExportOptions): number {
  return Math.round(Math.max(1, Math.min(4000, defaultFontSize || DEFAULT_BODY_SIZE)) * 100);
}

/** The document's theme, its body text in the caller's font when one is given. */
function resolveExportTheme(
  doc: Parameters<typeof resolveThemeForDoc>[0],
  themeId: string | undefined,
  options: PptxExportOptions,
): Theme {
  const theme = resolveThemeForDoc(doc, themeId, options.themeRegistry);
  return options.defaultFont
    ? {
        ...theme,
        typography: {
          ...theme.typography,
          bodyFont: { custom: { name: options.defaultFont, fallback: 'sans-serif' } },
        },
      }
    : theme;
}

/** The contrast with its background that text needs to be read. */
const LEGIBLE_CONTRAST = 4.5;

function slideStyleFromTheme(theme: Theme, options: PptxExportOptions): SlideStyle {
  const c = theme.colors;

  // Normalize at the boundary: `ST_HexColorRGB` (`<a:srgbClr val>`) is
  // exactly six hex digits, but a valid theme may carry `#rgb` shorthand
  // and a programmatic Doc's `customThemes` skip validation entirely — so
  // an arbitrary string can reach here. Unparseable colors fall back to the
  // same neutral defaults the unthemed branch above uses.
  const background = toOoxmlHex(c.background, 'FFFFFF');
  const text = toOoxmlHex(c.text, '333333');
  // The usual blue, unless the slide is too dark for it.
  const linkColor = [HYPERLINK_COLOR, c.highlight, c.primary]
    .map((color) => toOoxmlHex(color, text))
    .find((color) => contrastRatio(`#${color}`, `#${background}`) >= LEGIBLE_CONTRAST);
  return {
    background,
    text,
    linkColor: linkColor ?? text,
    titleColor: toOoxmlHex(c.highlight || c.secondary || c.text, '333333'),
    mutedColor: toOoxmlHex(c.textMuted || c.text, '666666'),
    titleFont: officeTypeface(theme.typography?.titleFont, DEFAULT_TITLE_FONT),
    bodyFont: officeTypeface(theme.typography?.bodyFont, DEFAULT_FONT),
    bodySize: bodySizeOf(options),
    codeFont: officeTypeface(theme.typography?.monoFont, DEFAULT_CODE_FONT),
    codeColor: toOoxmlHex(c.textMuted || c.text, '333333'),
    alertColors: alertAccents(theme),
    hasTheme: true,
  };
}

// ============================================
// Slide Segmentation
// ============================================

interface SlideData {
  title?: MarkdownInlineNode[];
  transition?: Transition;
  bodyNodes: MarkdownBlockNode[];
}

function segmentIntoSlides(
  children: MarkdownBlockNode[],
  slideBreak: 'h1' | 'h2' | 'heading',
  onWarning?: (message: string) => void,
): SlideData[] {
  const maxDepth = slideBreak === 'h1' ? 1 : slideBreak === 'h2' ? 2 : 6;
  const slides: SlideData[] = [];
  let current: SlideData | undefined;
  let redundantThematicBreaks = 0;

  for (const node of children) {
    if (node.type === 'heading' && node.depth <= maxDepth) {
      if (current) {
        while (current.bodyNodes[current.bodyNodes.length - 1]?.type === 'thematicBreak') {
          current.bodyNodes.pop();
          redundantThematicBreaks += 1;
        }
        if (current.title || current.bodyNodes.length > 0) slides.push(current);
      }
      current = {
        title: node.children,
        transition:
          node.attributes?.blockMeta?.transition ??
          annotatedTransition(node.templateAnnotation?.params),
        bodyNodes: [],
      };
    } else {
      if (!current) {
        current = { bodyNodes: [] };
      }
      current.bodyNodes.push(node);
    }
  }

  if (current) slides.push(current);
  if (redundantThematicBreaks > 0) {
    onWarning?.(
      `PPTX export removed ${redundantThematicBreaks} redundant thematic break(s) immediately before slide headings. ` +
        'A heading already starts the next slide; omit --- unless a visible horizontal rule is intended.',
    );
  }
  return slides;
}

// ============================================
// Slide Context
// ============================================

interface EmbeddedImage {
  relId: string;
  mediaPath: string; // e.g. ppt/media/image_s0_1.png
  data: ArrayBuffer;
  contentType: string;
  alt: string;
  /** Relationship id of the link around the image. */
  linkId?: string;
}

class SlideContext {
  /**
   * One id source for this slide's rels part — see `RelIdAllocator`. There is
   * exactly one SlideContext per `ppt/slides/slideN.xml`, and EVERY rel on
   * that part (layout, hyperlinks, images) is allocated here, so duplicate
   * `Id`s are impossible by construction.
   */
  private readonly relIds = new RelIdAllocator();

  readonly relationships: Relationship[] = [];

  readonly style: SlideStyle;
  readonly images: Map<string, ArrayBuffer> | undefined;
  /** Pictures of Mermaid diagrams by source; see `PptxExportOptions.diagramImages`. */
  diagramImages: PptxExportOptions['diagramImages'];
  /** Poster helpers for hosted videos, loaded only when the deck has one. */
  videoPosters: typeof import('../shared/videoPoster.js') | null = null;
  /** Stand-in PNGs for SVG islands, loaded only when the deck has one. */
  svgIslandPosters: typeof import('../shared/svgIslandPoster.js') | null = null;
  readonly slideIndex: number;
  readonly embeddedImages: EmbeddedImage[] = [];
  private nextShapeId = 4; // 1=group, 2=title, 3=body
  private readonly linkTargets = new Map<string, LinkTarget | null>();
  private readonly allowRelativeHyperlinks: boolean;
  readonly signal: AbortSignal | undefined;
  /** Font Awesome families referenced by semantic or materialized text runs. */
  readonly iconFamilies = new Set<IconFamily>();

  constructor(
    style: SlideStyle,
    images: Map<string, ArrayBuffer> | undefined,
    slideIndex: number,
    allowRelativeHyperlinks: boolean,
    signal?: AbortSignal,
  ) {
    this.style = style;
    this.images = images;
    this.slideIndex = slideIndex;
    this.allowRelativeHyperlinks = allowRelativeHyperlinks;
    this.signal = signal;
    // Allocated first, so the layout keeps the conventional rId1.
    this.relationships.push({
      id: this.allocRelId(),
      type: REL_SLIDE_LAYOUT,
      target: '../slideLayouts/slideLayout1.xml',
    });
  }

  allocRelId(): string {
    return this.relIds.alloc();
  }

  /** Point this slide at slide layout `number` (1-based, as its part is named). */
  useLayout(number: number): void {
    this.relationships[0]!.target = `../slideLayouts/slideLayout${number}.xml`;
  }

  allocShapeId(): number {
    return this.nextShapeId++;
  }

  addHyperlink(url: string): string | null {
    const target = sanitizeOfficeHyperlink(url, {
      allowRelative: this.allowRelativeHyperlinks,
    });
    if (!target) return null;
    const id = this.allocRelId();
    this.relationships.push({
      id,
      type: REL_HYPERLINK,
      target,
      targetMode: 'External',
    });
    return id;
  }

  /**
   * Where a link in a slide's text leads: the web, or for `#id` the slide made
   * from that heading. One relationship serves every link to the same place.
   */
  linkTo(url: string, slideNumbers: ReadonlyMap<string, number>): LinkTarget | null {
    const known = this.linkTargets.get(url);
    if (known !== undefined) return known;
    let target: LinkTarget | null = null;
    if (url.startsWith('#')) {
      const id = url.slice(1);
      const slide = slideNumbers.get(id) ?? slideNumbers.get(id.toLowerCase());
      if (slide !== undefined) {
        target = { relId: this.allocRelId(), slide: true };
        this.relationships.push({
          id: target.relId,
          type: REL_SLIDE,
          target: `slide${slide}.xml`,
        });
      }
    } else {
      const relId = this.addHyperlink(url);
      target = relId ? { relId } : null;
    }
    this.linkTargets.set(url, target);
    return target;
  }

  /** Register an embedded image and return its relationship ID */
  addImage(src: string, data: ArrayBuffer, alt: string, linkId?: string): string {
    const relId = this.allocRelId();
    const ext = imageExtension(src, data);
    // The same file again on this slide is the same part.
    const same = this.embeddedImages.find((image) => image.data === data);
    if (same) {
      this.embeddedImages.push({ ...same, alt, linkId });
      return same.relId;
    }
    const contentType = inferMimeType(ext);
    const imgIndex = this.embeddedImages.length + 1;
    const mediaPath = `ppt/media/image_s${this.slideIndex}_${imgIndex}.${ext}`;

    this.embeddedImages.push({ relId, mediaPath, data, contentType, alt, linkId });
    this.relationships.push({
      id: relId,
      type: REL_IMAGE,
      target: `../media/image_s${this.slideIndex}_${imgIndex}.${ext}`,
    });

    return relId;
  }
}

// ============================================
// Slide XML Generation
// ============================================

function buildSlideXml(slide: SlideData, ctx: SlideContext): string {
  const shapes: string[] = [];

  shapes.push(
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` + `<p:grpSpPr/>`,
  );

  if (slide.title?.length) {
    shapes.push(buildTitleShape(slide.title, ctx));
  }

  // Convert body blocks and collect any image-only paragraphs
  const bodyParas = convertBodyBlocks(slide.bodyNodes, ctx);
  const pictures = ctx.embeddedImages;
  // Text over pictures: the text in the top half of the body, the pictures
  // below. Long text takes some of their room.
  const bodyFont = { typeface: ctx.style.bodyFont, size: ctx.style.bodySize };
  const textHeight =
    pictures.length === 0
      ? BODY_HEIGHT
      : bodyParas
        ? Math.round(
            Math.min(
              Math.max(bodyTextHeight(bodyParas, BODY_WIDTH, bodyFont), BODY_HEIGHT * 0.45),
              BODY_HEIGHT * 0.65,
            ),
          )
        : 0;
  if (textHeight > 0) {
    shapes.push(
      buildBodyShapeCustom(
        bodyParas || `<a:p><a:endParaRPr lang="en-US"/></a:p>`,
        textHeight,
        ctx.style,
      ),
    );
  }
  const picturesTop = textHeight > 0 ? textHeight + 91440 : 0; // 0.1" gap
  const rects = fitPictures(
    {
      x: BODY_LEFT,
      y: BODY_TOP + picturesTop,
      width: BODY_WIDTH,
      height: BODY_HEIGHT - picturesTop,
    },
    pictures.map((picture) => readImageDimensions(picture.data)),
  );
  pictures.forEach((picture, index) => {
    const { x, y, width, height } = rects[index]!;
    shapes.push(buildImageShape(picture, ctx.allocShapeId(), x, y, width, height, picture.linkId));
  });

  const bgXml = ctx.style.hasTheme
    ? `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${ctx.style.background}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`
    : '';
  const transitionXml = buildTransitionXml(slide.transition);
  const extensionAttrs = transitionNamespaces(transitionXml);

  return (
    xmlDeclaration() +
    `<p:sld xmlns:a="${NS_DRAWINGML}" xmlns:r="${NS_R}" xmlns:p="${NS_PML}"${extensionAttrs}>` +
    `<p:cSld>` +
    bgXml +
    `<p:spTree>` +
    shapes.join('') +
    `</p:spTree>` +
    `</p:cSld>` +
    transitionXml +
    `</p:sld>`
  );
}

/**
 * Build a slide from the exact materialized layer stack used by DocPlayer.
 * Its background paint is already placed by `plan` (backdrop.ts): the slide
 * draws only its content, plus a background of its own when its paint
 * differs from its layout's — a full-bleed photo, chiefly.
 */
function buildLayerSlideXml(block: Block, ctx: SlideContext, plan: SlidePlan): string {
  const shapes: string[] = [
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` + `<p:grpSpPr/>`,
  ];

  let layers = plan.content;
  let bgXml = '';
  if (plan.base?.type === 'image') {
    const photo = plan.base;
    const data = ctx.images?.get(photo.content.src);
    if (data) {
      bgXml = photoBackgroundXml(
        ctx.addImage(photo.content.src, data, photo.content.alt),
        photo,
        data,
      );
    } else {
      // No bytes to embed: keep the picture path's labelled placeholder.
      layers = [photo, ...layers];
    }
  } else if (plan.base) {
    bgXml = paintBackgroundXml(plan.base);
  }

  // The slideshow grows a slide's text to fill its boxes; export it at the
  // size the player shows, not the template's base size (see textFit.ts).
  const textScale = isGeometryBoundTemplate(block.template) ? 1 : estimateSlideTextScale(layers);
  const units = mergeTextFlows(layers, textScale);
  // Where each text box sits, so a box that must grow for Office's line
  // metrics stops short of the text beneath it. Only text in the same column
  // counts: the words of the card beside this one are no reason to shrink it.
  const textBoxes = units
    .filter(({ layer }) => layer.type === 'text')
    .map(({ layer }) => resolveLayerRect(layer.position, 1920, 1));

  for (const layer of layers) {
    if (layer.type !== 'text') continue;
    for (const run of splitIconMarkers(layer.content.text ?? '')) {
      if (run.type === 'icon') ctx.iconFamilies.add(run.family);
    }
  }

  for (let index = 0; index < units.length; index++) {
    if ((index & 31) === 0) ctx.signal?.throwIfAborted();
    const { layer, listIndentPx } = units[index]!;
    const current = layer.type === 'text' ? resolveLayerRect(layer.position, 1920, 1) : undefined;
    const currentY = current?.y;
    const nextTextY =
      current === undefined
        ? undefined
        : textBoxes
            .filter(
              (candidate) =>
                candidate.y > current.y + 1 &&
                candidate.x < current.x + current.width - TEXT_COLUMN_OVERLAP_PX &&
                candidate.x + candidate.width > current.x + TEXT_COLUMN_OVERLAP_PX,
            )
            .map((candidate) => candidate.y)
            .sort((a, b) => a - b)[0];
    const textBottom =
      nextTextY === undefined || currentY === undefined
        ? undefined
        : Math.max(currentY + 1, nextTextY - 8);
    // Text that keeps its size (inside an embedded block) is not scaled, and
    // held text (a content slide's headline) never grows.
    const layerScale =
      layer.type === 'text' && layer.content.style.keepSize
        ? 1
        : layer.type === 'text' && layer.content.style.holdSize
          ? Math.min(1, textScale)
          : textScale;
    shapes.push(
      ...(layer.type === 'text'
        ? hasBodyBlocks(layer)
          ? bodyBlocksXml(layer, {
              textBottom,
              listIndentPx,
              textScale: layerScale,
              allocShapeId: () => ctx.allocShapeId(),
              pathShapes: (path) => buildPathLayerShapes(path, ctx),
            })
          : [buildLayerTextShape(layer, ctx.allocShapeId(), textBottom, listIndentPx, layerScale)]
        : convertLayerToShapes(layer, ctx, textBottom)),
    );
  }

  const transitionXml = buildTransitionXml(block.transition);
  const extensionAttrs = transitionNamespaces(transitionXml);

  return (
    xmlDeclaration() +
    `<p:sld xmlns:a="${NS_DRAWINGML}" xmlns:r="${NS_R}" xmlns:p="${NS_PML}"${extensionAttrs}>` +
    `<p:cSld>${bgXml}<p:spTree>${shapes.join('')}</p:spTree></p:cSld>` +
    transitionXml +
    `</p:sld>`
  );
}

function convertLayerToShapes(layer: Layer, ctx: SlideContext, textBottom?: number): string[] {
  switch (layer.type) {
    case 'text':
      return hasBodyBlocks(layer)
        ? bodyBlocksXml(layer, {
            textBottom,
            textScale: 1,
            allocShapeId: () => ctx.allocShapeId(),
            pathShapes: (path) => buildPathLayerShapes(path, ctx),
          })
        : [buildLayerTextShape(layer, ctx.allocShapeId(), textBottom)];
    case 'shape':
      // SVG noise replaces the shape's paint with translucent film grain.
      // DrawingML cannot reproduce that filter: exporting its unfiltered
      // base fill would cover the slide with an opaque rectangle.
      if (layer.content.filter?.type === 'noise') return [];
      return [buildLayerShape(layer, ctx.allocShapeId())];
    case 'image': {
      // An attached SVG is never embedded as written: core's sanitized SVG
      // over a PNG, or the placeholder below.
      const svg = isSvgImageSource(layer.content.src);
      const area = toEmuRect(resolveLayerRect(layer.position, 1920, 1080));
      const picture = svg ? svgImagePictureShapes(layer, area, ctx) : null;
      if (picture) return picture;
      const data = svg ? undefined : ctx.images?.get(layer.content.src);
      if (data) {
        const { src, alt, fit } = layer.content;
        const { dimmed }: PhotoLayer = layer;
        const position = photoFraming(layer, readImageDimensions(data))?.position;
        return [fittedImageShape({ src, data, alt }, area, ctx, { fit, position, dimmed })];
      }
      return [
        buildLayerTextShape(
          textLayerForPlaceholder(
            layer.position,
            `[Image: ${layer.content.alt || layer.content.src}]`,
            ctx,
          ),
          ctx.allocShapeId(),
        ),
      ];
    }
    case 'table':
      return buildTableLayerShapes(layer, ctx);
    case 'tree':
      return [
        buildLayerTextShape(
          {
            ...layer,
            type: 'text',
            content: {
              text: treeItemsToText(layer.content.items),
              style: {
                fontSize: layer.content.style.fontSize,
                fontFamily: layer.content.style.fontFamily,
                color: layer.content.style.rowColor,
                lineHeight: 1.35,
              },
            },
          },
          ctx.allocShapeId(),
        ),
      ];
    case 'path':
      return buildPathLayerShapes(layer, ctx);
    case 'map': {
      const staticSrc = layer.content.staticSrc;
      const data = staticSrc ? ctx.images?.get(staticSrc) : undefined;
      if (staticSrc && data) {
        const area = toEmuRect(resolveLayerRect(layer.position, 1920, 1080));
        return [
          fittedImageShape({ src: staticSrc, data, alt: 'Map' }, area, ctx, { fit: 'cover' }),
        ];
      }
      return [
        buildLayerTextShape(
          textLayerForPlaceholder(
            layer.position,
            `Map: ${layer.content.center.lat.toFixed(4)}, ${layer.content.center.lng.toFixed(4)}`,
            ctx,
          ),
          ctx.allocShapeId(),
        ),
      ];
    }
    case 'video': {
      const poster = layer.content.posterSrc;
      const data = poster && !isSvgImageSource(poster) ? ctx.images?.get(poster) : undefined;
      if (poster && data) {
        const { alt, fit = 'cover' } = layer.content;
        const area = toEmuRect(resolveLayerRect(layer.position, 1920, 1080));
        return [fittedImageShape({ src: poster, data, alt }, area, ctx, { fit })];
      }
      return [
        buildLayerTextShape(
          textLayerForPlaceholder(
            layer.position,
            `[Video: ${layer.content.alt || layer.content.src}]`,
            ctx,
          ),
          ctx.allocShapeId(),
        ),
      ];
    }
    case 'videoEmbed': {
      // A poster picture that opens the video's page when clicked in the
      // slideshow, letterboxed to the video's shape inside the layer's area.
      const embed = parseVideoEmbedUrl(layer.content.url);
      const thumbnail = embed?.thumbnailUrl ? ctx.images?.get(embed.thumbnailUrl) : undefined;
      const poster =
        embed && (thumbnail ?? ctx.videoPosters?.videoPosterPng(embed.aspectRatio < 1)?.data);
      if (embed && poster) {
        const src = thumbnail ? (embed.thumbnailUrl ?? 'poster.jpg') : 'video-poster.png';
        const alt = layer.content.title || `${embed.providerName} video`;
        const area = toEmuRect(resolveLayerRect(layer.position, 1920, 1080));
        const width = Math.min(area.width, Math.round(area.height * embed.aspectRatio));
        const height = Math.round(width / embed.aspectRatio);
        const frame = {
          x: area.x + Math.round((area.width - width) / 2),
          y: area.y + Math.round((area.height - height) / 2),
          width,
          height,
        };
        return [
          fittedImageShape({ src, data: poster, alt }, frame, ctx, {
            fit: 'cover',
            linkId: ctx.addHyperlink(embed.watchUrl),
          }),
        ];
      }
      return [
        buildLayerTextShape(
          textLayerForPlaceholder(
            layer.position,
            `[Video: ${layer.content.title || layer.content.url}]`,
            ctx,
          ),
          ctx.allocShapeId(),
        ),
      ];
    }
    case 'mermaid': {
      const area = toEmuRect(resolveLayerRect(layer.position, 1920, 1080));
      const picture = mermaidPictureShapes(layer, area, ctx);
      return (
        picture ?? [
          buildLayerTextShape(
            textLayerForPlaceholder(layer.position, layer.content.source, ctx),
            ctx.allocShapeId(),
          ),
        ]
      );
    }
    case 'svg': {
      const area = toEmuRect(resolveLayerRect(layer.position, 1920, 1080));
      const picture = svgIslandPictureShapes(layer, area, ctx);
      const label = layer.content.alt ?? 'SVG illustration';
      return (
        picture ?? [
          buildLayerTextShape(
            textLayerForPlaceholder(layer.position, `[${label}]`, ctx),
            ctx.allocShapeId(),
          ),
        ]
      );
    }
  }
}

/** A picture in `area`, fitted as the player fits it: covered and cropped, or shown whole. */
function fittedImageShape(
  { src, data, alt }: { src: string; data: ArrayBuffer; alt: string },
  area: EmuRect,
  ctx: SlideContext,
  options: {
    fit?: 'cover' | 'contain' | 'fill';
    position?: ImageFocus;
    linkId?: string | null;
    dimmed?: boolean;
  },
): string {
  const { rect, srcRect } = fitPicture(
    area,
    readImageDimensions(data),
    options.fit,
    options.position,
  );
  return buildImageShape(
    { relId: ctx.addImage(src, data, alt), alt },
    ctx.allocShapeId(),
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    options.linkId,
    undefined,
    srcRect,
    options.dimmed,
  );
}

function buildTableLayerShapes(layer: LinkedTableLayer, ctx: SlideContext): string[] {
  // A live table layer can scroll through a larger preview window. PPTX has
  // no equivalent nested scroll surface, so preserve the initial slide view:
  // the header followed by the first visible body rows.
  const visibleBodyRows = layer.content.maxVisibleRows
    ? layer.content.rows.slice(0, Math.max(1, Math.floor(layer.content.maxVisibleRows)))
    : layer.content.rows;
  // One native table (an `a:tbl` frame), not a grid of text boxes: the deck
  // can then edit, resize and restyle it as a table.
  return [
    tableLayerXml(
      layer,
      {
        header: layer.content.headers,
        rows: visibleBodyRows,
        ...(layer.content.align
          ? { align: layer.content.align.map((value) => value ?? null) }
          : {}),
        links: layer.content.links,
      },
      ctx.allocShapeId(),
    ),
  ];
}

function treeItemsToText(items: TreeLayerItem[], depth = 0): string {
  const lines: string[] = [];
  for (const item of items) {
    lines.push(
      `${'  '.repeat(depth)}${item.isDir ? '▾ ' : '• '}${item.label}${item.comment ? ` — ${item.comment}` : ''}`,
    );
    if (item.children.length > 0) lines.push(treeItemsToText(item.children, depth + 1));
  }
  return lines.filter(Boolean).join('\n');
}

/** The paint a path's outline takes, or none when it has no visible stroke. */
function pathLineXml(layer: PathLayer): string {
  const { stroke, strokeWidth } = layer.content;
  if (stroke === 'none' || stroke === 'transparent' || strokeWidth === 0)
    return '<a:ln><a:noFill/></a:ln>';
  const color = parseCssColor(stroke, 'FFFFFF');
  const width = Math.max(1, Math.round((strokeWidth ?? 2) * EMU_PER_CANVAS_PX));
  const head = markerXml('headEnd', layer.content.startMarker);
  const tail = markerXml('tailEnd', layer.content.endMarker);
  const dash = dashXml(layer.content.borderStyle, layer.content.dasharray);
  return `<a:ln w="${width}">${solidColorXml(color)}${dash}${head}${tail}</a:ln>`;
}

/** How far two text boxes must overlap sideways to be in one column. */
const TEXT_COLUMN_OVERLAP_PX = 8;

/**
 * A path layer as a native shape. One straight stroke is a `line` preset (a
 * connector people can grab by its ends); anything else — a pie wedge, a
 * chart's line, a curved or elbowed connector, a cycle's arc, a pyramid's
 * tier, a named shape such as a diamond or a star — is custom geometry that
 * repeats the path's own lines and curves (`pathGeometry.ts`).
 */
function buildPathLayerShapes(layer: PathLayer, ctx: SlideContext): string[] {
  let d = layer.content.d;
  if (layer.content.shapeKind) {
    // A named shape derives its outline from its box, as the player does.
    const box = resolveLayerRect(layer.position, 100, 100);
    const named = shapePath(layer.content.shapeKind, box.x, box.y, box.width, box.height);
    if (!named) {
      const shape: ShapeLayer = {
        id: layer.id,
        type: 'shape',
        position: layer.position,
        content: {
          shape: layer.content.shapeKind === 'circle' ? 'circle' : 'rect',
          fill: layer.content.fill,
          fillOpacity: layer.content.fillOpacity,
          gradient: layer.content.gradient,
          stroke: layer.content.stroke,
          strokeWidth: layer.content.strokeWidth,
          borderStyle: layer.content.borderStyle,
        },
      };
      return [buildLayerShape(shape, ctx.allocShapeId())];
    }
    d = named;
  }

  const segments = parseSvgPath(d);
  const bounds = segments ? pathBounds(segments) : null;
  if (!segments || !bounds) return [];
  const { fill, gradient, fillOpacity } = layer.content;
  const filled = !!gradient || (!!fill && fill !== 'none' && fill !== 'transparent');
  const name = `<p:nvSpPr><p:cNvPr id="${ctx.allocShapeId()}" name="${escapeXml(layer.id)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>`;

  if (!filled && isStraightLine(segments)) {
    const points = segments.filter(
      (segment): segment is Extract<PathSegment, { op: 'M' | 'L' }> =>
        segment.op === 'M' || segment.op === 'L',
    );
    const from = points[0]!;
    const to = points[points.length - 1]!;
    const rect = toEmuRect({
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      width: Math.max(1, Math.abs(to.x - from.x)),
      height: Math.max(1, Math.abs(to.y - from.y)),
    });
    const flipH = to.x < from.x ? ' flipH="1"' : '';
    const flipV = to.y < from.y ? ' flipV="1"' : '';
    return [
      `<p:sp>${name}<p:spPr>` +
        `<a:xfrm${flipH}${flipV}><a:off x="${rect.x}" y="${rect.y}"/>` +
        `<a:ext cx="${rect.width}" cy="${rect.height}"/></a:xfrm>` +
        `<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:noFill/>` +
        pathLineXml(layer) +
        `</p:spPr></p:sp>`,
    ];
  }

  const rect = toEmuRect({
    x: bounds.x,
    y: bounds.y,
    width: Math.max(1, bounds.width),
    height: Math.max(1, bounds.height),
  });
  return [
    `<p:sp>${name}<p:spPr>` +
      `<a:xfrm><a:off x="${rect.x}" y="${rect.y}"/>` +
      `<a:ext cx="${rect.width}" cy="${rect.height}"/></a:xfrm>` +
      customGeometryXml(segments, bounds, EMU_PER_CANVAS_PX, filled) +
      (filled ? fillXml(fill, fillOpacity, gradient) : '<a:noFill/>') +
      pathLineXml(layer) +
      `</p:spPr></p:sp>`,
  ];
}

function textLayerForPlaceholder(position: Position, text: string, ctx: SlideContext): TextLayer {
  return {
    id: `placeholder-${ctx.allocShapeId()}`,
    type: 'text',
    position,
    content: {
      text,
      style: {
        fontSize: 28,
        fontFamily: ctx.style.bodyFont,
        fontStyle: 'italic',
        color: `#${ctx.style.mutedColor}`,
        textAlign: 'center',
        verticalAlign: 'middle',
        padding: 12,
      },
    },
  };
}

function markerXml(tag: 'headEnd' | 'tailEnd', marker: PathLayer['content']['endMarker']): string {
  if (!marker || marker === 'none') return '';
  const type =
    marker === 'arrow'
      ? 'triangle'
      : marker === 'open'
        ? 'arrow'
        : marker === 'diamond'
          ? 'diamond'
          : marker === 'circle'
            ? 'oval'
            : 'square';
  return `<a:${tag} type="${type}" w="med" len="med"/>`;
}

function buildTitleShape(title: MarkdownInlineNode[], ctx: SlideContext): string {
  const runs = inlineNodesToRuns(title, titleRunHandlers(ctx));
  return (
    `<p:sp>` +
    `<p:nvSpPr>` +
    `<p:cNvPr id="2" name="Title"/>` +
    `<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>` +
    `<p:nvPr><p:ph type="title"/></p:nvPr>` +
    `</p:nvSpPr>` +
    `<p:spPr>` +
    `<a:xfrm><a:off x="${TITLE_LEFT}" y="${TITLE_TOP}"/>` +
    `<a:ext cx="${TITLE_WIDTH}" cy="${TITLE_HEIGHT}"/></a:xfrm>` +
    `</p:spPr>` +
    `<p:txBody>` +
    `<a:bodyPr/>` +
    `<a:lstStyle/>` +
    `<a:p>` +
    runs +
    `</a:p>` +
    `</p:txBody>` +
    `</p:sp>`
  );
}

/** `linkId` is the relationship id of the link the runs are inside. */
function titleRunHandlers(ctx: SlideContext, linkId?: string): InlineRunHandlers {
  return {
    run: (text, format) => makeTitleRun(text, format, ctx.style, linkId),
    link: (node, format) =>
      inlineNodesToRuns(
        node.children,
        titleRunHandlers(ctx, ctx.addHyperlink(node.url) ?? undefined),
        format,
      ),
    image: (node, format) => makeTitleRun(node.alt ?? '', format, ctx.style, linkId),
    icon: (node, format) => makeTitleIconRun(node, format, ctx, linkId),
    lineBreak: () => `<a:br/>`,
  };
}

/** The click hyperlink of a run, the last of the `a:rPr` children written here. */
function linkClickXml(linkId: string | undefined): string {
  return textLinkXml(linkId ? { relId: linkId } : undefined);
}

function makeTitleRun(
  text: string,
  format: InlineRunFormat,
  style: SlideStyle,
  linkId?: string,
): string {
  if (!text) return '';
  const attrs = [...runAttributes(format), `sz="${DEFAULT_TITLE_SIZE}"`];
  const typeface = format.code ? style.codeFont : style.titleFont;
  return (
    `<a:r><a:rPr ${attrs.join(' ')}>` +
    `<a:solidFill><a:srgbClr val="${style.titleColor}"/></a:solidFill>` +
    `<a:latin typeface="${escapeXml(typeface)}"/>${linkClickXml(linkId)}</a:rPr>` +
    `<a:t>${escapeXml(text)}</a:t></a:r>`
  );
}

function makeTitleIconRun(
  node: MarkdownInlineIcon,
  format: InlineRunFormat,
  ctx: SlideContext,
  linkId?: string,
): string {
  const glyph = fontAwesomeGlyph(node.family, node.name);
  if (!glyph) return makeTitleRun(`{[${node.token}]}`, format, ctx.style, linkId);

  const face = fontAwesomeFace(node.family);
  ctx.iconFamilies.add(node.family);
  const attrs = [`lang="en-US"`, `dirty="0"`, `sz="${DEFAULT_TITLE_SIZE}"`];
  if (format.strike) attrs.push(`strike="sngStrike"`);
  return (
    `<a:r><a:rPr ${attrs.join(' ')}>` +
    `<a:solidFill><a:srgbClr val="${ctx.style.titleColor}"/></a:solidFill>` +
    `<a:latin typeface="${escapeXml(face.typeface)}"/>${linkClickXml(linkId)}</a:rPr>` +
    `<a:t>${escapeXml(glyph)}</a:t></a:r>`
  );
}

function buildBodyShapeCustom(bodyContent: string, height: number, style: SlideStyle): string {
  const scale = bodyTextScale(
    bodyContent,
    { width: BODY_WIDTH, height },
    { typeface: style.bodyFont, size: style.bodySize },
  );
  // The body's own text style, for each list level. A body placeholder has
  // bullets and hanging indents unless it says otherwise; list items bring theirs.
  const fill = style.hasTheme ? `<a:solidFill><a:srgbClr val="${style.text}"/></a:solidFill>` : '';
  const defRPr =
    `<a:defRPr sz="${style.bodySize}">${fill}` +
    `<a:latin typeface="${escapeXml(style.bodyFont)}"/></a:defRPr>`;
  // PowerPoint shrinks the type of a text box, but not the space between its paragraphs.
  const spacing = (level: number) =>
    scale < 1
      ? `<a:spcBef><a:spcPts val="${Math.round(spaceBefore(level) * scale)}"/></a:spcBef>`
      : '';
  const levels = [1, 2, 3, 4, 5, 6, 7, 8, 9]
    .map(
      (level) =>
        `<a:lvl${level}pPr marL="0" indent="0">${spacing(level)}<a:buNone/>${defRPr}</a:lvl${level}pPr>`,
    )
    .join('');
  const bodyPr =
    scale < 1
      ? `<a:bodyPr><a:normAutofit fontScale="${Math.round(scale * 100_000)}"/></a:bodyPr>`
      : '<a:bodyPr/>';

  return (
    `<p:sp>` +
    `<p:nvSpPr>` +
    `<p:cNvPr id="3" name="Content"/>` +
    `<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>` +
    `<p:nvPr><p:ph idx="1"/></p:nvPr>` +
    `</p:nvSpPr>` +
    `<p:spPr>` +
    `<a:xfrm><a:off x="${BODY_LEFT}" y="${BODY_TOP}"/>` +
    `<a:ext cx="${BODY_WIDTH}" cy="${height}"/></a:xfrm>` +
    `</p:spPr>` +
    `<p:txBody>` +
    bodyPr +
    `<a:lstStyle>${levels}</a:lstStyle>` +
    bodyContent +
    `</p:txBody>` +
    `</p:sp>`
  );
}

// ============================================
// Block Conversion (Markdown -> DrawingML paragraphs)
// ============================================

function convertBodyBlocks(nodes: MarkdownBlockNode[], ctx: SlideContext): string {
  const parts: string[] = [];
  for (const node of nodes) {
    parts.push(convertBlock(node, ctx, 0));
  }
  return parts.join('');
}

function convertBlock(node: MarkdownBlockNode, ctx: SlideContext, listDepth: number): string {
  const alert = readAlert(node);
  if (alert) return convertAlert(alert, ctx);
  switch (node.type) {
    case 'heading':
      return convertHeading(node, ctx);
    case 'paragraph':
      return convertParagraph(node, ctx);
    case 'blockquote':
      return convertBlockquote(node, ctx);
    case 'list':
      return convertList(node, ctx, listDepth);
    case 'code':
      return convertCodeBlock(node, ctx);
    case 'table':
      return convertTable(node, ctx);
    case 'thematicBreak':
      return convertThematicBreak(ctx);
    case 'htmlBlock':
      return convertHtmlBlock(node, ctx);
    case 'math':
      return convertMathBlock(node);
    case 'containerDirective':
      return containerBlocks(node)
        .map((child) => convertBlock(child, ctx, listDepth))
        .join('');
    default:
      return '';
  }
}

function convertHeading(node: MarkdownHeading, ctx: SlideContext): string {
  const size = headingSizeForDepth(node.depth);
  // The runs name the color too: a run's own color wins over the paragraph's.
  const runs = convertInlines(node.children, ctx, { bold: true, color: ctx.style.titleColor });
  return (
    `<a:p>` +
    `<a:pPr>` +
    `<a:spcBef><a:spcPts val="600"/></a:spcBef>` +
    `<a:defRPr sz="${size}" b="1">` +
    `<a:solidFill><a:srgbClr val="${ctx.style.titleColor}"/></a:solidFill>` +
    `<a:latin typeface="${escapeXml(ctx.style.titleFont)}"/>` +
    `</a:defRPr>` +
    `</a:pPr>` +
    runs +
    `</a:p>`
  );
}

function headingSizeForDepth(depth: number): number {
  const sizes: Record<number, number> = { 1: 3200, 2: 2800, 3: 2400, 4: 2000, 5: 1800, 6: 1800 };
  return sizes[depth] ?? 1800;
}

/**
 * Check if a paragraph contains only a single image (no surrounding text).
 */
function isImageOnlyParagraph(node: MarkdownParagraph): MarkdownImage | null {
  if (node.children.length === 1 && node.children[0].type === 'image') {
    return node.children[0];
  }
  return null;
}

function convertParagraph(node: MarkdownParagraph, ctx: SlideContext): string {
  // If paragraph is just an image and we have the data, embed it as a shape
  const soloImage = isImageOnlyParagraph(node);
  if (soloImage && ctx.images) {
    // An SVG file is never embedded as written (this fallback path has no
    // vector picture; it prints the placeholder instead).
    const data = isSvgImageSource(soloImage.url) ? undefined : ctx.images.get(soloImage.url);
    if (data) {
      ctx.addImage(soloImage.url, data, soloImage.alt || '');
      return ''; // Image will be rendered as a p:pic shape, not inline text
    }
  }

  const runs = convertInlines(node.children, ctx);
  return `<a:p>${runs}</a:p>`;
}

/** An alert in the body placeholder: its title bold in its colour, its text set in. */
function convertAlert(alert: MarkdownAlert, ctx: SlideContext): string {
  const color = toOoxmlHex(ctx.style.alertColors[alert.kind], ctx.style.titleColor);
  return (
    `<a:p><a:pPr marL="457200"><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buNone/></a:pPr>` +
    `<a:r><a:rPr lang="en-US" b="1" dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr>` +
    `<a:t>${escapeXml(alert.title)}</a:t></a:r></a:p>` +
    convertInset(alert.children, ctx, false)
  );
}

function convertBlockquote(node: MarkdownBlockquote, ctx: SlideContext): string {
  return convertInset(node.children, ctx, true);
}

/** Blocks with their paragraphs set in from the margin, as a quote or an alert holds them. */
function convertInset(nodes: MarkdownBlockNode[], ctx: SlideContext, italic: boolean): string {
  const parts: string[] = [];
  for (const child of nodes) {
    if (child.type === 'paragraph') {
      const runs = convertInlines(child.children, ctx, italic ? { italic: true } : {});
      parts.push(
        `<a:p>` +
          `<a:pPr marL="457200">` +
          `<a:spcBef><a:spcPts val="200"/></a:spcBef>` +
          `</a:pPr>` +
          runs +
          `</a:p>`,
      );
    } else {
      parts.push(convertBlock(child, ctx, 0));
    }
  }
  return parts.join('');
}

function convertList(node: MarkdownList, ctx: SlideContext, depth: number): string {
  const parts: string[] = [];
  let startAt = node.start ?? 1;
  node.children.forEach((item, index) => {
    const bullet = bulletXml({
      ordered: node.ordered ?? false,
      startAt,
      checked: item.checked ?? undefined,
    });
    parts.push(convertListItem(item, ctx, bullet, depth));
    // PowerPoint starts counting again after anything but a numbered line, so
    // the items after one say where the count stands.
    if (!isOneLineItem(item)) startAt = (node.start ?? 1) + index + 1;
  });
  return parts.join('');
}

/** Whether a list item is one paragraph, with at most lists of such items under it. */
function isOneLineItem(item: MarkdownListItem): boolean {
  const [first, ...rest] = item.children;
  return (
    first?.type === 'paragraph' &&
    rest.every((child) => child.type === 'list' && child.children.every(isOneLineItem))
  );
}

/** `paragraphs` moved in from the left by `indent` EMU. */
function setIn(paragraphs: string, indent: number): string {
  return paragraphs.replace(
    /<a:p>(?:<a:pPr([^/>]*)(\/?>))?/g,
    (_start, attributes = '', end = '/>') => {
      const margin = Number(/ marL="(\d+)"/.exec(attributes)?.[1] ?? 0);
      const others = attributes.replace(/ marL="\d+"/, '');
      return `<a:p><a:pPr marL="${margin + indent}"${others}${end}`;
    },
  );
}

function convertListItem(
  item: MarkdownListItem,
  ctx: SlideContext,
  bullet: string,
  depth: number,
): string {
  const parts: string[] = [];
  const indent = 457200 * (depth + 1);
  let marked = false;
  for (const child of item.children) {
    if (child.type === 'paragraph') {
      const runs = convertInlines(child.children, ctx);
      parts.push(
        `<a:p>` +
          (marked
            ? `<a:pPr lvl="${depth}" marL="${indent}" indent="0"><a:buNone/></a:pPr>`
            : `<a:pPr lvl="${depth}" marL="${indent}" indent="-228600">${bullet}</a:pPr>`) +
          runs +
          `</a:p>`,
      );
      marked = true;
    } else if (child.type === 'list') {
      parts.push(convertList(child, ctx, depth + 1));
    } else {
      parts.push(setIn(convertBlock(child, ctx, depth), indent));
    }
  }
  return parts.join('');
}

function convertCodeBlock(node: MarkdownCodeBlock, ctx: SlideContext): string {
  const lines = node.value.split('\n');
  const parts: string[] = [];
  for (const line of lines) {
    parts.push(
      `<a:p>` +
        `<a:r>` +
        // Fill group precedes `a:latin` per CT_TextCharacterProperties.
        `<a:rPr lang="en-US" sz="${DEFAULT_CODE_SIZE}" dirty="0">` +
        `<a:solidFill><a:srgbClr val="${ctx.style.codeColor}"/></a:solidFill>` +
        `<a:latin typeface="${escapeXml(ctx.style.codeFont)}"/>` +
        `</a:rPr>` +
        `<a:t>${escapeXml(line || ' ')}</a:t>` +
        `</a:r>` +
        `</a:p>`,
    );
  }
  return parts.join('');
}

function convertTable(node: MarkdownTable, ctx: SlideContext): string {
  const parts: string[] = [];
  for (let ri = 0; ri < node.children.length; ri++) {
    const row = node.children[ri];
    parts.push(convertTableRow(row, ctx, ri === 0));
  }
  return parts.join('');
}

function convertTableRow(row: MarkdownTableRow, ctx: SlideContext, isHeader: boolean): string {
  const cells: string[] = [];
  for (const cell of row.children) {
    cells.push(extractPlainText(cell.children));
  }
  const text = cells.join('  |  ');
  const format: InlineRunFormat = isHeader ? { bold: true } : {};
  return `<a:p>${makeRun(text, format, ctx.style)}</a:p>`;
}

function convertThematicBreak(ctx: SlideContext): string {
  return `<a:p><a:pPr algn="ctr"><a:spcBef><a:spcPts val="600"/></a:spcBef><a:spcAft><a:spcPts val="1200"/></a:spcAft><a:buNone/></a:pPr><a:r><a:rPr lang="en-US" sz="800"><a:solidFill><a:srgbClr val="${ctx.style.mutedColor}"/></a:solidFill></a:rPr><a:t>────────────────────</a:t></a:r><a:endParaRPr lang="en-US" sz="800"/></a:p>`;
}

function convertHtmlBlock(node: MarkdownHtmlBlock, ctx: SlideContext): string {
  const text = stripHtmlTags(node.rawHtml).trim();
  if (!text) return '';
  return `<a:p>${makeRun(text, {}, ctx.style)}</a:p>`;
}

function convertMathBlock(node: MarkdownMathBlock): string {
  return (
    `<a:p>` +
    `<a:pPr algn="ctr"/>` +
    `<a:r>` +
    `<a:rPr lang="en-US" i="1">` +
    `<a:latin typeface="Cambria Math"/>` +
    `</a:rPr>` +
    `<a:t>${escapeXml(node.value)}</a:t>` +
    `</a:r>` +
    `</a:p>`
  );
}

// ============================================
// Inline Conversion (DrawingML runs)
// ============================================

/**
 * PPTX leaf handlers for the shared run-based inline walker. The traversal
 * (format threading) lives in `shared/inlineRuns.ts`; these emit DrawingML.
 * `linkId` is the relationship id of the link the runs are inside: DrawingML
 * has no element around a link's runs, so each of them carries it.
 */
function pptxRunHandlers(ctx: SlideContext, linkId?: string): InlineRunHandlers {
  return {
    run: (text, format) => makeRun(text, format, ctx.style, linkId),
    link: (node, format) => convertLink(node, ctx, format),
    image: (node, format) => convertImage(node, format, ctx, linkId),
    icon: (node, format) => makeIconRun(node, format, ctx, linkId),
    lineBreak: () => `<a:br/>`,
  };
}

function convertInlines(
  nodes: MarkdownInlineNode[],
  ctx: SlideContext,
  format: InlineRunFormat = {},
): string {
  return inlineNodesToRuns(nodes, pptxRunHandlers(ctx), format);
}

/** The `a:rPr` attributes of a run's format. */
function runAttributes(format: InlineRunFormat): string[] {
  const attributes = [`lang="en-US"`, `dirty="0"`];
  if (format.bold) attributes.push(`b="1"`);
  if (format.italic) attributes.push(`i="1"`);
  if (format.strike) attributes.push(`strike="sngStrike"`);
  // DrawingML expresses vertical alignment as a `baseline` OFFSET in
  // thousandths of a percent of the font size, not as an enum — the values
  // PowerPoint itself writes for its Superscript/Subscript buttons.
  if (format.vertAlign) {
    attributes.push(`baseline="${format.vertAlign === 'superscript' ? 30000 : -25000}"`);
  }
  return attributes;
}

function makeRun(
  text: string,
  format: InlineRunFormat,
  style: SlideStyle,
  linkId?: string,
): string {
  if (!text) return '';

  const rPrParts = runAttributes(format);

  // `a:rPr` children must follow the ECMA-376 `CT_TextCharacterProperties`
  // sequence: ln → EG_FillProperties (solidFill) → EG_EffectProperties →
  // highlight → underline groups → latin → ea → cs → … → hlinkClick. The fill
  // group must precede `a:latin`; PowerPoint is lenient, strict validators are
  // not.
  const fill = linkId
    ? style.linkColor
    : format.code
      ? style.codeColor
      : (format.color ?? (style.hasTheme ? style.text : undefined));
  let innerParts = fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : '';
  if (format.code) {
    innerParts += `<a:latin typeface="${escapeXml(style.codeFont)}"/>`;
    rPrParts.push(`sz="${DEFAULT_CODE_SIZE}"`);
  }
  innerParts += linkClickXml(linkId);

  return (
    `<a:r>` +
    `<a:rPr ${rPrParts.join(' ')}>${innerParts}</a:rPr>` +
    `<a:t>${escapeXml(text)}</a:t>` +
    `</a:r>`
  );
}

function makeIconRun(
  node: MarkdownInlineIcon,
  format: InlineRunFormat,
  ctx: SlideContext,
  linkId?: string,
): string {
  const glyph = fontAwesomeGlyph(node.family, node.name);
  if (!glyph) return makeRun(`{[${node.token}]}`, format, ctx.style, linkId);

  const face = fontAwesomeFace(node.family);
  ctx.iconFamilies.add(node.family);
  const attrs = [`lang="en-US"`, `dirty="0"`];
  if (format.strike) attrs.push(`strike="sngStrike"`);
  const color = linkId
    ? ctx.style.linkColor
    : (format.color ?? (ctx.style.hasTheme ? ctx.style.text : undefined));
  const fill = color ? `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` : '';
  return (
    `<a:r><a:rPr ${attrs.join(' ')}>` +
    fill +
    `<a:latin typeface="${escapeXml(face.typeface)}"/>` +
    linkClickXml(linkId) +
    `</a:rPr><a:t>${escapeXml(glyph)}</a:t></a:r>`
  );
}

function convertLink(node: MarkdownLink, ctx: SlideContext, format: InlineRunFormat): string {
  const linkId = ctx.addHyperlink(node.url) ?? undefined;
  return inlineNodesToRuns(node.children, pptxRunHandlers(ctx, linkId), format);
}

function convertImage(
  node: MarkdownImage,
  format: InlineRunFormat,
  ctx: SlideContext,
  linkId?: string,
): string {
  // For inline images (not image-only paragraphs), try to embed
  if (ctx.images) {
    const data = isSvgImageSource(node.url) ? undefined : ctx.images.get(node.url);
    if (data) {
      // Register for rendering as a shape; return empty text
      ctx.addImage(node.url, data, node.alt || '', linkId);
      return '';
    }
  }
  const alt = node.alt || node.url;
  return makeRun(`[Image: ${alt}]`, { ...format, italic: true }, ctx.style, linkId);
}

// ============================================
// Package Assembly
// ============================================

/** The master, layouts and theme a deck's slides hang off. */
interface DeckStructure {
  /** One XML part per slide layout, in `slideLayoutN.xml` order. */
  layoutXmls: string[];
  /** The master, given the relationship id of each layout from it. */
  masterXml: (layoutRelIds: string[]) => string;
  themeXml: string;
  /** `firstSlideNum`, when the deck numbers its slides from other than 1. */
  firstSlideNumber?: number;
}

/** The semantic path's structure: one Title and Content layout, Office's theme. */
const semanticDeckStructure = ({ linkColor }: SlideStyle): DeckStructure => ({
  layoutXmls: [buildSlideLayoutXml()],
  masterXml: ([layoutRelId]) => buildSlideMasterXml(layoutRelId!),
  themeXml: buildThemeXml(linkColor),
});

async function buildPptxPackage(
  slideXmls: string[],
  slideContexts: SlideContext[],
  options: PptxExportOptions,
  structure: DeckStructure,
  /** Speaker-note lines per slide, by index; a deck with none writes no notes parts. */
  slideNotes: ReadonlyArray<readonly string[] | undefined> = [],
): Promise<ArrayBuffer> {
  const pkg = createPackage();
  const slideCount = slideXmls.length;
  const hasNotes = slideNotes.some((lines) => (lines?.length ?? 0) > 0);

  // One allocator, keyed by rels part — see `RelIdAllocator`. The slide,
  // slideMaster and theme rels all live in ppt/_rels/presentation.xml.rels,
  // so they must share a counter.
  const relIds = new RelIdAllocator();
  const PRESENTATION_PART = 'ppt/presentation.xml';
  const SLIDE_MASTER_PART = 'ppt/slideMasters/slideMaster1.xml';

  const slideRelIds: string[] = [];
  for (let i = 0; i < slideCount; i++) {
    slideRelIds.push(relIds.alloc(PRESENTATION_PART));
  }
  const slideMasterRelId = relIds.alloc(PRESENTATION_PART);
  const themeRelId = relIds.alloc(PRESENTATION_PART);
  const usedIconFamilies = new Set<IconFamily>();
  for (const ctx of slideContexts) {
    for (const family of ctx.iconFamilies) usedIconFamilies.add(family);
  }
  const embeddedIconFonts = fontAwesomeFaces(usedIconFamilies).map((face) => ({
    face,
    relId: relIds.alloc(PRESENTATION_PART),
  }));
  const notesMasterRelId = hasNotes ? relIds.alloc(PRESENTATION_PART) : undefined;

  // --- ppt/presentation.xml ---
  const presentationXml = buildPresentationXml(
    slideCount,
    slideRelIds,
    slideMasterRelId,
    embeddedIconFonts.map(({ face, relId }) => ({ typeface: face.typeface, relId })),
    notesMasterRelId,
    structure.firstSlideNumber,
  );
  pkg.addPart('ppt/presentation.xml', presentationXml, CONTENT_TYPE_PPTX_PRESENTATION);

  // --- Slides ---
  for (let i = 0; i < slideCount; i++) {
    const slidePath = `ppt/slides/slide${i + 1}.xml`;
    pkg.addPart(slidePath, slideXmls[i], CONTENT_TYPE_PPTX_SLIDE);

    // Per-slide relationships: layout + hyperlinks + images, all allocated
    // from the slide's own counter inside SlideContext.
    const ctx = slideContexts[i];
    const notes = slideNotes[i];
    if (notes && notes.length > 0) {
      const notesPart = `ppt/notesSlides/notesSlide${i + 1}.xml`;
      pkg.addPart(notesPart, buildNotesSlideXml(notes), CONTENT_TYPE_PPTX_NOTES_SLIDE);
      pkg.addRelationship(notesPart, {
        id: 'rId1',
        type: REL_NOTES_MASTER,
        target: '../notesMasters/notesMaster1.xml',
      });
      pkg.addRelationship(notesPart, {
        id: 'rId2',
        type: REL_SLIDE,
        target: `../slides/slide${i + 1}.xml`,
      });
      ctx.relationships.push({
        id: ctx.allocRelId(),
        type: REL_NOTES_SLIDE,
        target: `../notesSlides/notesSlide${i + 1}.xml`,
      });
    }
    for (const rel of ctx.relationships) pkg.addRelationship(slidePath, rel);

    const parts = new Map(ctx.embeddedImages.map((img) => [img.mediaPath, img]));
    for (const img of parts.values()) {
      pkg.addBinaryPart(img.mediaPath, img.data, img.contentType);
    }
  }

  // --- Slide layouts ---
  const masterLayoutRelIds: string[] = [];
  structure.layoutXmls.forEach((layoutXml, index) => {
    const layoutPart = `ppt/slideLayouts/slideLayout${index + 1}.xml`;
    const layoutMasterRelId = relIds.alloc(layoutPart);
    pkg.addPart(layoutPart, layoutXml, CONTENT_TYPE_PPTX_SLIDE_LAYOUT);
    pkg.addRelationship(layoutPart, {
      id: layoutMasterRelId,
      type: REL_SLIDE_MASTER,
      target: '../slideMasters/slideMaster1.xml',
    });
    const masterLayoutRelId = relIds.alloc(SLIDE_MASTER_PART);
    masterLayoutRelIds.push(masterLayoutRelId);
    pkg.addRelationship(SLIDE_MASTER_PART, {
      id: masterLayoutRelId,
      type: REL_SLIDE_LAYOUT,
      target: `../slideLayouts/slideLayout${index + 1}.xml`,
    });
  });

  // --- Slide master ---
  const masterThemeRelId = relIds.alloc(SLIDE_MASTER_PART);
  pkg.addPart(
    SLIDE_MASTER_PART,
    structure.masterXml(masterLayoutRelIds),
    CONTENT_TYPE_PPTX_SLIDE_MASTER,
  );
  pkg.addRelationship(SLIDE_MASTER_PART, {
    id: masterThemeRelId,
    type: REL_THEME,
    target: '../theme/theme1.xml',
  });

  // --- Theme ---
  pkg.addPart('ppt/theme/theme1.xml', structure.themeXml, CONTENT_TYPE_PPTX_THEME);

  // --- Notes master (only when a slide has speaker notes) ---
  // PowerPoint requires the notes master to carry its own theme part.
  if (notesMasterRelId) {
    const NOTES_MASTER_PART = 'ppt/notesMasters/notesMaster1.xml';
    pkg.addPart(NOTES_MASTER_PART, buildNotesMasterXml(), CONTENT_TYPE_PPTX_NOTES_MASTER);
    pkg.addPart('ppt/theme/theme2.xml', structure.themeXml, CONTENT_TYPE_PPTX_THEME);
    pkg.addRelationship(NOTES_MASTER_PART, {
      id: relIds.alloc(NOTES_MASTER_PART),
      type: REL_THEME,
      target: '../theme/theme2.xml',
    });
    pkg.addRelationship('ppt/presentation.xml', {
      id: notesMasterRelId,
      type: REL_NOTES_MASTER,
      target: 'notesMasters/notesMaster1.xml',
    });
  }

  // --- Root relationship ---
  pkg.addRelationship('', {
    id: 'rId1',
    type: REL_OFFICE_DOCUMENT,
    target: 'ppt/presentation.xml',
  });

  // --- Presentation relationships ---
  for (let i = 0; i < slideCount; i++) {
    pkg.addRelationship('ppt/presentation.xml', {
      id: slideRelIds[i],
      type: REL_SLIDE,
      target: `slides/slide${i + 1}.xml`,
    });
  }
  pkg.addRelationship('ppt/presentation.xml', {
    id: slideMasterRelId,
    type: REL_SLIDE_MASTER,
    target: 'slideMasters/slideMaster1.xml',
  });
  pkg.addRelationship('ppt/presentation.xml', {
    id: themeRelId,
    type: REL_THEME,
    target: 'theme/theme1.xml',
  });
  for (const { face, relId } of embeddedIconFonts) {
    const filename = `${face.fileStem}.fntdata`;
    const data = await fontAwesomeFontData(face);
    pkg.addBinaryPart(`ppt/fonts/${filename}`, data, CONTENT_TYPE_PPTX_FONT);
    pkg.addRelationship('ppt/presentation.xml', {
      id: relId,
      type: REL_FONT,
      target: `fonts/${filename}`,
    });
  }

  // --- Core properties ---
  if (options.title || options.author || options.description) {
    pkg.setCoreProperties({
      title: options.title,
      creator: options.author,
      description: options.description,
      created: new Date().toISOString(),
      modified: new Date().toISOString(),
    });
  }

  return pkg.toArrayBuffer();
}

// ============================================
// Helpers
// ============================================

/**
 * The extension an embedded picture's part takes: its file name's, or the one
 * its bytes ask for when the name (a URL, chiefly) has no picture extension.
 */
function imageExtension(src: string, data: ArrayBuffer): string {
  const name = src.split(/[?#]/)[0]!.split('/').pop() ?? '';
  const ext = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase();
  if (ext && inferMimeType(ext).startsWith('image/')) return ext;
  switch (new Uint8Array(data)[0]) {
    case 0xff:
      return 'jpg';
    case 0x47:
      return 'gif';
    case 0x52:
      return 'webp';
    case 0x42:
      return 'bmp';
    default:
      return 'png';
  }
}
