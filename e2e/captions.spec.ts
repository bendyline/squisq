import { test, expect, type Page } from '@playwright/test';
import { waitForAppReady } from './appReady';
import { selectUseMode, switchView } from './view-tabs';

/**
 * E2E tests verifying that closed captions are derived from the
 * hello-world sample content and displayed during playback.
 */

// ── Helpers ─────────────────────────────────────────────────────────

async function selectSample(page: Page, key: string) {
  await page.locator('select').first().selectOption(key);
}

async function waitForDocPlayer(page: Page) {
  await page.locator('.doc-player').waitFor({ state: 'visible', timeout: 5_000 });
}

async function startPlayback(page: Page) {
  await page.locator('.doc-player').click();
  await expect(page.locator('.doc-player')).toHaveAttribute('data-playback-state', 'playing');
}

async function waitForDifferentCaption(page: Page, previous: string): Promise<string> {
  const span = page.locator('.caption-overlay span');
  await expect
    .poll(
      async () => {
        const text = (await span.textContent())?.trim() ?? '';
        return text && text !== previous ? text : '';
      },
      { timeout: 18_000 },
    )
    .not.toBe('');
  return (await span.textContent())?.trim() ?? '';
}

// ── Caption Tests ───────────────────────────────────────────────────

test.describe('Caption display', () => {
  test.setTimeout(60_000);

  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await selectSample(page, 'hello-world');
    await switchView(page, 'Play');
    await selectUseMode(page, 'Video');
    await waitForDocPlayer(page);
  });

  test('captions show text derived from hello-world content', async ({ page }) => {
    await startPlayback(page);

    // The hello-world sample body starts with "Welcome to the Squisq Editor."
    // and "This is a simple markdown document." Wait for content, not a timer.
    await expect(page.locator('.caption-overlay span')).toContainText(
      /Squisq Editor|simple markdown|editing this document|switch views|Happy editing/,
      { timeout: 8_000 },
    );
  });

  test('captions change as playback progresses through blocks', async ({ page }) => {
    await startPlayback(page);

    const span = page.locator('.caption-overlay span');
    await expect(span).toContainText(/\S/, { timeout: 8_000 });
    const firstCaption = (await span.textContent())?.trim() ?? '';
    expect(firstCaption).not.toBe('');
    expect(await waitForDifferentCaption(page, firstCaption)).not.toBe(firstCaption);
  });
});
