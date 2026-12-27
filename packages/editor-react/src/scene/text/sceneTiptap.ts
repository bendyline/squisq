/**
 * Slim Tiptap presets for the canvas inline text editor.
 *
 * Deliberately NOT the document editor's extension set: a textbox must not
 * recursively mount canvases (no `SceneBlockExtension`)
 * or carry block-template annotations (no `HeadingWithTemplate`).
 *
 * - `inline`  → paragraph + marks (bold/italic/strike/code) + link. Used for
 *   single-label text (diagram nodes, drawing shapes).
 * - `block`   → also icons, lists, blockquote, code block — but NO headings. Used for
 *   layout textboxes, whose content is stored as the child sub-block's
 *   markdown body (a heading there would re-parse as a sibling sub-block).
 */

import type { Extensions } from '@tiptap/core';
import Link from '@tiptap/extension-link';
import { InlineIcon } from '../../InlineIcon';
import { MarkdownEscape } from '../../MarkdownEscape';
import { PlainTextClipboard } from '../../PlainTextClipboard';
import { autolinkAttribute } from '../../tiptap/autolinkAttribute';
import { MarkedCodeStarterKit, outsideInlineCode } from '../../tiptap/markedInlineCode';
import type { SceneTextEditConfig } from './sceneTextConfig';

const SceneLink = Link.extend({
  addAttributes() {
    return { ...this.parent?.(), ...autolinkAttribute };
  },
  addPasteRules() {
    return outsideInlineCode(this.parent?.() ?? []);
  },
});

export function buildSceneTextExtensions(level: SceneTextEditConfig['level']): Extensions {
  const starter =
    level === 'inline'
      ? MarkedCodeStarterKit.configure({
          heading: false,
          bulletList: false,
          orderedList: false,
          blockquote: false,
          codeBlock: false,
          horizontalRule: false,
        })
      : MarkedCodeStarterKit.configure({ heading: false, horizontalRule: false });
  return [
    starter,
    SceneLink.configure({ openOnClick: false }),
    MarkdownEscape,
    PlainTextClipboard,
    ...(level === 'block' ? [InlineIcon] : []),
  ];
}
