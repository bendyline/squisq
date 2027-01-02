/**
 * What a Word file draws in the margins of its pages: numbers for the lines,
 * and rules. They are kept in headers and footers, as a frame or text box with
 * a number in each paragraph, and as shapes.
 */

import type { PageSetup, PaperRule, PaperRules } from '@bendyline/squisq/doc';
import { findDescendants, getElementTextContent } from './dom.js';
import { wordChild, wordChildren, wordValue } from './paper/template.js';

/** Fewer numbers than this are no numbered page. */
const FEWEST_NUMBERS = 5;
const EMU = 12700;

export interface MarginMarks {
  /** The paragraphs the numbers stand in. */
  numbers: { count: number; paragraphs: Element[] } | null;
  rules: Partial<PaperRules>;
}

/** The page a header is on, as far as shapes are placed by it. */
export type MarginPage = Pick<PageSetup, 'width' | 'height' | 'margins'>;

/** Take the numbers and rules out of a header or footer, so that its words are left. */
export function takeMarginMarks(root: Element, page: MarginPage): MarginMarks {
  const numbers = takeNumbers(root);
  return { numbers, rules: takeRules(root, page) };
}

function takeNumbers(root: Element): MarginMarks['numbers'] {
  const boxes = findDescendants(root, 'txbxContent');
  for (const holder of [...boxes, ...findDescendants(root, 'tc'), root]) {
    const paragraphs = wordChildren(holder, 'p');
    const found = countUp(paragraphs, holder !== root);
    if (!found) continue;
    if (holder === root)
      for (const paragraph of found.paragraphs) paragraph.parentNode?.removeChild(paragraph);
    else {
      const run = around(holder, 'r', root);
      if (run) run.parentNode?.removeChild(run);
      else for (const paragraph of found.paragraphs) paragraph.parentNode?.removeChild(paragraph);
    }
    return found;
  }
  return null;
}

/** Paragraphs that say 1, 2, 3 and so on, with nothing else between them. */
function countUp(paragraphs: readonly Element[], isAlone: boolean): MarginMarks['numbers'] {
  let count = 0;
  const found: Element[] = [];
  for (const paragraph of paragraphs) {
    const lines = getElementTextContent(paragraph)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0 && (count > 0 || isAlone)) continue;
    if (lines.length > 0 && lines.every((line, index) => line === String(count + index + 1))) {
      count += lines.length;
      found.push(paragraph);
      continue;
    }
    if (isAlone) return null;
    if (count >= FEWEST_NUMBERS) break;
    count = 0;
    found.length = 0;
  }
  return count >= FEWEST_NUMBERS ? { count, paragraphs: found } : null;
}

function takeRules(root: Element, page: MarginPage): Partial<PaperRules> {
  const counts: Record<keyof PaperRules, number> = { left: 0, right: 0, header: 0, footer: 0 };
  const shapes = [...findDescendants(root, 'drawing'), ...findDescendants(root, 'pict')];
  for (const shape of shapes) {
    // The same line is often there twice, for newer and for older versions of Word.
    if (around(shape, 'Fallback', root)) continue;
    const line = shape.localName === 'drawing' ? drawnLine(shape, page) : vectorLine(shape, page);
    if (!line) continue;
    const isUpright = line.width < line.height;
    const side = isUpright
      ? line.x < page.width / 2
        ? 'left'
        : 'right'
      : line.y < page.height / 2
        ? 'header'
        : 'footer';
    counts[side]++;
    const whole = around(shape, 'AlternateContent', root) ?? shape;
    whole.parentNode?.removeChild(whole);
  }
  const rules: Partial<PaperRules> = {};
  for (const [side, count] of Object.entries(counts) as Array<[keyof PaperRules, number]>) {
    if (count > 0) rules[side] = count > 1 ? 'double' : 'single';
  }
  return { ...borderRules(root), ...rules };
}

