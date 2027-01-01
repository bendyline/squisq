/**
 * A document put into a supplied Word file.
 *
 * The text goes where the file says `{[content]}`, or in place of all its
 * text. Styles, lists and notes the file lacks are added to those it has, and
 * every other part of it is copied as it is.
 */

import JSZip from 'jszip';
import { formatHeaderFooterDate, type PageSetup } from '@bendyline/squisq/doc';
import type { MarkdownDocument } from '@bendyline/squisq/markdown';
import {
  CONTENT_TYPE_DOCX_DOCUMENT,
  CONTENT_TYPE_DOCX_FONT_TABLE,
  CONTENT_TYPE_DOCX_FOOTER,
  CONTENT_TYPE_DOCX_FOOTNOTES,
  CONTENT_TYPE_DOCX_HEADER,
  CONTENT_TYPE_DOCX_NUMBERING,
  CONTENT_TYPE_DOCX_OBFUSCATED_FONT,
  CONTENT_TYPE_DOCX_STYLES,
  NS_CONTENT_TYPES,
  NS_CORE_PROPERTIES,
  NS_DC,
  NS_DCTERMS,
  NS_R,
  NS_RELATIONSHIPS,
  NS_WML,
  NS_WP_DRAWING,
  NS_XSI,
  REL_CORE_PROPERTIES,
  REL_FONT,
  REL_FONT_TABLE,
  REL_FOOTER,
  REL_FOOTNOTES,
  REL_HEADER,
  REL_NUMBERING,
  REL_STYLES,
} from '../../ooxml/namespaces.js';
import {
  findRawPart,
  readRawPart,
  serializeNode,
  serializePart,
  type RawPart,
} from '../../ooxml/rawParts.js';
import { resolveTarget } from '../../ooxml/readUtils.js';
import type { Relationship } from '../../ooxml/types.js';
import { xmlDeclaration } from '../../ooxml/xmlUtils.js';
import { fontTableWith, footnotesXml, iconFonts, type PaperPieces } from './package.js';
import { buildStyles, numberingXml, stylesXml, wordNumberFormat } from './styles.js';
import {
  CONTENT_MARK,
  paragraphTexts,
  wordChild,
  wordChildren,
  wordElements,
  wordValue,
  type WordTemplate,
} from './template.js';
import { paragraphProps, spacer, twips } from './wordml.js';

const FORMAT = 'DOCX';
const NS_XMLNS = 'http://www.w3.org/2000/xmlns/';
/** Parts that belong to macros, which a filled document leaves behind. */
const MACRO_PARTS = /\/(vbaProject|wordVbaData|attachedToolbars|keyMapCustomizations)$/;

// ── Numbers the file has used ────────────────────────────────────────────

/** The first numbers free for what is added to the file. */
export interface FreeNumbers {
  list: number;
  abstractList: number;
  /** Added to the number of each note. */
  note: number;
  bookmark: number;
  drawing: number;
}

export function freeNumbers(template: WordTemplate): FreeNumbers {
  const { numbering, notes, main } = template.parts;
  const most = (elements: Element[], name: string): number =>
    elements.reduce((high, element) => Math.max(high, Number(wordValue(element, name)) || 0), 0);
  const root = numbering?.doc.documentElement;
  return {
    list: most(wordChildren(root, 'num'), 'numId') + 1,
    abstractList: most(wordChildren(root, 'abstractNum'), 'abstractNumId') + 1,
    note: most(wordChildren(notes?.doc.documentElement, 'footnote'), 'id'),
    bookmark: most(wordElements(main.doc, 'bookmarkStart'), 'id') + 1,
    // Word numbers drawings as they are made, and seldom past a few thousand.
    drawing: 50_000,
  };
}

/** The start of relationship ids no part of the file uses. */
export function freeRelationshipPrefix(template: WordTemplate): string {
  let prefix = 'sq';
  while (template.relationships.some(({ id }) => id.startsWith(prefix))) prefix += 'x';
  return prefix;
}

// ── Sections ─────────────────────────────────────────────────────────────

export type StoryKind = 'header' | 'footer';
export type StoryType = 'default' | 'first' | 'even';

