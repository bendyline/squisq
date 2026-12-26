/**
 * Pictures on slides as PresentationML: the `<p:pic>` element every picture
 * shares, and the two layer kinds that become a picture from data the host or
 * core supplies — Mermaid diagrams (a host-rasterized PNG) and SVG islands
 * (the sanitized SVG itself, as vector art).
 *
 * An SVG island goes in the way PowerPoint 2016+ writes an inserted SVG (see
 * `shared/officeSvgBlip.ts`): a PNG blip carrying the SVG part as an
 * extension. The PNG is the host's rasterization when it supplied one
 * (`diagramImages`, keyed by source), else a generated stand-in — the CLI has
 * no browser to draw with.
 */

import type {
  ImageFocus,
  ImageLayer,
  Layer,
  MermaidLayer,
  SvgLayer,
} from '@bendyline/squisq/schemas';
import { resolveImageFraming, type ImageFraming } from '@bendyline/squisq/doc';
import { isSvgImageSource, svgSourceFromBytes } from '@bendyline/squisq/markdown';
import { escapeXml } from '../ooxml/xmlUtils.js';
import { readImageDimensions } from '../shared/images.js';
import { blipXml } from '../shared/officeSvgBlip.js';
import { svgImageFromBytes, svgIslandImage, type SvgIslandImage } from '../shared/svgIslands.js';
import { resolveLayerRect } from './geometry.js';

/** An area on the slide, in EMU. */
export interface EmuRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A picture: decoded size in any unit (only its ratio is used) plus bytes. */
type HostPicture = { data: ArrayBuffer | Uint8Array; width: number; height: number };

/** What drawing a picture needs from the slide being built. */
export interface PictureSlideContext {
  /** Register an image part; returns its relationship id. */
  addImage(src: string, data: ArrayBuffer, alt: string): string;
  allocShapeId(): number;
  /** Host rasterizations of Mermaid diagrams and SVG islands, by trimmed source. */
  diagramImages?: Map<string, HostPicture>;
  /** Image files by the path a layer names them by. */
  images?: Map<string, ArrayBuffer>;
  /** Stand-in PNGs for SVG islands, loaded only when the deck has one. */
  svgIslandPosters: typeof import('../shared/svgIslandPoster.js') | null;
}

