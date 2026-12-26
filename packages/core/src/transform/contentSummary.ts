/** Scoped visual extraction and bounded prose for compact summary styles. */
import type { Block } from '../schemas/Doc.js';
import type { TemplateBlock } from '../schemas/BlockTemplates.js';
import type { HtmlNode, MarkdownBlockNode, MarkdownNode } from '../markdown/types.js';
import { mediaKindForUrl } from '../markdown/mediaReference.js';
import { extractPlainText, getChildren } from '../markdown/utils.js';
import { parseHtmlToNodes, stringifyHtmlNodes } from '../markdown/htmlParse.js';
import { findBlockVideoEmbed, isVideoEmbedUrl } from '../markdown/videoEmbed.js';
import { isSentenceBoundary } from '../generate/contentExtractor.js';
import {
  deriveTemplateInputs,
  extractEmbeddedVideos,
  extractImages,
  isPictureFence,
} from '../doc/templateInputs.js';
import { isAsciiDiagramFence } from '../doc/asciiDiagram/detect.js';
import { isTreeFence } from '../doc/treeview/detect.js';
import { isAsciiTimelineFence } from '../doc/asciiTimeline/detect.js';
import { isContainerTemplate } from '../doc/templates/templateNames.js';
import { coerceTemplateParams } from '../doc/templates/inputDescriptors.js';

const NATIVE_FEATURE_TEMPLATES = new Set([
  'diagram',
  'tree',
  'timeline',
  'map',
  'drawing',
  'layout',
  'dataTable',
  'barChart',
  'columnChart',
  'pieChart',
  'donutChart',
  'lineChart',
  'areaChart',
  'scatterChart',
]);
const PROSE_KEYS = new Set([
  'body',
  'subtitle',
  'description',
  'explanation',
  'definition',
  'detail',
  'caption',
  'quote',
  'text',
]);

