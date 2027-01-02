/**
 * Paper styles as Word styles, and headings and lists as Word numbering.
 *
 * Word's own names are used wherever it has one, so that its contents tables,
 * its style gallery and the reader's habits all find what they expect.
 */

import type { PaperStyle, PaperStyleSheet, PaperNumberFormat } from '@bendyline/squisq/doc';
import { BUILT_IN_PAPER_STYLES, listLevelNumber } from '@bendyline/squisq/doc';
import {
  MARKDOWN_ALERT_LABELS,
  type MarkdownAlertKind,
  type MarkdownList,
} from '@bendyline/squisq/markdown';
import { NS_WML } from '../../ooxml/namespaces.js';
import { escapeXml, xmlDeclaration } from '../../ooxml/xmlUtils.js';
import { BULLETS, LIST_STEP, hangsNumber, type Place } from '../../layout/flow.js';
import { lookOf, type Look } from '../../layout/inline.js';
import { ALERT_STYLE_IDS } from '../styles.js';
import { paragraphProps, runProps, type ParagraphProps } from './wordml.js';

/** A style in Word: its id, and the name Word shows. */
export interface WordStyleName {
  id: string;
  name: string;
}

const WORD_STYLES: Readonly<Record<string, WordStyleName>> = {
  body: { id: 'BodyText', name: 'Body Text' },
  quote: { id: 'Quote', name: 'Quote' },
  list: { id: 'ListParagraph', name: 'List Paragraph' },
  code: { id: 'Code', name: 'Code' },
  table: { id: 'TableText', name: 'Table Text' },
  box: { id: 'BoxText', name: 'Box Text' },
  signature: { id: 'Signature', name: 'Signature' },
  footnote: { id: 'FootnoteText', name: 'footnote text' },
  header: { id: 'Header', name: 'header' },
  footer: { id: 'Footer', name: 'footer' },
  'line-number': { id: 'MarginNumber', name: 'Margin Number' },
  citations: { id: 'TableofAuthorities', name: 'table of authorities' },
  'citations-heading': { id: 'TOAHeading', name: 'toa heading' },
};

export function wordStyle(name: string): WordStyleName {
  const known = WORD_STYLES[name];
  if (known) return known;
  const numbered = /^(heading|toc)-([1-6])$/.exec(name);
  if (numbered) {
    const [, kind, depth] = numbered;
    return kind === 'heading'
      ? { id: `Heading${depth}`, name: `heading ${depth}` }
      : { id: `TOC${depth}`, name: `toc ${depth}` };
  }
  const words = name
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  return { id: words.join(''), name: words.join(' ') };
}

/** The style of a heading that contents tables leave out. */
export function unlistedStyleId(depth: number): string {
  return `Heading${depth}Unlisted`;
}

/** A style's settings as paragraph properties. */
export function styleParagraph(style: PaperStyle): ParagraphProps {
  return {
    ...(style.keepWithNext ? { keepNext: true } : {}),
    ...(style.keepTogether ? { keepLines: true } : {}),
    ...(style.pageBreakBefore ? { pageBreakBefore: true } : {}),
    widowControl: style.widows,
    spacing: { before: style.before, after: style.after, line: style.line },
    indent: { left: style.left, right: style.right, firstLine: style.firstLine },
    align: style.align === 'justify' ? 'both' : style.align,
  };
}

export function rightTab(position: number, dots: boolean): string {
  const leader = dots ? ' w:leader="dot"' : '';
  return `<w:tab w:val="right"${leader} w:pos="${Math.round(position * 20)}"/>`;
}

export interface StyleSheetInput {
  styles: PaperStyleSheet;
  ink: string;
  link: { color: string | null; underline: boolean };
  /** The width of the text, where page numbers in contents tables stand. */
  width: number;
  /** How far contents entries hang, by depth. */
  hangs: readonly number[];
  /** Heading depths with a derived style for headings that stay out of contents tables. */
  unlisted: ReadonlySet<number>;
  alerts: ReadonlySet<MarkdownAlertKind>;
  alertColors: Readonly<Record<MarkdownAlertKind, string>>;
  language: string | null;
  /** What text without a style looks like in a file that has its own; else squisq's. */
  usual?: PaperStyle;
  /** The list that numbers headings. */
  headingNumbering: number;
}

