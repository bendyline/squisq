/**
 * Inline Markdown as spans: text with the face and size it is measured and
 * drawn in.
 */

import {
  sanitizeUrl,
  type MarkdownInlineNode,
  type MarkdownTextDirective,
} from '@bendyline/squisq/markdown';
import { fontAwesomeGlyph } from '../shared/fontAwesome.js';
import type { PaperFace, PaperFaces } from './faces.js';
import { linkFragment, walkInline, type Look } from './inline.js';

/** Raised and lowered text: its size, and how far it moves, as shares of the text around it. */
const SCRIPT_SCALE = 0.65;
const RAISE = 0.35;
const LOWER = -0.14;

export interface Span {
  text: string;
  face: PaperFace;
  size: number;
  color: string;
  /** Points above the baseline. */
  shift: number;
  underline?: boolean;
  strike?: boolean;
  link?: string;
  target?: string;
  /** The note this raised number belongs to. */
  note?: string;
  /** Sources cited at this place. */
  cites?: MarkdownTextDirective[];
  /** A line break the author asked for; `text` is empty. */
  lineBreak?: boolean;
}

/** What the walk needs to know about the document around the text. */
export interface SpanContext {
  faces: PaperFaces;
  ink: string;
  /** The look of links; without a colour or a line they look like the text around them. */
  link: { color: string | null; underline: boolean };
  noteNumber(identifier: string): number;
  /** The id of the heading a `#link` leads to, if there is one. */
  headingFor(target: string): string | undefined;
  /** What a `:ref` shows, and the heading it leads to. */
  reference(node: MarkdownTextDirective): { text: string; target?: string } | null;
}

/** Spans for inline nodes set in `look`. */
export function spansOf(
  nodes: readonly MarkdownInlineNode[],
  look: Look,
  context: SpanContext,
): Span[] {
  const spans: Span[] = [];
  const empty = (by: Look): Span => ({
    text: '',
    face: context.faces.face(by.font, by.bold, by.italic),
    size: by.size,
    color: by.color,
    shift: 0,
  });
  const push = (run: { text: string; face: PaperFace }, by: Look, note?: string): void => {
    spans.push({
      ...run,
      size: by.script ? by.size * SCRIPT_SCALE : by.size,
      color: by.color,
      shift: by.script === 'up' ? by.size * RAISE : by.script === 'down' ? by.size * LOWER : 0,
      ...(by.underline ? { underline: true } : {}),
      ...(by.strike ? { strike: true } : {}),
      ...(by.link ? { link: by.link } : {}),
      ...(by.target ? { target: by.target } : {}),
      ...(note === undefined ? {} : { note }),
    });
  };
  const text = (value: string, by: Look, note?: string): void => {
    if (!value) return;
    const shown = by.caps ? value.toLocaleUpperCase('en') : value;
    const face = context.faces.face(by.font, by.bold, by.italic);
    for (const run of context.faces.runs(shown, face)) push(run, by, note);
  };

  walkInline(nodes, look, {
    text,
    lineBreak: (by) => spans.push({ ...empty(by), lineBreak: true }),
    link: (node, by, inside) => {
      const fragment = linkFragment(node.url);
      const heading = fragment === null ? undefined : context.headingFor(fragment);
      if (heading) return inside({ ...by, target: heading });
      const link = fragment === null ? sanitizeUrl(node.url, 'link') : null;
      if (!link) return inside(by);
      inside({
        ...by,
        link,
        color: context.link.color ?? by.color,
        underline: by.underline || context.link.underline,
      });
    },
    note: (identifier, by) => text(String(context.noteNumber(identifier)), by, identifier),
    cite: (node, by, inside) => {
      const from = spans.length;
      inside(by);
      // A mark without words still cites its source here.
      if (spans.length === from) spans.push(empty(by));
      const first = spans[from]!;
      spans[from] = { ...first, cites: [...(first.cites ?? []), node] };
    },
    reference: (node, by) => {
      const reference = context.reference(node);
      if (!reference) return false;
      text(reference.text, { ...by, ...(reference.target ? { target: reference.target } : {}) });
      return true;
    },
    image: (node, by) =>
      text(node.alt ? `[Image: ${node.alt}]` : '[Image]', { ...by, italic: true }),
    icon: (node, by) => {
      const glyph = fontAwesomeGlyph(node.family, node.name);
      const face = context.faces.icon(node.family);
      if (glyph && face) push({ text: glyph, face }, by);
      else text(`{[${node.token}]}`, by);
    },
  });
  return spans;
}
