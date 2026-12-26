import { defineConfig } from 'tsup';
import { bundleLicenseMetadata } from '../../scripts/bundle-license-plugin.mjs';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    monaco: 'src/monaco.ts',
    'monaco-workers/index': 'src/entries/monaco-workers.ts',
    'shell/index': 'src/entries/shell.ts',
    'json-editor/index': 'src/entries/json-editor.ts',
    'image-editor/index': 'src/entries/image-editor.ts',
    'recorder/index': 'src/entries/recorder.ts',
    'teleprompter/index': 'src/entries/teleprompter.ts',
    'proofing/index': 'src/entries/proofing.ts',
    'review/index': 'src/entries/review.ts',
    'speech/index': 'src/entries/speech.ts',
  },
  format: ['esm'],
  dts: true,
  sourcemap: false,
  clean: true,
  esbuildPlugins: [bundleLicenseMetadata(import.meta.dirname, 'esm')],
  // Bundle the React adapter and loader. Keeping them as a runtime dependency
  // makes npm auto-install Monaco (and its nested DOMPurify) even for hosts
  // that never open the raw editor.
  noExternal: ['@monaco-editor/react', '@monaco-editor/loader', 'state-local'],
});
