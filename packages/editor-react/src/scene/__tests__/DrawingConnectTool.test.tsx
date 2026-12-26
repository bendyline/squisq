import { render } from '@testing-library/react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { connectorPath, type ConnectorRouting } from '@bendyline/squisq/doc';
import { edgeEndpoints } from '../layers/edgeGeometry';
import { createDrawingConnectTool } from '../tools/DrawingConnectTool';
import type { SceneToolContext } from '../tools/SceneTool';

const BOXES = [
  { id: 'a', x: 100, y: 100, width: 100, height: 80 },
  { id: 'b', x: 400, y: 260, width: 100, height: 80 },
];

function context(): SceneToolContext {
  const hitItems = BOXES.map(({ id, ...bounds }) => ({ id: `dshape-${id}`, bounds }));
  return {
    interaction: {},
    transform: { tx: 0, ty: 0, scale: 1 },
    selection: new Set(),
    hitItems,
    screenToViewport: (x, y) => ({ x, y }),
    viewportToScreen: (x, y) => ({ x, y }),
    hit: ({ x, y }) =>
      hitItems.find(
        ({ bounds: b }) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height,
      )?.id ?? null,
    setSelection: vi.fn(),
    dispatch: vi.fn(),
  };
}

function pointer(x: number, y: number): ReactPointerEvent {
  return {
    button: 0,
    clientX: x,
    clientY: y,
    pointerId: 1,
    currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as ReactPointerEvent;
}

describe('connectors between shapes of a drawing', () => {
  it.each<[ConnectorRouting | undefined]>([[undefined], ['straight'], ['curved'], ['orthogonal']])(
    'previews a moved end along the route the connector takes (%s)',
    (routing) => {
      const ctx = context();
      const onRetarget = vi.fn();
      const tool = createDrawingConnectTool({
        endpointAt: () => ({ connectorId: 'c', end: 'to', fixedShapeId: 'a', routing }),
        onRetarget,
      });
      tool.onPointerDown!(pointer(300, 300), ctx);
      tool.onPointerMove!(pointer(450, 300), ctx);
      const { container } = render(<svg>{tool.renderOverlay!(ctx)}</svg>);
      const { start, end } = edgeEndpoints(BOXES, 'a', 'b')!;
      expect(container.querySelector('path')?.getAttribute('d')).toBe(
        connectorPath(routing ?? 'straight', start, end),
      );
      tool.onPointerUp!(pointer(450, 300), ctx);
      expect(onRetarget).toHaveBeenCalledExactlyOnceWith('c', 'to', 'b');
    },
  );
});
