import type {
  Block,
  CustomTemplateDefinition,
  DocBlock,
  Layer,
  MediaProvider,
  Theme,
  ViewportConfig,
} from '@bendyline/squisq/schemas';
import {
  coerceTemplateParams,
  CONCEPT_SPECS,
  conceptDowngrade,
  deriveTemplateInputs,
  extractBodyPlainText,
  extractEmbeddedVideos,
  extractHostedVideos,
  extractBlockquoteText,
  extractImages,
  isPictureFence,
  materializeBlockLayers,
  type MaterializeBlockLayersOptions,
} from '@bendyline/squisq/doc';
import { extractPlainText } from '@bendyline/squisq/markdown';

export interface TemplatePreviewSource {
  block: Block;
  theme: Theme;
  viewport: ViewportConfig;
  basePath?: string;
  mediaProvider?: MediaProvider | null;
  customTemplates?: readonly CustomTemplateDefinition[];
}

export interface TemplatePreviewResult {
  visual: Block | null;
  warning?: string;
}

const NUMBER_RE =
  /(?:[$\u20ac\u00a3\u00a5]\s?\d+(?:[.,]\d+)*(?:\s?(?:[MBK]|million|billion|thousand))?|\d+(?:[.,]\d+)*\s?(?:%|\u2030|x|\u00d7|[MBK]|million|billion|thousand|percent|years?|days?|hours?)|\d{3,}(?:[.,]\d+)*)/i;

const DATE_RE =
  /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|Q[1-4]\s+\d{4}|\d{4}s|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4})\b/i;

export function resolveTemplateContentPreview(
  templateName: string,
  source: TemplatePreviewSource,
): Block | null {
  return resolveTemplateContentPreviewResult(templateName, source).visual;
}

export function resolveTemplateContentPreviewResult(
  templateName: string,
  source: TemplatePreviewSource,
): TemplatePreviewResult {
  const { block, theme, viewport } = source;
  const headingText = getHeadingText(block);
  const bodyText = extractBodyPlainText(block.contents);
  const sameTemplate = block.template === templateName;
  // Authored data fences survive a template change; automatically derived
  // inputs are rebuilt from the body for the new template.
  const templateData = sameTemplate || !block.autoTemplate ? block.templateData : undefined;
  const existingInputs =
    sameTemplate &&
    ((block.templateData && Object.keys(block.templateData).length > 0) ||
      (block.templateOverrides && Object.keys(block.templateOverrides).length > 0));
  // Picking a different template preserves the heading's annotation params.
  // Check them using the target template's coercion, just as rendering does.
  const providedInputs: Record<string, unknown> = {
    ...block,
    ...templateData,
    ...coerceTemplateParams(templateName, block.templateOverrides ?? {}).input,
  };
  const { inputs, warning } = buildTemplatePreviewInputs(
    templateName,
    block,
    headingText,
    bodyText,
    providedInputs,
  );

  if (!inputs && (warning || !existingInputs)) return { visual: null, warning };

  const candidate: Block = {
    ...(inputs ?? {}),
    ...block,
    id: `template-preview-${block.id}-${templateName}`,
    template: templateName,
    title: headingText || block.title || templateName,
    duration: 1,
    audioSegment: 0,
    layers: undefined,
    templateData,
    templateOverrides: block.templateOverrides,
  };

  const ctx: MaterializeBlockLayersOptions = {
    blockIndex: 0,
    totalBlocks: 1,
    theme,
    viewport,
    customTemplates: source.customTemplates,
  };

  try {
    const materialized = materializeBlockLayers(candidate as unknown as DocBlock, ctx);
    const { layers } = materialized;
    if (materialized.diagnostic) {
      return { visual: null, warning: materialized.diagnostic.message };
    }
    if (layers.length === 0) return { visual: null, warning };
    // The block's own template always shows as it draws today. Another one
    // that would draw some other picture says so instead of posing as it.
    if (!sameTemplate) {
      const instead = drawsInstead(templateName, candidate, layers);
      if (instead) return { visual: null, warning: instead };
    }
    return {
      visual: { ...candidate, layers },
    };
  } catch {
    return { visual: null, warning };
  }
}

