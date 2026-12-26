import { vi } from 'vitest';

/** A `window.open` result over `popupDocument`; dispatch its events on `popupEvents`. */
export function fakePopup(popupDocument: Document) {
  const popupEvents = new EventTarget();
  let closed = false;
  const popup = {
    document: popupDocument,
    get closed() {
      return closed;
    },
    close: vi.fn(() => {
      closed = true;
    }),
    focus: vi.fn(),
    addEventListener: popupEvents.addEventListener.bind(popupEvents),
    removeEventListener: popupEvents.removeEventListener.bind(popupEvents),
  } as unknown as Window;
  return { popup, popupEvents };
}
