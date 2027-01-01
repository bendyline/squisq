/**
 * A supplied Word file to start from: what its styles and pages look like.
 *
 * Its styles are read as paper styles, so that the document is laid out as
 * Word will show it and only what the document itself asks for differently is
 * written beside them. Writing into the file is `fillTemplate.ts`.
 */

import {
  BUILT_IN_PAPER_STYLES,
  PAPER_NUMBER_FORMATS,
  resolvePaperStyles,
  type PageSetupInput,
  type PaperAlign,
  type PaperDefaults,
  type PaperNumberFormat,
  type PaperStyleInput,
  type PaperStyleSheet,
} from '@bendyline/squisq/doc';
import {
  NS_WML,
  REL_FOOTER,
  REL_FOOTNOTES,
  REL_HEADER,
  REL_NUMBERING,
  REL_SETTINGS,
  REL_STYLES,
} from '../../ooxml/namespaces.js';
import { findRawPart, type RawPart } from '../../ooxml/rawParts.js';
import { getPartRelationships, openPackage, requireMainPartPath } from '../../ooxml/reader.js';
import { readThemePart, type OoxmlFontScheme } from '../../ooxml/themeReader.js';
import type { OoxmlPackage, Relationship } from '../../ooxml/types.js';
import { baseDirOf, resolveTarget } from '../../ooxml/readUtils.js';
import { wordNumberFormat, wordStyle } from './styles.js';

const FORMAT = 'DOCX';
/** What a paragraph says when the document is to take its place. */
export const CONTENT_MARK = 'content';

// ── The DOM of a Word part ───────────────────────────────────────────────

export function wordChildren(parent: Node | null | undefined, local?: string): Element[] {
  const out: Element[] = [];
  for (let node = parent?.firstChild; node; node = node.nextSibling) {
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    if (element.namespaceURI === NS_WML && (!local || element.localName === local))
      out.push(element);
  }
  return out;
}

export function wordChild(parent: Node | null | undefined, local: string): Element | undefined {
  return wordChildren(parent, local)[0];
}

export function wordValue(element: Element | undefined, name = 'val'): string | null {
  if (!element) return null;
  return element.getAttributeNS(NS_WML, name) || null;
}

export function wordElements(parent: Document | Element, local: string): Element[] {
  return Array.from(parent.getElementsByTagNameNS(NS_WML, local)) as Element[];
}

/** A length in twentieths of a point, as points. */
function points(element: Element | undefined, ...names: string[]): number | undefined {
  for (const name of names) {
    const value = Number.parseFloat(wordValue(element, name) ?? '');
    if (Number.isFinite(value)) return value / 20;
  }
  return undefined;
}

/** A property that is on when it is there, unless it says otherwise. */
function flag(parent: Element | undefined, local: string): boolean | undefined {
  const element = wordChild(parent, local);
  if (!element) return undefined;
  return !['0', 'false', 'off', 'none'].includes(wordValue(element) ?? '');
}

/** Style names as `squisq-paper-styles` writes them: "Pull Quote" is `pull-quote`. */
export function plainName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// ── Styles ───────────────────────────────────────────────────────────────

export interface TemplateStyle {
  id: string;
  name: string;
  type: string;
  basedOn: string | null;
  element: Element;
  isDefault: boolean;
}

const ALIGNS: Readonly<Record<string, PaperAlign>> = {
  left: 'left',
  start: 'left',
  center: 'center',
  right: 'right',
  end: 'right',
  both: 'justify',
  distribute: 'justify',
};

/** A style as Word shows it when neither it nor anything it builds on says more. */
const WORD_DEFAULTS: PaperStyleInput = {
  font: 'serif',
  size: 10,
  line: { times: 1 },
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
  color: '000000',
  number: null,
  numberText: '#.',
  keepWithNext: false,
  keepTogether: false,
  widows: true,
  pageBreakBefore: false,
};

function defined<T extends object>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

