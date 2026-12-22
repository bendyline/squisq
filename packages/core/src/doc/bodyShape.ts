/**
 * Body shapes — what a section's body is made of, read as a whole.
 *
 * `classifyListShape` reads one list. Most sections hold more than one: a
 * line that introduces a list, two titled lists set against each other, a
 * run of questions and answers, a paragraph and the table that proves it.
 * This module is the one place those bodies are taken apart, so the
 * templates that draw them (`compare`, `groups`, `pairs`, `insight`,
 * `callout`), the automatic pick, the picker's suggestions and the page view
 * agree on what a body holds.
 *
 * Every reader returns `null` unless it accounts for the WHOLE body: a body
 * with a stray table or picture has no shape, and is shown as content. That
 * is what lets a caller draw the result without losing anything the author
 * wrote.
 *
 * Pure Markdown nodes in, plain data out.
 *
 * Related: `recommend/listShape.ts` (one list), `templateInputs.ts` (template
 * inputs from a body), `recommend/templates.ts` (which template a body gets).
 */

import { readAlert, type MarkdownAlert } from '../markdown/alerts.js';
import { isSvgIslandLang } from '../markdown/svgIsland.js';
import { findBlockVideoEmbed } from '../markdown/videoEmbed.js';
import type {
  MarkdownBlockNode,
  MarkdownInlineNode,
  MarkdownList,
  MarkdownListItem,
  MarkdownNode,
  MarkdownParagraph,
  MarkdownTable,
} from '../markdown/types.js';
import { extractPlainText, getChildren } from '../markdown/utils.js';
import {
  detectAsciiDiagram,
  isEligibleAsciiFenceLang,
  isExplicitDiagramLang,
} from './asciiDiagram/detect.js';
import {
  detectAsciiTimeline,
  isEligibleAsciiTimelineFenceLang,
  isExplicitTimelineLang,
} from './asciiTimeline/detect.js';
import { detectTree, isEligibleTreeFenceLang, isExplicitTreeLang } from './treeview/detect.js';

// ---- Shared readings -----------------------------------------------------

/** Words as one line: a soft-wrapped source line is not a line break. */
function flat(node: MarkdownNode): string {
  return extractPlainText(node).replace(/\s+/gu, ' ').trim();
}

/** Inline nodes that are more than words: a picture, a clip, raw markup. */
const MEDIA_INLINE = new Set(['image', 'imageReference', 'htmlInline']);

function holdsOnlyWords(node: MarkdownNode): boolean {
  return !MEDIA_INLINE.has(node.type) && getChildren(node).every(holdsOnlyWords);
}

/** A paragraph of words; one that is only a link to a hosted video is a player. */
function isWordsParagraph(node: MarkdownBlockNode | undefined): node is MarkdownParagraph {
  return (
    node?.type === 'paragraph' &&
    holdsOnlyWords(node) &&
    flat(node) !== '' &&
    findBlockVideoEmbed(node) === null
  );
}

/** The body without what is never drawn on a slide: notes and link targets. */
function drawnNodes(contents: readonly MarkdownBlockNode[] | undefined): MarkdownBlockNode[] {
  return (contents ?? []).filter(
    (node) => node.type !== 'footnoteDefinition' && node.type !== 'definition',
  );
}

const joined = (nodes: readonly MarkdownBlockNode[]) => nodes.map(flat).join(' ');

// ---- Lead line -----------------------------------------------------------

/** The longest line that sits under a headline; more than this is prose. */
export const LEAD_MAX_CHARACTERS = 170;

/** Inline nodes a line drawn as plain words would lose. */
const LOST_IN_PLAIN_WORDS = new Set([
  'link',
  'linkReference',
  'inlineCode',
  'inlineMath',
  'footnoteReference',
  'mention',
  'inlineIcon',
  'textDirective',
]);

function isPlainWords(node: MarkdownNode): boolean {
  return !LOST_IN_PLAIN_WORDS.has(node.type) && getChildren(node).every(isPlainWords);
}

/** A list whose every item is one run of words, with nothing beneath it. */
export function isFlatList(list: MarkdownList): boolean {
  return list.children.every(
    (item) => item.children.length === 1 && isWordsParagraph(item.children[0]),
  );
}

/** A body that is one list, with the short line that introduces it when there is one. */
export interface LedList {
  lead: string;
  list: MarkdownList;
}

