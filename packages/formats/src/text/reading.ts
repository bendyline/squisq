/** What the readers of each format share: where text goes, and its limits. */

import type { BoundedZipArchive, ZipSafetyLimits } from '../shared/zipSafety.js';
import { DOCUMENT_TEXT_KINDS } from './types.js';
import type { DocumentText, DocumentTextKind, UnreadReason } from './types.js';

const MAX_SOURCE_LENGTH = 120;
/** Text files have no zero bytes. Git looks this far for one, too. */
const PLAIN_TEXT_SAMPLE = 8 * 1024;

export const PICTURE_FILE =
  /\.(?:png|jpe?g|jfif|gif|bmp|tiff?|webp|emf|wmf|emz|wmz|ico|wdp|heic|avif)$/i;

export class TextLimitReached extends Error {}

/** Markup is nested deeper than any real document. */
export class MarkupTooDeep extends Error {}

/** Counts text as it is collected, so repeated strings cannot fill memory. */
export class TextBudget {
  exhausted = false;
  private left: number;

  constructor(readonly limit: number) {
    this.left = limit;
  }

  get remaining(): number {
    return Math.max(0, this.left);
  }

  take(text: string): string {
    this.left -= text.length;
    if (this.left < 0) {
      this.exhausted = true;
      throw new TextLimitReached();
    }
    return text;
  }
}

/** Shared by a file and everything embedded in it. */
export interface Reading {
  readonly result: DocumentText;
  readonly budget: TextBudget;
  readonly limits: ZipSafetyLimits;
  readonly maxPartBytes: number;
  readonly maxPages: number;
  readonly cMapUrl?: string;
  /** Every archive opened so far. Together they stay within one byte budget. */
  readonly archives: BoundedZipArchive[];
}

/** A file on its own, or one found inside another. */
export interface FileToRead {
  readonly bytes: Uint8Array;
  /** What its container calls it, and where it is there. */
  readonly source: string;
  readonly part: string;
  /** What to put before the names and paths of its own parts. */
  readonly sourcePrefix: string;
  readonly partPrefix: string;
  /** How many files it is inside of. */
  readonly depth: number;
}

export type Lines = Record<DocumentTextKind, string[]>;

export function noLines(): Lines {
  return { text: [], deleted: [], formula: [], script: [], link: [], detail: [] };
}

/** Add one piece for each kind of line there is. */
export function addPieces(
  result: DocumentText,
  source: string,
  part: string,
  lines: Readonly<Lines>,
): void {
  for (const kind of DOCUMENT_TEXT_KINDS) {
    if (lines[kind].length === 0) continue;
    result.pieces.push({ source, kind, part, text: lines[kind].join('\n') });
  }
}

/** Run a step, and say whether it finished within the text and depth limits. */
export function withinLimits(step: () => void): boolean {
  try {
    step();
    return true;
  } catch (error: unknown) {
    if (error instanceof TextLimitReached || error instanceof MarkupTooDeep) return false;
    throw error;
  }
}

/** Names come from the document, and are repeated for each part under them. */
export function shortName(name: string): string {
  return name.length > MAX_SOURCE_LENGTH ? `${name.slice(0, MAX_SOURCE_LENGTH - 1)}…` : name;
}

// ---- Content ----

export function isZip(bytes: Uint8Array): boolean {
  return startsWith(bytes, 0x50, 0x4b, 0x03, 0x04);
}

/** Readers of PDF files accept anything before the header, up to here. */
const PDF_HEADER_WITHIN = 1024;

export function isPdf(bytes: Uint8Array): boolean {
  return new TextDecoder('latin1').decode(bytes.subarray(0, PDF_HEADER_WITHIN)).includes('%PDF-');
}

export function startsWith(bytes: Uint8Array, ...signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

export function decodePlainText(bytes: Uint8Array): string | undefined {
  if (startsWith(bytes, 0xff, 0xfe)) return new TextDecoder('utf-16le').decode(bytes);
  if (startsWith(bytes, 0xfe, 0xff)) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.subarray(0, PLAIN_TEXT_SAMPLE).includes(0)) return undefined;
  return new TextDecoder().decode(bytes);
}

export function reasonForBinary(path: string): UnreadReason {
  if (PICTURE_FILE.test(path)) return 'picture';
  return /vbaProject[^/]*\.bin$/i.test(path) ? 'macros' : 'binary';
}
