import { render } from '@testing-library/react';
import {
  EditorProvider,
  useEditorContext,
  type EditorContextValue,
  type EditorProviderProps,
} from '../EditorContext';

/** Mounts an EditorProvider around `children` and returns its live context. */
export function captureEditorContext({ children, ...props }: Partial<EditorProviderProps>): {
  current: EditorContextValue;
} {
  const ref: { current: EditorContextValue | null } = { current: null };
  function Probe() {
    ref.current = useEditorContext();
    return null;
  }
  render(
    <EditorProvider {...props}>
      {children}
      <Probe />
    </EditorProvider>,
  );
  return ref as { current: EditorContextValue };
}
