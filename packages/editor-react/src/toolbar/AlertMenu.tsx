/**
 * AlertMenu — the Insert menu's list of alert kinds (Note, Tip, Important,
 * Warning, Caution). With the caret inside a quote or an alert it changes
 * that one instead, and offers the way back to a plain quote.
 *
 * Opening it moves the focus in; the arrow keys walk the list, and Left or
 * Escape returns to the menu entry that opened it.
 */

import { useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  MARKDOWN_ALERT_KINDS,
  MARKDOWN_ALERT_LABELS,
  type MarkdownAlertKind,
} from '@bendyline/squisq/markdown';
import { alertIconSvg } from '@bendyline/squisq/schemas';
import { Icon } from '../Icon';

const DESCRIPTIONS: Readonly<Record<MarkdownAlertKind, string>> = {
  note: 'worth knowing',
  tip: 'a better way',
  important: 'needed to succeed',
  warning: 'needs care now',
  caution: 'risks harm',
};

const GAP = 4;
const MARGIN = 8;

export function AlertMenu({
  trigger,
  menuRef,
  colorScheme,
  current,
  onSelect,
  onClose,
}: {
  /** The Insert menu entry that opened this list. */
  trigger: HTMLElement;
  menuRef: RefObject<HTMLDivElement>;
  colorScheme: string;
  /** The alert the caret is in, null in a plain quote, undefined outside both. */
  current: MarkdownAlertKind | null | undefined;
  onSelect: (kind: MarkdownAlertKind | null) => void;
  onClose: () => void;
}) {
  const focused = useRef(false);

  // Beside the entry, or on its other side when the window ends first.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const from = trigger.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    const right = from.right + GAP;
    const left =
      right + width + MARGIN > window.innerWidth
        ? Math.max(MARGIN, from.left - width - GAP)
        : right;
    menu.style.left = `${left}px`;
    menu.style.top = `${Math.max(MARGIN, Math.min(from.top, window.innerHeight - height - MARGIN))}px`;
    if (focused.current) return;
    focused.current = true;
    (
      menu.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu.querySelector('button')
    )?.focus();
  }, [menuRef, trigger]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button'));
    const at = items.findIndex((item) => item === document.activeElement);
    const to = {
      ArrowDown: (at + 1) % items.length,
      ArrowUp: (at - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (to !== undefined) items[to]?.focus();
    else if (event.key === 'ArrowLeft' || event.key === 'Escape') {
      onClose();
      trigger.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const inQuote = current !== undefined;
  return createPortal(
    <div
      ref={menuRef}
      className="squisq-insert-menu squisq-code-snippet-menu squisq-alert-menu"
      data-theme={colorScheme}
      style={{ position: 'fixed' }}
      role="menu"
      aria-label="Alert type"
      onKeyDown={onKeyDown}
    >
      <div className="squisq-insert-menu-header">{inQuote ? 'Change to' : 'Alert'}</div>
      {MARKDOWN_ALERT_KINDS.map((kind) => (
        <button
          key={kind}
          type="button"
          className="squisq-toolbar-overflow-item squisq-alert-menu-item"
          role="menuitemradio"
          aria-checked={current === kind}
          aria-label={`${inQuote ? 'Change to' : 'Insert'} ${MARKDOWN_ALERT_LABELS[kind].toLowerCase()} alert`}
          onClick={() => onSelect(kind)}
        >
          <span
            className="squisq-toolbar-overflow-icon squisq-alert-menu-icon"
            data-alert={kind}
            aria-hidden="true"
            // Core's own icon markup: constant strings, no document content.
            dangerouslySetInnerHTML={{ __html: alertIconSvg(kind) }}
          />
          <span>{MARKDOWN_ALERT_LABELS[kind]}</span>
          <span className="squisq-alert-menu-hint">{DESCRIPTIONS[kind]}</span>
        </button>
      ))}
      {current && (
        <button
          type="button"
          className="squisq-toolbar-overflow-item squisq-alert-menu-item"
          role="menuitemradio"
          aria-checked={false}
          aria-label="Change to plain quote"
          onClick={() => onSelect(null)}
        >
          <span className="squisq-toolbar-overflow-icon">
            <Icon icon="fa-solid fa-quote-left" />
          </span>
          <span>Plain quote</span>
        </button>
      )}
    </div>,
    document.body,
  );
}
