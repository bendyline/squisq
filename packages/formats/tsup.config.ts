import { defineConfig } from 'tsup';
import { bundleLicenseMetadata } from '../../scripts/bundle-license-plugin.mjs';
import { copyDistFonts } from '../../scripts/dist-fonts.mjs';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'docx/index': 'src/docx/index.ts',
    'pptx/index': 'src/pptx/index.ts',
    'xlsx/index': 'src/xlsx/index.ts',
    'csv/index': 'src/csv/index.ts',
    'data/index': 'src/data/index.ts',
    'ooxml/index': 'src/ooxml/index.ts',
    'pdf/index': 'src/pdf/index.ts',
    'html/index': 'src/html/index.ts',
    'html/icons': 'src/html/plainHtmlIcons.ts',
    'html/prepare': 'src/html/plainHtmlPrepare.ts',
    'epub/index': 'src/epub/index.ts',
    'container/index': 'src/container/index.ts',
    'registry/index': 'src/registry/index.ts',
    'infer/index': 'src/infer/index.ts',
    'text/index': 'src/text/index.ts',
    'outside-in/index': 'src/outside-in/index.ts',
    'outside-in/layout': 'src/outside-in/layout.ts',
    'diagrams/index': 'src/diagrams/index.ts',
  },
  format: ['esm'],
  dts: true,
  sourcemap: false,
  clean: true,
  esbuildPlugins: [bundleLicenseMetadata(import.meta.dirname, 'esm')],
  // The exporters' fonts are files beside the code (src/assets/fontFiles.ts),
  // copied after every build; the build script then checks each font URL.
  async onSuccess() {
    await copyDistFonts(import.meta.dirname);
  },
  external: [
    '@bendyline/squisq',
    '@pdf-lib/fontkit',
    'jszip',
    'pdf-lib',
    'pdfjs-dist',
    'hyparquet',
  ],
});
