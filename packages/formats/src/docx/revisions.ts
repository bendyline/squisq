/**
 * Tracked changes: listed, and then settled one way or the other.
 *
 * Settling works on the XML before anything is converted, so that what follows
 * sees the paragraphs, rows and runs of a file without tracked changes.
 */

import { NS_WML } from '../ooxml/namespaces.js';
import {
  findDescendants,
  getAllChildElements,
  getAttr,
  getFirstChildElement,
  localNames,
} from './dom.js';

/**
 * How a file's tracked changes are read. `accept` and `reject` give the text as
 * it would be without them; `mark` keeps both, in `<ins>` and `<del>`.
 */
export type DocxTrackedChanges = 'accept' | 'reject' | 'mark';

export interface DocxChange {
  /** `formatting` is a change of looks alone. */
  kind: 'insertion' | 'deletion' | 'move' | 'formatting';
  author: string | null;
  /** As Word wrote it, such as `2027-03-04T09:30:00Z`. */
  date: string | null;
  /** The words it is about; empty for a paragraph break. */
  text: string;
  /**
   * Which of the document's blocks it is in, or the one after it when nothing
   * is left there. Null in a header or footer.
   */
  block: number | null;
}

/** A change with the paragraph it is in. */
export interface FoundChange {
  change: DocxChange;
  paragraph: Element | null;
}

/** Elements that hold changed content, and what each says of it. */
const CONTENT: Readonly<Record<string, 'insertion' | 'deletion' | 'move' | null>> = {
  ins: 'insertion',
  del: 'deletion',
  moveTo: 'move',
  // The same words as at the place they moved to.
  moveFrom: null,
};
const FORMATTING = new Set([
  'rPrChange',
  'pPrChange',
  'sectPrChange',
  'tblPrChange',
  'trPrChange',
  'tcPrChange',
  'numberingChange',
]);

/** Whether anything below `root` is tracked. */
export function hasChanges(root: Element): boolean {
  return [...localNames(root)].some(
    (name) => name in CONTENT || FORMATTING.has(name) || name === 'cellIns' || name === 'cellDel',
  );
}

/** Words, deleted ones too. */
function wordsOf(element: Element): string {
  const parts: string[] = [];
  const walk = (at: Element): void => {
    if (at.localName === 't' || at.localName === 'delText') parts.push(at.textContent ?? '');
    else if (/^(tab|br|cr)$/.test(at.localName)) parts.push(' ');
    else if (!/^(rPr|pPr)$/.test(at.localName)) Array.from(at.children).forEach(walk);
  };
  walk(element);
  return parts.join('');
}

const ancestor = (element: Element, name: string): Element | null => {
  for (let at = element.parentNode as Element | null; at; at = at.parentNode as Element | null) {
    if (at.localName === name) return at;
  }
  return null;
};

/** Every tracked change below `root`, in reading order. */
export function findChanges(root: Element): FoundChange[] {
  const list: Array<FoundChange & { element: Element }> = [];
  const add = (
    kind: DocxChange['kind'],
    element: Element,
    text: string,
    paragraph: Element | null,
  ): void => {
    const author = getAttr(element, 'author');
    const last = list[list.length - 1];
    // Word cuts one change into pieces wherever the formatting changes.
    if (
      last &&
      kind !== 'formatting' &&
      last.change.kind === kind &&
      last.change.author === author &&
      last.paragraph === paragraph &&
      last.element.parentNode === element.parentNode &&
      !wordsBetween(last.element, element)
    ) {
      last.change.text += text;
      last.element = element;
      return;
    }
    const change: DocxChange = { kind, author, date: getAttr(element, 'date'), text, block: null };
    list.push({ change, paragraph, element });
  };

  const walk = (element: Element, paragraph: Element | null): void => {
    for (const child of Array.from(element.children)) {
      const name = child.localName;
      const around = name === 'p' ? child : paragraph;
      if (FORMATTING.has(name)) {
        const run = name === 'rPrChange' ? ancestor(child, 'r') : null;
        // Of a paragraph's own looks, its words are what a person would look for.
        add('formatting', child, run ? wordsOf(run) : around ? wordsOf(around) : '', around);
        continue;
      }
      if (name in CONTENT) {
        const kind = CONTENT[name];
        const holder = child.parentNode as Element;
        if (holder.localName === 'trPr') {
          const row = ancestor(child, 'tr')!;
          if (kind) add(kind, child, wordsOf(row).trim(), findDescendants(row, 'p')[0] ?? null);
          continue;
        }
        if (holder.localName === 'rPr') {
          // A paragraph's own mark: part of a change to its words, if there is one.
          const near = list.some(
            (entry) => entry.paragraph === around && entry.change.kind === kind,
          );
          const own = around && hasContentChange(around, name);
          if (kind && !near && !own) add(kind, child, '', around);
          continue;
        }
        if (kind) add(kind, child, wordsOf(child), around);
        continue;
      }
      if (name === 'cellIns' || name === 'cellDel') {
        const cell = ancestor(child, 'tc');
        add(
          name === 'cellIns' ? 'insertion' : 'deletion',
          child,
          cell ? wordsOf(cell) : '',
          cell ? (findDescendants(cell, 'p')[0] ?? null) : null,
        );
        continue;
      }
      walk(child, around);
    }
  };
  walk(root, null);
  return list.map(({ change, paragraph }) => ({ change, paragraph }));
}

