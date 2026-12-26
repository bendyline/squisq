/**
 * On a slide stepped by hand the block clock stands still, so a number that
 * counts up runs on a clock of its own: from the moment the slide comes up, or
 * the build step that holds the number is revealed.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import type { Block, TextLayer } from '@bendyline/squisq/schemas';
import { resolveTheme } from '@bendyline/squisq/schemas';
import { BlockRenderer } from '../BlockRenderer';
import { DocPlayer } from '../DocPlayer';

const number = (id: string, text: string, more: Partial<TextLayer> = {}): TextLayer => ({
  id,
  type: 'text',
  position: { x: 100, y: 100, width: 600, height: 100 },
  content: { text, style: { fontSize: 40, color: '#fff' } },
  animation: { type: 'countUp', duration: 1 },
  ...more,
});

const slide = (layers: TextLayer[], more: Partial<Block> = {}): Block => ({
  id: 'slide',
  startTime: 0,
  duration: 5,
  audioSegment: 0,
  layers,
  ...more,
});

const shown = (container: HTMLElement, layer = 'a') =>
  container.querySelector(`[data-layer-id="${layer}"] text`)?.textContent?.trim();

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

const preferReducedMotion = () =>
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a number that counts live', () => {
  it('starts at zero when the slide comes up and ends on what the author wrote', () => {
    const { container } = render(
      <BlockRenderer
        block={slide([number('a', '1,000 km')])}
        blockTime={0}
        basePath="."
        countUps="live"
      />,
    );
    expect(shown(container)).toBe('0 km');
    wait(300);
    const halfway = shown(container);
    expect(halfway).toMatch(/^[1-9]\d* km$/);
    wait(1000);
    expect(shown(container)).toBe('1,000 km');
    // Nothing is left running once the number has arrived.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts again for another slide, and not for an edit of the same one', () => {
    const view = (block: Block) => (
      <BlockRenderer block={block} blockTime={0} basePath="." countUps="live" />
    );
    const { container, rerender } = render(view(slide([number('a', '50')])));
    wait(1500);
    rerender(view(slide([number('a', '500')])));
    expect(shown(container)).toBe('500');
    rerender(view(slide([number('a', '700')], { id: 'next' })));
    expect(shown(container)).toBe('0');
    wait(1500);
    expect(shown(container)).toBe('700');
  });

  it('counts a number in a build step from the click that reveals it', () => {
    const block = slide(
      [
        number('a', '50', { buildStep: 0 }),
        number('b', '80', { buildStep: 1, animation: { type: 'countUp', duration: 1, delay: 2 } }),
      ],
      { build: { mode: 'items' } },
    );
    const view = (revealed: number) => (
      <BlockRenderer
        block={block}
        buildPlayback={{ revealed, progress: 1 }}
        blockTime={0}
        basePath="."
        countUps="live"
      />
    );
    const { container, rerender } = render(view(1));
    wait(5000);
    expect(shown(container)).toBe('50');
    rerender(view(2));
    expect(shown(container)).toBe('50');
    // The step's own delay is what separates its layers, not a wait after the click.
    expect(shown(container, 'b')).toBe('0');
    wait(1000);
    expect(shown(container, 'b')).toBe('80');
  });

  it('goes on from where a paused slide stopped', () => {
    const { container } = render(
      <BlockRenderer
        block={slide([number('a', '100')])}
        blockTime={4}
        basePath="."
        countUps="live"
      />,
    );
    expect(shown(container)).toBe('100');
  });

  it('shows the final number without motion, and before any script runs', () => {
    const props = { block: slide([number('a', '4,321')]), blockTime: 0, basePath: '.' };
    expect(renderToString(<BlockRenderer {...props} countUps="live" />)).toContain('4,321');
    const still = render(<BlockRenderer {...props} countUps="live" animationsEnabled={false} />);
    expect(shown(still.container)).toBe('4,321');
    preferReducedMotion();
    const reduced = render(<BlockRenderer {...props} countUps="live" />);
    expect(shown(reduced.container)).toBe('4,321');
  });
});

describe('numbers on the slides of a slideshow', () => {
  const markdown = '## Start\n\nHi.\n\n## 12,000 customers {[statHighlight]}\n\nthis year\n';
  const active = (container: HTMLElement) =>
    container.querySelector('.doc-player__block--active')?.textContent;

  it('count up when the slide comes up', () => {
    const { container } = render(
      <DocPlayer markdown={markdown} displayMode="slideshow" theme={resolveTheme('bold')} />,
    );
    fireEvent.click(screen.getByTestId('slide-next'));
    expect(active(container)).not.toContain('12,000');
    wait(4000);
    expect(active(container)).toContain('12,000');
  });

  it('wait behind the cover until the first slide is shown', () => {
    const { container } = render(
      <DocPlayer
        markdown={`---\ntitle: Year\n---\n\n${markdown.slice(markdown.indexOf('## 12'))}`}
        displayMode="slideshow"
        theme={resolveTheme('bold')}
      />,
    );
    wait(4000);
    expect(screen.getByTestId('slide-counter').textContent).toBe('Cover');
    fireEvent.click(screen.getByTestId('slide-next'));
    expect(active(container)).not.toContain('12,000');
    wait(4000);
    expect(active(container)).toContain('12,000');
  });

  it('stand still at once for a reader who asks for less motion', () => {
    preferReducedMotion();
    const { container } = render(
      <DocPlayer markdown={markdown} displayMode="slideshow" theme={resolveTheme('bold')} />,
    );
    fireEvent.click(screen.getByTestId('slide-next'));
    expect(active(container)).toContain('12,000');
  });
});
