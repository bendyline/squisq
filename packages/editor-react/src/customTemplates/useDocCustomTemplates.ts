/**
 * useDocCustomTemplates — read + persist the active doc's custom
 * templates (the list inlined into the doc's frontmatter under
 * `squisq-custom-templates`).
 *
 * Both the WYSIWYG editor and the standalone Custom Layout Manager need
 * the same two things: the layouts the markdown source holds now and a way
 * to write a new list back into it. Centralizing the frontmatter encoding
 * here keeps the two call sites from drifting.
 */

import { useCallback, useMemo } from 'react';
import type { CustomTemplateDefinition } from '@bendyline/squisq/schemas';
import { readDocCustomTemplates, writeDocCustomTemplates } from '../customDefinitionsFrontmatter';
import { useEditorContext } from '../EditorContext';
import { stripFrontmatter } from '../frontmatter';

export interface DocCustomTemplates {
  /** Custom templates inlined in the active doc's frontmatter. */
  docTemplates: CustomTemplateDefinition[];
  /**
   * Persist a new custom-templates list back into the markdown source's
   * frontmatter so the doc round-trips through save/load. Layouts in the
   * source that cannot be read are not in `docTemplates`, and are kept.
   * Does nothing when the document is read-only.
   */
  onDocTemplatesChange: (next: CustomTemplateDefinition[]) => void;
}

export function useDocCustomTemplates(): DocCustomTemplates {
  const { markdownSource, setMarkdownSource, readOnly } = useEditorContext();
  const { frontmatter } = stripFrontmatter(markdownSource);
  // Memoized so identity is stable across renders that don't touch
  // frontmatter — keeps the CustomTemplateProvider value stable.
  const docTemplates = useMemo(() => readDocCustomTemplates(frontmatter), [frontmatter]);
  const onDocTemplatesChange = useCallback(
    (next: CustomTemplateDefinition[]) => {
      if (readOnly) return;
      const updated = writeDocCustomTemplates(markdownSource, next);
      if (updated !== markdownSource) setMarkdownSource(updated);
    },
    [markdownSource, readOnly, setMarkdownSource],
  );
  return { docTemplates, onDocTemplatesChange };
}