interface StyleEntry {
  id: string;
  /** The paper style it is made from. */
  name?: string;
  /** In lower case: Word tells names apart without regard to it. */
  key: string;
  xml: string;
}

/** The document's defaults, and every style by name, so that a template's own can stay. */
export function buildStyles(input: StyleSheetInput): { defaults: string; entries: StyleEntry[] } {
  const { styles, ink } = input;
  const body = styles.get('body');
  const plain: PaperStyle = {
    ...body,
    firstLine: 0,
    left: 0,
    right: 0,
    before: 0,
    after: 0,
    align: 'left',
    bold: false,
    italic: false,
    underline: false,
    caps: false,
    keepWithNext: false,
    keepTogether: false,
    pageBreakBefore: false,
  };
  const normal: Look = lookOf(input.usual ?? plain, ink);
  const language = input.language
    ? `<w:lang w:val="${escapeXml(input.language)}" w:eastAsia="${escapeXml(input.language)}"/>`
    : '';
  const defaults =
    `<w:docDefaults><w:rPrDefault><w:rPr>${runProps(normal, null)}${language}</w:rPr></w:rPrDefault>` +
    `<w:pPrDefault/></w:docDefaults>`;

  const entries: StyleEntry[] = [];
  const add = (
    { id, name }: WordStyleName,
    inside: string,
    {
      type = 'paragraph',
      custom = false,
      isDefault = false,
      paper,
    }: { type?: string; custom?: boolean; isDefault?: boolean; paper?: string } = {},
  ): void => {
    entries.push({
      id,
      ...(paper ? { name: paper } : {}),
      key: name.toLowerCase(),
      xml:
        `<w:style w:type="${type}"${isDefault ? ' w:default="1"' : ''}` +
        `${custom ? ' w:customStyle="1"' : ''} w:styleId="${escapeXml(id)}">` +
        `<w:name w:val="${escapeXml(name)}"/>${inside}</w:style>`,
    });
  };
  const wrap = (props: string): string => (props ? `<w:rPr>${props}</w:rPr>` : '');

  add({ id: 'Normal', name: 'Normal' }, `<w:qFormat/>${paragraphProps(styleParagraph(plain))}`, {
    isDefault: true,
  });
  add(
    { id: 'DefaultParagraphFont', name: 'Default Paragraph Font' },
    '<w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/>',
    { type: 'character', isDefault: true },
  );
  add(
    { id: 'TableNormal', name: 'Normal Table' },
    '<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>' +
      '<w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/>' +
      '<w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/>' +
      '<w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>',
    { type: 'table', isDefault: true },
  );

  const names = [...BUILT_IN_PAPER_STYLES.filter((name) => name !== 'link'), ...styles.custom];
  for (const name of names) {
    const style = styles.get(name);
    const word = wordStyle(name);
    const props = styleParagraph(style);
    const heading = /^heading-([1-6])$/.exec(name);
    const contents = /^toc-([1-6])$/.exec(name);
    if (heading) {
      const level = Number(heading[1]) - 1;
      props.outlineLevel = level;
      if (style.number) props.numbering = { level, id: input.headingNumbering };
    }
    if (contents) {
      const hang = input.hangs[Number(contents[1])] ?? 0;
      if (hang > 0) props.indent = { ...props.indent, left: style.left + hang, firstLine: -hang };
      else props.indent = { ...props.indent, firstLine: 0 };
      props.tabs = rightTab(input.width, true);
      props.align = 'left';
    }
    if (name === 'citations') props.tabs = rightTab(input.width, true);
    if (name === 'header' || name === 'footer') props.tabs = runningTabs(input.width);
    if (name === 'line-number') props.align = 'right';
    const known = BUILT_IN_PAPER_STYLES.includes(name);
    add(
      word,
      '<w:basedOn w:val="Normal"/>' +
        (heading ? '<w:next w:val="BodyText"/>' : '') +
        (name === 'body' || heading || !known ? '<w:qFormat/>' : '') +
        paragraphProps(props) +
        wrap(runProps(lookOf(style, ink), normal)),
      {
        custom: !known || ['Code', 'TableText', 'BoxText', 'MarginNumber'].includes(word.id),
        paper: name,
      },
    );
  }
  for (const depth of [...input.unlisted].sort()) {
    // Level 9 is that of running text, which no contents table lists.
    add(
      { id: unlistedStyleId(depth), name: `Heading ${depth} Unlisted` },
      `<w:basedOn w:val="Heading${depth}"/><w:next w:val="BodyText"/>` +
        paragraphProps({ outlineLevel: 9 }),
      { custom: true },
    );
  }
  for (const kind of input.alerts) {
    const title = { ...body, firstLine: 0, before: 0, after: 2, keepWithNext: true };
    add(
      { id: ALERT_STYLE_IDS[kind], name: `Alert ${MARKDOWN_ALERT_LABELS[kind]}` },
      '<w:basedOn w:val="Normal"/><w:next w:val="BodyText"/>' +
        paragraphProps(styleParagraph(title)) +
        wrap(
          runProps(
            { ...lookOf(title, ink), bold: true, color: hexOf(input.alertColors[kind]) },
            normal,
          ),
        ),
      { custom: true },
    );
  }
  const link = {
    ...normal,
    color: input.link.color ?? normal.color,
    underline: input.link.underline,
  };
  add({ id: 'Hyperlink', name: 'Hyperlink' }, wrap(runProps(link, normal)), { type: 'character' });
  add(
    { id: 'FootnoteReference', name: 'footnote reference' },
    wrap('<w:vertAlign w:val="superscript"/>'),
    { type: 'character' },
  );
  return { defaults, entries };
}

