/**
 * Reads all the text of a PDF file.
 *
 * pdf.js does the parsing. By itself it hides what it could not read, and its
 * text content is only what somebody could select on a page. So each page is
 * read twice. Once strictly, where any flaw or picture ends the reading: a page
 * that gets through is complete. And once leniently, for what there is to save
 * and for the drawing operators, which have the text that a reader never sees.
 */

import { loadPdfjsWithWorker, type PdfjsModule } from '../pdf/pdfjs.js';
import { ConversionError } from '../registry/errors.js';
import { throwIfZipAborted } from '../shared/zipLimits.js';
import { drawnLines, type FontShape, type OperatorList } from './drawnText.js';
import { tryParse } from './packageParts.js';
import { PartText } from './partText.js';
import {
  addPieces,
  noLines,
  shortName,
  TextBudget,
  withinLimits,
  type FileToRead,
  type Lines,
  type Reading,
} from './reading.js';
import { DOCUMENT_TEXT_KINDS } from './types.js';
import type { DocumentText, DocumentTextKind, UnreadReason } from './types.js';

/** How many earlier saved versions to look into, the newest first. */
const MAX_EARLIER_VERSIONS = 10;
/** The names of places in a document are mostly numbers. A long one can be more. */
const LONG_NAME = 20;
/** Notes that are sound, film or a model in three dimensions. */
const MEDIA = new Set(['3D', 'Movie', 'RichMedia', 'Screen', 'Sound']);
/**
 * What a letter becomes when its font does not say which one it is. Symbol
 * fonts use U+F000 to U+F0FF, for bullets and the like.
 */
const NO_LETTER = /(?![\s\uf000-\uf0ff])[\p{Cc}\p{Co}\ufffd]/gu;
/** A page with more of them than this may lack all its digits, for one. */
const TOLERATED = 0.02;

// ---- The parts of pdf.js used here. Its answers come from the file, so nothing in them is sure. ----

interface Pdf {
  numPages: number;
  isPureXfa?: boolean;
  getPage(number: number): Promise<Page>;
  getMetadata(): Promise<{
    info?: Record<string, unknown>;
    metadata?: { getRaw?(): unknown } | null;
  }>;
  getOutline(): Promise<OutlineItem[] | null>;
  getAttachments(): Promise<Record<string, Attachment> | null>;
  getJSActions(): Promise<unknown>;
  getFieldObjects(): Promise<Record<string, FieldObject[]> | null>;
  getDestinations(): Promise<Record<string, unknown> | null>;
  getOptionalContentConfig(): Promise<{ getGroups(): Record<string, { name?: unknown }> | null }>;
  destroy(): Promise<void>;
}

interface Page {
  view: number[];
  commonObjs: { has(id: string): boolean; get(id: string): unknown };
  getTextContent(): Promise<{ items: TextItem[] }>;
  getOperatorList(options: { intent: string }): Promise<OperatorList>;
  getAnnotations(options: { intent: string }): Promise<Annotation[]>;
  getStructTree(): Promise<unknown>;
  getJSActions(): Promise<unknown>;
  getXfa(): Promise<unknown>;
  cleanup(): void;
}

interface TextItem {
  str?: string;
  hasEOL?: boolean;
  width?: number;
  transform?: number[];
}

interface OutlineItem {
  title?: unknown;
  unsafeUrl?: unknown;
  attachment?: Attachment;
  items?: OutlineItem[];
}

interface Attachment {
  filename?: unknown;
  description?: unknown;
  content?: unknown;
}

interface FieldObject {
  id?: unknown;
  name?: unknown;
  value?: unknown;
  defaultValue?: unknown;
  items?: unknown;
  actions?: unknown;
}

interface Annotation {
  id?: unknown;
  subtype?: unknown;
  contentsObj?: { str?: unknown };
  titleObj?: { str?: unknown };
  richText?: { str?: unknown };
  textContent?: unknown;
  unsafeUrl?: unknown;
  fieldName?: unknown;
  fieldValue?: unknown;
  defaultFieldValue?: unknown;
  alternativeText?: unknown;
  exportValue?: unknown;
  options?: unknown;
  actions?: unknown;
  attachment?: Attachment;
  file?: Attachment;
}

// ---- One file ----

/**
 * Read a PDF, and return the files attached to it.
 *
 * @throws ConversionError when nothing in it can be read: `unsupported-input`
 *   for a password, `missing-dependency` without the worker of pdf.js,
 *   `invalid-input` otherwise. Nothing is added to the result then.
 */
