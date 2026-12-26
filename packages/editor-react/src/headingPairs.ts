/**
 * Which heading of the Write view is which heading of the parsed source. The
 * two do not always count alike: the Write view shows an empty or indented
 * `##` as text, and the heading inside a `:::note` as one of the document.
 */

import { extractPlainText } from '@bendyline/squisq/markdown';
import type { MarkdownHeading } from '@bendyline/squisq/markdown';
import { pairLines } from './sourcePreservation';

/** A heading's level and words, which both sides know. */
export function headingKey(level: number, text: string): string {
  return `${level} ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()}`;
}

export function parsedHeadingKey(heading: MarkdownHeading): string {
  return headingKey(heading.depth, extractPlainText(heading));
}

/** For each heading of `from`, its place in `to`, or -1 when it is not there. */
export function pairHeadings(from: readonly string[], to: readonly string[]): number[] {
  const places = Array.from(pairLines(from, to));
  // The source is parsed a moment after it is typed. As many headings on both
  // sides of a gap are therefore the same ones, one with newer words.
  let start = 0;
  let startTo = 0;
  for (let i = 0; i <= from.length; i++) {
    const endTo = i < from.length ? places[i]! : to.length;
    if (endTo < 0) continue;
    if (i - start === endTo - startTo) {
      for (let k = start; k < i; k++) places[k] = startTo + k - start;
    }
    start = i + 1;
    startTo = endTo + 1;
  }
  return places;
}
