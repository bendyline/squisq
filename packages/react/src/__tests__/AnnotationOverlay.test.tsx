/**
 * AnnotationOverlay — a block's annotations drawn by BlockRenderer above its layers: the badge's
 * lead in capitals in the accent colour, a pin hidden before its `from` and placed on its track at
 * the block's time (frame capture, a paused player), the badge stood clear of the caption band,
 * and, while playing, the CSS animation the player's seek handler repositions.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { BlockRenderer } from '../BlockRenderer';
import type { Block } from '@bendyline/squisq/schemas';

const block: Block = {
  id: 'shot',
  startTime: 0,
  duration: 10,
  audioSegment: 0,
  layers: [],
  annotationAspect: 16 / 9,
  annotations: [
    { type: 'badge', lead: '3D view', text: 'before the 2024 restoration', accent: '#e2b04a' },
    {
      type: 'pin',
      text: 'Here until 1999',
      from: 1,
      until: 6,
      at: {
        track: [
          { t: 0, x: 0.25, y: 0.5 },
          { t: 4, x: 0.75, y: 0.5 },
        ],
      },
    },
  ],
};

const viewport = { width: 1920, height: 1080 };

function drawn(blockTime: number, props: Partial<Parameters<typeof BlockRenderer>[0]> = {}) {
  const { container } = render(
    <BlockRenderer
      block={block}
      blockTime={blockTime}
      basePath=""
      viewport={viewport}
      staticMedia
      {...props}
    />,
  );
  const overlay = container.querySelector('[data-squisq-annotations]')!;
  const groups = [...overlay.children].filter((child) => child.tagName.toLowerCase() === 'g');
  return { container, overlay, badge: groups[0]!, pin: groups[1]! };
}

describe('AnnotationOverlay', () => {
  it('draws a badge with its lead in capitals, in the accent colour', () => {
    const { badge } = drawn(0);
    const lead = badge.querySelector('tspan')!;
    expect(lead.textContent).toBe('3D VIEW');
    expect(lead.getAttribute('fill')).toBe('#e2b04a');
    expect(badge.textContent).toContain(' · before the 2024 restoration');
    // Top left, 54 px down on a 1080-tall slide.
    expect(badge.querySelector('rect')!.getAttribute('y')).toBe('54');
  });

  it('hides a pin before it appears and places it on its track at the block’s time', () => {
    expect(drawn(0.5).pin.getAttribute('opacity')).toBe('0');
    const { pin } = drawn(2);
    expect(pin.getAttribute('opacity')).toBeNull();
    // From x 480 at 0 s to 1440 at 4 s: halfway at 2 s, 480 px on from where it is drawn.
    expect(pin.getAttribute('transform')).toBe('translate(480 0)');
    expect(pin.querySelector('circle')!.getAttribute('cx')).toBe('480');
    expect(pin.textContent).toBe('Here until 1999');
  });

  it('stands a top badge clear of the caption band', () => {
    const { badge } = drawn(0, { captionInsets: { top: 90, bottom: 0 } });
    expect(badge.querySelector('rect')!.getAttribute('y')).toBe('144');
  });

  it('runs the frames as a CSS animation while playing', () => {
    const { overlay, pin } = drawn(2, { staticMedia: false, isPlaying: true });
    const style = (pin as SVGGElement).style.animation;
    expect(style).toMatch(/^squisq-annotation-\w+ 6s linear 0s both$/);
    expect(overlay.querySelector('style')!.textContent).toContain(
      `@keyframes ${style.split(' ')[0]}{`,
    );
  });

  describe('when playing resumes partway through a block', () => {
    afterEach(() => vi.unstubAllGlobals());

    // jsdom runs no CSS animations: give each element that declares one a
    // stand-in, listed the way Element.getAnimations lists the real ones.
    it.each([{ from: 3 }, {}])('puts an arrow (%o) at the block’s time', (timing) => {
      const clocks = new Map<Element, { currentTime: number }>();
      const own = (element: Element) => {
        if (!(element as SVGElement).style?.animation) return [];
        if (!clocks.has(element)) clocks.set(element, { currentTime: 0 });
        return [clocks.get(element)!];
      };
      Object.defineProperty(Element.prototype, 'getAnimations', {
        configurable: true,
        value(this: Element, options?: { subtree?: boolean }) {
          const within = options?.subtree ? [...this.querySelectorAll('*')] : [];
          return [this, ...within].flatMap(own);
        },
      });
      try {
        const arrow: Block = {
          ...block,
          annotations: [
            { type: 'arrow', tail: { x: 0.2, y: 0.2 }, head: { x: 0.6, y: 0.6 }, ...timing },
          ],
        };
        const slide = (isPlaying: boolean) => (
          <BlockRenderer
            block={arrow}
            blockTime={6}
            basePath=""
            viewport={viewport}
            isPlaying={isPlaying}
          />
        );
        const { container, rerender } = render(slide(false));
        rerender(slide(true));

        const animated = [
          ...container.querySelectorAll<SVGElement>('[data-annotation-type="arrow"] *'),
        ].filter((element) => element.style.animation);
        expect(animated).toHaveLength(3);
        for (const element of animated) expect(clocks.get(element)?.currentTime).toBe(6000);
      } finally {
        Reflect.deleteProperty(Element.prototype, 'getAnimations');
      }
    });
  });

  it('draws nothing for a block without annotations', () => {
    const { container } = render(
      <BlockRenderer
        block={{ ...block, annotations: undefined }}
        blockTime={0}
        basePath=""
        viewport={viewport}
      />,
    );
    expect(container.querySelector('[data-squisq-annotations]')).toBeNull();
  });
});
