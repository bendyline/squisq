/**
 * PDF from the page model: what `layout/` put on each page, drawn there.
 *
 * Every word and picture is tied to the part of the document it belongs to, so
 * that a screen reader meets paragraphs, headings, lists and tables in their
 * order and passes over rules, margin numbers, headers and footers.
 */

import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFString,
  PDFHexString,
  rgb,
  type PDFDict,
  type PDFFont,
  type PDFObject,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib';
import {
  mergePaperDefaults,
  type PaperDefaults,
  type PaperNumberFormat,
} from '@bendyline/squisq/doc';
import { layoutPreparedPaper, preparePaper } from '../layout/layout.js';
import type { PaperFace } from '../layout/faces.js';
import type {
  PaperHeadingPlace,
  PaperLayout,
  PaperPage,
  PaperPart,
  PaperPicture,
  PaperText,
} from '../layout/types.js';
import type { MarkdownDocument } from '@bendyline/squisq/markdown';
import { embedDocumentImages, type EmbeddedPdfImage } from './documentImages.js';
import type { PdfExportOptions } from './export.js';
import { subsetFont } from './fontkitSubset.js';
import { PAGE_HEIGHT_A4, PAGE_HEIGHT_LETTER, PAGE_WIDTH_A4, PAGE_WIDTH_LETTER } from './styles.js';

/** Letters are measured one by one, so they are drawn one by one. */
const PLAIN_LETTERS = { liga: false, clig: false, dlig: false, calt: false, kern: false };

/** Convert a document with paper settings to a PDF. */
export async function paperDocToPdf(
  source: MarkdownDocument,
  options: PdfExportOptions,
): Promise<ArrayBuffer> {
  const now = options.now ?? new Date();
  const pdf = await PDFDocument.create();
  const title = options.title ?? textValue(source.frontmatter?.title);
  // Readers show the title in place of the file's name, as accessible documents must.
  if (title) pdf.setTitle(title, { showInWindowTitleBar: true });
  if (options.author) pdf.setAuthor(options.author);
  pdf.setCreationDate(now);
  pdf.setModificationDate(now);
  pdf.setLanguage(textValue(source.frontmatter?.lang) ?? 'en');

  const { layout, pictures } = await layoutForPdf(pdf, source, { ...options, now });
  options.signal?.throwIfAborted();

  const painter = new Painter(pdf, layout, pictures);
  await painter.loadFonts();
  layout.pages.forEach((page) => {
    options.signal?.throwIfAborted();
    painter.paint(page);
  });
  await painter.finish();

  for (const warning of layout.warnings) {
    if (options.onWarning) options.onWarning(warning);
    else console.warn(warning);
  }
  const bytes = await pdf.save();
  return bytes.buffer as ArrayBuffer;
}

/** Lay a document out as its PDF has it: with the pictures a PDF can hold. */
export async function layoutForPdf(
  pdf: PDFDocument,
  source: MarkdownDocument,
  options: PdfExportOptions,
): Promise<{ layout: PaperLayout; pictures: Map<string, EmbeddedPdfImage> }> {
  const given = { ...options, paper: mergePaperDefaults(pageDefaults(options), options.paper) };
  const paper = preparePaper(source, given);
  const pictures = await embedDocumentImages(pdf, paper.doc, options.images);
  const images = new Map(
    [...pictures].map(([url, { width, height }]) => [
      url,
      { data: new Uint8Array(), width, height },
    ]),
  );
  const { layout } = await layoutPreparedPaper(paper, { ...given, images });
  return { layout, pictures };
}

function textValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** What the caller said about the page, for a document that leaves it open. */
function pageDefaults(options: PdfExportOptions): PaperDefaults | undefined {
  if (options.pageSize === undefined && options.margin === undefined) return undefined;
  const isA4 = options.pageSize === 'a4';
  const margin = options.margin;
  return {
    page: {
      width: isA4 ? PAGE_WIDTH_A4 : PAGE_WIDTH_LETTER,
      height: isA4 ? PAGE_HEIGHT_A4 : PAGE_HEIGHT_LETTER,
      ...(margin !== undefined
        ? { margins: { top: margin, right: margin, bottom: margin, left: margin } }
        : {}),
    },
  };
}

