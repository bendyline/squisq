import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TimelineItemMenu, type TimelineVideoMenuTarget } from '../TimelineItemMenu';
import { TRANSITION_FLYOUT_PORTAL_ID } from '../TransitionPicker';

const originalInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
const originalInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');
const originalResizeObserver = globalThis.ResizeObserver;

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (originalInnerWidth) Object.defineProperty(window, 'innerWidth', originalInnerWidth);
  if (originalInnerHeight) Object.defineProperty(window, 'innerHeight', originalInnerHeight);
  if (originalResizeObserver) {
    globalThis.ResizeObserver = originalResizeObserver;
  } else {
    Reflect.deleteProperty(globalThis, 'ResizeObserver');
  }
});

describe('TimelineItemMenu dismissal', () => {
  it('closes only the transition list on the first Escape', () => {
    const onClose = vi.fn();
    render(
      <TimelineItemMenu
        anchor={{ top: 10, right: 30, bottom: 30, left: 10 }}
        target={{
          kind: 'block',
          title: 'Intro',
          duration: 5,
          explicitDuration: false,
          startTime: null,
          transition: { type: '', direction: '', duration: '' },
        }}
        onBlockDuration={vi.fn()}
        onBlockStartTime={vi.fn()}
        onBlockTransition={vi.fn()}
        onVideoPatch={vi.fn()}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Transition:/ }));
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(document.getElementById(TRANSITION_FLYOUT_PORTAL_ID)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('TimelineItemMenu viewport placement', () => {
  it('remeasures and clamps the menu when PIP controls make it taller', () => {
    let resizeCallback: ResizeObserverCallback | undefined;

    class ResizeObserverStub implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }

      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }

    globalThis.ResizeObserver = ResizeObserverStub;
    setViewport(500, 400);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains('squisq-timeline-item-menu')) {
        const hasPipControls = this.querySelector('[aria-label="Picture-in-picture size"]') != null;
        return DOMRect.fromRect({ width: 320, height: hasPipControls ? 360 : 120 });
      }
      return DOMRect.fromRect();
    });

    const target: TimelineVideoMenuTarget = {
      kind: 'video',
      title: 'Presenter',
      placement: 'default',
      canUseContentPlacement: false,
      lockToBlock: false,
      absoluteStart: 0,
      defaultPipSize: 'small',
      defaultPipShape: 'square',
      defaultPipPosition: 'bottom-right',
    };

    render(
      <TimelineItemMenu
        anchor={{ top: 300, right: 490, bottom: 320, left: 460 }}
        target={target}
        onBlockDuration={vi.fn()}
        onBlockStartTime={vi.fn()}
        onBlockTransition={vi.fn()}
        onVideoPatch={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const menu = screen.getByRole('dialog', { name: 'Timeline video options' });
    expect(menu.style.top).toBe('175px');

    fireEvent.click(screen.getByRole('button', { name: 'PIP' }));
    expect(screen.getByRole('combobox', { name: 'Picture-in-picture size' })).toBeTruthy();
    act(() => resizeCallback?.([], ResizeObserverStub.prototype));

    expect(menu.style.top).toBe('8px');
    expect(menu.style.maxHeight).toBe('calc(100vh - 16px)');
  });
});
