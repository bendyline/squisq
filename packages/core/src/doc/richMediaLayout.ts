/**
 * Supplemental rich-media layout for slideshow blocks.
 *
 * Templates still own their no-media composition. When an explicitly
 * selected text-first template also contains media that it did not consume,
 * this module selects a second composition with a reserved media rectangle
 * and maps the template's foreground into the companion content rectangle.
 * The exhaustive per-template policy selects by viewport orientation, media
 * aspect, and item count so placement does not depend on a template's name or
 * incidental overlap between its layers.
 */

import type { Layer, Position, TextLayer } from '../schemas/Doc.js';
import type { ViewportConfig, ViewportOrientation } from '../schemas/Viewport.js';
import { getViewportOrientation } from '../schemas/Viewport.js';
import { estimateProseLineCount, estimateTextHeight, fitProse } from './templates/captionUtils.js';
import { fitWrapWidth } from './templates/featureBlock.js';
import { featureMediaSlot } from './templates/featureMediaSlot.js';
import {
  getBlockMediaLayoutPolicy,
  type NativeMediaLayout,
  type SupplementalMediaLayoutVariant,
  type SupplementalMediaShape,
} from './templates/mediaLayoutPolicy.js';

export interface LayerRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SupplementalMediaLayout {
  layers: Layer[];
  mediaRect: LayerRect;
  /** Designed slots receive a visible frame; heuristic fallbacks do not. */
  framed: boolean;
}

/** Visible, contained feature area in the same grid used by materialization. */
function containedFeatureArea(region: LayerRect, aspects: readonly (number | undefined)[]): number {
  const count = aspects.length;
  const columns = Math.min(
    count,
    Math.max(1, Math.ceil(Math.sqrt((count * region.width) / region.height))),
  );
  const rows = Math.ceil(count / columns);
  const width = region.width / columns;
  const height = region.height / rows;
  return aspects.reduce<number>((area, aspect) => {
    const ratio = aspect && Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
    const containedWidth = Math.min(width, height * ratio);
    return area + containedWidth * (containedWidth / ratio);
  }, 0);
}

/**
 * Visual-first summary composition. Compare a compact title band with a
 * title-only side column by actual contained media area, without cropping.
 * Authored templates never call this path.
 */
export function resolveFeatureSummaryLayout(
  layers: Layer[],
  viewport: ViewportConfig,
  aspectRatios: readonly (number | undefined)[],
): SupplementalMediaLayout {
  const title = layers.find((layer) => layer.type === 'text' && layer.id === 'title');
  if (!title || title.type !== 'text') {
    return { layers, mediaRect: rect(viewport, 0.045, 0.045, 0.91, 0.91), framed: false };
  }
  const unit = Math.min(viewport.width, viewport.height);
  const margin = unit * 0.045;
  const gap = unit * 0.035;
  const baseFontSize = Math.min(title.content.style.fontSize, unit * 0.056);
  const minFontSize = Math.min(baseFontSize, unit * 0.026);
  const lineHeight = 1.2;
  const topWidth = viewport.width - margin * 2;
  const topFit = fitProse({
    text: title.content.text,
    baseFontSize,
    minFontSize,
    maxWidthPx: topWidth,
    maxHeightPx: viewport.height * 0.26,
    lineHeight,
  });
  const mediaTop = margin + topFit.heightPx + gap;
  const topMedia: LayerRect = {
    x: margin,
    y: mediaTop,
    width: topWidth,
    height: viewport.height - margin - mediaTop,
  };
  const sideWidth = viewport.width * 0.25;
  const sideMedia: LayerRect = {
    x: margin + sideWidth + gap,
    y: margin,
    width: viewport.width - margin * 2 - sideWidth - gap,
    height: viewport.height - margin * 2,
  };
  const side =
    containedFeatureArea(sideMedia, aspectRatios) >
    containedFeatureArea(topMedia, aspectRatios) * 1.04;
  const titleWidth = side ? sideWidth : topWidth;
  const titleFit = side
    ? fitProse({
        text: title.content.text,
        baseFontSize,
        minFontSize,
        maxWidthPx: titleWidth,
        maxHeightPx: sideMedia.height,
        lineHeight,
      })
    : topFit;
  const titleLayer: Layer = {
    ...title,
    position: {
      ...title.position,
      x: side ? margin : viewport.width / 2,
      y: side ? viewport.height / 2 - titleFit.heightPx / 2 : margin + titleFit.heightPx / 2,
      width: titleWidth,
      height: titleFit.heightPx,
      anchor: side ? 'top-left' : 'center',
    },
    content: {
      ...title.content,
      style: {
        ...title.content.style,
        fontSize: titleFit.fontSize,
        lineHeight,
        textAlign: side ? 'left' : 'center',
        maxLines: titleFit.maxLines,
        shrinkToFit: true,
      },
    },
  };
  return {
    layers: [...layers.filter((layer) => isFullViewportBackground(layer, viewport)), titleLayer],
    mediaRect: side ? sideMedia : topMedia,
    framed: false,
  };
}

