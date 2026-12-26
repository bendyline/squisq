/**
 * Native PowerPoint tables.
 *
 * The slideshow draws tables as tables: a `dataTable` slide's table layer,
 * and tables written in an ordinary slide's body (the content template's
 * rich text). Each becomes one `a:tbl` graphic frame, which PowerPoint can
 * edit, styled the way the player draws it; bodyBlocks.ts sets a body's table
 * between the words around it.
 */

import type { TableLayer } from '@bendyline/squisq/schemas';
import { escapeXml } from '../ooxml/xmlUtils.js';
import { officeTypeface, parseCssColor, solidColorXml, textLinkXml } from './drawingXml.js';
import type { ParsedColor } from './cssPaint.js';
import { EMU_PER_CANVAS_PX, resolveLayerRect, toEmuRect, type LayerRect } from './geometry.js';
import { TEXT_PX_TO_CENTIPOINTS } from './layerText.js';
import { DEFAULT_FONT } from './styles.js';
import { averageCharEm, wrapByChars } from './textFit.js';
import { splitAtLinks, type LinkedTable, type TextLink } from './textLinks.js';

export interface NativeTableStyle {
  /** Cell type size, canvas px. */
  fontSize: number;
  fontFamily?: string;
  headerFontFamily?: string;
  /** Cell text colour (CSS). */
  color: string;
  headerColor?: string;
  headerFill: ParsedColor | null;
  cellFill: ParsedColor | null;
  /** Fill of every second body row (the player's banding), if any. */
  evenRowFill: ParsedColor | null;
  border: ParsedColor | null;
  /** Border width, canvas px. */
  borderWidth: number;
  /** Cell padding, canvas px. */
  padX: number;
  padY: number;
  lineHeight: number;
  verticalAnchor: 't' | 'ctr';
}

function columnCount(table: LinkedTable): number {
  return Math.max(1, table.header.length, ...table.rows.map((row) => row.length));
}

/** Each row's height (canvas px) when the table is `width` wide. */
export function tableRowHeights(
  table: LinkedTable,
  style: NativeTableStyle,
  width: number,
): number[] {
  const columns = columnCount(table);
  const charPx =
    style.fontSize *
    averageCharEm({ fontSize: style.fontSize, fontFamily: style.fontFamily, color: style.color });
  const chars = Math.max(1, Math.floor((width / columns - style.padX * 2) / charPx));
  const lineHeight = style.fontSize * style.lineHeight;
  return [table.header, ...table.rows].map((row) => {
    const lines = Math.max(
      1,
      ...Array.from({ length: columns }, (_, index) =>
        (row[index] ?? '')
          .split('\n')
          .reduce((count, line) => count + wrapByChars(line, chars).length, 0),
      ),
    );
    return lines * lineHeight + style.padY * 2;
  });
}

function borderXml(tag: string, style: NativeTableStyle): string {
  if (!style.border || style.borderWidth <= 0) return `<a:${tag}><a:noFill/></a:${tag}>`;
  const width = Math.max(1, Math.round(style.borderWidth * EMU_PER_CANVAS_PX));
  return (
    `<a:${tag} w="${width}" cap="flat" cmpd="sng" algn="ctr">` +
    `${solidColorXml(style.border)}<a:prstDash val="solid"/></a:${tag}>`
  );
}

function cellXml(
  text: string,
  header: boolean,
  fill: ParsedColor | null,
  align: string | null | undefined,
  style: NativeTableStyle,
  links?: readonly TextLink[],
): string {
  const size = Math.max(100, Math.round(style.fontSize * TEXT_PX_TO_CENTIPOINTS));
  const color = parseCssColor(header ? (style.headerColor ?? style.color) : style.color, '000000');
  const typeface = escapeXml(
    officeTypeface(
      header ? (style.headerFontFamily ?? style.fontFamily) : style.fontFamily,
      DEFAULT_FONT,
    ),
  );
  const algn = align === 'center' ? 'ctr' : align === 'right' ? 'r' : 'l';
  const runProps = `lang="en-US" sz="${size}"${header ? ' b="1"' : ''} dirty="0"`;
  let lineStart = 0;
  const paragraphs = text
    .split('\n')
    .map((line) => {
      const start = lineStart;
      lineStart += line.length + 1;
      const runs = splitAtLinks(text, start, start + line.length, links).map(
        (part) =>
          `<a:r><a:rPr ${runProps}>${solidColorXml(color)}<a:latin typeface="${typeface}"/>` +
          `${textLinkXml(part.target)}</a:rPr><a:t>${escapeXml(part.text)}</a:t></a:r>`,
      );
      return `<a:p><a:pPr algn="${algn}"/>${runs.join('')}` + `<a:endParaRPr ${runProps}/></a:p>`;
    })
    .join('');
  const marX = Math.round(style.padX * EMU_PER_CANVAS_PX);
  const marY = Math.round(style.padY * EMU_PER_CANVAS_PX);
  // CT_TableCellProperties: the four edges, then the fill.
  return (
    `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</a:txBody>` +
    `<a:tcPr marL="${marX}" marR="${marX}" marT="${marY}" marB="${marY}" anchor="${style.verticalAnchor}">` +
    ['lnL', 'lnR', 'lnT', 'lnB'].map((tag) => borderXml(tag, style)).join('') +
    (fill ? solidColorXml(fill) : '<a:noFill/>') +
    `</a:tcPr></a:tc>`
  );
}

