/**
 * Render whole documents as dynamic-slides decks, one PNG per slide, plus a
 * contact sheet per deck, so a reviewer (human or agent) can judge a deck the
 * way an audience sees it: its beauty, its faithfulness to the document, and
 * how well its visuals explain the ideas.
 *
 *   npm run screenshots:decks
 *   npm run screenshots:decks -- --theme warm-earth,documentary --density section
 *   npm run screenshots:decks -- --doc reports/deck-review/corpus-local/tonga.md
 *   npm run screenshots:decks -- --out reports/deck-review/after-typography
 *   npm run screenshots:decks -- --film --doc scripts/deck-review/corpus/our-sun.md
 *   npm run screenshots:decks -- --viewport portrait --doc scripts/deck-review/corpus/rolled-up-blocks.md
 *
 * Documents default to the public-domain corpus in scripts/deck-review/corpus
 * plus any local documents in reports/deck-review/corpus-local (gitignored).
 * A `<name>.hints.json` beside a document stands in for the designer's saved
 * choices (AI wording, layout preferences); otherwise the document's own hints
 * or the defaults apply.
 *
 * Output (gitignored): reports/deck-review/latest/
 *   <doc>/<theme>/slide-NN.png      every slide at 1280×720 (two-thirds of the
 *                                   viewport; <theme>-portrait/ etc. for others)
 *   <doc>/<theme>/contact.png       the deck at a glance
 *   <doc>/<theme>/deck.json         the plan, templates and measurements
 *   summary.md                      per-deck measurements: type sizes, issues
 *   <doc>/<theme>/film-NN.png       with --film: slide NN at the moments its
 *                                   motion plays, builds timed to the narration
 *
 * Like the swatch harness, pages render workspace source through Vite aliases
 * (scripts/harness-server.ts), so planner, template and theme edits show on the
 * next run without rebuilding a package.
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import type { Plugin } from 'vite';
import fs from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHarnessServer, REPO_ROOT } from './harness-server.js';

const HARNESS_PATH = '/scripts/deck-review/index.html';
const CORPUS_DIRS = [
  path.join(REPO_ROOT, 'scripts', 'deck-review', 'corpus'),
  path.join(REPO_ROOT, 'reports', 'deck-review', 'corpus-local'),
];
const DEFAULT_OUT_DIR = 'reports/deck-review/latest';
const DEFAULT_THEMES = ['warm-earth', 'documentary'];
/** Each slide shape's frame, at two-thirds of its viewport (as the page draws it). */
const VIEWPORTS: Record<string, { width: number; height: number }> = {
  landscape: { width: 1280, height: 720 },
  portrait: { width: 720, height: 1280 },
  square: { width: 720, height: 720 },
};

interface Options {
  docs: string[];
  themes: string[];
  density?: string;
  plain?: boolean;
  /** Grow each slide's text to fill it, as a host's slideshow does. */
  grow?: boolean;
  /** Folder of `<doc>.hints.json` files, instead of the ones beside each doc. */
  hintsDir?: string;
  outDir: string;
  /** Also draw each slide's motion as a filmstrip. */
  film: boolean;
  /** Slide shape: landscape (default), portrait or square. */
  viewport: string;
  help: boolean;
}

interface SlideMetrics {
  minFontPx: number | null;
  issues: Array<{ kind: string; severity: string; detail: string }>;
  layers: Array<{ kind: string; fontPx?: number; visible: boolean; textLength: number }>;
}

interface DeckSlide {
  index: number;
  id: string;
  template: string;
  sourceBlockId?: string;
  layout?: string;
  headline?: string;
  points?: string[];
  media?: string[];
  metrics?: SlideMetrics;
  frames?: number[];
}

interface DeckState {
  ready: boolean;
  error?: string;
  theme?: string;
  density?: string;
  plain?: boolean;
  diagnostics?: string[];
  slides?: DeckSlide[];
}

