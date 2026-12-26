import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import { MediaContext } from '@bendyline/squisq-react';
import { EditorProvider, useEditorContext } from '../EditorContext';
import type { EditorContextValue } from '../EditorContext';
import { PreviewSettingsProvider } from '../PreviewControls';
import { PreviewPanel } from '../PreviewPanel';
import type { TeleprompterRecordingDeps } from '../teleprompter/useNarrationStage';

const seen = vi.hoisted(() => ({ recording: null as unknown }));

vi.mock('../teleprompter/TeleprompterView', () => ({
  TeleprompterView: (props: { recording?: unknown }) => {
    seen.recording = props.recording;
    return null;
  },
}));

afterEach(cleanup);

const provider: MediaProvider = {
  resolveUrl: async (path) => path,
  listMedia: async () => [],
  addMedia: async (path) => path,
  removeMedia: async () => undefined,
  dispose: () => undefined,
};

let context: EditorContextValue;
function Harness() {
  context = useEditorContext();
  return (
    <MediaContext.Provider value={provider}>
      <PreviewSettingsProvider doc={context.doc}>
        <PreviewPanel />
      </PreviewSettingsProvider>
    </MediaContext.Provider>
  );
}

it('gives a narration save the text as it is when the save finishes', async () => {
  render(
    <EditorProvider
      initialMarkdown={'---\ndisplay-mode: narrate\n---\n\n# Before'}
      initialView="preview"
    >
      <Harness />
    </EditorProvider>,
  );
  await waitFor(() => expect(seen.recording).toBeTruthy());
  // A save keeps the deps it started with, also when the view closes meanwhile.
  const { getMarkdownSource } = seen.recording as TeleprompterRecordingDeps;
  act(() => context.setMarkdownSource('# After'));
  expect(getMarkdownSource?.()).toBe('# After');
});
