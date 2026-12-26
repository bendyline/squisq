/**
 * Tiptap attributes for a player's file: `src`, and whatever the author wrote
 * between `<video>` and `</video>` (`<source>`, `<track>`, fallback text).
 *
 * The node is an atom, so that markup has no node of its own to live in. It is
 * carried verbatim in an attribute, which the Markdown bridge writes back as
 * the element's content.
 */

import { unescapeHtml } from '../htmlEntities';

export const MEDIA_INNER_ATTR = 'data-squisq-media-inner';

/** The file a player's inner markup names first, or null. */
export function nestedSourceOf(inner: string): string | null {
  const src = /<source\b(?:[^>"']|"[^"]*"|'[^']*')*?\ssrc=(?:"([^"]*)"|'([^']*)')/i.exec(inner);
  return src ? unescapeHtml(src[1] ?? src[2] ?? '') : null;
}

interface MediaSourceAttribute {
  default: null;
  parseHTML: (element: HTMLElement) => string | null;
  renderHTML?: (attributes: Record<string, unknown>) => Record<string, string>;
}

export function mediaSourceAttributes(): Record<'src' | 'innerMarkup', MediaSourceAttribute> {
  const innerOf = (element: HTMLElement): string | null => {
    const inner = element.getAttribute(MEDIA_INNER_ATTR) ?? element.innerHTML;
    return inner.trim() ? inner : null;
  };
  return {
    src: {
      default: null,
      parseHTML: (element) => element.getAttribute('src') ?? nestedSourceOf(innerOf(element) ?? ''),
    },
    innerMarkup: {
      default: null,
      parseHTML: innerOf,
      renderHTML: ({ innerMarkup }): Record<string, string> =>
        typeof innerMarkup === 'string' && innerMarkup ? { [MEDIA_INNER_ATTR]: innerMarkup } : {},
    },
  };
}