/**
 * Read a body that is a list, or one short plain line and then a list. `null`
 * for anything else, a list followed by more prose included.
 */
export function readLedList(contents: readonly MarkdownBlockNode[] | undefined): LedList | null {
  const nodes = drawnNodes(contents);
  if (nodes.length === 1 && nodes[0]!.type === 'list') return { lead: '', list: nodes[0] };
  const [first, second] = nodes;
  if (nodes.length !== 2 || second!.type !== 'list' || !isWordsParagraph(first)) return null;
  const lead = flat(first);
  return lead.length <= LEAD_MAX_CHARACTERS && isPlainWords(first) ? { lead, list: second } : null;
}

// ---- Alert ---------------------------------------------------------------

/** The alert a body is, when it is one and nothing else. */
export function readAlertBody(
  contents: readonly MarkdownBlockNode[] | undefined,
): MarkdownAlert | null {
  const nodes = drawnNodes(contents);
  return nodes.length === 1 ? readAlert(nodes[0]!) : null;
}

// ---- Titled groups -------------------------------------------------------

/** One point of a group: its words, and the nodes they came from. */
export interface BodyPoint {
  text: string;
  markdown: MarkdownBlockNode[];
}

/** A titled list. */
export interface BodyGroup {
  title: string;
  points: BodyPoint[];
  ordered: boolean;
}

export interface BodyGroups {
  lead: string;
  groups: BodyGroup[];
  /** A closing line under the groups. */
  note: string;
}

/** The most titled lists one slide sets side by side. */
export const GROUPS_MAX = 5;
const GROUP_POINTS_MAX = 7;
const POINT_MAX_CHARACTERS = 180;
const GROUPS_MAX_CHARACTERS = 1100;
const TITLE_MAX_CHARACTERS = 64;
/** An unmarked line heads a list only when it is a few words. */
const BARE_TITLE_MAX_CHARACTERS = 40;

/** Whether everything in `nodes` is set bold or italic. */
function isEmphasized(nodes: readonly MarkdownInlineNode[]): boolean {
  const words = nodes.filter((node) => !(node.type === 'text' && !node.value.trim()));
  // `**Pros**:` ends its bold before the colon.
  const last = words[words.length - 1];
  const body = last?.type === 'text' && /^\s*:\s*$/u.test(last.value) ? words.slice(0, -1) : words;
  return (
    body.length > 0 && body.every((node) => node.type === 'strong' || node.type === 'emphasis')
  );
}

/** The line as the heading of what follows it, or `null` when it is prose. */
function titleOf(node: MarkdownBlockNode | undefined): string | null {
  if (!isWordsParagraph(node)) return null;
  const text = flat(node);
  const title = text.replace(/\s*:$/u, '');
  if (title.length > TITLE_MAX_CHARACTERS || /[.!?]\s/u.test(title)) return null;
  if (isEmphasized(node.children) || text.endsWith(':')) return title;
  return title.length <= BARE_TITLE_MAX_CHARACTERS && !/[.!?;,]$/u.test(title) ? title : null;
}

/** An item as one point: a single run of words, with nothing beneath it. */
function pointOf(item: MarkdownListItem): BodyPoint | null {
  if (typeof item.checked === 'boolean') return null;
  const text = flat(item);
  const words = item.children.length === 1 && isWordsParagraph(item.children[0]);
  return words && text.length <= POINT_MAX_CHARACTERS ? { text, markdown: item.children } : null;
}

function groupOf(title: string, list: MarkdownList): BodyGroup | null {
  const points = list.children.map(pointOf);
  if (!points.length || points.length > GROUP_POINTS_MAX || points.some((point) => !point))
    return null;
  return { title, points: points as BodyPoint[], ordered: list.ordered };
}

/** Whether the groups are few and short enough to set side by side. */
function holdsGroups(shape: BodyGroups): boolean {
  const { groups, lead, note } = shape;
  const characters = groups.reduce(
    (sum, group) => sum + group.points.reduce((n, point) => n + point.text.length, 0),
    0,
  );
  return (
    groups.length >= 2 &&
    groups.length <= GROUPS_MAX &&
    characters <= GROUPS_MAX_CHARACTERS &&
    lead.length <= LEAD_MAX_CHARACTERS &&
    note.length <= LEAD_MAX_CHARACTERS
  );
}

