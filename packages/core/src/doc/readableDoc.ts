/**
 * The document a summarized Doc reads as.
 *
 * A slide a transform makes from a passage keeps its words in template inputs
 * and has no `sourceHeading`, so `docToMarkdown` has nothing to write for it.
 * This projection gives such blocks a heading and a body, for the outputs that
 * are read as text: the editor's Document view, Word, PDF, EPUB and Markdown.
 */

import type { MarkdownBlockNode, MarkdownHeading, MarkdownParagraph } from '../markdown/types.js';
import type { Block, Doc } from '../schemas/Doc.js';
import { extractDocImages } from '../transform/blockAnalyzer.js';
import { withoutRepeatedVideos } from './repeatedVideos.js';

function textParagraph(value: string): MarkdownParagraph {
  return { type: 'paragraph', children: [{ type: 'text', value }] };
}

function textHeading(value: string, depth: 1 | 2 = 2): MarkdownHeading {
  return { type: 'heading', depth, children: [{ type: 'text', value }] };
}

function stringValue(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function stringList(record: Record<string, unknown>, key: string): string[] {
  const value = record[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && !!item.trim());
}

/** One side of a comparison, which is a `{ label, sublabel }` pair. */
function columnText(record: Record<string, unknown>, key: string): string {
  const side = (record[key] ?? {}) as Record<string, unknown>;
  return [stringValue(side, 'label'), stringValue(side, 'sublabel')].filter(Boolean).join(' — ');
}

interface ReadableBlockContent {
  title?: string;
  body: string[];
}

/** Extract the reader-facing copy carried by a programmatic template block. */
function readableTemplateContent(block: Block): ReadableBlockContent {
  const value = block as unknown as Record<string, unknown>;
  const template = stringValue(value, 'template');
  const explicitTitle = stringValue(value, 'title');

  switch (template) {
    case 'statHighlight':
      return {
        title: stringValue(value, 'stat') ?? explicitTitle,
        body: [stringValue(value, 'description')].filter(Boolean) as string[],
      };
    case 'factCard':
      return {
        title: stringValue(value, 'fact') ?? explicitTitle,
        body: [stringValue(value, 'explanation')].filter(Boolean) as string[],
      };
    case 'quote':
      return {
        title: stringValue(value, 'quote') ?? explicitTitle,
        body: [stringValue(value, 'attribution')].filter(Boolean) as string[],
      };
    case 'fullBleedQuote':
    case 'pullQuote':
      return {
        title: stringValue(value, 'text') ?? stringValue(value, 'quote') ?? explicitTitle,
        body: [stringValue(value, 'attribution')].filter(Boolean) as string[],
      };
    case 'dateEvent':
      return {
        title: stringValue(value, 'date') ?? explicitTitle,
        body: [stringValue(value, 'description')].filter(Boolean) as string[],
      };
    case 'definitionCard':
      return {
        title: stringValue(value, 'term') ?? explicitTitle,
        body: [stringValue(value, 'definition'), stringValue(value, 'origin')].filter(
          Boolean,
        ) as string[],
      };
    case 'twoColumn':
      return {
        title: stringValue(value, 'header') ?? explicitTitle ?? 'Comparison',
        body: [columnText(value, 'left'), columnText(value, 'right')].filter(Boolean),
      };
    case 'list':
      return {
        title: explicitTitle ?? 'Highlights',
        body: stringList(value, 'items'),
      };
    case 'imageWithCaption':
      return {
        title: stringValue(value, 'caption') ?? stringValue(value, 'imageAlt') ?? explicitTitle,
        body: [],
      };
    default:
      return {
        title: explicitTitle,
        body: [
          stringValue(value, 'body'),
          stringValue(value, 'description'),
          stringValue(value, 'text'),
        ].filter(Boolean) as string[],
      };
  }
}

/**
 * Templates a summary makes from one passage. The words are the template's own
 * inputs, and `contents` holds only the visuals of the section.
 */
const HIGHLIGHT_TEMPLATES: ReadonlySet<string> = new Set([
  'sectionHeader',
  'statHighlight',
  'factCard',
  'quote',
  'fullBleedQuote',
  'pullQuote',
  'dateEvent',
  'definitionCard',
  'twoColumn',
  'list',
]);

function hasAuthoredShape(block: Block): boolean {
  if (block.sourceHeading || block.standaloneAnnotation) return true;
  const isHighlight =
    block.summaryMode === 'brief' && HIGHLIGHT_TEMPLATES.has(block.template ?? '');
  return !isHighlight && !!block.contents && block.contents.length > 0;
}

function makeReadableBlock(block: Block): Block {
  const children = block.children?.map(makeReadableBlock);
  if (hasAuthoredShape(block)) {
    return children === block.children ? block : { ...block, children };
  }

  const readable = readableTemplateContent(block);
  return {
    ...block,
    // Without a template docToMarkdown writes a plain heading, not a slide's tag.
    template: undefined,
    sourceHeading: readable.title ? textHeading(readable.title) : undefined,
    contents: [...readable.body.map(textParagraph), ...(block.contents ?? [])],
    children,
  };
}

interface SlidePicture {
  src: string;
  alt?: string;
}

/**
 * The blocks with each picture that only a slide's template inputs name in the
 * body of the first block showing it, where a document format looks. `written`
 * holds the sources that are in a body already.
 */
function withSlidePictures(blocks: Block[], written: Set<string>): Block[] {
  return blocks.map((block) => {
    const { imageSrc, imageAlt, accentImage, backgroundImage } = block as Block & {
      imageSrc?: string;
      imageAlt?: string;
      accentImage?: SlidePicture;
      backgroundImage?: SlidePicture;
    };
    const own = imageSrc ? { src: imageSrc, alt: imageAlt } : undefined;
    const picture = own ?? accentImage ?? backgroundImage;
    if (!picture?.src || written.has(picture.src)) return block;
    written.add(picture.src);
    const image: MarkdownBlockNode = {
      type: 'paragraph',
      children: [{ type: 'image', url: picture.src, alt: picture.alt ?? '' }],
    };
    return { ...block, contents: [...(block.contents ?? []), image] };
  });
}

function documentTitle(doc: Doc): string | undefined {
  const cover = doc.startBlock?.title?.trim();
  if (cover) return cover;
  // `title: 2024` parses to a number; a list or a nested value is not a title.
  const title = doc.frontmatter?.title;
  const isText =
    typeof title === 'string' || typeof title === 'number' || typeof title === 'boolean';
  return isText ? String(title).trim() || undefined : undefined;
}

function hasLevelOneHeading(blocks: Block[]): boolean {
  return blocks.some(
    (block) =>
      block.sourceHeading?.depth === 1 ||
      (block.children ? hasLevelOneHeading(block.children) : false),
  );
}

/**
 * A copy of `doc` in which every block that only carries template inputs has a
 * heading and a body, under the document's title when no heading is level one.
 * A picture that only slides show is written once, in the first of them.
 * For writing out as text with `docToMarkdown`; the slides stay in `doc`.
 */
export function readableDoc(doc: Doc): Doc {
  const texts = withoutRepeatedVideos(doc.blocks).map(makeReadableBlock);
  const written = new Set(extractDocImages(texts).map((image) => image.src));
  const blocks = withSlidePictures(texts, written);
  const title = documentTitle(doc);
  if (!title || hasLevelOneHeading(blocks)) return { ...doc, blocks };
  const titleBlock: Block = {
    id: 'transform-document-title',
    startTime: 0,
    duration: 0,
    audioSegment: 0,
    sourceHeading: textHeading(title, 1),
    contents: [],
  };
  return { ...doc, blocks: [titleBlock, ...blocks] };
}
