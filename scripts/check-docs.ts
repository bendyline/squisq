/**
 * Build the documentation site and report problems.
 *
 *   npm run docs:check                       # report broken links, failed examples
 *   npm run docs:check -- --out <dir>        # also write the site (beside public/)
 *   npm run docs:check -- --layers <page>    # print each example's rendered layers
 *
 * `--out` writes the docs into `<dir>/docs/` and copies the site's public
 * folder into `<dir>`, so `<dir>` can be served as-is to look at the pages.
 * `<dir>` must be new, empty, or written by an earlier run.
 * `--layers blocks/quote.md` lists, per live example on that page, the
 * template each block resolved to and the layers it draws — a quick way to
 * confirm an example shows what it claims to without opening a browser.
 *
 * Needs built packages (`npm run build`), like the site itself.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import {
  buildPreviewDoc,
  flattenRenderableBlocks,
  markdownToDoc,
  materializeBlockLayers,
} from '@bendyline/squisq/doc';
import type { Block, Doc } from '@bendyline/squisq/schemas';
import { buildDocsSite } from '../packages/site/src/docsSite/buildDocsSite';
import { nodeDocsSource } from '../packages/site/src/docsSite/nodeDocsSource';
import { claimOutputDir } from './outputDir';

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} needs a value.`);
  return value;
};

const layersPage = option('--layers');
if (layersPage) {
  printLayers(layersPage);
  process.exit(0);
}

const out = option('--out');
if (out !== undefined) claimOutputDir(path.resolve(out));

const { PLAYER_BUNDLE } = await import('@bendyline/squisq-react/standalone-source');
const started = Date.now();
const result = buildDocsSite({ source: nodeDocsSource(repoDir), playerScript: PLAYER_BUNDLE });
const previews = result.pages.reduce((sum, page) => sum + page.previews, 0);
console.log(
  `Built ${result.pages.length} pages with ${previews} live examples in ${Date.now() - started} ms.`,
);

if (out !== undefined) {
  const root = path.resolve(out);
  fs.rmSync(path.join(root, 'docs'), { recursive: true, force: true });
  fs.cpSync(path.join(repoDir, 'packages/site/public'), root, { recursive: true });
  for (const [relative, contents] of result.files) {
    const destination = path.join(root, 'docs', ...relative.split('/'));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, contents);
  }
  console.log(`Wrote ${result.files.size} files to ${path.join(root, 'docs')}.`);
}

if (result.problems.length === 0) {
  console.log('No problems.');
} else {
  for (const problem of result.problems) console.log(`  ${problem.page}: ${problem.message}`);
  console.log(`${result.problems.length} problem(s).`);
  process.exitCode = 1;
}

function printLayers(page: string): void {
  const file = path.join(repoDir, 'docs', page);
  const text = fs.readFileSync(file, 'utf8');
  // Three or more backticks, closed by the same run (a snippet may hold a fence of its own).
  const fence = /^(`{3,})(?:markdown|md)[ \t]+([^\n]*\bpreview\b[^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm;
  let index = 0;
  for (const match of text.matchAll(fence)) {
    index += 1;
    const meta = match[2];
    const snippet = match[3];
    const mode = /preview=(\w+)/.exec(meta)?.[1] ?? 'slideshow';
    console.log(`\n── Example ${index} (${mode}) ──`);
    const doc = markdownToDoc(parseMarkdown(snippet));
    // Only a preview doc is flat; pages and dashboards nest the sections of a heading.
    const blocks =
      mode === 'slideshow' ? buildPreviewDoc(doc).blocks : flattenRenderableBlocks(doc.blocks);
    for (const block of blocks) describeBlock(block, doc);
  }
  if (index === 0) console.log('No live examples on that page.');
}

function describeBlock(block: Block, doc: Doc): void {
  console.log(`block "${block.id}" → template ${block.template ?? '(none)'}`);
  try {
    const result = materializeBlockLayers(block, {
      persistentLayers: false,
      customTemplates: doc.customTemplates,
    });
    console.log(`  (source: ${result.source})`);
    for (const layer of result.layers) {
      const content = 'content' in layer ? layer.content : undefined;
      console.log(`  ${layer.type.padEnd(8)} ${layer.id}  ${summarize(content)}`);
    }
    if (result.diagnostic) console.log(`  ! ${JSON.stringify(result.diagnostic)}`);
  } catch (err: unknown) {
    console.log(`  ! ${err instanceof Error ? err.message : String(err)}`);
  }
}

function summarize(content: unknown): string {
  if (!content || typeof content !== 'object') return '';
  const record = content as Record<string, unknown>;
  if (typeof record.text === 'string') return JSON.stringify(record.text.slice(0, 70));
  if ('src' in record) return `src=${JSON.stringify(record.src ?? null)}`;
  const keys = Object.keys(record).slice(0, 4).join(',');
  return keys ? `{${keys}}` : '';
}
