/**
 * Paste gate: raw SVG markup (`<svg …>…</svg>`, optionally with an XML
 * prolog, as an editor's "Copy SVG" or a file's text produces) pasted into
 * the Write view becomes a ```svg fence — an SVG island — rather than a
 * paragraph of literal markup.
 */

import { parseSvgIsland } from '@bendyline/squisq/markdown';

const PROLOG_PART_RE = /^(?:<\?xml[^>]*>|<!--[\s\S]*?-->|<!doctype[^[>]*(?:\[[\s\S]*?\])?\s*>)\s*/i;

/**
 * A cheap prefilter before the sanitizer: starts like SVG, ends like SVG. The
 * parts around the element are cut off one at a time, because one pattern for
 * all of them takes exponential time on text that opens with many comments.
 */
function looksLikeSvg(text: string): boolean {
  let rest = text;
  for (let part = PROLOG_PART_RE.exec(rest); part; part = PROLOG_PART_RE.exec(rest)) {
    rest = rest.slice(part[0].length);
  }
  if (!/^<svg[\s>/]/i.test(rest)) return false;
  while (rest.endsWith('-->')) rest = rest.slice(0, rest.lastIndexOf('<!--')).trimEnd();
  return /(?:<\/svg\s*>|<svg[^>]*\/>)$/i.test(rest);
}

/** Whether pasted text is one SVG document that renders as an island. */
export function shouldPasteAsSvgFence(text: string): boolean {
  const trimmed = text.trim();
  return looksLikeSvg(trimmed) && parseSvgIsland(trimmed).ok;
}