interface DesignedLayout {
  contentRect: LayerRect;
  mediaRect: LayerRect;
  fontScale: number;
}

function rect(
  viewport: ViewportConfig,
  x: number,
  y: number,
  width: number,
  height: number,
): LayerRect {
  return {
    x: viewport.width * x,
    y: viewport.height * y,
    width: viewport.width * width,
    height: viewport.height * height,
  };
}

function mediaShape(
  mediaCount: number,
  aspectRatios: readonly (number | undefined)[],
  table = false,
): SupplementalMediaShape {
  // A table reads across, so it always gets the slide's full width.
  if (table) return 'table';
  if (mediaCount > 1) return 'multiple';
  const aspect = aspectRatios[0] ?? 16 / 9;
  if (aspect < 0.8) return 'tall';
  if (aspect > 1.25) return 'wide';
  return 'square';
}

function stackedTitleLayout(
  viewport: ViewportConfig,
  orientation: ViewportOrientation,
): DesignedLayout {
  if (orientation === 'portrait') {
    return {
      contentRect: rect(viewport, 0.06, 0.04, 0.88, 0.3),
      mediaRect: rect(viewport, 0.06, 0.39, 0.88, 0.55),
      fontScale: 0.76,
    };
  }
  if (orientation === 'square') {
    return {
      contentRect: rect(viewport, 0.05, 0.04, 0.9, 0.33),
      mediaRect: rect(viewport, 0.07, 0.42, 0.86, 0.51),
      fontScale: 0.72,
    };
  }
  return {
    contentRect: rect(viewport, 0.04, 0.03, 0.92, 0.32),
    mediaRect: rect(viewport, 0.08, 0.4, 0.84, 0.52),
    fontScale: 0.72,
  };
}

function splitLayout(viewport: ViewportConfig, orientation: ViewportOrientation): DesignedLayout {
  const square = orientation === 'square';
  return {
    contentRect: rect(viewport, square ? 0.05 : 0.04, 0.05, square ? 0.42 : 0.43, 0.9),
    mediaRect: rect(viewport, square ? 0.52 : 0.53, 0.07, square ? 0.43 : 0.43, 0.86),
    fontScale: 0.72,
  };
}

function stackedTextLayout(
  viewport: ViewportConfig,
  orientation: ViewportOrientation,
  dense: boolean,
): DesignedLayout {
  if (orientation === 'portrait') {
    return {
      contentRect: rect(viewport, 0.06, 0.04, 0.88, dense ? 0.41 : 0.36),
      mediaRect: rect(viewport, 0.06, dense ? 0.5 : 0.45, 0.88, dense ? 0.44 : 0.49),
      fontScale: dense ? 0.42 : 0.44,
    };
  }
  if (orientation === 'square') {
    return {
      contentRect: rect(viewport, 0.05, 0.04, 0.9, dense ? 0.43 : 0.36),
      mediaRect: rect(viewport, 0.07, dense ? 0.52 : 0.45, 0.86, dense ? 0.41 : 0.48),
      fontScale: dense ? 0.45 : 0.46,
    };
  }
  return {
    contentRect: rect(viewport, 0.05, 0.03, 0.9, dense ? 0.46 : 0.35),
    mediaRect: rect(viewport, 0.07, dense ? 0.55 : 0.43, 0.86, dense ? 0.38 : 0.49),
    fontScale: dense ? 0.5 : 0.48,
  };
}

/** Reserved inset for extra media while a native/spatial composition stays intact. */
function overlayMediaRect(viewport: ViewportConfig, shape: SupplementalMediaShape): LayerRect {
  const orientation = getViewportOrientation(viewport);
  if (orientation === 'portrait') {
    switch (shape) {
      case 'tall':
        return rect(viewport, 0.55, 0.5, 0.38, 0.44);
      case 'square':
        return rect(viewport, 0.49, 0.58, 0.44, 0.35);
      case 'multiple':
      case 'table':
        return rect(viewport, 0.07, 0.67, 0.86, 0.27);
      case 'wide':
        return rect(viewport, 0.07, 0.71, 0.86, 0.23);
    }
  }
  if (orientation === 'square') {
    switch (shape) {
      case 'tall':
        return rect(viewport, 0.68, 0.1, 0.27, 0.8);
      case 'square':
        return rect(viewport, 0.55, 0.52, 0.4, 0.4);
      case 'multiple':
      case 'table':
        return rect(viewport, 0.08, 0.62, 0.84, 0.31);
      case 'wide':
        return rect(viewport, 0.08, 0.68, 0.84, 0.27);
    }
  }
  switch (shape) {
    case 'tall':
      return rect(viewport, 0.7, 0.1, 0.26, 0.8);
    case 'square':
      return rect(viewport, 0.62, 0.22, 0.34, 0.56);
    case 'multiple':
    case 'table':
      return rect(viewport, 0.52, 0.5, 0.44, 0.42);
    case 'wide':
      return rect(viewport, 0.54, 0.58, 0.42, 0.34);
  }
}

