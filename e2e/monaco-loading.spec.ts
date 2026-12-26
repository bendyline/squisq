import { expect, test, type Page } from '@playwright/test';
import { switchView } from './view-tabs';

function isMonacoJavaScript(url: string): boolean {
  const pathname = new URL(url).pathname;
  const name = pathname.split('/').at(-1) ?? '';
  return (
    pathname.endsWith('.js') &&
    /^(?:editor\.api|(?:markdown|monaco)(?:\.contribution)?|monacoSuggestions)-/.test(name)
  );
}

/** The shortcut key Monaco expects: it goes by the user agent, not by the machine. */
function monacoModifier(page: Page): Promise<string> {
  return page.evaluate(() => (navigator.userAgent.includes('Macintosh') ? 'Meta' : 'Control'));
}

test('loads the compact Markdown editor only when Source is opened', async ({ page }) => {
  const requestedScripts: string[] = [];
  const startedWorkers: string[] = [];
  page.on('request', (request) => {
    if (isMonacoJavaScript(request.url())) requestedScripts.push(request.url());
  });
  page.on('worker', (worker) => startedWorkers.push(worker.url()));

  await page.goto('/');
  await page.waitForLoadState('networkidle');

  expect(requestedScripts).toEqual([]);

  await switchView(page, 'Markdown');
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await page.waitForLoadState('networkidle');

  // Fences in languages that have a rich service, for the check below. Their
  // grammars are requested together with those services when those are on.
  const grammars = Promise.all(
    ['css', 'html', 'typescript'].map((language) =>
      page.waitForRequest((request) => request.url().includes(`/${language}.contribution-`)),
    ),
  );
  await page
    .locator('[data-testid="raw-editor"] textarea.inputarea')
    .press(`${await monacoModifier(page)}+a`);
  await page.keyboard.insertText(
    '# Fences\n\n```css\na {}\n```\n\n```html\n<b>\n```\n\n```json\n{}\n```\n\n```ts\nlet a;\n```\n',
  );
  await grammars;
  await expect(page.locator('[data-testid="raw-editor"]')).toContainText('let a;');

  const requestedNames = requestedScripts.map(
    (url) => new URL(url).pathname.split('/').at(-1) ?? '',
  );
  expect(
    requestedNames.some((name) => name.startsWith('monaco-') || name.startsWith('editor.api-')),
  ).toBe(true);
  expect(
    requestedNames.some(
      (name) => name.startsWith('markdown-') || name.startsWith('markdown.contribution-'),
    ),
  ).toBe(true);
  // The CSS, HTML, JSON and TypeScript language services stay unloaded.
  expect(requestedNames.filter((name) => name.startsWith('monaco.contribution-'))).toEqual([]);
  // Markdown uses grammar-only highlighting. Monaco can opportunistically
  // start its base editor worker (for links/word operations) depending on
  // browser scheduling, but it must not start a rich language-service worker.
  // The proofing engine (harper) legitimately runs in a blob: worker at app
  // boot — unrelated to Monaco, so it is exempt from this assertion.
  expect(
    startedWorkers.every(
      (url) =>
        url.startsWith('blob:') ||
        (new URL(url).pathname.split('/').at(-1) ?? '').startsWith('editor.worker-'),
    ),
  ).toBe(true);

  // Completion controllers must register before editor construction. The core
  // remains lazy until Source opens, and unrelated language workers stay out.
  expect(requestedNames.some((name) => name.startsWith('monacoSuggestions-'))).toBe(true);
});

test('deferred suggestions remain available when Source is followed by fenced-code editors', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto('/');
  await switchView(page, 'Markdown');
  const source = page.locator('[data-testid="raw-editor"] textarea.inputarea');
  await expect(source).toBeVisible();
  const modifier = await monacoModifier(page);
  await source.press(`${modifier}+a`);
  await page.keyboard.insertText(
    '# Completion regression\n\n```javascript\nconst marker = 42;\nconsole.log(marker);\n```\n',
  );
  for (let cycle = 0; cycle < 2; cycle++) {
    await switchView(page, 'Editor');
    const inset = page.locator('.tiptap .monaco-editor');
    await expect(inset).toBeVisible();
    await expect(inset).toContainText('const marker = 42;');
    const input = inset.locator('textarea.inputarea');
    await input.press(`${modifier}+End`);
    await input.press('Enter');
    await page.keyboard.insertText('mar');
    await input.press('Control+Space');
    await expect
      .poll(async () => {
        expect(errors).toEqual([]);
        return inset.locator('.suggest-widget.visible').isVisible();
      })
      .toBe(true);
    await page.keyboard.press('Escape');
    await switchView(page, 'Markdown');
    await expect(page.locator('[data-testid="raw-editor"]')).toContainText('console.log(marker);');
  }
  expect(errors).toEqual([]);
});
