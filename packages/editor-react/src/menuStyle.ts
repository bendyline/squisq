import type { CSSProperties } from 'react';

/**
 * Place a menu at a point in the window, as a native menu does: below it, above
 * it where only that fits, and otherwise slid up and scrolling if need be.
 */
export function computeMenuStyle(
  point: { x: number; y: number },
  element?: HTMLElement | null,
): CSSProperties {
  const width = element?.getBoundingClientRect().width ?? 220;
  // The natural height: scrollHeight ignores the max-height an earlier pass set.
  const height = element ? element.scrollHeight + element.offsetHeight - element.clientHeight : 150;
  const margin = 8;
  const gap = 4;
  // The menu key opens at a caret that may be scrolled out of the window.
  const y = Math.min(Math.max(0, point.y), window.innerHeight);
  let top = y + gap;
  if (top + height + margin > window.innerHeight) {
    // Open upward where that fits. Otherwise slide up just far enough to fit,
    // as a native menu does; only a menu taller than the window scrolls.
    top =
      y - height - gap >= margin
        ? y - height - gap
        : Math.max(margin, window.innerHeight - height - margin);
  }
  const left = Math.min(
    Math.max(margin, point.x),
    Math.max(margin, window.innerWidth - width - margin),
  );
  return {
    position: 'fixed',
    top,
    left,
    zIndex: 9999,
    boxSizing: 'border-box',
    maxHeight: Math.max(0, window.innerHeight - top - margin),
    overflowY: 'auto',
  };
}
