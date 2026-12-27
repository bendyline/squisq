/** Builds light and full self-contained browser IIFE players. */
import { defineConfig, type Options } from 'tsup';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundleLicenseMetadata } from '../../scripts/bundle-license-plugin.mjs';

type PluginBuild = Parameters<NonNullable<Options['esbuildPlugins']>[number]['setup']>[0];

const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf-8'));

/**
 * Leaves the ELK layout engine out of the full player. Mermaid 12 registers it
 * by default and loads it lazily, but an IIFE has no lazy chunks: ELK would add
 * 1.6 MB (about 485 kB gzipped) to every self-contained file, for a layout
 * squisq does not select. A diagram that asks for `layout: elk` is drawn with
 * dagre instead, which is also what Mermaid does when ELK is not registered.
 */
const elkFallsBackToDagre = {
  name: 'elk-falls-back-to-dagre',
  setup(build: PluginBuild) {
    build.onResolve({ filter: /^\.\/elk-[A-Z0-9]+\.mjs$/ }, ({ importer, resolveDir }) => {
      if (!/[\\/]mermaid[\\/]dist[\\/]/.test(importer)) return undefined;
      const dagre = readdirSync(resolveDir).filter((name) => /^dagre-[A-Z0-9]+\.mjs$/.test(name));
      if (dagre.length !== 1) {
        return { errors: [{ text: `Expected one Mermaid dagre chunk, found ${dagre.length}` }] };
      }
      return { path: resolve(resolveDir, dagre[0]!) };
    });
  },
};

const common = {
  format: ['iife'] as const,
  platform: 'browser' as const,
  globalName: 'SquisqPlayer',
  outDir: 'dist',
  minify: true,
  sourcemap: false,
  clean: false,
  treeshake: true,
  // Export minified CSS as text for standalone-entry's mount-time injection.
  // tsup's CSS plugin overrides esbuildOptions.loader, so use its transform
  // hook to avoid extracted CSS files and a second pass over the JS bundles.
  injectStyle(css: string) {
    return `export default ${css};`;
  },
  esbuildOptions(options) {
    options.alias = {
      react: 'preact/compat',
      'react-dom': 'preact/compat',
      'react-dom/client': 'preact/compat/client',
      'react/jsx-runtime': 'preact/jsx-runtime',
    };
    options.define = {
      ...options.define,
      __SQUISQ_VERSION__: JSON.stringify(pkg.version),
    };
  },
};

export default defineConfig([
  {
    ...common,
    entry: { 'squisq-player': 'src/standalone-entry.tsx' },
    esbuildPlugins: [bundleLicenseMetadata(import.meta.dirname, 'standalone-light')],
    // Mermaid is optional in the default player. An import map can provide it
    // on demand; documents that need a zero-configuration Mermaid renderer can
    // choose the full variant instead.
    noExternal: [/.*/],
    esbuildOptions(options) {
      common.esbuildOptions(options);
      options.alias = {
        ...options.alias,
        mermaid: resolve(import.meta.dirname, 'src/standalone-mermaid-stub.ts'),
      };
    },
  },
  {
    ...common,
    entry: { 'squisq-player.full': 'src/standalone-entry.tsx' },
    esbuildPlugins: [
      elkFallsBackToDagre,
      bundleLicenseMetadata(import.meta.dirname, 'standalone-full'),
    ],
    noExternal: [/.*/],
  },
]);
