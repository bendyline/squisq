/**
 * A document's header and footer drawn on a slide: a thin band of text at
 * the top and bottom edge, one text layer per zone.
 *
 * The band sits in the margin templates leave: a content slide's headline
 * rule starts near 6% of the height and its body ends at 92%, so the header
 * occupies roughly 2–6% and the footer 94–98% (sizes follow the viewport's
 * shorter axis, so portrait and square slides keep the same physical type).
 * Layers are `keepSize` — the slideshow's grow-to-fit pass neither scales
 * them nor lets them block the body's growth — and every text layer carries
 * `html`, so zones drawn side by side share one baseline.
 */

import type { Layer, TextLayer, TextParagraphField } from '../../schemas/Doc.js';
import type { Theme } from '../../schemas/Theme.js';
import type { ViewportConfig } from '../../schemas/Viewport.js';
import type { MarkdownInlineNode } from '../../markdown/types.js';
import { createTemplateContext } from '../../schemas/BlockTemplates.js';
import { iconMarker } from '../../icons/inlineIconMarker.js';
import type { IconFamily } from '../../icons/iconData.js';
import { isHtmlLineBreak } from '../../markdown/utils.js';
import { getThemeFont } from '../utils/themeUtils.js';
import { renderInlineHtml } from '../templateInputs.js';
import { resolvePositionValue } from '../richMediaLayout.js';
import {
  HEADER_FOOTER_ALIGNS,
  fillHeaderFooterPlaceholders,
  headerFooterPlaceholderText,
  splitHeaderFooterPlaceholders,
  type HeaderFooterAlign,
  type HeaderFooterContent,
  type HeaderFooterKind,
  type HeaderFooterRow,
  type HeaderFooterValues,
} from './headerFooter.js';

/** What a slide needs to draw a document's header and footer. */
export interface SlideHeaderFooter {
  header?: HeaderFooterContent;
  footer?: HeaderFooterContent;
  /** "Today", for `{[date]}`. Injected once per render so every slide agrees. */
  now: Date;
  /** BCP 47 locale for the date; `en-US` when omitted. */
  locale?: string;
  /**
   * Slides at the start of the deck that are not counted and carry no band:
   * `1` when the cover is drawn as the first block's slide, so the slide
   * after it is slide 1 just as it is after a cover of its own, and
   * `{[pages]}` counts the slides after it.
   */
  uncountedSlides?: number;
}

/**
 * A slide's `{[page]}` and the deck's `{[pages]}`, from its zero-based index
 * in the deck and the deck's length; null for a slide that is not counted.
 */
export function slideChromeNumbering(
  headerFooter: Pick<SlideHeaderFooter, 'uncountedSlides'>,
  index: number,
  total: number,
): { page: number; pages: number } | null {
  const uncounted = Math.max(0, Math.floor(headerFooter.uncountedSlides ?? 0));
  const page = index + 1 - uncounted;
  if (page < 1) return null;
  return { page, pages: Math.max(total - uncounted, page) };
}

export interface SlideChromeOptions {
  theme: Theme;
  viewport: ViewportConfig;
  /** The slide's number, 1-based. */
  page: number;
  /** The number of slides. */
  pages: number;
  /**
   * The slide's own layers, so a band over a full-bleed picture switches to
   * light text with a shadow instead of muted theme text it would bury.
   */
  content?: readonly Layer[];
}

/** Id prefix of every header/footer layer, for consumers that look for them. */
export const SLIDE_CHROME_LAYER_PREFIX = 'header-footer-';

/** Type size as a fraction of the viewport's shorter axis (24px at 1080). */
const FONT_FRACTION = 0.022;
/** Distance from the slide's edge to the band, same axis. */
const EDGE_FRACTION = 0.022;
const ROW_LINE_HEIGHT = 1.35;
/** The band spans the content columns templates use (8%–92%). */
const BAND_LEFT = 0.08;
const BAND_RIGHT = 0.92;
/** A picture at least this share of the slide's width, spanning the band, sits under it. */
const MEDIA_SPAN_FRACTION = 0.6;

/** Geometry shared by the slide band and the overlays that must clear it (captions, controls). */
export function slideChromeMetrics(viewport: ViewportConfig): {
  fontSize: number;
  rowHeight: number;
  edge: number;
} {
  const shorter = Math.min(viewport.width, viewport.height);
  const fontSize = Math.max(10, Math.round(shorter * FONT_FRACTION));
  return {
    fontSize,
    rowHeight: Math.round(fontSize * ROW_LINE_HEIGHT),
    edge: Math.round(shorter * EDGE_FRACTION),
  };
}

/** The height a header or footer band occupies from its edge, in canvas px (0 when empty). */
export function slideChromeBandExtent(
  content: HeaderFooterContent | undefined,
  viewport: ViewportConfig,
): number {
  if (!content || content.rows.length === 0) return 0;
  const { rowHeight, edge } = slideChromeMetrics(viewport);
  return edge + rowHeight * content.rows.length;
}

