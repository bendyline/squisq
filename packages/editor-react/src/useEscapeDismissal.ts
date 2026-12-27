import { useEffect, useRef, type RefObject } from 'react';

interface EscapeLayer {
  accepts: (event: KeyboardEvent) => boolean;
}

const escapeDismissalStack: EscapeLayer[] = [];

/**
 * Give toolbar popovers one predictable Escape contract even when a pointer
 * opened the popover and focus never moved inside it.
 *
 * A non-modal pane passes itself as `scopeRef`: it then takes only an Escape
 * pressed inside it, and leaves any other to the layers below.
 */
export function useEscapeDismissal(
  open: boolean,
  onDismiss: () => void,
  triggerRef?: RefObject<HTMLElement>,
  scopeRef?: RefObject<HTMLElement>,
): void {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (!open) return;
    const layer: EscapeLayer = {
      accepts: (event) => !scopeRef || !!scopeRef.current?.contains(event.target as Node),
    };
    escapeDismissalStack.push(layer);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        escapeDismissalStack.filter((l) => l.accepts(event)).pop() !== layer
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      dismissRef.current();
      triggerRef?.current?.focus({ preventScroll: true });
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const index = escapeDismissalStack.lastIndexOf(layer);
      if (index >= 0) escapeDismissalStack.splice(index, 1);
    };
  }, [open, triggerRef, scopeRef]);
}
