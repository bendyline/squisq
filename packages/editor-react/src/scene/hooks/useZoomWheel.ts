import { useEffect, useRef, type RefObject } from 'react';

/**
 * Ctrl/Cmd + wheel over a canvas, which is also what a trackpad pinch sends.
 * A plain wheel is left alone: it scrolls the page the canvas is part of.
 *
 * React listens for `wheel` passively, so an `onWheel` handler cannot stop the
 * browser from zooming the whole page as well.
 */
export function useZoomWheel(
  ref: RefObject<Element | null>,
  onZoom: (event: WheelEvent) => void,
): void {
  const latest = useRef(onZoom);
  latest.current = onZoom;
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const onWheel = (event: Event) => {
      const wheel = event as WheelEvent;
      if (!wheel.ctrlKey && !wheel.metaKey) return;
      wheel.preventDefault();
      latest.current(wheel);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [ref]);
}
