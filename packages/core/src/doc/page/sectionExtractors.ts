/**
 * Per-template section extractors — the page analog of the SVG template
 * registry. Each extractor maps one typed template input onto a
 * `PageSection` draft: a section kind, a variant, and filled content slots.
 *
 * Inherently spatial templates (diagram/tree/timeline/map/drawing/layout)
 * become `canvas-embed` drafts that carry the merged template block; the
 * SVG pipeline renders those internally (including their own titles), so
 * canvas drafts deliberately leave the text slots empty.
 *
 * The registry is total over the built-in template registry — a coverage
 * test asserts every registered template id resolves to an extractor.
 */

import type { Block } from '../../schemas/Doc.js';
import type {
  AccentImage,
  ComparisonBarInput,
  ContentBlockInput,
  TranscriptBlockInput,
  DataTableInput,
  DateEventInput,
  DefinitionCardInput,
  FactCardInput,
  FullBleedQuoteInput,
  BigTextInput,
  CalloutBlockInput,
  CompareBlockInput,
  GroupsBlockInput,
  PairsBlockInput,
  ImageWithCaptionInput,
  InsightBlockInput,
  KeyPointBlockInput,
  LeftFeatureInput,
  ListBlockInput,
  CardsBlockInput,
  ProcessBlockInput,
  CycleBlockInput,
  LayersBlockInput,
  PhotoGridInput,
  PullQuoteInput,
  QuoteBlockInput,
  RightFeatureInput,
  SectionHeaderInput,
  StatHighlightInput,
  StatsBlockInput,
  TemplateBlock,
  TitleBlockInput,
  TwoColumnInput,
  VideoPullQuoteInput,
  VideoWithCaptionInput,
} from '../../schemas/BlockTemplates.js';
import {
  MARKDOWN_ALERT_LABELS,
  markdownAlertKind,
  type MarkdownAlertKind,
} from '../../markdown/alerts.js';
import type {
  MarkdownBlockNode,
  MarkdownInlineNode,
  MarkdownList,
  MarkdownParagraph,
} from '../../markdown/types.js';
import { extractPlainText } from '../../markdown/utils.js';
import { isVideoEmbedUrl } from '../../markdown/videoEmbed.js';
import { alertText, readAlertBody, readBodyGroups } from '../bodyShape.js';
import { deriveTemplateInputs, extractRichListItems } from '../templateInputs.js';
import { buildChartData } from '../templates/chart/parse.js';
import { splitConceptItem, splitStatItem } from '../templates/conceptItems.js';
import { resolveTemplateName } from '../templates/templateNames.js';
import type { PageEmphasis } from '../../schemas/PageStyle.js';
import type { PageMedia, PageRichText, PageSection, PageSpatialKind } from './PageSection.js';

/** Extraction context passed to each extractor. */
export interface PageSectionContext {
  /** The source block (for canvas embeds and ids). */
  block: Block;
  /** Aspect reference for canvas embeds. */
  viewport: { width: number; height: number };
}

/** What an extractor produces before the art-direction pass. */
export interface PageSectionDraft {
  kind: PageSection['kind'];
  variant?: string;
  slots: PageSection['slots'];
  /** Suggested emphasis (default 'standard'); art direction may override. */
  emphasis?: PageEmphasis;
  /** True when the section sits on its own full-bleed media background. */
  mediaBackground?: boolean;
  /** Block-authored color-scheme name — wins over theme accent rotation. */
  colorScheme?: string;
  hints?: Record<string, string | number | boolean>;
}

export type SectionExtractor = (input: TemplateBlock, ctx: PageSectionContext) => PageSectionDraft;

const richText = (markdown: MarkdownBlockNode[]): PageRichText => ({
  text: markdown
    .map((node) => extractPlainText(node))
    .join('\n')
    .trim(),
  markdown,
});

