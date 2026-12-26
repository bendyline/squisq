import type { ReactNode } from 'react';
import { useEditorContext } from '../EditorContext';
import { PreviewSettingsProvider } from '../PreviewControls';

/** Preview settings over the editor's own document, for `children` inside an EditorProvider. */
export function DocPreviewSettings({ children }: { children?: ReactNode }) {
  const { doc } = useEditorContext();
  return <PreviewSettingsProvider doc={doc}>{children}</PreviewSettingsProvider>;
}
