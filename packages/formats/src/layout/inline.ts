/**
 * The walk over inline Markdown, shared by the pages and the Word file: what
 * each piece of text looks like, and where links, notes and sources stand.
 */

import {
  isHtmlLineBreak,
  softBreaksAsSpaces,
  type MarkdownImage,
  type MarkdownInlineIcon,
  type MarkdownInlineNode,
  type MarkdownLink,
  type MarkdownTextDirective,
} from '@bendyline/squisq/markdown';
import { isPaperMark, type PaperStyle } from '@bendyline/squisq/doc';
import { stripHtmlTags } from '../shared/text.js';

/** How text looks. */
export interface Look {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  caps: boolean;
  font: string;
  size: number;
  /** Six hex digits. */
  color: string;
  /** Raised or lowered. */
  script: 'up' | 'down' | null;
  /** A web address, or the id of a heading. */
  link?: string;
  target?: string;
}

/** The look of a style's text. `ink` is the colour of a style that names none. */
export function lookOf(style: PaperStyle, ink: string): Look {
  return {
    bold: style.bold,
    italic: style.italic,
    underline: style.underline,
    strike: false,
    caps: style.caps,
    font: style.font,
    size: style.size,
    color: style.color ?? ink,
    script: null,
  };
}

/** The size of code among words, in the half points Word can store. */
export function codeSize(size: number): number {
  return Math.round(size * 0.9 * 2) / 2;
}

/** What takes the pieces. `inside` walks the nodes within one, in the look it is given. */
export interface InlineSink {
  text(value: string, look: Look): void;
  lineBreak(look: Look): void;
  link(node: MarkdownLink, look: Look, inside: (look: Look) => void): void;
  note(identifier: string, look: Look): void;
  cite(node: MarkdownTextDirective, look: Look, inside: (look: Look) => void): void;
  /** False when it leads nowhere, so that its own words are printed. */
  reference(node: MarkdownTextDirective, look: Look): boolean;
  image(node: MarkdownImage, look: Look): void;
  icon(node: MarkdownInlineIcon, look: Look): void;
}

/** A section or paragraph sign stays on the line of its number, as printers keep them. */
const withItsNumber = (text: string): string => text.replace(/([§¶])[ \t]+/g, '$1\u00a0');

/** Tags that change how the text after them looks, until they are closed. */
const TAG_LOOKS: Readonly<Record<string, Partial<Look>>> = {
  u: { underline: true },
  ins: { underline: true },
  b: { bold: true },
  strong: { bold: true },
  i: { italic: true },
  em: { italic: true },
  s: { strike: true },
  del: { strike: true },
  sup: { script: 'up' },
  sub: { script: 'down' },
};

export function walkInline(
  nodes: readonly MarkdownInlineNode[],
  look: Look,
  sink: InlineSink,
): void {
  const open: Array<{ tag: string; before: Look }> = [];
  let current = look;
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        sink.text(withItsNumber(softBreaksAsSpaces(node.value)), current);
        break;
      case 'strong':
        walkInline(node.children, { ...current, bold: true }, sink);
        break;
      case 'emphasis':
        // Within italic text, emphasis stands upright, as printers do it.
        walkInline(node.children, { ...current, italic: !current.italic }, sink);
        break;
      case 'delete':
        walkInline(node.children, { ...current, strike: true }, sink);
        break;
      case 'superscript':
        walkInline(node.children, { ...current, script: 'up' }, sink);
        break;
      case 'subscript':
        walkInline(node.children, { ...current, script: 'down' }, sink);
        break;
      case 'inlineCode':
      case 'inlineMath':
        sink.text(node.value, {
          ...current,
          font: 'mono',
          size: codeSize(current.size),
          caps: false,
        });
        break;
      case 'link':
        sink.link(node, current, (inner) => walkInline(node.children, inner, sink));
        break;
      case 'image':
        sink.image(node, current);
        break;
      case 'imageReference':
        sink.text(`[Image: ${node.alt || node.identifier}]`, { ...current, italic: true });
        break;
      case 'break':
        sink.lineBreak(current);
        break;
      case 'htmlInline': {
        if (isHtmlLineBreak(node.rawHtml)) {
          sink.lineBreak(current);
          break;
        }
        const tag = /^<(\/?)([a-z]+)[\s>/]/i.exec(node.rawHtml);
        const name = tag?.[2]?.toLowerCase() ?? '';
        if (TAG_LOOKS[name] && tag![1]) {
          const at = open.map((entry) => entry.tag).lastIndexOf(name);
          if (at >= 0) current = open.splice(at)[0]!.before;
        } else if (TAG_LOOKS[name]) {
          open.push({ tag: name, before: current });
          current = { ...current, ...TAG_LOOKS[name] };
        } else {
          sink.text(stripHtmlTags(node.rawHtml), current);
        }
        break;
      }
      case 'footnoteReference':
        sink.note(node.identifier, {
          ...current,
          script: 'up',
          bold: false,
          italic: false,
          underline: false,
        });
        break;
      case 'mention':
        sink.text(`@${node.displayName}`, current);
        break;
      case 'inlineIcon':
        sink.icon(node, current);
        break;
      case 'linkReference':
        walkInline(node.children, current, sink);
        break;
      case 'textDirective':
        if (isPaperMark(node, 'cite')) {
          sink.cite(node, current, (inner) => walkInline(node.children, inner, sink));
        } else if (isPaperMark(node, 'ref') && sink.reference(node, current)) {
          break;
        } else if (node.children.length > 0) walkInline(node.children, current, sink);
        else sink.text(`:${node.name}`, current);
        break;
      default:
        break;
    }
  }
}

/** The heading id a link within the document names, or null for any other address. */
export function linkFragment(url: string): string | null {
  if (!url.startsWith('#')) return null;
  try {
    return decodeURIComponent(url.slice(1));
  } catch {
    return url.slice(1);
  }
}
