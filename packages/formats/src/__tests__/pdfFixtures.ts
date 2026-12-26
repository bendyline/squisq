/** Writes small PDF files by hand, so that a test can put text where no export would, and reads pages. */
import { PDFArray, PDFRawStream, decodePDFRawStream, type PDFPage } from 'pdf-lib';

/** The decoded content stream of a page. */
export function pageContent(page: PDFPage): string {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  return streams
    .map((ref) => {
      const stream = page.doc.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) throw new Error('Expected a saved PDF stream');
      return new TextDecoder().decode(decodePDFRawStream(stream).decode());
    })
    .join('\n');
}

/** The text a content stream draws, in drawing order. */
export function drawnText(content: string): string {
  return [...content.matchAll(/<([0-9A-F]*)> Tj/g)]
    .map(([, hex]) =>
      (hex!.match(/../g) ?? []).map((byte) => String.fromCharCode(parseInt(byte, 16))).join(''),
    )
    .join('');
}

/** The bodies of a file's objects, by number. */
export type PdfObjects = Record<number, string>;

export const stream = (dictionary: string, data: string): string =>
  `<< ${dictionary} /Length ${data.length} >>\nstream\n${data}\nendstream`;

const TRAILER = '/Root 1 0 R';

/** Append objects to a file, as a program does that saves only its changes. */
export function save(objects: PdfObjects, earlier = '%PDF-1.7\n', trailer = TRAILER): string {
  const numbers = Object.keys(objects).map(Number);
  const before = /startxref\n(\d+)\n%%EOF\n$/.exec(earlier)?.[1];
  let file = earlier;
  let table = 'xref\n0 1\n0000000000 65535 f \n';
  for (const number of numbers) {
    table += `${number} 1\n${String(file.length).padStart(10, '0')} 00000 n \n`;
    file += `${number} 0 obj\n${objects[number]}\nendobj\n`;
  }
  const previous = before === undefined ? '' : ` /Prev ${before}`;
  return `${file}${table}trailer\n<< /Size 100 ${trailer}${previous} >>\nstartxref\n${file.length}\n%%EOF\n`;
}

/** One character of the string is one byte of the file. */
export const toBytes = (file: string): Uint8Array =>
  Uint8Array.from(file, (char) => char.charCodeAt(0));

/** Lines of text at a place on the page, in a font that every reader has. */
export const write = (x: number, y: number, ...lines: string[]): string =>
  `BT /F1 12 Tf ${x} ${y} Td ${lines.map((line) => `(${line}) Tj`).join(' 0 -20 Td ')} ET\n`;

interface PageParts {
  /** More entries of the page. */
  page?: string;
  /** More resources than its font. */
  resources?: string;
  /** More entries of the catalog. */
  catalog?: string;
  /** More objects, from number 10. */
  objects?: PdfObjects;
}

const FONT = '/Font << /F1 5 0 R >>';

/** The objects of a file with one page for each content. */
export function pages(
  contents: readonly string[],
  { page = '', resources = '', catalog = '', objects = {} }: PageParts = {},
): PdfObjects {
  const numbers = contents.map((_, index) => 20 + 2 * index);
  const all: PdfObjects = {
    1: `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
    2: `<< /Type /Pages /Kids [${numbers.map((number) => `${number} 0 R`).join(' ')}] /Count ${contents.length} >>`,
    5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...objects,
  };
  contents.forEach((content, index) => {
    const number = numbers[index];
    all[number] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents ${number + 1} 0 R ` +
      `/Resources << ${FONT} ${resources} >> ${page} >>`;
    all[number + 1] = stream('', content);
  });
  return all;
}

/** A form that a page can draw, with the font it needs. */
export const drawing = (dictionary: string, content: string): string =>
  stream(`${dictionary} /BBox [0 0 600 800] /Resources << ${FONT} >>`, content);
