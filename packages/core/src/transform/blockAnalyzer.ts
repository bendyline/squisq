/**
 * Block Analyzer
 *
 * Walks Doc blocks, extracts plain text from their markdown contents,
 * and runs the content extractor on each block to identify stats, dates,
 * quotes, etc. that can be promoted to visual template blocks.
 */

import type { Block } from '../schemas/Doc.js';
import type { MarkdownBlockNode } from '../markdown/types.js';
import type { ExtractedElement, ExtractionOptions } from '../generate/contentExtractor.js';
import type { TransformImage } from './types.js';
import { extractContent } from '../generate/contentExtractor.js';
import { extractPlainText } from '../markdown/utils.js';
import { extractImages } from '../doc/templateInputs.js';
import { isAccessoryBlock } from '../doc/accessoryBlocks.js';
import { hasTemplate } from '../doc/templates/index.js';
import { isContainerTemplate } from '../doc/templates/templateNames.js';

/** An image found in a block's markdown contents. */
export interface BlockImage {
  /** Image URL (relative or absolute). */
  src: string;
  /** Alt text. */
  alt: string;
  /** Index of the source block in the analyzed array. */
  sourceBlockIndex: number;
}

/** A block enriched with extraction analysis. */
export interface AnalyzedBlock {
  /** The original block. */
  block: Block;
  /** Plain text extracted from the block's contents. */
  plainText: string;
  /** Content extractions found in the block's text. */
  extractions: ExtractedElement[];
  /** Whether this block has child blocks. */
  hasChildren: boolean;
  /** Word count of the block's body text. */
  bodyWordCount: number;
  /** Images found in this block's markdown contents. */
  images: BlockImage[];
}

/** Content nodes the extractors read. Everything else is not a sentence. */
const PROSE_NODE_TYPES = new Set(['paragraph', 'blockquote', 'heading']);

/**
 * The text of a block's contents, and the same text with every non-prose node -- a
 * list, table, code block -- blanked to spaces: same length and offsets, so positions
 * index both, but nothing there can be read as a sentence. Unmasked, a list's items and
 * a table's cells run together and read as one fact ("First item Second item A B").
 */
function readContents(contents: MarkdownBlockNode[]): { text: string; prose: string } {
  const texts = contents.map((node) => extractPlainText(node));
  return {
    text: texts.join('\n'),
    prose: texts
      .map((text, i) => (PROSE_NODE_TYPES.has(contents[i].type) ? text : text.replace(/\S/g, ' ')))
      .join('\n'),
  };
}

/**
 * Extract images from a block's markdown contents: `![alt](url)` and the
 * raw HTML `<img>` the WYSIWYG editor writes for a resized image.
 */
function extractBlockImages(block: Block, blockIndex: number): BlockImage[] {
  return extractImages(block.contents).map(({ src, alt }) => ({
    src,
    alt,
    sourceBlockIndex: blockIndex,
  }));
}

/**
 * Collect all unique images from all blocks in a Doc.
 * Returns them as TransformImages for use in the transform pipeline.
 */
export function extractDocImages(blocks: Block[]): TransformImage[] {
  const seen = new Set<string>();
  const images: TransformImage[] = [];

  function walk(blockList: Block[]): void {
    for (const block of blockList) {
      // Side information (a slide summary, a study card) is never content.
      if (isAccessoryBlock(block)) continue;
      for (const img of extractImages(block.contents)) {
        if (!seen.has(img.src)) {
          seen.add(img.src);
          images.push({ src: img.src, alt: img.alt });
        }
      }
      if (block.children) {
        walk(block.children);
      }
    }
  }

  walk(blocks);
  return images;
}

/**
 * True for a block that draws its sub-headings itself: a container (a diagram's
 * shapes) or a custom template. It is kept or left out as a whole. Any other
 * block's sub-headings are sections of their own.
 */
export function drawsOwnChildren(block: Block): boolean {
  return (
    !!block.template &&
    !!block.children?.length &&
    (isContainerTemplate(block.template) || !hasTemplate(block.template))
  );
}

/**
 * Every section of a nested block tree, in document order. A block's
 * `contents` end at the next heading, so a parent and its children never
 * repeat each other's text.
 */
function collectSections(blocks: Block[]): Block[] {
  return blocks.flatMap((block) =>
    block.children && !drawsOwnChildren(block)
      ? [block, ...collectSections(block.children)]
      : [block],
  );
}

/**
 * Analyze all blocks in a Doc, extracting text and running content extraction.
 *
 * @param blocks - The Doc's block array (may be nested via children).
 * @param options - Extraction options (minConfidence, types filter).
 * @returns Analyzed blocks with extractions, in flattened order.
 */
export function analyzeBlocks(blocks: Block[], options?: ExtractionOptions): AnalyzedBlock[] {
  return analyzeFlatBlocks(collectSections(blocks), options);
}

/** Internal flat analysis for compact modes, which retain every heading's own scope. */
export function analyzeFlatBlocks(flat: Block[], options?: ExtractionOptions): AnalyzedBlock[] {
  const results: AnalyzedBlock[] = [];

  for (const block of flat) {
    const { text, prose } = block.contents?.length
      ? readContents(block.contents)
      : { text: block.title ?? '', prose: block.title ?? '' };
    const bodyWordCount = text.split(/\s+/).filter((w) => w.length > 0).length;
    const extraction = extractContent(prose, options);

    const images = extractBlockImages(block, results.length);

    results.push({
      block,
      plainText: text,
      extractions: extraction.elements,
      hasChildren: !!(block.children && block.children.length > 0),
      bodyWordCount,
      images,
    });
  }

  return results;
}