/**
 * One `p:graphicFrame` holding a native table: equal columns across `rect`,
 * rows `rowHeights` tall (canvas px), header row bold and tinted.
 */
export function nativeTableFrameXml(
  table: LinkedTable,
  style: NativeTableStyle,
  rect: LayerRect,
  rowHeights: readonly number[],
  shapeId: number,
  name: string,
): string {
  const columns = columnCount(table);
  const total = rowHeights.reduce((sum, height) => sum + height, 0);
  const area = toEmuRect({ ...rect, height: total });
  const columnWidth = Math.floor(area.width / columns);
  const grid = Array.from(
    { length: columns },
    (_, index) =>
      `<a:gridCol w="${index === columns - 1 ? area.width - columnWidth * (columns - 1) : columnWidth}"/>`,
  ).join('');
  const rows = [table.header, ...table.rows]
    .map((row, rowIndex) => {
      const header = rowIndex === 0;
      const fill = header
        ? style.headerFill
        : rowIndex % 2 === 0
          ? (style.evenRowFill ?? style.cellFill)
          : style.cellFill;
      const height = Math.max(1, Math.round((rowHeights[rowIndex] ?? 0) * EMU_PER_CANVAS_PX));
      const cells = Array.from({ length: columns }, (_, index) =>
        cellXml(
          row[index] ?? '',
          header,
          fill,
          table.align?.[index],
          style,
          table.links?.[rowIndex]?.[index],
        ),
      ).join('');
      return `<a:tr h="${height}">${cells}</a:tr>`;
    })
    .join('');
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${shapeId}" name="${escapeXml(name)}"/>` +
    `<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/>` +
    `</p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${area.x}" y="${area.y}"/><a:ext cx="${area.width}" cy="${area.height}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
    `<a:tbl><a:tblPr firstRow="1" bandRow="${style.evenRowFill ? 1 : 0}"/>` +
    `<a:tblGrid>${grid}</a:tblGrid>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

/** A `dataTable` slide's table layer as one native table filling its box. */
export function tableLayerXml(layer: TableLayer, table: LinkedTable, shapeId: number): string {
  const { style } = layer.content;
  const rect = resolveLayerRect(layer.position, 1920, 1080);
  const rowCount = table.rows.length + 1;
  const tableStyle: NativeTableStyle = {
    fontSize: style.fontSize,
    fontFamily: style.fontFamily,
    headerFontFamily: style.headerFontFamily ?? style.fontFamily,
    color: style.cellColor,
    headerColor: style.headerColor,
    headerFill: style.headerBackground ? parseCssColor(style.headerBackground, 'FFFFFF') : null,
    cellFill: style.cellBackground ? parseCssColor(style.cellBackground, 'FFFFFF') : null,
    evenRowFill: null,
    border: style.borderColor ? parseCssColor(style.borderColor, '000000') : null,
    borderWidth: 1,
    padX: Math.max(4, style.fontSize * 0.25),
    padY: Math.max(4, style.fontSize * 0.25),
    lineHeight: 1.2,
    verticalAnchor: 'ctr',
  };
  // The player divides the layer's box among the rows; a row whose text
  // needs more room gets it.
  const needed = tableRowHeights(table, tableStyle, rect.width);
  const heights = needed.map((height) => Math.max(height, rect.height / rowCount));
  return nativeTableFrameXml(table, tableStyle, rect, heights, shapeId, layer.id);
}