/** The text up to its first full stop that ends a sentence, not one in "Dr." or "U.S.". */
function firstSentence(text: string): string {
  for (const match of text.matchAll(/[.!?](?:["'”’])?(?=\s|$)/g)) {
    if (isSentenceBoundary(text, match.index)) return text.slice(0, match.index) + match[0];
  }
  return text;
}

/** One sentence, at most 24 words / 180 characters, including the ellipsis. */
export function briefText(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const words = firstSentence(normalized).split(/\s+/).filter(Boolean);
  let brief = words.slice(0, 24).join(' ');
  const truncated = words.length > 24 || brief.length > 180;
  if (brief.length > 179 && truncated) {
    brief = brief
      .slice(0, 179)
      .replace(/\s+\S*$/, '')
      .trimEnd();
  }
  return truncated ? `${brief.replace(/[.,;:!?]+$/, '')}…` : brief;
}

/** Remove HTML prose while retaining media attributes and nested video sources. */
function htmlFeatures(nodes: HtmlNode[]): HtmlNode[] {
  return nodes.flatMap((node): HtmlNode[] => {
    if (node.type !== 'htmlElement') return [];
    const tag = node.tagName.toLowerCase();
    if (tag === 'img') return [node];
    if (tag === 'video') {
      return [
        {
          ...node,
          children: node.children.filter(
            (child) =>
              child.type === 'htmlElement' &&
              ['source', 'track'].includes(child.tagName.toLowerCase()),
          ),
        },
      ];
    }
    return htmlFeatures(node.children);
  });
}

/** On one line `<video><source></video>` is parsed as sibling tags: one node again. */
function withWholeVideos(nodes: readonly MarkdownNode[]): MarkdownNode[] {
  const whole: MarkdownNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const end =
      node.type === 'htmlInline' && /^<video\b/i.test(node.rawHtml)
        ? nodes.findIndex(
            (next, at) => at > i && next.type === 'htmlInline' && /^<\/video\b/i.test(next.rawHtml),
          )
        : -1;
    if (end < 0) {
      whole.push(node);
      continue;
    }
    const rawHtml = nodes
      .slice(i, end + 1)
      .map((tag) => (tag.type === 'htmlInline' ? tag.rawHtml : ''))
      .join('');
    whole.push({ type: 'htmlInline', rawHtml, htmlChildren: parseHtmlToNodes(rawHtml) });
    i = end;
  }
  return whole;
}

/** Lift nested visuals into top-level body nodes without their surrounding prose. */
export function extractFeatureContents(
  contents: MarkdownBlockNode[] | undefined,
  keepData = false,
): MarkdownBlockNode[] {
  const features: MarkdownBlockNode[] = [];
  const visit = (node: MarkdownNode): void => {
    if (node.type === 'code') {
      if (
        isPictureFence(node) ||
        isAsciiDiagramFence(node) ||
        isTreeFence(node) ||
        isAsciiTimelineFence(node) ||
        (keepData && /^(json|ya?ml)$/i.test(node.lang ?? '') && /\bdata\b/i.test(node.meta ?? ''))
      )
        features.push(node);
      return;
    }
    if (node.type === 'table') {
      if (keepData) features.push(node);
      else for (const child of getChildren(node)) visit(child);
      return;
    }
    if (node.type === 'image' || (node.type === 'link' && mediaKindForUrl(node.url) === 'video')) {
      features.push({ type: 'paragraph', children: [node] });
      return;
    }
    if (node.type === 'htmlBlock' || node.type === 'htmlInline') {
      const htmlChildren = htmlFeatures(node.htmlChildren);
      if (htmlChildren.length) {
        features.push({
          type: 'htmlBlock',
          htmlChildren,
          rawHtml: stringifyHtmlNodes(htmlChildren),
        });
      }
      return;
    }
    for (const child of withWholeVideos(getChildren(node))) visit(child);
  };
  for (const node of contents ?? []) {
    // An online video is a paragraph that is only its link.
    if (findBlockVideoEmbed(node)) features.push(node);
    else visit(node);
  }
  return features;
}

/** A clip as a `<video>` in a node of its own, which can start part way in. */
function videoNode(src: string, attributes: Record<string, string>): MarkdownBlockNode {
  const htmlChildren: HtmlNode[] = [
    {
      type: 'htmlElement',
      tagName: 'video',
      selfClosing: false,
      children: [],
      attributes: { src, ...attributes },
    },
  ];
  return { type: 'htmlBlock', htmlChildren, rawHtml: stringifyHtmlNodes(htmlChildren) };
}

/**
 * The videos in a section's text or on its template, for the slides that show
 * a highlight in its place: clips, which can play on from slide to slide, and
 * online players, which cannot.
 */
export function sectionVideos(block: Block): {
  clips: MarkdownBlockNode[];
  hosted: MarkdownBlockNode[];
} {
  const features = extractFeatureContents(block.contents);
  const nodes = [...features, ...typedVideoContents(block, features)];
  return {
    clips: nodes.flatMap((node) => {
      const videos = extractEmbeddedVideos([node]);
      if (!videos.length) return [];
      if (node.type !== 'htmlBlock')
        return videos.map(({ src, alt }) => videoNode(src, alt ? { 'aria-label': alt } : {}));
      const htmlChildren = node.htmlChildren.filter(
        (child) => child.type === 'htmlElement' && child.tagName.toLowerCase() === 'video',
      );
      return [{ ...node, htmlChildren, rawHtml: stringifyHtmlNodes(htmlChildren) }];
    }),
    hosted: nodes.filter((node) => findBlockVideoEmbed(node)),
  };
}

function withoutProse<T>(record: Record<string, T> | undefined): Record<string, T> | undefined {
  return (
    record && Object.fromEntries(Object.entries(record).filter(([key]) => !PROSE_KEYS.has(key)))
  );
}

/**
 * Preserve programmatically supplied imagery as well as Markdown body media.
 * Template inputs derived from the body (`imageSrc` from its first picture)
 * name pictures `bodyMedia` already keeps; those are not added twice.
 */
function typedMediaContents(
  block: Block,
  bodyMedia: readonly MarkdownBlockNode[],
): MarkdownBlockNode[] {
  const record = typedInputs(block);
  const contents: MarkdownBlockNode[] = [];
  const seen = new Set(extractImages([...bodyMedia]).map((image) => image.src));
  const addImage = (src: unknown, alt: unknown): void => {
    if (typeof src === 'string' && src && !seen.has(src)) {
      seen.add(src);
      contents.push({
        type: 'paragraph',
        children: [{ type: 'image', url: src, alt: typeof alt === 'string' ? alt : '' }],
      });
    }
  };
  addImage(record.imageSrc, record.imageAlt);
  for (const key of ['accentImage', 'backgroundImage']) {
    const image = record[key];
    if (image && typeof image === 'object') {
      const data = image as Record<string, unknown>;
      addImage(data.src, data.alt);
    }
  }
  if (Array.isArray(record.images)) {
    for (const image of record.images) {
      if (image && typeof image === 'object') {
        const data = image as Record<string, unknown>;
        addImage(data.src, data.alt);
      }
    }
  }
  return [...contents, ...typedVideoContents(block, bodyMedia)];
}

/** A block's template inputs, wherever they were given. */
function typedInputs(block: Block): Record<string, unknown> {
  return {
    ...block,
    ...block.templateData,
    ...coerceTemplateParams(block.template ?? '', block.templateOverrides ?? {}).input,
  };
}

/** The video a template plays (`videoSrc`, `backgroundVideo`), unless it is in the body. */
function typedVideoContents(
  block: Block,
  bodyMedia: readonly MarkdownBlockNode[],
): MarkdownBlockNode[] {
  const inputs = typedInputs(block);
  const background = (inputs.backgroundVideo ?? {}) as Record<string, unknown>;
  const video = inputs.videoSrc ? { ...inputs, src: inputs.videoSrc } : background;
  const { src, posterSrc, clipStart, clipEnd } = video as Record<string, unknown>;
  if (typeof src !== 'string' || !src) return [];
  if (isVideoEmbedUrl(src)) {
    const link: MarkdownBlockNode = {
      type: 'paragraph',
      children: [{ type: 'link', url: src, children: [{ type: 'text', value: src }] }],
    };
    const page = findBlockVideoEmbed(link)?.embed.watchUrl;
    return bodyMedia.some((node) => findBlockVideoEmbed(node)?.embed.watchUrl === page)
      ? []
      : [link];
  }
  if (extractEmbeddedVideos([...bodyMedia]).some((shown) => shown.src === src)) return [];
  return [
    videoNode(src, {
      ...(typeof posterSrc === 'string' ? { poster: posterSrc } : {}),
      ...(typeof clipStart === 'number'
        ? { 'data-squisq-video-clip-start': String(clipStart) }
        : {}),
      ...(typeof clipEnd === 'number' ? { 'data-squisq-video-clip-end': String(clipEnd) } : {}),
    }),
  ];
}

export function summarizeBlock(block: Block, mode: 'brief' | 'headings-and-features'): Block {
  const title = block.sourceHeading ? extractPlainText(block.sourceHeading) : (block.title ?? '');
  const nativeFeature = NATIVE_FEATURE_TEMPLATES.has(block.template ?? '');
  const authoredTemplate =
    mode === 'headings-and-features' &&
    !!block.template &&
    !block.autoTemplate &&
    (!block.sourceHeading ||
      !!block.sourceHeading.templateAnnotation ||
      !!block.promotedBodyAnnotation);
  const keepTemplate = nativeFeature || authoredTemplate;
  const tableInputs = keepTemplate
    ? null
    : deriveTemplateInputs('dataTable', title, block.contents);
  const featureContents = extractFeatureContents(block.contents, keepTemplate || !!tableInputs);
  const brief =
    mode === 'brief'
      ? briefText(
          (block.contents ?? [])
            .filter(
              (node) =>
                ['paragraph', 'list', 'blockquote'].includes(node.type) &&
                !findBlockVideoEmbed(node),
            )
            .map((node) => extractPlainText(node))
            .join(' '),
        )
      : '';
  const template = keepTemplate
    ? block.template!
    : tableInputs
      ? 'dataTable'
      : brief
        ? 'content'
        : 'sectionHeader';
  const contents: MarkdownBlockNode[] = [
    ...(brief && !nativeFeature && !tableInputs
      ? [{ type: 'paragraph' as const, children: [{ type: 'text' as const, value: brief }] }]
      : []),
    ...featureContents,
    ...typedMediaContents(block, featureContents),
  ];
  const base: Block & { sourceStartTime: number; sourceDuration: number } = {
    id: block.id,
    startTime: block.startTime,
    duration: block.duration,
    audioSegment: block.audioSegment,
    title,
    template,
    contents,
    summaryMode: mode,
    ...(mode === 'headings-and-features' && !keepTemplate && !tableInputs && contents.length
      ? { summaryLayout: 'feature' as const }
      : {}),
    sourceBlockId: block.id,
    sourceCharOffset: 0,
    sourceStartTime: block.startTime,
    sourceDuration: block.duration,
    transition: block.transition,
    media: block.media,
    ...(block.sourceHeading
      ? { sourceHeading: { ...block.sourceHeading, templateAnnotation: { template } } }
      : {}),
  };
  if (!keepTemplate && !tableInputs) return base;
  // Blank defaults as well as authored prose: deriving template inputs from
  // visual-only contents must not turn image alt text or diagram code into a body.
  const headingInputs = authoredTemplate
    ? {
        body: '',
        subtitle: '',
        description: template === 'statHighlight' ? title : '',
        explanation: '',
        definition: '',
        detail: '',
        ...(template === 'list' ? { items: [] } : {}),
        ...(template === 'imageWithCaption' || template === 'videoWithCaption'
          ? { caption: title }
          : {}),
        ...(template === 'quote' ? { quote: title } : {}),
        ...(template === 'pullQuote' || template === 'fullBleedQuote' ? { text: title } : {}),
      }
    : {};
  return {
    ...(keepTemplate ? withoutProse(block as unknown as Record<string, unknown>) : {}),
    ...base,
    ...headingInputs,
    children: keepTemplate && isContainerTemplate(template) ? block.children : undefined,
    templateData: tableInputs ?? { ...withoutProse(block.templateData), ...headingInputs },
    templateOverrides: keepTemplate
      ? withoutProse(
          template === 'list'
            ? Object.fromEntries(
                Object.entries(block.templateOverrides ?? {}).filter(([key]) => key !== 'items'),
              )
            : block.templateOverrides,
        )
      : undefined,
  };
}

/** Bound promoted highlights too, and keep the visuals of their source block. */
export function summarizeHighlight(block: TemplateBlock, source: Block): TemplateBlock {
  const features = extractFeatureContents(source.contents);
  const summary = {
    ...block,
    summaryMode: 'brief' as const,
    contents: [...features, ...typedMediaContents(source, features)],
  };
  if (summary.template === 'quote') return { ...summary, quote: briefText(summary.quote) };
  if (summary.template === 'statHighlight')
    return { ...summary, description: briefText(summary.description), detail: undefined };
  if (summary.template === 'fullBleedQuote' || summary.template === 'pullQuote')
    return { ...summary, text: briefText(summary.text) };
  return summary;
}