export function hexOf(color: string): string {
  return color.replace('#', '').toUpperCase();
}

export function stylesXml(input: StyleSheetInput): string {
  const { defaults, entries } = buildStyles(input);
  return (
    `${xmlDeclaration()}<w:styles xmlns:w="${NS_WML}">${defaults}` +
    `${entries.map((entry) => entry.xml).join('')}</w:styles>`
  );
}

/** The tab stops that set a header's middle and right parts. */
export function runningTabs(width: number): string {
  return (
    `<w:tab w:val="center" w:pos="${Math.round(width * 10)}"/>` +
    `<w:tab w:val="right" w:pos="${Math.round(width * 20)}"/>`
  );
}

// ── Numbering ────────────────────────────────────────────────────────────

const LEVELS = 9;
/** The definitions in a file: these three, then those of single lists. */
const HEADINGS = 0;
const ORDERED = 1;
const BULLETED = 2;
const FIRST_OWN = 3;

const NUMBER_FORMATS: Readonly<Record<PaperNumberFormat, string>> = {
  decimal: 'decimal',
  'lower-roman': 'lowerRoman',
  'upper-roman': 'upperRoman',
  'lower-alpha': 'lowerLetter',
  'upper-alpha': 'upperLetter',
};

export function wordNumberFormat(format: PaperNumberFormat): string {
  return NUMBER_FORMATS[format];
}

interface ListNumbering {
  id: number;
  /** The definition it uses. */
  abstract: number;
  ordered: boolean;
  level: number;
  start: number;
}

/** Lists and their numbers. The first list numbers headings; the others follow it. */
export class WordNumbering {
  private readonly lists: ListNumbering[] = [];
  /** The numberings of single lists, each defined once. */
  private readonly own = new Map<string, NonNullable<Place['lists']>>();
  private next: number;

  constructor(
    private readonly styles: PaperStyleSheet,
    /** The first numbers free for a list and for a definition of one. */
    readonly headings = 1,
    private readonly offset = 0,
    /** Heading styles a template has keep to the lists it gave them. */
    private readonly isSupplied: (name: string) => boolean = () => false,
  ) {
    this.next = headings + 1;
  }

  /** The numbering of one list, whose items stand at `level`. */
  add(list: MarkdownList, level: number, own?: Place['lists']): number {
    const id = this.next++;
    const ordered = Boolean(list.ordered);
    let abstract = ordered ? ORDERED : BULLETED;
    if (ordered && own) {
      const key = JSON.stringify(own);
      if (!this.own.has(key)) this.own.set(key, own);
      abstract = FIRST_OWN + [...this.own.keys()].indexOf(key);
    }
    this.lists.push({ id, abstract, ordered, level, start: list.start ?? 1 });
    return id;
  }