/** A border above a footer, or under a header, is a rule too. */
function borderRules(root: Element): Partial<PaperRules> {
  const isHeader = root.localName === 'hdr';
  const paragraphs = wordChildren(root, 'p');
  const edge = isHeader ? paragraphs[paragraphs.length - 1] : paragraphs[0];
  const borders = wordChild(wordChild(edge, 'pPr'), 'pBdr');
  const rule = borderRule(wordChild(borders, isHeader ? 'bottom' : 'top'));
  return rule === 'none' ? {} : { [isHeader ? 'header' : 'footer']: rule };
}

export function borderRule(border: Element | undefined): PaperRule {
  const value = wordValue(border);
  if (!value || value === 'nil' || value === 'none') return 'none';
  return value === 'double' ? 'double' : 'single';
}

/** The rules a section draws around its pages. */
export function pageBorderRules(section: Element | undefined): Partial<PaperRules> {
  const borders = wordChild(section, 'pgBorders');
  const rules: Partial<PaperRules> = {};
  for (const side of ['left', 'right'] as const) {
    const rule = borderRule(wordChild(borders, side));
    if (rule !== 'none') rules[side] = rule;
  }
  return rules;
}

interface Line {
  x: number;
  y: number;
  width: number;
  height: number;
}

function drawnLine(drawing: Element, page: MarginPage): Line | null {
  const [anchor] = findDescendants(drawing, 'anchor');
  const [shape] = findDescendants(drawing, 'prstGeom');
  const [extent] = findDescendants(drawing, 'extent');
  if (
    !anchor ||
    !extent ||
    !/^(line|straightConnector1)$/.test(shape?.getAttribute('prst') ?? '')
  ) {
    return null;
  }
  const place = (name: 'positionH' | 'positionV'): number => {
    const [position] = findDescendants(anchor, name);
    const offset = position && findDescendants(position, 'posOffset')[0];
    const from = position?.getAttribute('relativeFrom') ?? '';
    const own = Number(offset?.textContent ?? 0) / EMU;
    if (/^(page|leftMargin|topMargin)$/.test(from)) return own;
    if (from === 'rightMargin') return own + page.width - page.margins.right;
    if (from === 'bottomMargin') return own + page.height - page.margins.bottom;
    return own + (name === 'positionH' ? page.margins.left : page.margins.top);
  };
  return {
    x: place('positionH'),
    y: place('positionV'),
    width: Math.abs(Number(extent.getAttribute('cx')) / EMU),
    height: Math.abs(Number(extent.getAttribute('cy')) / EMU),
  };
}

const UNITS: Readonly<Record<string, number>> = {
  pt: 1,
  in: 72,
  cm: 72 / 2.54,
  mm: 72 / 25.4,
  px: 0.75,
};

function vectorLine(picture: Element, page: MarginPage): Line | null {
  const line = Array.from(picture.children).find((child) => child.localName === 'line');
  if (!line) return null;
  const pair = (name: string): number[] =>
    (line.getAttribute(name) ?? '0,0').split(',').map((part) => {
      const match = /^\s*(-?[\d.]+)\s*(pt|in|cm|mm|px)?/.exec(part);
      return match ? Number(match[1]) * (UNITS[match[2] ?? 'px'] ?? 1) : 0;
    });
  const [x1 = 0, y1 = 0] = pair('from');
  const [x2 = 0, y2 = 0] = pair('to');
  const style = line.getAttribute('style') ?? '';
  const isOnPage = (axis: string): boolean =>
    new RegExp(`mso-position-${axis}-relative:\\s*page`).test(style);
  return {
    x: Math.min(x1, x2) + (isOnPage('horizontal') ? 0 : page.margins.left),
    y: Math.min(y1, y2) + (isOnPage('vertical') ? 0 : page.margins.top),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

function around(element: Element, name: string, root: Element): Element | null {
  for (let at = element.parentNode; at && at !== root; at = at.parentNode) {
    if ((at as Element).localName === name) return at as Element;
  }
  return null;
}