function runLook(props: Element | undefined, fonts: OoxmlFontScheme | undefined): PaperStyleInput {
  const face = wordChild(props, 'rFonts');
  const themed = wordValue(face, 'asciiTheme');
  const font = themed
    ? themed.startsWith('major')
      ? fonts?.majorLatin
      : fonts?.minorLatin
    : (wordValue(face, 'ascii') ?? undefined);
  const size = Number.parseFloat(wordValue(wordChild(props, 'sz')) ?? '');
  const color = wordValue(wordChild(props, 'color'));
  return defined<PaperStyleInput>({
    font: font || undefined,
    size: size > 0 ? size / 2 : undefined,
    bold: flag(props, 'b'),
    italic: flag(props, 'i'),
    underline: flag(props, 'u'),
    caps: flag(props, 'caps'),
    color:
      color === 'auto'
        ? '000000'
        : color && /^[0-9a-f]{6}$/i.test(color)
          ? color.toUpperCase()
          : undefined,
  });
}

function paragraphLook(props: Element | undefined): PaperStyleInput {
  const spacing = wordChild(props, 'spacing');
  const indent = wordChild(props, 'ind');
  const height = Number.parseFloat(wordValue(spacing, 'line') ?? '');
  const hanging = points(indent, 'hanging');
  return defined<PaperStyleInput>({
    before: points(spacing, 'before'),
    after: points(spacing, 'after'),
    line:
      height > 0
        ? (wordValue(spacing, 'lineRule') ?? 'auto') === 'auto'
          ? { times: height / 240 }
          : { points: height / 20 }
        : undefined,
    left: points(indent, 'left', 'start'),
    right: points(indent, 'right', 'end'),
    firstLine: hanging === undefined ? points(indent, 'firstLine') : -hanging,
    align: ALIGNS[wordValue(wordChild(props, 'jc')) ?? ''],
    keepWithNext: flag(props, 'keepNext'),
    keepTogether: flag(props, 'keepLines'),
    widows: flag(props, 'widowControl'),
    pageBreakBefore: flag(props, 'pageBreakBefore'),
  });
}

/** Numbers as Word writes them for a heading level, when ours can say the same. */
function numberLook(level: Element | undefined, index: number): PaperStyleInput {
  const format = wordValue(wordChild(level, 'numFmt'));
  const number = PAPER_NUMBER_FORMATS.find(
    (known: PaperNumberFormat) => wordNumberFormat(known) === format,
  );
  const written = wordChild(level, 'lvlText');
  const text = wordValue(written);
  // A level may count, for those under it, and show nothing.
  if (number && written && text === null) return { number, numberText: '' };
  if (!number || !text?.includes(`%${index + 1}`)) return {};
  return {
    number,
    numberText: text.replace(/%([1-9])/g, (_, at: string) =>
      Number(at) === index + 1 ? '#' : `#${at}`,
    ),
  };
}

/** The Word style, of those a file has, that sets text of each kind. */
const WORD_NAMES: Readonly<Record<string, readonly string[]>> = {
  body: ['body text'],
  quote: ['quote', 'block text'],
};

export class TemplateStyles {
  private readonly byId = new Map<string, TemplateStyle>();
  private readonly byName = new Map<string, TemplateStyle>();
  private readonly levels = new Map<string, { level: Element; index: number }>();
  private readonly lists = new Map<string | null, Element | undefined>();
  /** The style of a paragraph that names none. */
  readonly usual: TemplateStyle | undefined;

  constructor(
    private readonly doc: Document | undefined,
    numbering: Document | undefined,
    private readonly fonts: OoxmlFontScheme | undefined,
  ) {
    for (const element of wordChildren(doc?.documentElement, 'style')) {
      const id = wordValue(element, 'styleId');
      const name = wordValue(wordChild(element, 'name'));
      if (!id || !name) continue;
      const style: TemplateStyle = {
        id,
        name,
        type: wordValue(element, 'type') ?? 'paragraph',
        basedOn: wordValue(wordChild(element, 'basedOn')),
        element,
        isDefault: ['1', 'true', 'on'].includes(wordValue(element, 'default') ?? ''),
      };
      this.byId.set(id, style);
      this.byName.set(name.toLowerCase(), style);
      if (style.type === 'paragraph' && style.isDefault) this.usual = style;
    }
    this.readNumbering(numbering);
  }

