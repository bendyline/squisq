/**
 * DiagramMaximizedOverlay — full-editor overlay that hosts the diagram
 * canvas when the user clicks the maximize button.
 *
 * Positions over the closest `position: relative` / `position: absolute`
 * ancestor (in practice, the editor shell's root). `Esc` calls `onClose`,
 * unless the canvas used the key itself to cancel an edit or a gesture;
 * with the mouse, the canvas's own maximize button restores it.
 */

import { createPortal } from 'react-dom';
import { useEscapeDismissal } from '../useEscapeDismissal';

interface DiagramMaximizedOverlayProps {
  /** DOM node to portal into. Falls back to document.body. */
  host?: HTMLElement | null;
  /** Closes the overlay (e.g., returns to inline view). */
  onClose: () => void;
  children: React.ReactNode;
}

export function DiagramMaximizedOverlay({ host, onClose, children }: DiagramMaximizedOverlayProps) {
  useEscapeDismissal(true, onClose);

  const target = host ?? (typeof document !== 'undefined' ? document.body : null);
  if (!target) return null;

  return createPortal(
    <div className="squisq-diagram-maximized-overlay">
      <div className="squisq-diagram-maximized-content">{children}</div>
    </div>,
    target,
  );
}