/** What a body has to hold for each template that reads a whole body. */
const BODY_SHAPE_NEEDS: Readonly<Record<string, string | undefined>> = {
  insight: 'Needs a short paragraph with a table, list, code or quote beside it.',
  keyPoint: 'Needs a few sentences of prose.',
  callout: 'Needs some text.',
  compare: 'Needs two titled lists.',
  groups: 'Needs two to five titled lists.',
  pairs: 'Needs pairs, such as questions with their answers or a table with two columns.',
};

const isConceptTemplate = (name: string): name is keyof typeof CONCEPT_SPECS =>
  Object.prototype.hasOwnProperty.call(CONCEPT_SPECS, name);

/**
 * Why `templateName` would draw a different picture from its own here, as a
 * sentence, or `undefined` when it draws itself: a matrix without four ideas
 * draws cards, and a comparison too long for its panels is shown as content.
 */
function drawsInstead(
  templateName: string,
  candidate: Block,
  layers: readonly Layer[],
): string | undefined {
  const { items, groups } = {
    ...candidate,
    ...candidate.templateData,
  } as { items?: unknown; groups?: unknown };
  if (isConceptTemplate(templateName)) {
    const downgrade = conceptDowngrade(templateName, Array.isArray(items) ? items : undefined);
    if (!downgrade) return undefined;
    const drawn =
      downgrade.drawsAs === 'list'
        ? 'a list'
        : downgrade.drawsAs === 'process'
          ? 'a process'
          : downgrade.drawsAs;
    return `This would be drawn as ${drawn}: ${downgrade.reason}.`;
  }
  if (!BODY_SHAPE_NEEDS[templateName]) return undefined;
  if (templateName === 'compare' && Array.isArray(groups) && groups.length > 2) {
    return `This would be drawn as groups: a comparison sets two lists and this has ${groups.length}.`;
  }
  // `body` is the content template's text layer: the drawing had no room.
  return layers.some((layer) => layer.id === 'body')
    ? 'This would be shown as content: the section is too long for the drawing.'
    : undefined;
}