  get ids(): ReadonlySet<string> {
    return new Set(this.byId.keys());
  }

  /** A paragraph's style, or the usual one when it names none that there is. */
  find(id: string | null): TemplateStyle | undefined {
    return (id ? this.byId.get(id) : undefined) ?? this.usual;
  }

  /** Whether a style is another, or builds on it. */
  buildsOn(
    style: TemplateStyle,
    isWanted: (base: TemplateStyle) => boolean,
  ): TemplateStyle | undefined {
    return this.chain(style).reverse().find(isWanted);
  }

  /** What a paragraph says beside its style: its own properties, and those of its words. */
  beside(paragraph: Element | undefined, run: Element | undefined): PaperStyleInput {
    return { ...runLook(run, this.fonts), ...paragraphLook(paragraph) };
  }

  /** The looks a level of a list gives its paragraphs. */
  ofLevel(list: string, index: number): PaperStyleInput {
    const levels = wordChildren(this.lists.get(list), 'lvl');
    const level = levels.find((each) => Number(wordValue(each, 'ilvl')) === index);
    return level ? { ...paragraphLook(wordChild(level, 'pPr')), ...numberLook(level, index) } : {};
  }

  /** By the name Word shows, in any case. */
  named(name: string): TemplateStyle | undefined {
    return this.byName.get(name.toLowerCase());
  }

  /** The style for one of ours. Text without a style of its own is in the usual one. */
  for(name: string): TemplateStyle | undefined {
    const known = [...(WORD_NAMES[name] ?? []), wordStyle(name).name]
      .map((word) => this.named(word))
      .find((style) => style?.type === 'paragraph');
    return known ?? (name === 'body' ? this.usual : undefined);
  }

  private readNumbering(doc: Document | undefined): void {
    const abstracts = new Map(
      wordChildren(doc?.documentElement, 'abstractNum').map((element) => [
        wordValue(element, 'abstractNumId'),
        element,
      ]),
    );
    for (const element of wordChildren(doc?.documentElement, 'num')) {
      this.lists.set(
        wordValue(element, 'numId'),
        abstracts.get(wordValue(wordChild(element, 'abstractNumId'))),
      );
    }
    for (const style of this.byId.values()) {
      const numbered = this.chain(style)
        .map((each) => wordChild(wordChild(each.element, 'pPr'), 'numPr'))
        .filter((element): element is Element => element !== undefined);
      const id = [...numbered]
        .reverse()
        .map((each) => wordValue(wordChild(each, 'numId')))
        .find(Boolean);
      const list = id ? this.lists.get(id) : undefined;
      if (!list) continue;
      const levels = wordChildren(list, 'lvl');
      const own = levels.find((level) => wordValue(wordChild(level, 'pStyle')) === style.id);
      const index =
        Number(wordValue(own, 'ilvl')) ||
        Number(wordValue(wordChild(numbered[numbered.length - 1], 'ilvl'))) ||
        0;
      const level = own ?? levels.find((each) => Number(wordValue(each, 'ilvl')) === index);
      if (level) this.levels.set(style.id, { level, index });
    }
  }

  /** A style and those it builds on, the furthest first. */
  private chain(style: TemplateStyle): TemplateStyle[] {
    const chain: TemplateStyle[] = [];
    for (
      let at: TemplateStyle | undefined = style;
      at && !chain.includes(at);
      at = at.basedOn ? this.byId.get(at.basedOn) : undefined
    ) {
      chain.unshift(at);
    }
    return chain;
  }

  look(style: TemplateStyle): PaperStyleInput {
    const defaults = wordChild(this.doc?.documentElement, 'docDefaults');
    const runDefaults = wordChild(wordChild(defaults, 'rPrDefault'), 'rPr');
    const paragraphDefaults = wordChild(wordChild(defaults, 'pPrDefault'), 'pPr');
    const level = this.levels.get(style.id);
    return Object.assign(
      {},
      WORD_DEFAULTS,
      runLook(runDefaults, this.fonts),
      paragraphLook(paragraphDefaults),
      // A numbered style stands where its list does, unless it says otherwise.
      level ? paragraphLook(wordChild(level.level, 'pPr')) : {},
      ...this.chain(style).flatMap(({ element }) => [
        runLook(wordChild(element, 'rPr'), this.fonts),
        paragraphLook(wordChild(element, 'pPr')),
      ]),
      level ? numberLook(level.level, level.index) : {},
    ) as PaperStyleInput;
  }