/** `**Pros**`, a list, `**Cons**`, a list: lists that each have a line of their own above them. */
function titledLists(nodes: readonly MarkdownBlockNode[]): BodyGroups | null {
  const firstList = nodes.findIndex((node) => node.type === 'list');
  if (firstList < 0) return null;
  // Two lists with nothing between them are two sides without names.
  if (nodes[firstList + 1]?.type === 'list') {
    const groups = [nodes[firstList]!, nodes[firstList + 1]!].map((node) =>
      groupOf('', node as MarkdownList),
    );
    const around = [...nodes.slice(0, firstList), ...nodes.slice(firstList + 2)];
    if (groups.some((group) => !group) || !around.every(isWordsParagraph)) return null;
    return {
      lead: joined(nodes.slice(0, firstList)),
      groups: groups as BodyGroup[],
      note: joined(nodes.slice(firstList + 2)),
    };
  }
  if (firstList === 0) return null;
  const before = nodes.slice(0, firstList - 1);
  if (!before.every(isWordsParagraph)) return null;
  const groups: BodyGroup[] = [];
  let at = firstList - 1;
  while (nodes[at + 1]?.type === 'list') {
    const title = titleOf(nodes[at]);
    const group = title ? groupOf(title, nodes[at + 1] as MarkdownList) : null;
    if (!group) return null;
    groups.push(group);
    at += 2;
  }
  const after = nodes.slice(at);
  return after.every(isWordsParagraph)
    ? { lead: joined(before), groups, note: joined(after) }
    : null;
}

/** A list whose every item has a list of its own: the item titles its points. */
function nestedLists(nodes: readonly MarkdownBlockNode[]): BodyGroups | null {
  const at = nodes.findIndex((node) => node.type === 'list');
  const list = nodes[at];
  if (list?.type !== 'list') return null;
  const before = nodes.slice(0, at);
  const after = nodes.slice(at + 1);
  if (![...before, ...after].every(isWordsParagraph)) return null;
  const groups = list.children.map((item) => {
    const [own, points, ...more] = item.children;
    if (typeof item.checked === 'boolean' || more.length || points?.type !== 'list') return null;
    if (!isWordsParagraph(own)) return null;
    const title = flat(own).replace(/\s*:$/u, '');
    return title.length <= TITLE_MAX_CHARACTERS ? groupOf(title, points) : null;
  });
  if (groups.some((group) => !group)) return null;
  return { lead: joined(before), groups: groups as BodyGroup[], note: joined(after) };
}

/**
 * Read a body of two to five titled lists, with an optional line before and
 * after them: `**Pros**` and a list then `**Cons**` and a list, or one list
 * whose items each hold a list. Two lists with no lines between them are two
 * untitled groups.
 */
export function readBodyGroups(
  contents: readonly MarkdownBlockNode[] | undefined,
): BodyGroups | null {
  const nodes = drawnNodes(contents);
  const shape = titledLists(nodes) ?? nestedLists(nodes);
  return shape && holdsGroups(shape) ? shape : null;
}

// ---- Pairs ---------------------------------------------------------------

/** One row: two things that answer each other. */
export interface BodyPair {
  left: string;
  right: string;
}

export interface BodyPairs {
  lead: string;
  /** What the left column holds ("Myth"); empty when the rows say it themselves. */
  leftLabel: string;
  rightLabel: string;
  pairs: BodyPair[];
}

export const PAIRS_MAX = 6;
const PAIR_SIDE_MAX_CHARACTERS = 220;

