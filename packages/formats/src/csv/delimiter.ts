/**
 * The delimiter a `.csv` data file is read with. A reader gets only the
 * bytes, so tabs count when the first line has no comma. A `.tsv` never
 * comes here: its extension already names the tab.
 */
export function sniffCsvDelimiter(text: string): ',' | '\t' {
  const firstLine = text.slice(0, text.indexOf('\n') + 1 || text.length);
  return firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
}