export async function readPdf(file: FileToRead, reading: Reading): Promise<FileToRead[]> {
  const { limits, result } = reading;
  const pdfjs = await loadPdfjsWithWorker();
  const opened: Pdf[] = [];
  const open = async (bytes: Uint8Array, options: Record<string, unknown>): Promise<Pdf> => {
    throwIfZipAborted(limits.signal);
    const pdf = await openPdf(pdfjs, bytes, reading.cMapUrl, options);
    opened.push(pdf);
    return pdf;
  };

  try {
    const lenient = await open(file.bytes, {});
    const strict = await attempt(() => open(file.bytes, { stopAtErrors: true }));
    const isDamaged = strict === undefined;
    if (isDamaged)
      result.unread.push({ source: file.source, part: file.part, reason: 'malformed' });

    const from = result.pieces.length;
    const current = new Version(pdfjs, lenient, strict, file, reading);
    const attached = await current.read();
    if (current.hasForm) {
      const form = await attempt(() => open(file.bytes, { enableXfa: true }));
      await current.readForm(form);
    }

    const versions = earlierVersions(file.bytes);
    const known = new Set(result.pieces.slice(from).flatMap(({ text }) => linesOf(text)));
    for (const [index, end] of versions.entries()) {
      if (index >= MAX_EARLIER_VERSIONS || reading.budget.exhausted) {
        current.addUnread('Earlier versions', 'versions', 'limit');
        break;
      }
      const old = await attempt(() => open(file.bytes.subarray(0, end), {}));
      if (!old) {
        current.addUnread('An earlier version', 'versions', 'malformed');
        continue;
      }
      attached.push(...(await readOldVersion(pdfjs, old, file, reading, known, attached)));
      await old.destroy();
    }
    return attached;
  } finally {
    await Promise.all(opened.map((pdf) => pdf.destroy()));
  }
}

async function openPdf(
  pdfjs: PdfjsModule,
  bytes: Uint8Array,
  cMapUrl: string | undefined,
  options: Record<string, unknown>,
): Promise<Pdf> {
  try {
    return (await pdfjs.getDocument({
      // A copy, because pdf.js takes the buffer away from its owner.
      data: bytes.slice(),
      cMapUrl: characterMaps(cMapUrl),
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      // No picture is decoded. In a strict reading, one ends the list of operators.
      maxImageSize: 0,
      verbosity: 0,
      ...options,
    }).promise) as Pdf;
  } catch (cause: unknown) {
    if (cause instanceof Error && cause.name === 'PasswordException') {
      throw new ConversionError(
        'unsupported-input',
        'This PDF file is protected with a password.',
        {
          format: 'pdf',
          cause,
        },
      );
    }
    // What is wrong with a file comes from the worker, as one of pdf.js's own errors.
    if (cause instanceof Error && cause.name === 'Error') {
      throw new ConversionError('missing-dependency', 'pdf.js could not load its worker file.', {
        format: 'pdf',
        hint: 'Pass the address of pdf.worker.mjs to configurePdfWorker().',
        cause,
      });
    }
    throw new ConversionError('invalid-input', 'This PDF file is damaged, or is not a PDF file.', {
      format: 'pdf',
      cause,
    });
  }
}

/**
 * Each time a PDF is changed, a program can add the changes to its end and keep
 * all that was there. Returns where such earlier versions end, the newest first.
 */
function earlierVersions(bytes: Uint8Array): number[] {
  const marker = [0x25, 0x25, 0x45, 0x4f, 0x46]; // %%EOF
  const header = Math.max(0, latin1(bytes, 0, 1024).indexOf('%PDF-'));
  const versions = new Map<number, number>();
  for (let at = bytes.indexOf(0x25); at >= 0; at = bytes.indexOf(0x25, at + 1)) {
    if (!marker.every((byte, index) => bytes[at + index] === byte)) continue;
    // The end of a file that is inside this one points to nowhere in this one.
    const table = /startxref\s+(\d{1,15})\s*$/.exec(latin1(bytes, Math.max(0, at - 64), at));
    const start = table ? Number(table[1]) + header : bytes.length;
    if (start >= at || !/^\s*(?:xref|\d+\s+\d+\s+obj)/.test(latin1(bytes, start, start + 64))) {
      continue;
    }
    if (!versions.has(start)) versions.set(start, at + marker.length);
  }
  return [...versions.values()].slice(0, -1).reverse();
}

