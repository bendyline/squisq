#!/usr/bin/env node
import { chromium } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// The Vite server every visual-review harness shares: workspace source through
// package aliases, so a template or theme edit shows without a rebuild.
import { createHarnessServer, REPO_ROOT } from './harness-server.ts';

const HARNESS_PATH = '/scripts/template-screenshots/index.html';
const DEFAULT_OUT_DIR = 'reports/template-screenshots/latest';

function usage() {
  return `Generate screenshots for every built-in block template across every built-in theme.

Usage:
  npm run screenshots:templates
  npm run screenshots:templates -- --theme standard,bold --template title,list
  npm run screenshots:templates -- --out reports/template-screenshots/experiment

Options:
  --out <dir>        Output directory, relative to the repo root by default.
  --theme <ids>      Optional comma-separated theme id filter. May be repeated.
  --template <ids>   Optional comma-separated template id filter. May be repeated.
  --workers <n>      Parallel pages (default: min(4, cpus-1)).
  --rendition <name> slideshow (default: text grown to fill the frame, as the
                     slideshow player draws it) or video (the template's base
                     text size, as video export draws it).
  --no-sheets        Skip the per-theme sheets (sheets/<theme>.png).
  --help             Show this message.

The contact sheet (index.html) has two views: by theme, with each theme's
palette, color schemes and type beside its cards, and by template, with one
template drawn in every theme side by side. sheets/<theme>.png is the by-theme
view of one theme as a single image, for sharing a theme's look at a glance.
`;
}

function parseArgs(args) {
  const options = {
    outDir: DEFAULT_OUT_DIR,
    themes: [],
    templates: [],
    workers: Math.max(1, Math.min(4, os.cpus().length - 1)),
    sheets: true,
    rendition: 'slideshow',
    help: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (arg === '--out') {
      i += 1;
      options.outDir = readOptionValue(args, i, arg);
      continue;
    }
    if (arg === '--theme') {
      i += 1;
      options.themes.push(...splitIdList(readOptionValue(args, i, arg)));
      continue;
    }
    if (arg === '--template') {
      i += 1;
      options.templates.push(...splitIdList(readOptionValue(args, i, arg)));
      continue;
    }
    if (arg === '--workers') {
      i += 1;
      const n = Number(readOptionValue(args, i, arg));
      if (!Number.isInteger(n) || n < 1) throw new Error('--workers expects a positive integer');
      options.workers = n;
      continue;
    }
    if (arg === '--rendition') {
      i += 1;
      const value = readOptionValue(args, i, arg);
      if (value !== 'slideshow' && value !== 'video') {
        throw new Error('--rendition expects slideshow or video');
      }
      options.rendition = value;
      continue;
    }
    if (arg === '--no-sheets') {
      options.sheets = false;
      continue;
    }
    throw new Error(`Unknown option: ${arg}\n\n${usage()}`);
  }

  return options;
}

function readOptionValue(args, index, flag) {
  const value = args[index];
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
  return value;
}

function splitIdList(value) {
  return value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

async function readManifest(page, baseUrl) {
  // The first load on a fresh server waits for Vite's dependency crawl, which
  // can outlast a default timeout on a busy machine (and Vite may reload once
  // when it finishes), so allow it longer and retry, as generate-swatches does.
  let lastError;
  for (let attempt = 1; attempt <= CAPTURE_ATTEMPTS; attempt += 1) {
    try {
      await page.goto(`${baseUrl}${HARNESS_PATH}`, {
        waitUntil: 'domcontentloaded',
        timeout: 90_000,
      });
      await page.waitForFunction(() => window.__SQUISQ_TEMPLATE_SCREENSHOT__?.ready === true);
      const state = await page.evaluate(() => window.__SQUISQ_TEMPLATE_SCREENSHOT__);
      if (!state?.manifest) throw new Error('Screenshot harness did not expose a manifest.');
      return state.manifest;
    } catch (err) {
      lastError = err;
      if (attempt < CAPTURE_ATTEMPTS) {
        process.stdout.write(
          `Retrying harness load (attempt ${attempt + 1}/${CAPTURE_ATTEMPTS})\n`,
        );
        await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
      }
    }
  }
  throw lastError;
}

function filterByIds(items, ids, kind) {
  if (ids.length === 0) return items;

  const idSet = new Set(ids);
  const known = new Set(items.map((item) => item.id));
  const unknown = [...idSet].filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new Error(`Unknown ${kind} id(s): ${unknown.join(', ')}`);
  }

  return items.filter((item) => idSet.has(item.id));
}

