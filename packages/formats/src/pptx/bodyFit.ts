/**
 * How much room the body text of a semantic slide takes, and how far it must
 * shrink to stay in its box. PowerPoint only measures a text box when somebody
 * edits it, so the file has to say.
 */

import { averageCharEm, wrapByChars } from './textFit.js';

const EMU_PER_POINT = 12_700;
/** PowerPoint's own insets of a text box, both sides together. */
const INSET_X = 2 * 91_440;
const INSET_Y = 2 * 45_720;
const LINE_HEIGHT = 1.2;
/** Where a first-level paragraph starts, when it does not say. */
const DEFAULT_MARGIN = 228_600;
/** How far PowerPoint's own shrinking goes, and in which steps, in percent. */
const SMALLEST_SCALE = 25;
const SCALE_STEP = 2.5;

/** The font the paragraphs have where they name none; its size in hundredths of a point. */
export interface BodyFont {
  typeface: string;
  size: number;
}

/** PowerPoint's own space before a paragraph, in hundredths of a point; `level` counts from 1. */
export const spaceBefore = (level: number): number => (level === 1 ? 1000 : 500);

/** Estimated height in EMU of `a:p` elements in a box of `width`, with type and gaps at `scale`. */
export function bodyTextHeight(
  paragraphs: string,
  width: number,
  font: BodyFont,
  scale = 1,
): number {
  let points = 0;
  for (const [, paragraph] of paragraphs.matchAll(/<a:p>(.*?)<\/a:p>/gs)) {
    const runs = [...paragraph!.matchAll(/<a:rPr([^>]*)>.*?<a:t>([^<]*)<|<a:br\/>/gs)];
    const sizes = runs.map(([, attributes]) => Number(/ sz="(\d+)"/.exec(attributes ?? '')?.[1]));
    const size = (Math.max(...sizes.map((own) => own || font.size), 0) || font.size) / 100;
    const typeface = /typeface="([^"]+)"/.exec(paragraph!)?.[1] ?? font.typeface;
    const charWidth =
      size * scale * averageCharEm({ fontSize: size, fontFamily: typeface, color: '' });
    const margin = Number(/ marL="(\d+)"/.exec(paragraph!)?.[1] ?? DEFAULT_MARGIN);
    const columns = Math.floor((width - INSET_X - margin) / EMU_PER_POINT / charWidth);
    // An entity is one character.
    const text = runs.map(([, , run]) => run?.replace(/&\w+;/g, '&') ?? '\n').join('');
    const lines = text.split('\n').flatMap((line) => wrapByChars(line, columns)).length;
    points += lines * size * scale * LINE_HEIGHT;
    const spaces = [...paragraph!.matchAll(/<a:spcPts val="(\d+)"/g)].map(([, own]) => Number(own));
    if (!paragraph!.includes('<a:spcBef>')) {
      const level = Number(/ lvl="(\d)"/.exec(paragraph!)?.[1] ?? 0) + 1;
      spaces.push(spaceBefore(level) * scale);
    }
    points += spaces.reduce((sum, space) => sum + space, 0) / 100;
  }
  return Math.round(points * EMU_PER_POINT) + INSET_Y;
}

/** The largest scale, up to 1, at which these paragraphs fit in a box this size. */
export function bodyTextScale(
  paragraphs: string,
  box: { width: number; height: number },
  font: BodyFont,
): number {
  let percent = 100;
  while (
    percent > SMALLEST_SCALE &&
    bodyTextHeight(paragraphs, box.width, font, percent / 100) > box.height
  ) {
    percent -= SCALE_STEP;
  }
  return percent / 100;
}
