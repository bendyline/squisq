/**
 * Header and footer, as one hook the toolbar mounts (the toolbar is near its
 * size budget, so the whole flow lives here). `element` is the dialog while
 * it is open, for the toolbar to portal.
 */

import { useCallback, useState, type ReactNode } from 'react';
import { useEditorContext } from '../EditorContext';
import { HeaderFooterDialog } from './HeaderFooterDialog';

export function useHeaderFooterDialog(): { open: () => void; element: ReactNode } {
  const { markdownSource, replaceAll, colorScheme, mediaProvider, linkSchemes } =
    useEditorContext();
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);

  const element = isOpen ? (
    <HeaderFooterDialog
      markdownSource={markdownSource}
      // One edit of the frontmatter: a single undo step in Write and Source.
      onSave={replaceAll}
      onClose={close}
      colorScheme={colorScheme}
      mediaProvider={mediaProvider}
      linkSchemes={linkSchemes}
    />
  ) : null;

  return { open, element };
}
