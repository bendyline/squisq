/**
 * Body templates — which template draws a body made of more than one part.
 *
 * `classifyListShape` says what one list is a picture of. This says it for
 * the rest: two titled lists are a comparison, several are columns, lines
 * that alternate are pairs, a short paragraph and one table, list, code
 * sample or quotation are a takeaway and its evidence, and an alert on its
 * own is a callout. It reads the bodies `doc/bodyShape.ts` takes apart and
 * grades each the way list shapes are graded: `strong` is applied
 * automatically, `weak` is only offered in the picker.
 *
 * Related: `recommend/listShape.ts`, `recommend/templates.ts`,
 * `doc/bodyShape.ts`.
 */

import {
  bodyTemplateKeepsAll,
  readAlertBody,
  readBodyGroups,
  readBodyPairs,
  readInsight,
  readKeyPoint,
  readLedList,
  type BodyShapeTemplate,
} from '../doc/bodyShape.js';
import { labelPair } from '../doc/templates/conceptItems.js';
import type { MarkdownBlockNode } from '../markdown/types.js';
import { saysContrast, type ListShape, type ListShapeResult } from './listShape.js';

export interface BodyTemplateResult {
  template: BodyShapeTemplate;
  /** `strong`: applied automatically. `weak`: offered, and left to a person. */
  confidence: 'strong' | 'weak';
  /** Inputs the template needs beyond the body's own (`mark: 'none'` between two sides). */
  inputs?: Record<string, unknown>;
  /** What the choice rests on, for a tooltip or a log. */
  reason: string;
}

/** What a body is read with. */
export interface ClassifyBodyOptions {
  /** The heading over the body. */
  heading?: string;
  /** What the body's list is a picture of, when the body is one list. */
  listShape?: ListShapeResult;
}

/**
 * Whether two titles are one phrase with one part changed: "Plan A" and
 * "Plan B", "Buying a house" and "Renting a house".
 */
function parallelTitles(a: string, b: string): boolean {
  const words = (text: string) => text.toLowerCase().split(/\s+/u).filter(Boolean);
  const [left, right] = [words(a), words(b)];
  if (left.length < 2 || left.length !== right.length) return false;
  return left[0] === right[0] || left[left.length - 1] === right[right.length - 1];
}

/**
 * List shapes that say how the items relate. Sub-items under a sequence or a
 * cycle belong to its stages, so the relationship wins over titled columns.
 */
const RELATED: ReadonlySet<ListShape> = new Set([
  'figures',
  'timeline',
  'sequence',
  'cycle',
  'nested',
  'hierarchy',
  'funnel',
  'overlap',
  'matrix',
]);

/** The most prose that reads as one point and its support. */
const KEY_POINT_MAX_WORDS = 90;

/**
 * The template that draws a whole body, or `undefined` when the body is one
 * list (`listShape` answers for it) or has no shape.
 */
export function classifyBody(
  contents: readonly MarkdownBlockNode[],
  { heading = '', listShape }: ClassifyBodyOptions = {},
): BodyTemplateResult | undefined {
  const graded = (
    template: BodyShapeTemplate,
    reason: string,
    inputs?: Record<string, unknown>,
  ): BodyTemplateResult => ({
    template,
    confidence: bodyTemplateKeepsAll(template, contents) ? 'strong' : 'weak',
    ...(inputs ? { inputs } : {}),
    reason,
  });

  const alert = readAlertBody(contents);
  if (alert) return graded('callout', `the section is one ${alert.kind}`);

  const pairs = readBodyPairs(contents);
  if (pairs)
    return graded(
      'pairs',
      pairs.leftLabel
        ? `lines alternate between ${pairs.leftLabel} and ${pairs.rightLabel}`
        : 'questions each followed by an answer',
    );

  if (listShape?.confidence === 'strong' && RELATED.has(listShape.shape)) return undefined;

  const grouped = readBodyGroups(contents);
  // One point under each title is a label and its detail, which cards draw.
  if (grouped?.groups.some((group) => group.points.length > 1)) {
    const [a, b, ...more] = grouped.groups.map((group) => group.title);
    if (more.length) return graded('groups', `${grouped.groups.length} titled lists`);
    // Two lists face each other; "vs" between them needs the author to have
    // set them against each other, in the heading or in how they are titled.
    const opposed =
      saysContrast(`${heading} ${grouped.lead}`) || !!labelPair(a!, b!) || parallelTitles(a!, b!);
    return opposed
      ? graded('compare', 'two lists set against each other')
      : graded('compare', 'two titled lists', { mark: 'none' });
  }

  // A short line and its list keep the list's own drawing.
  if (readLedList(contents)) return undefined;

  const insight = readInsight(contents);
  if (insight) return graded('insight', `a short takeaway and the ${insight.kind} that shows it`);

  const point = readKeyPoint(contents);
  const words = point ? `${point.point} ${point.support}`.split(/\s+/u).length : Infinity;
  if (point && words <= KEY_POINT_MAX_WORDS)
    return { template: 'keyPoint', confidence: 'weak', reason: 'one point and what supports it' };
  return undefined;
}
