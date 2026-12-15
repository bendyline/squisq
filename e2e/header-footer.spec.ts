import { test, expect, type Page } from '@playwright/test';
import { waitForAppReady } from './appReady';
import { selectUseMode, switchView } from './view-tabs';

/**
 * Header and footer: the toolbar's document action opens two small Write
 * editors (each a nested editor with its own toolbar), whose Save writes
 * `squisq-header` / `squisq-footer` into the frontmatter as one undo step, and
 * the slideshow draws the band on its slides.
 */

async function sourceText(page: Page): Promise<string> {
  await switchView(page, 'Markdown');
  const lines = page.locator('[data-testid="raw-editor"] .monaco-editor .view-lines').first();
  await lines.waitFor({ state: 'visible', timeout: 15_000 });
  // Monaco renders spaces as non-breaking ones.
  return (await lines.innerText()).replaceAll(String.fromCharCode(160), ' ');
}

test.describe('Header and footer', () => {
  test.beforeEach(async ({ page }) => {
    // Wide enough that the document actions sit on the toolbar row.
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/');
    await waitForAppReady(page);
    await page.locator('.tiptap.ProseMirror').first().waitFor({ state: 'visible' });
  });

  test('writes the footer from the dialog and draws it on the slides', async ({ page }) => {
    await page.getByRole('button', { name: 'Header and footer', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Header and footer' });
    await expect(dialog).toBeVisible();

    const footerField = dialog.locator('.squisq-header-footer-editor[data-kind="footer"]');
    const footer = footerField.getByRole('textbox', { name: 'Footer' });
    await footer.waitFor({ state: 'visible', timeout: 15_000 });
    await footer.click();
    await page.keyboard.type('Acme | Page ');
    await footerField.getByRole('button', { name: 'Page number' }).click();

    // The preview fills the placeholder with a sample number.
    const preview = dialog.getByLabel('Footer preview');
    await expect(preview.locator('.squisq-header-footer-preview-zone--left')).toHaveText('Acme');
    await expect(preview.locator('.squisq-header-footer-preview-zone--right')).toHaveText('Page 3');

    // Escape closes the dialog without writing. (Inside an editor, the editor
    // keeps Escape for its own menus, so it never discards the draft.)
    await dialog.getByRole('heading', { name: 'Header and footer' }).click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(await sourceText(page)).not.toContain('squisq-footer');

    await switchView(page, 'Editor');
    await page.getByRole('button', { name: 'Header and footer', exact: true }).click();
    const again = page.getByRole('dialog', { name: 'Header and footer' });
    const footerAgain = again
      .locator('.squisq-header-footer-editor[data-kind="footer"]')
      .getByRole('textbox', { name: 'Footer' });
    await footerAgain.waitFor({ state: 'visible', timeout: 15_000 });
    await footerAgain.click();
    await page.keyboard.type('Acme | Page {[page]}');
    await again.getByRole('button', { name: 'Save' }).click();
    await expect(again).toBeHidden();

    expect(await sourceText(page)).toContain('squisq-footer: Acme | Page {[page]}');

    await switchView(page, 'Play');
    await selectUseMode(page, 'Slideshow');
    const player = page.locator('.doc-player');
    await player.waitFor({ state: 'visible', timeout: 5_000 });
    await player.click();
    await page.keyboard.press('ArrowRight');
    await expect(player.locator('.doc-player__viewport')).toContainText('Acme');
    await expect(player.locator('.doc-player__viewport')).toContainText('Page 1');
  });
});