/** `Label: words`, the label a word or two. */
function labelled(text: string): { label: string; words: string } | null {
  const match = text.match(/^([\p{L}][\p{L}’' -]{0,22}?)\s*(?::|\s[—–-])\s+(\S.*)$/u);
  return match ? { label: match[1]!.trim(), words: match[2]!.trim() } : null;
}

/** Lines whose labels alternate (Myth, Fact, Myth, Fact) as rows of two. */
function alternatingLines(lines: readonly string[]): Omit<BodyPairs, 'lead'> | null {
  if (lines.length < 4 || lines.length % 2) return null;
  const read = lines.map(labelled);
  const [left, right] = read;
  if (!left || !right || left.label.toLowerCase() === right.label.toLowerCase()) return null;
  const alternates = read.every(
    (line, index) => line?.label.toLowerCase() === read[index % 2]!.label.toLowerCase(),
  );
  if (!alternates) return null;
  // "Q" and "A" mark which is which; as column headings they say nothing.
  const letters = /^q$/iu.test(left.label) && /^a$/iu.test(right.label);
  const pairs: BodyPair[] = [];
  for (let i = 0; i < read.length; i += 2)
    pairs.push({ left: read[i]!.words, right: read[i + 1]!.words });
  return { leftLabel: letters ? '' : left.label, rightLabel: letters ? '' : right.label, pairs };
}

/** `**Question?**` then its answer, as a paragraph of its own or on the same line. */
function questionParagraphs(nodes: readonly MarkdownBlockNode[]): BodyPair[] | null {
  const pairs: BodyPair[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (!isWordsParagraph(node)) return null;
    if (isEmphasized(node.children) && flat(node).endsWith('?')) {
      const answer = nodes[i + 1];
      if (!isWordsParagraph(answer) || isEmphasized(answer.children)) return null;
      pairs.push({ left: flat(node), right: flat(answer) });
      i += 1;
      continue;
    }
    const [question, ...answer] = node.children;
    if (question?.type !== 'strong' || !flat(question).endsWith('?')) return null;
    const words = answer
      .map((child) => extractPlainText(child))
      .join('')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!words) return null;
    pairs.push({ left: flat(question), right: words });
  }
  return pairs;
}

/** A list of questions, each with its one answer beneath it. */
function questionList(list: MarkdownList): BodyPair[] | null {
  const pairs = list.children.map((item): BodyPair | null => {
    const [question, answer, ...more] = item.children;
    if (more.length || !isWordsParagraph(question) || !flat(question).endsWith('?')) return null;
    if (isWordsParagraph(answer)) return { left: flat(question), right: flat(answer) };
    const only =
      answer?.type === 'list' && answer.children.length === 1 && pointOf(answer.children[0]!);
    return only ? { left: flat(question), right: only.text } : null;
  });
  return pairs.every(Boolean) ? (pairs as BodyPair[]) : null;
}

function holdsPairs(shape: BodyPairs): boolean {
  return (
    shape.pairs.length >= 2 &&
    shape.pairs.length <= PAIRS_MAX &&
    shape.lead.length <= LEAD_MAX_CHARACTERS &&
    shape.pairs.every(
      ({ left, right }) =>
        left.length <= PAIR_SIDE_MAX_CHARACTERS && right.length <= PAIR_SIDE_MAX_CHARACTERS,
    )
  );
}

/**
 * Read a body of two to six pairs: items or paragraphs whose labels alternate
 * (Myth / Fact, Problem / Solution, Q / A), or questions each followed by an
 * answer. One pair is not a table of them: two items labelled as opposites
 * are a comparison (`classifyListShape`).
 */
export function readBodyPairs(
  contents: readonly MarkdownBlockNode[] | undefined,
): BodyPairs | null {
  const nodes = drawnNodes(contents);
  const read = (from: number): BodyPairs | null => {
    const lead = joined(nodes.slice(0, from));
    const rest = nodes.slice(from);
    if (rest.length === 1 && rest[0]!.type === 'list') {
      const points = rest[0].children.map(pointOf);
      const rows = points.every(Boolean)
        ? alternatingLines(points.map((point) => point!.text))
        : null;
      if (rows) return { lead, ...rows };
      const answered = questionList(rest[0]);
      return answered && { lead, leftLabel: '', rightLabel: '', pairs: answered };
    }
    if (!rest.every(isWordsParagraph)) return null;
    const rows = alternatingLines(rest.map(flat));
    if (rows) return { lead, ...rows };
    const answered = questionParagraphs(rest);
    return answered && { lead, leftLabel: '', rightLabel: '', pairs: answered };
  };
  const shape = read(0) ?? (isWordsParagraph(nodes[0]) ? read(1) : null);
  return shape && holdsPairs(shape) ? shape : null;
}

/**
 * The rows of a table with exactly two columns, for an author who asked for
 * pairs: its header names the sides.
 */
export function readTablePairs(
  contents: readonly MarkdownBlockNode[] | undefined,
): BodyPairs | null {
  const nodes = drawnNodes(contents);
  const table = nodes.find((node): node is MarkdownTable => node.type === 'table');
  const [header, ...rows] = table?.children ?? [];
  if (!header || header.children.length !== 2 || !rows.length) return null;
  const cells = (row: MarkdownTable['children'][number]) => row.children.map(flat);
  const [leftLabel = '', rightLabel = ''] = cells(header);
  return {
    lead: joined(nodes.filter(isWordsParagraph)).slice(0, LEAD_MAX_CHARACTERS),
    leftLabel,
    rightLabel,
    pairs: rows.map((row) => {
      const [left = '', right = ''] = cells(row);
      return { left, right };
    }),
  };
}

// ---- Insight -------------------------------------------------------------

export type EvidenceKind = 'table' | 'list' | 'code' | 'quote';

/** A takeaway in prose and the one thing that shows it. */
export interface BodyInsight {
  /** The prose before the evidence, or after it when nothing comes before. */
  takeaway: MarkdownParagraph[];
  /** Prose after the evidence, when there is prose before it too. */
  after: MarkdownParagraph[];
  evidence: MarkdownBlockNode;
  kind: EvidenceKind;
  words: number;
}

/** The most prose that reads as a takeaway beside its evidence. */
export const INSIGHT_MAX_WORDS = 60;
const CODE_MAX_LINES = 16;
const CODE_MAX_COLUMNS = 64;
const TABLE_MAX_ROWS = 8;
const TABLE_MAX_COLUMNS = 5;
const TABLE_MAX_CHARACTERS = 520;
const EVIDENCE_LIST_MAX_ITEMS = 7;
const EVIDENCE_LIST_MAX_CHARACTERS = 520;
const EVIDENCE_QUOTE_MAX_CHARACTERS = 360;

/** A fence whose language makes it a picture (a diagram, a tree, an SVG), not a code sample. */
const isPictureLang = (lang: string | null | undefined) =>
  lang?.trim().toLowerCase() === 'mermaid' ||
  isSvgIslandLang(lang) ||
  isExplicitDiagramLang(lang) ||
  isExplicitTreeLang(lang) ||
  isExplicitTimelineLang(lang);

/**
 * Languages people paste as a sample to read. A fence in any other language
 * may be a widget the host app draws, so it is not taken for one unasked.
 */
const CODE_LANGS: ReadonlySet<string> = new Set(
  (
    'bash sh shell zsh fish console terminal powershell ps1 bat cmd text txt plain ' +
    'js jsx javascript mjs cjs ts tsx typescript json jsonc json5 yaml yml toml ini env ' +
    'html xml css scss less sass vue svelte md markdown mdx graphql sql prisma ' +
    'c h cpp c++ cs csharp java kotlin kt swift go golang rust rs zig py python rb ruby php ' +
    'perl lua r julia scala dart elixir erlang haskell hs clojure ocaml fsharp objc ' +
    'dockerfile docker makefile cmake nix hcl terraform proto diff patch http regex latex tex'
  ).split(' '),
);
const isCodeLang = (lang: string | null | undefined): boolean =>
  !lang?.trim() || CODE_LANGS.has(lang.trim().toLowerCase());

function evidenceKind(node: MarkdownBlockNode): EvidenceKind | null {
  switch (node.type) {
    case 'table':
    case 'list':
      return node.type;
    case 'code':
      return isPictureLang(node.lang) ? null : 'code';
    case 'blockquote':
      return node.alert ? null : 'quote';
    default:
      return null;
  }
}

/** Whether the evidence stays readable in a little over half the frame. */
function fitsBeside(node: MarkdownBlockNode): boolean {
  switch (node.type) {
    case 'table': {
      const columns = Math.max(0, ...node.children.map((row) => row.children.length));
      return (
        columns >= 2 &&
        columns <= TABLE_MAX_COLUMNS &&
        node.children.length - 1 >= 1 &&
        node.children.length - 1 <= TABLE_MAX_ROWS &&
        flat(node).length <= TABLE_MAX_CHARACTERS
      );
    }
    case 'code': {
      const lines = node.value.replace(/\n+$/u, '').split('\n');
      return (
        lines.length <= CODE_MAX_LINES && lines.every((line) => line.length <= CODE_MAX_COLUMNS)
      );
    }
    case 'list': {
      let items = 0;
      const count = (current: MarkdownNode): void => {
        if (current.type === 'listItem') items += 1;
        getChildren(current).forEach(count);
      };
      count(node);
      return items <= EVIDENCE_LIST_MAX_ITEMS && flat(node).length <= EVIDENCE_LIST_MAX_CHARACTERS;
    }
    default:
      return flat(node).length <= EVIDENCE_QUOTE_MAX_CHARACTERS;
  }
}

/**
 * Read a body that is prose around one table, list, code sample or
 * quotation. `null` when there is no prose, more than one block to show, or
 * anything a side panel cannot hold. `limit: false` drops the size limits,
 * for an author who asked for the layout by name.
 */
export function readInsight(
  contents: readonly MarkdownBlockNode[] | undefined,
  options: { limit?: boolean } = {},
): BodyInsight | null {
  const limit = options.limit !== false;
  const nodes = drawnNodes(contents);
  const at = nodes.findIndex((node) => node.type !== 'paragraph');
  const evidence = nodes[at];
  const kind = evidence && evidenceKind(evidence);
  if (!evidence || !kind) return null;
  const before = nodes.slice(0, at);
  const after = nodes.slice(at + 1);
  if (![...before, ...after].every(isWordsParagraph) || nodes.length < 2) return null;
  if (kind === 'list' && !getChildren(evidence).every(holdsOnlyWords)) return null;
  const words = joined([...before, ...after])
    .split(/\s+/u)
    .filter(Boolean).length;
  if (limit && (words > INSIGHT_MAX_WORDS || !fitsBeside(evidence))) return null;
  const takeaway = (before.length ? before : after) as MarkdownParagraph[];
  return {
    takeaway,
    after: before.length ? (after as MarkdownParagraph[]) : [],
    evidence,
    kind,
    words,
  };
}

// ---- What a drawing keeps -------------------------------------------------

/** Templates whose inputs are read from a whole body rather than one list. */
export type BodyShapeTemplate = 'callout' | 'compare' | 'groups' | 'pairs' | 'insight' | 'keyPoint';

/** An alert's words, one line per paragraph and item. */
export function alertText(alert: MarkdownAlert): string {
  return alert.children
    .flatMap((node) => extractPlainText(node).split('\n'))
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** The most an alert says when it is given a slide of its own. */
const CALLOUT_MAX_CHARACTERS = 420;

/** Art in an untagged fence that Squisq would draw rather than print. */
function isDrawnArt(node: MarkdownBlockNode): boolean {
  if (node.type !== 'code') return false;
  const { lang, value } = node;
  return (
    (isEligibleAsciiFenceLang(lang) && detectAsciiDiagram(value).isDiagram) ||
    (isEligibleAsciiTimelineFenceLang(lang) && detectAsciiTimeline(value).isTimeline) ||
    (isEligibleTreeFenceLang(lang) && detectTree(value).isTree)
  );
}

/**
 * Whether a body template draws everything this body says. Its points,
 * takeaways and code keep their markup; its titles, lead lines, pairs, table
 * cells and quotations are set as plain words, so a link or a code word
 * there has to stay on a `content` slide. An automatic pick requires this.
 */
export function bodyTemplateKeepsAll(
  template: BodyShapeTemplate,
  contents: readonly MarkdownBlockNode[] | undefined,
): boolean {
  const nodes = drawnNodes(contents);
  const plainProse = () => nodes.every((node) => node.type !== 'paragraph' || isPlainWords(node));
  switch (template) {
    case 'callout': {
      const alert = readAlertBody(contents);
      return (
        !!alert &&
        alert.children.length > 0 &&
        alert.children.every(
          (node) => isWordsParagraph(node) || (node.type === 'list' && holdsOnlyWords(node)),
        ) &&
        alertText(alert).length <= CALLOUT_MAX_CHARACTERS
      );
    }
    case 'compare':
    case 'groups': {
      const shape = readBodyGroups(contents);
      const count = shape?.groups.length ?? 0;
      if (template === 'compare' ? count !== 2 : count < 2) return false;
      // A nested list's own items are its titles.
      const titles = nodes.flatMap((node) =>
        node.type === 'list' ? node.children.map((item) => item.children[0]) : [],
      );
      const nested = nodes.filter((node) => node.type === 'list').length === 1;
      return plainProse() && (!nested || titles.every((node) => !!node && isPlainWords(node)));
    }
    case 'pairs':
      return !!readBodyPairs(contents) && nodes.every(isPlainWords);
    case 'insight': {
      const shape = readInsight(contents);
      if (!shape || isDrawnArt(shape.evidence)) return false;
      if (shape.evidence.type === 'code') return isCodeLang(shape.evidence.lang);
      if (shape.kind === 'table') return isPlainWords(shape.evidence);
      if (shape.kind === 'quote')
        return (
          isPlainWords(shape.evidence) &&
          getChildren(shape.evidence).every((c) => c.type === 'paragraph')
        );
      return true;
    }
    case 'keyPoint':
      return !!readKeyPoint(contents);
  }
}

// ---- Key point -----------------------------------------------------------

export interface KeyPoint {
  /** The sentence the section makes. */
  point: string;
  /** Everything else, in order, one paragraph per line. */
  support: string;
  /** The support as the nodes it came from, with its links and emphasis. */
  supportMarkdown: MarkdownParagraph[];
}

const KEY_POINT_MAX_CHARACTERS = 190;

/** A sentence and what follows it; an abbreviation or a decimal does not end one. */
const FIRST_SENTENCE =
  /^(.+?(?<!\b(?:e\.g|i\.e|vs|etc|Mr|Ms|Mrs|Dr|No|St|approx|fig))[.!?…]["”’)]?)\s+(?=["“‘(]?[\p{Lu}\d])/su;

const textOf = (nodes: readonly MarkdownInlineNode[]) =>
  nodes.map((node) => extractPlainText(node)).join('');

/** `nodes` without their first `count` characters; a node cut through keeps only plain words. */
function dropCharacters(nodes: readonly MarkdownInlineNode[], count: number): MarkdownInlineNode[] {
  const rest: MarkdownInlineNode[] = [];
  let left = count;
  for (const node of nodes) {
    const words = extractPlainText(node);
    if (left >= words.length) left -= words.length;
    else {
      rest.push(left > 0 ? { type: 'text', value: words.slice(left) } : node);
      left = 0;
    }
  }
  const [first] = rest;
  if (first?.type === 'text') rest[0] = { ...first, value: first.value.trimStart() };
  return rest;
}

/** The point, and the paragraphs that support it with empty ones left out. */
function keyPointOf(point: string, support: readonly MarkdownInlineNode[][]): KeyPoint | null {
  const supportMarkdown = support
    .filter((children) => textOf(children).trim())
    .map((children): MarkdownParagraph => ({ type: 'paragraph', children }));
  return supportMarkdown.length && point.length <= KEY_POINT_MAX_CHARACTERS
    ? { point, support: supportMarkdown.map(flat).join('\n'), supportMarkdown }
    : null;
}

/**
 * Read a body of prose as one point and what supports it: the sentence set
 * bold when there is one, otherwise the opening sentence. `null` when the
 * body is not all prose, or has nothing beyond the point.
 */
export function readKeyPoint(contents: readonly MarkdownBlockNode[] | undefined): KeyPoint | null {
  const nodes = drawnNodes(contents);
  if (!nodes.length || !nodes.every(isWordsParagraph)) return null;
  const paragraphs = nodes.map((node) => node.children);
  // A bold sentence says which one matters; a bold word is only emphasis.
  for (const [index, children] of paragraphs.entries()) {
    const at = children.findIndex(
      (child) => child.type === 'strong' && flat(child).split(' ').length >= 4,
    );
    if (at < 0) continue;
    const point = flat(children[at]!);
    const head = children.slice(0, at);
    const tail = children.slice(at + 1);
    // Only a whole sentence lifts out cleanly; half of one leaves a hole.
    const before = textOf(head).trim();
    const after = textOf(tail).trim();
    if (before && !/[.!?…:]["”’)]?$/u.test(before)) continue;
    if (after && !/[.!?…]["”’)]?$/u.test(point) && !/^[.!?]/u.test(after)) continue;
    const stop = textOf(tail).match(/^\s*[.!?]\s*/u)?.[0].length ?? 0;
    const own = [...head, ...(stop ? dropCharacters(tail, stop) : tail)];
    const found = keyPointOf(point, [
      ...paragraphs.slice(0, index),
      own,
      ...paragraphs.slice(index + 1),
    ]);
    if (found) return found;
  }
  const [opening, ...rest] = paragraphs;
  const text = textOf(opening!);
  const sentence = text.match(FIRST_SENTENCE)?.[1] ?? text;
  return keyPointOf(sentence.replace(/\s+/gu, ' ').trim(), [
    dropCharacters(opening!, sentence.length),
    ...rest,
  ]);
}