function usage(): string {
  return `Render documents as dynamic-slides decks for visual review.

  npm run screenshots:decks [-- options]

  --doc <file|dir>[,…]   documents to render (default: the deck-review corpora)
  --theme <id>[,…]       themes (default: ${DEFAULT_THEMES.join(',')})
  --density <d>          section | keypoints | detailed | balanced | concise (default: each doc's own)
  --plain                each section as written, as a host's slideshow shows it with no
                         summary style: no dynamic design, no transform
  --grow                 grow each slide's text to fill it, as a slideshow does (a video
                         export does not)
  --hints <dir>          read <doc>.hints.json from this folder (e.g. AI suggestions)
  --out <dir>            output folder (default: ${DEFAULT_OUT_DIR})
  --film                 also write film-NN.png: each slide's motion, frame by frame
  --viewport <shape>     landscape | portrait | square (default: landscape)
`;
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    docs: [],
    themes: DEFAULT_THEMES,
    outDir: DEFAULT_OUT_DIR,
    film: false,
    viewport: 'landscape',
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = () => {
      const next = argv[++i];
      if (!next || next.startsWith('--')) throw new Error(`${arg} needs a value.`);
      return next;
    };
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--doc') options.docs.push(...value().split(','));
    else if (arg === '--theme') options.themes = value().split(',').filter(Boolean);
    else if (arg === '--density') options.density = value();
    else if (arg === '--plain') options.plain = true;
    else if (arg === '--grow') options.grow = true;
    else if (arg === '--out') options.outDir = value();
    else if (arg === '--film') options.film = true;
    else if (arg === '--viewport') {
      options.viewport = value();
      if (!VIEWPORTS[options.viewport])
        throw new Error(`Unknown viewport ${options.viewport}\n\n${usage()}`);
    } else if (arg === '--hints') options.hintsDir = path.resolve(REPO_ROOT, value());
    else throw new Error(`Unknown option ${arg}\n\n${usage()}`);
  }
  return options;
}

async function collectDocs(requested: string[]): Promise<Map<string, string>> {
  const sources = requested.length ? requested.map((p) => path.resolve(REPO_ROOT, p)) : CORPUS_DIRS;
  const docs = new Map<string, string>();
  for (const source of sources) {
    if (!existsSync(source)) continue;
    const files = statSync(source).isDirectory()
      ? (await fs.readdir(source)).filter((f) => f.endsWith('.md')).map((f) => path.join(source, f))
      : [source];
    for (const file of files) docs.set(path.basename(file, '.md'), file);
  }
  return docs;
}

/** Serve each document, and its optional hints sidecar, under /deck-review-docs. */
function docsPlugin(docs: Map<string, string>, hintsDir?: string): Plugin {
  return {
    name: 'squisq-deck-review-docs',
    configureServer(server) {
      server.middlewares.use('/deck-review-docs', async (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '/').split('?')[0]!.replace(/^\//, ''));
        const hints = name.endsWith('.hints.json');
        const file = docs.get(hints ? name.slice(0, -'.hints.json'.length) : name);
        const target =
          file &&
          (hints
            ? hintsDir
              ? path.join(hintsDir, name)
              : file.replace(/\.md$/, '.hints.json')
            : file);
        if (!target || !existsSync(target)) return next();
        res.setHeader('Content-Type', hints ? 'application/json' : 'text/markdown; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(await fs.readFile(target));
      });
    },
  };
}

async function renderDeck(page: Page, url: string): Promise<DeckState> {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForFunction(
    () =>
      (window as Window & { __SQUISQ_DECK_REVIEW__?: DeckState }).__SQUISQ_DECK_REVIEW__?.ready ===
      true,
    undefined,
    { timeout: 240_000 },
  );
  return page.evaluate(
    () => (window as Window & { __SQUISQ_DECK_REVIEW__?: DeckState }).__SQUISQ_DECK_REVIEW__!,
  );
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  );
}