function sanitizePathSegment(value) {
  return value.replace(/[^a-z0-9._-]+/gi, '-');
}

function resolveOutputDir(outDir) {
  const resolved = path.isAbsolute(outDir) ? outDir : path.resolve(REPO_ROOT, outDir);
  const relative = path.relative(REPO_ROOT, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Refusing to clean an output directory outside the repository.');
  }
  return resolved;
}

async function prepareOutputDir(outDir) {
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });
}

const CAPTURE_ATTEMPTS = 3;

async function captureScreenshot(page, baseUrl, outDir, theme, template, rendition) {
  const themeSegment = sanitizePathSegment(theme.id);
  const templateSegment = sanitizePathSegment(template.id);
  const relativePath = `${themeSegment}/${templateSegment}.png`;
  const screenshotPath = path.join(outDir, relativePath);

  await fs.mkdir(path.dirname(screenshotPath), { recursive: true });
  const url = new URL(HARNESS_PATH, baseUrl);
  url.searchParams.set('theme', theme.id);
  url.searchParams.set('template', template.id);
  url.searchParams.set('rendition', rendition);

  // Individual captures can time out transiently (slow font fetch, busy
  // machine stalling element-stability checks), so retry a couple of
  // times before failing the whole run.
  let lastError;
  for (let attempt = 1; attempt <= CAPTURE_ATTEMPTS; attempt += 1) {
    try {
      await page.goto(url.href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__SQUISQ_TEMPLATE_SCREENSHOT__?.ready === true);

      const state = await page.evaluate(() => window.__SQUISQ_TEMPLATE_SCREENSHOT__);
      if (state?.error) {
        // Harness-reported errors are deterministic — retrying won't help.
        throw new HarnessError(`${theme.id}/${template.id}: ${state.error}`);
      }

      await page.locator('#template-screenshot-frame').screenshot({
        path: screenshotPath,
        animations: 'disabled',
      });

      return relativePath;
    } catch (err) {
      if (err instanceof HarnessError) throw err;
      lastError = err;
      if (attempt < CAPTURE_ATTEMPTS) {
        process.stdout.write(
          `Retrying ${theme.id}/${template.id} (attempt ${attempt + 1}/${CAPTURE_ATTEMPTS})\n`,
        );
      }
    }
  }
  throw lastError;
}

class HarnessError extends Error {}

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** WCAG relative luminance of a #rgb / #rrggbb color, or null for anything else. */
function relativeLuminance(value) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value ?? '').trim());
  if (!match) return null;
  const hex =
    match[1].length === 3
      ? match[1]
          .split('')
          .map((c) => c + c)
          .join('')
      : match[1];
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const PALETTE_SLOTS = [
  ['background', 'Background'],
  ['backgroundLight', 'Panel'],
  ['text', 'Text'],
  ['textMuted', 'Muted'],
  ['primary', 'Primary'],
  ['secondary', 'Secondary'],
  ['highlight', 'Highlight'],
  ['warning', 'Warning'],
];

function themeHeaderHtml(theme) {
  const colors = theme.colors ?? {};
  const luminance = relativeLuminance(colors.background);
  const tags = [
    theme.id,
    luminance === null ? null : luminance < 0.2 ? 'dark' : 'light',
    theme.pageFamily ? `page: ${theme.pageFamily}` : null,
    theme.renderStyle ? `motion: ${theme.renderStyle}` : null,
  ]
    .filter(Boolean)
    .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
    .join('');
  const palette = PALETTE_SLOTS.filter(([key]) => colors[key])
    .map(
      ([key, label]) =>
        `<span class="chip"><i style="background:${escapeHtml(colors[key])}"></i><b>${escapeHtml(label)}</b><code>${escapeHtml(colors[key])}</code></span>`,
    )
    .join('');
  const schemes = (theme.colorSchemes ?? [])
    .map(
      (s) =>
        `<span class="scheme" style="background:${escapeHtml(s.bg)};color:${escapeHtml(s.text)}"><i style="background:${escapeHtml(s.accent)}"></i>${escapeHtml(s.name)}</span>`,
    )
    .join('');
  const fonts = theme.fonts
    ? [
        ['Titles', theme.fonts.title],
        ['Body', theme.fonts.body],
        ['Code', theme.fonts.mono],
      ]
        .filter(([, value]) => value)
        .map(([role, value]) => `${role} <b>${escapeHtml(value)}</b>`)
        .join(' · ')
    : '';
  return `<div class="theme-head" style="background:${escapeHtml(colors.background ?? '#fff')};color:${escapeHtml(colors.text ?? '#0f172a')}">
      <div class="theme-title"><h2>${escapeHtml(theme.name)}</h2>${tags}</div>
      ${theme.description ? `<p>${escapeHtml(theme.description)}</p>` : ''}
      ${palette ? `<div class="palette">${palette}</div>` : ''}
      ${fonts ? `<div class="fonts">${fonts}</div>` : ''}
      ${schemes ? `<div class="schemes"><span class="schemes-label">Color schemes</span>${schemes}</div>` : ''}
    </div>`;
}