function buildTemplatePreviewInputs(
  templateName: string,
  block: Block,
  headingText: string,
  bodyText: string,
  provided: Record<string, unknown>,
): { inputs: Record<string, unknown> | null; warning?: string } {
  const contents = block.contents;
  const text = [headingText, bodyText].filter(Boolean).join('\n');
  const hasAuthoredHeadingInput =
    block.template === templateName && !!block.sourceHeading && !!headingText;

  switch (templateName) {
    case 'content':
      // The content renderer reads the original AST from `context.block`.
      // A non-null input is still needed to opt into a live gallery preview.
      return { inputs: text ? { title: headingText } : null };
    case 'title':
      return {
        inputs: text
          ? {
              title: headingText || firstLine(bodyText) || 'Untitled',
              ...(headingText && bodyText ? { subtitle: bodyText } : {}),
            }
          : null,
      };
    case 'sectionHeader': {
      if (!text) return { inputs: null };
      const image = extractImages(contents, 1)[0];
      return {
        inputs: {
          title: headingText || firstLine(bodyText) || 'Untitled',
          ...(image
            ? {
                imageSrc: image.src,
                imageAlt: image.alt || headingText,
              }
            : {}),
        },
      };
    }
    case 'statHighlight':
      if (!hasAuthoredHeadingInput && !hasTextOrNumber(provided.stat) && !NUMBER_RE.test(text)) {
        return { inputs: null, warning: 'No stat found in this block' };
      }
      return {
        inputs: deriveTemplateInputs(templateName, headingText, contents, { placeholders: false }),
      };
    case 'quote':
    case 'fullBleedQuote': {
      const quoteText = extractBlockquoteText(contents) || bodyText;
      return {
        inputs:
          quoteText ||
          hasAuthoredHeadingInput ||
          hasTextOrNumber(provided[templateName === 'quote' ? 'quote' : 'text'])
            ? (deriveTemplateInputs(templateName, headingText, contents, { placeholders: false }) ??
              {})
            : null,
      };
    }
    case 'pullQuote': {
      const inputs = derivePullQuoteInputs(block, headingText, bodyText);
      const hasImage =
        hasMediaSource(provided.backgroundImage) || extractImages(contents, 1).length > 0;
      return {
        inputs: hasImage ? (inputs ?? { text: bodyText || headingText }) : null,
        ...(hasImage ? {} : { warning: 'No image found in this block' }),
      };
    }
    case 'factCard':
    case 'definitionCard':
      return {
        inputs:
          headingText &&
          (bodyText ||
            hasTextOrNumber(provided[templateName === 'factCard' ? 'explanation' : 'definition']))
            ? deriveTemplateInputs(templateName, headingText, contents, { placeholders: false })
            : null,
      };
    case 'twoColumn': {
      const derived = deriveTemplateInputs(templateName, headingText, contents, {
        placeholders: false,
      });
      const hasColumns = !!(derived?.left ?? provided.left) && !!(derived?.right ?? provided.right);
      return {
        inputs: hasColumns ? (derived ?? {}) : null,
        ...(hasColumns ? {} : { warning: 'Needs a list of exactly two short or labelled items.' }),
      };
    }
    case 'dateEvent':
      if (!hasAuthoredHeadingInput && !hasTextOrNumber(provided.date) && !DATE_RE.test(text)) {
        return { inputs: null, warning: 'No date found in this block' };
      }
      return {
        inputs: deriveTemplateInputs(templateName, headingText, contents, { placeholders: false }),
      };
    case 'comparisonBar': {
      // The bars come from the block's own values, never from its body.
      const hasValues = hasTextOrNumber(provided.leftValue) && hasTextOrNumber(provided.rightValue);
      return {
        inputs: hasValues ? {} : null,
        ...(hasValues
          ? {}
          : { warning: 'Needs two values in its block tag: leftValue and rightValue.' }),
      };
    }
    case 'leftFeature':
    case 'rightFeature': {
      const hasFeature = hasText(provided.imageSrc) || hasVisualFeature(contents, headingText);
      return {
        inputs: hasFeature
          ? (deriveTemplateInputs(templateName, headingText, contents, { placeholders: false }) ?? {
              title: headingText,
              body: bodyText,
            })
          : null,
        ...(hasFeature ? {} : { warning: 'No visual feature found in this block' }),
      };
    }
    case 'topFeature':
    case 'bottomFeature':
    case 'mediaOnly': {
      // Like `content`, these read the original AST from `context.block`;
      // without media they would only repeat the content preview.
      const hasFeature = hasVisualFeature(contents, headingText);
      return {
        inputs: hasFeature ? { title: headingText } : null,
        ...(hasFeature ? {} : { warning: 'No image or video found in this block' }),
      };
    }
    case 'imageWithCaption':
    case 'photoGrid': {
      const imageCount = extractImages(contents, templateName === 'photoGrid' ? 2 : 1).length;
      const hasProvidedImages =
        templateName === 'photoGrid'
          ? Array.isArray(provided.images) &&
            provided.images.length > 0 &&
            provided.images.every(hasMediaSource)
          : hasText(provided.imageSrc);
      const needsMoreImages =
        !hasProvidedImages && (templateName === 'photoGrid' ? imageCount < 2 : imageCount === 0);
      return {
        inputs: needsMoreImages
          ? null
          : (deriveTemplateInputs(templateName, headingText, contents, { placeholders: false }) ??
            {}),
        ...(needsMoreImages
          ? {
              warning:
                imageCount === 1
                  ? 'Photo Grid needs at least two images'
                  : 'No image found in this block',
            }
          : {}),
      };
    }
    case 'map': {
      const center = provided.center as { lat?: unknown; lng?: unknown } | undefined;
      const hasLocation =
        typeof center?.lat === 'number' &&
        Number.isFinite(center.lat) &&
        typeof center.lng === 'number' &&
        Number.isFinite(center.lng);
      return {
        inputs: hasLocation ? {} : null,
        ...(hasLocation ? {} : { warning: 'No map location found in this block' }),
      };
    }
    case 'videoWithCaption':
    case 'videoPullQuote': {
      const inputs = deriveTemplateInputs(templateName, headingText, contents, {
        placeholders: false,
      });
      const hasVideo =
        templateName === 'videoWithCaption'
          ? hasText(provided.videoSrc) || hasText(inputs?.videoSrc)
          : hasMediaSource(provided.backgroundVideo) || hasMediaSource(inputs?.backgroundVideo);
      return {
        inputs: hasVideo ? (inputs ?? {}) : null,
        ...(hasVideo
          ? {}
          : {
              warning: block.media?.some((clip) => clip.kind === 'video')
                ? "This template needs an inline video; this block's video plays separately"
                : 'No video found in this block',
            }),
      };
    }
    case 'diagram':
      return {
        inputs:
          deriveTemplateInputs(templateName, headingText, contents, { placeholders: false }) ??
          (block.children?.length || (Array.isArray(provided.nodes) && provided.nodes.length > 0)
            ? { title: headingText }
            : null),
      };
    case 'layout':
    case 'drawing':
      return {
        inputs: block.children && block.children.length > 0 ? { title: headingText } : null,
      };
    case 'barChart':
    case 'columnChart':
    case 'pieChart':
    case 'donutChart':
    case 'lineChart':
    case 'areaChart':
    case 'scatterChart':
    case 'dataTable': {
      const chartInputs =
        deriveTemplateInputs(templateName, headingText, contents, {
          placeholders: false,
        }) ??
        (Array.isArray(provided.headers) && Array.isArray(provided.rows) && provided.rows.length > 0
          ? {}
          : null);
      return {
        inputs: chartInputs,
        ...(chartInputs ? {} : { warning: 'No table found in this block' }),
      };
    }
    case 'list': {
      const inputs =
        deriveTemplateInputs(templateName, headingText, contents, { placeholders: false }) ??
        (Array.isArray(provided.items) && provided.items.length > 0 && provided.items.every(hasText)
          ? {}
          : null);
      return {
        inputs,
        ...(inputs ? {} : { warning: 'No list found in this block' }),
      };
    }
    case 'insight':
    case 'keyPoint':
    case 'callout':
    case 'compare':
    case 'groups':
    case 'pairs': {
      const derived = deriveTemplateInputs(templateName, headingText, contents, {
        placeholders: false,
      });
      const authored = {
        insight: hasText(provided.takeaway),
        keyPoint: hasText(provided.point),
        callout: hasText(provided.text),
        compare: Array.isArray(provided.groups) && provided.groups.length > 0,
        groups: Array.isArray(provided.groups) && provided.groups.length > 0,
        pairs: Array.isArray(provided.pairs) && provided.pairs.length > 0,
      }[templateName];
      const inputs = derived ?? (authored ? {} : null);
      return { inputs, ...(inputs ? {} : { warning: BODY_SHAPE_NEEDS[templateName] }) };
    }
    default: {
      const inputs = deriveTemplateInputs(templateName, headingText, contents, {
        placeholders: false,
      });
      if (inputs || !isConceptTemplate(templateName)) return { inputs };
      const authored = Array.isArray(provided.items) && provided.items.length > 0;
      return authored ? { inputs: {} } : { inputs: null, warning: 'No list found in this block' };
    }
  }
}

