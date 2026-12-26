import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShapeLayer } from '@bendyline/squisq-react';
import type { LinearGradient, ShapeLayer as ShapeLayerData } from '@bendyline/squisq/schemas';
import { LayerToolbar } from '../LayerToolbar';

afterEach(cleanup);

const shape = (gradient: LinearGradient): ShapeLayerData => ({
  id: 'box',
  type: 'shape',
  position: { x: 0, y: 0, width: 100, height: 100 },
  content: { shape: 'rect', gradient },
});

describe('LayerToolbar gradient directions', () => {
  it.each([
    ['↓', 0, 1],
    ['→', 1, 0],
    ['↘', 1, 1],
    ['↙', -1, 1],
    ['↗', 1, -1],
  ])('%s draws the gradient that way', (glyph, right, down) => {
    const onAttr = vi.fn<(path: string, value: unknown) => void>();
    render(<LayerToolbar layer={shape({ from: 'red', to: 'blue' })} onAttr={onAttr} />);
    const direction = screen.getByRole('combobox', { name: 'Fill direction' });
    const option = screen.getByRole<HTMLOptionElement>('option', { name: glyph });
    fireEvent.change(direction, { target: { value: option.value } });
    const chosen = onAttr.mock.lastCall?.[1] as LinearGradient;

    const { container } = render(
      <svg>
        <ShapeLayer layer={shape(chosen)} viewport={{ width: 100, height: 100 }} blockTime={0} />
      </svg>,
    );
    const line = container.querySelector('linearGradient')!;
    const end = (name: string) => Number(line.getAttribute(name));
    const run = (axis: string) => Math.sign(Math.round((end(`${axis}2`) - end(`${axis}1`)) * 100));
    expect([run('x'), run('y')]).toEqual([right, down]);
  });
});
