/**
 * Reads all the text of a Word, Excel or PowerPoint file.
 *
 * Walks every member of the archive rather than the parts a document normally
 * has, and decides what each one is from its content, not from its name. What
 * cannot be read as text is listed, so a caller never mistakes silence for a
 * document without text.
 */

import { baseDirOf, resolveTarget } from '../ooxml/readUtils.js';
import { declaredZipEntryCount } from '../shared/zipEntryCount.js';
import { throwIfZipAborted } from '../shared/zipLimits.js';
import type { BoundedZipArchive } from '../shared/zipSafety.js';
import {
  decodeMarkup,
  nameParts,
  ownerOfRelationships,
  PartIndex,
  readLinks,
  readMainPart,
  tryParse,
  type Links,
  type MainPart,
  type ParsedPart,
  type PartName,
} from './packageParts.js';
import { attribute, PartText, SharedStrings } from './partText.js';
import {
  addPieces,
  decodePlainText,
  isPdf,
  isZip,
  PICTURE_FILE,
  reasonForBinary,
  TextBudget,
  TextLimitReached,
  withinLimits,
  type FileToRead,
  type Reading,
} from './reading.js';
import type { DocumentText, UnreadReason } from './types.js';

const HTML_FILE = /\.x?html?$/i;

/** One package: the file itself, or one embedded in it. */
export interface Package {
  readonly file: FileToRead;
  readonly parts: PartIndex;
  readonly links: Links;
  readonly main?: MainPart;
  readonly names: ReadonlyMap<string, PartName>;
}

/** Find out what an archive is. One that is no Office file has no `main.format`. */
export async function openPackage(
  file: FileToRead,
  archive: BoundedZipArchive,
  { limits, maxPartBytes }: Pick<Reading, 'limits' | 'maxPartBytes'>,
): Promise<Package> {
  const parts = new PartIndex(archive, maxPartBytes);
  const links = await readLinks(parts, limits.signal);
  const main = await readMainPart(parts, links);
  return { file, parts, links, main, names: nameParts(parts, links, main) };
}

/** Read every part, and return the files among them. */
export async function readPackage(pkg: Package, reading: Reading): Promise<FileToRead[]> {
  const { file, parts, names, main } = pkg;
  const { budget, limits, result } = reading;
  reportShadowedEntries(pkg, result);
  const table = await readStringTable(pkg);
  const rankOf = (path: string): number =>
    names.get(ownerOfRelationships(path) ?? path)?.rank ?? Number.MAX_SAFE_INTEGER;
  const ordered = parts.paths
    .filter((path) => path !== table?.path)
    .map((path) => ({ path, rank: rankOf(path) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ path }) => path);
  const embedded: FileToRead[] = [];

  for (const path of ordered) {
    throwIfZipAborted(limits.signal);
    if (budget.exhausted) {
      addUnread(pkg, path, 'limit', result);
      continue;
    }
    if (parts.isTooLarge(path)) {
      // Mostly film and photographs. By its name, as it is not unpacked.
      addUnread(pkg, path, PICTURE_FILE.test(path) ? 'picture' : 'limit', result);
      continue;
    }
    const bytes = await parts.archive.read(path);
    parts.archive.release(path);
    if (!bytes?.byteLength) continue;

    const parsed = path === main?.path ? main : tryParse(bytes);
    if (parsed) {
      readMarkup(pkg, path, parsed, new PartText(budget, table?.strings), result);
    } else if (isZip(bytes) || isPdf(bytes)) {
      embedded.push({
        bytes,
        source: sourceOf(pkg, path),
        part: file.partPrefix + path,
        sourcePrefix: `${file.sourcePrefix}Embedded file ${path.slice(path.lastIndexOf('/') + 1)}: `,
        partPrefix: `${file.partPrefix}${path}!/`,
        depth: file.depth + 1,
      });
    } else {
      readOther(pkg, path, bytes, reading);
    }
  }

  // The sheets have now used the strings they need. What is left is text of
  // cells since cleared or deleted.
  if (table) readUnusedStrings(pkg, table, reading);
  return embedded;
}

/**
 * Two members can share a path. JSZip keeps one and Office may show the other,
 * so say that something in the archive went unread.
 */
function reportShadowedEntries({ file, parts }: Package, result: DocumentText): void {
  const declared = declaredZipEntryCount(file.bytes);
  if (declared !== undefined && declared > Object.keys(parts.archive.zip.files).length) {
    result.unread.push({ source: 'Archive', part: file.part, reason: 'malformed' });
  }
}

