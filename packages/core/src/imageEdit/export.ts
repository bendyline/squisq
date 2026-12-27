/**
 * Rasterize an {@link ImageEditDoc} to a PNG / JPEG / WebP {@link Blob}.
 *
 * The pipeline:
 *   1. Build an SVG string mirroring the canvas + layers, with image
 *      hrefs inlined as `data:` URLs (so the canvas isn't tainted).
 *   2. Wrap the SVG in a `Blob` and load it through an `Image`.
 *   3. Draw it onto a canvas (`OffscreenCanvas` when available,
 *      otherwise a detached `HTMLCanvasElement`).
 *   4. Convert the canvas to the requested format.
 *
 * Browser-only — calls `Image`, `URL.createObjectURL`, and canvas APIs.
 * Returns a Promise that rejects on SVG parse / load failures.
 */

import type { ContentContainer } from '../storage/ContentContainer.js';
import type { ImageEditCanvas, ImageEditDoc, ImageEditLayer } from '../schemas/ImageEditDoc.js';
import type { BorderStyle, LinearGradient, MarkerStyle, Position } from '../schemas/Doc.js';
import { markerPath, shapePath } from '../doc/utils/shapeGeometry.js';
import { bytesToBase64 } from '../base64.js';

/** Supported export formats. */
export type ImageEditExportFormat = 'png' | 'jpeg' | 'webp';

/** Options for {@link exportImageEditDoc}. */
export interface ImageEditExportOptions {
  /** Output format. Defaults to `'png'`. */
  format?: ImageEditExportFormat;
  /** JPEG/WebP quality 0..1. Defaults to `0.92`. Ignored for PNG. */
  quality?: number;
  /** Resolution scale factor. Defaults to `1` (canvas pixels = output pixels). */
  scale?: number;
  /**
   * Return a PNG when the browser cannot write `format` (Safari has no WebP
   * encoder), instead of rejecting. The blob's `type` says which one it is.
   */
  pngFallback?: boolean;
}

const FORMAT_MIME: Record<ImageEditExportFormat, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

/**
 * Export the doc to a raster {@link Blob}. Asset bytes referenced by image
 * layers are read from `container` and inlined as data URLs.
 */
export async function exportImageEditDoc(
  doc: ImageEditDoc,
  container: ContentContainer,
  options: ImageEditExportOptions = {},
): Promise<Blob> {
  const format: ImageEditExportFormat = options.format ?? 'png';
  const quality = options.quality ?? 0.92;
  const scale = options.scale ?? 1;
  const mime = FORMAT_MIME[format];

  const svg = await buildSvgString(doc, container);
  const outW = Math.max(1, Math.round(doc.canvas.width * scale));
  const outH = Math.max(1, Math.round(doc.canvas.height * scale));

  const img = await loadSvgImage(svg);
  const canvas = createRasterCanvas(outW, outH);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('exportImageEditDoc: 2D canvas context unavailable');

  // For JPEG (no alpha), pre-fill with the canvas background or white so
  // transparent regions aren't rendered as black.
  if (format === 'jpeg') {
    const bg =
      doc.canvas.background && doc.canvas.background !== 'transparent'
        ? doc.canvas.background
        : '#ffffff';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, outW, outH);
  }

  ctx.drawImage(img as CanvasImageSource, 0, 0, outW, outH);
  const blob = await canvasToBlob(canvas, mime, quality);
  // A browser without an encoder for the format answers with a PNG.
  if (blob.type && blob.type !== mime && !options.pngFallback) {
    throw new Error(`exportImageEditDoc: this browser cannot write ${mime}`);
  }
  return blob;
}

// ============================================
// SVG construction
// ============================================

/**
 * Build the standalone SVG string that mirrors the canvas + layers. Exposed
 * for tests (the raster step needs a browser); shape/text/path layers don't
 * touch `container`, only image layers do (to inline asset bytes).
 */