/** Add the lines that a version has and no later one does. */
async function readOldVersion(
  pdfjs: PdfjsModule,
  pdf: Pdf,
  file: FileToRead,
  reading: Reading,
  known: Set<string>,
  attached: readonly FileToRead[],
): Promise<FileToRead[]> {
  const { budget, result } = reading;
  const old: DocumentText = { format: 'pdf', pieces: [], unread: [] };
  // Most of it is known, and does not count: only what is new must fit in the rest.
  const version = new Version(pdfjs, pdf, undefined, file, {
    ...reading,
    result: old,
    budget: new TextBudget(budget.limit + budget.remaining),
  });
  const files = await version.read();
  for (const { source, part, text } of old.pieces) {
    const lines = linesOf(text).filter((line) => !known.has(line));
    for (const line of lines) known.add(line);
    if (lines.length === 0) continue;
    if (withinLimits(() => budget.take(lines.join('\n')))) {
      result.pieces.push({ source, kind: 'deleted', part, text: lines.join('\n') });
    } else {
      old.unread.push({ source, part, reason: 'limit' });
    }
  }
  const listed = new Set(result.unread.map(({ part, reason }) => `${reason} ${part}`));
  result.unread.push(...old.unread.filter(({ part, reason }) => !listed.has(`${reason} ${part}`)));
  return files.filter(
    ({ bytes, part }) => !attached.some((other) => isSameFile(other, part, bytes)),
  );
}

// ---- One version of a file ----

class Version {
  hasForm = false;
  private readonly attached: FileToRead[] = [];
  private readonly unread = new Set<string>();
  /** Form fields and notes that a page showed. */
  private readonly shown = new Set<unknown>();

  constructor(
    private readonly pdfjs: PdfjsModule,
    private readonly pdf: Pdf,
    /** The same file, opened to fail at any flaw. Not there for an old version. */
    private readonly strict: Pdf | undefined,
    private readonly file: FileToRead,
    private readonly reading: Reading,
  ) {}

  async read(): Promise<FileToRead[]> {
    const { budget, limits, maxPages } = this.reading;
    const { numPages } = this.pdf;
    for (let number = 1; number <= numPages; number++) {
      throwIfZipAborted(limits.signal);
      if (budget.exhausted || number > maxPages) {
        this.addUnread(
          number === numPages ? `Page ${number}` : `Pages ${number} to ${numPages}`,
          `pages/${number}`,
          'limit',
        );
        break;
      }
      await this.readPage(number);
    }
    await this.readRest();
    return this.attached;
  }

  addUnread(source: string, part: string, reason: UnreadReason): void {
    const entry = `${reason} ${part}`;
    if (this.unread.has(entry)) return;
    this.unread.add(entry);
    const { partPrefix, sourcePrefix } = this.file;
    this.reading.result.unread.push({
      source: sourcePrefix + source,
      part: partPrefix + part,
      reason,
    });
  }

  /** Run a step that a damaged file can make fail, and list the part when it does. */
  private async readOrList<Result>(
    source: string,
    part: string,
    step: () => Promise<Result>,
  ): Promise<Result | undefined> {
    try {
      return await step();
    } catch {
      this.addUnread(source, part, 'malformed');
      return undefined;
    }
  }

  private async readPage(number: number): Promise<void> {
    const name = `Page ${number}`;
    const part = `pages/${number}`;
    const page = await this.readOrList(name, part, () => this.pdf.getPage(number));
    if (!page) return;
    const strict = this.strict && (await attempt(() => this.strict!.getPage(number)));
    const complete = strict && (await attempt(() => strict.getTextContent()));
    const { items = [] } =
      complete ?? (await this.readOrList(name, part, () => page.getTextContent())) ?? {};
    const text = joinItems(items);
    if ((this.strict && !complete) || isUnreadable(text)) this.addUnread(name, part, 'malformed');

    const operators = await this.readOrList(name, part, () =>
      page.getOperatorList({ intent: 'any' }),
    );
    if (complete && operators) {
      // pdf.js does not say that it stopped at a picture, only stops.
      const upToPicture = await attempt(() => strict!.getOperatorList({ intent: 'any' }));
      if (!upToPicture || upToPicture.fnArray.length < operators.fnArray.length) {
        this.addUnread(name, part, 'picture');
      }
    }

    const found = new Collector(this.reading.budget);
    const elsewhere = { outside: '', invisible: '', drawing: '' };
    const looks: string[] = [];
    if (operators) {
      const fontOf = (id: unknown): FontShape | undefined =>
        typeof id === 'string' && page.commonObjs.has(id)
          ? (page.commonObjs.get(id) as FontShape)
          : undefined;
      const { OPS: ops = {} } = this.pdfjs;
      for (const { place, text: line } of drawnLines(operators, { ops, view: page.view, fontOf })) {
        if (place === 'annotation') looks.push(line);
        else elsewhere[place] += `${line}\n`;
      }
    }
    const structure = await this.readOrList(name, part, () => page.getStructTree());
    const scripts = await this.readOrList(name, part, () => page.getJSActions());
    this.write(name, part, found, () => {
      found.add('text', text);
      for (const alternative of alternativesOf(structure)) found.add('detail', alternative);
      for (const script of stringsOf(scripts)) found.add('script', script);
    });
    this.writeText(`${name} (outside the page)`, part, elsewhere.outside);
    this.writeText(`${name} (with invisible characters)`, part, elsewhere.invisible);
    this.writeText(`${name} (patterns and masks)`, part, elsewhere.drawing);

    const annotations = await this.readOrList(name, part, () =>
      page.getAnnotations({ intent: 'any' }),
    );
    this.readAnnotations(name, part, annotations ?? [], looks);
    page.cleanup();
    strict?.cleanup();
  }

