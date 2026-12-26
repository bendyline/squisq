/**
 * Which clip an element of the Write view belongs to. A document may use one
 * file several times with different edits, so the target also says which use
 * of the file the element shows.
 */

import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorContextValue } from '../EditorContext';
import { DOCUMENT_TRAY_KEY } from '../documentTray/DocumentTrayExtension';
import {
  listEditableMedia,
  mediaTargetFromAnnotationText,
  mediaTargetFromElement,
  type LocatedMediaEditTarget,
} from './mediaEditTargets';

/** The file a node plays, for the nodes `listEditableMedia` lists. */
function clipSource(node: PMNode): string | null {
  const type = node.type.name;
  if (type === 'audio' || type === 'video') {
    const src: unknown = node.attrs.src;
    return typeof src === 'string' ? src : null;
  }
  return type === 'paragraph'
    ? (mediaTargetFromAnnotationText(node.textContent)?.src ?? null)
    : null;
}

export function mediaTargetInEditor(
  element: Element,
  {
    doc,
    tiptapEditor,
    activeBlockStartLine,
  }: Pick<EditorContextValue, 'doc' | 'tiptapEditor' | 'activeBlockStartLine'>,
): LocatedMediaEditTarget | null {
  const target = mediaTargetFromElement(element);
  if (!target || !tiptapEditor) return target;
  const { state, view } = tiptapEditor;

  // A tray player is drawn outside the page, whose own node for it is hidden.
  const trayId = element.closest<HTMLElement>('[data-squisq-document-tray-item]')?.dataset
    .squisqDocumentTrayItem;
  const trayItem = DOCUMENT_TRAY_KEY.getState(state)?.items.find((item) => item.id === trayId);

  let shown = 0;
  let found = false;
  state.doc.descendants((node, pos) => {
    if (found) return false;
    if (clipSource(node) !== target.src) return true;
    found = trayItem ? trayItem.pos === pos : !!view.nodeDOM(pos)?.contains(element);
    if (!found) shown++;
    return false;
  });
  if (!found) return target;

  // In a block layout the page holds one block; count the uses before it.
  const before =
    doc && activeBlockStartLine != null
      ? listEditableMedia(doc).filter(
          (item) => item.src === target.src && item.sourceLine < activeBlockStartLine,
        ).length
      : 0;
  return { ...target, occurrence: before + shown };
}
