/**
 * Running headers and footers in an imported PDF.
 *
 * A PDF has no header or footer: a page's running head is text drawn at the
 * same place on every page. This finds it conservatively — a line counts only
 * when it sits in the top or bottom band of the page AND the same line (digits
 * aside) appears there on most pages of a document of three or more pages.
 * Such lines are taken out of the body and returned as `squisq-header` /
 * `squisq-footer` source: one-based folios become `{[page]}` and explicit
 * totals in “Page X of Y” become `{[pages]}`. Numbering that cannot be
 * represented stays in the body. Horizontal clusters become alignment zones.
 */

import {
  escapeHeaderFooterText,
  formatHeaderFooterSource,
  type HeaderFooterAlign,
} from '@bendyline/squisq/doc';

/** What the detector reads from an extracted text line. */
export interface RunningLineCandidate {
  /** 0-based page index. */
  page: number;
  /** Baseline y in PDF points, measured up from the page's bottom edge. */
  y: number;
  fontSize: number;
  items: Array<{ str: string; x: number; width: number }>;
  /** The page's size, when the reader reported it. */
  pageWidth?: number;
  pageHeight?: number;
}

export interface RunningHeaderFooter<T> {
  /** The lines that remain body text, in their original order. */
  body: T[];
  header?: string;
  footer?: string;
}

/**
 * Share of the page's height, from each edge, a running line may sit in: on
 * Letter, the outer 63pt — a half-inch header or footer, but not the body's
 * first or last line inside a one-inch margin.
 */
const BAND = 0.08;
/** At most this many lines per page, from each edge, are candidates. */
const MAX_LINES_PER_BAND = 2;
/** Fewer pages than this are not enough evidence. */
const MIN_PAGES = 3;
/** A line must recur on at least this share of the pages. */
const MIN_SHARE = 0.6;
/** Horizontal gap, in multiples of the font size, that separates two zones. */
const ZONE_GAP = 2.5;

const DIGITS = /\d+/g;