  private readAnnotations(
    page: string,
    pagePart: string,
    annotations: readonly Annotation[],
    looks: readonly string[],
  ): void {
    const found = new Collector(this.reading.budget);
    this.write(`${page} (notes and fields)`, `${pagePart}/annotations`, found, () => {
      for (const annotation of annotations) {
        this.shown.add(annotation.id);
        found.add('text', annotation.contentsObj?.str);
        found.add('text', annotation.richText?.str);
        for (const value of stringsOf(annotation.fieldValue)) found.add('text', value);
        found.add('text', stringsOf(annotation.textContent).join('\n'));
        found.add('link', annotation.unsafeUrl);
        for (const script of stringsOf(annotation.actions)) found.add('script', script);
        found.add('detail', annotation.titleObj?.str);
        found.add('detail', annotation.fieldName);
        found.add('detail', annotation.alternativeText);
        found.add('detail', annotation.exportValue);
        for (const value of stringsOf(annotation.defaultFieldValue)) found.add('detail', value);
        for (const value of stringsOf(annotation.options)) found.add('detail', value);
      }
      // Mostly the values and notes again, as they are drawn.
      for (const line of looks) if (!found.has(line)) found.add('text', line);
    });
    if (annotations.some(({ subtype }) => MEDIA.has(String(subtype)))) {
      this.addUnread(page, pagePart, 'binary');
    }
    for (const { attachment, file } of annotations) {
      if (attachment) this.attach(attachment);
      if (file) this.attach(file);
    }
  }

  /** What belongs to the document, not to a page. */
  private async readRest(): Promise<void> {
    const { pdf } = this;
    const scripts = new Collector(this.reading.budget);
    const actions = await this.readOrList('Document', 'scripts', () => pdf.getJSActions());
    this.write('Document', 'scripts', scripts, () => {
      for (const script of stringsOf(actions)) scripts.add('script', script);
    });
    await this.readOutline();
    await this.readProperties();
    await this.readFields();
    await this.readNames();
    const attachments = await this.readOrList('Attached files', 'attachments', () =>
      pdf.getAttachments(),
    );
    for (const attachment of Object.values(attachments ?? {})) this.attach(attachment);
  }

  private async readOutline(): Promise<void> {
    const found = new Collector(this.reading.budget);
    const outline = await this.readOrList('Bookmarks', 'bookmarks', () => this.pdf.getOutline());
    const rest = [...(outline ?? [])].reverse();
    this.write('Bookmarks', 'bookmarks', found, () => {
      for (let item = rest.pop(); item; item = rest.pop()) {
        found.add('text', item.title);
        found.add('link', item.unsafeUrl);
        if (item.attachment) this.attach(item.attachment);
        for (const inner of [...(item.items ?? [])].reverse()) rest.push(inner);
      }
    });
  }