  /** Every paragraph style as one of ours, by our name for it. */
  paper(): Map<string, { id: string; look: PaperStyleInput }> {
    const found = new Map<string, { id: string; look: PaperStyleInput }>();
    for (const name of BUILT_IN_PAPER_STYLES) {
      const style = this.for(name);
      if (style) found.set(name, { id: style.id, look: this.look(style) });
    }
    const used = new Set([...found.values()].map(({ id }) => id));
    for (const style of this.byId.values()) {
      const name = plainName(style.name);
      if (style.type !== 'paragraph' || used.has(style.id) || found.has(name)) continue;
      if (/^[a-z]/.test(name)) found.set(name, { id: style.id, look: this.look(style) });
    }
    return found;
  }
}

// ── Sections ─────────────────────────────────────────────────────────────

/** A section's page as an author would write it. */
export function sectionPage(section: Element | undefined): PageSetupInput {
  const size = wordChild(section, 'pgSz');
  const margins = wordChild(section, 'pgMar');
  const numbers = wordChild(section, 'pgNumType');
  const width = points(size, 'w');
  const height = points(size, 'h');
  const sides = defined({
    // A negative margin is one that a tall header does not push down.
    top: positive(points(margins, 'top')),
    right: points(margins, 'right'),
    bottom: positive(points(margins, 'bottom')),
    left: points(margins, 'left'),
  });
  const gutter = points(margins, 'gutter');
  if (gutter && sides.left !== undefined) sides.left += gutter;
  return defined<PageSetupInput>({
    width,
    height,
    ...(Object.keys(sides).length > 0 ? { margins: sides } : {}),
    headerDistance: points(margins, 'header'),
    footerDistance: points(margins, 'footer'),
    pages: PAPER_NUMBER_FORMATS.find(
      (known: PaperNumberFormat) => wordNumberFormat(known) === wordValue(numbers, 'fmt'),
    ),
  });
}

const positive = (value: number | undefined): number | undefined =>
  value === undefined ? undefined : Math.abs(value);

// ── The file ─────────────────────────────────────────────────────────────

/** Text of a paragraph, without that of text boxes inside it. */
export function paragraphTexts(paragraph: Element): Element[] {
  return wordElements(paragraph, 't').filter(
    (text) => enclosing(text, (name) => name === 'p') === paragraph,
  );
}

function isContentMark(paragraph: Element): boolean {
  const text = paragraphTexts(paragraph)
    .map((element) => element.textContent ?? '')
    .join('');
  return new RegExp(`^\\s*\\{\\[\\s*${CONTENT_MARK}\\s*\\]\\}\\s*$`, 'i').test(text);
}

/** The part of a Word file that is read or changed when it is filled. */
export interface TemplateParts {
  main: RawPart;
  styles: RawPart | null;
  numbering: RawPart | null;
  notes: RawPart | null;
  settings: RawPart | null;
  /** Headers and footers, which may hold text to fill in. */
  running: Map<string, RawPart>;
}

export class WordTemplate {
  /** What its pages and styles say, for what the document leaves open. */
  readonly paper: PaperDefaults;
  /** Its styles alone: what a paragraph looks like that names one and says no more. */
  readonly sheet: PaperStyleSheet;
  /** Our style names with the id of the Word style for each. */
  readonly styleIds: ReadonlyMap<string, string>;
  /** The paragraph the document takes the place of. */
  readonly mark: Element | undefined;
  /** The settings of the section the document begins in. */
  readonly section: Element | undefined;
  /** Whether the mark is in a table cell or a text box, where no section can end. */
  readonly isEnclosed: boolean;
  /** Whether the file has words of its own before the mark. */
  readonly hasTextBefore: boolean;

