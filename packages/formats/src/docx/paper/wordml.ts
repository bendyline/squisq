/**
 * The pieces of WordprocessingML a paged document is written with. Word drops
 * or refuses children that are out of order, so their order is kept here and
 * nowhere else.
 */

import { escapeXml } from '../../ooxml/xmlUtils.js';
import type { Look } from '../../layout/inline.js';
import { wordFontName } from '../../layout/faces.js';
import { pointsToTwips } from '../styles.js';

export const twips = pointsToTwips;

export interface ParagraphSpacing {
  before?: number;
  after?: number;
  /** Points for exactly that height, or as tall as what stands in the line. */
  line?: number | 'auto';
}

export interface ParagraphProps {
  /** A style id. */
  style?: string;
  keepNext?: boolean;
  keepLines?: boolean;
  pageBreakBefore?: boolean;
  frame?: string;
  widowControl?: boolean;
  /** List numbering; `id` 0 takes the style's numbering away. */
  numbering?: { level: number; id: number };
  borders?: string;
  tabs?: string;
  spacing?: ParagraphSpacing;
  indent?: { left?: number; right?: number; firstLine?: number };
  align?: 'left' | 'center' | 'right' | 'both';
  outlineLevel?: number;
  /** Run properties of the paragraph mark. */
  mark?: string;
  /** The section this paragraph ends. */
  section?: string;
}

const onOff = (name: string, value: boolean | undefined): string =>
  value === undefined ? '' : value ? `<w:${name}/>` : `<w:${name} w:val="0"/>`;

export function paragraphProps(props: ParagraphProps): string {
  const { spacing, indent, numbering } = props;
  const parts = [
    props.style ? `<w:pStyle w:val="${escapeXml(props.style)}"/>` : '',
    onOff('keepNext', props.keepNext),
    onOff('keepLines', props.keepLines),
    onOff('pageBreakBefore', props.pageBreakBefore),
    props.frame ?? '',
    onOff('widowControl', props.widowControl),
    numbering
      ? `<w:numPr><w:ilvl w:val="${numbering.level}"/><w:numId w:val="${numbering.id}"/></w:numPr>`
      : '',
    props.borders ? `<w:pBdr>${props.borders}</w:pBdr>` : '',
    props.tabs ? `<w:tabs>${props.tabs}</w:tabs>` : '',
    spacing ? spacingXml(spacing) : '',
    indent ? indentXml(indent) : '',
    props.align ? `<w:jc w:val="${props.align}"/>` : '',
    props.outlineLevel === undefined ? '' : `<w:outlineLvl w:val="${props.outlineLevel}"/>`,
    props.mark ? `<w:rPr>${props.mark}</w:rPr>` : '',
    props.section ?? '',
  ].join('');
  return parts ? `<w:pPr>${parts}</w:pPr>` : '';
}

function spacingXml({ before, after, line }: ParagraphSpacing): string {
  const attributes = [
    before === undefined ? '' : ` w:before="${twips(before)}"`,
    after === undefined ? '' : ` w:after="${twips(after)}"`,
    line === undefined
      ? ''
      : line === 'auto'
        ? ' w:line="240" w:lineRule="auto"'
        : ` w:line="${twips(line)}" w:lineRule="exact"`,
  ].join('');
  return attributes ? `<w:spacing${attributes}/>` : '';
}

function indentXml({ left, right, firstLine }: NonNullable<ParagraphProps['indent']>): string {
  const attributes = [
    left === undefined ? '' : ` w:left="${twips(left)}"`,
    right === undefined ? '' : ` w:right="${twips(right)}"`,
    firstLine === undefined
      ? ''
      : firstLine < 0
        ? ` w:hanging="${twips(-firstLine)}"`
        : ` w:firstLine="${twips(firstLine)}"`,
  ].join('');
  return attributes ? `<w:ind${attributes}/>` : '';
}

