/**
 * useDocCustomThemes — read + persist the active doc's custom themes (the
 * list inlined into the doc's frontmatter under `squisq-custom-themes`).
 *
 * The theme analog of `useDocCustomTemplates`. Both the CustomThemeProvider
 * and any manager surface need the same two things: the themes the markdown
 * source holds now and a way to write a new list back into it. Centralizing
 * the frontmatter encoding here keeps call sites from drifting.
 */

import { useCallback, useMemo } from 'react';
import type { Theme } from '@bendyline/squisq/schemas';
import { readDocCustomThemes, writeDocCustomThemes } from '../customDefinitionsFrontmatter';
import { useEditorContext } from '../EditorContext';
import { stripFrontmatter } from '../frontmatter';

export interface DocCustomThemes {
  /** Custom themes inlined in the active doc's frontmatter. */
  docThemes: Theme[];
  /**
   * Persist a new custom-themes list back into the markdown source's
   * frontmatter so the doc round-trips through save/load. Themes in the
   * source that cannot be read are not in `docThemes`, and are kept. Does
   * nothing when the document is read-only.
   */
  onDocThemesChange: (next: Theme[]) => void;
}

export function useDocCustomThemes(): DocCustomThemes {
  const { markdownSource, setMarkdownSource, readOnly } = useEditorContext();
  const { frontmatter } = stripFrontmatter(markdownSource);
  // Memoized so identity is stable across renders that don't touch
  // frontmatter — keeps the CustomThemeProvider value stable.
  const docThemes = useMemo(() => readDocCustomThemes(frontmatter), [frontmatter]);
  const onDocThemesChange = useCallback(
    (next: Theme[]) => {
      if (readOnly) return;
      const updated = writeDocCustomThemes(markdownSource, next);
      if (updated !== markdownSource) setMarkdownSource(updated);
    },
    [markdownSource, readOnly, setMarkdownSource],
  );
  return { docThemes, onDocThemesChange };
}
