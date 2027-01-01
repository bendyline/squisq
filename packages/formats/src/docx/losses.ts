/** What a Word file has that the imported document doesn't, in plain words. */

import {
  findDescendants,
  getAllChildElements,
  getAttr,
  getFirstChildElement,
  localNames,
} from './dom.js';

export type DocxLossKind =
  | 'tracked-changes'
  | 'comments'
  | 'equations'
  | 'charts'
  | 'shapes'
  | 'text-boxes'
  | 'merged-cells'
  | 'nested-tables'
  | 'endnotes'
  | 'underline'
  | 'page-breaks'
  | 'sections'
  | 'columns'
  | 'headers'
  | 'line-numbering'
  | 'fields'
  | 'hand-formatting';

export interface DocxLoss {
  what: DocxLossKind;
  count: number;
  /** For a person: what it is, and what became of it. */
  message: string;
}

export class DocxLosses {
  private readonly counts = new Map<DocxLossKind, number>();
  private readonly messages = new Map<DocxLossKind, (count: number) => string>();

  add(what: DocxLossKind, count: number, message: (count: number) => string): void {
    if (count <= 0) return;
    this.counts.set(what, (this.counts.get(what) ?? 0) + count);
    this.messages.set(what, message);
  }

  list(): DocxLoss[] {
    return [...this.counts].map(([what, count]) => ({
      what,
      count,
      message: this.messages.get(what)!(count),
    }));
  }
}

/** `1 comment was`, `3 comments were`. */
export function counted(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? `1 ${one} was` : `${count} ${many} were`;
}

/** Whether a run is underlined by itself, and not as a link or by nothing. */
export function isUnderlined(rPr: Element | null): boolean {
  const mark = rPr && getFirstChildElement(rPr, 'u');
  return Boolean(mark) && !['none', null].includes(getAttr(mark!, 'val'));
}

/** What one part of the file holds that no Markdown document can. */
export function findLosses(root: Element, losses: DocxLosses, keepsPaper = false): void {
  const present = localNames(root);
  const all = (name: string): Element[] => (present.has(name) ? findDescendants(root, name) : []);

  losses.add(
    'equations',
    all('oMath').length,
    (count) => `${counted(count, 'equation')} read as plain text.`,
  );

  let charts = 0;
  let shapes = 0;
  for (const drawing of all('drawing')) {
    const [data] = findDescendants(drawing, 'graphicData');
    const kind = data?.getAttribute('uri') ?? '';
    if (/\/(chart|chartex|diagram)$/.test(kind)) charts++;
    else if (
      /wordprocessing(Shape|Group|Canvas)$/.test(kind) &&
      findDescendants(drawing, 'blip').length === 0 &&
      findDescendants(drawing, 'txbxContent').length === 0
    ) {
      shapes++;
    }
  }
  losses.add(
    'charts',
    charts,
    (count) => `${counted(count, 'chart or diagram', 'charts or diagrams')} left out.`,
  );
  losses.add('shapes', shapes, (count) => `${counted(count, 'drawn shape')} left out.`);

  const boxes = all('txbxContent').filter((box) => !isInside(box, 'Fallback', root));
  losses.add(
    'text-boxes',
    boxes.length,
    (count) => `${counted(count, 'text box', 'text boxes')} put into the running text.`,
  );

  const tables = all('tbl');
  losses.add(
    'nested-tables',
    tables.filter((table) => isInside(table, 'tc', root)).length,
    (count) =>
      `${counted(count, 'table inside another', 'tables inside others')} made part of a cell's text.`,
  );
  const merged = tables.filter((table) =>
    getAllChildElements(table, 'tr').some((row) =>
      getAllChildElements(row, 'tc').some((cell) => {
        const props = getFirstChildElement(cell, 'tcPr');
        return (
          props &&
          (getFirstChildElement(props, 'gridSpan') ?? getFirstChildElement(props, 'vMerge'))
        );
      }),
    ),
  );
  losses.add('merged-cells', merged.length, (count) =>
    count === 1
      ? '1 table has merged cells, which became cells of their own.'
      : `${count} tables have merged cells, which became cells of their own.`,
  );

  if (keepsPaper) return;
  const runs = all('r');
  losses.add(
    'underline',
    runs.filter(
      (run) => isUnderlined(getFirstChildElement(run, 'rPr')) && !isInside(run, 'hyperlink', root),
    ).length,
    (count) => `Underlining was left out in ${count} place${count === 1 ? '' : 's'}.`,
  );
  losses.add(
    'page-breaks',
    all('br').filter((mark) => getAttr(mark, 'type') === 'page').length,
    (count) => `${counted(count, 'page break')} left out.`,
  );
}

function isInside(element: Element, name: string, root: Element): boolean {
  for (let at = element.parentNode; at && at !== root; at = at.parentNode) {
    if ((at as Element).localName === name) return true;
  }
  return false;
}
