/**
 * @bendyline/squisq-formats Layout Module
 *
 * Documents as pages: how long they are, where things are in them, and what
 * stands on each page, for exporters and previews to draw.
 *
 * @example
 * ```ts
 * import { measureDocument } from '@bendyline/squisq-formats/layout';
 *
 * const { pages, words, headings } = await measureDocument(markdownDoc);
 * ```
 */

export { measureDocument } from './measure.js';
export type {
  DocumentMeasure,
  MeasuredHeading,
  MeasuredPage,
  MeasuredSection,
  MeasuredSource,
  TextAmount,
} from './measure.js';

export { layoutPaper } from './layout.js';
export type { PaperLayoutOptions } from './layout.js';
export type { PaperFace, PaperFacesOptions, PaperFontFiles } from './faces.js';
export type {
  PaperBlockPlace,
  PaperFill,
  PaperHeadingPlace,
  PaperItem,
  PaperLayout,
  PaperLine,
  PaperLineMark,
  PaperPage,
  PaperPart,
  PaperPartRole,
  PaperPicture,
  PaperRegion,
  PaperSectionPlace,
  PaperSourcePlace,
  PaperText,
} from './types.js';