/** Distinct rendered type sizes (viewport px) of a slide's visible text. */
function fontSizes(slide: DeckSlide): number[] {
  const sizes = (slide.metrics?.layers ?? [])
    .filter((layer) => layer.visible && layer.textLength > 0 && layer.fontPx)
    .map((layer) => Math.round(layer.fontPx!));
  return [...new Set(sizes)].sort((a, b) => b - a);
}

interface Frame {
  width: number;
  height: number;
}

/** The grid of a sheet whose rows hold `perRow` landscape slides, or twice as many tall ones. */
function sheetGrid(frame: Frame, perRow: number, rowWidth: number, gap: number) {
  const columns = frame.width >= frame.height ? perRow : perRow * 2;
  const width = Math.floor((rowWidth - gap * (columns - 1)) / columns);
  return { columns, width, height: Math.round((width * frame.height) / frame.width) };
}

function contactSheetHtml(title: string, slides: DeckSlide[], frame: Frame): string {
  const { columns, width, height } = sheetGrid(frame, 3, 1648, 8);
  const cells = slides
    .map(
      (slide) =>
        `<figure><img src="slide-${String(slide.index + 1).padStart(2, '0')}.png"><figcaption>${slide.index + 1}. ${escapeHtml(
          `${slide.template}${slide.layout ? ` · ${slide.layout}` : ''}`,
        )}</figcaption></figure>`,
    )
    .join('');
  return `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:16px;background:#1b1b1f;font:14px system-ui;color:#ddd;width:1648px}
h1{font-size:18px;margin:0 0 12px}
main{display:grid;grid-template-columns:repeat(${columns},${width}px);gap:8px}
figure{margin:0}img{width:${width}px;height:${height}px;display:block;border:1px solid #333}
figcaption{padding:2px 0 6px;color:#aaa}
</style><h1>${escapeHtml(title)}</h1><main>${cells}</main>`;
}

function filmStripHtml(title: string, slide: DeckSlide, frame: Frame): string {
  const { columns, width, height } = sheetGrid(frame, 4, 1634, 6);
  const cells = (slide.frames ?? [])
    .map(
      (time, index) =>
        `<figure><img src="film/${String(slide.index + 1).padStart(2, '0')}-${String(index).padStart(2, '0')}.png"><figcaption>${time.toFixed(2)} s</figcaption></figure>`,
    )
    .join('');
  return `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:12px;background:#1b1b1f;font:13px system-ui;color:#ddd;width:1640px}
h1{font-size:16px;margin:0 0 10px}
main{display:grid;grid-template-columns:repeat(${columns},${width}px);gap:6px}
figure{margin:0}img{width:${width}px;height:${height}px;display:block;border:1px solid #333}
figcaption{padding:2px 0 4px;color:#aaa}
</style><h1>${escapeHtml(title)}</h1><main>${cells}</main>`;
}

/** Render a deck's filmstrips: every slide at the moments its motion plays. */
async function renderFilm(
  page: Page,
  sheet: Page,
  baseUrl: string,
  params: URLSearchParams,
  deckDir: string,
  label: string,
  frameSize: Frame,
): Promise<void> {
  const film = new URLSearchParams(params);
  film.set('film', '1');
  const state = await renderDeck(page, `${baseUrl}${HARNESS_PATH}?${film}`);
  if (state.error || !state.slides) return;
  await fs.mkdir(path.join(deckDir, 'film'), { recursive: true });
  for (const slide of state.slides) {
    const nn = String(slide.index + 1).padStart(2, '0');
    for (let frame = 0; frame < (slide.frames ?? []).length; frame++) {
      await page
        .locator(`section.deck-frame[data-index="${slide.index}"][data-frame="${frame}"]`)
        .screenshot({
          path: path.join(deckDir, 'film', `${nn}-${String(frame).padStart(2, '0')}.png`),
        });
    }
    const strip = path.join(deckDir, `film-${nn}.html`);
    await fs.writeFile(
      strip,
      filmStripHtml(`${label} · slide ${slide.index + 1} · ${slide.template}`, slide, frameSize),
    );
    await sheet.goto(pathToFileURL(strip).href, { waitUntil: 'load' });
    await sheet.screenshot({ path: path.join(deckDir, `film-${nn}.png`), fullPage: true });
  }
}