/** The order Word wants a section's settings in. */
const SECTION_ORDER = [
  'headerReference',
  'footerReference',
  'footnotePr',
  'endnotePr',
  'type',
  'pgSz',
  'pgMar',
  'paperSrc',
  'pgBorders',
  'lnNumType',
  'pgNumType',
  'cols',
  'formProt',
  'vAlign',
  'noEndnote',
  'titlePg',
  'textDirection',
  'bidi',
  'rtlGutter',
  'docGrid',
  'printerSettings',
  'sectPrChange',
];

export interface SectionChange {
  setup: PageSetup;
  /** Whether the document's first page has running lines of its own. */
  different: boolean;
  /** The first of the document's sections carries on the template's. */
  isFirst: boolean;
  /** Writes the document's own header or footer, for those it has. */
  story: Partial<Record<StoryKind, (type: StoryType) => string>>;
}

/** The template's section, with what the document says differently. Gives the XML of `w:sectPr`. */
export function changedSection(template: WordTemplate, change: SectionChange): string {
  const { doc } = template.parts.main;
  const section = (template.section?.cloneNode(true) ??
    doc.createElementNS(NS_WML, 'w:sectPr')) as Element;
  const { setup, isFirst } = change;
  const place = (element: Element): void => {
    const rank = SECTION_ORDER.indexOf(element.localName);
    const next = wordChildren(section).find(
      (child) => SECTION_ORDER.indexOf(child.localName) > rank,
    );
    section.insertBefore(element, next ?? null);
  };
  const child = (local: string): Element => {
    const known = wordChild(section, local);
    if (known) return known;
    const made = doc.createElementNS(NS_WML, `w:${local}`);
    place(made);
    return made;
  };
  const set = (element: Element, name: string, value: string | number): void =>
    element.setAttributeNS(NS_WML, `w:${name}`, String(value));
  const remove = (element: Element | undefined): void => {
    element?.parentNode?.removeChild(element);
  };

  // Headers and footers.
  if (!isFirst && !change.different) remove(wordChild(section, 'titlePg'));
  if (change.different) child('titlePg');
  const settings = template.parts.settings?.doc.documentElement;
  const types: StoryType[] = [
    'default',
    ...(wordChild(section, 'titlePg') ? (['first'] as const) : []),
    ...(wordChild(settings, 'evenAndOddHeaders') ? (['even'] as const) : []),
  ];
  for (const kind of ['header', 'footer'] as const) {
    const write = change.story[kind];
    if (!write) continue;
    wordChildren(section, `${kind}Reference`).forEach(remove);
    for (const type of types) {
      const reference = doc.createElementNS(NS_WML, `w:${kind}Reference`);
      set(reference, 'type', type);
      reference.setAttributeNS(NS_R, 'r:id', write(type));
      place(reference);
    }
  }

  // The page, where it differs.
  const page = template.paper.page ?? {};
  const differs = (value: number, given: number | undefined): boolean =>
    given === undefined || Math.abs(value - given) > 0.05;
  if (!isFirst) set(child('type'), 'val', 'nextPage');
  if (differs(setup.width, page.width) || differs(setup.height, page.height)) {
    const size = child('pgSz');
    set(size, 'w', twips(setup.width));
    set(size, 'h', twips(setup.height));
    size.removeAttributeNS(NS_WML, 'code');
    if (setup.width > setup.height) set(size, 'orient', 'landscape');
    else size.removeAttributeNS(NS_WML, 'orient');
  }
  const gutter = (Number(wordValue(wordChild(section, 'pgMar'), 'gutter')) || 0) / 20;
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    if (!differs(setup.margins[side], page.margins?.[side])) continue;
    set(child('pgMar'), side, twips(setup.margins[side] - (side === 'left' ? gutter : 0)));
  }
  if (differs(setup.headerDistance, page.headerDistance)) {
    set(child('pgMar'), 'header', twips(setup.headerDistance));
  }
  if (differs(setup.footerDistance, page.footerDistance)) {
    set(child('pgMar'), 'footer', twips(setup.footerDistance));
  }
  if (setup.pages !== (page.pages ?? 'decimal')) {
    set(child('pgNumType'), 'fmt', wordNumberFormat(setup.pages));
  }
  if (setup.start !== null) set(child('pgNumType'), 'start', setup.start);
  else if (!isFirst) wordChild(section, 'pgNumType')?.removeAttributeNS(NS_WML, 'start');
  return serializeNode(section);
}

