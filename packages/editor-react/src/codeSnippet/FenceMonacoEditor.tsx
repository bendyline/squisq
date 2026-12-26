/**
 * The Monaco editor a fenced block shows its source in: the code-snippet
 * inset's editor, shared with the SVG island widget's Source view so both
 * load, theme and size Monaco the same way.
 */

import type { CSSProperties } from 'react';
import MonacoEditor, { type OnMount } from '@monaco-editor/react';
import { useMonacoLoader } from '../useMonacoLoader';
import { CODE_SNIPPET_LINE_HEIGHT } from './codeSnippetSizing';

export interface FenceMonacoEditorProps {
  /**
   * A model path unique to this mount (old decoration roots unmount
   * asynchronously, and a shared path would let one dispose the other's model).
   */
  modelPath: string;
  /** Monaco language id. */
  language: string;
  source: string;
  editable: boolean;
  /** From `useHostColorScheme`; null keeps the placeholder up. */
  colorScheme: 'light' | 'dark' | null;
  onChange: (value: string) => void;
  onMount?: OnMount;
  ariaLabel: string;
}

/**
 * Keep the shown model on LF, like the fence text it mirrors. Monaco gives text
 * without a line break the platform's line ending (CRLF on Windows), and a value
 * that then never equals `source` is reloaded, caret and all, on each keystroke.
 */
const keepLineFeeds: OnMount = (editor, monaco) => {
  const apply = () => editor.getModel()?.setEOL(monaco.editor.EndOfLineSequence.LF);
  apply();
  editor.onDidChangeModel(apply);
  editor.onDidChangeModelContent((event) => {
    if (event.isFlush) apply();
  });
};

const fallbackStyle: CSSProperties = {
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  width: '100%',
  height: '100%',
};

const fallbackNoticeStyle: CSSProperties = {
  flex: 'none',
  padding: '2px 10px',
  color: 'var(--squisq-text-muted)',
  font: '12px var(--squisq-ux-font, sans-serif)',
};

const fallbackTextStyle: CSSProperties = {
  boxSizing: 'border-box',
  flex: 1,
  minHeight: 0,
  width: '100%',
  padding: 10,
  border: 0,
  resize: 'none',
  outline: 'none',
  background: 'transparent',
  color: 'var(--squisq-text)',
  font: `13px/${CODE_SNIPPET_LINE_HEIGHT}px monospace`,
  whiteSpace: 'pre',
};

export function FenceMonacoEditor({
  modelPath,
  language,
  source,
  editable,
  colorScheme,
  onChange,
  onMount,
  ariaLabel,
}: FenceMonacoEditorProps) {
  const { ready, failed, retry } = useMonacoLoader(language);
  return (
    <div className="squisq-code-snippet-editor" aria-label={ariaLabel}>
      {ready && colorScheme !== null ? (
        <MonacoEditor
          path={modelPath}
          language={language}
          theme={colorScheme === 'dark' ? 'vs-dark' : 'vs'}
          value={source}
          onChange={(value) => onChange(value ?? '')}
          onMount={(editor, monaco) => {
            keepLineFeeds(editor, monaco);
            onMount?.(editor, monaco);
          }}
          options={{
            automaticLayout: true,
            contextmenu: true,
            folding: true,
            fontSize: 13,
            lineHeight: CODE_SNIPPET_LINE_HEIGHT,
            lineNumbers: 'on',
            minimap: { enabled: false },
            padding: { top: 10, bottom: 10 },
            readOnly: !editable,
            renderLineHighlight: 'line',
            scrollBeyondLastLine: false,
            tabSize: 2,
            wordWrap: 'off',
          }}
        />
      ) : failed ? (
        <div style={fallbackStyle}>
          <div style={fallbackNoticeStyle} role="status">
            The code editor could not be loaded.{' '}
            <button type="button" className="squisq-version-history-link" onClick={retry}>
              Try again
            </button>
          </div>
          <textarea
            aria-label={ariaLabel}
            readOnly={!editable}
            spellCheck={false}
            value={source}
            onChange={(event) => onChange(event.currentTarget.value)}
            style={fallbackTextStyle}
          />
        </div>
      ) : (
        <div className="squisq-code-snippet-loading">Loading code editor…</div>
      )}
    </div>
  );
}