interface RichZoneText {
  text: string;
  fields: TextParagraphField[];
}

/**
 * Inline nodes → the layer's plain text (icons as markers, placeholders
 * filled) plus where each placeholder's value sits in it.
 */
function zoneText(nodes: MarkdownInlineNode[], values: HeaderFooterValues): RichZoneText {
  let text = '';
  const fields: TextParagraphField[] = [];
  const visit = (list: MarkdownInlineNode[]): void => {
    for (const node of list) {
      switch (node.type) {
        case 'text':
          for (const part of splitHeaderFooterPlaceholders(node.value)) {
            if (typeof part === 'string') {
              text += part;
              continue;
            }
            const value = headerFooterPlaceholderText(part, values);
            fields.push({
              start: text.length,
              end: text.length + value.length,
              kind: part.kind,
              ...(part.format ? { format: part.format } : {}),
            });
            text += value;
          }
          break;
        case 'inlineIcon':
          text += iconMarker(node.family as IconFamily, node.name);
          break;
        case 'inlineCode':
        case 'inlineMath':
          text += node.value;
          break;
        case 'image':
        case 'imageReference':
          text += node.alt ?? '';
          break;
        case 'mention':
          text += `@${node.displayName}`;
          break;
        case 'break':
          text += ' ';
          break;
        case 'htmlInline':
          if (isHtmlLineBreak(node.rawHtml)) text += ' ';
          break;
        case 'footnoteReference':
          break;
        default:
          if ('children' in node && Array.isArray(node.children)) {
            visit(node.children as MarkdownInlineNode[]);
          }
      }
    }
  };
  visit(nodes);
  return { text, fields };
}

/** Horizontal slot of each zone: thirds when a row has a center, halves otherwise. */
function zoneSlot(
  row: HeaderFooterRow,
  align: HeaderFooterAlign,
  left: number,
  width: number,
): { x: number; width: number } {
  const zones = HEADER_FOOTER_ALIGNS.filter((a) => row[a]);
  if (zones.length === 1) return { x: left, width };
  if (!row.center) {
    const half = width / 2;
    return { x: align === 'left' ? left : left + half, width: half };
  }
  const third = width / 3;
  const index = align === 'left' ? 0 : align === 'center' ? 1 : 2;
  return { x: left + third * index, width: third };
}

function mediaRect(layer: Layer, viewport: ViewportConfig) {
  const { position } = layer;
  const width = resolvePositionValue(position.width, viewport.width);
  const height = resolvePositionValue(position.height, viewport.height);
  let x = resolvePositionValue(position.x, viewport.width);
  let y = resolvePositionValue(position.y, viewport.height);
  const anchor = position.anchor ?? 'top-left';
  if (anchor === 'center') {
    x -= width / 2;
    y -= height / 2;
  } else if (anchor === 'top-right' || anchor === 'bottom-right') {
    x -= width;
  }
  if (anchor === 'bottom-left' || anchor === 'bottom-right') y -= height;
  return { x, y, width, height };
}

/** Whether a picture or video spans the band's region of the slide. */
function mediaUnderBand(
  layers: readonly Layer[] | undefined,
  viewport: ViewportConfig,
  bandTop: number,
  bandBottom: number,
): boolean {
  if (!layers) return false;
  return layers.some((layer) => {
    if (layer.type !== 'image' && layer.type !== 'video') return false;
    const rect = mediaRect(layer, viewport);
    return (
      rect.width >= viewport.width * MEDIA_SPAN_FRACTION &&
      rect.y <= bandTop &&
      rect.y + rect.height >= bandBottom
    );
  });
}

function bandLayers(
  kind: HeaderFooterKind,
  content: HeaderFooterContent,
  options: SlideChromeOptions,
  values: HeaderFooterValues,
): TextLayer[] {
  const { theme, viewport } = options;
  const { fontSize, rowHeight, edge } = slideChromeMetrics(viewport);
  const bandHeight = rowHeight * content.rows.length;
  const top = kind === 'header' ? edge : viewport.height - edge - bandHeight;
  const overPicture = mediaUnderBand(options.content, viewport, top, top + bandHeight);
  const context = createTemplateContext(theme, values.page - 1, values.pages, viewport);
  const fontFamily = getThemeFont(context, 'body');
  const left = Math.round(viewport.width * BAND_LEFT);
  const width = Math.round(viewport.width * (BAND_RIGHT - BAND_LEFT));

  const layers: TextLayer[] = [];
  content.rows.forEach((row, rowIndex) => {
    for (const align of HEADER_FOOTER_ALIGNS) {
      const nodes = row[align];
      if (!nodes) continue;
      const { text, fields } = zoneText(nodes, values);
      if (!text.trim()) continue;
      const slot = zoneSlot(row, align, left, width);
      layers.push({
        type: 'text',
        id: `${SLIDE_CHROME_LAYER_PREFIX}${kind}-${rowIndex}-${align}`,
        content: {
          text,
          html: renderInlineHtml(fillHeaderFooterPlaceholders(nodes, values)),
          ...(fields.length > 0 ? { paragraphs: [{ text, fields }] } : {}),
          style: {
            fontSize,
            fontFamily,
            color: overPicture ? '#ffffff' : theme.colors.textMuted,
            textAlign: align,
            verticalAlign: 'middle',
            lineHeight: 1.2,
            maxLines: 1,
            keepSize: true,
            ...(overPicture ? { shadow: true } : {}),
          },
        },
        position: {
          x: Math.round(slot.x),
          y: Math.round(top + rowHeight * rowIndex),
          width: Math.round(slot.width),
          height: rowHeight,
        },
      });
    }
  });
  return layers;
}

