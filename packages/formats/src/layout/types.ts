/**
 * The page model: where every word, rule and picture of a paged document is.
 *
 * Everything that needs to know about pages reads it: the PDF is painted from
 * it, contents tables and source indexes take their page numbers from it, the
 * Word file takes the values its fields show from it, and so does the preview.
 *
 * Lengths are in points. `x` runs from the left edge of the page and `y` down
 * from its top.
 */

import type { PageSetup } from '@bendyline/squisq/doc';
import type { MarkdownHeading, MarkdownNode } from '@bendyline/squisq/markdown';
import type { PaperFace } from './faces.js';

/** The kinds of part a document has, by their names in a tagged PDF. */
export type PaperPartRole =
  | 'P'
  | 'H1'
  | 'H2'
  | 'H3'
  | 'H4'
  | 'H5'
  | 'H6'
  | 'BlockQuote'
  | 'Div'
  | 'Figure'
  | 'L'
  | 'LI'
  | 'Lbl'
  | 'LBody'
  | 'Note'
  | 'TH'
  | 'TD'
  | 'TR'
  | 'Table'
  | 'TOC'
  | 'TOCI';

/**
 * A part of the document as a screen reader meets it: a paragraph, a list, a
 * cell. It knows only the part around it; what is inside it, and in which
 * order, follows from what is printed.
 */
export interface PaperPart {
  role: PaperPartRole;
  around?: PaperPart;
}

/** What a piece of a page belongs to. */
export type PaperRegion = 'body' | 'note' | 'header' | 'footer' | 'line-number';

export interface PaperText {
  kind: 'text';
  x: number;
  /** The baseline. */
  y: number;
  text: string;
  width: number;
  size: number;
  face: PaperFace;
  /** Six hex digits. */
  color: string;
  underline?: boolean;
  strike?: boolean;
  /** How far a line under or through the text runs, where that is further than the text. */
  markWidth?: number;
  /** A web address. */
  link?: string;
  /** The id of a heading in the document. */
  target?: string;
  /** Dots that lead to a page number: drawn, but no part of the words. */
  leader?: boolean;
  /** Absent for what only decorates, or repeats what was printed before. */
  part?: PaperPart;
}

export interface PaperLineMark {
  kind: 'rule';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  color: string;
}

export interface PaperFill {
  kind: 'fill';
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  /** Also covers the space above the box it belongs to. */
  reachesUp?: boolean;
}

export interface PaperPicture {
  kind: 'picture';
  x: number;
  y: number;
  width: number;
  height: number;
  url: string;
  alt: string;
  part?: PaperPart;
}

export type PaperItem = PaperText | PaperLineMark | PaperFill | PaperPicture;

/** One line of text, as a person counts them. */
export interface PaperLine {
  region: PaperRegion;
  /** The baseline. */
  y: number;
  top: number;
  height: number;
  text: string;
  words: number;
}

export interface PaperPage {
  /** From 0, over the whole document. */
  index: number;
  section: number;
  /** The page's number as it is printed: `4`, `iv`. */
  label: string;
  number: number;
  width: number;
  height: number;
  /** Where the running text may stand. */
  bodyTop: number;
  bodyBottom: number;
  items: Array<PaperItem & { region: PaperRegion }>;
  lines: PaperLine[];
}

export interface PaperHeadingPlace {
  node: MarkdownHeading;
  id: string;
  depth: number;
  text: string;
  number: string | null;
  unlisted: boolean;
  page: number;
  /** The top of the heading. */
  y: number;
}

export interface PaperSourcePlace {
  id: string;
  kind: string | null;
  text: string;
  /** The pages that cite it, each once. */
  pages: number[];
}

export interface PaperSectionPlace {
  setup: PageSetup;
  firstPage: number;
  pageCount: number;
}

/** Where a block begins. */
export interface PaperBlockPlace {
  page: number;
  /**
   * For each paragraph the block prints, the space above it that keeps its
   * lines level with the margin numbers, or 0 where its style's own will do.
   */
  levelling: number[];
}

export interface PaperLayout {
  pages: PaperPage[];
  sections: PaperSectionPlace[];
  headings: PaperHeadingPlace[];
  sources: PaperSourcePlace[];
  blocks: ReadonlyMap<MarkdownNode, PaperBlockPlace>;
  /** Things an author should know, in plain words. */
  warnings: string[];
}
