/**
 * What an Office package says about its own parts: which one is the document,
 * how they refer to each other, and what a person would call each of them.
 */

import { parseXml } from '../ooxml/reader.js';
import { baseDirOf, resolveTarget } from '../ooxml/readUtils.js';
import { entryTooLargeError, throwIfZipAborted } from '../shared/zipLimits.js';
import type { BoundedZipArchive } from '../shared/zipSafety.js';
import { attribute } from './partText.js';
import { shortName } from './reading.js';
import type { DocumentTextFormat } from './types.js';

const MAX_RELATIONSHIPS_BYTES = 4 * 1024 * 1024;
const ELEMENT = 1;

type OfficeFormat = Exclude<DocumentTextFormat, 'pdf'>;

/** By the name of the main part's root element. */
const FORMATS: ReadonlyMap<string, OfficeFormat> = new Map([
  ['document', 'docx'],
  ['workbook', 'xlsx'],
  ['presentation', 'pptx'],
]);

const MAIN_PART_NAMES: Readonly<Record<OfficeFormat, string>> = {
  docx: 'Document',
  xlsx: 'Workbook',
  pptx: 'Presentation',
};

const CONVENTIONAL_MAIN_PARTS = ['word/document.xml', 'xl/workbook.xml', 'ppt/presentation.xml'];

/** What to call a part, by the last segment of the relationship that leads to it. */
const PART_NAMES: ReadonlyMap<string, string> = new Map([
  ['chart', 'Chart'],
  ['chartEx', 'Chart'],
  ['commentAuthors', 'Comment authors'],
  ['comments', 'Comments'],
  ['connections', 'Data connections'],
  ['core-properties', 'Document properties'],
  ['custom-properties', 'Document properties'],
  ['customXml', 'Custom data'],
  ['customXmlProps', 'Custom data'],
  ['diagramData', 'Diagram'],
  ['diagramDrawing', 'Diagram'],
  ['drawing', 'Drawing'],
  ['endnotes', 'Endnotes'],
  ['extended-properties', 'Document properties'],
  ['externalLink', 'Linked workbook'],
  ['footer', 'Footer'],
  ['footnotes', 'Footnotes'],
  ['glossaryDocument', 'Building blocks'],
  ['handoutMaster', 'Handout master'],
  ['header', 'Header'],
  ['notesMaster', 'Notes master'],
  ['notesSlide', 'Notes'],
  ['people', 'People'],
  ['person', 'People'],
  ['pivotCacheDefinition', 'Pivot table data'],
  ['pivotCacheRecords', 'Pivot table data'],
  ['pivotTable', 'Pivot table'],
  ['queryTable', 'Data query'],
  ['settings', 'Document settings'],
  ['sharedStrings', 'Cell text'],
  ['slide', 'Slide outside the deck'],
  ['slideLayout', 'Slide layout'],
  ['slideMaster', 'Slide master'],
  ['styles', 'Styles'],
  ['table', 'Table'],
  ['tags', 'Tags'],
  ['threadedComment', 'Comments'],
  ['vmlDrawing', 'Drawing'],
]);

/** Parts that many slides share, so naming the first one would mislead. */
const SHARED_PARTS = new Set(['notesMaster', 'slide', 'slideLayout', 'slideMaster', 'theme']);

export interface Link {
  id: string;
  /** Last segment of the relationship type, such as `comments`. */
  type: string;
  target: string;
  external: boolean;
}

/** The relationships of each part, by the path of the part they belong to. */
export type Links = ReadonlyMap<string, readonly Link[]>;

/** The part a reader opens first, already parsed. */
export interface MainPart extends ParsedPart {
  path: string;
  /** Undefined when the package is not a document this module knows. */
  format?: OfficeFormat;
}

export interface PartName {
  source: string;
  /** Reading order: the main part, each slide or sheet with its own parts, the rest. */
  rank: number;
}

/** Members by path. Office ignores case in part names, so this does too. */
export class PartIndex {
  readonly paths: readonly string[];
  private readonly byName: ReadonlyMap<string, string>;
  private readonly sizes: ReadonlyMap<string, number>;

  constructor(
    readonly archive: BoundedZipArchive,
    /** The largest part to unpack. Reading stops if a part is larger than it says. */
    readonly maxBytes: number,
  ) {
    this.paths = archive.entries.map((entry) => entry.path);
    this.byName = new Map(this.paths.map((path) => [path.toLowerCase(), path]));
    this.sizes = new Map(archive.entries.map((entry) => [entry.path, entry.declaredSize ?? 0]));
  }

  sizeOf(path: string): number {
    return this.sizes.get(path) ?? 0;
  }

  isTooLarge(path: string): boolean {
    return this.sizeOf(path) > this.maxBytes;
  }

  find(path: string): string | undefined {
    return this.byName.get(path.toLowerCase());
  }
}

/** `word/_rels/document.xml.rels` belongs to `word/document.xml`. */
export function ownerOfRelationships(path: string): string | undefined {
  const match = /^(.*\/)?_rels\/([^/]*)\.rels$/i.exec(path);
  return match ? `${match[1] ?? ''}${match[2]}` : undefined;
}

export async function readLinks(parts: PartIndex, signal?: AbortSignal): Promise<Links> {
  const links = new Map<string, Link[]>();
  for (const path of parts.paths) {
    const owner = ownerOfRelationships(path);
    if (owner === undefined) continue;
    throwIfZipAborted(signal);
    const bytes = await parts.archive.read(path, MAX_RELATIONSHIPS_BYTES);
    // One that does not parse is reported when its text is read.
    const root = bytes && tryParse(bytes)?.document.documentElement;
    if (root) links.set(parts.find(owner) ?? owner, childElements(root).flatMap(readLink));
  }
  return links;
}

