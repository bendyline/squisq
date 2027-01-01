import type { ReactNode } from 'react';

/**
 * A view of the host's own, listed under Use in the View menu: the document as
 * the host will publish it, say. It takes the place of the editing surface,
 * which stays mounted behind it with its undo steps and its scroll position.
 */
export interface HostView {
  /** Stable key, unique among the host's views. */
  key: string;
  /** The view's name, on its menu entry and on the view button. */
  label: string;
  /** The view button's label in a narrow toolbar; part of `label`. */
  shortLabel?: string;
  /** Font Awesome class string or chrome glyph name (see `Icon`). */
  icon: string;
  /** One line saying what the view is for. */
  summary: string;
  /** Draws the view. Called only while it shows; it can use `useEditorContext`. */
  render: () => ReactNode;
}