function designedLayout(
  variant: SupplementalMediaLayoutVariant,
  viewport: ViewportConfig,
): DesignedLayout {
  const orientation = getViewportOrientation(viewport);
  switch (variant) {
    case 'title-stack':
      return stackedTitleLayout(viewport, orientation);
    case 'split':
      return splitLayout(viewport, orientation);
    case 'text-stack':
      return stackedTextLayout(viewport, orientation, false);
    case 'dense-stack':
      return stackedTextLayout(viewport, orientation, true);
  }
}

/** A position value (pixels or a percentage of `dimension`) in pixels. */
export function resolvePositionValue(
  value: number | string | undefined,
  dimension: number,
): number {
  if (value === undefined) return 0;
  if (typeof value === 'number') return value;
  const percent = value.match(/^\s*(-?\d+(?:\.\d+)?)%\s*$/);
  if (percent) return (Number(percent[1]) / 100) * dimension;
  const numeric = Number.parseFloat(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function isZero(value: number | string): boolean {
  return value === 0 || value === '0' || value === '0%';
}

/**
 * The layers without the full-viewport backdrop a template paints first (a
 * chart's or a table's surface gradient), so a block drawn inside another
 * slide shows on that slide's own background. Only a leading shape is
 * dropped: a full-bleed picture is content.
 */
export function stripFullViewportBackdrop(
  layers: readonly Layer[],
  viewport: ViewportConfig,
): Layer[] {
  const first = layers[0];
  return first && first.type === 'shape' && isFullViewportBackground(first, viewport)
    ? layers.slice(1)
    : [...layers];
}

function isFullViewportBackground(layer: Layer, viewport: ViewportConfig): boolean {
  if (layer.type !== 'shape' && layer.type !== 'image') return false;
  const { position } = layer;
  const fullWidth = position.width === '100%' || position.width === viewport.width;
  const fullHeight = position.height === '100%' || position.height === viewport.height;
  return isZero(position.x) && isZero(position.y) && fullWidth && fullHeight;
}

function mapPosition(
  position: Position,
  contentRect: LayerRect,
  viewport: ViewportConfig,
): Position {
  const mapped: Position = {
    ...position,
    x:
      contentRect.x +
      (resolvePositionValue(position.x, viewport.width) / viewport.width) * contentRect.width,
    y:
      contentRect.y +
      (resolvePositionValue(position.y, viewport.height) / viewport.height) * contentRect.height,
  };
  if (position.width !== undefined) {
    mapped.width =
      (resolvePositionValue(position.width, viewport.width) / viewport.width) * contentRect.width;
  }
  if (position.height !== undefined) {
    mapped.height =
      (resolvePositionValue(position.height, viewport.height) / viewport.height) *
      contentRect.height;
  }
  return mapped;
}

/**
 * Translate a template rendered against a local viewport into a root-level
 * media rectangle. Spatial templates emit absolute SVG path coordinates, so
 * those coordinates must move with ordinary layer positions.
 *
 * With `scaleStyles`, a picture drawn at another size shrinks whole: shape
 * strokes and corners and text padding and borders scale with it,
 * as its positions and type do.
 */
export function placeLayersInRect(
  layers: readonly Layer[],
  sourceViewport: ViewportConfig,
  target: LayerRect,
  idPrefix: string,
  options: { scaleStyles?: boolean } = {},
): Layer[] {
  const scaleX = target.width / sourceViewport.width;
  const scaleY = target.height / sourceViewport.height;
  const fontScale = Math.min(scaleX, scaleY);
  const scaled = <T extends object>(values: T, keys: readonly (keyof T)[]): T => {
    if (!options.scaleStyles || fontScale === 1) return values;
    const next = { ...values };
    for (const key of keys)
      if (typeof next[key] === 'number')
        next[key] = ((next[key] as number) * fontScale) as T[keyof T];
    return next;
  };
  return layers.map((layer) => {
    const position: Position = {
      ...layer.position,
      x: target.x + resolvePositionValue(layer.position.x, sourceViewport.width) * scaleX,
      y: target.y + resolvePositionValue(layer.position.y, sourceViewport.height) * scaleY,
      ...(layer.position.width !== undefined
        ? {
            width: resolvePositionValue(layer.position.width, sourceViewport.width) * scaleX,
          }
        : {}),
      ...(layer.position.height !== undefined
        ? {
            height: resolvePositionValue(layer.position.height, sourceViewport.height) * scaleY,
          }
        : {}),
    };
    const base = { ...layer, id: `${idPrefix}-${layer.id}`, position };
    if (layer.type === 'path') {
      return {
        ...base,
        type: 'path',
        content: {
          ...layer.content,
          d: transformAbsoluteSvgPath(layer.content.d, scaleX, scaleY, target.x, target.y),
          ...(layer.content.strokeWidth !== undefined
            ? { strokeWidth: layer.content.strokeWidth * fontScale }
            : {}),
        },
      };
    }
    if (layer.type === 'text' && fontScale !== 1) {
      return {
        ...base,
        type: 'text',
        content: {
          ...layer.content,
          style: {
            ...scaled(layer.content.style, ['padding', 'borderWidth']),
            fontSize: Math.max(10, layer.content.style.fontSize * fontScale),
          },
        },
      };
    }
    if (layer.type === 'shape' && options.scaleStyles)
      return {
        ...base,
        type: 'shape',
        content: scaled(layer.content, ['strokeWidth', 'borderRadius']),
      };
    return base as Layer;
  });
}

/** Affine-transform the absolute SVG commands emitted by spatial templates. */
function transformAbsoluteSvgPath(
  d: string,
  scaleX: number,
  scaleY: number,
  translateX: number,
  translateY: number,
): string {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!tokens) return d;
  let command = '';
  let parameterIndex = 0;
  return tokens
    .map((token) => {
      if (/^[a-zA-Z]$/.test(token)) {
        command = token;
        parameterIndex = 0;
        return token;
      }
      const value = Number(token);
      if (!Number.isFinite(value) || command === command.toLowerCase()) {
        parameterIndex++;
        return token;
      }
      const index = parameterIndex++;
      let transformed = value;
      switch (command) {
        case 'M':
        case 'L':
        case 'T':
        case 'C':
        case 'S':
        case 'Q':
          transformed = index % 2 === 0 ? value * scaleX + translateX : value * scaleY + translateY;
          break;
        case 'H':
          transformed = value * scaleX + translateX;
          break;
        case 'V':
          transformed = value * scaleY + translateY;
          break;
        case 'A': {
          const arcIndex = index % 7;
          if (arcIndex === 0) transformed = value * scaleX;
          else if (arcIndex === 1) transformed = value * scaleY;
          else if (arcIndex === 5) transformed = value * scaleX + translateX;
          else if (arcIndex === 6) transformed = value * scaleY + translateY;
          break;
        }
      }
      return String(Math.round(transformed * 1000) / 1000);
    })
    .join(' ');
}

/**
 * A held headline's size in the narrower content column: its own size, so a
 * slide with a picture or diagram beside its text has the same heading as one
 * without (the column's shrink made it 72%, before the slideshow's grow made
 * the difference larger still). Shrunk only as far as its words need to fit
 * the column's box, and never below the shrink it replaced.
 */
function heldFontSize(
  layer: TextLayer,
  position: Position,
  viewport: ViewportConfig,
  fontScale: number,
): number {
  const base = layer.content.style.fontSize;
  const floor = Math.max(12, Math.round(base * fontScale));
  const width = resolvePositionValue(position.width, viewport.width);
  const height = resolvePositionValue(position.height, viewport.height);
  if (!(width > 0) || !(height > 0)) return floor;
  const fit = fitProse({
    text: layer.content.text,
    baseFontSize: base,
    minFontSize: floor,
    maxWidthPx: width,
    maxHeightPx: height,
    lineHeight: layer.content.style.lineHeight ?? 1.2,
  });
  return Math.max(floor, Math.round(fit.fontSize));
}

function mapForegroundLayers(
  layers: readonly Layer[],
  contentRect: LayerRect,
  viewport: ViewportConfig,
  fontScale: number,
  template: string,
): Layer[] {
  const mapped = layers.map((layer) => {
    if (isFullViewportBackground(layer, viewport)) return layer;
    const position = mapPosition(layer.position, contentRect, viewport);
    if (layer.type === 'text') {
      const fontSize = layer.content.style.holdSize
        ? heldFontSize(layer, position, viewport, fontScale)
        : Math.max(12, Math.round(layer.content.style.fontSize * fontScale));
      return {
        ...layer,
        position:
          layer.content.flow?.role === 'marker'
            ? markerPosition(layer, position, fontSize / layer.content.style.fontSize, viewport)
            : position,
        content: {
          ...layer.content,
          style: {
            ...layer.content.style,
            fontSize,
            ...(layer.content.style.padding !== undefined
              ? { padding: Math.round(layer.content.style.padding * fontScale) }
              : {}),
          },
        },
      };
    }
    return { ...layer, position } as Layer;
  });
  const arranged = arrangeTitleFamily(mapped, template, contentRect, viewport);
  return template === 'transcript'
    ? arrangeTranscriptBubble(arranged, contentRect, viewport)
    : arranged;
}

/**
 * A list marker's box is sized to its own text (`1.`), and the region shrinks
 * boxes faster than fonts, so it would wrap its number apart. Keep the width
 * its scaled font needs, growing away from the body it hangs beside.
 */
function markerPosition(
  layer: TextLayer,
  mapped: Position,
  textScale: number,
  viewport: ViewportConfig,
): Position {
  if (mapped.width === undefined || layer.position.width === undefined) return mapped;
  const width = resolvePositionValue(mapped.width, viewport.width);
  // Whole pixels: the box is an exact fit, and 23.999 would still wrap `1.`.
  const needed = Math.ceil(resolvePositionValue(layer.position.width, viewport.width) * textScale);
  if (needed <= width) return mapped;
  const grow = needed - width;
  const anchor = mapped.anchor ?? 'top-left';
  const shift =
    layer.content.style.textAlign !== 'right' || anchor.includes('right')
      ? 0
      : anchor === 'center'
        ? grow / 2
        : grow;
  return {
    ...mapped,
    x: resolvePositionValue(mapped.x, viewport.width) - shift,
    width: needed,
  };
}

/**
 * A transcript beat's message rewraps in the narrower column (its box shrinks
 * faster than its type), so the bubble sized for its full-frame lines no longer
 * held it: the message was clamped, or ran out of the bubble. Re-measure it in
 * its new box, grow the bubble to hold it within the column, clamp only what
 * the column cannot hold, and keep a tool result line under the bubble.
 */
function arrangeTranscriptBubble(
  layers: Layer[],
  contentRect: LayerRect,
  viewport: ViewportConfig,
): Layer[] {
  const message = layers.find(
    (layer): layer is TextLayer => layer.type === 'text' && layer.id === 'message',
  );
  const bubble = layers.find((layer) => layer.type === 'shape' && layer.id === 'bubble');
  // The handoff variant centres its message in a fixed box; leave it be.
  if (!message || !bubble || message.position.anchor === 'center') return layers;
  const { fontSize } = message.content.style;
  const lineHeight = (message.content.style.lineHeight ?? 1.35) * fontSize;
  const width = resolvePositionValue(message.position.width ?? 0, viewport.width);
  const messageTop = resolvePositionValue(message.position.y, viewport.height);
  const bubbleTop = resolvePositionValue(bubble.position.y, viewport.height);
  const bubbleHeight = resolvePositionValue(bubble.position.height ?? 0, viewport.height);
  if (!(width > 0) || !(lineHeight > 0)) return layers;
  const padding = fontSize * 0.8;
  const result = layers.find((layer) => layer.type === 'text' && layer.id === 'tool-result');
  const resultRoom = result ? fontSize * 2.5 : 0;
  const bottom = contentRect.y + contentRect.height * 0.96 - resultRoom;
  const capacity = Math.max(1, Math.floor((bottom - padding - messageTop) / lineHeight));
  const lines = Math.min(capacity, estimateProseLineCount(message.content.text, fontSize, width));
  const height = Math.max(bubbleHeight, messageTop + lines * lineHeight + padding - bubbleTop);
  return layers.map((layer) => {
    if (layer === message) {
      return {
        ...message,
        content: { ...message.content, style: { ...message.content.style, maxLines: capacity } },
      };
    }
    if (layer === bubble) return { ...bubble, position: { ...bubble.position, height } } as Layer;
    if (layer === result) {
      return {
        ...layer,
        position: { ...layer.position, y: bubbleTop + height + fontSize * 0.6 },
      } as Layer;
    }
    return layer;
  });
}

/** Recompose title-family lockups after their foreground has a smaller region. */
function arrangeTitleFamily(
  layers: Layer[],
  template: string,
  contentRect: LayerRect,
  viewport: ViewportConfig,
): Layer[] {
  const centerX = contentRect.x + contentRect.width / 2;
  const centerY = contentRect.y + contentRect.height / 2;

  if (template === 'sectionHeader') {
    return layers.map((layer) => {
      if (layer.id === 'title') {
        return {
          ...layer,
          position: {
            ...layer.position,
            x: centerX,
            y: centerY,
            width: contentRect.width * 0.9,
            anchor: 'center',
          },
        } as Layer;
      }
      if (layer.id === 'line-top' || layer.id === 'line-bottom') {
        const direction = layer.id === 'line-top' ? -1 : 1;
        return {
          ...layer,
          position: {
            ...layer.position,
            x: centerX,
            y: centerY + direction * contentRect.height * 0.28,
            width: Math.min(contentRect.width * 0.22, viewport.width * 0.2),
            height: 2,
            anchor: 'center',
          },
        } as Layer;
      }
      return layer;
    });
  }
  if (template !== 'title') return layers;

  const title = layers.find((layer) => layer.type === 'text' && layer.id === 'title');
  const subtitle = layers.find((layer) => layer.type === 'text' && layer.id === 'subtitle');
  if (!title || title.type !== 'text') return layers;
  const subtitleText = subtitle?.type === 'text' ? subtitle : undefined;
  const maxWidth = contentRect.width * 0.9;
  const decorationGap = Math.max(12, Math.min(viewport.width, viewport.height) * 0.018);
  const textGap = subtitleText ? decorationGap : 0;
  const availableHeight = contentRect.height * 0.78;
  let titleFontSize = title.content.style.fontSize;
  let subtitleFontSize = subtitleText?.content.style.fontSize ?? 0;

  const measure = () => {
    const titleHeight = estimateTextHeight(
      title.content.text,
      titleFontSize,
      maxWidth,
      title.content.style.lineHeight ?? 1.15,
    );
    const subtitleHeight = subtitleText
      ? estimateTextHeight(
          subtitleText.content.text,
          subtitleFontSize,
          maxWidth,
          subtitleText.content.style.lineHeight ?? 1.5,
        )
      : 0;
    return { titleHeight, subtitleHeight, total: titleHeight + textGap + subtitleHeight };
  };
  let measured = measure();
  if (measured.total > availableHeight) {
    const fit = Math.max(0.5, availableHeight / measured.total);
    titleFontSize = Math.max(18, Math.round(titleFontSize * fit));
    subtitleFontSize = Math.max(14, Math.round(subtitleFontSize * fit));
    measured = measure();
  }

  const top = contentRect.y + (contentRect.height - measured.total) / 2;
  const titleY = top + measured.titleHeight / 2;
  const subtitleY = top + measured.titleHeight + textGap + measured.subtitleHeight / 2;
  return layers.map((layer) => {
    if (layer.id === 'title' && layer.type === 'text') {
      return {
        ...layer,
        position: { ...layer.position, x: centerX, y: titleY, width: maxWidth, anchor: 'center' },
        content: {
          ...layer.content,
          style: { ...layer.content.style, fontSize: titleFontSize },
        },
      };
    }
    if (layer.id === 'subtitle' && layer.type === 'text') {
      return {
        ...layer,
        position: {
          ...layer.position,
          x: centerX,
          y: subtitleY,
          width: maxWidth,
          anchor: 'center',
        },
        content: {
          ...layer.content,
          style: { ...layer.content.style, fontSize: subtitleFontSize },
        },
      };
    }
    if (layer.id === 'accent-line') {
      return {
        ...layer,
        position: {
          ...layer.position,
          x: centerX,
          y: Math.max(contentRect.y + 2, top - decorationGap * 0.75),
          width: Math.min(contentRect.width * 0.18, viewport.width * 0.12),
          height: 3,
          anchor: 'center',
        },
      } as Layer;
    }
    return layer;
  });
}

function positionRect(
  position: Position,
  viewport: ViewportConfig,
  fallbackWidth: number,
  fallbackHeight: number,
): LayerRect {
  const width = position.width
    ? resolvePositionValue(position.width, viewport.width)
    : fallbackWidth;
  const height = position.height
    ? resolvePositionValue(position.height, viewport.height)
    : fallbackHeight;
  let x = resolvePositionValue(position.x, viewport.width);
  let y = resolvePositionValue(position.y, viewport.height);
  const anchor = position.anchor ?? 'top-left';
  if (anchor === 'center') {
    x -= width / 2;
    y -= height / 2;
  } else {
    if (anchor.endsWith('right')) x -= width;
    if (anchor.startsWith('bottom')) y -= height;
  }
  return { x, y, width, height };
}

function overlapArea(a: LayerRect, b: LayerRect): number {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return width * height;
}

/** Compatibility fallback for authored and document-scoped custom templates. */
function leastObstructedMediaRect(layers: readonly Layer[], viewport: ViewportConfig): LayerRect {
  const occupied = layers
    .filter((layer) => layer.type !== 'shape' && layer.type !== 'path' && layer.type !== 'mermaid')
    .map((layer) =>
      positionRect(
        layer.position,
        viewport,
        layer.type === 'text' ? viewport.width * 0.45 : viewport.width * 0.5,
        layer.type === 'text' ? viewport.height * 0.2 : viewport.height * 0.55,
      ),
    );
  if (occupied.length === 0) return rect(viewport, 0.06, 0.08, 0.88, 0.84);

  const candidates = [
    rect(viewport, 0.52, 0.12, 0.44, 0.76),
    rect(viewport, 0.04, 0.12, 0.44, 0.76),
    rect(viewport, 0.15, 0.53, 0.7, 0.41),
  ];
  return candidates.reduce((best, candidate) => {
    const score = occupied.reduce((sum, item) => sum + overlapArea(candidate, item), 0);
    const bestScore = occupied.reduce((sum, item) => sum + overlapArea(best, item), 0);
    return score < bestScore ? candidate : best;
  });
}

/** The edge a media-led template gives its media, or the whole slide. */
type MediaBand = 'top' | 'bottom' | 'full';

const MEDIA_BANDS: Partial<Record<NativeMediaLayout, MediaBand>> = {
  'feature-top': 'top',
  'feature-bottom': 'bottom',
  'full-frame': 'full',
};

/** Space a rich text layer leaves between blocks (its `p`/list margins), in em. */
const BLOCK_GAP_EM = 0.55;

function textLayer(layers: readonly Layer[], id: string): TextLayer | undefined {
  const layer = layers.find((candidate) => candidate.id === id);
  return layer?.type === 'text' ? layer : undefined;
}

/**
 * Media-led compositions (`topFeature`, `bottomFeature`, `mediaOnly`). The
 * media spans the slide's full width, edge to edge. The template's `content`
 * lockup — its `title` and `body` text layers — is re-fitted into a band on
 * the other side, sized to the text and capped so the media always keeps most
 * of the slide: a heading alone leaves it nearly everything. When one item's
 * real shape (`aspect`) needs less height at full width — a wide clip on a
 * portrait slide — the band shrinks to it and the media-and-text group is
 * centered rather than leaving the spare height inside the band. `full` keeps
 * only the backdrop.
 */
function mediaBandLayout(
  layers: Layer[],
  viewport: ViewportConfig,
  band: MediaBand,
  aspect: number | undefined,
): SupplementalMediaLayout {
  const backdrop = layers.filter((layer) => isFullViewportBackground(layer, viewport));
  const title = textLayer(layers, 'title');
  const body = textLayer(layers, 'body');
  if (band === 'full' || (!title && !body)) {
    return { layers: backdrop, mediaRect: rect(viewport, 0, 0, 1, 1), framed: false };
  }

  const { width, height } = viewport;
  const unit = Math.min(width, height);
  const margin = unit * 0.045;
  const gap = unit * 0.03;
  const innerGap = title && body ? unit * 0.02 : 0;
  const textWidth = width - margin * 2;
  const maxBandHeight = height * (body ? 0.4 : 0.2);

  const titleLineHeight = title?.content.style.lineHeight ?? 1.15;
  // Portrait layouts scale titles down and body copy up; across the full
  // width the heading must still read above its body.
  const titleBaseSize = Math.max(
    title?.content.style.fontSize ?? 0,
    Math.round((body?.content.style.fontSize ?? 0) * 1.2),
  );
  // The renderer wraps a plain title at 0.5em a character, but a bold display
  // face paints wider; across the full width that would run past the edge, so
  // the title wraps on a narrower box.
  const titleWrapWidth = title
    ? Math.min(
        textWidth * 0.86,
        fitWrapWidth(
          title.content.text,
          titleBaseSize,
          textWidth,
          title.content.style.fontFamily ?? '',
        ),
      )
    : textWidth;
  const titleFit = title
    ? fitProse({
        text: title.content.text,
        baseFontSize: titleBaseSize,
        minFontSize: Math.min(titleBaseSize, unit * 0.03),
        maxWidthPx: titleWrapWidth,
        maxHeightPx: body ? maxBandHeight * 0.35 : maxBandHeight,
        lineHeight: titleLineHeight,
      })
    : undefined;
  const titleHeight = titleFit?.heightPx ?? 0;
  const bodyRoom = maxBandHeight - titleHeight - innerGap;
  const bodyLineHeight = body?.content.style.lineHeight ?? 1.35;
  // The body renders as HTML, which spaces its blocks by a fraction of a line
  // (BLOCK_GAP_EM), not by the blank line its plain projection carries.
  const blockGaps = body ? (body.content.text.match(/\n[^\S\n]*\n/g) ?? []).length : 0;
  const bodyBaseSize = body?.content.style.fontSize ?? 0;
  // Inline marks (code, emoji, sub/superscripts, a URL broken at its hyphens)
  // wrap a line past any width estimate; one spare line keeps the last one
  // inside the box, which hides overflow.
  const headroomLines = 1;
  const bodyText = body?.content.text.replace(/\n[^\S\n]*\n/g, '\n') ?? '';
  const bodyFit = body
    ? fitProse({
        text: bodyText,
        baseFontSize: bodyBaseSize,
        minFontSize: Math.min(bodyBaseSize, unit * 0.016),
        // HTML wraps on real glyphs; wide ones (CJK, emoji) fill lines in
        // half the characters the estimate assumes, so count lines narrower.
        maxWidthPx: fitWrapWidth(
          bodyText,
          bodyBaseSize,
          textWidth,
          body.content.style.fontFamily ?? '',
        ),
        maxHeightPx:
          bodyRoom - (blockGaps * BLOCK_GAP_EM + headroomLines * bodyLineHeight) * bodyBaseSize,
        lineHeight: bodyLineHeight,
      })
    : undefined;
  const bodyHeight = bodyFit
    ? Math.min(
        bodyRoom,
        bodyFit.heightPx +
          (blockGaps * BLOCK_GAP_EM + headroomLines * bodyLineHeight) * bodyFit.fontSize,
      )
    : 0;
  const bandHeight = titleHeight + innerGap + bodyHeight;
  const roomForMedia = height - margin - gap - bandHeight;
  const mediaHeight =
    aspect && Number.isFinite(aspect) && aspect > 0
      ? Math.min(roomForMedia, width / aspect)
      : roomForMedia;
  // Height the media did not need, split above and below the whole group.
  const offset = (roomForMedia - mediaHeight) / 2;
  const mediaTop = band === 'top' ? offset : margin + offset + bandHeight + gap;
  const bandTop = band === 'top' ? mediaTop + mediaHeight + gap : margin + offset;

  const placed: Layer[] = [...backdrop];
  if (title && titleFit) {
    placed.push({
      ...title,
      position: {
        x: margin,
        y: bandTop,
        width: titleWrapWidth,
        height: titleHeight,
        anchor: 'top-left',
      },
      content: {
        ...title.content,
        style: {
          ...title.content.style,
          fontSize: titleFit.fontSize,
          lineHeight: titleLineHeight,
          ...(titleFit.maxLines ? { maxLines: titleFit.maxLines } : {}),
        },
      },
    });
  }
  if (body && bodyFit) {
    placed.push({
      ...body,
      position: {
        x: margin,
        y: bandTop + titleHeight + innerGap,
        width: textWidth,
        height: bodyHeight,
        anchor: 'top-left',
      },
      content: {
        ...body.content,
        style: {
          ...body.content.style,
          fontSize: bodyFit.fontSize,
          lineHeight: bodyLineHeight,
          ...(bodyFit.maxLines ? { maxLines: bodyFit.maxLines } : {}),
        },
      },
    });
  }
  return {
    layers: placed,
    mediaRect: { x: 0, y: mediaTop, width, height: mediaHeight },
    framed: false,
  };
}

/**
 * Resolve the media-present variant for a block. No-media blocks never call
 * this function and therefore retain their template's original layer graph.
 */
export function resolveSupplementalMediaLayout(
  layers: Layer[],
  template: string | undefined,
  viewport: ViewportConfig,
  mediaCount: number,
  aspectRatios: readonly (number | undefined)[],
  featureOptions: {
    summaryFeature?: boolean;
    stackColumns?: boolean;
    /** Per item: its measured or authored shape, undefined where only guessed. */
    knownAspectRatios?: readonly (number | undefined)[];
    /** One of the items is a table. */
    table?: boolean;
  } = {},
): SupplementalMediaLayout {
  const policy = getBlockMediaLayoutPolicy(template);
  const shape = mediaShape(mediaCount, aspectRatios, featureOptions.table);
  const alreadyOwnsMedia = layers.some(
    (layer) =>
      layer.type === 'image' ||
      layer.type === 'video' ||
      layer.type === 'videoEmbed' ||
      layer.type === 'map' ||
      layer.type === 'mermaid' ||
      layer.type === 'svg',
  );
  const band = policy?.nativeLayout ? MEDIA_BANDS[policy.nativeLayout] : undefined;
  if (band && !alreadyOwnsMedia) {
    const aspect = mediaCount === 1 ? featureOptions.knownAspectRatios?.[0] : undefined;
    return mediaBandLayout(layers, viewport, band, aspect);
  }
  // A feature template without a primary image still owns its feature cell.
  // Embedded videos and diagrams fill that cell instead of an extra-media inset.
  if (
    !alreadyOwnsMedia &&
    (policy?.nativeLayout === 'feature-left' || policy?.nativeLayout === 'feature-right')
  ) {
    const { position } = featureMediaSlot(
      policy.nativeLayout === 'feature-left' ? 'left' : 'right',
      {
        stack: featureOptions.stackColumns ?? getViewportOrientation(viewport) === 'portrait',
        summaryFeature: featureOptions.summaryFeature ?? false,
      },
    );
    return {
      layers,
      mediaRect: {
        x: resolvePositionValue(position.x, viewport.width),
        y: resolvePositionValue(position.y, viewport.height),
        width: resolvePositionValue(position.width, viewport.width),
        height: resolvePositionValue(position.height, viewport.height),
      },
      framed: false,
    };
  }
  const retainNativeLayout =
    policy?.unconsumedMedia === 'retain-native-layout' ||
    (policy?.unconsumedMedia === 'reserve-when-no-native-media' && alreadyOwnsMedia);
  if (policy?.additionalMediaLayout === 'overlay-inset' && retainNativeLayout) {
    return {
      layers,
      mediaRect: overlayMediaRect(viewport, shape),
      framed: true,
    };
  }
  const canReserve =
    policy?.unconsumedMedia === 'reserved-slot' ||
    (policy?.unconsumedMedia === 'reserve-when-no-native-media' && !alreadyOwnsMedia);
  if (!policy || !canReserve || !policy.variants) {
    return {
      layers,
      mediaRect: leastObstructedMediaRect(layers, viewport),
      framed: false,
    };
  }

  const orientation = getViewportOrientation(viewport);
  const layout = designedLayout(policy.variants[orientation][shape], viewport);
  return {
    layers: mapForegroundLayers(
      layers,
      layout.contentRect,
      viewport,
      layout.fontScale,
      template ?? '',
    ),
    mediaRect: layout.mediaRect,
    framed: true,
  };
}
