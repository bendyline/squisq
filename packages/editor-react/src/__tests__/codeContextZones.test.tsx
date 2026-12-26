/** Exercises the bridge between a host's `codeContext` and a fake Monaco editor. */
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { editor as MonacoEditorNs } from 'monaco-editor';
import { EditorProvider, useEditorContext } from '../EditorContext';
import { CodeContextZones } from '../codeContext/CodeContextZones';
import './resizeObserverStub';

/** Keeps the zones of the current model in the document, as Monaco does. */
function fakeMonaco() {
  const layer = document.body.appendChild(document.createElement('div'));
  const zones = new Map<string, HTMLElement>();
  const modelListeners = new Set<() => void>();
  let counter = 0;
  const accessor = {
    addZone: (zone: MonacoEditorNs.IViewZone) => {
      const id = `z${++counter}`;
      zones.set(id, zone.domNode);
      layer.append(zone.domNode);
      return id;
    },
    removeZone: (id: string) => {
      zones.get(id)?.remove();
      zones.delete(id);
    },
    layoutZone: () => {},
  };
  const editor = {
    changeViewZones: (change: (a: typeof accessor) => void) => change(accessor),
    onDidChangeModel: (listener: () => void) => {
      modelListeners.add(listener);
      return { dispose: () => modelListeners.delete(listener) };
    },
  } as unknown as MonacoEditorNs.IStandaloneCodeEditor;
  return {
    editor,
    layer,
    strips: () => [...layer.querySelectorAll('.squisq-ccx-strip')].map((el) => el.textContent),
    setModel: () => {
      [...zones.keys()].forEach(accessor.removeZone);
      [...modelListeners].forEach((listener) => listener());
    },
  };
}

afterEach(() => document.body.replaceChildren());

function ProvideMonaco({ editor }: { editor: MonacoEditorNs.IStandaloneCodeEditor }) {
  const { setMonacoEditor } = useEditorContext();
  useEffect(() => setMonacoEditor(editor), [editor, setMonacoEditor]);
  return null;
}

/** A host that loads a section's body when it is opened. */
function Host({
  editor,
  onToggle,
}: {
  editor: MonacoEditorNs.IStandaloneCodeEditor;
  onToggle?: (id: string, expanded: boolean) => void;
}) {
  const [body, setBody] = useState<string>();
  const options = useMemo(
    () => ({
      sections: [{ id: 's', line: 2, summaryMarkdown: 'Summary', markdown: body }],
      onToggleSection: (id: string, expanded: boolean) => {
        onToggle?.(id, expanded);
        setBody('Loaded');
      },
    }),
    [body, onToggle],
  );
  return (
    <EditorProvider initialMarkdown="x">
      <ProvideMonaco editor={editor} />
      <CodeContextZones options={options} />
    </EditorProvider>
  );
}

it('shows the sections again after the host swaps the Monaco model', () => {
  const monaco = fakeMonaco();
  render(<Host editor={monaco.editor} />);
  expect(monaco.strips()).toEqual(['▸Summary']);
  act(() => monaco.setModel());
  expect(monaco.strips()).toEqual(['▸Summary']);
});

it('tells the host about each toggle once, outside rendering', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const monaco = fakeMonaco();
  const onToggle = vi.fn();
  render(
    <StrictMode>
      <Host editor={monaco.editor} onToggle={onToggle} />
    </StrictMode>,
  );
  for (let i = 0; i < 3; i++) fireEvent.click(monaco.layer.querySelector('.squisq-ccx-strip')!);
  expect(onToggle.mock.calls).toEqual([
    ['s', true],
    ['s', false],
    ['s', true],
  ]);
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});
