/** What `EditorShell` shows in its Use view: squisq's previews with their controls, or the host's own. */

import type { ReactNode, RefObject } from 'react';
import { PreviewToolbarControls, usePreviewSettings } from './PreviewControls';
import { PreviewPanel, type PreviewPanelProps } from './PreviewPanel';
import { PresentationModeControl, PresentationModeProvider } from './presentation/PresentationMode';
import {
  PrintModeControl,
  PrintModeProvider,
  PrintPreviewToolbar,
  usePrintMode,
} from './print/PrintMode';

export function UseModeToolbarControls({ allowPrint }: { allowPrint: boolean }) {
  const printMode = usePrintMode();
  const { activeHostView } = usePreviewSettings();
  // squisq's controls are for its own views. The filler keeps what follows at the row's end.
  if (activeHostView) return <div style={{ flex: 1 }} />;
  if (printMode.active) return <PrintPreviewToolbar />;
  return (
    <>
      <PreviewToolbarControls />
      <PresentationModeControl />
      {allowPrint && <PrintModeControl />}
    </>
  );
}

/** The Use view on screen: the host's, when one of those was chosen, or squisq's. */
export function UseView(props: PreviewPanelProps) {
  const { activeHostView } = usePreviewSettings();
  if (!activeHostView) return <PreviewPanel {...props} />;
  return (
    <div className="squisq-host-view" data-testid="host-view">
      {activeHostView.render()}
    </div>
  );
}

export function UseModeProviders({
  rootRef,
  children,
  allowPresentationWindow,
  allowPresentationFullscreen,
}: {
  rootRef: RefObject<HTMLElement>;
  children: ReactNode;
  allowPresentationWindow: boolean;
  allowPresentationFullscreen: boolean;
}) {
  return (
    <PresentationModeProvider
      rootRef={rootRef}
      allowWindow={allowPresentationWindow}
      allowFullscreen={allowPresentationFullscreen}
    >
      <PrintModeProvider rootRef={rootRef}>{children}</PrintModeProvider>
    </PresentationModeProvider>
  );
}
