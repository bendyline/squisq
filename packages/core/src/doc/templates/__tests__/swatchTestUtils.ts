/** Texts of the swatch generator's variants, and the box checks the template swatch tests share. */

import { expect } from 'vitest';
import type { Layer, TextLayer } from '../../../schemas/Doc.js';

export const SENTENCE =
  'The waterfront redesign opened to the public in June, and weekend foot traffic doubled within a month.';

export const PARAGRAPH =
  'The waterfront redesign replaced a four-lane arterial with a shared promenade, a protected cycle track, and a tidal garden that floods twice a day. Early counts show weekend foot traffic more than doubling, while vehicle throughput on the parallel bypass held steady. Merchants along the promenade report longer dwell times, and the harbor authority has already extended ferry hours to match the new evening crowds.';

const LONG_PARAGRAPHS = [
  'When the harbor authority first proposed closing the arterial, the loudest objection was congestion: four lanes of traffic had to go somewhere, and the bypass was already busy at the evening peak. The counts told a different story. Roughly a third of the trips simply disappeared, absorbed by the ferry, the new cycle track, and people choosing to walk the last kilometre. The bypass gained about two hundred vehicles an hour, well inside its capacity, and average speeds there did not change in a measurable way.',
  'What changed most was how long people stayed. Before the redesign the median visit to the promenade lasted fourteen minutes; afterwards it stretched to thirty-one, and the evening ferry — once nearly empty after nine — now runs full on Fridays and Saturdays. The tidal garden survived its first storm season with minor planting losses, the merchants voted to extend their hours, and the authority is now drafting the same treatment for the fishing quay on the north shore.',
];
/** About 180 words, with one line break between its paragraphs. */
export const LONG = LONG_PARAGRAPHS.join('\n');
/** The same body with a blank line between its paragraphs. */
export const LONG_SPACED = LONG_PARAGRAPHS.join('\n\n');

export const BULLETS_MANY = [
  'Weekend foot traffic doubled within the first month',
  'Vehicle throughput on the bypass held steady at 1,900 per hour',
  'Median dwell time rose from 14 to 31 minutes',
  'Ferry service extended to 11 pm on Fridays and Saturdays',
  'The tidal garden survived its first storm season',
  'Roughly a third of arterial trips disappeared rather than diverting, absorbed by the ferry, the cycle track, and people walking the last kilometre',
  'Merchants voted to extend evening hours after dwell times more than doubled',
  'Noise at the promenade edge fell from 71 dB to 58 dB at the evening peak',
  'Cycle counts on the protected track average 2,400 per weekday and 3,900 on weekends',
  'The north-shore fishing quay is next: the authority is drafting the same shared-surface treatment for a 2027 start',
].join('\n');

export const LONG_TITLE =
  'How the Harbor Waterfront Redesign Doubled Weekend Foot Traffic Without Slowing the Bypass or Cutting Evening Ferry Service';

export const INTL =
  '港の再設計は六月に一般公開され、週末の歩行者数は一か月で倍増した。 أعيد تصميم الواجهة البحرية وافتُتحت للجمهور في يونيو، وتضاعفت حركة المشاة في عطلة نهاية الأسبوع خلال شهر. Η ανάπλαση της προκυμαίας άνοιξε τον Ιούνιο. Die Neugestaltung der Uferpromenade wurde im Juni eröffnet — Fußgängerverkehr verdoppelte sich. Việc tái thiết kế bờ sông đã mở cửa vào tháng Sáu 🚢⛴️🌊.';

/** A shorter mix of scripts, for the narrow feature column. */
export const INTL_BODY =
  '港の再設計は六月に一般公開され、週末の歩行者数は一か月で倍増した。 أعيد تصميم الواجهة البحرية وافتُتحت للجمهور في يونيو. Die Neugestaltung der Uferpromenade wurde im Juni eröffnet.';

/** A coordinate as a number; NaN when it is missing, so a comparison with it fails. */
export const pct = (value: string | number | undefined): number => parseFloat(String(value));

export function textLayers(layers: Layer[]): TextLayer[] {
  return layers.filter((l): l is TextLayer => l.type === 'text');
}

export function textLayer(layers: Layer[], id: string): TextLayer {
  const layer = textLayers(layers).find((l) => l.id === id);
  if (!layer) throw new Error(`missing text layer ${id}`);
  return layer;
}

/** Top/bottom (percent of frame) of a centre-anchored text box. */
export function bounds(layer: TextLayer): { top: number; bottom: number; centre: number } {
  const y = pct(layer.position.y);
  const h = pct(layer.position.height);
  return { top: y - h / 2, bottom: y + h / 2, centre: y };
}

export function expectInFrame(layers: Layer[], bottomLimit = 92) {
  for (const layer of textLayers(layers)) {
    const b = bounds(layer);
    expect(b.top, `${layer.id} top`).toBeGreaterThanOrEqual(8 - 0.01);
    expect(b.bottom, `${layer.id} bottom`).toBeLessThanOrEqual(bottomLimit + 0.01);
  }
}

/** Every layer of `order` is there, each one below the one before it. */
export function expectStacked(layers: Layer[], order: string[]) {
  const stack = order.map((id) => textLayer(layers, id));
  for (let i = 1; i < stack.length; i += 1) {
    expect(bounds(stack[i]).top, `${order[i]} below ${order[i - 1]}`).toBeGreaterThan(
      bounds(stack[i - 1]).bottom,
    );
  }
}
