/**
 * A deck's header and footer, read back as `squisq-header` / `squisq-footer`.
 *
 * Two sources. A deck Squisq exported draws each zone as a text box named
 * after its layer (`header-footer-footer-0-right`), so its rows and zones
 * come back exactly. Any other deck may use PowerPoint's own footer, date and
 * slide-number placeholders (`ftr`, `dt`, `sldNum`); those are read in
 * PowerPoint's arrangement — date left, footer center, number right — when
 * most slides show them. Free text boxes on a master are not inferred.
 *
 * Either way the shapes are taken out of the slides' body text, where they
 * would otherwise print as a paragraph on every slide.
 */

import {
  escapeHeaderFooterText,
  formatHeaderFooterRow,
  formatHeaderFooterSource,
  SLIDE_CHROME_LAYER_PREFIX,
  type HeaderFooterAlign,
} from '@bendyline/squisq/doc';
import { NS_DRAWINGML, NS_PML } from '../ooxml/namespaces.js';

/** PowerPoint's header/footer placeholder types. `hdr` appears only on notes and handouts. */
const PLACEHOLDER_TYPES = new Set(['ftr', 'dt', 'sldNum', 'hdr']);

const SQUISQ_ZONE = new RegExp(
  `^${SLIDE_CHROME_LAYER_PREFIX}(header|footer)-(\\d+)-(left|center|right)$`,
);

type ChromeShape =
  | { kind: 'squisq'; band: 'header' | 'footer'; row: number; align: HeaderFooterAlign }
  | { kind: 'placeholder'; type: string };

/** Whether a slide shape is header/footer chrome, and which. */
export function classifyChromeShape(sp: Element): ChromeShape | null {
  const name = sp.getElementsByTagNameNS(NS_PML, 'cNvPr')[0]?.getAttribute('name') ?? '';
  const zone = SQUISQ_ZONE.exec(name);
  if (zone) {
    return {
      kind: 'squisq',
      band: zone[1] as 'header' | 'footer',
      row: Number(zone[2]),
      align: zone[3] as HeaderFooterAlign,
    };
  }
  const type = sp.getElementsByTagNameNS(NS_PML, 'ph')[0]?.getAttribute('type') ?? '';
  return PLACEHOLDER_TYPES.has(type) ? { kind: 'placeholder', type } : null;
}

/** A PowerPoint field as a placeholder, or null to keep its text. */
function fieldPlaceholder(type: string): string | null {
  if (type === 'slidenum') return '{[page]}';
  if (type === 'datetime1') return '{[date:short]}';
  if (type.startsWith('datetime')) return '{[date]}';
  return null;
}

/** A shape's text as header/footer source: fields as placeholders, text escaped. */
export function chromeShapeSource(sp: Element): string {
  const paragraphs = sp.getElementsByTagNameNS(NS_DRAWINGML, 'p');
  const parts: string[] = [];
  for (let p = 0; p < paragraphs.length; p++) {
    let source = '';
    for (const child of Array.from(paragraphs[p]!.children)) {
      if (child.localName === 'r') {
        source += escapeHeaderFooterText(
          child.getElementsByTagNameNS(NS_DRAWINGML, 't')[0]?.textContent ?? '',
        );
      } else if (child.localName === 'fld') {
        const text = child.getElementsByTagNameNS(NS_DRAWINGML, 't')[0]?.textContent ?? '';
        source +=
          fieldPlaceholder(child.getAttribute('type') ?? '') ?? escapeHeaderFooterText(text);
      } else if (child.localName === 'br') {
        source += ' ';
      }
    }
    if (source.trim()) parts.push(source.trim());
  }
  return parts.join(' ');
}

interface ChromeRecord {
  slide: number;
  shape: ChromeShape;
  source: string;
}

/** Collects each slide's chrome shapes while the slides are converted. */
export class SlideChromeCollector {
  private readonly records: ChromeRecord[] = [];

  /** Record a shape if it is chrome; true when it was (and is not body text). */
  take(sp: Element, slide: number): boolean {
    const shape = classifyChromeShape(sp);
    if (!shape) return false;
    this.records.push({ slide, shape, source: chromeShapeSource(sp) });
    return true;
  }

  /**
   * The header and footer source. `numberedSlides` is how many slides the
   * deck numbers (its slide count, less a cover numbered 0): a literal number
   * equal to it on every slide is the page count, `{[pages]}`.
   */
  result(slideCount: number, numberedSlides: number): { header?: string; footer?: string } {
    const squisq = this.records.filter((r) => r.shape.kind === 'squisq');
    return squisq.length > 0
      ? squisqResult(squisq, numberedSlides)
      : placeholderResult(this.records, slideCount);
  }
}

function squisqResult(records: ChromeRecord[], numberedSlides: number) {
  const zones = new Map<string, string[]>();
  for (const record of records) {
    if (record.shape.kind !== 'squisq') continue;
    const key = `${record.shape.band}:${record.shape.row}:${record.shape.align}`;
    zones.set(key, [...(zones.get(key) ?? []), record.source]);
  }
  const result: { header?: string; footer?: string } = {};
  for (const band of ['header', 'footer'] as const) {
    const rows: Array<Partial<Record<HeaderFooterAlign, string>>> = [];
    for (const [key, sources] of zones) {
      const [keyBand, row, align] = key.split(':') as [
        'header' | 'footer',
        string,
        HeaderFooterAlign,
      ];
      if (keyBand !== band) continue;
      const index = Number(row);
      rows[index] ??= {};
      rows[index][align] = withPageCount(sources, numberedSlides);
    }
    const source = formatHeaderFooterSource(rows.filter(Boolean));
    if (source) result[band] = source;
  }
  return result;
}

/**
 * The zone's source, its slide count as `{[pages]}`: a whole number equal to
 * the count, the same on every slide, beside the slide number ("Page 3 of
 * 12") — never a number inside a word ("Q3") or standing alone.
 */
function withPageCount(sources: string[], numberedSlides: number): string {
  const [first] = sources;
  const constant = sources.every((source) => source === first);
  if (!constant || numberedSlides < 1 || !first.includes('{[page]}')) return first;
  return first.replace(/(?<![\w.])\d+(?![\w.])/g, (digits) =>
    Number(digits) === numberedSlides ? '{[pages]}' : digits,
  );
}

function placeholderResult(records: ChromeRecord[], slideCount: number) {
  const seenOn = (type: string) =>
    new Set(
      records
        .filter((r) => r.shape.kind === 'placeholder' && r.shape.type === type && r.source)
        .map((r) => r.slide),
    ).size;
  const most = (type: string) => slideCount > 0 && seenOn(type) * 2 >= slideCount;
  const sourceOf = (type: string) =>
    records.find((r) => r.shape.kind === 'placeholder' && r.shape.type === type && r.source)
      ?.source ?? '';
  const row = {
    left: most('dt') ? sourceOf('dt') : '',
    center: most('ftr') ? sourceOf('ftr') : '',
    right: most('sldNum') ? sourceOf('sldNum') : '',
  };
  const footer = formatHeaderFooterRow(row);
  return footer ? { footer } : {};
}
