import { useState } from 'react';
import { act, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DEFAULT_THEME } from '@bendyline/squisq/schemas';
import { MermaidDiagramCanvas } from '../MermaidDiagramCanvas';
import type { MermaidEditableModel } from '../mermaidModel';
import { renderMermaidDiagram } from '../mermaidRenderer';
import '../../__tests__/resizeObserverStub';

vi.mock('../mermaidRenderer', async (original) => ({
  ...(await original<typeof import('../mermaidRenderer')>()),
  renderMermaidDiagram: vi.fn(async () => ({
    svg: '<svg></svg>',
    diagramType: 'flowchart-v2',
    model: { kind: 'flowchart', nodes: [], edges: [], direction: 'LR' },
  })),
}));

it('renders a diagram once when the host passes a new onModelChange each time', async () => {
  const seen = vi.fn();
  function Host() {
    const [, setModel] = useState<MermaidEditableModel | null>(null);
    return (
      <MermaidDiagramCanvas
        source="flowchart LR"
        theme={DEFAULT_THEME}
        onModelChange={(model) => {
          seen(model?.kind);
          setModel(model);
        }}
      />
    );
  }
  await act(async () => void render(<Host />));
  for (let i = 0; i < 3; i++) await act(async () => {});
  expect(renderMermaidDiagram).toHaveBeenCalledTimes(1);
  expect(seen.mock.calls).toEqual([['flowchart']]);
});