  private constructor(
    readonly bytes: ArrayBuffer,
    readonly pkg: OoxmlPackage,
    readonly mainPath: string,
    readonly relationships: readonly Relationship[],
    readonly parts: TemplateParts,
    readonly styles: TemplateStyles,
  ) {
    const body = wordChild(parts.main.doc.documentElement, 'body');
    if (!body) throw new Error('The template has no text that Word could show.');
    this.mark = wordElements(body, 'p').find(isContentMark);
    const sections = wordElements(body, 'sectPr').filter(
      (section) => (section.parentNode as Element).localName !== 'sectPrChange',
    );
    this.section = this.mark
      ? sections.find((section) => follows(this.mark!, section))
      : sections[sections.length - 1];
    this.isEnclosed = Boolean(
      this.mark && enclosing(this.mark, (name) => name === 'tc' || name === 'txbxContent'),
    );
    this.hasTextBefore = Boolean(
      this.mark &&
      wordElements(body, 't').some(
        (text) =>
          text.textContent?.trim() && follows(text, this.mark!) && !this.mark!.contains(text),
      ),
    );
    const own = styles.paper();
    this.styleIds = new Map([...own].map(([name, { id }]) => [name, id]));
    const looks = [...own].map(([name, { look }]) => [name, look] as const);
    this.sheet = resolvePaperStyles(new Map(looks));
    this.paper = { page: sectionPage(this.section), styles: Object.fromEntries(looks) };
  }

  /** Read a `.docx` or `.dotx` file. */
  static async open(bytes: ArrayBuffer | Uint8Array, signal?: AbortSignal): Promise<WordTemplate> {
    const buffer = (bytes instanceof Uint8Array ? bytes.slice().buffer : bytes) as ArrayBuffer;
    const pkg = await openPackage(buffer, signal ? { signal } : {});
    const mainPath = requireMainPartPath(pkg, 'word/document.xml', FORMAT);
    const relationships = await getPartRelationships(pkg, mainPath);
    const pathOf = (target: string): string => resolveTarget(baseDirOf(mainPath), target);
    const part = async (type: string): Promise<RawPart | null> => {
      const found = relationships.find((each) => each.type === type);
      return found ? findRawPart(pkg, pathOf(found.target), FORMAT) : null;
    };
    const main = await findRawPart(pkg, mainPath, FORMAT);
    if (!main || main.doc.documentElement.namespaceURI !== NS_WML) {
      throw new Error('The template is not a Word document that can be filled.');
    }
    const [styles, numbering, notes, settings, theme] = await Promise.all([
      part(REL_STYLES),
      part(REL_NUMBERING),
      part(REL_FOOTNOTES),
      part(REL_SETTINGS),
      readThemePart(pkg, mainPath).catch(() => null),
    ]);
    const running = new Map<string, RawPart>();
    for (const { type, target } of relationships) {
      if (type !== REL_HEADER && type !== REL_FOOTER) continue;
      const found = await findRawPart(pkg, pathOf(target), FORMAT);
      if (found) running.set(pathOf(target), found);
    }
    return new WordTemplate(
      buffer,
      pkg,
      mainPath,
      relationships,
      { main, styles, numbering, notes, settings, running },
      new TemplateStyles(styles?.doc, numbering?.doc, theme?.fonts),
    );
  }

  has(name: string): boolean {
    return this.styleIds.has(name);
  }

  /** Where a relationship of the document's leads, within the file. */
  pathOf(target: string): string {
    return resolveTarget(baseDirOf(this.mainPath), target);
  }
}

/** The nearest element around a node that Word gives a name of that kind. */
function enclosing(node: Node, isWanted: (local: string) => boolean): Element | null {
  for (let at = node.parentNode; at; at = at.parentNode) {
    const element = at as Element;
    if (element.namespaceURI === NS_WML && isWanted(element.localName)) return element;
  }
  return null;
}

/** Whether `later` comes after `node` in the document. */
function follows(node: Element, later: Element): boolean {
  let found = false;
  let after = false;
  const walk = (at: Node): void => {
    if (found) return;
    if (at === node) after = true;
    if (at === later && after) {
      found = true;
      return;
    }
    for (let child = at.firstChild; child; child = child.nextSibling) walk(child);
  };
  walk(node.ownerDocument.documentElement);
  return found;
}