const colorOf = (hex: string) =>
  rgb(
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255,
  );

/** A part of the document in the file: what it holds grows as pages are drawn. */
interface TaggedPart {
  ref: PDFRef;
  dict: PDFDict;
  kids: PDFObject[];
}

const NUMBER_STYLES: Readonly<Record<PaperNumberFormat, string>> = {
  decimal: 'D',
  'lower-roman': 'r',
  'upper-roman': 'R',
  'lower-alpha': 'a',
  'upper-alpha': 'A',
};

class Painter {
  private readonly fonts = new Map<PaperFace['source'], PDFFont>();
  private readonly pages: PDFPage[] = [];
  private readonly used = new Set<PDFFont>();
  private readonly headings: ReadonlyMap<string, PaperHeadingPlace>;

  // Tags
  private readonly tree: { ref: PDFRef; document: TaggedPart };
  private readonly parts = new Map<PaperPart, TaggedPart>();
  private readonly links: TaggedPart[] = [];
  /** Which part each marked piece of a page, and each link, belongs to. */
  private readonly owners: PDFObject[] = [];

  constructor(
    private readonly pdf: PDFDocument,
    private readonly layout: PaperLayout,
    private readonly pictures: ReadonlyMap<string, EmbeddedPdfImage>,
  ) {
    this.headings = new Map(layout.headings.map((heading) => [heading.id, heading]));
    const ref = pdf.context.nextRef();
    this.tree = { ref, document: this.tagged('Document', ref) };
  }

  /** Every face the pages use. What is drawn is fixed before drawing starts. */
  async loadFonts(): Promise<void> {
    const sources = new Map<PaperFace['source'], PaperFace>();
    for (const page of this.layout.pages) {
      for (const item of page.items) {
        if (item.kind === 'text') sources.set(item.face.source, item.face);
      }
      const { width, height } = page;
      this.pages.push(this.pdf.addPage([width, height]));
    }
    await Promise.all(
      [...sources].map(async ([source]) => {
        const font =
          'bytes' in source
            ? await subsetFont(this.pdf, source.bytes, PLAIN_LETTERS)
            : await this.pdf.embedFont(source.standard);
        this.fonts.set(source, font);
      }),
    );
  }