/** Rich text from the merged input's body contents, when it has any. A body of media has no words. */
function bodyRichText(input: TemplateBlock): PageRichText | undefined {
  const contents = (input as unknown as { contents?: MarkdownBlockNode[] }).contents;
  return contents?.length ? richText(contents) : undefined;
}

/**
 * A template that cannot draw its picture shows the block as prose instead,
 * as the slide engine shows it as `content` (`materializeBlockLayers`).
 */
function asProse(input: TemplateBlock, heading?: string): PageSectionDraft {
  const title = (input as unknown as { title?: string }).title ?? heading;
  return { kind: 'prose', slots: { title, body: bodyRichText(input) } };
}

/** `text` as a paragraph node, for slots that render Markdown. */
const paragraph = (...children: MarkdownInlineNode[]): MarkdownParagraph => ({
  type: 'paragraph',
  children,
});
const textNode = (value: string): MarkdownInlineNode => ({ type: 'text', value });

const bulletList = (
  points: readonly (string | readonly MarkdownBlockNode[])[],
  ordered = false,
): MarkdownList => ({
  type: 'list',
  ordered,
  children: points.map((point) => ({
    type: 'listItem',
    children: typeof point === 'string' ? [paragraph(textNode(point))] : [...point],
  })),
});

/** A line under the heading, as the slide draws it under the headline. */
const leadSlot = (lead: string | undefined): { subtitle?: string } =>
  lead?.trim() ? { subtitle: lead.trim() } : {};

function accentImageMedia(accent?: AccentImage): PageMedia | undefined {
  if (!accent?.src) return undefined;
  return {
    type: 'image',
    src: accent.src,
    alt: accent.alt ?? '',
    credit: accent.credit,
    license: accent.license,
  };
}

/** Build a canvas-embed draft around the merged template block. */
function canvasDraft(
  spatial: PageSpatialKind,
  ctx: PageSectionContext,
  block?: Block,
): PageSectionDraft {
  return {
    kind: 'canvas-embed',
    variant: spatial,
    slots: {
      media: {
        type: 'canvas',
        spatial,
        block: block ?? ctx.block,
        aspect: { width: ctx.viewport.width, height: ctx.viewport.height },
      },
    },
  };
}

const title: SectionExtractor = (input) => {
  const t = input as TitleBlockInput;
  // The slide template ignores body content (a title card's body only feeds
  // narration), but on a page that text would be silently lost — fall back
  // to the block's first paragraph as the hero subtitle.
  const contents = (input as unknown as { contents?: MarkdownBlockNode[] }).contents;
  const firstParagraph = contents?.find((node) => node.type === 'paragraph');
  const subtitle = t.subtitle ?? (firstParagraph ? extractPlainText(firstParagraph) : undefined);
  return {
    kind: 'hero',
    variant: 'title',
    slots: { title: t.title, subtitle },
    emphasis: 'lead',
    hints: t.backgroundColor ? { backgroundColor: t.backgroundColor } : undefined,
  };
};

const sectionHeader: SectionExtractor = (input) => {
  const s = input as SectionHeaderInput;
  const media: PageMedia | undefined = s.imageSrc
    ? { type: 'image', src: s.imageSrc, alt: s.imageAlt ?? '' }
    : undefined;
  return {
    kind: 'banner',
    slots: { title: s.title, media },
    colorScheme: s.colorScheme,
    mediaBackground: !!s.imageSrc,
  };
};

const bigText: SectionExtractor = (input) => {
  const b = input as BigTextInput;
  const media: PageMedia | undefined = b.imageSrc
    ? { type: 'image', src: b.imageSrc, alt: b.imageAlt ?? '' }
    : undefined;
  // On a page the gigantic slide type reads as a lead hero band; the image
  // variant keeps its full-bleed background. Like the slide, it carries the
  // title alone — body content is narration, not page copy.
  return {
    kind: 'hero',
    variant: media ? 'media' : 'title',
    slots: { title: b.title, media },
    emphasis: 'lead',
    mediaBackground: !!media,
  };
};

