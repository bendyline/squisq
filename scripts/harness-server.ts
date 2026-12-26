/**
 * The Vite dev server behind the visual-review harnesses
 * (`generate-swatches.ts`, `generate-deck-review.ts`,
 * `generate-template-screenshots.mjs`, `generate-cross-browser-review.ts`). It
 * renders core, graph, react and editor-react *source* through package aliases,
 * so an edit there shows on the next capture without a rebuild; every other
 * package comes from its `dist`. It also serves the site's public folder so
 * pages load the self-hosted theme fonts.
 */
import { createServer, type Plugin, type PluginOption, type ViteDevServer } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_PUBLIC_DIR = path.join(REPO_ROOT, 'packages', 'site', 'public');

interface SourceAlias {
  find: RegExp;
  replacement: string;
}

/** Every entry point core publishes. Its `dist` has the same layout as its `src`. */
function coreSourceAliases(): SourceAlias[] {
  const packageDir = path.join(REPO_ROOT, 'packages', 'core');
  const manifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8')) as {
    exports: Record<string, { import: string }>;
  };
  return Object.entries(manifest.exports).map(([subpath, entry]) => ({
    find: new RegExp(`^@bendyline/squisq${subpath.slice(1)}$`),
    replacement: path.join(
      packageDir,
      entry.import.replace('/dist/', '/src/').replace(/\.js$/, '.ts'),
    ),
  }));
}

export function workspaceSourceAliases(): SourceAlias[] {
  const reactPkg = (rel: string) => path.join(REPO_ROOT, 'packages', 'react', 'src', rel);
  const editorPkg = (rel: string) => path.join(REPO_ROOT, 'packages', 'editor-react', 'src', rel);
  return [
    ...coreSourceAliases(),
    // Core draws diagrams through the graph layout; alias it too, so a layout
    // edit shows on the next capture like a template edit does.
    {
      find: /^@bendyline\/squisq-graph$/,
      replacement: path.join(REPO_ROOT, 'packages', 'graph', 'src', 'index.ts'),
    },
    { find: /^@bendyline\/squisq-react\/styles$/, replacement: reactPkg('styles/index.css') },
    { find: /^@bendyline\/squisq-react$/, replacement: reactPkg('index.ts') },
    {
      find: /^@bendyline\/squisq-react\/diagram-pictures$/,
      replacement: reactPkg('export/diagramPictures.ts'),
    },
    {
      find: /^@bendyline\/squisq-editor-react\/styles$/,
      replacement: editorPkg('styles/index.css'),
    },
    { find: /^@bendyline\/squisq-editor-react$/, replacement: editorPkg('index.ts') },
  ];
}

/**
 * `@vitejs/plugin-react` is a devDependency of the site workspace, not the
 * root, so resolve it from there instead of assuming npm hoisted it.
 */
async function loadReactPlugin(): Promise<PluginOption> {
  const siteRequire = createRequire(path.join(REPO_ROOT, 'packages', 'site', 'package.json'));
  const entry = siteRequire.resolve('@vitejs/plugin-react');
  const mod = (await import(pathToFileURL(entry).href)) as {
    default?: () => PluginOption;
  };
  if (typeof mod.default !== 'function') {
    throw new Error('Unable to load @vitejs/plugin-react from packages/site.');
  }
  return mod.default();
}

/** Start the harness server with `plugins` (each harness serves its own assets). */
export async function createHarnessServer(
  plugins: Plugin[] = [],
): Promise<{ server: ViteDevServer; baseUrl: string }> {
  const server = await createServer({
    root: REPO_ROOT,
    configFile: false,
    appType: 'mpa',
    logLevel: 'warn',
    publicDir: SITE_PUBLIC_DIR,
    plugins: [await loadReactPlugin(), ...plugins],
    resolve: {
      alias: workspaceSourceAliases(),
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
      exclude: [
        '@bendyline/squisq',
        '@bendyline/squisq-react',
        '@bendyline/squisq-editor-react',
        '@bendyline/squisq-formats',
        '@bendyline/squisq-video',
        '@bendyline/squisq-video-react',
      ],
    },
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
      open: false,
      fs: { allow: [REPO_ROOT] },
    },
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') {
    await server.close();
    throw new Error('Unable to resolve the Vite server address.');
  }
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}