function readMarkup(
  pkg: Package,
  path: string,
  { document, isDoubtful }: ParsedPart,
  text: PartText,
  result: DocumentText,
): void {
  const root = document.documentElement;
  const hidden = root.localName === 'sld' && /^(?:0|false)$/.test(attribute(root, 'show') ?? '');
  const complete = withinLimits(() => {
    text.read(document);
    const owner = ownerOfRelationships(path);
    if (owner === undefined) return;
    for (const link of pkg.links.get(pkg.parts.find(owner) ?? owner) ?? []) {
      if (link.external) text.addLink(link.target);
    }
  });
  addPieces(
    result,
    sourceOf(pkg, path) + (hidden ? ' (hidden)' : ''),
    partOf(pkg, path),
    text.lines,
  );
  if (!complete) addUnread(pkg, path, 'limit', result);
  else if (isDoubtful) addUnread(pkg, path, 'malformed', result);
}

/** A part that is not well-formed markup: plain text, a web page, or binary. */
function readOther(pkg: Package, path: string, bytes: Uint8Array, reading: Reading): void {
  const { budget, result } = reading;
  const markup = decodeMarkup(bytes);
  const text = markup ?? decodePlainText(bytes);
  if (text === undefined) {
    addUnread(pkg, path, reasonForBinary(path), result);
    return;
  }
  if (!withinLimits(() => budget.take(text))) {
    addUnread(pkg, path, 'limit', result);
    return;
  }
  if (text.trim()) {
    result.pieces.push({
      source: sourceOf(pkg, path),
      kind: 'text',
      part: partOf(pkg, path),
      text,
    });
  }
  // Broken markup is returned as it is, and still counts as not understood.
  if (markup !== undefined && !HTML_FILE.test(path)) addUnread(pkg, path, 'malformed', result);
}

// ---- A workbook's string table ----

interface StringTable {
  path: string;
  strings: SharedStrings;
  /** What the part holds besides its strings, such as reading aids. */
  rest: PartText;
  /** Undefined when all of it was read. */
  unread?: UnreadReason;
}

async function readStringTable(pkg: Package): Promise<StringTable | undefined> {
  const { parts, links, main } = pkg;
  if (main?.format !== 'xlsx') return undefined;
  const link = links
    .get(main.path)
    ?.find(({ type, external }) => type === 'sharedStrings' && !external);
  const path = link && parts.find(resolveTarget(baseDirOf(main.path), link.target));
  // A table that is too large or does not parse is reported with the other parts.
  if (!path || parts.isTooLarge(path)) return undefined;
  const bytes = await parts.archive.read(path);
  const parsed = bytes && tryParse(bytes);
  if (!parsed) return undefined;
  parts.archive.release(path);

  // Counted when a cell uses a string, not here: one string can fill many cells.
  const rest = new PartText(new TextBudget(Number.POSITIVE_INFINITY));
  const strings: string[] = [];
  const complete = withinLimits(() => rest.readStringTable(parsed.document, strings));
  return {
    path,
    strings: new SharedStrings(strings),
    rest,
    unread: complete ? (parsed.isDoubtful ? 'malformed' : undefined) : 'limit',
  };
}

function readUnusedStrings(pkg: Package, table: StringTable, { budget, result }: Reading): void {
  const { path, strings, rest } = table;
  const complete = withinLimits(() => {
    if (budget.exhausted) throw new TextLimitReached();
    for (const line of strings.unused()) {
      if (line.trim()) rest.lines.text.push(budget.take(line));
    }
  });
  addPieces(result, `${sourceOf(pkg, path)} (in no cell)`, partOf(pkg, path), rest.lines);
  const reason = complete ? table.unread : 'limit';
  if (reason) addUnread(pkg, path, reason, result);
}

// ---- Results ----

function addUnread(pkg: Package, path: string, reason: UnreadReason, result: DocumentText): void {
  result.unread.push({ source: sourceOf(pkg, path), part: partOf(pkg, path), reason });
}

function partOf({ file }: Package, path: string): string {
  return file.partPrefix + path;
}

function sourceOf({ file, names, parts }: Package, path: string): string {
  const owner = ownerOfRelationships(path);
  const name = names.get(owner === undefined ? path : (parts.find(owner) ?? owner));
  return file.sourcePrefix + (name?.source ?? path);
}