  paint(page: PaperPage): void {
    const sheet = this.pages[page.index]!;
    const up = (y: number): number => page.height - y;
    /** The part each marked piece of this page belongs to, by its number. */
    const marked: PDFObject[] = [];

    const draw = (part: TaggedPart | null, tag: string, paint: () => void): void => {
      if (!part) {
        sheet.pushOperators(
          PDFOperator.of(PDFOperatorNames.BeginMarkedContent, [PDFName.of('Artifact')]),
        );
      } else {
        const number = marked.length;
        marked.push(part.ref);
        part.kids.push(
          this.pdf.context.obj({ Type: 'MCR', Pg: sheet.ref, MCID: number }) as PDFObject,
        );
        sheet.pushOperators(
          PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
            PDFName.of(tag),
            `<</MCID ${number}>>`,
          ]),
        );
      }
      paint();
      sheet.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
    };

    // Shading lies under everything, and rules over it.
    for (const item of page.items) {
      if (item.kind !== 'fill') continue;
      draw(null, '', () =>
        sheet.drawRectangle({
          x: item.x,
          y: up(item.y + item.height),
          width: item.width,
          height: item.height,
          color: colorOf(item.color),
        }),
      );
    }
    for (const item of page.items) {
      switch (item.kind) {
        case 'rule':
          draw(null, '', () =>
            sheet.drawLine({
              start: { x: item.x1, y: up(item.y1) },
              end: { x: item.x2, y: up(item.y2) },
              thickness: item.thickness,
              color: colorOf(item.color),
            }),
          );
          break;
        case 'picture': {
          const picture = this.pictures.get(item.url);
          if (!picture) break;
          draw(item.part ? this.partOf(item.part, item) : null, 'Figure', () =>
            sheet.drawImage(picture.image, {
              x: item.x,
              y: up(item.y + item.height),
              width: item.width,
              height: item.height,
            }),
          );
          break;
        }
        case 'text': {
          const inside = item.part ? this.partOf(item.part) : null;
          const link = (item.link || item.target) && inside ? this.link(inside) : null;
          draw(link ?? inside, link ? 'Link' : 'Span', () => this.text(sheet, item, up(item.y)));
          this.annotate(sheet, item, up(item.y), link);
          break;
        }
      }
    }

    sheet.node.set(PDFName.of('StructParents'), PDFNumber.of(this.owners.length));
    sheet.node.set(PDFName.of('Tabs'), PDFName.of('S'));
    this.owners.push(this.pdf.context.obj(marked) as PDFObject);
  }

  private text(sheet: PDFPage, item: PaperText, baseline: number): void {
    const font = this.fonts.get(item.face.source)!;
    this.used.add(font);
    const color = colorOf(item.color);
    sheet.drawText(item.text, { x: item.x, y: baseline, size: item.size, font, color });
    const end = item.x + (item.markWidth ?? item.width);
    const line = (y: number): void =>
      sheet.drawLine({
        start: { x: item.x, y },
        end: { x: end, y },
        thickness: Math.max(0.4, item.size * 0.05),
        color,
      });
    if (item.underline) line(baseline - item.size * 0.12);
    if (item.strike) line(baseline + item.size * 0.26);
  }

  // ── Links ───────────────────────────────────────────────────────────────

  private annotate(
    sheet: PDFPage,
    item: PaperText,
    baseline: number,
    part: TaggedPart | null,
  ): void {
    const heading = item.target ? this.headings.get(item.target) : undefined;
    if (!item.link && !heading) return;
    const { context } = this.pdf;
    const annotation = context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [item.x, baseline - item.size * 0.25, item.x + item.width, baseline + item.size * 0.8],
      Border: [0, 0, 0],
      // Printed with the page, as archives require.
      F: 4,
      Contents: PDFHexString.fromText(heading ? heading.text : item.link!),
      ...(heading
        ? { Dest: this.destination(heading) }
        : { A: { Type: 'Action', S: 'URI', URI: PDFString.of(item.link!) } }),
    }) as PDFDict;
    const ref = context.register(annotation);
    sheet.node.addAnnot(ref);
    if (!part) return;
    annotation.set(PDFName.of('StructParent'), PDFNumber.of(this.owners.length));
    // The page's own entry follows its links', and takes the number after them.
    this.owners.push(part.ref);
    part.kids.push(context.obj({ Type: 'OBJR', Obj: ref, Pg: sheet.ref }) as PDFObject);
  }

  /** Just above a heading, at the zoom the reader has. */
  private destination(heading: PaperHeadingPlace): PDFObject {
    const page = this.layout.pages[heading.page]!;
    return this.pdf.context.obj([
      this.pages[heading.page]!.ref,
      'XYZ',
      null,
      page.height - heading.y + 6,
      null,
    ]) as PDFObject;
  }

  // ── Tags ────────────────────────────────────────────────────────────────

  private tagged(role: string, around: PDFRef, more: Record<string, PDFObject> = {}): TaggedPart {
    const { context } = this.pdf;
    const dict = context.obj({ Type: 'StructElem', S: role, P: around, ...more }) as PDFDict;
    return { ref: context.register(dict), dict, kids: [] };
  }

  private partOf(part: PaperPart, picture?: PaperPicture): TaggedPart {
    const known = this.parts.get(part);
    if (known) return known;
    const around = part.around ? this.partOf(part.around) : this.tree.document;
    const made = this.tagged(part.role, around.ref, {
      ...(picture ? { Alt: PDFHexString.fromText(picture.alt || 'Picture') } : {}),
      ...(part.role === 'TH'
        ? { A: this.pdf.context.obj({ O: 'Table', Scope: 'Column' }) as PDFObject }
        : {}),
    });
    around.kids.push(made.ref);
    this.parts.set(part, made);
    return made;
  }

  private link(inside: TaggedPart): TaggedPart {
    const made = this.tagged('Link', inside.ref);
    inside.kids.push(made.ref);
    this.links.push(made);
    return made;
  }

  // ── What the file says about itself ──────────────────────────────────────

  async finish(): Promise<void> {
    for (const font of this.used) await font.embed();
    this.finishTags();
    this.finishOutline();
    this.finishLabels();
  }

  private finishTags(): void {
    const { context, catalog } = this.pdf;
    const { ref, document } = this.tree;
    for (const { dict, kids } of [document, ...this.parts.values(), ...this.links]) {
      dict.set(PDFName.of('K'), context.obj(kids));
    }
    context.assign(
      ref,
      context.obj({
        Type: 'StructTreeRoot',
        K: [document.ref],
        ParentTree: { Nums: this.owners.flatMap((owner, index) => [index, owner]) },
        ParentTreeNextKey: this.owners.length,
      }),
    );
    catalog.set(PDFName.of('StructTreeRoot'), ref);
    catalog.set(PDFName.of('MarkInfo'), context.obj({ Marked: true }));
  }

  /** The list of headings a reader shows beside the pages. */
  private finishOutline(): void {
    const { context, catalog } = this.pdf;
    if (this.layout.headings.length === 0) return;
    interface Entry {
      ref: PDFRef;
      dict: PDFDict;
      depth: number;
      inside: Entry[];
    }
    const entry = (depth: number, values: Record<string, PDFObject | string>): Entry => {
      const dict = context.obj(values) as PDFDict;
      return { ref: context.register(dict), dict, depth, inside: [] };
    };
    const root = entry(0, { Type: 'Outlines' });
    const open = [root];
    for (const heading of this.layout.headings) {
      while (open[open.length - 1]!.depth >= heading.depth) open.pop();
      const around = open[open.length - 1]!;
      const made = entry(heading.depth, {
        Title: PDFHexString.fromText([heading.number, heading.text].filter(Boolean).join(' ')),
        Parent: around.ref,
        Dest: this.destination(heading),
      });
      around.inside.push(made);
      open.push(made);
    }
    /** Joins an entry to those inside it, and says how many a reader shows. */
    const join = ({ dict, inside }: Entry): number => {
      let count = inside.length;
      inside.forEach((item, index) => {
        if (index > 0) item.dict.set(PDFName.of('Prev'), inside[index - 1]!.ref);
        if (index < inside.length - 1) item.dict.set(PDFName.of('Next'), inside[index + 1]!.ref);
        count += join(item);
      });
      if (inside.length > 0) {
        dict.set(PDFName.of('First'), inside[0]!.ref);
        dict.set(PDFName.of('Last'), inside[inside.length - 1]!.ref);
        dict.set(PDFName.of('Count'), PDFNumber.of(count));
      }
      return count;
    };
    join(root);
    catalog.set(PDFName.of('Outlines'), root.ref);
  }

  /** The printed page numbers, so that a reader's page box agrees with the paper. */
  private finishLabels(): void {
    const { context, catalog } = this.pdf;
    const labels: PDFObject[] = [];
    this.layout.pages.forEach((page, index) => {
      const before = this.layout.pages[index - 1];
      if (before && before.section === page.section && before.number > 0) return;
      const style = NUMBER_STYLES[this.layout.sections[page.section]!.setup.pages];
      // A PDF counts from 1; page 0 has its label written out.
      const label: Record<string, PDFObject | string | number> =
        page.number > 0 ? { S: style, St: page.number } : { P: PDFHexString.fromText(page.label) };
      labels.push(PDFNumber.of(index), context.obj(label) as PDFObject);
    });
    catalog.set(PDFName.of('PageLabels'), context.obj({ Nums: labels }));
  }
}
