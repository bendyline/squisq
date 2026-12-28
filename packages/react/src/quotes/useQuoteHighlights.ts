import { useEffect, useMemo, useState, type RefObject } from 'react';
import { findQuotes } from '@bendyline/squisq/markdown';
import { shownText } from './shownText.js';

/** The name of the highlight, for `::highlight(squisq-quote)` in a stylesheet. */
export const QUOTE_HIGHLIGHT_NAME = 'squisq-quote';

export interface QuoteHighlightOptions {
  /** Another name, so that a stylesheet can tell two kinds of quotes apart. */
  name?: string;
}

const isSamePlace = (a: Range | null | undefined, b: Range | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.startContainer === b.startContainer &&
    a.startOffset === b.startOffset &&
    a.endContainer === b.endContainer &&
    a.endOffset === b.endOffset);

/** Paint ranges until the returned function is called. All that share a name share a style. */
function paint(name: string, ranges: readonly Range[]): (() => void) | undefined {
  // Without the CSS Custom Highlight API the text only stays unmarked.
  const isSupported =
    typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && !!CSS.highlights;
  if (!isSupported || ranges.length === 0) return undefined;
  const { highlights } = CSS;
  const highlight = highlights.get(name) ?? new Highlight();
  highlights.set(name, highlight);
  for (const range of ranges) highlight.add(range);
  return () => {
    for (const range of ranges) highlight.delete(range);
    if (highlight.size === 0 && highlights.get(name) === highlight) highlights.delete(name);
  };
}

/**
 * Mark quotes in what an element shows, whatever drew it. The quotes are
 * painted through the CSS Custom Highlight API, so the element's content stays
 * as it is, and a quote can cross links and paragraphs.
 *
 * Returns where each quote is, in the order given: `null` for one that is not
 * there, or that is there more than once.
 */
export function useQuoteHighlights(
  root: RefObject<Element>,
  quotes: readonly string[],
  { name = QUOTE_HIGHLIGHT_NAME }: QuoteHighlightOptions = {},
): readonly (Range | null)[] {
  const [places, setPlaces] = useState<readonly (Range | null)[]>([]);
  // A new array with the same quotes is nothing new.
  const key = JSON.stringify(quotes);
  const wanted = useMemo(() => JSON.parse(key) as string[], [key]);

  useEffect(() => {
    const element = root.current;
    if (!element || wanted.length === 0) {
      setPlaces((before) => (before.length === 0 ? before : []));
      return;
    }
    const find = () => {
      const shown = shownText(element);
      const next = findQuotes(shown.text, wanted).map((range) => range && shown.rangeOf(range));
      setPlaces((before) =>
        before.length === next.length && next.every((place, at) => isSamePlace(before[at], place))
          ? before
          : next,
      );
    };
    find();
    // Code, diagrams and pages of a long text can arrive later.
    const observer = new MutationObserver(find);
    observer.observe(element, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [root, wanted]);

  useEffect(
    () =>
      paint(
        name,
        places.filter((place): place is Range => place !== null),
      ),
    [name, places],
  );
  return places;
}