async function run(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(usage());
    return;
  }
  const docs = await collectDocs(options.docs);
  if (!docs.size) throw new Error('No documents to render.');
  const outDir = path.resolve(REPO_ROOT, options.outDir);
  await fs.mkdir(outDir, { recursive: true });
  const { server, baseUrl } = await createHarnessServer([docsPlugin(docs, options.hintsDir)]);
  let browser: Browser | undefined;
  const summary: string[] = [
    '| Deck | Slides | Templates | Type sizes (px @1080p) | Smallest | High / warn issues |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  try {
    browser = await chromium.launch();
    const frame = VIEWPORTS[options.viewport]!;
    const page = await browser.newPage({
      viewport: {
        width: Math.max(1320, frame.width + 40),
        height: Math.max(900, frame.height + 80),
      },
    });
    for (const [name] of docs) {
      for (const theme of options.themes) {
        const params = new URLSearchParams({ doc: name, theme });
        if (options.density) params.set('density', options.density);
        if (options.plain) params.set('plain', '1');
        if (options.grow) params.set('grow', '1');
        if (options.viewport !== 'landscape') params.set('viewport', options.viewport);
        const state = await renderDeck(page, `${baseUrl}${HARNESS_PATH}?${params}`);
        const shape = options.viewport === 'landscape' ? '' : `-${options.viewport}`;
        const deckDir = path.join(outDir, name, `${theme}${shape}`);
        await fs.mkdir(deckDir, { recursive: true });
        if (state.error || !state.slides) {
          process.stderr.write(`${name}/${theme}: ${state.error ?? 'no slides'}\n`);
          process.exitCode = 1;
          continue;
        }
        for (const slide of state.slides) {
          await page.locator(`section.deck-slide[data-index="${slide.index}"]`).screenshot({
            path: path.join(deckDir, `slide-${String(slide.index + 1).padStart(2, '0')}.png`),
            animations: 'disabled',
          });
        }
        const contact = path.join(deckDir, 'contact.html');
        await fs.writeFile(
          contact,
          contactSheetHtml(`${name} · ${theme} · ${state.density}`, state.slides, frame),
        );
        const sheet = await browser.newPage({ viewport: { width: 1680, height: 900 } });
        // From disk: the harness server only serves the repository.
        await sheet.goto(pathToFileURL(contact).href, { waitUntil: 'load' });
        await sheet.screenshot({ path: path.join(deckDir, 'contact.png'), fullPage: true });
        if (options.film)
          await renderFilm(page, sheet, baseUrl, params, deckDir, `${name} · ${theme}`, frame);
        await sheet.close();
        await fs.writeFile(path.join(deckDir, 'deck.json'), JSON.stringify(state, null, 2));

        const sizes = new Set(state.slides.flatMap(fontSizes));
        const smallest = Math.min(...state.slides.map((s) => s.metrics?.minFontPx ?? Infinity));
        const issues = state.slides.flatMap((s) => s.metrics?.issues ?? []);
        const templates = [...new Set(state.slides.map((s) => s.template))].join(', ');
        summary.push(
          `| ${name} / ${theme}${shape} | ${state.slides.length} | ${templates} | ${[...sizes]
            .sort((a, b) => b - a)
            .join(' ')} | ${Number.isFinite(smallest) ? Math.round(smallest) : '–'} | ${
            issues.filter((i) => i.severity === 'high').length
          } / ${issues.filter((i) => i.severity === 'warn').length} |`,
        );
        process.stdout.write(`${name}/${theme}: ${state.slides.length} slides\n`);
      }
    }
    await fs.writeFile(path.join(outDir, 'summary.md'), `${summary.join('\n')}\n`);
    process.stdout.write(`Wrote ${path.relative(REPO_ROOT, outDir)}\n`);
  } finally {
    await browser?.close();
    await server.close();
  }
}

run().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});