  private async readProperties(): Promise<void> {
    const found = new Collector(this.reading.budget);
    const source = 'Document properties';
    const { info = {}, metadata } =
      (await this.readOrList(source, 'properties', () => this.pdf.getMetadata())) ?? {};
    this.hasForm = info.IsXFAPresent === true;
    const { Custom: custom, ...standard } = info;
    this.write(source, 'properties', found, () => {
      for (const [key, value] of Object.entries({ ...standard, ...(custom as object) })) {
        if (typeof value === 'string' && !DERIVED.has(key)) found.add('text', `${key}: ${value}`);
      }
    });
    const raw = metadata?.getRaw?.();
    if (typeof raw !== 'string' || !raw.trim()) return;
    const parsed = tryParse(new TextEncoder().encode(raw));
    const text = new PartText(this.reading.budget);
    const complete = withinLimits(() => {
      if (parsed) text.read(parsed.document);
      else text.lines.text.push(this.reading.budget.take(raw));
    });
    this.addLines(source, 'metadata', text.lines);
    if (!complete) this.addUnread(source, 'metadata', 'limit');
    else if (!parsed || parsed.isDoubtful) this.addUnread(source, 'metadata', 'malformed');
  }

  /** Fields that are on no page. */
  private async readFields(): Promise<void> {
    const found = new Collector(this.reading.budget);
    const fields = await this.readOrList('Form', 'fields', () => this.pdf.getFieldObjects());
    this.write('Form', 'fields', found, () => {
      for (const field of Object.values(fields ?? {}).flat()) {
        if (this.shown.has(field.id)) continue;
        for (const value of stringsOf(field.value)) found.add('text', value);
        for (const script of stringsOf(field.actions)) found.add('script', script);
        found.add('detail', field.name);
        for (const value of stringsOf(field.defaultValue)) found.add('detail', value);
        for (const value of stringsOf(field.items)) found.add('detail', value);
      }
    });
  }

  private async readNames(): Promise<void> {
    const found = new Collector(this.reading.budget);
    const source = 'Names of layers and places';
    const layers = await this.readOrList(source, 'names', async () =>
      (await this.pdf.getOptionalContentConfig()).getGroups(),
    );
    const places = await this.readOrList(source, 'names', () => this.pdf.getDestinations());
    this.write(source, 'names', found, () => {
      for (const { name } of Object.values(layers ?? {})) found.add('detail', name);
      for (const name of Object.keys(places ?? {})) {
        if (name.length >= LONG_NAME) found.add('detail', name);
      }
    });
  }

  /** A form in Adobe's own format. Its words are read. Its scripts and spare data are not. */
  async readForm(form: Pdf | undefined): Promise<void> {
    this.addUnread('Form', 'form', 'unsupported');
    if (!form?.isPureXfa) return;
    for (let number = 1; number <= Math.min(form.numPages, this.reading.maxPages); number++) {
      const layout = await attempt(async () => (await form.getPage(number)).getXfa());
      const found = new Collector(this.reading.budget);
      this.write(`Form, page ${number}`, `form/${number}`, found, () => {
        for (const text of formText(layout)) found.add('text', text);
      });
      if (this.reading.budget.exhausted) return;
    }
  }

  private attach({ content, description, filename }: Attachment): void {
    const name = typeof filename === 'string' && filename ? shortName(filename) : 'unnamed';
    const part = `attachments/${name}`;
    const found = new Collector(this.reading.budget);
    this.write(`Attached file ${name}`, part, found, () => {
      found.add('detail', filename);
      found.add('detail', description);
    });
    if (!ArrayBuffer.isView(content)) {
      this.addUnread(`Attached file ${name}`, part, 'malformed');
      return;
    }
    const bytes = new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
    const { depth, partPrefix, sourcePrefix } = this.file;
    const path = partPrefix + part;
    // A note on a page can lead to a file that the document lists as well.
    if (this.attached.some((other) => isSameFile(other, path, bytes))) return;
    this.attached.push({
      bytes,
      source: `${sourcePrefix}Attached file ${name}`,
      part: path,
      sourcePrefix: `${sourcePrefix}Attached file ${name}: `,
      partPrefix: `${partPrefix}${part}!/`,
      depth: depth + 1,
    });
  }

  private writeText(source: string, part: string, text: string): void {
    const found = new Collector(this.reading.budget);
    this.write(source, part, found, () => found.add('text', text.trimEnd()));
  }

  /** Collect lines, keep what was found when a limit is reached, and say so. */
  private write(source: string, part: string, found: Collector, collect: () => void): void {
    const complete = withinLimits(collect);
    this.addLines(source, part, found.lines);
    if (!complete) this.addUnread(source, part, 'limit');
  }

  private addLines(source: string, part: string, lines: Lines): void {
    const { partPrefix, sourcePrefix } = this.file;
    addPieces(this.reading.result, sourcePrefix + source, partPrefix + part, lines);
  }
}

