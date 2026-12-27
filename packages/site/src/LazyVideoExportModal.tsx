/**
 * LazyVideoExportModal — `VideoExportModal`, fetched the first time the site
 * opens it.
 *
 * The modal statically reaches the whole browser export pipeline — the frame
 * capture hook, the WebCodecs encoder and its H.264 probe, the audio mix and
 * the GIF transcode — none of which a visitor needs until they choose to
 * export a video. Importing it directly put all of that in the startup
 * payload (`e2e/startup-performance.spec.ts` holds the budget).
 *
 * The fetch can fail: offline, or in a tab opened before a redeploy. Then the
 * visitor is told and the modal closes, so choosing the export again retries.
 */

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import type { VideoExportModal as VideoExportModalComponent } from '@bendyline/squisq-video-react';

export function LazyVideoExportModal(props: ComponentProps<typeof VideoExportModalComponent>) {
  const [Modal, setModal] = useState<typeof VideoExportModalComponent | null>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    let cancelled = false;
    import('@bendyline/squisq-video-react').then(
      (module) => {
        if (!cancelled) setModal(() => module.VideoExportModal);
      },
      (err: unknown) => {
        if (cancelled) return;
        console.error('Video export failed:', err);
        alert(`Video export failed: ${err instanceof Error ? err.message : String(err)}`);
        onCloseRef.current();
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return Modal && <Modal {...props} />;
}
