import { useEffect } from 'react';

/** Where an arrow key means something already. */
const OWN_KEYS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="listbox"], [role="menu"], [role="dialog"], [aria-modal="true"], .monaco-editor';

/**
 * Lets plain Up and Down scroll a preview that has no focus. `surface` gives
 * what to scroll and how tall it is, or null while there is nothing.
 */
export function useArrowKeyScroll(
  enabled: boolean,
  surface: () => { scroller: Element | Window; height: number } | null,
): void {
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')
      ) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(OWN_KEYS)) return;
      const found = surface();
      if (!found) return;
      event.preventDefault();
      const distance = Math.max(64, Math.round(found.height) * 0.12);
      found.scroller.scrollBy({
        top: event.key === 'ArrowDown' ? distance : -distance,
        behavior: 'smooth',
      });
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [enabled, surface]);
}