function lineText(line: RunningLineCandidate): string {
  return line.items
    .map((item) => item.str)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The line with its numbers blanked: what must match from page to page. */
function signature(line: RunningLineCandidate): string {
  return lineText(line).replace(DIGITS, '#');
}

/**
 * A varying number must match the one-based page index exactly. The page
 * field cannot preserve an offset or leading zeros, so leave those lines in
 * the body rather than replacing them with different numbers.
 */
function numbersFollowPage(occurrences: RunningLineCandidate[]): boolean {
  const runs = occurrences.map((line) => [...lineText(line).matchAll(DIGITS)].map((run) => run[0]));
  const count = runs[0]?.length ?? 0;
  for (let index = 0; index < count; index++) {
    const values = runs.map((values) => values[index]);
    if (new Set(values).size <= 1) continue;
    if (!occurrences.every((line, i) => values[i] === String(line.page + 1))) return false;
  }
  return true;
}

/** A page whose only text is this line has no body for it to run above or below. */
function hasOtherText(line: RunningLineCandidate, lines: RunningLineCandidate[]): boolean {
  return lines.some((other) => other !== line && other.page === line.page);
}

/** Clusters of items separated by a wide gap, left to right. */
function clusters(line: RunningLineCandidate): string[] {
  const items = [...line.items].sort((a, b) => a.x - b.x);
  const groups: string[][] = [];
  let lastEnd = -Infinity;
  for (const item of items) {
    if (item.x - lastEnd > line.fontSize * ZONE_GAP || groups.length === 0) groups.push([]);
    groups[groups.length - 1].push(item.str);
    lastEnd = Math.max(lastEnd, item.x + item.width);
  }
  return groups.map((group) => group.join(' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function clusterCenters(line: RunningLineCandidate): number[] {
  const items = [...line.items].sort((a, b) => a.x - b.x);
  const centers: Array<[number, number]> = [];
  let lastEnd = -Infinity;
  for (const item of items) {
    if (item.x - lastEnd > line.fontSize * ZONE_GAP || centers.length === 0) {
      centers.push([item.x, item.x + item.width]);
    } else {
      centers[centers.length - 1][1] = item.x + item.width;
    }
    lastEnd = Math.max(lastEnd, item.x + item.width);
  }
  return centers.map(([start, end]) => (start + end) / 2);
}

type PageSizes = Map<number, { width: number; height: number }>;

/**
 * Each page's size: as the reader reported it, else the text's own extent with
 * equal margins assumed (the right edge plus the left margin; the top line
 * plus the bottom one's height above the edge).
 */
function pageSizes(lines: RunningLineCandidate[]): PageSizes {
  const sizes: PageSizes = new Map();
  let [left, right, bottom, top] = [Infinity, 1, Infinity, 1];
  for (const line of lines) {
    bottom = Math.min(bottom, line.y);
    top = Math.max(top, line.y);
    for (const item of line.items) {
      left = Math.min(left, item.x);
      right = Math.max(right, item.x + item.width);
    }
  }
  const estimate = { width: right + Math.max(0, left), height: top + Math.max(0, bottom) };
  for (const line of lines) {
    if (sizes.has(line.page) && !(line.pageWidth && line.pageHeight)) continue;
    sizes.set(
      line.page,
      line.pageWidth && line.pageHeight
        ? { width: line.pageWidth, height: line.pageHeight }
        : estimate,
    );
  }
  return sizes;
}

/** Each page's candidate lines in one band, nearest the edge first. */
function bandLines<T extends RunningLineCandidate>(
  lines: T[],
  edge: 'top' | 'bottom',
  sizes: PageSizes,
): T[] {
  const byPage = new Map<number, T[]>();
  for (const line of lines) {
    const height = sizes.get(line.page)?.height ?? 1;
    const inBand = edge === 'top' ? line.y >= height * (1 - BAND) : line.y <= height * BAND;
    if (!inBand) continue;
    const list = byPage.get(line.page) ?? [];
    list.push(line);
    byPage.set(line.page, list);
  }
  const out: T[] = [];
  for (const list of byPage.values()) {
    list.sort((a, b) => (edge === 'top' ? b.y - a.y : a.y - b.y));
    out.push(...list.slice(0, MAX_LINES_PER_BAND));
  }
  return out;
}

/**
 * One zone's text as header/footer source. Recognize a total only after a
 * verified page field in an explicit “Page X of Y”; a matching number alone
 * might be an issue number, year, or other literal.
 */
function zoneSource(
  zoneIndex: number,
  occurrences: RunningLineCandidate[],
  pageCount: number,
): string {
  const representative = occurrences[0];
  const text = clusters(representative)[zoneIndex] ?? '';
  const runs = [...text.matchAll(DIGITS)];
  const peers = occurrences
    .map((line) => ({ line, zone: clusters(line)[zoneIndex] ?? '' }))
    .map(({ line, zone }) => ({
      page: line.page,
      values: [...zone.matchAll(DIGITS)].map((run) => run[0]),
    }))
    .filter((peer) => peer.values.length === runs.length);

  const pageFields = runs.map(
    (_run, index) =>
      new Set(peers.map((peer) => peer.values[index])).size > 1 &&
      peers.every((peer) => peer.values[index] === String(peer.page + 1)),
  );
  let source = '';
  let last = 0;
  runs.forEach((run, runIndex) => {
    const index = run.index ?? 0;
    source += escapeHeaderFooterText(text.slice(last, index));
    const previous = runs[runIndex - 1];
    const isPageTotal =
      previous !== undefined &&
      pageFields[runIndex - 1] &&
      /\bpage\s+$/i.test(text.slice(0, previous.index)) &&
      /^\s+of\s+$/i.test(text.slice((previous.index ?? 0) + previous[0].length, index)) &&
      peers.every((peer) => peer.values[runIndex] === String(pageCount));
    source += pageFields[runIndex] ? '{[page]}' : isPageTotal ? '{[pages]}' : run[0];
    last = index + run[0].length;
  });
  return source + escapeHeaderFooterText(text.slice(last));
}

function rowSource(
  occurrences: RunningLineCandidate[],
  pageCount: number,
  sizes: PageSizes,
): Partial<Record<HeaderFooterAlign, string>> {
  const representative = occurrences[0];
  const width = sizes.get(representative.page)?.width ?? 1;
  const row: Partial<Record<HeaderFooterAlign, string>> = {};
  clusterCenters(representative).forEach((center, zoneIndex) => {
    const align: HeaderFooterAlign =
      center < width / 3 ? 'left' : center > (width * 2) / 3 ? 'right' : 'center';
    const source = zoneSource(zoneIndex, occurrences, pageCount);
    row[align] = row[align] ? `${row[align]} ${source}` : source;
  });
  return row;
}

/** Take the running header and footer out of a document's lines. */
export function detectRunningHeaderFooter<T extends RunningLineCandidate>(
  lines: T[],
  pageCount: number,
): RunningHeaderFooter<T> {
  if (pageCount < MIN_PAGES) return { body: lines };
  const minPages = Math.max(MIN_PAGES, Math.ceil(pageCount * MIN_SHARE));
  const removed = new Set<T>();
  const result: RunningHeaderFooter<T> = { body: lines };
  const sizes = pageSizes(lines);

  for (const edge of ['top', 'bottom'] as const) {
    const bySignature = new Map<string, T[]>();
    const candidates = bandLines(lines, edge, sizes);
    for (const line of candidates) {
      const key = signature(line);
      if (!key) continue;
      const list = bySignature.get(key) ?? [];
      // One occurrence per page.
      if (!list.some((other) => other.page === line.page)) list.push(line);
      bySignature.set(key, list);
    }
    const running = [...bySignature.values()]
      .filter((occurrences) => occurrences.length >= minPages)
      .filter((occurrences) => numbersFollowPage(occurrences))
      .filter((occurrences) => occurrences.every((l) => hasOtherText(l, lines)))
      // Rows in reading order: as they stand on the page.
      .sort((a, b) => b[0].y - a[0].y);
    if (running.length === 0) continue;
    const source = formatHeaderFooterSource(
      running.map((occurrences) => rowSource(occurrences, pageCount, sizes)),
    );
    if (!source) continue;
    result[edge === 'top' ? 'header' : 'footer'] = source;
    for (const occurrences of running) {
      for (const line of occurrences) removed.add(line);
    }
  }

  return removed.size > 0
    ? { ...result, body: lines.filter((line) => !removed.has(line)) }
    : result;
}
