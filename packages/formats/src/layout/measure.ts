/**
 * How long a document is, and where things are in it: the same pages its PDF
 * has, because the same code lays them out.
 */

import { hasPaperSettings, outlinePaperHeadings, resolvePaperStyles } from '@bendyline/squisq/doc';
import type { MarkdownDocument } from '@bendyline/squisq/markdown';
import type { PdfExportOptions } from '../pdf/export.js';
import { countWords } from './lines.js';

/** How much text there is. Headers, footers and margin numbers are not counted. */
export interface TextAmount {
  /** Lines that a person would count: what stands side by side is one. */
  lines: number;
  /** As Word counts them, without the numbers of headings, lists and notes. */
  words: number;
  /** The same of the notes, which `lines` and `words` leave out. */
  noteLines: number;
  noteWords: number;
}

export interface MeasuredPage {
  /** From 1, over the whole document. */
  index: number;
  /** As it is printed: `4`, `iv`. */
  label: string;
}

export interface MeasuredSection extends TextAmount {
  pages: number;
  first: MeasuredPage;
  last: MeasuredPage;
}

export interface MeasuredHeading {
  /** What `#` links and `:ref` find it by. */
  id: string;
  text: string;
  depth: number;
  /** `II.`, or null for a heading without a number. */
  number: string | null;
  page: MeasuredPage;
}

export interface MeasuredSource {
  id: string;
  kind: string | null;
  text: string;
  /** Every page that cites it, each once. */
  pages: MeasuredPage[];
}

export interface DocumentMeasure extends TextAmount {
  pages: number;
  /** One for each `:::section`, and for what stands between them. */
  sections: MeasuredSection[];
  headings: MeasuredHeading[];
  sources: MeasuredSource[];
  warnings: string[];
}

interface CountedLine {
  page: number;
  y: number;
  words: number;
  isNote: boolean;
}

function amount(lines: readonly CountedLine[]): TextAmount {
  const count = (isNote: boolean): { lines: number; words: number } => {
    const own = lines.filter((line) => line.isNote === isNote);
    return {
      lines: new Set(own.map(({ page, y }) => `${page} ${Math.round(y * 2)}`)).size,
      words: own.reduce((sum, line) => sum + line.words, 0),
    };
  };
  const text = count(false);
  const notes = count(true);
  return { ...text, noteLines: notes.lines, noteWords: notes.words };
}

/**
 * Count a document's pages, lines and words, and find the page of each of its
 * headings and cited sources. Takes the options its PDF is exported with.
 */
export async function measureDocument(
  source: MarkdownDocument,
  options: PdfExportOptions = {},
): Promise<DocumentMeasure> {
  options.signal?.throwIfAborted();
  return options.paper || hasPaperSettings(source)
    ? measurePaper(source, options)
    : measureDrawn(source, options);
}

async function measurePaper(
  source: MarkdownDocument,
  options: PdfExportOptions,
): Promise<DocumentMeasure> {
  const [{ PDFDocument }, { layoutForPdf }] = await Promise.all([
    import('pdf-lib'),
    import('../pdf/paper.js'),
  ]);
  const { layout } = await layoutForPdf(await PDFDocument.create(), source, options);
  const page = (index: number): MeasuredPage => ({
    index: index + 1,
    label: layout.pages[index]!.label,
  });
  const linesOf = (from: number, to: number): CountedLine[] =>
    layout.pages
      .slice(from, to)
      .flatMap(({ index, lines }) =>
        lines
          .filter(({ region }) => region === 'body' || region === 'note')
          .map(({ y, words, region }) => ({ page: index, y, words, isNote: region === 'note' })),
      );
  return {
    pages: layout.pages.length,
    ...amount(linesOf(0, layout.pages.length)),
    sections: layout.sections.map(({ firstPage, pageCount }) => ({
      pages: pageCount,
      first: page(firstPage),
      last: page(firstPage + pageCount - 1),
      ...amount(linesOf(firstPage, firstPage + pageCount)),
    })),
    headings: layout.headings.map(({ id, text, depth, number, page: at }) => ({
      id,
      text,
      depth,
      number,
      page: page(at),
    })),
    sources: layout.sources.map(({ id, kind, text, pages }) => ({
      id,
      kind,
      text,
      pages: pages.map(page),
    })),
    warnings: layout.warnings,
  };
}

/** A document without paper settings is one section, without numbers or sources. */
async function measureDrawn(
  source: MarkdownDocument,
  options: PdfExportOptions,
): Promise<DocumentMeasure> {
  const { drawnPdf } = await import('../pdf/export.js');
  const warnings: string[] = [];
  const drawn = await drawnPdf(source, { ...options, onWarning: (text) => warnings.push(text) });
  const page = (index: number): MeasuredPage => ({ index: index + 1, label: String(index + 1) });
  const whole = amount(
    drawn.lines.map(({ page: at, y, text, isNote }, index) => ({
      page: at,
      y,
      isNote,
      words: countWords(text, drawn.lines[index - 1]?.text),
    })),
  );
  const outline = new Map(
    outlinePaperHeadings(drawn.doc, resolvePaperStyles(null)).map((heading) => [
      heading.node,
      heading,
    ]),
  );
  return {
    pages: drawn.pages,
    ...whole,
    sections: [{ pages: drawn.pages, first: page(0), last: page(drawn.pages - 1), ...whole }],
    headings: [...drawn.headings].flatMap(([node, at]) => {
      const heading = outline.get(node);
      if (!heading) return [];
      const { id, text, depth } = heading;
      return [{ id, text, depth, number: null, page: page(at) }];
    }),
    sources: [],
    warnings,
  };
}