function readLink(element: Element): Link[] {
  const target = attribute(element, 'Target');
  if (!target) return [];
  const type = attribute(element, 'Type') ?? '';
  const external =
    attribute(element, 'TargetMode')?.toLowerCase() === 'external' ||
    /^[a-z][a-z\d+.-]*:/i.test(target);
  const id = attribute(element, 'Id') ?? '';
  return [{ id, type: type.slice(type.lastIndexOf('/') + 1), target, external }];
}

export async function readMainPart(parts: PartIndex, links: Links): Promise<MainPart | undefined> {
  const link = links.get('')?.find(({ type, external }) => type === 'officeDocument' && !external);
  const candidates = [
    ...(link ? [resolveTarget('', link.target)] : []),
    ...CONVENTIONAL_MAIN_PARTS,
  ];
  for (const candidate of candidates) {
    const path = parts.find(candidate);
    if (path === undefined) continue;
    if (parts.isTooLarge(path)) throw entryTooLargeError(path, parts.sizeOf(path), parts.maxBytes);
    const bytes = await parts.archive.read(path);
    const parsed = bytes && tryParse(bytes);
    if (parsed) {
      return { ...parsed, path, format: FORMATS.get(parsed.document.documentElement.localName) };
    }
  }
  return undefined;
}

/** Name every part that a relationship leads to, starting from the main part. */
export function nameParts(parts: PartIndex, links: Links, main?: MainPart): Map<string, PartName> {
  const names = new Map<string, PartName>();
  const pages = main ? listPages(main.document) : new Map<string, PartName>();
  const last = pages.size + 1;
  const queue: { path: string; page?: PartName }[] = [];
  if (main) {
    names.set(main.path, {
      source: main.format ? MAIN_PART_NAMES[main.format] : main.path,
      rank: 0,
    });
    queue.push({ path: main.path });
  }
  queue.push({ path: '' });

  // The list grows while it is read: each part found adds the parts it leads to.
  for (const { path, page: owner } of queue) {
    for (const link of links.get(path) ?? []) {
      if (link.external) continue;
      const target = parts.find(resolveTarget(baseDirOf(path), link.target));
      if (!target || names.has(target)) continue;
      const own = path === main?.path ? pages.get(link.id) : undefined;
      const page = own ?? (SHARED_PARTS.has(link.type) ? undefined : owner);
      const name = PART_NAMES.get(link.type) ?? target;
      names.set(
        target,
        own ?? (page ? named(`${name} (${page.source})`, page.rank) : named(name, last)),
      );
      queue.push({ path: target, page });
    }
  }
  return names;
}

/** Slides or sheets in the order the document gives them, by relationship id. */
function listPages(document: Document): Map<string, PartName> {
  const pages = new Map<string, PartName>();
  for (const list of childElements(document.documentElement)) {
    const isSheets = list.localName === 'sheets';
    if (!isSheets && list.localName !== 'sldIdLst') continue;
    for (const page of childElements(list)) {
      const id = relationshipId(page);
      const rank = pages.size + 1;
      const state = attribute(page, 'state') ?? 'visible';
      if (!id || pages.has(id)) continue;
      const source = isSheets
        ? `Sheet "${attribute(page, 'name') ?? rank}"${state === 'visible' ? '' : ' (hidden)'}`
        : `Slide ${rank}`;
      pages.set(id, named(source, rank));
    }
  }
  return pages;
}

function named(source: string, rank: number): PartName {
  return { source: shortName(source), rank };
}

/** `r:id`. A slide entry also has a plain `id`, which is something else. */
function relationshipId(element: Element): string | undefined {
  const { attributes } = element;
  for (let i = 0; i < attributes.length; i++) {
    const { localName, name, value } = attributes[i];
    if (localName === 'id' && name.includes(':')) return value;
  }
  return undefined;
}

function childElements(element: Element): Element[] {
  const children: Element[] = [];
  for (let node = element.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === ELEMENT) children.push(node as Element);
  }
  return children;
}

/** The part as markup, or undefined when it does not start like markup. */
export function decodeMarkup(bytes: Uint8Array): string | undefined {
  // Office accepts UTF-16 parts, with a byte order mark or without one.
  const [a, b] = bytes;
  const encoding =
    (a === 0xff && b === 0xfe) || (a === 0x3c && b === 0)
      ? 'utf-16le'
      : (a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c)
        ? 'utf-16be'
        : 'utf-8';
  if (!/^\s*</.test(new TextDecoder(encoding).decode(bytes.subarray(0, 256)))) return undefined;
  return new TextDecoder(encoding).decode(bytes);
}

export interface ParsedPart {
  document: Document;
  /**
   * The parser had to repair something, or left out an entity. Office would
   * refuse such a part or read it differently.
   */
  isDoubtful: boolean;
}

/** Parse a part, or return undefined when it is not well-formed markup. */
export function tryParse(bytes: Uint8Array): ParsedPart | undefined {
  const text = decodeMarkup(bytes);
  if (text === undefined) return undefined;
  try {
    let isDoubtful = false;
    const document = parseXml(text, undefined, () => {
      isDoubtful = true;
    });
    if (!document.documentElement) return undefined;
    return { document, isDoubtful: isDoubtful || document.doctype !== null };
  } catch {
    return undefined;
  }
}
