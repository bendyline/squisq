/** Comments beside the text of a Word file. */

import { getPartRelationships, getPartXml } from '../ooxml/reader.js';
import { baseDirOf, resolveTarget } from '../ooxml/readUtils.js';
import type { OoxmlPackage } from '../ooxml/types.js';
import { findDescendants, getAllElements, getAttr, getElementTextContent } from './dom.js';

export interface DocxComment {
  id: string;
  author: string | null;
  initials: string | null;
  /** As Word wrote it, such as `2027-03-04T09:30:00Z`. */
  date: string | null;
  /** What it says, one line for each paragraph. */
  text: string;
  /** The words it is about. */
  quote: string;
  /** The comment it answers. */
  replyTo: string | null;
  /** Whether somebody marked it as done. */
  resolved: boolean;
  /**
   * Which of the document's blocks it is beside, or the one after it when
   * nothing is left there. Null for a comment on no text.
   */
  block: number | null;
}

/** A comment with the paragraph it begins in. */
export interface FoundComment {
  comment: DocxComment;
  paragraph: Element | null;
}

/** A newer part's attributes have a namespace of their own, whose prefix writers choose. */
function localAttr(element: Element, name: string): string | null {
  const found = Array.from(element.attributes).find(
    (attribute) => attribute.localName === name || attribute.name.endsWith(`:${name}`),
  );
  return found?.value || null;
}

/** Every comment of a file, in the order they stand beside the text. */
export async function readComments(
  pkg: OoxmlPackage,
  mainPath: string,
  root: Element,
): Promise<FoundComment[]> {
  const relationships = await getPartRelationships(pkg, mainPath);
  const part = async (ending: string): Promise<Document | null> => {
    const found = relationships.find(({ type }) => type.endsWith(ending));
    return found ? getPartXml(pkg, resolveTarget(baseDirOf(mainPath), found.target)) : null;
  };
  const comments = await part('/comments');
  if (!comments) return [];

  // Answers and "done" are kept apart, by the last paragraph of each comment.
  const threads = new Map<string, { parent: string | null; done: boolean }>();
  const extended = await part('/commentsExtended');
  for (const element of extended ? Array.from(extended.getElementsByTagName('*')) : []) {
    const id = element.localName === 'commentEx' ? localAttr(element, 'paraId') : null;
    if (id) {
      threads.set(id, {
        parent: localAttr(element, 'paraIdParent'),
        done: ['1', 'true', 'on'].includes(localAttr(element, 'done') ?? ''),
      });
    }
  }

  const byParagraph = new Map<string, string>();
  const found = new Map<string, FoundComment & { parent: string | null }>();
  for (const element of getAllElements(comments, 'comment')) {
    const id = getAttr(element, 'id');
    if (!id) continue;
    const paragraphs = findDescendants(element, 'p');
    const last = paragraphs[paragraphs.length - 1];
    const key = last ? localAttr(last, 'paraId') : null;
    if (key) byParagraph.set(key, id);
    const thread = key ? threads.get(key) : undefined;
    found.set(id, {
      paragraph: null,
      parent: thread?.parent ?? null,
      comment: {
        id,
        author: getAttr(element, 'author'),
        initials: getAttr(element, 'initials'),
        date: getAttr(element, 'date'),
        text: paragraphs
          .map((paragraph) => getElementTextContent(paragraph))
          .join('\n')
          .trim(),
        quote: '',
        replyTo: null,
        resolved: thread?.done ?? false,
        block: null,
      },
    });
  }
  for (const entry of found.values()) {
    entry.comment.replyTo = (entry.parent && byParagraph.get(entry.parent)) ?? null;
  }

  const order = placeComments(root, found);
  const rest = [...found.keys()].filter((id) => !order.includes(id));
  return [...order, ...rest].map((id) => {
    const { comment, paragraph } = found.get(id)!;
    return { comment, paragraph };
  });
}

/** Find the words each comment is about. Returns their ids as they come in the text. */
function placeComments(root: Element, found: ReadonlyMap<string, FoundComment>): string[] {
  const order: string[] = [];
  const open = new Set<string>();
  const walk = (element: Element, paragraph: Element | null): void => {
    for (const child of Array.from(element.children)) {
      const name = child.localName;
      const around = name === 'p' ? child : paragraph;
      if (name === 'commentRangeStart' || name === 'commentReference') {
        const id = getAttr(child, 'id') ?? '';
        const entry = found.get(id);
        if (!entry) continue;
        if (name === 'commentRangeStart') open.add(id);
        // A range may begin between two paragraphs: it is then about the next one.
        entry.paragraph ??= around ?? nextParagraph(child);
        if (!order.includes(id)) order.push(id);
      } else if (name === 'commentRangeEnd') open.delete(getAttr(child, 'id') ?? '');
      else if (name === 't' || name === 'tab' || name === 'br') {
        const text = name === 't' ? (child.textContent ?? '') : ' ';
        for (const id of open) found.get(id)!.comment.quote += text;
      } else if (name !== 'pPr' && name !== 'rPr') walk(child, around);
      if (name === 'p') for (const id of open) found.get(id)!.comment.quote += ' ';
    }
  };
  walk(root, null);
  for (const { comment } of found.values())
    comment.quote = comment.quote.replace(/\s+/g, ' ').trim();
  return order;
}

function nextParagraph(element: Element): Element | null {
  for (let at = element.nextSibling; at; at = at.nextSibling) {
    if (at.nodeType === 1 && (at as Element).localName === 'p') return at as Element;
  }
  return null;
}