  /** The definitions, then the lists that use them: Word wants them in that order. */
  parts(): { abstract: string; lists: string } {
    const { offset } = this;
    const style = this.styles.get('list');
    const level = (index: number, inside: string): string =>
      `<w:lvl w:ilvl="${index}">${inside}<w:lvlJc w:val="left"/>` +
      paragraphProps({
        indent: { left: index * LIST_STEP + style.left, firstLine: style.firstLine },
      }) +
      `</w:lvl>`;
    const levels = (make: (index: number) => string): string =>
      Array.from({ length: LEVELS }, (_, index) => make(index)).join('');
    const ordered = (own?: Place['lists']): string =>
      levels((index) => {
        const { number, numberText } = own
          ? listLevelNumber(own, index)
          : this.styles.listNumber(index);
        return level(
          index,
          `<w:start w:val="1"/><w:numFmt w:val="${NUMBER_FORMATS[number ?? 'decimal']}"/>` +
            `<w:lvlText w:val="${escapeXml(numberText.replace(/#[1-6]?/g, `%${index + 1}`))}"/>`,
        );
      });
    const bullets = levels((index) =>
      level(
        index,
        `<w:start w:val="1"/><w:numFmt w:val="bullet"/>` +
          `<w:lvlText w:val="${BULLETS[index % BULLETS.length]}"/>`,
      ),
    );
    const define = (id: number, inside: string): string =>
      `<w:abstractNum w:abstractNumId="${offset + id}"><w:multiLevelType w:val="multilevel"/>` +
      `${inside}</w:abstractNum>`;
    const use = (id: number, abstract: number, override = ''): string =>
      `<w:num w:numId="${id}"><w:abstractNumId w:val="${offset + abstract}"/>${override}</w:num>`;
    return {
      abstract:
        define(HEADINGS, this.headingLevels()) +
        define(ORDERED, ordered()) +
        define(BULLETED, bullets) +
        [...this.own.values()]
          .map((own, index) => define(FIRST_OWN + index, ordered(own)))
          .join(''),
      lists:
        use(this.headings, HEADINGS) +
        this.lists
          .map((list) =>
            use(
              list.id,
              list.abstract,
              // Each list counts for itself, from where its author began.
              list.ordered
                ? `<w:lvlOverride w:ilvl="${list.level}"><w:startOverride w:val="${list.start}"/></w:lvlOverride>`
                : '',
            ),
          )
          .join(''),
    };
  }

  private headingLevels(): string {
    return Array.from({ length: LEVELS }, (_, index) => {
      const depth = index + 1;
      const style = depth <= 6 ? this.styles.get(`heading-${depth}`) : null;
      if (!style?.number) {
        return (
          `<w:lvl w:ilvl="${index}"><w:start w:val="1"/><w:numFmt w:val="none"/>` +
          `<w:suff w:val="nothing"/><w:lvlText w:val=""/><w:lvlJc w:val="left"/></w:lvl>`
        );
      }
      const text = style.numberText.replace(
        /#([1-6])?/g,
        (_, level?: string) => `%${level ?? depth}`,
      );
      return (
        `<w:lvl w:ilvl="${index}"><w:start w:val="1"/>` +
        `<w:numFmt w:val="${NUMBER_FORMATS[style.number]}"/>` +
        (this.isSupplied(`heading-${depth}`) ? '' : `<w:pStyle w:val="Heading${depth}"/>`) +
        // One that only counts takes no room either.
        (text === ''
          ? '<w:suff w:val="nothing"/>'
          : hangsNumber(style)
            ? ''
            : '<w:suff w:val="space"/>') +
        `<w:lvlText w:val="${escapeXml(text)}"/><w:lvlJc w:val="left"/>` +
        paragraphProps({ indent: { left: style.left, firstLine: style.firstLine } }) +
        `</w:lvl>`
      );
    }).join('');
  }
}

export function numberingXml(numbering: WordNumbering): string {
  const { abstract, lists } = numbering.parts();
  return `${xmlDeclaration()}<w:numbering xmlns:w="${NS_WML}">${abstract}${lists}</w:numbering>`;
}
