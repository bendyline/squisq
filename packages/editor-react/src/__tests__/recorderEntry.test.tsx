/**
 * What RecorderEntry writes into the Source view when a recording is saved.
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecorderPanelProps } from '../recorder/RecorderPanel';
import type { RecorderSaveResult } from '../recorder/RecorderModal';
import { RecorderEntry } from '../RecorderEntry';
import { fakeMediaProvider } from './fakeMediaRecorder';

let panel: RecorderPanelProps;
let context: Record<string, unknown>;

vi.mock('../recorder/RecorderPanel.js', () => ({
  RecorderPanel: (props: RecorderPanelProps) => {
    panel = props;
    return null;
  },
}));
vi.mock('../EditorContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../EditorContext')>()),
  useEditorContext: () => context,
}));

/** A Monaco editor reduced to the calls the annotation makes, all on one line. */
function sourceEditor(lines: string[]) {
  return {
    getModel: () => ({
      getValue: () => lines.join('\n'),
      getLineContent: (line: number) => lines[line - 1],
    }),
    getPosition: () => ({ lineNumber: lines.length, column: 1 }),
    executeEdits: (
      _source: string,
      edits: {
        range: { startLineNumber: number; startColumn: number; endColumn: number };
        text: string;
      }[],
    ) => {
      for (const { range, text } of edits) {
        const line = lines[range.startLineNumber - 1];
        lines[range.startLineNumber - 1] =
          line.slice(0, range.startColumn - 1) + text + line.slice(range.endColumn - 1);
      }
      return true;
    },
  };
}

function micResult(filename: string): RecorderSaveResult {
  return {
    relativePath: `audio/${filename}`,
    filename,
    source: 'mic',
    mediaKind: 'audio',
    mimeType: 'audio/webm',
    duration: 3,
    hasTimingSidecar: false,
  };
}

describe('RecorderEntry', () => {
  beforeEach(() => {
    context = {
      mediaProvider: fakeMediaProvider(),
      workspaceContainer: null,
      activeView: 'raw',
      monacoEditor: null,
      tiptapEditor: null,
      insertAtCursor: vi.fn(),
      bumpMediaRevision: vi.fn(),
      markdownSource: '',
      setMarkdownSource: vi.fn(),
      colorScheme: 'light',
      doc: null,
      allowNarrate: false,
    };
  });
  afterEach(cleanup);

  it.each([
    ['## Sales', '## Sales {[audio=take.webm]}'],
    ['## Sales {[sectionHeader]}', '## Sales {[sectionHeader audio=take.webm]}'],
    [
      '## Sales {[statHighlight stat="42%"]} {#sales}',
      '## Sales {[statHighlight stat="42%" audio=take.webm]} {#sales}',
    ],
    ['## Sales {[audio=mine.webm]}', '## Sales {[audio=mine.webm]}'],
    ['## Sales {[sectionHeader audio=mine.webm]}', '## Sales {[sectionHeader audio=mine.webm]}'],
    ['## Sales {#sales audio=mine.webm}', '## Sales {#sales audio=mine.webm}'],
  ])('ties a microphone recording to the heading above: %s', (heading, expected) => {
    const lines = [heading, '', 'Body.'];
    context.monacoEditor = sourceEditor(lines);
    render(<RecorderEntry />);
    act(() => panel.onSave?.(micResult('take.webm')));
    expect(lines).toEqual([expected, '', 'Body.']);
  });

  it('puts a camera recording in a paragraph of its own', () => {
    context.monacoEditor = sourceEditor(['Hello']);
    render(<RecorderEntry />);
    act(() =>
      panel.onSave?.({
        ...micResult('take.webm'),
        relativePath: 'video/take.webm',
        source: 'camera',
        mediaKind: 'video',
      }),
    );
    expect(context.insertAtCursor).toHaveBeenCalledWith(
      '\n\n<video src="video/take.webm" controls width="480"></video>\n',
    );
  });

  it('writes a document narration into the text as it is when the save finishes', () => {
    context.markdownSource = '# One\n\nBody.\n';
    const { rerender } = render(<RecorderEntry mode="document-narration" />);
    // The dialog holds on to the callback it had when Save was pressed.
    const { onSave } = panel;
    context.markdownSource = '# One\n\nBody, and more.\n';
    rerender(<RecorderEntry mode="document-narration" />);
    act(() => onSave?.(micResult('take.webm')));
    expect(context.setMarkdownSource).toHaveBeenCalledWith(
      '# One\n\n{[audio src=audio/take.webm anchor=document]}\n\nBody, and more.\n',
    );
  });
});