export async function buildSvgString(
  doc: ImageEditDoc,
  container: ContentContainer,
): Promise<string> {
  const { width, height, background } = doc.canvas;
  const bgRect =
    background && background !== 'transparent'
      ? `<rect width="${width}" height="${height}" fill="${escapeAttr(background)}"/>`
      : '';

  const layerXml: string[] = [];
  for (const layer of doc.layers) {
    if (layer.visible === false) continue;
    layerXml.push(await renderLayerToSvg(layer, doc.canvas, container));
  }

  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"` +
    ` width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    bgRect +
    layerXml.join('') +
    `</svg>`
  );
}

async function renderLayerToSvg(
  layer: ImageEditLayer,
  canvas: ImageEditCanvas,
  container: ContentContainer,
): Promise<string> {
  const opacity = layer.opacity ?? 1;
  const opacityAttr = opacity < 1 ? ` opacity="${opacity}"` : '';
  const blend = layer.blendMode;
  // CSS has its own name for Canvas2D's `lighter`.
  const blendAttr =
    blend && blend !== 'source-over'
      ? ` style="mix-blend-mode:${escapeAttr(blend === 'lighter' ? 'plus-lighter' : blend)}"`
      : '';
  const inner = await renderLayerInner(layer, canvas, container);
  return `<g data-layer-id="${escapeAttr(layer.id)}"${opacityAttr}${blendAttr}>${inner}</g>`;
}

async function renderLayerInner(
  layer: ImageEditLayer,
  canvas: ImageEditCanvas,
  container: ContentContainer,
): Promise<string> {
  const { x, y, w, h } = resolveBox(layer.position, canvas);

  if (layer.type === 'image') {
    const dataUrl = await loadAssetAsDataUrl(container, layer.content.src);
    return (
      `<image x="${x}" y="${y}" width="${w}" height="${h}"` +
      ` preserveAspectRatio="${preserveAspectRatioFor(layer.content.fit)}"` +
      ` xlink:href="${escapeAttr(dataUrl)}"/>`
    );
  }

  if (layer.type === 'shape') {
    const c = layer.content;
    const fill = c.fill ?? 'none';
    const stroke = c.stroke ? ` stroke="${escapeAttr(c.stroke)}"` : '';
    const strokeWidth = c.strokeWidth === undefined ? '' : ` stroke-width="${c.strokeWidth}"`;
    if (c.shape === 'rect') {
      const rx = c.borderRadius ? ` rx="${c.borderRadius}" ry="${c.borderRadius}"` : '';
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${escapeAttr(fill)}"${stroke}${strokeWidth}${rx}/>`;
    }
    if (c.shape === 'circle') {
      const r = Math.min(w, h) / 2;
      return `<circle cx="${x + w / 2}" cy="${y + h / 2}" r="${r}" fill="${escapeAttr(fill)}"${stroke}${strokeWidth}/>`;
    }
    // line
    return `<line x1="${x}" y1="${y}" x2="${x + w}" y2="${y + h}" stroke="${escapeAttr(c.stroke ?? '#000')}" stroke-width="${c.strokeWidth ?? 1}"/>`;
  }

  if (layer.type === 'path') {
    return renderPathToSvg(layer, x, y, w, h);
  }

  // text
  const c = layer.content;
  const style = c.style;
  const lineHeight = style.lineHeight ?? 1.4;
  const lineHeightPx = style.fontSize * lineHeight;
  const lines = (c.text ?? '').split('\n');
  const tspans = lines
    .map(
      (line, i) =>
        // `dy` moves characters, so an empty line needs one to take up its height.
        `<tspan x="${x}" dy="${i === 0 ? 0 : lineHeightPx}">${escapeText(line) || '\u00a0'}</tspan>`,
    )
    .join('');
  const fontFamily = style.fontFamily ?? 'sans-serif';
  const fontWeight = style.fontWeight ?? 'normal';
  const textAnchor =
    style.textAlign === 'center' ? 'middle' : style.textAlign === 'right' ? 'end' : 'start';
  return (
    `<text x="${x}" y="${y + style.fontSize}" font-family="${escapeAttr(fontFamily)}"` +
    ` font-size="${style.fontSize}" font-weight="${fontWeight}"` +
    ` fill="${escapeAttr(style.color)}" text-anchor="${textAnchor}">` +
    tspans +
    `</text>`
  );
}