function cardHtml(imagePath, alt, title, subtitle) {
  return `<article class="card">
          <a href="${escapeHtml(imagePath)}" target="_blank" rel="noopener">
            <img src="${escapeHtml(imagePath)}" alt="${escapeHtml(alt)}" loading="lazy" />
          </a>
          <div class="caption"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(subtitle)}</span></div>
        </article>`;
}

function buildIndexHtml({ generatedAt, rendition, manifest, themes, templates, screenshots }) {
  const imageByKey = new Map(
    screenshots.map((shot) => [`${shot.themeId}/${shot.templateId}`, shot.path]),
  );

  const themeSections = themes
    .map((theme) => {
      const cards = templates
        .map((template) => {
          const imagePath = imageByKey.get(`${theme.id}/${template.id}`);
          if (!imagePath) return '';
          return cardHtml(
            imagePath,
            `${theme.name} ${template.label}`,
            template.label,
            template.id,
          );
        })
        .join('\n');
      return `<section class="group" id="theme-${escapeHtml(theme.id)}">
      ${themeHeaderHtml(theme)}
      <div class="grid">${cards}</div>
    </section>`;
    })
    .join('\n');

  const templateSections = templates
    .map((template) => {
      const cards = themes
        .map((theme) => {
          const imagePath = imageByKey.get(`${theme.id}/${template.id}`);
          if (!imagePath) return '';
          return cardHtml(imagePath, `${template.label} in ${theme.name}`, theme.name, theme.id);
        })
        .join('\n');
      return `<section class="group" id="template-${escapeHtml(template.id)}">
      <div class="template-head"><h2>${escapeHtml(template.label)} <span>${escapeHtml(template.id)}</span></h2>
      <p>${escapeHtml(template.description)}</p></div>
      <div class="grid">${cards}</div>
    </section>`;
    })
    .join('\n');

  const themeNav = themes
    .map(
      (theme) =>
        `<a href="#theme-${escapeHtml(theme.id)}"><i style="background:${escapeHtml(theme.colors?.background ?? '#fff')};border-color:${escapeHtml(theme.colors?.primary ?? '#94a3b8')}"></i>${escapeHtml(theme.name)}</a>`,
    )
    .join('');
  const templateNav = templates
    .map(
      (template) =>
        `<a href="#template-${escapeHtml(template.id)}">${escapeHtml(template.label)}</a>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Squisq Template Catalog</title>
    <style>
      :root {
        color-scheme: light;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        background: #f1f5f9;
        color: #0f172a;
      }
      body { margin: 0; }
      h1, h2, p { margin: 0; }
      header {
        position: sticky;
        top: 0;
        z-index: 2;
        padding: 16px 32px 12px;
        border-bottom: 1px solid #e2e8f0;
        background: rgba(255, 255, 255, 0.96);
        backdrop-filter: blur(6px);
      }
      .bar { display: flex; flex-wrap: wrap; gap: 8px 20px; align-items: baseline; }
      h1 { font-size: 22px; line-height: 1.2; }
      .meta { color: #64748b; font-size: 13px; }
      .views { margin-left: auto; display: inline-flex; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
      .views a { padding: 5px 12px; font-size: 13px; color: #334155; text-decoration: none; }
      .views a[aria-current="true"] { background: #0f172a; color: #fff; }
      nav { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; max-height: 64px; overflow-y: auto; }
      nav a { display: inline-flex; gap: 6px; align-items: center; padding: 2px 9px; border: 1px solid #e2e8f0; border-radius: 999px; font-size: 12px; color: #334155; text-decoration: none; background: #fff; }
      nav a:hover { border-color: #94a3b8; }
      nav i { width: 12px; height: 12px; border-radius: 50%; border: 2px solid; }
      main { padding: 24px 32px 64px; }
      .group { margin-bottom: 48px; scroll-margin-top: 120px; }
      .theme-head { padding: 20px 22px; border-radius: 12px; margin-bottom: 16px; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12); }
      .theme-title { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .theme-title h2 { font-size: 24px; margin-right: 6px; }
      .tag { padding: 1px 8px; border-radius: 999px; font-size: 12px; border: 1px solid currentColor; opacity: 0.75; }
      .theme-head p { margin-top: 8px; max-width: 72ch; opacity: 0.85; font-size: 14px; line-height: 1.45; }
      .palette { display: flex; flex-wrap: wrap; gap: 10px 14px; margin-top: 14px; }
      .chip { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }
      .chip i { width: 22px; height: 22px; border-radius: 6px; border: 1px solid rgba(127, 127, 127, 0.45); }
      .chip code { opacity: 0.7; font-size: 11px; }
      .fonts { margin-top: 12px; font-size: 13px; opacity: 0.9; }
      .schemes { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 12px; }
      .schemes-label { font-size: 12px; opacity: 0.7; margin-right: 4px; }
      .scheme { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px 2px 5px; border-radius: 999px; font-size: 12px; border: 1px solid rgba(127, 127, 127, 0.35); }
      .scheme i { width: 10px; height: 10px; border-radius: 50%; }
      .template-head { margin-bottom: 14px; }
      .template-head h2 { display: flex; gap: 10px; align-items: baseline; font-size: 22px; }
      .template-head h2 span, .caption span { color: #64748b; font-size: 13px; font-weight: 500; }
      .template-head p { margin-top: 4px; color: #475569; font-size: 14px; }
      .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
      .card { overflow: hidden; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; }
      img {
        display: block;
        width: 100%;
        aspect-ratio: ${manifest.cssSize.width} / ${manifest.cssSize.height};
        object-fit: cover;
        background: #111827;
      }
      .caption { display: flex; justify-content: space-between; gap: 12px; padding: 9px 12px; font-size: 14px; }
      [hidden] { display: none !important; }
    </style>
  </head>
  <body>
    <header>
      <div class="bar">
        <h1>Squisq Template Catalog</h1>
        <span class="meta">Generated ${escapeHtml(generatedAt)} · ${themes.length} theme(s) · ${templates.length} template(s) · ${screenshots.length} card(s) · ${rendition === 'video' ? 'video rendition (base text size)' : 'slideshow rendition (text grown to fit)'}</span>
        <span class="views"><a href="#by-theme" data-view="theme">By theme</a><a href="#by-template" data-view="template">By template</a></span>
      </div>
      <nav data-view="theme">${themeNav}</nav>
      <nav data-view="template" hidden>${templateNav}</nav>
    </header>
    <main>
      <div id="view-theme" data-view="theme">${themeSections}</div>
      <div id="view-template" data-view="template" hidden>${templateSections}</div>
    </main>
    <script>
      (function () {
        function sync() {
          var hash = location.hash.slice(1);
          var view = hash === 'by-template' || hash.indexOf('template-') === 0 ? 'template' : 'theme';
          document.querySelectorAll('nav[data-view], main [data-view]').forEach(function (el) {
            el.hidden = el.getAttribute('data-view') !== view;
          });
          document.querySelectorAll('.views a').forEach(function (a) {
            a.setAttribute('aria-current', String(a.getAttribute('data-view') === view));
          });
          var target = hash && hash.indexOf('by-') !== 0 ? document.getElementById(hash) : null;
          if (target) target.scrollIntoView();
          else if (hash.indexOf('by-') === 0) window.scrollTo(0, 0);
        }
        window.addEventListener('hashchange', sync);
        sync();
      })();
    </script>
  </body>
</html>`;
}

async function writeReport(outDir, rendition, manifest, themes, templates, screenshots) {
  const generatedAt = new Date().toISOString();
  await fs.writeFile(
    path.join(outDir, 'manifest.json'),
    `${JSON.stringify(
      {
        generatedAt,
        rendition,
        viewport: manifest.viewport,
        cssSize: manifest.cssSize,
        themes,
        templates,
        screenshots,
      },
      null,
      2,
    )}\n`,
  );
  await fs.writeFile(
    path.join(outDir, 'index.html'),
    buildIndexHtml({ generatedAt, rendition, manifest, themes, templates, screenshots }),
  );
}

/** Six cards across: a whole theme reads in one image without shrinking cards to icons. */
const SHEET_VIEWPORT = { width: 2100, height: 1200 };

/** Capture each theme's section of the written contact sheet as sheets/<theme>.png. */
async function writeThemeSheets(page, outDir, themes) {
  const sheetsDir = path.join(outDir, 'sheets');
  await fs.mkdir(sheetsDir, { recursive: true });
  await page.setViewportSize(SHEET_VIEWPORT);
  await page.goto(pathToFileURL(path.join(outDir, 'index.html')).href, { waitUntil: 'load' });
  // A static header and a margin around each section make a clean sheet; lazy
  // images below the fold would otherwise be captured blank.
  await page.addStyleTag({
    content: 'header { position: static; } .group { padding: 20px; margin: 0; }',
  });
  await page.evaluate(async () => {
    const images = Array.from(document.images);
    for (const img of images) img.loading = 'eager';
    await Promise.all(
      images.map((img) =>
        img.complete
          ? null
          : new Promise((resolve) => {
              img.addEventListener('load', resolve, { once: true });
              img.addEventListener('error', resolve, { once: true });
            }),
      ),
    );
  });
  for (const theme of themes) {
    await page.locator(`[id="theme-${theme.id}"]`).screenshot({
      path: path.join(sheetsDir, `${sanitizePathSegment(theme.id)}.png`),
      animations: 'disabled',
    });
  }
}

async function run() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(usage());
    return;
  }

  const outDir = resolveOutputDir(options.outDir);
  const { server, baseUrl } = await createHarnessServer();
  let browser;

  try {
    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    // Serve Google Fonts from an in-process cache after the first fetch.
    // Every navigation re-requests the theme's stylesheet + faces; across a
    // full run those hundreds of network round-trips get throttled and
    // stall captures. One fetch per unique URL, then memory — shared by every
    // worker page, so the route lives on the context.
    const fontCache = new Map();
    await context.route(
      (url) => /(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(url.hostname),
      async (route) => {
        const key = route.request().url();
        const hit = fontCache.get(key);
        if (hit) {
          await route.fulfill({ status: hit.status, headers: hit.headers, body: hit.body });
          return;
        }
        try {
          const response = await route.fetch();
          const entry = {
            status: response.status(),
            headers: response.headers(),
            body: await response.body(),
          };
          if (entry.status === 200) fontCache.set(key, entry);
          await route.fulfill(entry);
        } catch {
          // Offline or blocked — let the harness fall back to system faces.
          await route.abort();
        }
      },
    );

    const page = await context.newPage();
    const manifest = await readManifest(page, baseUrl);

    if (manifest.missingFixtureIds.length > 0) {
      throw new Error(
        `Missing screenshot fixtures for template(s): ${manifest.missingFixtureIds.join(', ')}`,
      );
    }

    const themes = filterByIds(manifest.themes, options.themes, 'theme');
    const templates = filterByIds(manifest.templates, options.templates, 'template');
    const total = themes.length * templates.length;
    const screenshots = [];

    await prepareOutputDir(outDir);

    const jobs = themes.flatMap((theme) => templates.map((template) => ({ theme, template })));
    const pages = [page];
    while (pages.length < Math.min(options.workers, jobs.length)) {
      pages.push(await context.newPage());
    }

    let count = 0;
    let next = 0;
    await Promise.all(
      pages.map(async (lanePage) => {
        while (next < jobs.length) {
          const { theme, template } = jobs[next];
          next += 1;
          const relativePath = await captureScreenshot(
            lanePage,
            baseUrl,
            outDir,
            theme,
            template,
            options.rendition,
          );
          screenshots.push({ themeId: theme.id, templateId: template.id, path: relativePath });
          count += 1;
          process.stdout.write(`Captured ${count}/${total}: ${theme.id}/${template.id}\n`);
        }
      }),
    );
    // Lanes finish out of order; keep the manifest in theme × template order.
    const order = new Map(jobs.map((job, i) => [`${job.theme.id}/${job.template.id}`, i]));
    const keyOf = (shot) => `${shot.themeId}/${shot.templateId}`;
    screenshots.sort((a, b) => order.get(keyOf(a)) - order.get(keyOf(b)));

    await writeReport(outDir, options.rendition, manifest, themes, templates, screenshots);
    if (options.sheets) await writeThemeSheets(page, outDir, themes);
    process.stdout.write(`\nWrote ${screenshots.length} screenshots to ${outDir}\n`);
    process.stdout.write(`Open ${path.join(outDir, 'index.html')} to browse the contact sheet.\n`);
    if (options.sheets) {
      process.stdout.write(`One image per theme: ${path.join(outDir, 'sheets')}\n`);
    }
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

run().catch((err) => {
  const message = err instanceof Error ? err.stack || err.message : String(err);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
