/**
 * Reads all the text of one XML part.
 *
 * The importers rebuild what a reader sees. This does the opposite job: it
 * keeps whatever the markup holds, seen or not, and joins the runs an author
 * never knew were separate, so a word that turns bold halfway stays one word.
 *
 * Elements are matched by local name. Transitional and Strict Office files
 * use different namespaces for the same elements, and markup from an unknown
 * producer is read rather than skipped.
 */

import { MarkupTooDeep, noLines, type Lines, type TextBudget } from './reading.js';
import { DOCUMENT_TEXT_KINDS, type DocumentTextKind } from './types.js';

/** A workbook's string table. Cells refer to it by position. */
export class SharedStrings {
  private readonly used = new Set<number>();

  constructor(private readonly strings: readonly string[]) {}

  use(index: number): string {
    this.used.add(index);
    return this.strings[index] ?? '';
  }

  /** Strings left behind: text of cells since cleared, among others. */
  unused(): string[] {
    return this.strings.filter((_, index) => !this.used.has(index));
  }
}

const MAX_DEPTH = 1_000;
const ELEMENT = 1;
const TEXT = 3;
const CDATA = 4;
const INSTRUCTION = 7;
const COMMENT = 8;

/** A shorter attribute value is read only when its name says that it is text. */
const LONG_VALUE = 20;

const PARAGRAPHS = new Set(['p', 'si', 'is', 'text', 'rPh']);

const FORMULAS = new Set([
  'f',
  'formula',
  'formula1',
  'formula2',
  'calculatedColumnFormula',
  'totalsRowFormula',
]);

/** Elements whose content is a position or a size. */
const LAYOUT_ELEMENTS = new Set([
  'align',
  'posOffset',
  'pctHeight',
  'pctWidth',
  'pctPosHOffset',
  'pctPosVOffset',
]);

/** Attributes that hold text wherever they appear. */
const TEXT_ATTRIBUTES = new Set([
  'alt',
  'author',
  'caption',
  'command',
  'comment',
  'connection',
  'descr',
  'description',
  'display',
  'displayName',
  'displayText',
  'error',
  'errorTitle',
  'href',
  'initials',
  'location',
  'post',
  'prompt',
  'promptTitle',
  'serverCommand',
  'sourceFile',
  'string',
  'title',
  'tooltip',
  'url',
  'user',
]);

/** Elements whose `name` somebody chose. */
const NAMED_ELEMENTS = new Set([
  'author',
  'bookmarkStart',
  'cNvPr',
  'cSld',
  'cacheField',
  'cmAuthor',
  'connection',
  'control',
  'custShow',
  'docPr',
  'docVar',
  'property',
  'scenario',
  'section',
  'sheet',
  'table',
  'tableColumn',
  'tag',
]);

/** Elements whose `val` or `value` somebody wrote. */
const VALUED_ELEMENTS = new Set([
  'alias',
  'connectString',
  'customFilter',
  'default',
  'docVar',
  'filter',
  'helpText',
  'inputCells',
  'listEntry',
  'listItem',
  'query',
  'sheetName',
  'statusText',
  'tag',
  'tblCaption',
  'tblDescription',
]);

/** Pivot table caches keep a copy of their source data in `v` attributes. */
const CACHED_VALUES = new Set(['d', 'n', 's']);

/** Long by nature, and never text. */
const MARKUP_ATTRIBUTES = new Set([
  'ContentType',
  'Ignorable',
  'PartName',
  'Target',
  'Type',
  'eqn',
  'formatCode',
  'gfxdata',
  'hashValue',
  'instr', // Read as a field instruction.
  'path',
  'ref',
  'saltValue',
  'sqref',
  'style',
  'typeface',
  'uri',
]);

const GUID = /^\{?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\}?$/i;
const SCHEMA_ADDRESS =
  /^(?:https?:\/\/(?:schemas\.(?:openxmlformats|microsoft)\.com|purl\.oclc\.org\/ooxml|www\.w3\.org)\/|urn:schemas-microsoft-com:)/;
const NUMBERS = /^[\d\s.,;:%+-]*$/;

/** Office's own content vocabularies, where element names say nothing useful. */
const CONTENT_NAMESPACE =
  /(?:\/(?:wordprocessingml|spreadsheetml|presentationml|drawingml)\/|^http:\/\/schemas\.microsoft\.com\/office\/|^urn:schemas-microsoft-com:)/;

/** A paragraph as it reads now, and as it read before its tracked changes. */
interface Paragraph {
  now: string;
  before: string;
}

