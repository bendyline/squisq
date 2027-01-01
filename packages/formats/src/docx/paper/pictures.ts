/** The pictures of a paged document: their sizes for the layout, their parts for the file. */

import { isSvgIslandLang, svgSourceFromBytes, type MarkdownNode } from '@bendyline/squisq/markdown';
import { readImageDimensions } from '../../shared/images.js';
import {
  isSvgImageEntry,
  svgImageFromBytes,
  svgIslandImage,
  type SvgIslandImage,
} from '../../shared/svgIslands.js';
import type { DocxExportOptions } from '../export.js';
import { pictureRun } from '../picture.js';
import { buildWordSvgIslandRun } from '../svgIsland.js';

const EMU = 12700;

type Source =
  | { data: ArrayBuffer | Uint8Array; contentType: string; width: number; height: number }
  | { svg: SvgIslandImage; source: string; width: number; height: number };

export interface PictureFiles {
  /** Adds a picture to the file and returns how the current part refers to it. */
  add(data: ArrayBuffer | Uint8Array, contentType: string): string;
  nextDrawing(): number;
}

export class WordPictures {
  private readonly sources = new Map<string, Source>();
  private posters: typeof import('../../shared/svgIslandPoster.js') | null = null;

  /** Find every picture that is there to draw, a `svg` fence under `svg:` and its source. */
  static async load(
    nodes: readonly MarkdownNode[],
    options: Pick<DocxExportOptions, 'images' | 'svgIslandFallbacks'>,
    ink: string,
  ): Promise<WordPictures> {
    const pictures = new WordPictures(options.svgIslandFallbacks);
    const visit = (node: MarkdownNode): void => {
      if (node.type === 'image') pictures.find(node.url, options.images?.get(node.url));
      else if (node.type === 'code' && isSvgIslandLang(node.lang)) {
        const source = node.value.trim();
        const svg = svgIslandImage(node.value, { color: `#${ink}` });
        if (svg) {
          const { width, height } = svg;
          pictures.sources.set(`svg:${source}`, { svg, source, width, height });
        }
      }
      if ('children' in node && Array.isArray(node.children)) {
        (node.children as MarkdownNode[]).forEach(visit);
      }
    };
    nodes.forEach(visit);
    if ([...pictures.sources.values()].some((source) => 'svg' in source)) {
      pictures.posters = await import('../../shared/svgIslandPoster.js');
    }
    return pictures;
  }

  private constructor(private readonly fallbacks: DocxExportOptions['svgIslandFallbacks']) {}

  private find(
    url: string,
    entry: NonNullable<DocxExportOptions['images']> extends Map<string, infer T>
      ? T | undefined
      : never,
  ): void {
    if (!entry || this.sources.has(url)) return;
    const given = entry.width && entry.height ? { width: entry.width, height: entry.height } : null;
    if (isSvgImageEntry(url, entry.contentType)) {
      const svg = svgImageFromBytes(entry.data);
      if (!svg) return;
      const { width, height } = given ?? svg;
      this.sources.set(url, { svg, source: svgSourceFromBytes(entry.data).trim(), width, height });
      return;
    }
    const size = given ?? readImageDimensions(entry.data);
    if (size) {
      const { data, contentType } = entry;
      this.sources.set(url, { data, contentType, width: size.width, height: size.height });
    }
  }

  /** What the layout needs: each picture's size in CSS pixels. */
  sizes(): Map<string, { data: Uint8Array; width: number; height: number }> {
    return new Map(
      [...this.sources].map(([url, { width, height }]) => [
        url,
        { data: new Uint8Array(), width, height },
      ]),
    );
  }

  /** A picture's run at this size in points. */
  run(
    url: string,
    size: { width: number; height: number },
    alt: string,
    files: PictureFiles,
  ): string {
    const source = this.sources.get(url);
    if (!source) return '';
    const cx = Math.max(1, Math.round(size.width * EMU));
    const cy = Math.max(1, Math.round(size.height * EMU));
    if (!('svg' in source)) {
      const relId = files.add(source.data, source.contentType);
      return pictureRun({
        relId,
        docPrId: files.nextDrawing(),
        cx,
        cy,
        name: alt || 'Picture',
        alt,
      });
    }
    const { svg } = source;
    const host = this.fallbacks?.get(source.source);
    const fallback =
      host && host.width > 0 && host.height > 0
        ? host.data
        : this.posters?.svgIslandPosterPng(svg.width / svg.height)?.data;
    if (!fallback) return '';
    return buildWordSvgIslandRun({
      pngRelId: files.add(fallback, 'image/png'),
      svgRelId: files.add(svg.data, 'image/svg+xml'),
      docPrId: files.nextDrawing(),
      width: svg.width,
      height: svg.height,
      alt: alt || svg.alt,
      size: { cx, cy },
    });
  }
}