/**
 * How far an accent rule sits above its headline under a header, in the
 * headline's em, measured to the headline's box.
 */
const RULE_TO_HEADLINE_EM = 0.1;

/** A position moved down by `delta` canvas px, in the units it was written in. */
function movedDown(position: Layer['position'], delta: number, viewport: ViewportConfig) {
  const { y } = position;
  const percent = typeof y === 'string' ? y.match(/^\s*(-?\d+(?:\.\d+)?)%\s*$/) : null;
  const next = percent
    ? `${Number((Number(percent[1]) + (delta / viewport.height) * 100).toFixed(4))}%`
    : resolvePositionValue(y, viewport.height) + delta;
  return { ...position, y: next };
}

/**
 * Under a header, each accent rule (`accent-rule`: the short bar a template
 * draws above its headline) sits just above that headline. Where templates
 * put it, nearer the band than the headline, it read as an underline of the
 * header's left words. It only ever moves down, toward its own headline.
 */
function keepAccentRulesWithHeadlines(layers: Layer[], viewport: ViewportConfig): Layer[] {
  if (!layers.some((layer) => layer.type === 'shape' && layer.id === 'accent-rule')) {
    return layers;
  }
  return layers.map((layer) => {
    if (layer.type !== 'shape' || layer.id !== 'accent-rule') return layer;
    const rule = mediaRect(layer, viewport);
    let headline: { y: number; fontSize: number } | undefined;
    for (const other of layers) {
      if (other.type !== 'text') continue;
      const box = mediaRect(other, viewport);
      const below = box.y >= rule.y + rule.height - 1;
      const overlaps = box.x < rule.x + rule.width && box.x + box.width > rule.x;
      if (below && overlaps && (!headline || box.y < headline.y)) {
        headline = { y: box.y, fontSize: other.content.style.fontSize };
      }
    }
    if (!headline) return layer;
    const top = headline.y - headline.fontSize * RULE_TO_HEADLINE_EM - rule.height;
    if (top <= rule.y + 0.5) return layer;
    return { ...layer, position: movedDown(layer.position, top - rule.y, viewport) };
  });
}

/** Where a slide sits in its deck, for {@link withSlideChrome}. */
export interface SlideChromePlacement {
  theme: Theme;
  viewport: ViewportConfig;
  /** The slide's zero-based index in the deck. */
  index: number;
  /** The number of slides in the deck. */
  total: number;
}

/**
 * A slide's layers with the document's header and footer drawn on them: its
 * accent rules kept with their headlines under a header, then the band
 * layers above everything else. A slide that is not counted gets none.
 */
export function withSlideChrome(
  layers: Layer[],
  headerFooter: SlideHeaderFooter,
  placement: SlideChromePlacement,
): Layer[] {
  if (!headerFooter.header && !headerFooter.footer) return layers;
  const numbering = slideChromeNumbering(headerFooter, placement.index, placement.total);
  if (!numbering) return layers;
  const { theme, viewport } = placement;
  const content = headerFooter.header ? keepAccentRulesWithHeadlines(layers, viewport) : layers;
  const chrome = buildSlideChromeLayers(headerFooter, { theme, viewport, ...numbering, content });
  return chrome.length > 0 ? [...content, ...chrome] : content;
}

/** The header and footer layers for one slide (empty when neither is set). */
export function buildSlideChromeLayers(
  headerFooter: SlideHeaderFooter,
  options: SlideChromeOptions,
): TextLayer[] {
  const values: HeaderFooterValues = {
    page: options.page,
    pages: options.pages,
    now: headerFooter.now,
    ...(headerFooter.locale ? { locale: headerFooter.locale } : {}),
  };
  return [
    ...(headerFooter.header ? bandLayers('header', headerFooter.header, options, values) : []),
    ...(headerFooter.footer ? bandLayers('footer', headerFooter.footer, options, values) : []),
  ];
}