/** What pdf.js works out itself, and adds to the document's own properties. */
const DERIVED = new Set(['PDFFormatVersion', 'EncryptFilterName']);

/** Lines by kind, each once: a note's text is there as plain and as rich text. */
class Collector {
  readonly lines: Lines = noLines();
  private readonly seen = new Set<string>();

  constructor(private readonly budget: TextBudget) {}

  add(kind: DocumentTextKind, text: unknown): void {
    if (typeof text !== 'string' || !text.trim() || this.seen.has(text)) return;
    this.seen.add(text);
    this.lines[kind].push(this.budget.take(text));
  }

  has(line: string): boolean {
    return DOCUMENT_TEXT_KINDS.some((kind) => this.lines[kind].some((text) => text.includes(line)));
  }
}

// ---- Content ----

function isSameFile(file: FileToRead, part: string, bytes: Uint8Array): boolean {
  return (
    file.part === part &&
    file.bytes.length === bytes.length &&
    file.bytes.every((byte, index) => byte === bytes[index])
  );
}

/** The text of a page, in the order in which it was written. */
function joinItems(items: readonly TextItem[]): string {
  let text = '';
  let end: { x: number; y: number } | undefined;
  for (const { hasEOL, str = '', transform = [], width = 0 } of items) {
    const [a = 0, b = 0, , height = 0, x = 0, y = 0] = transform;
    // pdf.js marks gaps and new lines, but not where a line goes back to its
    // start, nor between the page and a drawing on it.
    if (end && str.trim() && /\S$/.test(text) && a > 0 && b === 0) {
      if (Math.abs(y - end.y) > Math.abs(height) / 2) text += '\n';
      else if (x < end.x - a) text += ' ';
    }
    text += str;
    if (hasEOL) text += '\n';
    if (str.trim()) end = { x: x + width, y };
  }
  return text.trimEnd();
}

/** Whether letters are missing from a text. */
function isUnreadable(text: string): boolean {
  const letters = text.replace(/\s/g, '').length;
  return letters > 0 && (text.match(NO_LETTER)?.length ?? 0) / letters > TOLERATED;
}

/** Every string inside a value: a list of choices, or scripts by the event that starts them. */
function stringsOf(value: unknown, depth = 0): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object' || value === null || depth > 4) return [];
  const inner = value instanceof Map ? [...value.values()] : Object.values(value);
  return inner.flatMap((entry) => stringsOf(entry, depth + 1));
}

/** Descriptions of pictures, for people who cannot see them. */
function alternativesOf(structure: unknown): string[] {
  const found: string[] = [];
  const rest = [structure];
  while (rest.length > 0) {
    const node = rest.pop() as { alt?: unknown; children?: unknown } | null | undefined;
    if (typeof node?.alt === 'string') found.push(node.alt);
    if (Array.isArray(node?.children)) rest.push(...[...node.children].reverse());
  }
  return found;
}

/** The words of a form, which pdf.js returns as elements of a web page. */
function formText(layout: unknown): string[] {
  const found: string[] = [];
  const rest = [layout];
  while (rest.length > 0) {
    const node = rest.pop() as
      | { value?: unknown; attributes?: Record<string, unknown>; children?: unknown }
      | null
      | undefined;
    for (const text of [node?.value, node?.attributes?.value, node?.attributes?.textContent]) {
      if (typeof text === 'string') found.push(text);
    }
    if (Array.isArray(node?.children)) rest.push(...[...node.children].reverse());
  }
  return found;
}

function linesOf(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function latin1(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to));
}

/** Run a step that a damaged file can make fail. */
async function attempt<Result>(step: () => Promise<Result>): Promise<Result | undefined> {
  try {
    return await step();
  } catch {
    return undefined;
  }
}

interface NodeProcess {
  getBuiltinModule?(id: 'node:url'): { fileURLToPath(url: URL): string };
}

/** Node reads these from disk, so there pdf.js wants a path. */
function characterMaps(configured: string | undefined): string | undefined {
  const { process } = globalThis as { process?: NodeProcess };
  const url = process?.getBuiltinModule?.('node:url');
  if (!url) return configured;
  try {
    if (configured !== undefined) {
      return configured.startsWith('file:') ? url.fileURLToPath(new URL(configured)) : configured;
    }
    return url.fileURLToPath(new URL('./cmaps/', import.meta.resolve('pdfjs-dist/package.json')));
  } catch {
    // Bundled, without pdf.js in a folder of its own.
    return configured;
  }
}