/** What `look` asks for beyond `base`, which the paragraph's style already gives. */
export function runProps(look: Look, base: Look | null, style?: string): string {
  const differs = (key: keyof Look): boolean => base === null || look[key] !== base[key];
  const font = escapeXml(wordFontName(look.font));
  const toggle = (name: string, key: 'bold' | 'italic' | 'caps' | 'strike'): string =>
    base === null ? (look[key] ? `<w:${name}/>` : '') : differs(key) ? onOff(name, look[key]) : '';
  return [
    style ? `<w:rStyle w:val="${style}"/>` : '',
    differs('font')
      ? `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>`
      : '',
    toggle('b', 'bold'),
    toggle('i', 'italic'),
    toggle('caps', 'caps'),
    toggle('strike', 'strike'),
    differs('color') && (base !== null || look.color !== '000000')
      ? `<w:color w:val="${look.color}"/>`
      : '',
    differs('size')
      ? `<w:sz w:val="${Math.round(look.size * 2)}"/><w:szCs w:val="${Math.round(look.size * 2)}"/>`
      : '',
    differs('underline')
      ? look.underline
        ? '<w:u w:val="single"/>'
        : base === null
          ? ''
          : '<w:u w:val="none"/>'
      : '',
    look.script === null || (base !== null && look.script === base.script)
      ? ''
      : `<w:vertAlign w:val="${look.script === 'up' ? 'superscript' : 'subscript'}"/>`,
  ].join('');
}

export function run(text: string, props = ''): string {
  if (!text) return '';
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  // A tab is an element of its own; in text it is only a space.
  const inside = text
    .split('\t')
    .map((part) => (part ? `<w:t xml:space="preserve">${escapeXml(part)}</w:t>` : ''))
    .join('<w:tab/>');
  return `<w:r>${rPr}${inside}</w:r>`;
}

/** A field: its instruction, and what it shows until Word works it out again. */
export function field(instruction: string, shown: string, props = ''): string {
  return fieldStart(instruction, props) + shown + fieldEnd(props);
}

export function fieldStart(instruction: string, props = ''): string {
  return fieldBegin(props) + instructionRun(instruction, props) + fieldMark('separate', props);
}

export function fieldBegin(props = ''): string {
  return fieldMark('begin', props);
}

export function fieldEnd(props = ''): string {
  return fieldMark('end', props);
}

export function instructionRun(text: string, props = ''): string {
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  return `<w:r>${rPr}<w:instrText xml:space="preserve">${escapeXml(text)}</w:instrText></w:r>`;
}

function fieldMark(type: 'begin' | 'separate' | 'end', props: string): string {
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  return `<w:r>${rPr}<w:fldChar w:fldCharType="${type}"/></w:r>`;
}

export function border(side: string, thickness: number, color = 'auto'): string {
  // Borders are measured in eighths of a point.
  return thickness > 0
    ? `<w:${side} w:val="single" w:sz="${Math.round(thickness * 8)}" w:space="0" w:color="${color}"/>`
    : `<w:${side} w:val="nil"/>`;
}

// ── What a story is made of ──────────────────────────────────────────────

/** One paragraph. Kept in pieces until the end, since what follows it can change it. */
export interface WordParagraph {
  kind: 'paragraph';
  props: ParagraphProps;
  runs: string;
}

export interface WordTable {
  kind: 'table';
  xml: string;
  /** Space after it, which Word gives no table of its own. */
  after: number;
  /** What its borders add to its height, for the space under it to give back. */
  rules?: number;
}

export type WordBlock = WordParagraph | WordTable;

/** An empty paragraph of exactly this height. */
export function spacer(height: number, props: ParagraphProps = {}): WordParagraph {
  return {
    kind: 'paragraph',
    props: {
      ...props,
      spacing: { before: 0, after: 0, line: Math.max(1, height) },
      indent: { left: 0, right: 0, firstLine: 0 },
      mark: '<w:sz w:val="2"/><w:szCs w:val="2"/>',
    },
    runs: '',
  };
}

/** Blocks as XML. Word joins tables that touch, so something stands between them. */
export function storyXml(blocks: readonly WordBlock[], needsEnd: boolean): string {
  const parts: string[] = [];
  blocks.forEach((block, index) => {
    if (block.kind === 'paragraph') {
      parts.push(`<w:p>${paragraphProps(block.props)}${block.runs}</w:p>`);
      return;
    }
    parts.push(block.xml);
    const next = blocks[index + 1];
    if (next?.kind === 'table' || (!next && needsEnd)) {
      const end = spacer(block.after);
      parts.push(`<w:p>${paragraphProps(end.props)}</w:p>`);
    }
  });
  if (blocks.length === 0 && needsEnd) parts.push('<w:p/>');
  return parts.join('');
}
