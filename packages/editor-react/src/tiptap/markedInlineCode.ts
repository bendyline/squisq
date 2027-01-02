/**
 * StarterKit whose inline code can also be a link, bold, italic, struck or
 * raised. Tiptap's own code mark excludes every other mark, so a `` [`x`](url) ``
 * or `` **`x`** `` lost its link or bold on parse, and the next save of that
 * block wrote the loss to the file.
 *
 * Code ranks last, which keeps `<code>` the innermost element: the bridge and
 * CommonMark both read its content as literal text.
 */

import type { InputRule, PasteRule } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';

/** Marks whose typed and pasted syntax (`*x*`, `~~x~~`) StarterKit handles. */
const SYNTAX_MARKS = new Set(['bold', 'italic', 'strike']);

/**
 * `rules`, leaving text that is code as it is. They used to skip it because
 * code excluded their mark; without that, a `*` inside code would become italic.
 */
export function outsideInlineCode<Rule extends InputRule | PasteRule>(rules: Rule[]): Rule[] {
  return rules.map((rule) => {
    const handler = rule.handler as (props: Parameters<Rule['handler']>[0]) => void | null;
    return Object.assign(rule, {
      handler: (props: Parameters<Rule['handler']>[0]) => {
        const { state, range } = props;
        const { code } = state.schema.marks;
        if (code && state.doc.rangeHasMark(range.from, range.to, code)) return null;
        return handler(props);
      },
    });
  });
}

export const MarkedCodeStarterKit = StarterKit.extend({
  // StarterKit declares no options of its own, and Tiptap gives an extended
  // extension none at all in that case: `configure` then merges into nothing
  // and returns nothing. `heading: false` was lost, so two headings loaded.
  addOptions() {
    return { ...this.parent?.() };
  },
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) => {
      if (extension.name === 'code') {
        // An escaped character's backslash would show inside code.
        return extension.extend({ excludes: 'code markdownEscape', priority: 1 });
      }
      if (!SYNTAX_MARKS.has(extension.name)) return extension;
      return extension.extend({
        addInputRules() {
          return outsideInlineCode<InputRule>(this.parent?.() ?? []);
        },
        addPasteRules() {
          return outsideInlineCode<PasteRule>(this.parent?.() ?? []);
        },
      });
    });
  },
});