// ── Changing parts ───────────────────────────────────────────────────────

/**
 * A part with pieces of XML put into it. The pieces are written by this
 * package and go in as they are, so that they need not be parsed first.
 */
class PartEditor {
  private readonly pieces: string[] = [];

  constructor(private readonly part: RawPart) {
    const root = part.doc.documentElement;
    for (const [prefix, namespace] of [
      ['w', NS_WML],
      ['r', NS_R],
      ['wp', NS_WP_DRAWING],
    ] as const) {
      if (root.hasAttribute(`xmlns:${prefix}`) || root.namespaceURI === NS_RELATIONSHIPS) continue;
      root.setAttributeNS(NS_XMLNS, `xmlns:${prefix}`, namespace);
    }
  }

  insert(parent: Node, xml: string, before: Node | null = null): void {
    const mark = this.part.doc.createComment(`squisq-${this.pieces.length}`);
    this.pieces.push(xml);
    parent.insertBefore(mark, before);
  }

  toString(): string {
    return serializePart(this.part).replace(
      /<!--squisq-(\d+)-->/g,
      (_, index: string) => this.pieces[Number(index)]!,
    );
  }
}

/** `{[title]}` and the like, filled in with what the document says. */
export class TemplateText {
  private readonly unknown = new Set<string>();

  constructor(
    private readonly doc: MarkdownDocument,
    private readonly given: { title?: string; author?: string },
    private readonly now: Date,
  ) {}

  get warnings(): string[] {
    return [...this.unknown].map(
      (name) =>
        `The template asks for "{[${name}]}", which the document's frontmatter doesn't give.`,
    );
  }

  private value(name: string): string | null {
    const key = name.toLowerCase();
    if (key === CONTENT_MARK) return null;
    const value = this.doc.frontmatter?.[name] ?? this.doc.frontmatter?.[key];
    if (key === 'title' && this.given.title) return this.given.title;
    if (key === 'author' && this.given.author) return this.given.author;
    if (['string', 'number', 'boolean'].includes(typeof value)) {
      return String(value)
        .replace(/\s*\n\s*/g, ' ')
        .trim();
    }
    if (key === 'date') return formatHeaderFooterDate(this.now, 'long');
    this.unknown.add(name);
    return null;
  }

  /** Word cuts text into runs wherever it likes, so a name may be spread over several. */
  fill(part: RawPart): boolean {
    let changed = false;
    for (const paragraph of wordElements(part.doc, 'p')) {
      const texts = paragraphTexts(paragraph);
      const whole = texts.map((element) => element.textContent ?? '').join('');
      const found = [...whole.matchAll(/\{\[\s*([A-Za-z][\w-]*)\s*\]\}/g)].reverse();
      for (const match of found) {
        const value = this.value(match[1]!);
        if (value === null) continue;
        changed = true;
        const from = match.index;
        const to = from + match[0].length;
        let at = 0;
        let isPlaced = false;
        for (const element of texts) {
          const text = element.textContent ?? '';
          const start = Math.max(0, from - at);
          const end = Math.min(text.length, to - at);
          at += text.length;
          if (start >= text.length || end <= 0) continue;
          element.textContent = text.slice(0, start) + (isPlaced ? '' : value) + text.slice(end);
          element.setAttribute('xml:space', 'preserve');
          isPlaced = true;
        }
      }
    }
    return changed;
  }
}

// ── Filling ──────────────────────────────────────────────────────────────

export interface TemplatePieces extends PaperPieces {
  text: TemplateText;
}