export function buildImageShape(
  img: { relId: string; alt: string },
  shapeId: number,
  left: number,
  top: number,
  maxWidth: number,
  maxHeight: number,
  /** Relationship id of a click hyperlink (a hosted video's page). */
  hyperlinkRelId?: string | null,
  /** Relationship id of the SVG part drawn in place of the raster. */
  svgRelId?: string,
  /** An `a:srcRect` that trims the picture to its box (see {@link fitPicture}). */
  srcRect = '',
  /** Whether this is the backdrop copy of a photo shown whole. */
  dimmed = false,
): string {
  const name = escapeXml(img.alt || 'Picture');
  const descr = img.alt ? ` descr="${escapeXml(img.alt)}"` : '';
  const link = hyperlinkRelId ? `<a:hlinkClick r:id="${hyperlinkRelId}"/>` : '';
  return (
    `<p:pic>` +
    `<p:nvPicPr>` +
    (link
      ? `<p:cNvPr id="${shapeId}" name="${name}"${descr}>${link}</p:cNvPr>`
      : `<p:cNvPr id="${shapeId}" name="${name}"${descr}/>`) +
    `<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>` +
    `<p:nvPr/>` +
    `</p:nvPicPr>` +
    `<p:blipFill>` +
    (dimmed ? dimmedBlipXml(img.relId) : blipXml(img.relId, svgRelId)) +
    srcRect +
    `<a:stretch><a:fillRect/></a:stretch>` +
    `</p:blipFill>` +
    `<p:spPr>` +
    `<a:xfrm><a:off x="${left}" y="${top}"/>` +
    `<a:ext cx="${maxWidth}" cy="${maxHeight}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    `</p:spPr>` +
    `</p:pic>`
  );
}

/** An image layer, or the dimmed copy of its photo that a photo shown whole sits on. */
export interface PhotoLayer extends ImageLayer {
  dimmed?: boolean;
}

/**
 * The backdrop copy's blip. The player blurs and darkens that copy;
 * PowerPoint draws no blur from a file, so little contrast stands in for it.
 */
export function dimmedBlipXml(relId: string): string {
  return `<a:blip r:embed="${relId}"><a:lum bright="-60000" contrast="-70000"/></a:blip>`;
}

/**
 * How the player frames a cover photo in its layer's box, or null for a
 * picture it does not frame. A blurred layer is atmosphere, not a photo.
 */
export function photoFraming(
  layer: ImageLayer,
  size: { width: number; height: number } | null,
): ImageFraming | null {
  const { fit, blur, focus, src } = layer.content;
  if (fit !== 'cover' || blur || isSvgImageSource(src)) return null;
  const box = resolveLayerRect(layer.position, 1920, 1080);
  return resolveImageFraming({
    sourceAspect: size ? size.width / size.height : undefined,
    box,
    focus,
    // The slide's main picture, as the player judges it.
    dominant: box.width >= 1920 * 0.7 && box.height >= 1080 * 0.7,
  });
}

/**
 * A slide's layers with each photo the player shows whole written as the two
 * pictures it draws: a dimmed copy that fills the box, and the photo over it.
 */
export function withWholePhotos(
  layers: readonly Layer[],
  images: Map<string, ArrayBuffer> | undefined,
): Layer[] {
  return layers.flatMap((layer): Layer[] => {
    const data = layer.type === 'image' ? images?.get(layer.content.src) : undefined;
    if (layer.type !== 'image' || !data) return [layer];
    const framing = photoFraming(layer, readImageDimensions(data));
    if (framing?.mode !== 'whole') return [layer];
    const box = resolveLayerRect(layer.position, 1920, 1080);
    const { x, y, width, height } = framing.picture;
    const backdrop: PhotoLayer = {
      ...layer,
      id: `${layer.id}-backdrop`,
      content: { ...layer.content, alt: '' },
      dimmed: true,
    };
    return [
      backdrop,
      {
        ...layer,
        content: { ...layer.content, fit: 'contain' },
        position: { x: box.x + x, y: box.y + y, width, height },
      },
    ];
  });
}

/**
 * Where a picture of `size` pixels sits in a layer's `box`, as the player
 * draws it: `cover` fills the box and trims what overflows, about `position`
 * (a `srcRect`); `contain` — the default — shows the whole picture inside the
 * box; `fill` stretches it.
 */
export function fitPicture(
  box: EmuRect,
  size: { width: number; height: number } | null,
  fit: 'cover' | 'contain' | 'fill' | undefined,
  /** CSS `object-position`, as fractions. */
  position: ImageFocus = { x: 0.5, y: 0.5 },
): { rect: EmuRect; srcRect: string } {
  if (!size || size.width <= 0 || size.height <= 0 || fit === 'fill' || box.height <= 0)
    return { rect: box, srcRect: '' };
  if (fit !== 'cover') return { rect: fitCentered(box, size.width, size.height), srcRect: '' };
  const image = size.width / size.height;
  const frame = box.width / box.height;
  if (Math.abs(image - frame) < 0.001) return { rect: box, srcRect: '' };
  // The share of the overflowing axis trimmed from its two sides, in 1/1000 %.
  const trim = (image > frame ? 1 - frame / image : 1 - image / frame) * 100000;
  const before = Math.round(trim * (image > frame ? position.x : position.y));
  const after = Math.round(trim * (1 - (image > frame ? position.x : position.y)));
  return {
    rect: box,
    srcRect:
      image > frame
        ? `<a:srcRect l="${before}" r="${after}"/>`
        : `<a:srcRect t="${before}" b="${after}"/>`,
  };
}

/** Space between pictures that share an area: 0.1 inch. */
const PICTURE_GAP = 91440;

/**
 * Where several whole pictures sit in one `area`, row by row, in the number
 * of columns that shows them largest.
 */
export function fitPictures(
  area: EmuRect,
  sizes: ReadonlyArray<{ width: number; height: number } | null>,
): EmuRect[] {
  let best: EmuRect[] = [];
  let bestShown = 0;
  for (let columns = 1; columns <= sizes.length; columns++) {
    const rows = Math.ceil(sizes.length / columns);
    const share = (length: number, count: number) =>
      Math.max(1, Math.floor((length - PICTURE_GAP * (count - 1)) / count));
    const width = share(area.width, columns);
    const height = share(area.height, rows);
    const rects = sizes.map((size, index) => {
      const x = area.x + (index % columns) * (width + PICTURE_GAP);
      const y = area.y + Math.floor(index / columns) * (height + PICTURE_GAP);
      return fitPicture({ x, y, width, height }, size, 'contain').rect;
    });
    const shown = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0);
    if (shown > bestShown) {
      best = rects;
      bestShown = shown;
    }
  }
  return best;
}

/** The largest `width × height`-shaped box inside `area`, centered. */
function fitCentered(area: EmuRect, width: number, height: number): EmuRect {
  const scale = Math.min(area.width / width, area.height / height);
  const fitted = { width: Math.round(width * scale), height: Math.round(height * scale) };
  return {
    x: area.x + Math.round((area.width - fitted.width) / 2),
    y: area.y + Math.round((area.height - fitted.height) / 2),
    ...fitted,
  };
}

function arrayBufferOf(data: ArrayBuffer | Uint8Array): ArrayBuffer {
  return data instanceof Uint8Array
    ? (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
    : data;
}

function usablePicture(picture: HostPicture | undefined): picture is HostPicture {
  return !!picture && picture.width > 0 && picture.height > 0;
}

/** A Mermaid diagram's `accTitle`, for a picture's name; "Diagram" without one. */
function mermaidTitle(source: string): string {
  return /^\s*accTitle\s*:\s*(.+?)\s*$/mu.exec(source)?.[1] ?? 'Diagram';
}

/**
 * A Mermaid layer as the host's picture of it, fitted inside the layer's
 * area; null when the host supplied none (the caller shows the source).
 */
export function mermaidPictureShapes(
  layer: MermaidLayer,
  area: EmuRect,
  ctx: PictureSlideContext,
): string[] | null {
  const picture = ctx.diagramImages?.get(layer.content.source.trim());
  if (!usablePicture(picture)) return null;
  const alt = mermaidTitle(layer.content.source);
  const relId = ctx.addImage('diagram.png', arrayBufferOf(picture.data), alt);
  const rect = fitCentered(area, picture.width, picture.height);
  return [
    buildImageShape({ relId, alt }, ctx.allocShapeId(), rect.x, rect.y, rect.width, rect.height),
  ];
}

/**
 * An SVG island as vector art with its PNG fallback, fitted inside the
 * layer's area; null when the source is not an island or no fallback PNG
 * could be made (the caller shows a placeholder).
 */
export function svgIslandPictureShapes(
  layer: SvgLayer,
  area: EmuRect,
  ctx: PictureSlideContext,
): string[] | null {
  const image = svgIslandImage(layer.content.source, { color: layer.content.color });
  if (!image) return null;
  return svgPictureShapes(image, layer.content.source, area, ctx, layer.content.alt ?? image.alt);
}

/**
 * An image layer showing an attached `.svg`: the same vector picture with a
 * PNG fallback, fitted inside the layer's area (stretched for `fill`); null
 * when the file was not supplied or is not a usable SVG.
 */
export function svgImagePictureShapes(
  layer: ImageLayer,
  area: EmuRect,
  ctx: PictureSlideContext,
): string[] | null {
  const data = ctx.images?.get(layer.content.src);
  const image = data ? svgImageFromBytes(data) : null;
  if (!data || !image) return null;
  const alt = layer.content.alt || image.alt;
  return svgPictureShapes(
    image,
    svgSourceFromBytes(data),
    area,
    ctx,
    alt,
    layer.content.fit === 'fill',
  );
}

/** The SVG part over its PNG fallback (host rendering of `source`, else a stand-in). */
function svgPictureShapes(
  image: SvgIslandImage,
  source: string,
  area: EmuRect,
  ctx: PictureSlideContext,
  alt: string,
  stretch = false,
): string[] | null {
  const hostPicture = ctx.diagramImages?.get(source.trim());
  const fallback = usablePicture(hostPicture)
    ? arrayBufferOf(hostPicture.data)
    : ctx.svgIslandPosters?.svgIslandPosterPng(image.width / image.height)?.data;
  if (!fallback) return null;
  const relId = ctx.addImage('svg-island.png', fallback, alt);
  const svgRelId = ctx.addImage('svg-island.svg', image.data, alt);
  const rect = stretch ? area : fitCentered(area, image.width, image.height);
  return [
    buildImageShape(
      { relId, alt },
      ctx.allocShapeId(),
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      null,
      svgRelId,
    ),
  ];
}
