import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useAnchoredPopover } from '../useAnchoredPopover';

const VIEWPORT = 390;
const MENU_WIDTH = 220;

function Menu() {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const style = useAnchoredPopover(true, trigger, menu, { trackContent: true });
  return (
    <>
      <button ref={trigger} />
      <div ref={menu} data-testid="menu" style={style} />
    </>
  );
}

/** Where the menu's left edge lands for a trigger ending at `triggerRight`. */
function menuLeft(triggerRight: number): number {
  vi.stubGlobal('innerWidth', VIEWPORT);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(MENU_WIDTH);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(triggerRight - 40, 90, 40, 30),
  );
  render(<Menu />);
  const right = Number.parseFloat(screen.getByTestId('menu').style.right);
  return VIEWPORT - right - MENU_WIDTH;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useAnchoredPopover with trackContent', () => {
  it('lines its right edge up with the trigger when there is room', () => {
    expect(menuLeft(380) + MENU_WIDTH).toBe(380);
  });

  // The Document actions button wraps to the left of a phone's toolbar when
  // Outline is on; its menu ran 99px off the screen.
  it('stays on screen when the trigger is near the left edge', () => {
    expect(menuLeft(128)).toBe(8);
    // Content that arrives later may widen it up to the window's edge.
    expect(screen.getByTestId('menu').style.maxWidth).toBe('calc(100vw - 16px)');
  });
});
