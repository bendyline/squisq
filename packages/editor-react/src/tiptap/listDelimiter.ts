/**
 * Numbered lists that keep the `)` their author wrote after each number.
 * `1.` and `1)` make two lists in Markdown, so the bridge has to write back
 * the one it read. It hands the `)` over as an attribute on the `<ol>`.
 */
import { Extension, wrappingInputRule } from '@tiptap/core';
import { LIST_DELIMITER_ATTR } from '../tiptapBridge';

export const ListDelimiter = Extension.create({
  name: 'listDelimiter',

  addGlobalAttributes() {
    return [
      {
        types: ['orderedList'],
        attributes: {
          delimiter: {
            default: '.',
            parseHTML: (element: HTMLElement): string =>
              element.getAttribute(LIST_DELIMITER_ATTR) === ')' ? ')' : '.',
            renderHTML: ({ delimiter }: Record<string, unknown>): Record<string, string> =>
              delimiter === ')' ? { [LIST_DELIMITER_ATTR]: ')' } : {},
          },
        },
      },
    ];
  },

  /** Typing `1) ` starts a list, as Tiptap's own rule does for `1. `. */
  addInputRules() {
    return [
      wrappingInputRule({
        find: /^(\d{1,9})\)\s$/,
        type: this.editor.schema.nodes.orderedList,
        getAttributes: ([, start]) => ({ start: Number(start), delimiter: ')' }),
        joinPredicate: ([, start], { attrs, childCount }) =>
          attrs.delimiter === ')' && attrs.start + childCount === Number(start),
      }),
    ];
  },
});