const STYLE_REFERENCE = /(<w:(?:pStyle|rStyle|basedOn|next|link) w:val=")([^"]*)(")/g;

/** Word ids for our styles, and the styles the file has to be given. */
function mergeStyles(
  template: WordTemplate,
  pieces: TemplatePieces,
): { ids: Map<string, string>; added: string } {
  const taken = new Set(template.styles.ids);
  const ids = new Map<string, string>();
  const added: Array<{ id: string; xml: string }> = [];
  for (const { id, key, name, xml } of buildStyles(pieces.styleSheet).entries) {
    const known = (name && template.styleIds.get(name)) || template.styles.named(key)?.id;
    if (known) {
      ids.set(id, known);
      continue;
    }
    let free = id;
    for (let count = 2; taken.has(free); count++) free = `${id}${count}`;
    taken.add(free);
    ids.set(id, free);
    added.push({
      id: free,
      // Only one style can be what text without a style looks like.
      xml: xml.replace(` w:styleId="${id}"`, ` w:styleId="${free}"`).replace(' w:default="1"', ''),
    });
  }
  const rename = (xml: string): string => renameStyles(xml, ids);
  return { ids, added: added.map(({ xml }) => rename(xml)).join('') };
}

export function renameStyles(xml: string, ids: ReadonlyMap<string, string>): string {
  return xml.replace(STYLE_REFERENCE, (whole, open: string, id: string, close: string) =>
    ids.has(id) ? `${open}${ids.get(id)}${close}` : whole,
  );
}

export async function fillTemplate(
  template: WordTemplate,
  pieces: TemplatePieces,
): Promise<ArrayBuffer> {
  const { pkg, mainPath, parts } = template;
  const base = folderOf(mainPath);
  const zip = await JSZip.loadAsync(template.bytes);
  const styles = mergeStyles(template, pieces);
  const rename = (xml: string): string => renameStyles(xml, styles.ids);

  const write = (path: string, content: string | Uint8Array | ArrayBuffer): void => {
    zip.file(path, content, { createFolders: false });
  };
  const types = await readRawPart(pkg, '[Content_Types].xml', FORMAT);
  const describe = (path: string, type: string): void => {
    const element = types.doc.createElementNS(NS_CONTENT_TYPES, 'Override');
    element.setAttribute('PartName', `/${path}`);
    element.setAttribute('ContentType', type);
    types.doc.documentElement.appendChild(element);
  };
  const relationships = new Map<string, Relationship[]>();
  const relate = (path: string, relationship: Relationship): void => {
    relationships.set(path, [...(relationships.get(path) ?? []), relationship]);
  };
  const add = (path: string, content: string | Uint8Array | ArrayBuffer, type: string): void => {
    write(path, content);
    describe(path, type);
  };
  const addStory = (path: string, xml: string, type: string, rel: string, id?: string): void => {
    add(path, xml, type);
    relate(mainPath, {
      id: id ?? pieces.allocate(),
      type: rel,
      target: path.slice(base.length),
    });
  };
  const pathOf = (type: string): string | null => {
    const found = template.relationships.find((each) => each.type === type);
    return found ? template.pathOf(found.target) : null;
  };

  // The text.
  pieces.text.fill(parts.main);
  const main = new PartEditor(parts.main);
  const body = wordChild(parts.main.doc.documentElement, 'body')!;
  const { mark, section } = template;
  // The mark may be the last paragraph of a section, which then ends in one of its own.
  const isOwnSection = Boolean(mark && section && mark.contains(section));
  if (section && !isOwnSection) {
    main.insert(section.parentNode!, rename(pieces.lastSection), section);
    section.parentNode!.removeChild(section);
  }
  if (mark) {
    const end = isOwnSection
      ? `<w:p>${paragraphProps({ ...spacer(1).props, section: pieces.lastSection })}</w:p>`
      : '';
    main.insert(mark.parentNode!, rename(pieces.body + end), mark);
    mark.parentNode!.removeChild(mark);
  } else {
    const ends = section && !isOwnSection ? body.lastChild : null;
    for (const child of Array.from(body.childNodes)) {
      if (child !== ends) body.removeChild(child);
    }
    main.insert(body, rename(pieces.body), body.firstChild);
  }
  if (!section) main.insert(body, rename(pieces.lastSection));
  write(mainPath, main.toString());
  for (const [path, part] of parts.running) {
    if (pieces.text.fill(part)) write(path, serializePart(part));
  }

  // Styles, lists and notes.
  if (parts.styles) {
    const editor = new PartEditor(parts.styles);
    editor.insert(parts.styles.doc.documentElement, styles.added);
    write(pathOf(REL_STYLES)!, editor.toString());
  } else {
    addStory(
      `${base}styles.xml`,
      stylesXml(pieces.styleSheet),
      CONTENT_TYPE_DOCX_STYLES,
      REL_STYLES,
    );
  }
  if (parts.numbering) {
    const root = parts.numbering.doc.documentElement;
    const editor = new PartEditor(parts.numbering);
    const lists = pieces.numbering.parts();
    editor.insert(root, rename(lists.abstract), wordChild(root, 'num') ?? null);
    editor.insert(root, lists.lists, wordChild(root, 'numIdMacAtCleanup') ?? null);
    write(pathOf(REL_NUMBERING)!, editor.toString());
  } else {
    addStory(
      `${base}numbering.xml`,
      rename(numberingXml(pieces.numbering)),
      CONTENT_TYPE_DOCX_NUMBERING,
      REL_NUMBERING,
    );
  }
  let notesPath = `${base}footnotes.xml`;
  if (pieces.notes && parts.notes) {
    notesPath = pathOf(REL_FOOTNOTES)!;
    const editor = new PartEditor(parts.notes);
    editor.insert(parts.notes.doc.documentElement, rename(pieces.notes));
    write(notesPath, editor.toString());
  } else if (pieces.notes) {
    addStory(notesPath, rename(footnotesXml(pieces)), CONTENT_TYPE_DOCX_FOOTNOTES, REL_FOOTNOTES);
  }
  for (const { kind, name, xml, relId } of pieces.stories) {
    const isHeader = kind === 'header';
    addStory(
      `${base}${name}`,
      rename(xml),
      isHeader ? CONTENT_TYPE_DOCX_HEADER : CONTENT_TYPE_DOCX_FOOTER,
      isHeader ? REL_HEADER : REL_FOOTER,
      relId,
    );
  }
  for (const { part, ...relationship } of pieces.relationships) {
    const path =
      part === 'document.xml' ? mainPath : part === 'footnotes.xml' ? notesPath : `${base}${part}`;
    relate(path, relationship);
  }
  for (const { name, data, contentType } of pieces.images) {
    add(`${base}media/${name}`, data, contentType);
  }

  // The typefaces icons are drawn with.
  const icons = await iconFonts(pieces.icons);
  if (icons.length > 0) {
    const path = pathOf(REL_FONT_TABLE);
    const known = path ? await findRawPart(pkg, path, FORMAT) : null;
    const ids = icons.map((_, index) => `${freeRelationshipPrefix(template)}f${index + 1}`);
    const entries = icons.map((icon, index) => icon.xml(ids[index]!)).join('');
    const tablePath = path ?? `${base}fontTable.xml`;
    if (known) {
      const editor = new PartEditor(known);
      editor.insert(known.doc.documentElement, entries);
      write(tablePath, editor.toString());
    } else
      addStory(tablePath, fontTableWith(entries), CONTENT_TYPE_DOCX_FONT_TABLE, REL_FONT_TABLE);
    icons.forEach(({ name, data }, index) => {
      add(`${folderOf(tablePath)}fonts/${name}`, data, CONTENT_TYPE_DOCX_OBFUSCATED_FONT);
      relate(tablePath, { id: ids[index]!, type: REL_FONT, target: `fonts/${name}` });
    });
  }

  // What the file is: a document, without the macros a template may have.
  for (const element of Array.from(
    types.doc.getElementsByTagNameNS(NS_CONTENT_TYPES, 'Override'),
  )) {
    if (element.getAttribute('PartName')?.toLowerCase() === `/${mainPath}`.toLowerCase()) {
      element.setAttribute('ContentType', CONTENT_TYPE_DOCX_DOCUMENT);
    }
  }
  const dropped = template.relationships.filter(({ type }) => MACRO_PARTS.test(type));
  for (const { target } of dropped) {
    const path = template.pathOf(target);
    zip.remove(path);
    zip.remove(relationshipsPath(path));
    for (const element of Array.from(
      types.doc.getElementsByTagNameNS(NS_CONTENT_TYPES, 'Override'),
    )) {
      if (element.getAttribute('PartName')?.toLowerCase() === `/${path}`.toLowerCase()) {
        element.parentNode?.removeChild(element);
      }
    }
  }
  const droppedIds = new Set(dropped.map(({ id }) => id));
  if (droppedIds.size > 0 && !relationships.has(mainPath)) relationships.set(mainPath, []);
  for (const [path, added] of relationships) {
    write(
      relationshipsPath(path),
      await withRelationships(template, path, added, path === mainPath ? droppedIds : new Set()),
    );
  }
  await describeDocument(template, zip, pieces);
  write('[Content_Types].xml', serializePart(types));
  return zip.generateAsync({
    type: 'arraybuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

/** A part's folder, with its slash. */
export function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/') + 1);
}

function relationshipsPath(path: string): string {
  const base = folderOf(path);
  return `${base}_rels/${path.slice(base.length)}.rels`;
}

async function withRelationships(
  template: WordTemplate,
  path: string,
  added: readonly Relationship[],
  dropped: ReadonlySet<string>,
): Promise<string> {
  const part = await findRawPart(template.pkg, relationshipsPath(path), FORMAT);
  const known = part ?? {
    text: xmlDeclaration(),
    doc: emptyRelationships(template),
  };
  const root = known.doc.documentElement;
  for (const element of Array.from(root.childNodes)) {
    if (element.nodeType === 1 && dropped.has((element as Element).getAttribute('Id') ?? '')) {
      root.removeChild(element);
    }
  }
  for (const { id, type, target, targetMode } of added) {
    const element = known.doc.createElementNS(NS_RELATIONSHIPS, 'Relationship');
    element.setAttribute('Id', id);
    element.setAttribute('Type', type);
    element.setAttribute('Target', target);
    if (targetMode) element.setAttribute('TargetMode', targetMode);
    root.appendChild(element);
  }
  return serializePart(known);
}

function emptyRelationships(template: WordTemplate): Document {
  const { implementation } = template.parts.main.doc;
  return implementation.createDocument(NS_RELATIONSHIPS, 'Relationships', null);
}

/** The document's own title, author and dates, over those of the template. */
async function describeDocument(
  template: WordTemplate,
  zip: JSZip,
  pieces: TemplatePieces,
): Promise<void> {
  const found = template.pkg.rootRelationships.find(({ type }) => type === REL_CORE_PROPERTIES);
  const path = found ? resolveTarget('', found.target) : null;
  const part = path ? await findRawPart(template.pkg, path, FORMAT) : null;
  // A template without properties stays without: nothing in the file needs them.
  if (!path || !part) return;
  const root = part.doc.documentElement;
  const set = (namespace: string, qualified: string, value: string | undefined): void => {
    if (value === undefined) return;
    const local = qualified.split(':')[1]!;
    let element = root.getElementsByTagNameNS(namespace, local)[0] as Element | undefined;
    if (!element) {
      element = part.doc.createElementNS(namespace, qualified);
      root.appendChild(element);
    }
    element.textContent = value;
    if (namespace === NS_DCTERMS) element.setAttributeNS(NS_XSI, 'xsi:type', 'dcterms:W3CDTF');
  };
  const stamp = pieces.now.toISOString().replace(/\.\d+Z$/, 'Z');
  const { title, creator, description } = pieces.properties;
  // A template's title and author are those of the template, not of what is made with it.
  set(NS_DC, 'dc:title', title ?? '');
  set(NS_DC, 'dc:creator', creator);
  set(NS_DC, 'dc:description', description);
  set(NS_CORE_PROPERTIES, 'cp:lastModifiedBy', creator);
  set(NS_DCTERMS, 'dcterms:created', stamp);
  set(NS_DCTERMS, 'dcterms:modified', stamp);
  zip.file(path, serializePart(part), { createFolders: false });
}