interface Context {
  paragraph: Paragraph | null;
  /** Which reading of the paragraph the current text belongs to. */
  edit: 'both' | 'now' | 'before';
  /** The text here is already collected: only look at attributes and comments. */
  taken: boolean;
}

const OUTSIDE: Context = { paragraph: null, edit: 'both', taken: false };

export class PartText {
  readonly lines: Lines = noLines();
  private readonly details = new Set<string>();
  private readonly links = new Set<string>();
  private field = '';
  private fieldDepth = 0;

  constructor(
    private readonly budget: TextBudget,
    private readonly strings: SharedStrings = new SharedStrings([]),
  ) {}

  /** Collect a whole part. What was found stays in `lines` if this throws. */
  read(document: Document): void {
    for (let node = document.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === ELEMENT) this.visit(node as Element, OUTSIDE, 0);
      else this.readMarkupNote(node);
    }
    this.endField();
  }

  /** Collect a workbook's string table into `strings`, by position. */
  readStringTable(document: Document, strings: string[]): void {
    const root = document.documentElement;
    this.readAttributes(root);
    for (let node = root.firstChild; node; node = node.nextSibling) {
      if (node.nodeType !== ELEMENT) this.readMarkupNote(node);
      else if ((node as Element).localName !== 'si') this.visit(node as Element, OUTSIDE, 1);
      else strings.push(this.readString(node as Element, 1));
    }
  }

  addLink(target: string): void {
    if (this.links.has(target)) return;
    this.links.add(target);
    this.addLine('link', this.budget.take(target));
  }

  /** The text of one string-table entry or inline cell string. */
  private readString(element: Element, depth: number): string {
    const paragraph: Paragraph = { now: '', before: '' };
    this.visitChildren(element, { ...OUTSIDE, paragraph }, depth);
    return paragraph.now;
  }

  private visit(element: Element, context: Context, depth: number): void {
    if (depth > MAX_DEPTH) throw new MarkupTooDeep();
    this.readAttributes(element);
    if (context.taken) {
      this.visitChildren(element, context, depth);
      return;
    }

    const name = element.localName;
    if (name === 'instrText' || name === 'delInstrText') {
      this.field += this.textOf(element, depth);
      return;
    }
    if ((name === 't' || name === 'delText') && !hasElementChild(element)) {
      const edit = name === 'delText' ? 'before' : context.edit;
      this.append(this.textOf(element, depth), { ...context, edit });
      this.readMarkupNotes(element);
      return;
    }
    // Before the elements below, whose names custom data may use for its own.
    if (hasOwnText(element) || (name === 'property' && attribute(element, 'name'))) {
      this.readLeaf(element, name, depth);
      this.visitChildren(element, { ...context, taken: true }, depth);
      return;
    }

    switch (name) {
      case 'fldChar':
        this.readFieldMark(attribute(element, 'fldCharType'));
        break;
      case 'fldSimple':
        this.addLine('formula', this.budget.take(attribute(element, 'instr') ?? ''));
        break;
      case 'tab':
      case 'ptab':
        // Also a ruler setting, in `w:tabs`.
        if (context.paragraph && isInRun(element)) this.append('\t', context);
        break;
      case 'br':
      case 'cr':
        if (context.paragraph) this.append('\n', context);
        break;
      case 'noBreakHyphen':
        if (context.paragraph) this.append('-', context);
        break;
      case 'sym':
        if (context.paragraph) this.append(symbol(attribute(element, 'char')), context);
        break;
      case 'ins':
      case 'moveTo':
        this.visitChildren(element, { ...context, edit: 'now' }, depth);
        return;
      case 'del':
      case 'moveFrom':
        this.visitChildren(element, { ...context, edit: 'before' }, depth);
        return;
      case 'tr':
        this.readTableRow(element, context, depth);
        return;
      case 'sheetData':
        this.readSheetRows(element, depth);
        return;
      case 'AlternateContent':
        this.readAlternatives(element, context, depth);
        return;
    }

    if (PARAGRAPHS.has(name)) {
      const inner: Paragraph = { now: '', before: '' };
      this.visitChildren(element, { ...context, paragraph: inner }, depth);
      this.endParagraph(inner);
      return;
    }
    this.visitChildren(element, context, depth);
  }

  private visitChildren(element: Element, context: Context, depth: number): void {
    for (let node = element.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === ELEMENT) this.visit(node as Element, context, depth + 1);
      else this.readMarkupNote(node);
    }
  }

  // ---- Paragraphs ----

  private append(text: string, { paragraph, edit }: Context): void {
    if (!paragraph) {
      this.addLine('text', text);
      return;
    }
    if (edit !== 'before') paragraph.now += text;
    if (edit !== 'now') paragraph.before += text;
  }

  private endParagraph(paragraph: Paragraph): void {
    this.addLine('text', paragraph.now);
    if (paragraph.before !== paragraph.now) this.addLine('deleted', paragraph.before);
  }

  /** Keep a row of short cells on one line, so a label stays beside its value. */
  private readTableRow(row: Element, context: Context, depth: number): void {
    const { text } = this.lines;
    const start = text.length;
    let oneLineEach = true;
    for (let node = row.firstChild; node; node = node.nextSibling) {
      if (node.nodeType !== ELEMENT) {
        this.readMarkupNote(node);
        continue;
      }
      const before = text.length;
      this.visit(node as Element, context, depth + 1);
      if (text.length - before > 1) oneLineEach = false;
    }
    if (oneLineEach && text.length - start > 1) text.push(text.splice(start).join('\t'));
  }

  /**
   * Office writes newer content twice: once for itself, once for older
   * versions. Read both, and drop what the second only repeats.
   */
  private readAlternatives(element: Element, context: Context, depth: number): void {
    let seen: ReadonlyMap<DocumentTextKind, ReadonlySet<string>> | undefined;
    for (let node = element.firstChild; node; node = node.nextSibling) {
      if (node.nodeType !== ELEMENT) {
        this.readMarkupNote(node);
        continue;
      }
      if (!seen) {
        const start = DOCUMENT_TEXT_KINDS.map((kind) => this.lines[kind].length);
        const inline = context.paragraph?.now.length ?? 0;
        this.visit(node as Element, context, depth + 1);
        const added = DOCUMENT_TEXT_KINDS.map(
          (kind, i) => [kind, new Set(this.lines[kind].slice(start[i]))] as const,
        );
        seen = new Map(added);
        added[0][1].add(context.paragraph?.now.slice(inline) ?? '');
        continue;
      }
      const other = new PartText(this.budget, this.strings);
      const paragraph: Paragraph = { now: '', before: '' };
      other.visit(node as Element, { ...context, paragraph }, depth + 1);
      other.endParagraph(paragraph);
      other.endField();
      for (const kind of DOCUMENT_TEXT_KINDS) {
        for (const line of other.lines[kind]) {
          // Counted again, because each level of nesting copies its lines once more.
          if (!seen.get(kind)?.has(line)) this.addLine(kind, this.budget.take(line));
        }
      }
    }
  }

  // ---- Fields ----

  private readFieldMark(type: string | null): void {
    if (type === 'begin') {
      this.fieldDepth++;
      if (this.field) this.field += ' ';
    } else if (type === 'end') {
      this.fieldDepth = Math.max(0, this.fieldDepth - 1);
      if (this.fieldDepth === 0) this.endField();
    }
  }

  private endField(): void {
    this.addLine('formula', this.field.trim());
    this.field = '';
  }

  // ---- Worksheets ----

  private readSheetRows(data: Element, depth: number): void {
    for (let row = data.firstChild; row; row = row.nextSibling) {
      if (row.nodeType !== ELEMENT) {
        this.readMarkupNote(row);
        continue;
      }
      this.readAttributes(row as Element);
      const cells: string[] = [];
      for (let cell = row.firstChild; cell; cell = cell.nextSibling) {
        if (cell.nodeType === ELEMENT) cells.push(this.readCell(cell as Element, depth + 2));
        else this.readMarkupNote(cell);
      }
      if (cells.some((cell) => cell !== '')) this.addLine('text', cells.join('\t'));
    }
  }

  private readCell(cell: Element, depth: number): string {
    this.readAttributes(cell);
    let value = '';
    for (let node = cell.firstChild; node; node = node.nextSibling) {
      if (node.nodeType !== ELEMENT) {
        this.readMarkupNote(node);
        continue;
      }
      const child = node as Element;
      switch (child.localName) {
        case 'v': {
          const stored = this.textOf(child, depth);
          value +=
            attribute(cell, 't') === 's'
              ? this.budget.take(this.strings.use(Number.parseInt(stored, 10)))
              : stored;
          break;
        }
        case 'is':
          value += this.readString(child, depth);
          break;
        case 'f': {
          const formula = this.textOf(child, depth);
          if (formula) this.addLine('formula', `${attribute(cell, 'r') ?? ''}: =${formula}`);
          this.readAttributes(child);
          break;
        }
        default:
          this.visit(child, OUTSIDE, depth);
      }
    }
    return value;
  }

  // ---- Everything else ----

  /** An element that holds text directly: a property, a defined name, custom data. */
  private readLeaf(element: Element, name: string, depth: number): void {
    if (LAYOUT_ELEMENTS.has(name)) return;
    const text = this.textOf(element, depth).trim();
    if (!text) return;
    if (name === 'definedName') {
      this.addLine('formula', `${attribute(element, 'name') ?? ''} = ${text}`);
    } else if (FORMULAS.has(name)) {
      this.addLine('formula', text);
    } else if (CONTENT_NAMESPACE.test(element.namespaceURI ?? '')) {
      this.addLine('text', text);
    } else {
      // `<password>…</password>` says what the value is, so keep the name.
      const label = (name === 'property' && attribute(element, 'name')) || name;
      this.addLine('text', `${label}: ${text}`);
    }
  }

  private readAttributes(element: Element): void {
    const { attributes } = element;
    if (attributes.length === 0) return;
    const elementName = element.localName;
    if (elementName === 'docVar' || elementName === 'tag') {
      const name = attribute(element, 'name');
      const value = attribute(element, 'val');
      if (name && value) {
        this.addDetail(`${name}: ${value}`);
        return;
      }
    }
    for (let i = 0; i < attributes.length; i++) {
      const { localName, name, value } = attributes[i];
      if (value && name !== 'xmlns' && !name.startsWith('xmlns:')) {
        if (isText(elementName, localName, value)) this.addDetail(value);
      }
    }
  }

  /** Comments and processing instructions: Office drops them, people leave them. */
  private readMarkupNote(node: Node): void {
    if (node.nodeType === COMMENT || node.nodeType === INSTRUCTION) {
      const { nodeName, nodeValue } = node;
      if (nodeName.toLowerCase() !== 'xml') this.addDetail(nodeValue ?? '');
    }
  }

  private readMarkupNotes(element: Element): void {
    for (let node = element.firstChild; node; node = node.nextSibling) this.readMarkupNote(node);
  }

  private addDetail(value: string): void {
    const text = value.trim();
    if (this.details.has(text)) return;
    this.budget.take(text);
    this.details.add(text);
    this.addLine('detail', text);
  }

  private addLine(kind: DocumentTextKind, line: string): void {
    if (line.trim() !== '') this.lines[kind].push(line);
  }

  private textOf(element: Element, depth: number): string {
    if (depth > MAX_DEPTH) throw new MarkupTooDeep();
    let text = '';
    for (let node = element.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === TEXT || node.nodeType === CDATA) {
        text += this.budget.take(node.nodeValue ?? '');
      } else if (node.nodeType === ELEMENT) {
        text += this.textOf(node as Element, depth + 1);
      }
    }
    return text;
  }
}