/** Body media a feature template can lead with: pictures, clips, players, diagrams. */
function hasVisualFeature(contents: Block['contents'], headingText: string): boolean {
  // Only drawn fences: a plain list can be read as a tree, but a feature
  // template sets it as text.
  const fences = (contents ?? []).filter((node) => node.type === 'code');
  return (
    extractImages(contents, 1).length > 0 ||
    extractEmbeddedVideos(contents, 1).length > 0 ||
    extractHostedVideos(contents, 1).length > 0 ||
    fences.some((node) => isPictureFence(node) && !!node.value.trim()) ||
    ['diagram', 'tree', 'timeline'].some(
      (template) => !!deriveTemplateInputs(template, headingText, fences, { placeholders: false }),
    )
  );
}

function derivePullQuoteInputs(
  block: Block,
  headingText: string,
  bodyText: string,
): Record<string, unknown> | null {
  const image = extractImages(block.contents, 1)[0];
  const text = extractBlockquoteText(block.contents) || bodyText || headingText;
  if (!image || !text) return null;
  return {
    text,
    backgroundImage: {
      src: image.src,
      alt: image.alt || headingText,
    },
  };
}

function hasTextOrNumber(value: unknown): boolean {
  return hasText(value) || (typeof value === 'number' && Number.isFinite(value));
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasMediaSource(value: unknown): boolean {
  return !!value && typeof value === 'object' && hasText((value as Record<string, unknown>).src);
}

function getHeadingText(block: Block): string {
  if (block.sourceHeading) return extractPlainText(block.sourceHeading).trim();
  return (block.title ?? block.id ?? '').trim();
}

function firstLine(value: string): string {
  return (
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? ''
  );
}