/**
 * Serialize a `path` layer to SVG. Mirrors the runtime
 * `react/src/layers/PathLayer.tsx`: when `shapeKind` is set, `d` is
 * re-derived from the position box via `shapePath` (so named shapes scale);
 * otherwise the stored absolute `d` is used. The gradient and the start/end
 * markers (`markerPath` geometry) are emitted as defs scoped to the layer id.
 */
function renderPathToSvg(
  layer: ImageEditLayer & { type: 'path' },
  x: number,
  y: number,
  w: number,
  h: number,
): string {
  const c = layer.content;
  const d = c.shapeKind ? (shapePath(c.shapeKind, x, y, w, h) ?? c.d) : c.d;
  const stroke = c.stroke ?? '#1e293b';
  const strokeWidth = c.strokeWidth ?? 2;
  const dasharray = c.borderStyle ? borderDashArray(c.borderStyle, strokeWidth) : c.dasharray;
  const dash = dasharray ? ` stroke-dasharray="${escapeAttr(dasharray)}"` : '';
  const fillOpacity = c.fillOpacity === undefined ? '' : ` fill-opacity="${c.fillOpacity}"`;
  // `url(#…)` cannot hold every character an `id` can.
  const defsId = layer.id.replace(/[^A-Za-z0-9_-]/g, (ch) => `_${ch.charCodeAt(0).toString(16)}_`);
  const gradientId = `gradient-${defsId}`;
  const fill = c.gradient ? `url(#${gradientId})` : (c.fill ?? 'none');

  // Keep old serialized documents readable without retaining `arrow` in the public type.
  const legacyArrow = (c as typeof c & { arrow?: 'none' | 'end' | 'start' | 'both' }).arrow;
  const startStyle = effectiveExportMarker(c.startMarker, legacyArrow, 'start');
  const endStyle = effectiveExportMarker(c.endMarker, legacyArrow, 'end');
  const start = markerPath(startStyle, 'start');
  const end = markerPath(endStyle, 'end');
  const startId = `marker-start-${defsId}`;
  const endId = `marker-end-${defsId}`;
  const defs =
    (c.gradient ? gradientDefSvg(gradientId, c.gradient) : '') +
    (start ? markerDefSvg(startId, 'start', start, stroke) : '') +
    (end ? markerDefSvg(endId, 'end', end, stroke) : '');
  const markerStart = start ? ` marker-start="url(#${startId})"` : '';
  const markerEnd = end ? ` marker-end="url(#${endId})"` : '';

  return (
    (defs && `<defs>${defs}</defs>`) +
    `<path d="${escapeAttr(d)}" fill="${escapeAttr(fill)}"${fillOpacity}` +
    ` stroke="${escapeAttr(stroke)}" stroke-width="${strokeWidth}"${dash}${markerStart}${markerEnd}/>`
  );
}

/** The dash pattern of react's `borderDashArray`. */
function borderDashArray(style: BorderStyle, strokeWidth: number): string | undefined {
  if (style === 'solid') return undefined;
  const w = Math.max(1, strokeWidth);
  return style === 'dotted' ? `${w} ${w * 2}` : `${w * 3} ${w * 2}`;
}

/** The gradient line of react's `resolveFill`: 0° runs down, 90° left to right. */
function gradientDefSvg(id: string, { from, to, angle = 0 }: LinearGradient): string {
  const a = (angle * Math.PI) / 180;
  const dx = Math.sin(a) / 2;
  const dy = Math.cos(a) / 2;
  return (
    `<linearGradient id="${id}" x1="${0.5 - dx}" y1="${0.5 - dy}" x2="${0.5 + dx}" y2="${0.5 + dy}">` +
    `<stop offset="0%" stop-color="${escapeAttr(from)}"/>` +
    `<stop offset="100%" stop-color="${escapeAttr(to)}"/></linearGradient>`
  );
}

function effectiveExportMarker(
  explicit: MarkerStyle | undefined,
  legacyArrow: 'none' | 'end' | 'start' | 'both' | undefined,
  end: 'start' | 'end',
): MarkerStyle {
  if (explicit) return explicit;
  return legacyArrow === 'both' || legacyArrow === end ? 'arrow' : 'none';
}

