/**
 * The text that an element shows, and the way between places in that text and
 * places in the document. A quote is found in the text, and a selection is
 * read from it, so both see the same words.
 */

import { quotableRange, type TextRange } from '@bendyline/squisq/markdown';

/** Controls, and what is not read out: a copy button is not part of the text. */
const LEFT_OUT = 'script, style, button, input, select, textarea, [aria-hidden="true"]';

const PARAGRAPHS = new Set(
  'address article aside blockquote details div dl figure footer h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul'.split(
    ' ',
  ),
);
const LINES = new Set(['br', 'caption', 'dd', 'dt', 'figcaption', 'li', 'summary', 'tr']);
const CELLS = new Set(['td', 'th']);

/** What can stand between two texts, the least first. */
const GAPS = ['', ' ', '\n', '\n\n'] as const;

/** The gap around an element, as its place in `GAPS`. */
function gapAround({ localName: tag }: Element): number {
  return PARAGRAPHS.has(tag) ? 3 : LINES.has(tag) ? 2 : CELLS.has(tag) ? 1 : 0;
}

export interface ShownText {
  /** The words, with a blank line between paragraphs. */
  readonly text: string;
  /** The place of a range of `text` in the document. */
  rangeOf(range: TextRange): Range | null;
  /** The place in `text` of a point in the document, also of one outside the element. */
  offsetOf(node: Node, offset: number): number;
}

export function shownText(root: Element): ShownText {
  const pieces: { node: Text; start: number }[] = [];
  let text = '';
  let gap = 0;
  const walk = (parent: Node) => {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const node = child as Text;
        // The line breaks between the elements of written HTML.
        if (!node.data.trim() && (gap || !text)) continue;
        if (text) text += GAPS[gap];
        gap = 0;
        pieces.push({ node, start: text.length });
        text += node.data;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const element = child as Element;
        if (element.matches(LEFT_OUT)) continue;
        gap = Math.max(gap, gapAround(element));
        walk(element);
        gap = Math.max(gap, gapAround(element));
      }
    }
  };
  walk(root);

  /** The piece that holds the character at `offset`. */
  const pieceAt = (offset: number) => {
    let low = 0;
    let high = pieces.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (pieces[middle]!.start <= offset) low = middle;
      else high = middle - 1;
    }
    return pieces[low];
  };

  return {
    text,
    rangeOf({ start, end }) {
      const first = pieceAt(start);
      const last = pieceAt(end - 1);
      if (!first || !last || end <= start) return null;
      const range = root.ownerDocument.createRange();
      range.setStart(first.node, Math.min(start - first.start, first.node.data.length));
      range.setEnd(last.node, Math.min(end - last.start, last.node.data.length));
      return range;
    },
    offsetOf(node, offset) {
      const own = pieces.find((piece) => piece.node === node);
      if (own) return own.start + offset;
      const point = root.ownerDocument.createRange();
      point.setStart(node, offset);
      // The first piece that comes after it.
      const next = pieces.find((piece) => point.comparePoint(piece.node, 0) >= 0);
      return next?.start ?? text.length;
    },
  };
}

/**
 * What the person selected in `root`, as a passage to quote: whole words, and
 * enough of them to find it again (`quotableRange`). `null` when nothing is
 * selected there.
 */
export function selectedQuote(
  root: Element,
  selection: Selection | null = root.ownerDocument.getSelection(),
): string | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!range.intersectsNode(root)) return null;
  const shown = shownText(root);
  const quote = quotableRange(shown.text, {
    start: shown.offsetOf(range.startContainer, range.startOffset),
    end: shown.offsetOf(range.endContainer, range.endOffset),
  });
  return quote && shown.text.slice(quote.start, quote.end);
}
