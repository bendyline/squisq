import { test, expect, type Page } from '@playwright/test';
import { loadSample } from './appReady';
import { selectUseMode, switchView } from './view-tabs';

/**
 * Screenshot spec: loads the tree gallery and captures the Use-mode
 * (player) rendering of each tree block — the beautiful filesystem
 * treeview (folder/file icons + connector rails) that ships in slides /
 * exports. Visual-validation aid, not a pixel-diff gate.
 */

async function enterPlay(page: Page) {
  await loadSample(page, 'tree-gallery');
  await switchView(page, 'Play');
  await selectUseMode(page, 'Slideshow');
  await page.locator('.doc-player').waitFor({ state: 'visible', timeout: 5_000 });
}

test.describe('tree gallery screenshots', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('the tree blocks render as filesystem treeviews in Use mode', async ({ page }) => {
    await enterPlay(page);
    // Advance through the deck, screenshotting each distinct tree slide.
    const names = ['file-tree', 'dependency-tree', 'category-outline'];
    let captured = 0;
    let lastText = '';
    for (let i = 0; i < 10 && captured < names.length; i++) {
      const tree = page.locator('.doc-player__block--active .squisq-treelayer').first();
      if ((await tree.count()) > 0) {
        const text = await tree.textContent();
        if (text && text !== lastText) {
          lastText = text;
          await page.locator('.doc-player').screenshot({
            path: `test-results/tree-gallery/${String(captured + 1).padStart(2, '0')}-${names[captured]}.png`,
            animations: 'disabled',
          });
          captured++;
        }
      }
      if (captured >= names.length) break;
      const counter = page.getByTestId('slide-counter');
      const next = page.getByTestId('slide-next');
      if (await next.isDisabled()) break;
      const previousCounter = (await counter.textContent())?.trim() ?? '';
      await next.click();
      await expect
        .poll(async () => (await counter.textContent())?.trim() ?? '')
        .not.toBe(previousCounter);
    }
    expect(captured).toBe(names.length);
  });
});