const content: SectionExtractor = (input) => {
  const c = input as ContentBlockInput;
  return {
    kind: 'prose',
    slots: { title: c.title, body: bodyRichText(input) },
  };
};

const transcript: SectionExtractor = (input) => {
  const t = input as TranscriptBlockInput;
  // On a page a conversational beat reads as an attributed quote band; a
  // handoff attributes both speakers. Tool beats keep the tool name as
  // the title so the invocation stays legible in prose form.
  const attribution = t.counterpartName ? `${t.speaker} → ${t.counterpartName}` : t.speaker;
  return {
    kind: 'quote-band',
    variant: 'plain',
    slots: {
      title: t.variant === 'tool' ? t.toolName : undefined,
      body: { text: t.text ?? '' },
      attribution,
    },
  };
};

const statHighlight: SectionExtractor = (input) => {
  const s = input as StatHighlightInput;
  return {
    kind: 'stat-band',
    variant: 'single',
    slots: {
      title: s.headline,
      items: [{ value: s.stat, title: s.description, body: s.detail }],
      media: accentImageMedia(s.accentImage),
    },
    emphasis: 'strong',
    colorScheme: s.colorScheme,
  };
};

const quote: SectionExtractor = (input) => {
  const q = input as QuoteBlockInput;
  return {
    kind: 'quote-band',
    variant: 'plain',
    slots: {
      title: q.title,
      body: { text: q.quote ?? '' },
      attribution: q.attribution,
      media: accentImageMedia(q.accentImage),
    },
  };
};

const factCard: SectionExtractor = (input) => {
  const f = input as FactCardInput;
  return {
    kind: 'callout',
    variant: 'fact',
    slots: {
      title: f.fact,
      body: { text: f.explanation ?? '' },
      meta: f.source,
      media: accentImageMedia(f.accentImage),
    },
  };
};

const twoColumn: SectionExtractor = (input) => {
  const t = input as TwoColumnInput;
  // Two columns with no columns would be two empty cards over a dropped body.
  if (!t.left?.label || !t.right?.label) return asProse(input, t.header);
  return {
    kind: 'card-grid',
    variant: 'two-column',
    slots: {
      title: t.header,
      items: [
        { title: t.left.label, body: t.left.sublabel, accentScheme: t.leftColor },
        { title: t.right.label, body: t.right.sublabel, accentScheme: t.rightColor },
      ],
    },
  };
};

const dateEvent: SectionExtractor = (input) => {
  const d = input as DateEventInput;
  return {
    kind: 'timeline-rail',
    slots: {
      milestone: {
        date: d.date ?? '',
        description: d.description ?? '',
        footer: d.footer,
        mood: d.mood,
      },
      media: accentImageMedia(d.accentImage),
    },
  };
};

const imageWithCaption: SectionExtractor = (input) => {
  const i = input as ImageWithCaptionInput;
  // A captioned image with no image is an empty frame: show what was written.
  if (!i.imageSrc) return asProse(input, i.caption);
  const media: PageMedia = {
    type: 'image',
    src: i.imageSrc,
    alt: i.imageAlt ?? '',
    credit: i.imageCredit,
    license: i.imageLicense,
  };
  if (i.isTitle) {
    return {
      kind: 'hero',
      variant: 'media',
      slots: { title: i.caption, subtitle: i.subtitle, media },
      emphasis: 'lead',
      mediaBackground: true,
    };
  }
  return {
    kind: 'media-figure',
    variant: 'image',
    slots: { media, caption: i.caption },
  };
};

function featureDraft(
  input: LeftFeatureInput | RightFeatureInput,
  side: 'left' | 'right',
): PageSectionDraft {
  return {
    kind: 'feature-split',
    variant: side === 'left' ? 'media-left' : 'media-right',
    slots: {
      title: input.title,
      body: input.body ? { text: input.body } : undefined,
      media: {
        type: 'image',
        src: input.imageSrc,
        alt: input.imageAlt ?? '',
        width: input.imageWidth,
        height: input.imageHeight,
      },
    },
  };
}