function isText(element: string, name: string, value: string): boolean {
  if (TEXT_ATTRIBUTES.has(name)) return true;
  if (name === 'anchor') return element === 'hyperlink'; // Elsewhere, a position.
  if (name === 'name' && NAMED_ELEMENTS.has(element)) return true;
  if ((name === 'val' || name === 'value') && VALUED_ELEMENTS.has(element)) return true;
  if (name === 'v' && CACHED_VALUES.has(element)) return true;
  return (
    value.length >= LONG_VALUE &&
    !MARKUP_ATTRIBUTES.has(name) &&
    element !== 'lsdException' && // Word's list of its own style names.
    !GUID.test(value) &&
    !SCHEMA_ADDRESS.test(value) &&
    !NUMBERS.test(value)
  );
}

/** An attribute by local name: `w:val` and `val` alike. */
export function attribute(element: Element, localName: string): string | null {
  const { attributes } = element;
  for (let i = 0; i < attributes.length; i++) {
    if (attributes[i].localName === localName) return attributes[i].value;
  }
  return null;
}

function hasElementChild(element: Element): boolean {
  for (let node = element.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === ELEMENT) return true;
  }
  return false;
}

function hasOwnText(element: Element): boolean {
  for (let node = element.firstChild; node; node = node.nextSibling) {
    if ((node.nodeType === TEXT || node.nodeType === CDATA) && node.nodeValue?.trim()) return true;
  }
  return false;
}

function isInRun(element: Element): boolean {
  return (element.parentNode as Element | null)?.localName === 'r';
}

/** Symbol fonts keep their characters at U+F000 plus the plain code. */
function symbol(char: string | null): string {
  const code = Number.parseInt(char ?? '', 16);
  if (!Number.isInteger(code) || code <= 0 || code > 0xffff) return '';
  return String.fromCharCode(code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code);
}