function hasContentChange(paragraph: Element, name: string): boolean {
  return findDescendants(paragraph, name).some(
    (element) => !/^(rPr|trPr)$/.test((element.parentNode as Element).localName),
  );
}

/** Words that stand between two elements with the same parent. */
function wordsBetween(before: Element, after: Element): string {
  let text = '';
  for (let at = before.nextSibling; at && at !== after; at = at.nextSibling) {
    if (at.nodeType === 1) text += wordsOf(at as Element);
  }
  return text;
}

/** Settle every change below `root`. `mark` leaves them for the conversion to mark. */
export function settleChanges(root: Element, how: DocxTrackedChanges): void {
  if (how === 'mark') return;
  const isAccepted = how === 'accept';
  const gone = isAccepted ? ['del', 'moveFrom'] : ['ins', 'moveTo'];
  const kept = isAccepted ? ['ins', 'moveTo'] : ['del', 'moveFrom'];
  if (!isAccepted) restoreLooks(root);

  const goneCell = isAccepted ? 'cellDel' : 'cellIns';
  for (const mark of findDescendants(root, goneCell)) remove(ancestor(mark, 'tc'));
  for (const name of gone) {
    for (const element of findDescendants(root, name)) {
      const holder = element.parentNode as Element | null;
      if (holder?.localName === 'trPr') remove(ancestor(element, 'tr'));
      else if (holder && holder.localName !== 'rPr') remove(element);
    }
  }
  for (const name of kept) {
    for (const element of findDescendants(root, name)) {
      if (!/^(rPr|trPr)$/.test((element.parentNode as Element).localName)) unwrap(element);
    }
  }
  if (!isAccepted) for (const text of findDescendants(root, 'delText')) rename(text, 't');

  // A paragraph whose end is gone runs on into the next one, which gives it its looks.
  for (const paragraph of findDescendants(root, 'p')) {
    const marks = getFirstChildElement(paragraph, 'pPr');
    const own = marks && getFirstChildElement(marks, 'rPr');
    if (!own || !gone.some((name) => getFirstChildElement(own, name))) continue;
    const next = nextElement(paragraph);
    if (next?.localName !== 'p') continue;
    const first = getFirstChildElement(next, 'pPr')?.nextSibling ?? next.firstChild;
    for (const child of Array.from(paragraph.childNodes)) {
      if (child !== marks) next.insertBefore(child, first);
    }
    remove(paragraph);
  }
  // A table without rows is none.
  for (const table of findDescendants(root, 'tbl')) {
    if (getAllChildElements(table, 'tr').length === 0) remove(table);
  }
}

/** Give runs and paragraphs the looks they had before. */
function restoreLooks(root: Element): void {
  for (const name of ['rPr', 'pPr']) {
    for (const change of findDescendants(root, `${name}Change`)) {
      const now = change.parentNode as Element;
      const before = getFirstChildElement(change, name);
      for (const child of Array.from(now.children)) {
        // The looks of a paragraph's mark, and the section it ends, are no part of the change.
        if (name === 'pPr' && /^(rPr|sectPr)$/.test(child.localName)) continue;
        if (name === 'rPr' && /^(ins|del|moveFrom|moveTo)$/.test(child.localName)) continue;
        now.removeChild(child);
      }
      for (const child of Array.from(before?.children ?? [])) {
        now.insertBefore(child, now.firstChild);
      }
    }
  }
}

function nextElement(element: Element): Element | null {
  for (let at = element.nextSibling; at; at = at.nextSibling) {
    const next = at as Element;
    // Bookmarks and comment ranges between paragraphs part nothing.
    if (
      at.nodeType === 1 &&
      !/^(bookmark|comment|permStart|permEnd|proofErr)/.test(next.localName)
    ) {
      return next;
    }
  }
  return null;
}

function remove(element: Element | null): void {
  element?.parentNode?.removeChild(element);
}

function unwrap(element: Element): void {
  const parent = element.parentNode;
  if (!parent) return;
  for (const child of Array.from(element.childNodes)) parent.insertBefore(child, element);
  parent.removeChild(element);
}

function rename(element: Element, name: string): void {
  const made = element.ownerDocument.createElementNS(NS_WML, `w:${name}`);
  made.textContent = element.textContent;
  element.parentNode?.replaceChild(made, element);
}