const leftFeature: SectionExtractor = (input) => featureDraft(input as LeftFeatureInput, 'left');
const rightFeature: SectionExtractor = (input) => featureDraft(input as RightFeatureInput, 'right');

const fullBleedQuote: SectionExtractor = (input) => {
  const f = input as FullBleedQuoteInput;
  return {
    kind: 'quote-band',
    variant: 'display',
    slots: { body: { text: f.text ?? '' } },
    emphasis: 'strong',
    colorScheme: f.colorScheme,
  };
};

const list: SectionExtractor = (input) => {
  const l = input as ListBlockInput;
  const contents = (input as unknown as { contents?: MarkdownBlockNode[] }).contents;
  // A list template over a body with no list shows the body.
  if (!l.items?.length) return asProse(input, l.title);
  const richItems = extractRichListItems(contents);
  return {
    kind: 'item-list',
    slots: {
      title: l.title,
      ...leadSlot(l.lead),
      items: l.items.map((item, index) => {
        const rich = richItems[index];
        if (rich?.text !== item) return { body: item };
        return {
          body: item,
          markdown: rich.markdown,
          ...(rich.checked !== undefined ? { checked: rich.checked } : {}),
        };
      }),
      media: accentImageMedia(l.accentImage),
    },
    colorScheme: l.colorScheme,
  };
};

/**
 * Cards, a process, a cycle, layers, a pyramid, a funnel, a hub, a Venn
 * diagram or a matrix read on a page as a list of titled items.
 */
const concept: SectionExtractor = (input) => {
  const c = input as CardsBlockInput | ProcessBlockInput | CycleBlockInput | LayersBlockInput;
  // A body that holds no ideas (a table, a quotation) reads as it was written.
  if (!c.items?.length) return asProse(input, c.title);
  return {
    kind: 'item-list',
    slots: {
      title: c.title,
      ...leadSlot(c.lead),
      items: c.items.map((item) => {
        const { label, detail, points } = splitConceptItem(item);
        // An item's own bullets stay bullets beneath it.
        if (points?.length)
          return {
            title: label,
            body: detail,
            markdown: [bulletList(points)],
          };
        return label ? { title: label, body: detail } : { body: detail };
      }),
    },
    colorScheme: c.colorScheme,
  };
};

/** Key numbers read on a page as a band of figures, each over what it measures. */
const stats: SectionExtractor = (input, ctx) => {
  const s = input as StatsBlockInput;
  const items = (s.items ?? []).map((item) => splitStatItem(String(item ?? '')));
  // Without a figure among them the ideas read as the list they are.
  if (!items.some((item) => item.figure)) return concept(input, ctx);
  return {
    kind: 'stat-band',
    variant: 'row',
    slots: {
      title: s.title,
      ...leadSlot(s.lead),
      items: items.map((item) =>
        item.figure ? { value: item.figure, title: item.caption } : { title: item.caption },
      ),
    },
    colorScheme: s.colorScheme,
  };
};

/** Titled lists read on a page as cards, each with its own bullets. */
const groups: SectionExtractor = (input, ctx) => {
  const g = input as CompareBlockInput | GroupsBlockInput;
  const given = Array.isArray(g.groups) ? g.groups : [];
  if (!given.length) return asProse(input, g.title);
  const body = readBodyGroups(ctx.block.contents)?.groups;
  return {
    kind: 'card-grid',
    variant: given.length === 2 ? 'two-column' : undefined,
    slots: {
      title: g.title,
      ...leadSlot(g.lead),
      items: given.map((group, at) => {
        const points = (group.items ?? []).map((item, index) => {
          // The body's own markup where the input still says the same.
          const source = body?.[at]?.points[index];
          return source?.text === item ? source.markdown : item;
        });
        return {
          ...(group.title ? { title: group.title } : {}),
          markdown: [bulletList(points, group.ordered)],
        };
      }),
      ...(g.note ? { caption: g.note } : {}),
    },
    colorScheme: g.colorScheme,
  };
};