function markerDefSvg(
  id: string,
  dir: 'start' | 'end',
  marker: { d: string; filled: boolean },
  stroke: string,
): string {
  const refX = dir === 'end' ? 9 : 1;
  const paint = marker.filled
    ? `fill="${escapeAttr(stroke)}"`
    : `fill="none" stroke="${escapeAttr(stroke)}" stroke-width="1.5"`;
  return (
    `<marker id="${escapeAttr(id)}" viewBox="0 0 10 10" refX="${refX}" refY="5"` +
    ` markerWidth="4" markerHeight="4" orient="auto-start-reverse" markerUnits="strokeWidth">` +
    `<path d="${escapeAttr(marker.d)}" ${paint}/></marker>`
  );
}

function preserveAspectRatioFor(fit?: 'cover' | 'contain' | 'fill'): string {
  if (fit === 'cover') return 'xMidYMid slice';
  if (fit === 'contain') return 'xMidYMid meet';
  return 'none'; // fill, the editor canvas's default
}

function resolveBox(
  position: Position,
  canvas: ImageEditCanvas,
): { x: number; y: number; w: number; h: number } {
  const x = resolveValue(position.x, canvas.width);
  const y = resolveValue(position.y, canvas.height);
  const w =
    position.width !== undefined ? resolveValue(position.width, canvas.width) : canvas.width;
  const h =
    position.height !== undefined ? resolveValue(position.height, canvas.height) : canvas.height;
  const offset = anchorOffset(position.anchor, w, h);
  return { x: x + offset.x, y: y + offset.y, w, h };
}

function resolveValue(v: number | string, base: number): number {
  if (typeof v === 'number') return v;
  if (v.endsWith('%')) return (parseFloat(v) / 100) * base;
  return parseFloat(v) || 0;
}

function anchorOffset(
  anchor: Position['anchor'] | undefined,
  w: number,
  h: number,
): { x: number; y: number } {
  switch (anchor) {
    case 'center':
      return { x: -w / 2, y: -h / 2 };
    case 'top-right':
      return { x: -w, y: 0 };
    case 'bottom-left':
      return { x: 0, y: -h };
    case 'bottom-right':
      return { x: -w, y: -h };
    case 'top-left':
    default:
      return { x: 0, y: 0 };
  }
}

// ============================================
// Asset inlining
// ============================================

async function loadAssetAsDataUrl(container: ContentContainer, src: string): Promise<string> {
  if (/^data:/i.test(src)) return src;
  // A browser loads nothing from outside into an SVG it draws as a picture.
  if (/^(?:https?|blob):/i.test(src)) {
    throw new Error(`exportImageEditDoc: "${src}" is not a file beside the image`);
  }
  const data = await container.readFile(src);
  if (!data) throw new Error(`exportImageEditDoc: missing asset "${src}"`);
  const list = await container.listFiles(src);
  const mime = list.find((e) => e.path === src)?.mimeType ?? guessMime(src);
  return arrayBufferToDataUrl(data, mime);
}

function arrayBufferToDataUrl(data: ArrayBuffer, mime: string): string {
  const bytes = new Uint8Array(data);
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

function guessMime(path: string): string {
  const dot = path.lastIndexOf('.');
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : '';
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.svg':
      return 'image/svg+xml';
    default:
      return 'application/octet-stream';
  }
}

// ============================================
// SVG → Image → Canvas → Blob
// ============================================

async function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('exportImageEditDoc: SVG image failed to load'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

type RasterCanvas = HTMLCanvasElement | OffscreenCanvas;

function createRasterCanvas(width: number, height: number): RasterCanvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

async function canvasToBlob(canvas: RasterCanvas, mime: string, quality: number): Promise<Blob> {
  const blob =
    'convertToBlob' in canvas
      ? await canvas.convertToBlob({ type: mime, quality })
      : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
  if (!blob) throw new Error('exportImageEditDoc: canvas.toBlob returned null');
  return blob;
}

// ============================================
// XML escaping
// ============================================

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
