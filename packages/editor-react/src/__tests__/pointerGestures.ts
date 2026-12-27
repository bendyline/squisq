import { act } from '@testing-library/react';

let now = 0;

/** jsdom has no PointerEvent; a MouseEvent carrying the pointer fields stands in. */
export function pointer(
  type: string,
  target: Element,
  x: number,
  y: number,
  { elapsed = 16, pointerType = 'touch' }: { elapsed?: number; pointerType?: string } = {},
): MouseEvent {
  now += elapsed;
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperties(event, {
    pointerType: { value: pointerType },
    pointerId: { value: 1 },
    isPrimary: { value: true },
    timeStamp: { value: now },
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/** A slow drag, so distance rather than a flick decides the release. */
export function drag(target: Element, points: ReadonlyArray<readonly [number, number]>): void {
  const [first, ...rest] = points;
  pointer('pointerdown', target, first[0], first[1]);
  for (const [x, y] of rest) pointer('pointermove', target, x, y, { elapsed: 400 });
}

/** The click a browser sends right after the last pointer event. */
export function clickAt(target: Element): void {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'timeStamp', { value: now + 20 });
  act(() => {
    target.dispatchEvent(event);
  });
}