/** Labelled pairs read as a two-column table; questions as a list with their answers. */
const pairs: SectionExtractor = (input) => {
  const p = input as PairsBlockInput;
  const rows = Array.isArray(p.pairs) ? p.pairs : [];
  if (!rows.length) return asProse(input, p.title);
  const shared = { title: p.title, ...leadSlot(p.lead) };
  if (p.leftLabel || p.rightLabel)
    return {
      kind: 'table-section',
      slots: {
        ...shared,
        table: {
          headers: [p.leftLabel ?? '', p.rightLabel ?? ''],
          rows: rows.map(({ left, right }) => [left, right]),
        },
      },
      colorScheme: p.colorScheme,
    };
  return {
    kind: 'item-list',
    slots: { ...shared, items: rows.map(({ left, right }) => ({ title: left, body: right })) },
    colorScheme: p.colorScheme,
  };
};

/** Each line of an input as a paragraph. */
const inputParagraphs = (text: unknown): MarkdownParagraph[] =>
  String(text ?? '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => paragraph(textNode(line)));

/** What an insight that is all inputs, with no body, shows beside its takeaway. */
function insightEvidence(
  insight: Partial<Omit<InsightBlockInput, 'template'>>,
): MarkdownBlockNode[] {
  const { headers, rows, items, code, quote, attribution } = insight;
  if (insight.evidence === 'table' && headers?.length)
    return [
      {
        type: 'table',
        align: insight.align,
        children: [headers, ...(rows ?? [])].map((cells) => ({
          type: 'tableRow',
          children: cells.map((cell) => ({ type: 'tableCell', children: [textNode(cell)] })),
        })),
      },
    ];
  if (insight.evidence === 'list' && items?.length) return [bulletList(items, insight.ordered)];
  if (insight.evidence === 'code' && code)
    return [{ type: 'code', value: code, lang: insight.language }];
  if (insight.evidence === 'quote' && quote) {
    const said = attribution ? `${quote}\n— ${attribution}` : quote;
    return [{ type: 'blockquote', children: inputParagraphs(said) }];
  }
  return [];
}

/**
 * A page shows a takeaway and its evidence, or a point and its support, as
 * written, below any of them the author gave as an input instead.
 */
const wholeBody: SectionExtractor = (input, ctx) => {
  const { contents, sourceHeading } = ctx.block;
  const heading = sourceHeading ? extractPlainText(sourceHeading) : '';
  const headingLevel = sourceHeading?.depth;
  const given = input as Partial<Omit<InsightBlockInput, 'template'>> &
    Pick<Partial<KeyPointBlockInput>, 'point' | 'support'>;
  const read = deriveTemplateInputs(resolveTemplateName(input.template), heading, contents, {
    placeholders: true,
  });
  const said = (key: 'point' | 'support' | 'takeaway' | 'after') =>
    given[key] === read?.[key] ? [] : inputParagraphs(given[key]);
  const words = [...said('point'), ...said('support'), ...said('takeaway')];
  // Sample rows show an author what to fill in; a page never prints them.
  const isSample = JSON.stringify(given.rows) === JSON.stringify(read?.rows);
  const evidence = contents?.length || isSample ? (contents ?? []) : insightEvidence(given);
  const draft = asProse(input);
  const slots = { ...draft.slots, ...(headingLevel ? { headingLevel } : {}) };
  const markdown = [...words, ...evidence, ...said('after')];
  if (markdown.length) slots.body = richText(markdown);
  return { ...draft, slots };
};

/** An alert keeps its own look on a page, under the section's heading. */
const callout: SectionExtractor = (input, ctx) => {
  const c = input as CalloutBlockInput;
  const alert = readAlertBody(ctx.block.contents);
  if (alert && alertText(alert) === c.text && alert.kind === (c.kind ?? 'note'))
    return wholeBody(input, ctx);
  const kind: MarkdownAlertKind = markdownAlertKind(c.kind) ?? 'note';
  const label = c.label?.trim();
  const markdown: MarkdownBlockNode[] = [
    {
      type: 'blockquote',
      alert: kind,
      ...(label && label !== MARKDOWN_ALERT_LABELS[kind] ? { alertTitle: label } : {}),
      children: inputParagraphs(c.text),
    },
  ];
  return { kind: 'prose', slots: { title: c.title, body: { text: c.text ?? '', markdown } } };
};

const photoGrid: SectionExtractor = (input) => {
  const p = input as PhotoGridInput;
  const images = p.images ?? [];
  // Fewer than two pictures are no grid: show the body, above its caption.
  if (!images.length) {
    const draft = asProse(input, p.caption);
    const { title, body } = draft.slots;
    const caption = p.caption === title ? [] : inputParagraphs(p.caption);
    const markdown = [...(body?.markdown ?? []), ...caption];
    return markdown.length
      ? { ...draft, slots: { ...draft.slots, body: richText(markdown) } }
      : draft;
  }
  return {
    kind: 'gallery',
    slots: {
      caption: p.caption,
      items: images.map((img) => ({
        media: {
          type: 'image',
          src: img.src,
          alt: img.alt ?? '',
          credit: img.credit,
          license: img.license,
        } as PageMedia,
      })),
    },
  };
};

const definitionCard: SectionExtractor = (input) => {
  const d = input as DefinitionCardInput;
  return {
    kind: 'callout',
    variant: 'definition',
    slots: {
      title: d.term,
      body: { text: d.definition ?? '' },
      meta: d.origin,
      media: accentImageMedia(d.accentImage),
    },
    colorScheme: d.colorScheme,
  };
};

const comparisonBar: SectionExtractor = (input) => {
  const c = input as ComparisonBarInput;
  // Neither side named or measured: there is nothing to compare.
  if (
    !c.leftLabel &&
    !c.rightLabel &&
    !Number.isFinite(c.leftValue) &&
    !Number.isFinite(c.rightValue)
  )
    return asProse(input);
  return {
    kind: 'stat-band',
    variant: 'comparison',
    slots: {
      items: [
        { title: c.leftLabel, value: c.leftValue },
        { title: c.rightLabel, value: c.rightValue },
      ],
      meta: c.unit,
    },
    emphasis: 'strong',
    colorScheme: c.colorScheme,
  };
};

const pullQuote: SectionExtractor = (input) => {
  const p = input as PullQuoteInput;
  const bg = p.backgroundImage;
  return {
    kind: 'quote-band',
    variant: 'full-bleed',
    slots: {
      body: { text: p.text ?? '' },
      attribution: p.attribution,
      media: bg?.src
        ? { type: 'image', src: bg.src, alt: bg.alt ?? '', credit: bg.credit, license: bg.license }
        : undefined,
    },
    emphasis: 'strong',
    mediaBackground: !!bg?.src,
  };
};

const videoWithCaption: SectionExtractor = (input) => {
  const v = input as VideoWithCaptionInput;
  if (!v.videoSrc) return asProse(input, v.caption);
  if (isVideoEmbedUrl(v.videoSrc)) {
    return {
      kind: 'media-figure',
      variant: 'video',
      slots: {
        media: {
          type: 'videoEmbed',
          url: v.videoSrc,
          ...(v.videoAlt ? { title: v.videoAlt } : {}),
        },
        caption: v.caption,
      },
    };
  }
  return {
    kind: 'media-figure',
    variant: 'video',
    slots: {
      media: {
        type: 'video',
        src: v.videoSrc,
        posterSrc: v.posterSrc,
        alt: v.videoAlt ?? '',
        clipStart: v.clipStart,
        clipEnd: v.clipEnd,
        credit: v.videoCredit,
        license: v.videoLicense,
      },
      caption: v.caption,
    },
  };
};

const videoPullQuote: SectionExtractor = (input) => {
  const v = input as VideoPullQuoteInput;
  const bg = v.backgroundVideo;
  return {
    kind: 'quote-band',
    variant: 'full-bleed',
    slots: {
      body: { text: v.text ?? '' },
      attribution: v.attribution,
      media: bg?.src
        ? {
            type: 'video',
            src: bg.src,
            posterSrc: bg.posterSrc,
            alt: bg.alt ?? '',
            clipStart: bg.clipStart,
            clipEnd: bg.clipEnd,
            credit: bg.credit,
            license: bg.license,
          }
        : undefined,
    },
    emphasis: 'strong',
    mediaBackground: !!bg?.src,
  };
};

const dataTable: SectionExtractor = (input) => {
  const d = input as DataTableInput;
  return {
    kind: 'table-section',
    slots: {
      title: d.title,
      table: { headers: d.headers ?? [], rows: d.rows ?? [], align: d.align },
    },
    colorScheme: d.colorScheme,
  };
};

// Charts embed their SVG rendition (same layers as the slide pipeline), so
// page mode and every HTML export show the identical themed chart.
const chartExtractor: SectionExtractor = (input, ctx) => {
  // A chart with no chartable table falls back to a native prose section
  // (mirroring the slide engine's content fallback) instead of embedding a
  // fixed-aspect canvas of prose.
  const chart = input as unknown as {
    headers?: string[];
    rows?: string[][];
    labelColumn?: string;
    valueColumns?: string[];
  };
  const chartable =
    Array.isArray(chart.headers) &&
    Array.isArray(chart.rows) &&
    buildChartData({ headers: chart.headers, rows: chart.rows }, chart) !== null;
  if (chartable) return canvasDraft('chart', ctx, input as unknown as Block);
  return content(input, ctx);
};

const diagram: SectionExtractor = (input, ctx) =>
  canvasDraft('diagram', ctx, input as unknown as Block);
const tree: SectionExtractor = (input, ctx) => canvasDraft('tree', ctx, input as unknown as Block);
const timeline: SectionExtractor = (input, ctx) =>
  canvasDraft('timeline', ctx, input as unknown as Block);
const map: SectionExtractor = (input, ctx) => canvasDraft('map', ctx, input as unknown as Block);
const drawing: SectionExtractor = (input, ctx) =>
  canvasDraft('drawing', ctx, input as unknown as Block);
const layout: SectionExtractor = (input, ctx) =>
  canvasDraft('layout', ctx, input as unknown as Block);

/**
 * Extractors keyed by canonical template id — 1:1 with the SVG template
 * registry (`templates/registry.ts`).
 */
export const sectionExtractors: Record<string, SectionExtractor> = {
  title,
  sectionHeader,
  bigText,
  transcript,
  content,
  statHighlight,
  quote,
  factCard,
  twoColumn,
  dateEvent,
  imageWithCaption,
  leftFeature,
  rightFeature,
  // A page reads top to bottom, so a media-led slide is its prose section:
  // the heading and body, with the body's media inline where it was written.
  topFeature: content,
  bottomFeature: content,
  mediaOnly: content,
  map,
  fullBleedQuote,
  list,
  cards: concept,
  process: concept,
  cycle: concept,
  layers: concept,
  stats,
  pyramid: concept,
  funnel: concept,
  hub: concept,
  venn: concept,
  matrix: concept,
  insight: wholeBody,
  keyPoint: wholeBody,
  callout,
  compare: groups,
  groups,
  pairs,
  photoGrid,
  definitionCard,
  comparisonBar,
  pullQuote,
  videoWithCaption,
  videoPullQuote,
  dataTable,
  barChart: chartExtractor,
  columnChart: chartExtractor,
  pieChart: chartExtractor,
  donutChart: chartExtractor,
  lineChart: chartExtractor,
  areaChart: chartExtractor,
  scatterChart: chartExtractor,
  diagram,
  tree,
  timeline,
  layout,
  drawing,
};
